// The media budgets' measuring tool (TEST-perf-media):
//   tsx scripts/perf/media.ts <photo|video> --base-url <url> --out <file>
//     [--email <address>[,<address>...]] [--address <n>]
// It signs in allow-listed measurement accounts through the review sign-in with PERF_REVIEW_CODE
// from the environment (TC-32), takes each to the end of onboarding, makes the sample's posts one
// at a time with no caption and no tag, times each from the POST /v1/posts response to `live`, and
// deletes its posts at the end. It never reads a .env file, and nothing it prints or records holds
// an address, the review code, a token, an upload URL, a policy field or an object key.
// Importing this file runs nothing.
import { spawn as spawnProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, tmpdir, totalmem } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHOTO_MAX_BYTES, VIDEO_MAX_BYTES_PHONE, newId } from '@citizenrun/shared';
import { PERF_ACCOUNT_PATTERN, PerfAccountError, ensureOnboarded, signIn } from './perf-account.ts';
import type { ApiCall, ApiResponse } from './perf-account.ts';

export type MediaMode = 'photo' | 'video';
export type MediaPerfArgs = {
  mode: MediaMode;
  baseUrl: string;
  out: string;
  emails: string[];
  address: number;
};

/** A bad argument; its message names the flag and never repeats a value. */
export class PerfArgsError extends Error {}
/** The run cannot start: a missing tool, a wrong clip, too few accounts. */
export class PerfPreconditionError extends Error {}
/** A request failed; its message names a route and a status, never a URL, a key or a field. */
export class PerfTransportError extends Error {}

export const PHOTO_SAMPLE = 10;
export const VIDEO_SAMPLE = 3;
export const PHOTO_TARGET_MS = 10_000; // BUD-photo-live
export const VIDEO_TARGET_MS = 60_000; // BUD-video-live, D-251
export const POLL_INTERVAL_MS = 250; // TEST-perf-media
// The post read's per-address rule of social.publicRead (120 a minute in memory, so 60 a
// minute per replica) holds for a signed-in reader too, in fixed minutes. A run's reads are
// paced by a bucket of READ_BURST reads that refills one read every READ_REFILL_MS, so any
// 60 seconds hold at most READ_BURST + 60_000 / READ_REFILL_MS + 1 = 57 reads: polls are
// 250 ms apart while the bucket lasts and READ_REFILL_MS apart after it.
export const READ_BURST = 8;
export const READ_REFILL_MS = 1_250;
// post.create allows an account 10 posts in a fixed minute (L-limits), so a run that follows
// another with the same account (perf.yml's photo run, then its video run) can find the minute
// spent. A post refused for the limit waits one whole window, which always reaches the next
// minute, and is asked again once; the timing starts at the answer that makes the post.
export const POST_LIMIT_WAIT_MS = 61_000;
export const PHOTO_CAP_MS = 30_000;
export const VIDEO_CAP_MS = 120_000;
export const NEW_ACCOUNT_POSTS_A_DAY = 5; // L-limits
export const PHOTO_CLIENT = 'ios/1.0.0';
export const VIDEO_CLIENT = 'android/1.0.0'; // BUD-video-live: a phone-declared upload

const LOCAL_BASE_URL = 'http://localhost:8080';
const DEFAULT_EMAIL = 'perf_01@example.test';
const DEFAULT_ADDRESS = 201;
const MAX_EMAILS = 10;
const ADDRESS_PREFIX = '198.51.100.';
const PHOTO_NAME = 'photo-1600x2000.jpg';
const CLIP_NAME = 'h264-720p-60s.mp4';
const CLIP_FOLDER = 'citizenrun-perf-media';
const CLIP_TIMEOUT_MS = 300_000;
const PROBE_TIMEOUT_MS = 60_000;
const GIT_TIMEOUT_MS = 30_000;
const MISSING_TOOL = 'perf:media video needs ffmpeg and ffprobe: set FFMPEG_PATH and FFPROBE_PATH';
const NO_CODE = 'perf:media needs PERF_REVIEW_CODE in the environment';

