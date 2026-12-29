import type { IncomingMessage } from 'node:http';
import { createPool, emitEvent } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { OS_EVENTS_CHANNEL, WS_PATH, WsAnyServerFrameSchema, newId } from '@citizenrun/shared';
import type { WsAnyServerFrame } from '@citizenrun/shared';
import { WebSocket } from 'ws';
import type { RawData } from 'ws';
import { SESSION_COOKIE_BASE, isHttpsOrigin } from '../middleware/session-cookie.ts';
import { testPublicUrl } from './env.ts';
import type { TestAuth } from './request.ts';

// The client side of the socket tests (TEST-harness-ws): `ws` 8.x in the test process (D-233).

export type ConnectOptions = {
  auth?: TestAuth | null; // bearer: Authorization header; cookie: Cookie header with the env's wire name
  client?: string | null; // default 'ios/1.4.0' for bearer and none, 'web/1.4.0' for cookie; null omits it
  clientIn?: 'header' | 'query'; // default 'header' for bearer and none, 'query' for cookie
  origin?: string | null; // default PUBLIC_URL for cookie, omitted otherwise
  query?: Record<string, string>; // extra query parameters
  headers?: Record<string, string>; // extra headers
};

/** The answer of an upgrade the server refused, read whole. */
export class UpgradeRefused extends Error {
  readonly status: number;
  readonly retryAfter: string | null;
  readonly body: unknown;
  readonly requestId: string | null;
  readonly headers: Readonly<Record<string, string>>;

  constructor(status: number, headers: Readonly<Record<string, string>>, body: unknown) {
    super(`The upgrade was refused with ${String(status)}.`);
    this.name = 'UpgradeRefused';
    this.status = status;
    this.headers = headers;
    this.body = body;
    this.retryAfter = headers['retry-after'] ?? null;
    this.requestId = headers['x-request-id'] ?? null;
  }
}

export type TestWsClient = {
  frames: WsAnyServerFrame[]; // every frame received, in order
  violations: string[]; // frames that failed WsAnyServerFrameSchema or carried a key the schema does not know
  next(predicate: (f: WsAnyServerFrame) => boolean, timeoutMs?: number): Promise<WsAnyServerFrame>; // default 2,000 ms
  untilBarrier(barrierId: string, timeoutMs?: number): Promise<WsAnyServerFrame[]>; // frames since the previous barrier, before this one
  closed: Promise<{ code: number }>;
  send(data: string | Buffer): void;
  close(code?: number): void;
};

const DEFAULT_WAIT_MS = 2_000;
const PHONE_CLIENT = 'ios/1.4.0';
const WEB_CLIENT = 'web/1.4.0';
const TEST_PUBLIC_URL = testPublicUrl('ci');

function sessionCookieName(): string {
  return isHttpsOrigin(TEST_PUBLIC_URL) ? `__Host-${SESSION_COOKIE_BASE}` : SESSION_COOKIE_BASE;
}

function frameText(data: RawData): string {
  if (Buffer.isBuffer(data)) {
    return data.toString('utf8');
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8');
  }
  return Buffer.from(data).toString('utf8');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The frame, or null when it fails the schema or carries a key the schema does not know. */
function parseFrame(text: string): WsAnyServerFrame | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = WsAnyServerFrameSchema.safeParse(raw);
  if (!parsed.success || !isRecord(raw)) {
    return null;
  }
  const known = new Set(Object.keys(parsed.data));
  return Object.keys(raw).every((key) => known.has(key)) ? parsed.data : null;
}

function headersOf(response: IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.headers)) {
    if (value !== undefined) {
      headers[name] = Array.isArray(value) ? value.join(', ') : value;
    }
  }
  return headers;
}

function bodyOf(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return text;
  }
}

function describeTypes(frames: readonly WsAnyServerFrame[]): string {
  return frames.map((frame) => frame.type).join(', ') || 'none';
}

type Waiter = { check(): boolean };

