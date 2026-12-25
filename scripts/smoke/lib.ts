// The run and alert smoke tool's shared helpers: the refusals, the read-only psql reader, the
// phone-client API caller, the sign-ins and the report. Nothing here prints, logs or throws a
// token, a code, an address or a feed URL. Importing this file runs nothing.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ISSUE_IDS, LEGAL_VERSIONS, MeSchema } from '@citizenrun/shared';
import type { Me } from '@citizenrun/shared';

export const LOCAL_BASE_URL = 'http://localhost:8080';
export const LOCAL_DATABASES = { standin: 'citizenrun_standin', seeded: 'citizenrun_e2e' } as const;
/** A phone value of the `X-OS-Client` header's pattern. */
export const PHONE_CLIENT = 'ios/1.0.0';
/** The review accounts of TC-32. */
export const REVIEW_ACCOUNT_PATTERN = /^(perf_01|load_(0[1-9]|[1-4][0-9]|50))@example\.test$/;

export class SmokeArgsError extends Error {
  override readonly name = 'SmokeArgsError';
}
export class SmokePreconditionError extends Error {
  override readonly name = 'SmokePreconditionError';
}
export class SmokeTransportError extends Error {
  override readonly name = 'SmokeTransportError';
}

const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);
// Query parameters with which `pg` and `psql` replace the URL's host, port or database, so a URL carrying one
// is refused: what the guard reads would not be where it connects.
const HOST_OVERRIDE_PARAMS: readonly string[] = ['host', 'hostaddr', 'port', 'dbname'];
const VARIABLE_NAME = /^[a-z_]+$/;
// A calendar feed token, a pending token or a forged unsubscribe token in a path.
const TOKEN_IN_PATH = /[A-Za-z0-9_-]{43,}/g;
const PSQL_TIMEOUT_SECONDS = '10';

function parseUrl(url: string, what: string): URL {
  try {
    return new URL(url);
  } catch {
    throw new SmokeArgsError(`${what} is not a URL`);
  }
}

/** Throws unless the URL is a postgres URL on this machine naming exactly the expected local database. */
export function assertLocalDatabaseUrl(url: string, expected: keyof typeof LOCAL_DATABASES): void {
  const parsed = parseUrl(url, '--database-url');
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new SmokeArgsError('--database-url must be a postgres URL');
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new SmokeArgsError('--database-url must name a database on localhost or 127.0.0.1');
  }
  if (HOST_OVERRIDE_PARAMS.some((name) => parsed.searchParams.has(name))) {
    throw new SmokeArgsError(
      '--database-url must not carry a host, hostaddr, port or dbname query parameter',
    );
  }
  if (decodeURIComponent(parsed.pathname.slice(1)) !== LOCAL_DATABASES[expected]) {
    throw new SmokeArgsError(`--database-url must name the ${expected} database`);
  }
}

/** `local` for exactly the local stack, `staging` for the staging host of brand.json; throws otherwise. */
export function assertAllowedBaseUrl(url: string, stagingHost: string | null): 'local' | 'staging' {
  if (url === LOCAL_BASE_URL) {
    return 'local';
  }
  if (stagingHost !== null && url === `https://${stagingHost}`) {
    return 'staging';
  }
  throw new SmokeArgsError('--base-url must be the local stack or the staging host');
}

/** Throws unless the URL is plain http on localhost or 127.0.0.1. */
export function assertLocalEndpoint(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SmokePreconditionError('an endpoint is not a URL');
  }
  if (parsed.protocol !== 'http:' || !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new SmokePreconditionError('an endpoint is not on this machine');
  }
}

/** '198.51.100.<n>' (TEST-NET-2), n an integer from 1 to 254. */
export function clientAddress(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 254) {
    throw new SmokeArgsError('a client address number must be an integer from 1 to 254');
  }
  return `198.51.100.${String(n)}`;
}