const EXIT_PASSED = 0;
const EXIT_MISSED = 1;
const EXIT_ARGS = 2;
const EXIT_PRECONDITION = 3;
const EXIT_TRANSPORT = 4;

const VALUE_FLAGS: ReadonlySet<string> = new Set(['--base-url', '--out', '--email', '--address']);

function flagName(arg: string): string {
  return arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : 'an argument that is not a flag';
}

/** 'local' for the stand-in on this machine, 'staging' for the staging origin; anything else throws. */
export function environmentFor(baseUrl: string, stagingHost: string | null): 'local' | 'staging' {
  if (baseUrl === LOCAL_BASE_URL) {
    return 'local';
  }
  if (stagingHost !== null && baseUrl === `https://${stagingHost}`) {
    return 'staging';
  }
  throw new PerfArgsError('--base-url must be http://localhost:8080 or the staging origin');
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function checkOut(out: string, repoRoot: string): string {
  if (!isAbsolute(out)) {
    throw new PerfArgsError('--out must be an absolute path');
  }
  const path = normalize(out);
  if (!path.endsWith('.json')) {
    throw new PerfArgsError('--out must end with .json');
  }
  const folder = dirname(path);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new PerfArgsError('--out must be in a folder that exists');
  }
  const root = resolve(repoRoot);
  if (isInside(root, path)) {
    const allowed = [join(root, 'plans'), join(root, '.review-evidence')];
    if (!allowed.some((top) => path.startsWith(`${top}${sep}`))) {
      throw new PerfArgsError('--out inside the repository must be in a git-ignored record folder');
    }
  }
  return path;
}

function checkEmails(text: string): string[] {
  const emails = text.split(',');
  if (emails.length < 1 || emails.length > MAX_EMAILS) {
    throw new PerfArgsError('--email takes 1 to 10 addresses');
  }
  if (!emails.every((email) => PERF_ACCOUNT_PATTERN.test(email))) {
    throw new PerfArgsError(
      '--email takes only perf_01@example.test and load_01@example.test to load_50@example.test',
    );
  }
  if (new Set(emails).size !== emails.length) {
    throw new PerfArgsError('--email names an address twice');
  }
  return emails;
}

/** Parses the run's arguments; any broken rule throws PerfArgsError. */
export function parseMediaArgs(
  argv: readonly string[],
  ctx: { repoRoot: string; stagingHost: string | null },
): MediaPerfArgs {
  const first = argv[0];
  if (first === undefined || first.startsWith('--')) {
    throw new PerfArgsError('the first argument must be the mode, photo or video');
  }
  if (first !== 'photo' && first !== 'video') {
    throw new PerfArgsError('the mode must be photo or video');
  }
  const values = new Map<string, string>();
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (!VALUE_FLAGS.has(arg)) {
      throw new PerfArgsError(`unknown argument: ${flagName(arg)}`);
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new PerfArgsError(`${arg} needs a value`);
    }
    if (values.has(arg)) {
      throw new PerfArgsError(`${arg} is given twice`);
    }
    values.set(arg, value);
    i += 1;
  }
  const baseUrl = values.get('--base-url');
  if (baseUrl === undefined) {
    throw new PerfArgsError('--base-url is required');
  }
  environmentFor(baseUrl, ctx.stagingHost);
  const outText = values.get('--out');
  if (outText === undefined) {
    throw new PerfArgsError('--out is required');
  }
  const out = checkOut(outText, ctx.repoRoot);
  const emails = checkEmails(values.get('--email') ?? DEFAULT_EMAIL);
  const addressText = values.get('--address');
  let address = DEFAULT_ADDRESS;
  if (addressText !== undefined) {
    if (!/^[0-9]{1,3}$/.test(addressText) || Number(addressText) < 1 || Number(addressText) > 254) {
      throw new PerfArgsError('--address must be an integer from 1 to 254');
    }
    address = Number(addressText);
  }
  if (address + emails.length - 1 > 254) {
    throw new PerfArgsError('--address leaves too few addresses for the accounts given');
  }
  return { mode: first, baseUrl, out, emails, address };
}

