// Live delivery across two local API processes, the polling fallback and delivery probes
// (TEST-ws-replicas, TEST-realtime-staging's local run, TEST-polling-fallback):
//   tsx scripts/realtime-check.ts two-api    [--stack-log <file>] --out-dir <dir> [--skip-postgres-restart]
//   tsx scripts/realtime-check.ts second-api --stack-log <file> --out-dir <dir> --control <fifo>
//   tsx scripts/realtime-check.ts poll-proxy --out-dir <dir> [--control <fifo>]
//   tsx scripts/realtime-check.ts probe --via <origin> --from <seed> --to <seed> --expect <items> ...
// Every extra API process runs with the seeded stack's own environment (stackEnv) with only PORT and
// PUBLIC_URL replaced. The tool reads the seeded database only and never writes to it by hand, and
// it prints ids, handles, counts, close codes, statuses and times only (rule 8).
// Importing this file starts nothing.
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createReadStream, createWriteStream, existsSync, statSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import type { Socket } from 'node:net';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_PING_MS,
  RECONNECT_BASE_MS,
  RECONNECT_DEPLOY_SPREAD_MS,
  RECONNECT_MAX_MS,
  TOO_MANY_FRAMES_RETRY_MS,
  WS_CLOSE,
  WS_PATH,
  WsServerFrameSchema,
  newId,
} from '@citizenrun/shared';
import { stackEnv } from './e2e-stack.ts';

export const PORTS = { stack: 8080, second: 8081, pollApi: 8082, pollProxy: 8083 } as const;
export const SEEDED_DATABASE = 'citizenrun_e2e';
export const SEED_ACCOUNT_PATTERN = /^seed_user_(0[1-9]|[1-4][0-9])@example\.test$/; // 10 section 4.3
export const CHECK_CLIENT = 'ios/1.0.0'; // X-OS-Client, 03a section 1.10
export const FRAME_DEADLINE_MS = 2_000; // TEST-ws-replicas `delivers across replicas`
export const SHUTDOWN_CLOSE_DEADLINE_MS = 5_000; // the hub's shutdown wait, L-realtime-hub
export const RECONNECT_DEADLINE_MS = 10_000; // TEST-realtime-staging
export const DATABASE_RESTART_DEADLINE_MS = 60_000;
export const READY_DEADLINE_MS = 60_000;
export const POLL_WINDOW_BEFORE_MS = 15_000;
export const ALLOWED_FRAME_KEYS = [
  'type',
  'conversationId',
  'messageId',
  'messages',
  'requests',
  'unreadNotifications',
  'id',
] as const; // 03d section 5.8: ids and counts only
export const OWNER_INPUT_VARIABLES = [
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'REVIEW_SIGNIN_EMAILS',
  'REVIEW_SIGNIN_CODE',
  'APPLE_TEAM_ID',
  'APPLE_KEY_ID',
  'APPLE_PRIVATE_KEY',
  'APPLE_BUNDLE_ID',
  'APPLE_SERVICES_ID',
  'GOOGLE_CLIENT_IDS',
  'GEO_API_KEY',
  'RESEND_WEBHOOK_SECRET',
  'ANDROID_CERT_FINGERPRINTS',
  'APP_STORE_URL',
  'PLAY_STORE_URL',
] as const; // 01 section 9.9

export type ProbeExpect = 'send' | 'read' | 'unread-fetch';
export type RealtimeCheckArgs =
  | {
      mode: 'two-api';
      stackLog: string | null;
      outDir: string;
      skipPostgresRestart: boolean;
      databaseUrl: string;
    }
  | { mode: 'second-api'; stackLog: string; outDir: string; control: string; databaseUrl: string }
  | { mode: 'poll-proxy'; outDir: string; control: string | null }
  | {
      mode: 'probe';
      via: string;
      from: string;
      to: string;
      expect: readonly ProbeExpect[];
      within: readonly number[];
      logs: readonly string[];
      between: string | null;
      requireLive: boolean;
      expectSocket: 'open' | 'none' | null;
      databaseUrl: string;
      out: string | null;
    };

/** A command-line mistake; its message names the flag and never repeats the value. */
export class RealtimeCheckArgsError extends Error {
  override name = 'RealtimeCheckArgsError';
}
/** Something the run needs is missing: the stack, a free port, the build, a seed conversation. */
class PreconditionError extends Error {
  override name = 'PreconditionError';
}
/** An API call answered with a status the check did not expect. */
class TransportError extends Error {
  override name = 'TransportError';
}
/** A case's own failure, with a message the tool wrote. */
class CheckFailure extends Error {
  override name = 'CheckFailure';
}

const DEFAULT_DATABASE_URL = 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e';
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);
// Query parameters with which `pg` replaces the URL's host, port or database, so a URL carrying one
// is refused: what the guard reads would not be where it connects.
const HOST_OVERRIDE_PARAMS: readonly string[] = ['host', 'hostaddr', 'port', 'dbname'];
const PROBE_PORTS = [PORTS.stack, PORTS.second, PORTS.pollProxy] as const;
const EXPECT_ITEMS: readonly ProbeExpect[] = ['send', 'read', 'unread-fetch'];
const WITHIN_MIN_MS = 500;
const WITHIN_MAX_MS = 60_000;
const MODES = ['two-api', 'second-api', 'poll-proxy', 'probe'] as const;
type Mode = (typeof MODES)[number];
const VALUE_FLAGS: Readonly<Record<Mode, readonly string[]>> = {
  'two-api': ['--stack-log', '--out-dir', '--database-url'],
  'second-api': ['--stack-log', '--out-dir', '--control', '--database-url'],
  'poll-proxy': ['--out-dir', '--control'],
  probe: [
    '--via',
    '--from',
    '--to',
    '--expect',
    '--within',
    '--log',
    '--between',
    '--expect-socket',
    '--database-url',
    '--out',
  ],
};
const BOOLEAN_FLAGS: Readonly<Record<Mode, readonly string[]>> = {
  'two-api': ['--skip-postgres-restart'],
  'second-api': [],
  'poll-proxy': [],
  probe: ['--require-live'],
};
const REPEATABLE_FLAGS: ReadonlySet<string> = new Set(['--log']);
const ALL_FLAGS: ReadonlySet<string> = new Set(
  MODES.flatMap((mode) => [...VALUE_FLAGS[mode], ...BOOLEAN_FLAGS[mode]]),
);
const USAGE = 'usage: tsx scripts/realtime-check.ts two-api|second-api|poll-proxy|probe [flags]';

function argsError(message: string): RealtimeCheckArgsError {
  return new RealtimeCheckArgsError(message);
}

/** A flag as typed, when it looks like one; anything else is not repeated. */
function shownFlag(token: string): string {
  return /^--[a-z][a-z-]{0,40}$/.test(token) ? token : 'an argument';
}

function outputPath(flag: string, value: string): string {
  const relativeOk =
    value.startsWith('.review-evidence/') && !value.split('/').some((part) => part === '..');
  if (!isAbsolute(value) && !relativeOk) {
    throw argsError(`${flag} must be an absolute path or start with .review-evidence/`);
  }
  return value;
}

function namedPipe(flag: string, value: string): string {
  if (statSync(value, { throwIfNoEntry: false })?.isFIFO() !== true) {
    throw argsError(`${flag} must name an existing named pipe`);
  }
  return value;
}

function seedAccount(flag: string, value: string | undefined): string {
  if (value === undefined) {
    throw argsError(`${flag} is required`);
  }
  if (!SEED_ACCOUNT_PATTERN.test(value)) {
    throw argsError(
      `${flag} must be a seed account (seed_user_01 to seed_user_49 at example.test)`,
    );
  }
  return value;
}

function databaseUrlOf(value: string | undefined): string {
  const url = value ?? DEFAULT_DATABASE_URL;
  try {
    assertSeededDatabaseUrl(url);
  } catch {
    throw argsError(`--database-url must name the ${SEEDED_DATABASE} database on this machine`);
  }
  return url;
}

function parseExpect(value: string | undefined): ProbeExpect[] {
  if (value === undefined) {
    throw argsError('--expect is required');
  }
  const items = value.split(',');
  if (items.length < 1 || items.length > 3) {
    throw argsError('--expect takes 1 to 3 items');
  }
  const parsed: ProbeExpect[] = [];
  for (const item of items) {
    const known = EXPECT_ITEMS.find((candidate) => candidate === item);
    if (known === undefined) {
      throw argsError('--expect items are send, read and unread-fetch');
    }
    parsed.push(known);
  }
  if (parsed.includes('send') && parsed.length > 1) {
    throw argsError('--expect takes send only alone');
  }
  return parsed;
}

function parseWithin(value: string | undefined, expect: readonly ProbeExpect[]): number[] {
  const measured = expect.filter((item) => item !== 'send').length;
  if (value === undefined) {
    if (measured > 0) {
      throw argsError('--within needs one deadline per measured --expect item');
    }
    return [];
  }
  if (measured === 0) {
    throw argsError('--within is not taken with --expect send');
  }
  const parts = value.split(',');
  if (parts.length !== measured) {
    throw argsError('--within needs one deadline per measured --expect item');
  }
  return parts.map((part) => {
    const ms = /^\d{1,6}$/.test(part) ? Number(part) : Number.NaN;
    if (!Number.isInteger(ms) || ms < WITHIN_MIN_MS || ms > WITHIN_MAX_MS) {
      throw argsError(
        `--within takes whole milliseconds from ${String(WITHIN_MIN_MS)} to ${String(WITHIN_MAX_MS)}`,
      );
    }
    return ms;
  });
}

