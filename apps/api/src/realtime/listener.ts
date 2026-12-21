import {
  LISTEN_HEARTBEAT_MS,
  LISTEN_HEARTBEAT_TIMEOUT_MS,
  OS_EVENTS_CHANNEL,
  OsEventSchema,
  RECONNECT_BASE_MS,
  RECONNECT_MAX_MS,
} from '@citizenrun/shared';
import type { Logger, OsEvent } from '@citizenrun/shared';
import pg from 'pg';
import type { Client, Notification } from 'pg';
import { errorClassOf } from '../lib/process-errors.ts';

// L-realtime-listener: one dedicated LISTEN connection per API process, never from the pool
// (D-138). It runs LISTEN, UNLISTEN, the pid query and SELECT 1, nothing else, is kept alive by a
// heartbeat and is reconnected with jittered backoff (D-234). Nothing here logs the connection
// string, a payload or the database's error text.

const LISTEN_APPLICATION_NAME = 'citizenrun-api-listen'; // L-realtime-listener

/** What the listener reports for a loss that carried no error. */
type LossCause = 'heartbeat' | 'end';

export type Listener = {
  start(): Promise<void>;
  stop(): Promise<void>;
  /** The backend pid of the current listening connection, or null while it is down. */
  backendPid(): number | null;
};

export type ListenerOptions = {
  databaseUrl: string;
  onEvent: (e: OsEvent) => void;
  onUp: (afterReconnect: boolean) => void;
  onDown: () => void;
  logger: Logger;
  random: () => number;
};

const ignore = (): void => undefined;

/** Ends a client, ignoring its rejection. */
function endQuietly(client: Client): void {
  client.end().catch(ignore);
}

/** The one LISTEN connection of this process (L-realtime-listener). */
export function createListener(options: ListenerOptions): Listener {
  const { databaseUrl, onEvent, onUp, onDown, logger, random } = options;

  let current: Client | null = null;
  let pid: number | null = null;
  let attempt = 0;
  let down = false;
  let stopped = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let heartbeatInFlight = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const isLive = (client: Client): boolean => client === current && !down && !stopped;
  // Read through a call: stop() may run while a connection attempt is awaited.
  const isStopped = (): boolean => stopped;

  function dispatch(message: Notification): void {
    if (message.channel !== OS_EVENTS_CHANNEL) {
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(message.payload ?? '');
    } catch {
      logger.warn('realtime.bad_event');
      return;
    }
    const parsed = OsEventSchema.safeParse(raw);
    if (!parsed.success) {
      logger.warn('realtime.bad_event');
      return;
    }
    try {
      onEvent(parsed.data);
    } catch (error) {
      logger.error('realtime.dispatch_failed', { errorClass: errorClassOf(error) });
    }
  }

  async function connectClient(): Promise<{ client: Client; pid: number }> {
    const client = new pg.Client({
      connectionString: databaseUrl,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000, // L-realtime-listener
      application_name: LISTEN_APPLICATION_NAME,
    });
    // Attached before connect(): an `error` with no handler crashes the process. A failure during
    // connect() is handled by the rejected promise only, because the client is not current yet.
    client.on('error', (error) => {
      if (isLive(client)) {
        loss(errorClassOf(error), client);
      }
    });
    client.on('end', () => {
      if (isLive(client)) {
        loss('end' satisfies LossCause, client);
      }
    });
    client.on('notification', (message) => {
      if (isLive(client)) {
        dispatch(message);
      }
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${client.escapeIdentifier(OS_EVENTS_CHANNEL)}`);
      const result = await client.query<{ pid: number }>('select pg_backend_pid()::int as pid');
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error('The backend pid was not returned.');
      }
      return { client, pid: row.pid };
    } catch (error) {
      endQuietly(client);
      throw error;
    }
  }

  function stopHeartbeat(): void {
    if (heartbeat !== null) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  }

  async function beat(client: Client): Promise<void> {
    if (heartbeatInFlight) {
      return;
    }
    heartbeatInFlight = true;
    const query = client.query('SELECT 1');
    // The abandoned query rejects when the client is ended; that rejection is handled here.
    query.catch(ignore);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        resolve(false);
      }, LISTEN_HEARTBEAT_TIMEOUT_MS);
      timer.unref();
    });
    let answered: boolean;
    try {
      answered = await Promise.race([query.then(() => true as const), timedOut]);
    } catch {
      answered = false;
    } finally {
      clearTimeout(timer);
      heartbeatInFlight = false;
    }
    if (!answered && isLive(client)) {
      loss('heartbeat' satisfies LossCause, client);
    }
  }

  function startHeartbeat(client: Client): void {
    stopHeartbeat();
    heartbeatInFlight = false;
    heartbeat = setInterval(() => {
      void beat(client);
    }, LISTEN_HEARTBEAT_MS);
    heartbeat.unref();
  }

  // One loss runs once, however many of `error`, `end` and a failed heartbeat arrive.
  function loss(errorClass: string, client: Client | null): void {
    const wasUp = !down;
    down = true;
    pid = null;
    stopHeartbeat();
    if (wasUp) {
      onDown();
    }
    if (client !== null) {
      client.removeAllListeners();
      // A late error from the ended client must not crash the process.
      client.on('error', ignore);
      endQuietly(client);
      if (current === client) {
        current = null;
      }
    }
    const delay =
      Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempt) * (0.5 + 0.5 * random());
    logger.warn('realtime.listen.down', { attempt, errorClass });
    attempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void reconnect();
    }, delay);
    reconnectTimer.unref();
  }

  async function reconnect(): Promise<void> {
    if (stopped) {
      return;
    }
    let connected: { client: Client; pid: number };
    try {
      connected = await connectClient();
    } catch (error) {
      if (!isStopped()) {
        loss(errorClassOf(error), null);
      }
      return;
    }
    if (isStopped()) {
      endQuietly(connected.client);
      return;
    }
    down = false;
    current = connected.client;
    pid = connected.pid;
    attempt = 0;
    startHeartbeat(connected.client);
    logger.info('realtime.listen.up');
    onUp(true);
  }

  return {
    async start(): Promise<void> {
      let connected: { client: Client; pid: number };
      try {
        connected = await connectClient();
      } catch (error) {
        // A database that is down at boot does not stop the process: the listener retries.
        if (!isStopped()) {
          loss(errorClassOf(error), null);
        }
        return;
      }
      if (isStopped()) {
        endQuietly(connected.client);
        return;
      }
      current = connected.client;
      pid = connected.pid;
      attempt = 0;
      startHeartbeat(connected.client);
      onUp(false);
    },

    async stop(): Promise<void> {
      if (stopped) {
        return;
      }
      stopped = true;
      stopHeartbeat();
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      const client = current;
      current = null;
      pid = null;
      if (client === null) {
        return;
      }
      try {
        await client.query('UNLISTEN *');
      } catch {
        // The connection may already be gone; ending it is all that is left.
      }
      try {
        await client.end();
      } catch {
        // Ended already.
      }
    },

    backendPid(): number | null {
      return pid;
    },
  };
}