/** The 60-second 720p H.264 clip at 2.5 Mbit/s of BUD-video-live, written to `out`. */
export function clipArgs(out: string): string[] {
  return [
    '-nostdin',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=1280x720:rate=30',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000',
    '-t',
    '60',
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-b:v',
    '2500k',
    '-maxrate',
    '2500k',
    '-bufsize',
    '5000k',
    '-pix_fmt',
    'yuv420p',
    '-profile:v',
    'high',
    '-g',
    '60',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ac',
    '2',
    '-ar',
    '48000',
    '-movflags',
    '+faststart',
    out,
  ];
}

/**
 * For each post index, the index of the account that makes it: accounts in order, a new account
 * (`newAccountUntil` after `now`) taking at most NEW_ACCOUNT_POSTS_A_DAY, an established one at
 * most the whole sample (L-limits).
 */
export function planPosts(
  accounts: readonly { newAccountUntil: string }[],
  mode: MediaMode,
  now: Date,
): number[] {
  const sample = mode === 'photo' ? PHOTO_SAMPLE : VIDEO_SAMPLE;
  const plan: number[] = [];
  accounts.forEach((account, index) => {
    const until = Date.parse(account.newAccountUntil);
    const isNew = Number.isNaN(until) || until > now.getTime();
    const share = isNew ? NEW_ACCOUNT_POSTS_A_DAY : sample;
    for (let n = 0; n < share && plan.length < sample; n += 1) {
      plan.push(index);
    }
  });
  if (plan.length < sample) {
    throw new PerfPreconditionError(
      `not enough accounts for ${String(sample)} posts: give more --email addresses`,
    );
  }
  return plan;
}

/** The policy form of D-248: every field of the ticket in its order, then the file last as `file`. */
export function policyForm(
  fields: Readonly<Record<string, string>>,
  file: Blob,
  fileName: string,
): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    form.append(name, value);
  }
  form.append('file', file, fileName);
  return form;
}

export type Clock = { now(): number; sleep(ms: number): Promise<void> };
export type LiveResult = {
  ms: number | null;
  finalStatus: 'live' | 'failed' | 'held' | 'removed' | 'timeout';
  polls: number;
};

const ENDING: ReadonlySet<string> = new Set(['failed', 'held', 'removed']);

/** Waits, when it must, until one more read of a post keeps the run under the address rule. */
export type ReadPacer = () => Promise<void>;

/**
 * A bucket of READ_BURST reads refilled one read every READ_REFILL_MS, on the given clock. One
 * pacer serves a whole run, so the reads of every sample count together.
 */
export function readPacer(
  clock: Clock,
  burst: number = READ_BURST,
  refillMs: number = READ_REFILL_MS,
): ReadPacer {
  let tokens = burst;
  let last = clock.now();
  const refill = (): void => {
    const now = clock.now();
    tokens = Math.min(burst, tokens + (now - last) / refillMs);
    last = now;
  };
  return async () => {
    refill();
    while (tokens < 1) {
      await clock.sleep(Math.ceil((1 - tokens) * refillMs));
      refill();
    }
    tokens -= 1;
  };
}

/**
 * Reads the status at once, then every POLL_INTERVAL_MS or later when `pace` holds a read back,
 * timing from the call (made as the POST /v1/posts response has been read): `live` ends with its
 * time, `failed`, `held` or `removed` at once with no time, and the cap with `timeout`. The caller
 * takes the first read's turn from `pace` before it makes the post, so that wait is not timed.
 */
export async function waitUntilLive(
  readStatus: () => Promise<string>,
  clock: Clock,
  capMs: number,
  pace?: ReadPacer,
): Promise<LiveResult> {
  const t0 = clock.now();
  let polls = 0;
  for (;;) {
    if (pace !== undefined && polls > 0) {
      await pace();
    }
    let status: string;
    try {
      status = await readStatus();
    } catch (error) {
      if (error instanceof PerfTransportError) {
        throw error;
      }
      throw new PerfTransportError('GET /v1/posts/:id failed: no answer');
    }
    polls += 1;
    if (status === 'live') {
      return { ms: clock.now() - t0, finalStatus: 'live', polls };
    }
    if (ENDING.has(status)) {
      return { ms: null, finalStatus: status as LiveResult['finalStatus'], polls };
    }
    if (status !== 'processing') {
      throw new PerfTransportError('GET /v1/posts/:id answered an unknown status');
    }
    if (clock.now() - t0 >= capMs) {
      return { ms: null, finalStatus: 'timeout', polls };
    }
    await clock.sleep(POLL_INTERVAL_MS);
  }
}