/** Parses the mode and its flags; any mistake throws RealtimeCheckArgsError. */
export function parseRealtimeCheckArgs(argv: readonly string[]): RealtimeCheckArgs {
  const mode = MODES.find((candidate) => candidate === argv[0]);
  if (mode === undefined) {
    throw argsError(`the first argument must be a mode; ${USAGE}`);
  }
  const valueFlags = VALUE_FLAGS[mode];
  const booleanFlags = BOOLEAN_FLAGS[mode];
  const values = new Map<string, string[]>();
  const flags = new Set<string>();
  for (let index = 1; index < argv.length; index += 1) {
    const token = argv[index] ?? '';
    if (!token.startsWith('--')) {
      throw argsError('a value was given without its flag');
    }
    if (booleanFlags.includes(token)) {
      if (flags.has(token)) {
        throw argsError(`${token} is given twice`);
      }
      flags.add(token);
      continue;
    }
    if (valueFlags.includes(token)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw argsError(`${token} needs a value`);
      }
      index += 1;
      const list = values.get(token) ?? [];
      if (list.length > 0 && !REPEATABLE_FLAGS.has(token)) {
        throw argsError(`${token} is given twice`);
      }
      list.push(value);
      values.set(token, list);
      continue;
    }
    if (ALL_FLAGS.has(token)) {
      throw argsError(`${token} is not a flag of ${mode}`);
    }
    throw argsError(`unknown flag ${shownFlag(token)}`);
  }
  const one = (flag: string): string | undefined => values.get(flag)?.[0];
  const required = (flag: string): string => {
    const value = one(flag);
    if (value === undefined) {
      throw argsError(`${flag} is required`);
    }
    return value;
  };

  switch (mode) {
    case 'two-api': {
      const stackLog = one('--stack-log') ?? null;
      const outDir = outputPath('--out-dir', required('--out-dir'));
      return {
        mode,
        stackLog,
        outDir,
        skipPostgresRestart: flags.has('--skip-postgres-restart'),
        databaseUrl: databaseUrlOf(one('--database-url')),
      };
    }
    case 'second-api': {
      const stackLog = required('--stack-log');
      const outDir = outputPath('--out-dir', required('--out-dir'));
      const control = namedPipe('--control', required('--control'));
      return { mode, stackLog, outDir, control, databaseUrl: databaseUrlOf(one('--database-url')) };
    }
    case 'poll-proxy': {
      const outDir = outputPath('--out-dir', required('--out-dir'));
      const control = one('--control');
      return {
        mode,
        outDir,
        control: control === undefined ? null : namedPipe('--control', control),
      };
    }
    case 'probe': {
      const via = required('--via');
      try {
        assertLocalOrigin(via, PROBE_PORTS);
      } catch {
        throw argsError('--via must be http://localhost:<port> with port 8080, 8081 or 8083');
      }
      const from = seedAccount('--from', one('--from'));
      const to = seedAccount('--to', one('--to'));
      if (from === to) {
        throw argsError('--to must differ from --from');
      }
      const expect = parseExpect(one('--expect'));
      const within = parseWithin(one('--within'), expect);
      const logs = values.get('--log') ?? [];
      const requireLive = flags.has('--require-live');
      const socketValue = one('--expect-socket');
      let expectSocket: 'open' | 'none' | null = null;
      if (socketValue !== undefined) {
        if (socketValue !== 'open' && socketValue !== 'none') {
          throw argsError('--expect-socket takes open or none');
        }
        expectSocket = socketValue;
      }
      if (
        logs.length === 0 &&
        (expect.includes('unread-fetch') || requireLive || expectSocket !== null)
      ) {
        throw argsError('--log is required with unread-fetch, --require-live or --expect-socket');
      }
      const betweenValue = one('--between');
      if (expect.length > 1 && betweenValue === undefined) {
        throw argsError('--between is required for more than one --expect item');
      }
      const between = betweenValue === undefined ? null : namedPipe('--between', betweenValue);
      const databaseUrl = databaseUrlOf(one('--database-url'));
      const outValue = one('--out');
      return {
        mode,
        via,
        from,
        to,
        expect,
        within,
        logs,
        between,
        requireLive,
        expectSocket,
        databaseUrl,
        out: outValue === undefined ? null : outputPath('--out', outValue),
      };
    }
  }
}

/** Throws unless the URL names the seeded database on this machine. */
export function assertSeededDatabaseUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('not a URL');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('not a postgres URL');
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error('not a database on this machine');
  }
  if (HOST_OVERRIDE_PARAMS.some((name) => parsed.searchParams.has(name))) {
    throw new Error('a query parameter names another host, port or database');
  }
  if (parsed.pathname !== `/${SEEDED_DATABASE}`) {
    throw new Error('not the seeded database');
  }
}

/** Throws unless the origin is plain http on this machine at one of the ports, with nothing after it. */
export function assertLocalOrigin(origin: string, ports: readonly number[]): void {
  const match = /^http:\/\/(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(origin);
  if (match === null || !ports.includes(Number(match[2]))) {
    throw new Error('not a local origin of this check');
  }
}

/**
 * The environment of an extra API process: `base` (the seeded stack's, from stackEnv) with only
 * `PORT` and `PUBLIC_URL` replaced. No `LEGAL_*` variable (INV-53) and no owner input (01 section
 * 6.4), so every outside service stays in its development mode.
 */
export function apiProcessEnv(
  base: Readonly<Record<string, string>>,
  opts: { port: number; publicUrl: string },
): Record<string, string> {
  const env: Record<string, string> = {
    ...base,
    PORT: String(opts.port),
    PUBLIC_URL: opts.publicUrl,
  };
  for (const name of Object.keys(env)) {
    if (name.startsWith('LEGAL_')) {
      throw new Error(`the API process may not receive ${name}`);
    }
  }
  for (const name of OWNER_INPUT_VARIABLES) {
    const value = env[name];
    if (value !== undefined && value !== '') {
      throw new Error(`the API process may not receive the owner input ${name}`);
    }
  }
  return env;
}

export type ApiLogLine = {
  time: number;
  event: string;
  service: string | null;
  method: string | null;
  route: string | null;
  status: number | null;
  userId: string | null;
  closeCode: number | null;
  errorCode: string | null;
  client: string | null;
};

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' ? value : null;
}

function numberField(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One API log line (00 section 12.1), from its first `{`; only the fields of ApiLogLine are kept. */
export function parseApiLogLine(line: string): ApiLogLine | null {
  const start = line.indexOf('{');
  if (start < 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.slice(start));
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.event !== 'string') {
    return null;
  }
  const rawTime = parsed.time;
  const time =
    typeof rawTime === 'string' ? Date.parse(rawTime) : typeof rawTime === 'number' ? rawTime : NaN;
  if (!Number.isFinite(time)) {
    return null;
  }
  return {
    time,
    event: parsed.event,
    service: stringField(parsed, 'service'),
    method: stringField(parsed, 'method'),
    route: stringField(parsed, 'route'),
    status: numberField(parsed, 'status'),
    userId: stringField(parsed, 'userId'),
    closeCode: numberField(parsed, 'closeCode'),
    errorCode: stringField(parsed, 'errorCode'),
    client: stringField(parsed, 'client'),
  };
}

/** Per user, the sockets opened and not yet closed at `at`; users with none are left out. */
export function openSocketsByUser(
  lines: readonly ApiLogLine[],
  at: number,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) {
    if (line.time > at || line.userId === null) {
      continue;
    }
    if (line.event === 'ws.open') {
      counts.set(line.userId, (counts.get(line.userId) ?? 0) + 1);
    } else if (line.event === 'ws.close') {
      counts.set(line.userId, (counts.get(line.userId) ?? 0) - 1);
    }
  }
  for (const [userId, count] of counts) {
    if (count <= 0) {
      counts.delete(userId);
    }
  }
  return counts;
}

/** The `request.done` lines of one user, method and route pattern with `from <= time < to`. */
export function countRequests(
  lines: readonly ApiLogLine[],
  q: { userId: string; method: string; route: RegExp; from: number; to: number },
): number {
  return lines.filter(
    (line) =>
      line.event === 'request.done' &&
      line.userId === q.userId &&
      line.method === q.method &&
      line.route !== null &&
      q.route.test(line.route) &&
      line.time >= q.from &&
      line.time < q.to,
  ).length;
}

/** The earliest line at or after `after` that passes `test`, across files read in any order. */
export function firstLineAfter(
  lines: readonly ApiLogLine[],
  after: number,
  test: (l: ApiLogLine) => boolean,
): ApiLogLine | null {
  let first: ApiLogLine | null = null;
  for (const line of lines) {
    if (line.time >= after && test(line) && (first === null || line.time < first.time)) {
      first = line;
    }
  }
  return first;
}

/** The client's wait before reopening after a close (L-realtime-client); null means no reconnect. */
export function reconnectDelayMs(
  closeCode: number,
  attempt: number,
  random: () => number,
): number | null {
  if (closeCode === WS_CLOSE.goingAway) {
    return random() * RECONNECT_DEPLOY_SPREAD_MS;
  }
  if (closeCode === WS_CLOSE.tooManyFrames) {
    return TOO_MANY_FRAMES_RETRY_MS;
  }
  if (
    closeCode === WS_CLOSE.normal ||
    closeCode === WS_CLOSE.sessionEnded ||
    closeCode === WS_CLOSE.replaced
  ) {
    return null;
  }
  return Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempt) * (0.5 + 0.5 * random());
}

const ALLOWED_KEYS: ReadonlySet<string> = new Set(ALLOWED_FRAME_KEYS);

/** True when every key of a frame is an id or a count (03d section 5.8; INV-37). */
export function frameKeysAllowed(frame: Readonly<Record<string, unknown>>): boolean {
  return Object.keys(frame).every((key) => ALLOWED_KEYS.has(key));
}

