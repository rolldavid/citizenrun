// The one sign-in the measuring scripts share (10 section 8.1): an allow-listed measurement account
// signs in through the review-account mechanism with PERF_REVIEW_CODE (TC-32), and an account that
// opens a screen is brought to the end of onboarding (03a section 3.6).
//   tsx scripts/perf/perf-account.ts --base-url <url> --email <address> [--point <n>]
// Nothing it prints or throws holds an address, a coordinate, a token or a code. Importing this file
// runs nothing.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LEGAL_VERSIONS } from '@citizenrun/shared';
import { PERF_POINTS } from './points.ts';
import type { PerfPoint } from './points.ts';

/** The measurement accounts (10 TC-32; 01 section 6.4). */
export const PERF_ACCOUNT_PATTERN = /^(perf_01|load_(0[1-9]|[1-4][0-9]|50))@example\.test$/;

export type PerfClient = 'ios' | 'web';
export type ApiResponse = { status: number; body: unknown };
/** One request to the API; the caller's implementation adds the client headers and the session. */
export type ApiCall = (
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
) => Promise<ApiResponse>;

/** Its message names a route pattern, a status and an error code, never a value. */
export class PerfAccountError extends Error {}

export type OnboardingAction =
  'skip-photo' | 'set-handle' | 'set-issues' | 'set-location' | 'skip-location';

const ISSUES_PICKED = 5;
const ISSUES_STARRED = 2;
// The client header of api.ts's PERF_CLIENT: the ios client gets its session as a bearer token.
const IOS_CLIENT = 'ios/1.4.0';

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function errorCodeOf(body: unknown): string {
  const code = field(field(body, 'error'), 'code');
  return typeof code === 'string' ? code : 'no_error_code';
}

function signInFailed(answer: ApiResponse): PerfAccountError {
  return new PerfAccountError(
    `sign-in failed: ${String(answer.status)} ${errorCodeOf(answer.body)}`,
  );
}

/** E-AUTH-01, then E-AUTH-02 with the review code. Returns the session token for 'ios'; null for 'web', whose cookie the caller's client keeps. */
export async function signIn(
  call: ApiCall,
  email: string,
  code: string,
  client: PerfClient,
): Promise<string | null> {
  const start = await call('POST', '/v1/auth/email/start', { email });
  if (start.status !== 200) {
    throw signInFailed(start);
  }
  const pendingToken = field(start.body, 'pendingToken');
  if (typeof pendingToken !== 'string') {
    throw new PerfAccountError('sign-in failed: 200 no_pending_token');
  }
  const signup = {
    age: { method: 'none', sourceTier: null },
    agreements: {
      termsVersion: LEGAL_VERSIONS.terms,
      contentPolicyVersion: LEGAL_VERSIONS.content_policy,
      privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
    },
  };
  const verify = (body: Record<string, unknown>): Promise<ApiResponse> =>
    call('POST', '/v1/auth/email/verify', body);

  let answer = await verify({ pendingToken, code });
  if (answer.status === 422 && errorCodeOf(answer.body) === 'signup_details_required') {
    // The account does not exist yet: its first sign-in creates it.
    answer = await verify({ pendingToken, code, signup });
    const fields = field(field(answer.body, 'error'), 'fields');
    if (answer.status === 400 && field(fields, 'signup.state') === 'required') {
      answer = await verify({ pendingToken, code, signup: { ...signup, state: 'NC' } });
    }
  }
  if (answer.status !== 200) {
    throw signInFailed(answer);
  }
  if (client === 'web') {
    return null;
  }
  const token = field(answer.body, 'token');
  if (typeof token !== 'string') {
    throw signInFailed(answer);
  }
  return token;
}

/** The local part: 'perf_01', 'load_07'. Throws PerfAccountError unless the address matches PERF_ACCOUNT_PATTERN. */
export function handleFor(email: string): string {
  if (!PERF_ACCOUNT_PATTERN.test(email)) {
    throw new PerfAccountError('the address is not an allow-listed measurement account');
  }
  return email.slice(0, email.indexOf('@'));
}

async function expectOk(
  call: ApiCall,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
): Promise<unknown> {
  const answer = await (body === undefined ? call(method, path) : call(method, path, body));
  if (answer.status !== 200) {
    throw new PerfAccountError(
      `${method} ${path} answered ${String(answer.status)} ${errorCodeOf(answer.body)}`,
    );
  }
  return answer.body;
}

const HANDLE_TRIES = 6;