/** psql's arguments: the URL, quiet unaligned tuples, stop on error, each value as a variable, SQL from standard input. */
export function psqlArgs(databaseUrl: string, vars: Readonly<Record<string, string>>): string[] {
  const args = [databaseUrl, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'];
  for (const [name, value] of Object.entries(vars)) {
    if (!VARIABLE_NAME.test(name)) {
      throw new SmokeTransportError('a psql variable name is not valid');
    }
    args.push('-v', `${name}=${value}`);
  }
  args.push('-f', '-');
  return args;
}

/** Runs one select read-only through psql and answers its rows; a failure throws SmokeTransportError. */
export function runReadOnlyQuery<T>(
  databaseUrl: string,
  sql: string,
  vars: Readonly<Record<string, string>>,
): Promise<T[]> {
  const args = psqlArgs(databaseUrl, vars);
  return new Promise((resolvePromise, reject) => {
    const child = spawn('psql', args, {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PGOPTIONS: '-c default_transaction_read_only=on',
        PGCONNECT_TIMEOUT: PSQL_TIMEOUT_SECONDS,
      },
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', () => {
      reject(new SmokeTransportError('psql could not be started'));
    });
    child.on('close', (code) => {
      if (code !== 0) {
        const detail = Buffer.concat(err)
          .toString('utf8')
          .split('\n')
          .filter((line) => line.trim() !== '' && !line.includes(databaseUrl))
          .join(' ');
        reject(new SmokeTransportError(`psql failed: ${detail}`));
        return;
      }
      const text = Buffer.concat(out).toString('utf8').trim();
      try {
        const rows: unknown = JSON.parse(text === '' ? '[]' : text);
        if (!Array.isArray(rows)) {
          throw new TypeError('not an array');
        }
        resolvePromise(rows as T[]);
      } catch {
        reject(new SmokeTransportError('psql answered something that is not a JSON array'));
      }
    });
    child.stdin.end(`select coalesce(json_agg(t), '[]'::json) from (${sql}) t;\n`);
  });
}

export type ApiResponse<T> = { status: number; headers: Headers; json: T | null; text: string };
export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type Api = {
  request<T>(
    method: ApiMethod,
    path: string,
    opts: {
      token?: string;
      body?: unknown;
      headers?: Readonly<Record<string, string>>;
      noClientHeader?: boolean;
      expect: readonly number[];
    },
  ): Promise<ApiResponse<T>>;
};

/** The path as an error may name it: no query string and no token-shaped segment. */
export function safePath(path: string): string {
  const bare = path.split('?')[0] ?? '';
  return bare.replace(TOKEN_IN_PATH, ':token');
}