export type Recovery = 'resync' | 'reopened' | 'none';

/**
 * How a socket recovered from a listener outage that began at `after`: a `resync` frame on a socket
 * that stayed open, or a 1013 close followed by a new open (03d section 7.5).
 */
export function classifyRecovery(
  events: readonly (
    | { kind: 'frame'; type: string; at: number }
    | { kind: 'close'; code: number; at: number }
    | { kind: 'open'; at: number }
  )[],
  after: number,
): Recovery {
  let closed = false;
  let closedTryAgain = false;
  for (const event of events) {
    if (event.at < after) {
      continue;
    }
    if (event.kind === 'close') {
      closed = true;
      if (event.code === WS_CLOSE.tryAgainLater) {
        closedTryAgain = true;
      }
    } else if (event.kind === 'frame') {
      if (event.type === 'resync' && !closed) {
        return 'resync';
      }
    } else if (closedTryAgain) {
      return 'reopened';
    }
  }
  return 'none';
}

const HOP_BY_HOP: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function withoutHopByHop(headers: Readonly<IncomingHttpHeaders>): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !HOP_BY_HOP.has(name.toLowerCase())) {
      out[name] = value;
    }
  }
  return out;
}

/** The headers the refusing proxy forwards: every end-to-end header, and the caller's address when absent. */
export function forwardRequestHeaders(
  headers: Readonly<IncomingHttpHeaders>,
  remoteAddress: string | undefined,
): OutgoingHttpHeaders {
  const out = withoutHopByHop(headers);
  if (headers['x-real-ip'] === undefined && remoteAddress !== undefined) {
    out['x-real-ip'] = remoteAddress;
  }
  return out;
}

const REFUSAL_BODY = JSON.stringify({
  error: {
    code: 'unavailable',
    message: 'Live updates are switched off for this check.',
    fields: {},
  },
}); // 00 section 6.4

/** The proxy's whole answer to a WebSocket upgrade: 503 with the error envelope, then close. */
export function refusedUpgradeResponse(): Buffer {
  const body = Buffer.from(REFUSAL_BODY, 'utf8');
  const head =
    'HTTP/1.1 503 Service Unavailable\r\n' +
    'Content-Type: application/json\r\n' +
    `Content-Length: ${String(body.byteLength)}\r\n` +
    'Connection: close\r\n\r\n';
  return Buffer.concat([Buffer.from(head, 'latin1'), body]);
}

export type CaseResult = {
  name: string;
  status: 'pass' | 'fail' | 'skipped';
  elapsedMs: number | null;
  facts: Readonly<Record<string, string | number | boolean | null>>;
  failure: string | null;
};
export type ProbeMeasurement = {
  index: number;
  expect: ProbeExpect;
  withinMs: number;
  messageId: string;
  elapsedMs: number | null;
  pollRequestsBefore: number;
  pollRequestsDuring: number;
  openSockets: number;
  pass: boolean;
  failure: string | null;
};

/** Judges one probe measurement; the failure names the first rule that failed. */
export function evaluateProbe(
  m: Omit<ProbeMeasurement, 'pass' | 'failure'>,
  opts: { requireLive: boolean; expectSocket: 'open' | 'none' | null },
): ProbeMeasurement {
  const fail = (failure: string): ProbeMeasurement => ({ ...m, pass: false, failure });
  if (m.elapsedMs === null) {
    return fail('nothing was observed: the recipient never acted on the message');
  }
  if (m.elapsedMs > m.withinMs) {
    return fail('late: observed after the deadline');
  }
  if (opts.requireLive && m.pollRequestsBefore > 0) {
    return fail('not live: the recipient polled the thread in the window before the send');
  }
  if (opts.requireLive && m.openSockets < 1) {
    return fail('not live: the recipient held no open socket at the send');
  }
  if (opts.expectSocket === 'none' && m.openSockets > 0) {
    return fail('a socket was open where none may be');
  }
  if (opts.expectSocket === 'open' && m.openSockets < 1) {
    return fail('no socket was open where one must be');
  }
  return { ...m, pass: true, failure: null };
}

const UUID = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const TOKEN_RUN = /[A-Za-z0-9_-]{43}/;

/** One output line; throws when it holds a secret, an address, a bearer value or a token-like run. */
export function formatResultLine(value: unknown, secrets: readonly string[]): string {
  const text = JSON.stringify(value);
  if (
    secrets.some((secret) => secret !== '' && text.includes(secret)) ||
    text.includes('@') ||
    text.includes('Bearer ') ||
    TOKEN_RUN.test(text.replace(UUID, ' '))
  ) {
    throw new Error('an output line held a secret, an address or a token');
  }
  return text;
}

// ---------------------------------------------------------------------------------------------
// The run: everything below talks to processes, sockets, the API and the seeded database.

const API_ENTRY = 'apps/api/dist/server.js';
const READY_POLL_MS = 500;
const STOP_DEADLINE_MS = 35_000; // the drain of D-024 with its margin
const SOCKET_OPEN_DEADLINE_MS = 5_000;
const CONNECT_TIMEOUT_MS = 10_000; // CLIENT_CONNECT_TIMEOUT_MS of L-realtime-client
const LOG_POLL_MS = 250;
const READ_POLL_MS = 200;
const RESYNC_FETCH_WINDOW_MS = 10_000;
const RETRY_5XX_TIMES = 30;
const RETRY_5XX_WAIT_MS = 1_000;
const THREAD_POLL_ROUTE = /^\/v1\/conversations\/[^/]+\/messages$/;
const UNREAD_ROUTE = '/v1/messages/unread-count';
const MAILBOX = '/v1/dev/mailbox';
const TOKEN_LENGTH = 43;
const SEED_ADDRESS_PREFIX = '198.51.100.'; // TEST-NET-2, 10 section 6.1 rule 3
const TWO_API_CAST = {
  sender: 'seed_user_08@example.test',
  recipient: 'seed_user_07@example.test',
} as const; // the 08 to 07 conversation of 070-reposts-conversations

/** Every token, pending token and code the run holds; no output line may contain one. */
const SECRETS: string[] = [];

function now(): number {
  return performance.timeOrigin + performance.now();
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, Math.max(0, ms)));
}

function repositoryRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..');
}

function print(value: unknown): string {
  const line = formatResultLine(value, SECRETS);
  process.stdout.write(`${line}\n`);
  return line;
}

function originOf(port: number): string {
  return `http://localhost:${String(port)}`;
}

function messageOf(error: unknown): string {
  if (
    error instanceof CheckFailure ||
    error instanceof PreconditionError ||
    error instanceof TransportError ||
    error instanceof RealtimeCheckArgsError
  ) {
    return error.message;
  }
  return error instanceof Error ? `unexpected ${error.name}` : 'unexpected failure';
}

function printError(error: unknown): void {
  let line: string;
  try {
    line = formatResultLine({ event: 'error', message: messageOf(error) }, SECRETS);
  } catch {
    line = '{"event":"error","message":"realtime-check failed"}';
  }
  process.stderr.write(`${line}\n`);
}

// --- API processes -----------------------------------------------------------------------------

type ApiProcess = {
  name: string;
  port: number;
  logPath: string;
  child: ChildProcess;
  exited: Promise<number | null>;
  startedAt: number;
};

const RUNNING = new Set<ApiProcess>();

function bindable(port: number, host: string | undefined): Promise<boolean> {
  return new Promise((done) => {
    const server = createNetServer();
    server.once('error', (error: NodeJS.ErrnoException) => {
      done(error.code !== 'EADDRINUSE' && error.code !== 'EACCES');
    });
    server.once('listening', () => {
      server.close(() => {
        done(true);
      });
    });
    if (host === undefined) {
      server.listen(port);
    } else {
      server.listen(port, host);
    }
  });
}

async function portFree(port: number): Promise<boolean> {
  return (await bindable(port, '127.0.0.1')) && (await bindable(port, undefined));
}

async function answers(url: string, status: number): Promise<boolean> {
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(2_000) });
    await response.body?.cancel();
    return response.status === status;
  } catch {
    return false;
  }
}