export type MediaSample = LiveResult & { index: number; account: number; uploadBytes: number };
export type MediaPerfRecord = {
  budget: 'BUD-photo-live' | 'BUD-video-live';
  tool: 'perf:media';
  mode: MediaMode;
  target: string;
  targetMs: number;
  statistic: 'max';
  date: string;
  gitSha: string;
  environment: 'local' | 'staging';
  device: string;
  baseUrl: string;
  client: string;
  file: { name: string; bytes: number; sha256: string };
  sampleSize: number;
  accounts: number;
  samples: MediaSample[];
  result: { maxMs: number | null; liveCount: number; passed: boolean };
  cleanup: { deleted: number; failed: number };
};

/** Adds the budget's fixed keys and the verdict: every sample live within the target. */
export function buildRecord(
  input: Omit<
    MediaPerfRecord,
    'result' | 'budget' | 'target' | 'targetMs' | 'statistic' | 'tool' | 'sampleSize'
  >,
): MediaPerfRecord {
  const photo = input.mode === 'photo';
  const sampleSize = photo ? PHOTO_SAMPLE : VIDEO_SAMPLE;
  const targetMs = photo ? PHOTO_TARGET_MS : VIDEO_TARGET_MS;
  const live = input.samples.filter((s) => s.finalStatus === 'live' && s.ms !== null);
  const allLive = live.length === input.samples.length;
  const maxMs = allLive && live.length > 0 ? Math.max(...live.map((s) => s.ms ?? 0)) : null;
  const passed =
    input.samples.length === sampleSize && allLive && live.every((s) => (s.ms ?? 0) <= targetMs);
  return {
    budget: photo ? 'BUD-photo-live' : 'BUD-video-live',
    tool: 'perf:media',
    mode: input.mode,
    target: `each of ${String(sampleSize)} ${input.mode} posts live within ${String(targetMs)} ms of the POST /v1/posts response`,
    targetMs,
    statistic: 'max',
    date: input.date,
    gitSha: input.gitSha,
    environment: input.environment,
    device: input.device,
    baseUrl: input.baseUrl,
    client: input.client,
    file: input.file,
    sampleSize,
    accounts: input.accounts,
    samples: input.samples,
    result: { maxMs, liveCount: live.length, passed },
    cleanup: input.cleanup,
  };
}

export type SpawnResult = { status: number | null; stdout: string; stderr: string };
/** Runs a program with an argument array and no shell; rejects with the system error (ENOENT) when it cannot start. */
export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: { timeoutMs: number; cwd?: string },
) => Promise<SpawnResult>;

export type MediaDeps = {
  fetch: typeof fetch;
  clock: Clock;
  spawn: SpawnFn;
  env: Readonly<Record<string, string | undefined>>;
  stdout: (line: string) => void;
  readFile: (path: string) => Promise<Uint8Array>;
  writeFile: (path: string, text: string) => Promise<void>;
  mkdir: (path: string) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  tmpdir: () => string;
};

type MediaFile = { name: string; bytes: Uint8Array; contentType: 'image/jpeg' | 'video/mp4' };

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'
  );
}