/** Gives the account a handle: its local part, or that with a number when it is held or taken. */
async function setHandle(call: ApiCall, email: string): Promise<void> {
  const local = handleFor(email);
  let refused = '';
  // A deleted account's handle stays held after the account is gone (E-ME-08).
  for (let attempt = 1; attempt <= HANDLE_TRIES; attempt += 1) {
    const handle = attempt === 1 ? local : `${local}_${String(attempt)}`;
    const answer = await call('PUT', '/v1/me/handle', { handle });
    if (answer.status === 200) {
      return;
    }
    const code = errorCodeOf(answer.body);
    refused = `PUT /v1/me/handle answered ${String(answer.status)} ${code}`;
    if (answer.status !== 409 || (code !== 'handle_reserved' && code !== 'handle_taken')) {
      break;
    }
  }
  throw new PerfAccountError(refused);
}

async function readMe(call: ApiCall): Promise<{ step: string; email: string | null }> {
  const me = await expectOk(call, 'GET', '/v1/me');
  const step = field(me, 'onboardingStep');
  if (typeof step !== 'string') {
    throw new PerfAccountError('GET /v1/me answered without onboardingStep');
  }
  const email = field(me, 'email');
  return { step, email: typeof email === 'string' ? email : null };
}

/** The first five issues of the reference list by `sort`, the first two starred (E-ME-09). */
async function setIssues(call: ApiCall): Promise<void> {
  const list = await expectOk(call, 'GET', '/v1/issues');
  const items = field(list, 'items');
  if (!Array.isArray(items)) {
    throw new PerfAccountError('GET /v1/issues answered without items');
  }
  const issues = items
    .map((item) => ({ id: field(item, 'id'), sort: Number(field(item, 'sort')) }))
    .filter((item): item is { id: string; sort: number } => typeof item.id === 'string')
    .sort((a, b) => a.sort - b.sort)
    .slice(0, ISSUES_PICKED);
  if (issues.length < ISSUES_PICKED) {
    throw new PerfAccountError('GET /v1/issues answered fewer than five issues');
  }
  await expectOk(call, 'PUT', '/v1/me/issues', {
    issues: issues.map((issue, i) => ({ issueId: issue.id, starred: i < ISSUES_STARRED })),
  });
}

/** E-ME-13 at the point; the answer must be 200 with outcome `matched`. Returns the outcome. */
async function setLocation(call: ApiCall, point: PerfPoint): Promise<string> {
  const answer = await expectOk(call, 'PUT', '/v1/me/location', {
    lat: point.lat,
    lng: point.lng,
    precision: 'exact',
  });
  const outcome = field(answer, 'outcome');
  if (outcome !== 'matched') {
    throw new PerfAccountError(
      `PUT /v1/me/location answered outcome ${typeof outcome === 'string' ? outcome : 'none'} at point ${String(point.index)}`,
    );
  }
  return outcome;
}

/** Brings Me.onboardingStep to 'done' (03a section 3.6); with a point, the location step is E-ME-13 at that point, else a skip. */
export async function ensureOnboarded(
  call: ApiCall,
  options: { point: PerfPoint | null },
): Promise<{ stepsTaken: OnboardingAction[]; locationOutcome: string | null }> {
  const stepsTaken: OnboardingAction[] = [];
  let locationOutcome: string | null = null;
  const actedOn = new Set<string>();
  let me = await readMe(call);
  if (me.step === 'done') {
    if (options.point !== null) {
      // The account's districts follow the point even when onboarding is over.
      locationOutcome = await setLocation(call, options.point);
      stepsTaken.push('set-location');
    }
    return { stepsTaken, locationOutcome };
  }
  while (me.step !== 'done') {
    const step = me.step;
    if (actedOn.has(step)) {
      throw new PerfAccountError(`onboarding stuck at ${step}`);
    }
    actedOn.add(step);
    switch (step) {
      case 'photo':
        await expectOk(call, 'POST', '/v1/me/onboarding/skip', { step: 'photo' });
        stepsTaken.push('skip-photo');
        break;
      case 'handle':
        if (me.email === null) {
          throw new PerfAccountError('onboarding stuck at handle: the account has no email');
        }
        await setHandle(call, me.email);
        stepsTaken.push('set-handle');
        break;
      case 'issues':
        await setIssues(call);
        stepsTaken.push('set-issues');
        break;
      case 'location':
        if (options.point === null) {
          await expectOk(call, 'POST', '/v1/me/onboarding/skip', { step: 'location' });
          stepsTaken.push('skip-location');
        } else {
          locationOutcome = await setLocation(call, options.point);
          stepsTaken.push('set-location');
        }
        break;
      default:
        throw new PerfAccountError(`onboarding stuck at ${step}`);
    }
    me = await readMe(call);
    if (me.step === step) {
      throw new PerfAccountError(`onboarding stuck at ${step}`);
    }
  }
  return { stepsTaken, locationOutcome };
}

export type PerfAccountArgs = { baseUrl: string; email: string; point: number | null };

const VALUE_FLAGS: ReadonlySet<string> = new Set(['--base-url', '--email', '--point']);