async function startApi(
  env: Readonly<Record<string, string>>,
  name: string,
  outDir: string,
): Promise<ApiProcess> {
  const port = Number(env.PORT);
  if (!(await portFree(port))) {
    throw new PreconditionError(`port ${String(port)} is in use`);
  }
  const root = repositoryRoot();
  if (!existsSync(join(root, API_ENTRY))) {
    throw new PreconditionError(`${API_ENTRY} is missing; run pnpm stack:local first`);
  }
  const logPath = join(outDir, `api-${name}.log`);
  const log = createWriteStream(logPath, { flags: 'a' });
  const child = spawn(process.execPath, ['--enable-source-maps', API_ENTRY], {
    cwd: root,
    env: { ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  const exited = new Promise<number | null>((done) => {
    child.once('error', () => {
      log.end();
      done(null);
    });
    child.once('close', (code) => {
      log.end();
      done(code);
    });
  });
  const api: ApiProcess = { name, port, logPath, child, exited, startedAt: now() };
  RUNNING.add(api);
  void exited.then(() => {
    RUNNING.delete(api);
  });
  const deadline = now() + READY_DEADLINE_MS;
  const gone = { value: false };
  void exited.then(() => {
    gone.value = true;
  });
  while (now() < deadline) {
    if (gone.value) {
      throw new PreconditionError(`the ${name} API process exited before it was ready`);
    }
    if (await answers(`${originOf(port)}/readyz`, 200)) {
      return api;
    }
    await sleep(READY_POLL_MS);
  }
  await stopApi(api);
  throw new PreconditionError(`the ${name} API process was not ready within 60 seconds`);
}

async function exitWithin(api: ApiProcess, ms: number): Promise<number | null | 'timeout'> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((done) => {
    timer = setTimeout(() => {
      done('timeout');
    }, ms);
  });
  const outcome = await Promise.race([api.exited, timeout]);
  clearTimeout(timer);
  return outcome;
}

async function stopApi(api: ApiProcess): Promise<number | null> {
  if (api.child.exitCode === null && api.child.signalCode === null) {
    api.child.kill('SIGTERM');
    if ((await exitWithin(api, STOP_DEADLINE_MS)) === 'timeout') {
      api.child.kill('SIGKILL');
    }
  }
  return api.exited;
}

async function stopAllApis(): Promise<void> {
  await Promise.all([...RUNNING].map((api) => stopApi(api)));
}

// --- Logs --------------------------------------------------------------------------------------

async function readLog(path: string | null, since = 0): Promise<ApiLogLine[]> {
  if (path === null || !existsSync(path)) {
    return [];
  }
  const text = await readFile(path, 'utf8');
  const lines: ApiLogLine[] = [];
  for (const raw of text.split('\n')) {
    const line = parseApiLogLine(raw);
    if (line !== null && line.time >= since) {
      lines.push(line);
    }
  }
  return lines;
}

async function readLogs(paths: readonly string[], since = 0): Promise<ApiLogLine[]> {
  const all = await Promise.all(paths.map((path) => readLog(path, since)));
  return all.flat();
}

/** Polls `read` until it returns a value or the deadline passes. */
async function pollUntil<T>(
  read: () => Promise<T | null>,
  deadlineAt: number,
  everyMs: number,
): Promise<T | null> {
  for (;;) {
    const value = await read();
    if (value !== null) {
      return value;
    }
    if (now() >= deadlineAt) {
      return null;
    }
    await sleep(everyMs);
  }
}

// --- The seeded database, read only -------------------------------------------------------------

function psqlArgs(databaseUrl: string, vars: Readonly<Record<string, string>>): string[] {
  const args = [databaseUrl, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'];
  for (const [name, value] of Object.entries(vars)) {
    args.push('-v', `${name}=${value}`);
  }
  return [...args, '-f', '-'];
}

function readOnlyQuery(
  databaseUrl: string,
  sql: string,
  vars: Readonly<Record<string, string>>,
): Promise<Record<string, unknown>[]> {
  assertSeededDatabaseUrl(databaseUrl);
  return new Promise((accept, reject) => {
    const child = spawn('psql', psqlArgs(databaseUrl, vars), {
      env: {
        PATH: process.env.PATH,
        PGOPTIONS: '-c default_transaction_read_only=on',
        PGCONNECT_TIMEOUT: '5',
      },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.on('error', () => {
      reject(new PreconditionError('psql could not be started'));
    });
    child.stdin.on('error', () => {
      // psql exited early; its exit code reports the failure.
    });
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new TransportError('a read-only query of the seeded database failed'));
        return;
      }
      try {
        const rows: unknown = JSON.parse(stdout);
        if (!Array.isArray(rows)) {
          throw new Error('rows');
        }
        accept(rows.filter(isRecord));
      } catch {
        reject(new TransportError('the seeded database answered with no rows'));
      }
    });
    child.stdin.end(`select coalesce(json_agg(t), '[]'::json) from (${sql}) t;`);
  });
}

function databaseAnswers(databaseUrl: string): Promise<boolean> {
  return new Promise((done) => {
    const child = spawn('psql', [databaseUrl, '-X', '-q', '-A', '-t', '-c', 'select 1'], {
      env: {
        PATH: process.env.PATH,
        PGOPTIONS: '-c default_transaction_read_only=on',
        PGCONNECT_TIMEOUT: '3',
      },
      stdio: 'ignore',
    });
    child.on('error', () => {
      done(false);
    });
    child.on('close', (code) => {
      done(code === 0);
    });
  });
}

async function userIdByEmail(databaseUrl: string, email: string): Promise<string> {
  const rows = await readOnlyQuery(databaseUrl, `select id from users where email = :'email'`, {
    email,
  });
  const id = rows[0]?.id;
  if (typeof id !== 'string') {
    throw new PreconditionError('a seed account is missing from the seeded database');
  }
  return id;
}

async function handlesOf(
  databaseUrl: string,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await readOnlyQuery(
    databaseUrl,
    `select id, handle from users where id = any(:'ids'::uuid[])`,
    { ids: `{${ids.join(',')}}` },
  );
  const handles = new Map<string, string>();
  for (const row of rows) {
    if (typeof row.id === 'string' && typeof row.handle === 'string') {
      handles.set(row.id, row.handle);
    }
  }
  return handles;
}

function restartPostgres(): Promise<boolean> {
  return new Promise((done) => {
    const child = spawn('docker', ['compose', 'restart', 'postgres'], {
      cwd: repositoryRoot(),
      stdio: 'ignore',
    });
    child.on('error', () => {
      done(false);
    });
    child.on('close', (code) => {
      done(code === 0);
    });
  });
}

async function waitForDatabase(databaseUrl: string, deadlineAt: number): Promise<boolean> {
  return (
    (await pollUntil(
      async () => ((await databaseAnswers(databaseUrl)) ? true : null),
      deadlineAt,
      1_000,
    )) === true
  );
}

// --- The API, as a phone calls it -------------------------------------------------------------

type Session = { email: string; origin: string; realIp: string; token: string; userId: string };

function seedAddress(email: string): string {
  const number = /^seed_user_(\d{2})@/.exec(email)?.[1];
  if (number === undefined) {
    throw new PreconditionError('not a seed account');
  }
  return `${SEED_ADDRESS_PREFIX}${String(Number(number))}`;
}

async function request(
  origin: string,
  method: 'GET' | 'POST',
  path: string,
  opts: {
    token?: string;
    body?: unknown;
    realIp: string;
    expect: readonly number[];
    client?: boolean;
    retry5xx?: boolean;
  },
): Promise<unknown> {
  const headers: Record<string, string> = { 'x-real-ip': opts.realIp };
  if (opts.client !== false) {
    headers['X-OS-Client'] = CHECK_CLIENT;
  }
  if (opts.token !== undefined) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(origin + path, {
      method,
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
    });
    if (opts.expect.includes(response.status)) {
      const text = await response.text();
      return text === '' ? null : (JSON.parse(text) as unknown);
    }
    await response.body?.cancel();
    if (opts.retry5xx === true && response.status >= 500 && attempt < RETRY_5XX_TIMES) {
      await sleep(RETRY_5XX_WAIT_MS);
      continue;
    }
    throw new TransportError(
      `${method} ${path.split('?')[0] ?? '/'} answered ${String(response.status)}`,
    );
  }
}

function requireString(value: unknown, key: string, what: string): string {
  const field = isRecord(value) ? value[key] : undefined;
  if (typeof field !== 'string') {
    throw new TransportError(`${what} had no ${key}`);
  }
  return field;
}

/** E-AUTH-01, E-AUTH-11 and E-AUTH-02 on one origin; the token lives in memory only. */
async function signIn(origin: string, email: string): Promise<Session> {
  const realIp = seedAddress(email);
  const started = await request(origin, 'POST', '/v1/auth/email/start', {
    body: { email },
    realIp,
    expect: [200],
  });
  const pendingToken = requireString(started, 'pendingToken', 'the sign-in start');
  SECRETS.push(pendingToken);
  const mailbox = await request(origin, 'POST', MAILBOX, {
    body: { to: email },
    realIp,
    expect: [200],
    client: false,
  });
  const code = requireString(mailbox, 'code', 'the development mailbox');
  SECRETS.push(code);
  const verified = await request(origin, 'POST', '/v1/auth/email/verify', {
    body: { pendingToken, code },
    realIp,
    expect: [200],
  });
  const token = requireString(verified, 'token', 'the sign-in');
  if (token.length !== TOKEN_LENGTH) {
    throw new TransportError('the sign-in returned no bearer token');
  }
  SECRETS.push(token);
  const me = await request(origin, 'GET', '/v1/me', { token, realIp, expect: [200] });
  return { email, origin, realIp, token, userId: requireString(me, 'id', 'the account') };
}

/** E-MSG-13: the pair's conversation, which must exist and be active. */
async function activeConversation(session: Session, otherUserId: string): Promise<string> {
  const lookup = await request(session.origin, 'GET', `/v1/conversations/with/${otherUserId}`, {
    token: session.token,
    realIp: session.realIp,
    expect: [200],
  });
  const conversation = isRecord(lookup) ? lookup.conversation : null;
  if (!isRecord(conversation) || conversation.state !== 'active') {
    throw new PreconditionError('no active conversation between the two seed users');
  }
  return requireString(conversation, 'id', 'the conversation');
}

/** E-MSG-05 with a client id; resolves when the 201 (or the replay's 200) arrives. */
async function sendMessage(
  session: Session,
  origin: string,
  conversationId: string,
  messageId: string,
  body: string,
  retry5xx = false,
): Promise<void> {
  await request(origin, 'POST', `/v1/conversations/${conversationId}/messages`, {
    token: session.token,
    realIp: session.realIp,
    body: { id: messageId, body },
    expect: [200, 201],
    retry5xx,
  });
}

/** E-MSG-09. */
async function markRead(
  session: Session,
  origin: string,
  conversationId: string,
  messageId: string,
): Promise<void> {
  await request(origin, 'POST', `/v1/conversations/${conversationId}/read`, {
    token: session.token,
    realIp: session.realIp,
    body: { messageId },
    expect: [204],
  });
}