function wrap(socket: WebSocket): TestWsClient {
  const frames: WsAnyServerFrame[] = [];
  const violations: string[] = [];
  const taken = new Set<number>();
  const waiters = new Set<Waiter>();
  let barrierEnd = 0;

  const wake = (): void => {
    for (const waiter of [...waiters]) {
      if (waiter.check()) {
        waiters.delete(waiter);
      }
    }
  };

  socket.on('message', (data, isBinary) => {
    const text = frameText(data);
    const frame = isBinary ? null : parseFrame(text);
    if (frame === null) {
      violations.push(text);
      return;
    }
    frames.push(frame);
    wake();
  });

  const closed = new Promise<{ code: number }>((resolve) => {
    socket.on('close', (code) => {
      resolve({ code });
    });
  });
  // A protocol error is followed by `close`; the code there is what a test reads.
  socket.on('error', () => undefined);

  function wait<T>(find: () => T | null, timeoutMs: number, what: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(waiter);
        reject(
          new Error(
            `No ${what} within ${String(timeoutMs)} ms; received: ${describeTypes(frames)}.`,
          ),
        );
      }, timeoutMs);
      const waiter: Waiter = {
        check() {
          const found = find();
          if (found === null) {
            return false;
          }
          clearTimeout(timer);
          resolve(found);
          return true;
        },
      };
      if (!waiter.check()) {
        waiters.add(waiter);
      }
    });
  }

  return {
    frames,
    violations,
    next(predicate, timeoutMs = DEFAULT_WAIT_MS) {
      return wait(
        () => {
          // Frames before the last barrier a test waited for are settled and never matched again.
          for (let index = barrierEnd; index < frames.length; index += 1) {
            const frame = frames[index];
            if (frame !== undefined && !taken.has(index) && predicate(frame)) {
              taken.add(index);
              return frame;
            }
          }
          return null;
        },
        timeoutMs,
        'matching frame',
      );
    },
    untilBarrier(barrierId, timeoutMs = DEFAULT_WAIT_MS) {
      return wait(
        () => {
          for (let index = barrierEnd; index < frames.length; index += 1) {
            const frame = frames[index];
            if (frame?.type === 'request' && frame.conversationId === barrierId) {
              const before = frames.slice(barrierEnd, index);
              barrierEnd = index + 1;
              return before;
            }
          }
          return null;
        },
        timeoutMs,
        `barrier ${barrierId}`,
      );
    },
    closed,
    send(data) {
      socket.send(data);
    },
    close(code) {
      if (socket.readyState === WebSocket.CONNECTING) {
        socket.terminate();
        return;
      }
      socket.close(code);
    },
  };
}

/**
 * Opens `GET /v1/ws` on `baseUrl` with the options' credential, client value and Origin; resolves
 * once the socket is open and rejects with UpgradeRefused, its body read, when the server answers
 * without upgrading.
 */
export function connectWs(baseUrl: string, options: ConnectOptions = {}): Promise<TestWsClient> {
  const auth = options.auth ?? null;
  const isCookie = auth?.kind === 'cookie';
  const client =
    options.client === undefined ? (isCookie ? WEB_CLIENT : PHONE_CLIENT) : options.client;
  const clientIn = options.clientIn ?? (isCookie ? 'query' : 'header');
  const origin =
    options.origin === undefined ? (isCookie ? TEST_PUBLIC_URL : null) : options.origin;

  const url = new URL(WS_PATH, baseUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  if (client !== null && clientIn === 'query') {
    url.searchParams.set('client', client);
  }
  for (const [name, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(name, value);
  }

  const headers: Record<string, string> = {};
  if (client !== null && clientIn === 'header') {
    headers['X-OS-Client'] = client;
  }
  if (origin !== null) {
    headers['Origin'] = origin;
  }
  if (auth?.kind === 'bearer') {
    headers['Authorization'] = `Bearer ${auth.token}`;
  } else if (auth?.kind === 'cookie') {
    headers['Cookie'] = `${sessionCookieName()}=${auth.token}`;
  }
  Object.assign(headers, options.headers ?? {});

  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers, perMessageDeflate: false });
    const wrapped = wrap(socket);
    socket.once('open', () => {
      resolve(wrapped);
    });
    socket.once('error', (error) => {
      reject(error);
    });
    socket.once('unexpected-response', (request, response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });
      response.once('error', (error) => {
        reject(error);
      });
      // An unread body would hold the connection open.
      response.once('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        reject(new UpgradeRefused(response.statusCode ?? 0, headersOf(response), bodyOf(text)));
        request.destroy();
      });
    });
  });
}

/**
 * Emits a `request` event for `userId` with a new id, in its own transaction, and returns the id.
 * Postgres delivers notifications in commit order, so every frame of an earlier commit reaches the
 * user's sockets before this one.
 */
export async function sendBarrier(db: Db, userId: string): Promise<string> {
  const conversationId = newId();
  await db.transaction(async (tx) => {
    await emitEvent(tx, { u: userId, t: 'request', c: conversationId });
  });
  return conversationId;
}

/** A plain `LISTEN os_events` client that keeps every payload as it arrived. */
export async function listenRaw(
  databaseUrl: string,
): Promise<{ payloads: string[]; stop(): Promise<void> }> {
  const pool = createPool(databaseUrl, { max: 1, applicationName: 'citizenrun-test-listen-raw' });
  const client = await pool.connect();
  const payloads: string[] = [];
  client.on('notification', (message) => {
    if (message.channel === OS_EVENTS_CHANNEL) {
      payloads.push(message.payload ?? '');
    }
  });
  await client.query(`listen ${OS_EVENTS_CHANNEL}`);
  return {
    payloads,
    async stop() {
      try {
        await client.query('unlisten *');
      } finally {
        client.release();
        await pool.end();
      }
    },
  };
}