async function runTool(
  deps: MediaDeps,
  command: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<SpawnResult> {
  try {
    return await deps.spawn(command, args, { timeoutMs });
  } catch (error) {
    if (isMissing(error)) {
      throw new PerfPreconditionError(MISSING_TOOL);
    }
    throw new PerfPreconditionError('perf:media could not run ffmpeg or ffprobe');
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/** True when ffprobe's JSON shows one H.264 video stream of 1280 by 720 lasting 59.9 to 60.1 seconds. */
function isContractClip(probeJson: string): boolean {
  let probe: unknown;
  try {
    probe = JSON.parse(probeJson);
  } catch {
    return false;
  }
  const streams = field(probe, 'streams');
  if (!Array.isArray(streams)) {
    return false;
  }
  const video: unknown[] = streams.filter((s: unknown) => field(s, 'codec_type') === 'video');
  const stream = video[0];
  const duration = Number(field(field(probe, 'format'), 'duration'));
  return (
    video.length === 1 &&
    field(stream, 'codec_name') === 'h264' &&
    field(stream, 'width') === 1280 &&
    field(stream, 'height') === 720 &&
    duration >= 59.9 &&
    duration <= 60.1
  );
}

async function readOrNull(deps: MediaDeps, path: string): Promise<Uint8Array | null> {
  try {
    return await deps.readFile(path);
  } catch (error) {
    if (isMissing(error)) {
      return null;
    }
    throw error;
  }
}

/** The photo fixture, or the contract clip, generated once per machine when it is missing. */
async function prepareFile(mode: MediaMode, deps: MediaDeps): Promise<MediaFile> {
  if (mode === 'photo') {
    const path = fileURLToPath(
      new URL(`../../apps/mobile/e2e/fixtures/${PHOTO_NAME}`, import.meta.url),
    );
    const bytes = await deps.readFile(path);
    if (bytes.byteLength > PHOTO_MAX_BYTES) {
      throw new PerfPreconditionError('the photo is larger than the photo limit');
    }
    return { name: PHOTO_NAME, bytes, contentType: 'image/jpeg' };
  }
  const ffmpeg = deps.env.FFMPEG_PATH ?? 'ffmpeg';
  const ffprobe = deps.env.FFPROBE_PATH ?? 'ffprobe';
  const folder = join(deps.tmpdir(), CLIP_FOLDER);
  const path = join(folder, CLIP_NAME);
  const isContractFile = async (file: string): Promise<boolean> => {
    const probe = await runTool(
      deps,
      ffprobe,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
      PROBE_TIMEOUT_MS,
    );
    return probe.status === 0 && isContractClip(probe.stdout);
  };
  let bytes = await readOrNull(deps, path);
  // A clip that is missing, or that does not probe as the contract clip (an encode cut short),
  // is made again: encoded beside it and moved into its place only once it probes whole, so an
  // interrupted encode never leaves a clip behind.
  if (bytes === null || !(await isContractFile(path))) {
    await deps.mkdir(folder);
    const part = join(folder, `part-${CLIP_NAME}`);
    const made = await runTool(deps, ffmpeg, clipArgs(part), CLIP_TIMEOUT_MS);
    if (made.status !== 0) {
      throw new PerfPreconditionError('ffmpeg could not generate the clip');
    }
    if (!(await isContractFile(part))) {
      throw new PerfPreconditionError('the generated clip is not the contract clip');
    }
    await deps.rename(part, path);
    bytes = await deps.readFile(path);
  }
  if (bytes.byteLength > VIDEO_MAX_BYTES_PHONE) {
    throw new PerfPreconditionError('the clip is larger than the phone video limit');
  }
  return { name: CLIP_NAME, bytes, contentType: 'video/mp4' };
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Account = { call: (method: Method, path: string, body?: unknown) => Promise<ApiResponse> };

/** What a run prints when a post waits out the post limit's minute. */
export const POST_LIMIT_WAIT_LINE =
  'perf:media: POST /v1/posts answered 429 rate_limited: waiting for the next minute of the post limit';

function errorCodeOf(body: unknown): string {
  const code = field(field(body, 'error'), 'code');
  return typeof code === 'string' ? code : 'no_error_code';
}

/** The route pattern of a path, so an error never names an id. */
function routeOf(path: string): string {
  return path.replace(/^\/v1\/posts\/[^/]+$/, '/v1/posts/:id');
}

/** A phone client's requests: the mode's client header, JSON bodies, the bearer token once signed in, no Origin. */
function accountClient(
  deps: MediaDeps,
  baseUrl: string,
  client: string,
  realIp: string | null,
): Account & { useToken: (token: string) => void; token: () => string | null } {
  let token: string | null = null;
  const call = async (method: Method, path: string, body?: unknown): Promise<ApiResponse> => {
    const headers: Record<string, string> = { 'X-OS-Client': client };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (token !== null) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (realIp !== null) {
      headers['x-real-ip'] = realIp;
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
      throw new PerfTransportError(`${method} ${routeOf(path)} failed: no answer`);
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
    token: () => token,
  };
}

function refused(method: Method, path: string, answer: ApiResponse): PerfTransportError {
  return new PerfTransportError(
    `${method} ${routeOf(path)} answered ${String(answer.status)} ${errorCodeOf(answer.body)}`,
  );
}

/** E-POST-02 with the author's session: the post's status; any answer but 200 is a transport error. */
export function postStatusReader(
  call: (method: 'GET', path: string) => Promise<ApiResponse>,
  postId: string,
): () => Promise<string> {
  return async () => {
    const path = `/v1/posts/${postId}`;
    const answer = await call('GET', path);
    if (answer.status !== 200) {
      throw new PerfTransportError(`GET /v1/posts/:id answered ${String(answer.status)}`);
    }
    const status = field(answer.body, 'status');
    if (typeof status !== 'string') {
      throw new PerfTransportError('GET /v1/posts/:id answered without a status');
    }
    return status;
  };
}

type Ticket = { key: string; url: string; fields: Record<string, string> };

function ticketOf(body: unknown): Ticket {
  const key = field(body, 'key');
  const url = field(body, 'url');
  const fields = field(body, 'fields');
  const method = field(body, 'method');
  if (
    method !== 'POST' ||
    typeof key !== 'string' ||
    typeof url !== 'string' ||
    typeof fields !== 'object' ||
    fields === null
  ) {
    throw new PerfTransportError('POST /v1/uploads answered without a POST policy');
  }
  const named: Record<string, string> = {};
  for (const [name, value] of Object.entries(fields as Record<string, unknown>)) {
    if (typeof value !== 'string') {
      throw new PerfTransportError('POST /v1/uploads answered a policy field that is not text');
    }
    named[name] = value;
  }
  return { key, url, fields: named };
}

function localDevice(): string {
  const model = (cpus()[0]?.model ?? 'an unknown CPU').replaceAll('@', 'at');
  const gib = Math.round(totalmem() / 2 ** 30);
  return `local stand-in on ${model}, ${String(cpus().length)} CPUs, ${String(gib)} GiB, ${platform()}/${arch()}`;
}

/** Throws when the record's text holds anything private. */
function assertNothingPrivate(text: string, secrets: readonly string[]): void {
  const markers = ['@', 'incoming/', 'x-amz-', ...secrets.filter((s) => s !== '')];
  if (markers.some((marker) => text.toLowerCase().includes(marker.toLowerCase()))) {
    throw new Error(
      'perf:media refused to write a record that holds an address, a code, a token or a key',
    );
  }
}

async function readBrandStagingHost(deps: MediaDeps, repoRoot: string): Promise<string | null> {
  const text = new TextDecoder().decode(await deps.readFile(join(repoRoot, 'brand.json')));
  const host = field(field(field(JSON.parse(text) as unknown, 'variants'), 'staging'), 'host');
  return typeof host === 'string' && host !== '' ? host : null;
}

async function gitShaOf(deps: MediaDeps, repoRoot: string): Promise<string> {
  let answer: SpawnResult;
  try {
    answer = await deps.spawn('git', ['rev-parse', 'HEAD'], {
      timeoutMs: GIT_TIMEOUT_MS,
      cwd: repoRoot,
    });
  } catch {
    throw new PerfPreconditionError('perf:media needs git to read the commit');
  }
  const sha = answer.stdout.trim();
  if (answer.status !== 0 || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new PerfPreconditionError('git rev-parse HEAD did not give a commit');
  }
  return sha;
}

function realClock(): Clock {
  return {
    now: () => performance.now(),
    sleep: (ms) =>
      new Promise((done) => {
        setTimeout(done, ms);
      }),
  };
}

function realSpawn(): SpawnFn {
  return (command, args, options) =>
    new Promise((done, fail) => {
      const child = spawnProcess(command, [...args], {
        shell: false,
        cwd: options.cwd,
        timeout: options.timeoutMs,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr += chunk;
      });
      child.on('error', fail);
      child.on('close', (status) => {
        done({ status, stdout, stderr });
      });
    });
}

function defaultDeps(): MediaDeps {
  return {
    fetch: globalThis.fetch,
    clock: realClock(),
    spawn: realSpawn(),
    env: process.env,
    stdout: (line) => {
      console.log(line);
    },
    readFile: async (path) => new Uint8Array(await readFile(path)),
    writeFile: (path, text) => writeFile(path, text),
    mkdir: async (path) => {
      await mkdir(path, { recursive: true });
    },
    rename: (from, to) => rename(from, to),
    tmpdir,
  };
}

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

type Made = { postId: string; account: number };

/** CLI: 0 passed, 1 a sample missed, 2 bad arguments, 3 a precondition, 4 a transport or an unexpected error. */
export async function main(argv: readonly string[], deps?: Partial<MediaDeps>): Promise<number> {
  const d: MediaDeps = { ...defaultDeps(), ...deps };
  const repoRoot = resolve(REPO_ROOT);
  let args: MediaPerfArgs;
  try {
    const stagingHost = await readBrandStagingHost(d, repoRoot);
    args = parseMediaArgs(argv, { repoRoot, stagingHost });
  } catch (error) {
    if (error instanceof PerfArgsError) {
      d.stdout(`perf:media: ${error.message}`);
      return EXIT_ARGS;
    }
    throw error;
  }
  const code = d.env.PERF_REVIEW_CODE;
  if (code === undefined || !/^[0-9]{6}$/.test(code)) {
    d.stdout(NO_CODE);
    return EXIT_PRECONDITION;
  }
  const environment = args.baseUrl === LOCAL_BASE_URL ? 'local' : 'staging';
  const client = args.mode === 'photo' ? PHOTO_CLIENT : VIDEO_CLIENT;
  let file: MediaFile;
  let gitSha: string;
  try {
    file = await prepareFile(args.mode, d);
    gitSha = await gitShaOf(d, repoRoot);
  } catch (error) {
    if (error instanceof PerfPreconditionError) {
      d.stdout(`perf:media: ${error.message}`);
      return EXIT_PRECONDITION;
    }
    throw error;
  }

  const accounts = args.emails.map((_, index) =>
    accountClient(
      d,
      args.baseUrl,
      client,
      environment === 'local' ? `${ADDRESS_PREFIX}${String(args.address + index)}` : null,
    ),
  );
  const made: Made[] = [];
  const samples: MediaSample[] = [];
  const cleanup = { deleted: 0, failed: 0 };
  const deleteAll = async (): Promise<void> => {
    for (const post of made) {
      const account = accounts[post.account];
      try {
        const answer =
          account === undefined ? null : await account.call('DELETE', `/v1/posts/${post.postId}`);
        if (answer?.status === 204) {
          cleanup.deleted += 1;
        } else {
          cleanup.failed += 1;
        }
      } catch {
        cleanup.failed += 1;
      }
    }
  };

  try {
    const ages: { newAccountUntil: string }[] = [];
    for (const [index, email] of args.emails.entries()) {
      const account = accounts[index];
      if (account === undefined) {
        throw new PerfTransportError('no client for an account');
      }
      const call: ApiCall = (method, path, body) =>
        body === undefined ? account.call(method, path) : account.call(method, path, body);
      const token = await signIn(call, email, code, 'ios');
      if (token === null) {
        throw new PerfTransportError('POST /v1/auth/email/verify answered without a token');
      }
      account.useToken(token);
      await ensureOnboarded(call, { point: null });
      const me = await account.call('GET', '/v1/me');
      if (me.status !== 200) {
        throw refused('GET', '/v1/me', me);
      }
      const until = field(me.body, 'newAccountUntil');
      if (typeof until !== 'string') {
        throw new PerfTransportError('GET /v1/me answered without newAccountUntil');
      }
      ages.push({ newAccountUntil: until });
    }
    const plan = planPosts(ages, args.mode, new Date());
    const blob = new Blob([new Uint8Array(file.bytes)], { type: file.contentType });
    const capMs = args.mode === 'photo' ? PHOTO_CAP_MS : VIDEO_CAP_MS;
    const pace = readPacer(d.clock);

    for (const [index, accountIndex] of plan.entries()) {
      const account = accounts[accountIndex];
      if (account === undefined) {
        throw new PerfTransportError('no client for an account');
      }
      const upload = await account.call('POST', '/v1/uploads', {
        kind: args.mode,
        purpose: 'post',
        contentType: file.contentType,
        size: file.bytes.byteLength,
      });
      if (upload.status !== 201) {
        throw refused('POST', '/v1/uploads', upload);
      }
      const ticket = ticketOf(upload.body);
      let stored: Response;
      try {
        stored = await d.fetch(ticket.url, {
          method: 'POST',
          body: policyForm(ticket.fields, blob, file.name),
          redirect: 'manual',
        });
        await stored.arrayBuffer();
      } catch {
        throw new PerfTransportError('the store did not answer the upload');
      }
      if (![200, 201, 204].includes(stored.status)) {
        throw new PerfTransportError(`the store refused the upload: ${String(stored.status)}`);
      }
      const postId = newId();
      const makePost = (): Promise<ApiResponse> =>
        account.call('POST', '/v1/posts', {
          id: postId,
          caption: null,
          media: [{ uploadKey: ticket.key }],
        });
      // The first read's turn, waited for here and not on the post's time.
      await pace();
      let created = await makePost();
      if (created.status === 429 && errorCodeOf(created.body) === 'rate_limited') {
        d.stdout(POST_LIMIT_WAIT_LINE);
        await d.clock.sleep(POST_LIMIT_WAIT_MS);
        created = await makePost();
      }
      if (created.status !== 201) {
        throw refused('POST', '/v1/posts', created);
      }
      made.push({ postId, account: accountIndex });
      const result = await waitUntilLive(
        postStatusReader((method, path) => account.call(method, path), postId),
        d.clock,
        capMs,
        pace,
      );
      samples.push({ ...result, index, account: accountIndex, uploadBytes: file.bytes.byteLength });
    }
  } catch (error) {
    // Every error ends the run the same way: the posts made are deleted and no record is written,
    // so a run that broke is never read as a missed sample.
    await deleteAll();
    if (
      error instanceof PerfTransportError ||
      error instanceof PerfAccountError ||
      error instanceof PerfPreconditionError
    ) {
      d.stdout(`perf:media: ${error.message}`);
    } else {
      // An error of no kind of the run's own is named by its kind only: its message may carry
      // anything.
      const kind = error instanceof Error ? error.name : typeof error;
      d.stdout(`perf:media: the run stopped on an unexpected ${kind}`);
    }
    if (made.length > 0) {
      d.stdout(
        `perf:media: deleted ${String(cleanup.deleted)} of ${String(made.length)} posts made`,
      );
    }
    return error instanceof PerfPreconditionError ? EXIT_PRECONDITION : EXIT_TRANSPORT;
  }

  await deleteAll();
  const record = buildRecord({
    mode: args.mode,
    date: new Date().toISOString(),
    gitSha,
    environment,
    device: environment === 'local' ? localDevice() : 'staging worker (cap 4 vCPU, 3 GiB)',
    baseUrl: args.baseUrl,
    client,
    file: {
      name: basename(file.name),
      bytes: file.bytes.byteLength,
      sha256: createHash('sha256').update(file.bytes).digest('hex'),
    },
    accounts: args.emails.length,
    samples,
    cleanup,
  });
  const text = `${JSON.stringify(record, null, 2)}\n`;
  const tokens = accounts.map((account) => account.token() ?? '');
  assertNothingPrivate(text, [code, ...tokens]);
  await d.writeFile(args.out, text);
  d.stdout(
    `perf:media ${args.mode}: ${String(record.result.liveCount)} of ${String(record.sampleSize)} live, max ${String(record.result.maxMs)} ms (target ${String(record.targetMs)} ms) -> ${args.out}`,
  );
  return record.result.passed ? EXIT_PASSED : EXIT_MISSED;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