/** E-MSG-12's message badge. */
async function unreadMessages(session: Session, origin: string): Promise<number> {
  const counts = await request(origin, 'GET', UNREAD_ROUTE, {
    token: session.token,
    realIp: session.realIp,
    expect: [200],
  });
  const messages = isRecord(counts) ? counts.messages : undefined;
  if (typeof messages !== 'number') {
    throw new TransportError('the unread counts had no messages');
  }
  return messages;
}

// --- Socket clients ----------------------------------------------------------------------------

type SocketEvent =
  | { kind: 'open'; at: number }
  | { kind: 'frame'; type: string; at: number; frame: Readonly<Record<string, unknown>> }
  | { kind: 'close'; code: number; at: number };

/** One live socket opened as a phone opens it (E-WS-01), recording every event. */
class CheckSocket {
  readonly events: SocketEvent[] = [];
  readonly violations: string[] = [];
  frameCount = 0;
  lastCloseCode: number | null = null;
  private readonly port: number;
  private readonly token: string;
  private readonly emitter = new EventEmitter();
  private ws: WebSocket | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private pingId = 0;

  constructor(port: number, token: string) {
    this.port = port;
    this.token = token;
  }

  isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  open(timeoutMs = CONNECT_TIMEOUT_MS): Promise<void> {
    return new Promise((accept, reject) => {
      const ws = new WebSocket(`ws://localhost:${String(this.port)}${WS_PATH}`, {
        headers: { Authorization: `Bearer ${this.token}`, 'X-OS-Client': CHECK_CLIENT },
      });
      this.ws = ws;
      let opened = false;
      const timer = setTimeout(() => {
        if (!opened) {
          ws.close();
        }
      }, timeoutMs);
      ws.addEventListener('open', () => {
        opened = true;
        clearTimeout(timer);
        this.record({ kind: 'open', at: now() });
        this.startPings(ws);
        accept();
      });
      ws.addEventListener('message', (event: MessageEvent) => {
        this.onFrame(event.data);
      });
      ws.addEventListener('error', () => {
        // A close event follows with its code.
      });
      ws.addEventListener('close', (event: CloseEvent) => {
        clearTimeout(timer);
        this.stopPings();
        this.lastCloseCode = event.code;
        this.record({ kind: 'close', code: event.code, at: now() });
        if (!opened) {
          reject(new CheckFailure(`the socket closed before it opened (${String(event.code)})`));
        }
      });
    });
  }

  /** Reopens by the client's rules (03d section 8.1 step 6) until open or the deadline. */
  async reconnect(random: () => number, deadlineAt: number): Promise<void> {
    let attempt = 0;
    for (;;) {
      const delay = reconnectDelayMs(this.lastCloseCode ?? 1006, attempt, random);
      if (delay === null) {
        throw new CheckFailure(`the close code ${String(this.lastCloseCode)} forbids a reconnect`);
      }
      if (now() + delay >= deadlineAt) {
        throw new CheckFailure('the socket did not reopen before the deadline');
      }
      await sleep(delay);
      try {
        await this.open(Math.max(1, Math.min(CONNECT_TIMEOUT_MS, deadlineAt - now())));
        return;
      } catch {
        attempt += 1;
      }
    }
  }

  /** Resolves with the first event at or after `since` that passes `test`, within the deadline. */
  waitFor(
    test: (event: SocketEvent) => boolean,
    since: number,
    deadlineMs: number,
  ): Promise<SocketEvent> {
    const inTime = (event: SocketEvent): boolean => event.at - since <= deadlineMs;
    const found = this.events.find((event) => event.at >= since && test(event));
    if (found !== undefined) {
      return inTime(found)
        ? Promise.resolve(found)
        : Promise.reject(new CheckFailure('the event came after the deadline'));
    }
    return new Promise((accept, reject) => {
      const onEvent = (event: SocketEvent): void => {
        if (event.at >= since && test(event)) {
          clearTimeout(timer);
          this.emitter.off('event', onEvent);
          if (inTime(event)) {
            accept(event);
          } else {
            reject(new CheckFailure('the event came after the deadline'));
          }
        }
      };
      const timer = setTimeout(
        () => {
          this.emitter.off('event', onEvent);
          reject(new CheckFailure(`nothing arrived within ${String(deadlineMs)} ms`));
        },
        Math.max(0, since + deadlineMs - now()),
      );
      this.emitter.on('event', onEvent);
    });
  }

  latestFrame(type: string, since: number): Readonly<Record<string, unknown>> | null {
    for (let index = this.events.length - 1; index >= 0; index -= 1) {
      const event = this.events[index];
      if (event?.kind === 'frame' && event.type === type && event.at >= since) {
        return event.frame;
      }
    }
    return null;
  }

  async close(code: number = WS_CLOSE.normal): Promise<void> {
    const ws = this.ws;
    if (ws === null || ws.readyState === WebSocket.CLOSED) {
      return;
    }
    const closed = new Promise<void>((done) => {
      ws.addEventListener('close', () => {
        done();
      });
      setTimeout(done, 2_000);
    });
    ws.close(code);
    await closed;
  }

  private record(event: SocketEvent): void {
    this.events.push(event);
    this.emitter.emit('event', event);
  }

  private onFrame(data: unknown): void {
    this.frameCount += 1;
    if (typeof data !== 'string') {
      this.violations.push('a frame was not text');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      this.violations.push('a frame was not JSON');
      return;
    }
    if (!isRecord(parsed)) {
      this.violations.push('a frame was not an object');
      return;
    }
    if (!WsServerFrameSchema.safeParse(parsed).success) {
      this.violations.push('a frame did not match WsServerFrame');
    }
    if (!frameKeysAllowed(parsed)) {
      this.violations.push('a frame carried a key beyond ids and counts');
    }
    const type = typeof parsed.type === 'string' ? parsed.type : 'unknown';
    this.record({ kind: 'frame', type, at: now(), frame: parsed });
  }

  private startPings(ws: WebSocket): void {
    this.stopPings();
    this.pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        this.pingId += 1;
        ws.send(JSON.stringify({ type: 'ping', id: this.pingId }));
      }
    }, CLIENT_PING_MS);
    this.pingTimer.unref();
  }

  private stopPings(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}

function frameOf(
  type: string,
  conversationId: string | null,
  messageId: string | null,
): (event: SocketEvent) => boolean {
  return (event) =>
    event.kind === 'frame' &&
    event.type === type &&
    (conversationId === null || event.frame.conversationId === conversationId) &&
    (messageId === null || event.frame.messageId === messageId);
}

// --- Cases -------------------------------------------------------------------------------------

type Facts = Record<string, string | number | boolean | null>;
type CaseOutcome = { elapsedMs: number | null; facts: Facts };

async function writeCase(path: string, result: CaseResult): Promise<void> {
  const line = print(result);
  await appendFile(path, `${line}\n`);
}

async function runCase(
  path: string,
  results: CaseResult[],
  name: string,
  body: () => Promise<CaseOutcome>,
): Promise<CaseResult> {
  let result: CaseResult;
  try {
    const outcome = await body();
    result = { name, status: 'pass', ...outcome, failure: null };
  } catch (error) {
    result = { name, status: 'fail', elapsedMs: null, facts: {}, failure: messageOf(error) };
  }
  results.push(result);
  await writeCase(path, result);
  return result;
}

async function skipCase(path: string, results: CaseResult[], name: string): Promise<void> {
  const result: CaseResult = { name, status: 'skipped', elapsedMs: null, facts: {}, failure: null };
  results.push(result);
  await writeCase(path, result);
}