/** Parses the CLI's arguments; each error names the flag and never repeats a value. */
export function parsePerfAccountArgs(argv: readonly string[]): PerfAccountArgs {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (!VALUE_FLAGS.has(arg)) {
      throw new PerfAccountError(
        `unknown argument: ${arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : 'an argument that is not a flag'}`,
      );
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new PerfAccountError(`${arg} needs a value`);
    }
    if (values.has(arg)) {
      throw new PerfAccountError(`${arg} is given twice`);
    }
    values.set(arg, value);
    i += 1;
  }
  const baseUrl = values.get('--base-url');
  if (baseUrl === undefined) {
    throw new PerfAccountError('--base-url is required');
  }
  let protocol: string;
  try {
    protocol = new URL(baseUrl).protocol;
  } catch {
    throw new PerfAccountError('--base-url is not a URL');
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new PerfAccountError('--base-url must be an http: or https: URL');
  }
  const email = values.get('--email');
  if (email === undefined) {
    throw new PerfAccountError('--email is required');
  }
  if (!PERF_ACCOUNT_PATTERN.test(email)) {
    throw new PerfAccountError(
      '--email must be perf_01@example.test or one of load_01@example.test to load_50@example.test',
    );
  }
  const pointText = values.get('--point');
  let point: number | null = null;
  if (pointText !== undefined) {
    if (!/^[0-9]{1,2}$/.test(pointText) || Number(pointText) >= PERF_POINTS.length) {
      throw new PerfAccountError(
        `--point must be an integer from 0 to ${String(PERF_POINTS.length - 1)}`,
      );
    }
    point = Number(pointText);
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ''), email, point };
}

export type PerfAccountDeps = {
  fetch: typeof fetch;
  env: Readonly<Record<string, string | undefined>>;
  print: (line: string) => void;
};

/** An `ios` ApiCall on `fetch`: the client header, and the bearer token once signed in. */
function iosCall(
  deps: PerfAccountDeps,
  baseUrl: string,
): { call: ApiCall; useToken: (token: string) => void } {
  let token: string | null = null;
  const call: ApiCall = async (method, path, body) => {
    const headers: Record<string, string> = { 'X-OS-Client': IOS_CLIENT };
    if (token !== null) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    let response: Response;
    try {
      response = await deps.fetch(`${baseUrl}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'manual',
      });
    } catch {
      throw new PerfAccountError(`${method} ${path} failed: no answer`);
    }
    const text = await response.text();
    let parsed: unknown = null;
    if (text !== '') {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    return { status: response.status, body: parsed };
  };
  return {
    call,
    useToken: (value) => {
      token = value;
    },
  };
}

const EXIT_DONE = 0;
const EXIT_ARGS = 2;
const EXIT_SIGN_IN = 3;
const EXIT_ONBOARDING = 4;

/** CLI: 0 done, 2 bad arguments, 3 sign-in failed, 4 an onboarding step failed. */
export async function main(argv: readonly string[], deps: PerfAccountDeps): Promise<number> {
  let args: PerfAccountArgs;
  try {
    args = parsePerfAccountArgs(argv);
  } catch (error) {
    if (error instanceof PerfAccountError) {
      deps.print(`perf-account: ${error.message}`);
      return EXIT_ARGS;
    }
    throw error;
  }
  const code = deps.env.PERF_REVIEW_CODE;
  if (code === undefined || !/^[0-9]{6}$/.test(code)) {
    deps.print('perf-account: PERF_REVIEW_CODE is not set');
    return EXIT_SIGN_IN;
  }
  const { call, useToken } = iosCall(deps, args.baseUrl);
  try {
    const token = await signIn(call, args.email, code, 'ios');
    if (token === null) {
      throw new PerfAccountError('sign-in failed: 200 no_token');
    }
    useToken(token);
  } catch (error) {
    if (error instanceof PerfAccountError) {
      deps.print(`perf-account: ${error.message}`);
      return EXIT_SIGN_IN;
    }
    throw error;
  }
  const point = args.point === null ? null : (PERF_POINTS[args.point] ?? null);
  let result: Awaited<ReturnType<typeof ensureOnboarded>>;
  try {
    result = await ensureOnboarded(call, { point });
  } catch (error) {
    if (error instanceof PerfAccountError) {
      deps.print(`perf-account: ${error.message}`);
      return EXIT_ONBOARDING;
    }
    throw error;
  }
  const actions = result.stepsTaken.length === 0 ? 'nothing to do' : result.stepsTaken.join(',');
  const location =
    point === null || result.locationOutcome === null
      ? ''
      : ` location ${result.locationOutcome} at ${point.state}`;
  deps.print(`account ${handleFor(args.email)} done ${actions}${location}`);
  return EXIT_DONE;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), {
    fetch: globalThis.fetch,
    env: process.env,
    print: (line) => {
      console.log(line);
    },
  });
}