/** A phone client of the API at `baseUrl`, every request from `address`. */
export function createApi(
  baseUrl: string,
  address: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Api {
  return {
    async request<T>(
      method: ApiMethod,
      path: string,
      opts: {
        token?: string;
        body?: unknown;
        headers?: Readonly<Record<string, string>>;
        noClientHeader?: boolean;
        expect: readonly number[];
      },
    ): Promise<ApiResponse<T>> {
      const headers: Record<string, string> = { 'x-real-ip': address, ...opts.headers };
      if (opts.noClientHeader !== true) {
        headers['X-OS-Client'] = PHONE_CLIENT;
      }
      if (opts.token !== undefined) {
        headers.Authorization = `Bearer ${opts.token}`;
      }
      if (opts.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}${path}`, {
          method,
          headers,
          redirect: 'manual',
          ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
        });
      } catch {
        throw new SmokeTransportError(`${method} ${safePath(path)} failed: no answer`);
      }
      const text = await response.text();
      if (!opts.expect.includes(response.status)) {
        throw new SmokeTransportError(
          `${method} ${safePath(path)} answered ${String(response.status)}`,
        );
      }
      let json: T | null = null;
      if (text !== '') {
        try {
          json = JSON.parse(text) as T;
        } catch {
          json = null;
        }
      }
      return { status: response.status, headers: response.headers, json, text };
    },
  };
}

function stringField(value: unknown, key: string, what: string): string {
  const field =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : null;
  if (typeof field !== 'string') {
    throw new SmokeTransportError(`${what} answered without ${key}`);
  }
  return field;
}

async function startSignIn(api: Api, email: string): Promise<string> {
  const start = await api.request<unknown>('POST', '/v1/auth/email/start', {
    body: { email },
    expect: [200],
  });
  return stringField(start.json, 'pendingToken', 'POST /v1/auth/email/start');
}

/** E-AUTH-01, then E-AUTH-02 with the review code and the signup details; answers the session token. */
export async function signInReview(api: Api, email: string, code: string): Promise<string> {
  const pendingToken = await startSignIn(api, email);
  const signup = {
    age: { method: 'none', sourceTier: null },
    agreements: {
      termsVersion: LEGAL_VERSIONS.terms,
      contentPolicyVersion: LEGAL_VERSIONS.content_policy,
      privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
    },
    state: null,
  };
  const verify = await api.request<unknown>('POST', '/v1/auth/email/verify', {
    body: { pendingToken, code, signup },
    expect: [200],
  });
  return stringField(verify.json, 'token', 'POST /v1/auth/email/verify');
}

/** E-AUTH-01, the dev mailbox (E-AUTH-11), then E-AUTH-02; answers the session token. */
export async function signInSeed(api: Api, email: string): Promise<string> {
  const pendingToken = await startSignIn(api, email);
  const mailbox = await api.request<unknown>('POST', '/v1/dev/mailbox', {
    body: { to: email },
    noClientHeader: true,
    expect: [200],
  });
  const code = stringField(mailbox.json, 'code', 'POST /v1/dev/mailbox');
  const verify = await api.request<unknown>('POST', '/v1/auth/email/verify', {
    body: { pendingToken, code },
    expect: [200],
  });
  return stringField(verify.json, 'token', 'POST /v1/auth/email/verify');
}

/** GET /v1/me, parsed with MeSchema. */
export async function readMe(api: Api, token: string): Promise<Me> {
  const answer = await api.request<unknown>('GET', '/v1/me', { token, expect: [200] });
  return MeSchema.parse(answer.json);
}

const ONBOARDING_LIMIT = 6;

/** Follows the onboarding steps until `onboardingStep` is `done`; an account already done is left alone. */
export async function onboardIfNeeded(api: Api, token: string, handle: string): Promise<void> {
  let me = await readMe(api, token);
  for (let round = 0; me.onboardingStep !== 'done'; round += 1) {
    if (round >= ONBOARDING_LIMIT) {
      throw new SmokePreconditionError(`onboarding stuck at ${me.onboardingStep}`);
    }
    const step = me.onboardingStep;
    switch (step) {
      case 'photo':
      case 'location':
        await api.request('POST', '/v1/me/onboarding/skip', {
          token,
          body: { step },
          expect: [200, 204],
        });
        break;
      case 'handle':
        await api.request('PUT', '/v1/me/handle', { token, body: { handle }, expect: [200] });
        break;
      case 'issues':
        await api.request('PUT', '/v1/me/issues', {
          token,
          body: {
            issues: [
              { issueId: ISSUE_IDS[0], starred: true },
              { issueId: ISSUE_IDS[1], starred: false },
              { issueId: ISSUE_IDS[2], starred: false },
            ],
          },
          expect: [200],
        });
        break;
    }
    me = await readMe(api, token);
    if (me.onboardingStep === step) {
      throw new SmokePreconditionError(`onboarding stuck at ${step}`);
    }
  }
}

/** `domain` and `variants.staging.host` of brand.json at the repository root. */
export async function readBrand(
  repoRoot: string,
): Promise<{ domain: string | null; stagingHost: string | null }> {
  const brand: unknown = JSON.parse(await readFile(join(repoRoot, 'brand.json'), 'utf8'));
  const record = (value: unknown): Record<string, unknown> =>
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const domain = record(brand).domain;
  const host = record(record(record(brand).variants).staging).host;
  return {
    domain: typeof domain === 'string' ? domain : null,
    stagingHost: typeof host === 'string' ? host : null,
  };
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 'ExponentPushToken[smoke-' + 16 random hex + ']': the shape E-ME-15 takes, delivered nowhere. */
export function randomPushToken(): string {
  return `ExponentPushToken[smoke-${randomBytes(8).toString('hex')}]`;
}

export type CheckResult = {
  name: string;
  ok: boolean;
  facts: Record<string, unknown>;
  failures: string[];
};
export type SmokeReport = {
  tool: 'run-alerts';
  mode: 'standin' | 'seeded';
  dryRun: boolean;
  startedAt: string;
  gitSha: string;
  environment: 'local' | 'staging';
  checks: CheckResult[];
};

/** The report as indented JSON; throws when it holds `@` or any of the secrets. */
export function formatReport(report: SmokeReport, secrets: readonly string[]): string {
  const text = JSON.stringify(report, null, 2);
  if (text.includes('@')) {
    throw new Error('the report holds an address or a UID');
  }
  for (const secret of secrets) {
    if (secret !== '' && text.includes(secret)) {
      throw new Error('the report holds a secret');
    }
  }
  return text;
}