function elapsedSince(event: SocketEvent, since: number): number {
  return Math.round(event.at - since);
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

function summary(mode: string, results: readonly CaseResult[]): Facts {
  return {
    event: 'summary',
    mode,
    passed: results.filter((r) => r.status === 'pass').length,
    failed: results.filter((r) => r.status === 'fail').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
  };
}

/** Waits for `realtime.listen.down` after `t1` and a later `realtime.listen.up` in one log. */
async function listenerOutage(
  path: string,
  t1: number,
  deadlineAt: number,
): Promise<{ downAt: number; upAt: number } | null> {
  return pollUntil(
    async () => {
      const lines = await readLog(path, Math.floor(t1));
      const down = firstLineAfter(lines, Math.floor(t1), (l) => l.event === 'realtime.listen.down');
      if (down === null) {
        return null;
      }
      const up = firstLineAfter(lines, down.time, (l) => l.event === 'realtime.listen.up');
      return up === null ? null : { downAt: down.time, upAt: up.time };
    },
    deadlineAt,
    LOG_POLL_MS * 4,
  );
}

/** Drives one script socket through a listener outage: waits for `resync`, or reopens after 1013. */
async function recoverSocket(
  socket: CheckSocket,
  t1: number,
  deadlineAt: number,
): Promise<Recovery> {
  for (;;) {
    const recovery = classifyRecovery(socket.events, t1);
    if (recovery !== 'none') {
      return recovery;
    }
    if (now() >= deadlineAt) {
      return 'none';
    }
    if (!socket.isOpen()) {
      try {
        await socket.reconnect(Math.random, deadlineAt);
      } catch {
        return classifyRecovery(socket.events, t1);
      }
      continue;
    }
    await sleep(READ_POLL_MS);
  }
}

// --- Mode two-api -------------------------------------------------------------------------------

async function twoApi(args: Extract<RealtimeCheckArgs, { mode: 'two-api' }>): Promise<number> {
  await mkdir(args.outDir, { recursive: true });
  const resultPath = join(args.outDir, 'result.jsonl');
  const results: CaseResult[] = [];
  const stackOrigin = originOf(PORTS.stack);
  const secondOrigin = originOf(PORTS.second);
  if (!(await answers(`${stackOrigin}/readyz`, 200))) {
    throw new PreconditionError('the seeded stack does not answer on port 8080');
  }
  const env = apiProcessEnv(
    stackEnv({ mode: 'seeded', role: 'api', base: process.env, reviewCode: null }),
    { port: PORTS.second, publicUrl: secondOrigin },
  );
  const runStart = Math.floor(now());
  let second = await startApi(env, 'second', args.outDir);

  let x: Session;
  let y: Session;
  let conversationId: string;
  try {
    x = await signIn(stackOrigin, TWO_API_CAST.sender);
    y = await signIn(secondOrigin, TWO_API_CAST.recipient);
    conversationId = await activeConversation(x, y.userId);
  } catch (error) {
    throw error instanceof PreconditionError ? error : new PreconditionError(messageOf(error));
  }
  const xs = new CheckSocket(PORTS.stack, x.token);
  const ys = new CheckSocket(PORTS.second, y.token);
  try {
    await xs.open();
    await ys.open();
  } catch (error) {
    throw new PreconditionError(`a script socket did not open: ${messageOf(error)}`);
  }

  await runCase(resultPath, results, 'sockets are on their processes', async () => {
    const started = now();
    const found = await pollUntil(
      async () => {
        const secondLines = await readLog(second.logPath, runStart);
        const onSecond = secondLines.some((l) => l.event === 'ws.open' && l.userId === y.userId);
        const stackLines = await readLog(args.stackLog, runStart);
        const onStack =
          args.stackLog === null ||
          stackLines.some((l) => l.event === 'ws.open' && l.userId === x.userId);
        return onSecond && onStack ? true : null;
      },
      started + SOCKET_OPEN_DEADLINE_MS,
      LOG_POLL_MS,
    );
    if (found === null) {
      throw new CheckFailure('a ws.open line was missing from a process log within 5 seconds');
    }
    return {
      elapsedMs: Math.round(now() - started),
      facts: { second: true, stack: args.stackLog === null ? 'skipped' : true },
    };
  });

  // One direction: `from` sends through `fromOrigin`, `to` hears it, then marks it read.
  const direction = async (
    label: { message: string; unread: string; read: string },
    from: { session: Session; origin: string; socket: CheckSocket },
    to: { session: Session; origin: string; socket: CheckSocket },
    body: string,
  ): Promise<void> => {
    const messageId = newId();
    const sentAt = now();
    const sent = await settle(
      sendMessage(from.session, from.origin, conversationId, messageId, body),
    );
    await runCase(resultPath, results, label.message, async () => {
      if (!sent.ok) {
        throw sent.error;
      }
      const event = await to.socket.waitFor(
        frameOf('message', conversationId, messageId),
        sentAt,
        FRAME_DEADLINE_MS,
      );
      return { elapsedMs: elapsedSince(event, sentAt), facts: { messageId } };
    });
    await runCase(resultPath, results, label.unread, async () => {
      if (!sent.ok) {
        throw sent.error;
      }
      const event = await to.socket.waitFor(
        frameOf('unread', null, null),
        sentAt,
        FRAME_DEADLINE_MS,
      );
      const counted = await unreadMessages(to.session, to.origin);
      const frame = to.socket.latestFrame('unread', sentAt);
      const framed = frame === null ? null : frame.messages;
      if (framed !== counted) {
        throw new CheckFailure('the unread frame disagreed with GET /v1/messages/unread-count');
      }
      return {
        elapsedMs: elapsedSince(event, sentAt),
        facts: { frameMessages: typeof framed === 'number' ? framed : null, apiMessages: counted },
      };
    });
    await runCase(resultPath, results, label.read, async () => {
      if (!sent.ok) {
        throw sent.error;
      }
      const readAt = now();
      await markRead(to.session, to.origin, conversationId, messageId);
      const event = await from.socket.waitFor(
        frameOf('read', conversationId, messageId),
        readAt,
        FRAME_DEADLINE_MS,
      );
      return { elapsedMs: elapsedSince(event, readAt), facts: { messageId } };
    });
  };

  const onStack = { session: x, origin: stackOrigin, socket: xs };
  const onSecond = { session: y, origin: secondOrigin, socket: ys };
  await direction(
    {
      message: 'message from the stack reaches the second process',
      unread: 'unread from the stack reaches the second process',
      read: 'read from the second process reaches the stack',
    },
    onStack,
    onSecond,
    'Realtime check 1',
  );
  await direction(
    {
      message: 'message from the second process reaches the stack',
      unread: 'unread from the second process reaches the stack',
      read: 'read from the stack reaches the second process',
    },
    onSecond,
    onStack,
    'Realtime check 2',
  );

  // Shutdown: SIGTERM at t0, the socket closes with 1001, the process exits 0 and starts again,
  // and the client reopens by its own rules.
  const t0 = now();
  const old = second;
  old.child.kill('SIGTERM');
  const closing = settle(ys.waitFor((e) => e.kind === 'close', t0, SHUTDOWN_CLOSE_DEADLINE_MS));
  const exiting = exitWithin(old, STOP_DEADLINE_MS);
  const restarting = settle(
    exiting.then(async (code) => {
      if (code === 'timeout') {
        old.child.kill('SIGKILL');
        await old.exited;
      }
      second = await startApi(env, 'second', args.outDir);
      return second;
    }),
  );
  const reconnecting = settle(
    closing.then(async (closed) => {
      if (!closed.ok) {
        throw closed.error;
      }
      await ys.reconnect(Math.random, t0 + RECONNECT_DEADLINE_MS);
    }),
  );

  await runCase(resultPath, results, 'shutdown closes with 1001', async () => {
    const closed = await closing;
    if (!closed.ok) {
      throw closed.error;
    }
    const code = closed.value.kind === 'close' ? closed.value.code : null;
    const exitCode = await exiting;
    if (code !== WS_CLOSE.goingAway) {
      throw new CheckFailure(`the socket closed with ${String(code)}, not 1001`);
    }
    if (exitCode !== 0) {
      throw new CheckFailure(
        exitCode === 'timeout'
          ? 'the second process did not exit within 35 seconds'
          : `the second process exited with ${String(exitCode)}`,
      );
    }
    return { elapsedMs: elapsedSince(closed.value, t0), facts: { closeCode: code, exitCode } };
  });

  await runCase(resultPath, results, 'clients reconnect within 10 seconds', async () => {
    const restarted = await restarting;
    if (!restarted.ok) {
      throw restarted.error;
    }
    const reopened = await reconnecting;
    if (!reopened.ok) {
      throw reopened.error;
    }
    const openEvent = [...ys.events].reverse().find((e) => e.kind === 'open');
    const reopenMs = openEvent === undefined ? null : elapsedSince(openEvent, t0);
    if (reopenMs === null || reopenMs > RECONNECT_DEADLINE_MS) {
      throw new CheckFailure('the socket did not reopen within 10 seconds');
    }
    const logged = await pollUntil(
      async () => {
        const lines = await readLog(second.logPath, Math.floor(t0));
        return lines.some((l) => l.event === 'ws.open' && l.userId === y.userId) ? true : null;
      },
      now() + SOCKET_OPEN_DEADLINE_MS,
      LOG_POLL_MS,
    );
    if (logged === null) {
      throw new CheckFailure('the restarted process logged no ws.open for the recipient');
    }
    const messageId = newId();
    const sentAt = now();
    await sendMessage(x, stackOrigin, conversationId, messageId, 'Realtime check 3');
    const event = await ys.waitFor(
      frameOf('message', conversationId, messageId),
      sentAt,
      FRAME_DEADLINE_MS,
    );
    return {
      elapsedMs: reopenMs,
      facts: { reopenMs, deliveryMs: elapsedSince(event, sentAt) },
    };
  });

  const restartName = 'listeners recover after a database restart';
  if (args.skipPostgresRestart) {
    await skipCase(resultPath, results, restartName);
  } else {
    await runCase(resultPath, results, restartName, async () => {
      const t1 = now();
      const deadlineAt = t1 + DATABASE_RESTART_DEADLINE_MS;
      if (!(await restartPostgres())) {
        throw new CheckFailure('docker compose restart postgres failed');
      }
      if (!(await waitForDatabase(args.databaseUrl, deadlineAt))) {
        throw new CheckFailure('the database did not answer within 60 seconds');
      }
      const [secondOutage, stackOutage, xRecovery, yRecovery] = await Promise.all([
        listenerOutage(second.logPath, t1, deadlineAt),
        args.stackLog === null
          ? Promise.resolve(null)
          : listenerOutage(args.stackLog, t1, deadlineAt),
        recoverSocket(xs, t1, deadlineAt),
        recoverSocket(ys, t1, deadlineAt),
      ]);
      if (secondOutage === null) {
        throw new CheckFailure('the second process logged no listen.down then listen.up');
      }
      if (args.stackLog !== null && stackOutage === null) {
        throw new CheckFailure('the stack logged no listen.down then listen.up');
      }
      if (xRecovery === 'none' || yRecovery === 'none') {
        throw new CheckFailure('a script socket neither resynced nor reopened');
      }
      const toSecond = newId();
      const sentToSecond = now();
      await sendMessage(x, stackOrigin, conversationId, toSecond, 'Realtime check 4', true);
      const heardOnSecond = await ys.waitFor(
        frameOf('message', conversationId, toSecond),
        sentToSecond,
        FRAME_DEADLINE_MS,
      );
      const toStack = newId();
      const sentToStack = now();
      await sendMessage(y, secondOrigin, conversationId, toStack, 'Realtime check 5', true);
      const heardOnStack = await xs.waitFor(
        frameOf('message', conversationId, toStack),
        sentToStack,
        FRAME_DEADLINE_MS,
      );
      return {
        elapsedMs: Math.round(now() - t1),
        facts: {
          stackRecovery: xRecovery,
          secondRecovery: yRecovery,
          secondListenerDownMs: Math.round(secondOutage.upAt - secondOutage.downAt),
          stackListenerDownMs:
            stackOutage === null ? null : Math.round(stackOutage.upAt - stackOutage.downAt),
          deliveryToSecondMs: elapsedSince(heardOnSecond, sentToSecond),
          deliveryToStackMs: elapsedSince(heardOnStack, sentToStack),
        },
      };
    });
  }

  await runCase(resultPath, results, 'frames carry ids and counts only', () => {
    const violations = [...xs.violations, ...ys.violations];
    if (violations.length > 0) {
      return Promise.reject(new CheckFailure(violations[0] ?? 'a frame was refused'));
    }
    return Promise.resolve({
      elapsedMs: null,
      facts: { frames: xs.frameCount + ys.frameCount },
    });
  });

  await Promise.all([xs.close(WS_CLOSE.normal), ys.close(WS_CLOSE.normal)]);
  await stopApi(second);
  print(summary('two-api', results));
  return results.some((r) => r.status === 'fail') ? 1 : 0;
}

// --- Control pipes ------------------------------------------------------------------------------

/** The lines written to a named pipe, opened again at each end of file. */
async function* pipeLines(path: string): AsyncGenerator<string> {
  for (;;) {
    const stream = createReadStream(path, { encoding: 'utf8' });
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    try {
      for await (const line of lines) {
        const command = line.trim();
        if (command !== '') {
          yield command;
        }
      }
    } finally {
      lines.close();
      stream.destroy();
    }
  }
}

function onStopSignal(handler: () => void): void {
  let stopping = false;
  const once = (): void => {
    if (!stopping) {
      stopping = true;
      handler();
    }
  };
  process.on('SIGINT', once);
  process.on('SIGTERM', once);
}

// --- Mode second-api ----------------------------------------------------------------------------

async function secondApi(
  args: Extract<RealtimeCheckArgs, { mode: 'second-api' }>,
): Promise<number> {
  await mkdir(args.outDir, { recursive: true });
  const controlPath = join(args.outDir, 'control.jsonl');
  const secondOrigin = originOf(PORTS.second);
  const env = apiProcessEnv(
    stackEnv({ mode: 'seeded', role: 'api', base: process.env, reviewCode: null }),
    { port: PORTS.second, publicUrl: secondOrigin },
  );
  const runStart = Math.floor(now());
  const holder = { api: await startApi(env, 'second', args.outDir) };
  onStopSignal(() => {
    void stopAllApis().then(() => process.exit(130));
  });
  print({ event: 'ready', process: 'second', port: PORTS.second });
  let commands = 0;
  let failed = 0;

  const answer = async (value: Record<string, unknown> & { pass: boolean }): Promise<void> => {
    commands += 1;
    if (!value.pass) {
      failed += 1;
    }
    const line = print(value);
    await appendFile(controlPath, `${line}\n`);
  };

  const socketsAt = async (
    at: number,
  ): Promise<{ userId: string; process: 'stack' | 'second'; sockets: number }[]> => {
    const stack = openSocketsByUser(await readLog(args.stackLog), at);
    const second = openSocketsByUser(await readLog(holder.api.logPath, runStart), at);
    return [
      ...[...stack].map(([userId, sockets]) => ({ userId, process: 'stack' as const, sockets })),
      ...[...second].map(([userId, sockets]) => ({ userId, process: 'second' as const, sockets })),
    ];
  };

  const handleText = (handles: ReadonlyMap<string, string>, userId: string): string =>
    handles.get(userId) ?? 'unknown';

  for await (const command of pipeLines(args.control)) {
    if (command === 'stop') {
      break;
    }
    try {
      if (command === 'report-sockets') {
        const sockets = await socketsAt(now());
        const handles = await handlesOf(
          args.databaseUrl,
          sockets.map((s) => s.userId),
        );
        await answer({
          event: 'report-sockets',
          pass: true,
          sockets: sockets.map((s) => ({
            handle: handleText(handles, s.userId),
            process: s.process,
            sockets: s.sockets,
          })),
        });
      } else if (command === 'restart-api') {
        const t0 = now();
        const noted = (await socketsAt(t0)).filter((s) => s.process === 'second');
        const old = holder.api;
        await stopApi(old);
        holder.api = await startApi(env, 'second', args.outDir);
        const deadlineAt = t0 + RECONNECT_DEADLINE_MS + 5_000;
        type Seen = { closeCode: number | null; reopenMs: number | null };
        const seen = new Map<string, Seen>();
        await pollUntil(
          async () => {
            const lines = await readLog(holder.api.logPath, Math.floor(t0));
            for (const user of noted) {
              const close = firstLineAfter(
                lines,
                Math.floor(t0),
                (l) => l.event === 'ws.close' && l.userId === user.userId,
              );
              const open = firstLineAfter(
                lines,
                Math.floor(t0),
                (l) => l.event === 'ws.open' && l.userId === user.userId,
              );
              seen.set(user.userId, {
                closeCode: close?.closeCode ?? null,
                reopenMs: open === null ? null : Math.round(open.time - t0),
              });
            }
            return [...seen.values()].every((s) => s.closeCode !== null && s.reopenMs !== null)
              ? true
              : null;
          },
          deadlineAt,
          LOG_POLL_MS * 2,
        );
        const handles = await handlesOf(
          args.databaseUrl,
          noted.map((s) => s.userId),
        );
        const users = noted.map((user) => {
          const s = seen.get(user.userId) ?? { closeCode: null, reopenMs: null };
          return {
            handle: handleText(handles, user.userId),
            closeCode: s.closeCode,
            reopenMs: s.reopenMs,
            pass:
              s.closeCode === WS_CLOSE.goingAway &&
              s.reopenMs !== null &&
              s.reopenMs <= RECONNECT_DEADLINE_MS,
          };
        });
        await answer({
          event: 'restart-api',
          pass: users.every((u) => u.pass),
          users,
        });
      } else if (command === 'restart-postgres') {
        const t1 = now();
        const noted = await socketsAt(t1);
        const deadlineAt = t1 + DATABASE_RESTART_DEADLINE_MS;
        const restarted = await restartPostgres();
        const databaseBack = restarted && (await waitForDatabase(args.databaseUrl, deadlineAt));
        const [stackOutage, secondOutage] = await Promise.all([
          listenerOutage(args.stackLog, t1, deadlineAt),
          listenerOutage(holder.api.logPath, t1, deadlineAt),
        ]);
        const upOf = (process: 'stack' | 'second'): number | null =>
          (process === 'stack' ? stackOutage : secondOutage)?.upAt ?? null;
        const classify = async (): Promise<Map<string, Recovery>> => {
          const lines = {
            stack: await readLog(args.stackLog, Math.floor(t1)),
            second: await readLog(holder.api.logPath, Math.floor(t1)),
          };
          const recoveries = new Map<string, Recovery>();
          for (const user of noted) {
            const own = lines[user.process];
            const close = firstLineAfter(
              own,
              Math.floor(t1),
              (l) =>
                l.event === 'ws.close' &&
                l.userId === user.userId &&
                l.closeCode === WS_CLOSE.tryAgainLater,
            );
            const reopen =
              close === null
                ? null
                : firstLineAfter(
                    own,
                    close.time,
                    (l) => l.event === 'ws.open' && l.userId === user.userId,
                  );
            const up = upOf(user.process);
            const resynced =
              up !== null &&
              countRequests(own, {
                userId: user.userId,
                method: 'GET',
                route: /^\/v1\/messages\/unread-count$/,
                from: up,
                to: up + RESYNC_FETCH_WINDOW_MS,
              }) > 0;
            recoveries.set(
              `${user.process}:${user.userId}`,
              reopen !== null ? 'reopened' : resynced ? 'resync' : 'none',
            );
          }
          return recoveries;
        };
        const ups = [upOf('stack'), upOf('second')].filter((v): v is number => v !== null);
        const settleAt = Math.min(
          deadlineAt,
          (ups.length === 0 ? now() : Math.max(...ups)) + RESYNC_FETCH_WINDOW_MS + 1_000,
        );
        const recoveries =
          (await pollUntil(
            async () => {
              const found = await classify();
              return [...found.values()].every((r) => r !== 'none') ? found : null;
            },
            settleAt,
            LOG_POLL_MS * 4,
          )) ?? (await classify());
        const handles = await handlesOf(
          args.databaseUrl,
          noted.map((s) => s.userId),
        );
        const users = noted.map((user) => ({
          handle: handleText(handles, user.userId),
          process: user.process,
          recovery: recoveries.get(`${user.process}:${user.userId}`) ?? 'none',
        }));
        await answer({
          event: 'restart-postgres',
          pass:
            databaseBack &&
            stackOutage !== null &&
            secondOutage !== null &&
            users.every((u) => u.recovery !== 'none'),
          databaseBack,
          stackListenerDownMs:
            stackOutage === null ? null : Math.round(stackOutage.upAt - stackOutage.downAt),
          secondListenerDownMs:
            secondOutage === null ? null : Math.round(secondOutage.upAt - secondOutage.downAt),
          users,
        });
      } else {
        await answer({ event: 'control', pass: false, failure: 'unknown command' });
      }
    } catch (error) {
      await answer({ event: 'control', pass: false, failure: messageOf(error) });
    }
  }
  await stopApi(holder.api);
  print({ event: 'summary', mode: 'second-api', commands, failed });
  return 0;
}

// --- Mode poll-proxy ----------------------------------------------------------------------------

type Platform = 'ios' | 'android' | 'web' | 'unknown';

function platformOf(req: IncomingMessage): Platform {
  const header = req.headers['x-os-client'];
  let value = typeof header === 'string' ? header : null;
  if (value === null) {
    try {
      value = new URL(req.url ?? '/', 'http://localhost').searchParams.get('client');
    } catch {
      value = null;
    }
  }
  const platform = value?.split('/')[0];
  return platform === 'ios' || platform === 'android' || platform === 'web' ? platform : 'unknown';
}

async function pollProxy(
  args: Extract<RealtimeCheckArgs, { mode: 'poll-proxy' }>,
): Promise<number> {
  await mkdir(args.outDir, { recursive: true });
  if (!(await answers(`${originOf(PORTS.stack)}/readyz`, 200))) {
    throw new PreconditionError('the seeded stack does not answer on port 8080');
  }
  if (!(await portFree(PORTS.pollProxy))) {
    throw new PreconditionError(`port ${String(PORTS.pollProxy)} is in use`);
  }
  const env = apiProcessEnv(
    stackEnv({ mode: 'seeded', role: 'api', base: process.env, reviewCode: null }),
    { port: PORTS.pollApi, publicUrl: originOf(PORTS.pollProxy) },
  );
  const api = await startApi(env, 'c', args.outDir);
  const refusals: Record<Platform, number> = { ios: 0, android: 0, web: 0, unknown: 0 };

  const server = createServer((req, res) => {
    const upstream = httpRequest(
      {
        host: '127.0.0.1',
        port: PORTS.pollApi,
        method: req.method,
        path: req.url,
        headers: forwardRequestHeaders(req.headers, req.socket.remoteAddress),
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, withoutHopByHop(answer.headers));
        answer.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (res.headersSent) {
        res.destroy();
      } else {
        res.writeHead(502).end();
      }
    });
    req.pipe(upstream);
  });
  server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
    const platform = platformOf(req);
    refusals[platform] += 1;
    print({ event: 'proxy.upgrade_refused', platform, at: Math.round(now()) });
    socket.end(refusedUpgradeResponse());
  });
  await new Promise<void>((done, fail) => {
    server.once('error', () => {
      fail(new PreconditionError(`port ${String(PORTS.pollProxy)} could not be served`));
    });
    server.listen(PORTS.pollProxy, '127.0.0.1', () => {
      done();
    });
  });

  const shutDown = async (): Promise<void> => {
    await new Promise<void>((done) => {
      server.close(() => {
        done();
      });
      server.closeAllConnections();
    });
    await stopApi(api);
    print({ event: 'summary', mode: 'poll-proxy', refusals });
  };

  // Self-test: plain requests pass through, an upgrade is refused and counted.
  const proxyOrigin = originOf(PORTS.pollProxy);
  const failures: string[] = [];
  if (!(await answers(`${proxyOrigin}/readyz`, 200))) {
    failures.push('GET /readyz through the proxy was not 200');
  }
  try {
    const me = await fetch(`${proxyOrigin}/v1/me`, {
      headers: { 'X-OS-Client': CHECK_CLIENT },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
    const body: unknown = await me.json();
    const error = isRecord(body) ? body.error : null;
    if (me.status !== 401 || !isRecord(error) || error.code !== 'unauthenticated') {
      failures.push('GET /v1/me without a token was not 401 unauthenticated');
    }
  } catch {
    failures.push('GET /v1/me through the proxy failed');
  }
  const probeSocket = new CheckSocket(PORTS.pollProxy, 'a'.repeat(TOKEN_LENGTH));
  try {
    await probeSocket.open(5_000);
    failures.push('a socket opened through the proxy');
    await probeSocket.close(WS_CLOSE.normal);
  } catch {
    if (probeSocket.lastCloseCode === WS_CLOSE.normal) {
      failures.push('the refused socket closed with 1000');
    }
  }
  const refused = refusals.ios + refusals.android + refusals.web + refusals.unknown;
  if (refused !== 1) {
    failures.push('the proxy did not count exactly one refusal');
  }
  print({
    event: 'self-test',
    pass: failures.length === 0,
    refusedCloseCode: probeSocket.lastCloseCode,
    refusals: refused,
    failure: failures[0] ?? null,
  });
  if (failures.length > 0) {
    await shutDown();
    return 1;
  }
  print({ event: 'ready', proxy: PORTS.pollProxy, api: PORTS.pollApi });

  await new Promise<void>((done) => {
    onStopSignal(done);
    if (args.control !== null) {
      const control = args.control;
      void (async () => {
        for await (const command of pipeLines(control)) {
          if (command === 'stop') {
            break;
          }
        }
        done();
      })();
    }
  });
  await shutDown();
  return 0;
}

// --- Mode probe ---------------------------------------------------------------------------------

async function nextLine(path: string): Promise<void> {
  for await (const line of pipeLines(path)) {
    if (line !== '') {
      return;
    }
  }
}

async function probe(args: Extract<RealtimeCheckArgs, { mode: 'probe' }>): Promise<number> {
  if (!(await answers(`${args.via}/readyz`, 200))) {
    throw new PreconditionError('the probe origin does not answer');
  }
  let sender: Session;
  let recipientId: string;
  let conversationId: string;
  try {
    sender = await signIn(args.via, args.from);
    recipientId = await userIdByEmail(args.databaseUrl, args.to);
    conversationId = await activeConversation(sender, recipientId);
  } catch (error) {
    throw error instanceof PreconditionError ? error : new PreconditionError(messageOf(error));
  }
  const measurements: ProbeMeasurement[] = [];
  const lines: string[] = [];
  let withinIndex = 0;
  for (const [index, expect] of args.expect.entries()) {
    if (index > 0 && args.between !== null) {
      await nextLine(args.between);
    }
    const messageId = newId();
    await sendMessage(
      sender,
      args.via,
      conversationId,
      messageId,
      `Realtime probe ${String(index + 1)}`,
    );
    const t0 = now();
    print({ event: 'probe.sent', index, messageId });
    if (expect === 'send') {
      const m: ProbeMeasurement = {
        index,
        expect,
        withinMs: 0,
        messageId,
        elapsedMs: 0,
        pollRequestsBefore: 0,
        pollRequestsDuring: 0,
        openSockets: 0,
        pass: true,
        failure: null,
      };
      measurements.push(m);
      lines.push(print({ event: 'probe.measurement', ...m }));
      continue;
    }
    const withinMs = args.within[withinIndex] ?? 0;
    withinIndex += 1;
    let elapsedMs: number | null = null;
    if (expect === 'read') {
      const readAt = await pollUntil(
        async () => {
          const rows = await readOnlyQuery(
            args.databaseUrl,
            `select coalesce(last_read_id >= :'m'::uuid, false) as read from conversation_members where conversation_id = :'c' and user_id = :'u'`,
            { m: messageId, c: conversationId, u: recipientId },
          );
          return rows[0]?.read === true ? now() : null;
        },
        t0 + withinMs + 5_000,
        READ_POLL_MS,
      );
      elapsedMs = readAt === null ? null : Math.round(readAt - t0);
    } else {
      const line = await pollUntil(
        async () =>
          firstLineAfter(
            await readLogs(args.logs),
            Math.floor(t0),
            (l) =>
              l.event === 'request.done' &&
              l.userId === recipientId &&
              l.method === 'GET' &&
              l.route === UNREAD_ROUTE &&
              l.status === 200,
          ),
        t0 + withinMs + 5_000,
        LOG_POLL_MS,
      );
      elapsedMs = line === null ? null : Math.round(line.time - t0);
    }
    const logLines = await readLogs(args.logs);
    const pollQuery = { userId: recipientId, method: 'GET', route: THREAD_POLL_ROUTE };
    const measured = evaluateProbe(
      {
        index,
        expect,
        withinMs,
        messageId,
        elapsedMs,
        pollRequestsBefore: countRequests(logLines, {
          ...pollQuery,
          from: t0 - POLL_WINDOW_BEFORE_MS,
          to: t0,
        }),
        pollRequestsDuring: countRequests(logLines, {
          ...pollQuery,
          from: t0,
          to: t0 + (elapsedMs ?? withinMs + 5_000) + 1,
        }),
        openSockets: openSocketsByUser(logLines, t0).get(recipientId) ?? 0,
      },
      { requireLive: args.requireLive, expectSocket: args.expectSocket },
    );
    measurements.push(measured);
    lines.push(print({ event: 'probe.measurement', ...measured }));
  }
  if (args.out !== null) {
    await mkdir(dirname(args.out), { recursive: true });
    await appendFile(args.out, lines.map((line) => `${line}\n`).join(''));
  }
  return measurements.every((m) => m.pass) ? 0 : 1;
}

// --- Entry --------------------------------------------------------------------------------------

/** Runs one mode; resolves with the exit code (0 pass, 1 a failure, 2 a precondition, 3 arguments). */
export async function main(argv: readonly string[]): Promise<number> {
  let args: RealtimeCheckArgs;
  try {
    args = parseRealtimeCheckArgs(argv);
  } catch (error) {
    printError(error);
    return 3;
  }
  if (args.mode !== 'poll-proxy' && args.mode !== 'second-api') {
    onStopSignal(() => {
      void stopAllApis().then(() => process.exit(130));
    });
  }
  try {
    switch (args.mode) {
      case 'two-api':
        return await twoApi(args);
      case 'second-api':
        return await secondApi(args);
      case 'poll-proxy':
        return await pollProxy(args);
      case 'probe':
        return await probe(args);
    }
  } catch (error) {
    printError(error);
    return error instanceof PreconditionError ? 2 : 1;
  } finally {
    await stopAllApis();
  }
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)));
}
