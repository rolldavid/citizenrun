import { OS_EVENTS_CHANNEL, OsEventSchema, newId } from '@citizenrun/shared';
import type { OsEvent } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import type { Db } from '../client.ts';
import { getTestDatabaseUrl } from './worker.ts';

const FLUSH_CHANNEL = 'os_events_flush';
const FLUSH_TIMEOUT_MS = 5_000;
const CAPTURE_STATEMENT_TIMEOUT_MS = 20_000;

export type OsEventCapture = {
  /** Parsed, in arrival order. */
  readonly events: readonly OsEvent[];
  /** The raw os_events payloads, in arrival order. */
  readonly payloads: readonly string[];
  /** Payloads that failed OsEventSchema. */
  readonly invalidPayloads: readonly string[];
  forUser(userId: string): OsEvent[];
  /** Resolves once everything committed before the call has arrived. */
  flush(): Promise<void>;
  clear(): void;
  stop(): Promise<void>;
};

/** Listens on os_events in this test worker's database. Call stop() in afterEach. */
export async function captureOsEvents(db: Db): Promise<OsEventCapture> {
  const events: OsEvent[] = [];
  const payloads: string[] = [];
  const invalidPayloads: string[] = [];
  const waiting = new Map<string, () => void>();

  // A dedicated client, never a pool connection: the code under test may wait on the pool.
  const client = new pg.Client({
    connectionString: getTestDatabaseUrl(),
    application_name: 'citizenrun-test-capture',
    statement_timeout: CAPTURE_STATEMENT_TIMEOUT_MS,
  });
  client.on('notification', (message) => {
    const payload = message.payload ?? '';
    if (message.channel === FLUSH_CHANNEL) {
      const done = waiting.get(payload);
      if (done !== undefined) {
        waiting.delete(payload);
        done();
      }
      return;
    }
    if (message.channel !== OS_EVENTS_CHANNEL) {
      return;
    }
    payloads.push(payload);
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      invalidPayloads.push(payload);
      return;
    }
    const result = OsEventSchema.safeParse(parsed);
    if (result.success) {
      events.push(result.data);
    } else {
      invalidPayloads.push(payload);
    }
  });
  client.on('error', () => {
    // A dropped capture connection fails the next flush by its timeout; nothing else listens.
  });
  await client.connect();
  await client.query(`listen ${OS_EVENTS_CHANNEL}`);
  await client.query(`listen ${FLUSH_CHANNEL}`);

  return {
    events,
    payloads,
    invalidPayloads,
    forUser(userId: string): OsEvent[] {
      return events.filter((event) => 'u' in event && [event.u].flat().includes(userId));
    },
    async flush(): Promise<void> {
      const token = newId();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arrived = new Promise<void>((resolve, reject) => {
        waiting.set(token, resolve);
        timer = setTimeout(() => {
          waiting.delete(token);
          reject(new Error('os event flush timed out'));
        }, FLUSH_TIMEOUT_MS);
      });
      try {
        await db.execute(sql`select pg_notify(${FLUSH_CHANNEL}, ${token})`);
        await arrived;
      } finally {
        clearTimeout(timer);
        waiting.delete(token);
      }
    },
    clear(): void {
      events.length = 0;
      payloads.length = 0;
      invalidPayloads.length = 0;
    },
    async stop(): Promise<void> {
      try {
        await client.query('unlisten *');
      } finally {
        await client.end();
      }
    },
  };
}

/** Whom an event is for; empty for one of a whole room or of a protected chat. */
export function userOfEvent(event: OsEvent): string {
  return 'u' in event && typeof event.u === 'string' ? event.u : '';
}
