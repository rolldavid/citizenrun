import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  NEW_ACCOUNT_POSTS_A_DAY,
  PHOTO_CAP_MS,
  PHOTO_CLIENT,
  PHOTO_SAMPLE,
  POLL_INTERVAL_MS,
  POST_LIMIT_WAIT_LINE,
  POST_LIMIT_WAIT_MS,
  READ_BURST,
  READ_REFILL_MS,
  PerfArgsError,
  PerfPreconditionError,
  PerfTransportError,
  VIDEO_CAP_MS,
  VIDEO_CLIENT,
  buildRecord,
  clipArgs,
  environmentFor,
  main,
  parseMediaArgs,
  planPosts,
  policyForm,
  postStatusReader,
  readPacer,
  waitUntilLive,
} from './media.ts';
import type { Clock, MediaDeps, MediaPerfRecord, MediaSample, SpawnFn } from './media.ts';

const BASE = 'http://localhost:8080';
const STAGING_HOST = 'staging.example.test';

const ROOT = mkdtempSync(join(tmpdir(), 'perf-media-root-'));
mkdirSync(join(ROOT, 'plans', 'docs', 'perf'), { recursive: true });
mkdirSync(join(ROOT, '.review-evidence', 'run'), { recursive: true });
mkdirSync(join(ROOT, 'docs', 'perf'), { recursive: true });
mkdirSync(join(ROOT, 'scripts'), { recursive: true });
const OUTSIDE = mkdtempSync(join(tmpdir(), 'perf-media-runner-'));
const CTX = { repoRoot: ROOT, stagingHost: STAGING_HOST };
const PLAN_OUT = join(ROOT, 'plans', 'docs', 'perf', 'x.json');

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
  rmSync(OUTSIDE, { recursive: true, force: true });
});

function argsError(
  argv: readonly string[],
  ctx: { repoRoot: string; stagingHost: string | null } = CTX,
): PerfArgsError {
  try {
    parseMediaArgs(argv, ctx);
  } catch (error) {
    if (error instanceof PerfArgsError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected a PerfArgsError');
}

const DAY_MS = 24 * 60 * 60 * 1000;
const tomorrow = (): string => new Date(Date.now() + DAY_MS).toISOString();
const lastMonth = (): string => new Date(Date.now() - 30 * DAY_MS).toISOString();

describe('parseMediaArgs', () => {
  it('modes and flags', () => {
    const photo = parseMediaArgs(['photo', '--base-url', BASE, '--out', PLAN_OUT], CTX);
    expect(photo).toEqual({
      mode: 'photo',
      baseUrl: BASE,
      out: PLAN_OUT,
      emails: ['perf_01@example.test'],
      address: 201,
    });
    const video = parseMediaArgs(['video', '--base-url', BASE, '--out', PLAN_OUT], CTX);
    expect(video.mode).toBe('video');
    expect(video.emails).toEqual(['perf_01@example.test']);
    expect(video.address).toBe(201);
    expect(
      parseMediaArgs(['photo', '--base-url', BASE, '--out', PLAN_OUT, '--address', '205'], CTX)
        .address,
    ).toBe(205);

    expect(argsError(['--base-url', BASE, '--out', PLAN_OUT]).message).toMatch(/mode/);
    expect(argsError(['audio', '--base-url', BASE, '--out', PLAN_OUT]).message).not.toContain(
      'audio',
    );
    const unknown = argsError(['photo', '--base-url', BASE, '--out', PLAN_OUT, '--secret=s3cr3t']);
    expect(unknown.message).toContain('--secret');
    expect(unknown.message).not.toContain('s3cr3t');
    const missing = argsError(['photo', '--base-url', BASE, '--out']);
    expect(missing.message).toContain('--out');
    const badAddress = argsError([
      'photo',
      '--base-url',
      BASE,
      '--out',
      PLAN_OUT,
      '--address',
      '777',
    ]);
    expect(badAddress.message).toContain('--address');
    expect(badAddress.message).not.toContain('777');
    expect(argsError(['photo', '--out', PLAN_OUT]).message).toContain('--base-url');
    expect(
      argsError(['photo', '--base-url', BASE, '--out', PLAN_OUT, '--out', PLAN_OUT]).message,
    ).toContain('--out');
  });

  it('the base URL decides the environment', () => {
    expect(environmentFor('http://localhost:8080', STAGING_HOST)).toBe('local');
    expect(environmentFor('https://staging.example.test', STAGING_HOST)).toBe('staging');
    for (const [url, host] of [
      ['https://staging.example.test', null],
      ['http://127.0.0.1:8080', STAGING_HOST],
      ['https://evil.example.test', STAGING_HOST],
      ['http://localhost:8080/v1', STAGING_HOST],
    ] as const) {
      expect(() => environmentFor(url, host)).toThrow(PerfArgsError);
      const error = argsError(['photo', '--base-url', url, '--out', PLAN_OUT], {
        repoRoot: ROOT,
        stagingHost: host,
      });
      expect(error.message).toContain('--base-url');
      expect(error.message).not.toContain(url);
    }
  });

  it('the record path stays out of tracked folders', () => {
    const run = (out: string): MediaPerfArgsOut =>
      parseMediaArgs(['photo', '--base-url', BASE, '--out', out], CTX).out;
    expect(run(PLAN_OUT)).toBe(PLAN_OUT);
    expect(run(join(ROOT, '.review-evidence', 'run', 'x.json'))).toBe(
      join(ROOT, '.review-evidence', 'run', 'x.json'),
    );
    expect(run(join(OUTSIDE, 'x.json'))).toBe(join(OUTSIDE, 'x.json'));
    for (const out of [
      join(ROOT, 'docs', 'perf', 'x.json'),
      join(ROOT, 'scripts', 'x.json'),
      join(ROOT, 'plans', '..', 'scripts', 'x.json'),
      'x.json',
      join(ROOT, 'plans', 'docs', 'perf', 'x.txt'),
      join(ROOT, 'plans', 'missing', 'x.json'),
    ]) {
      const error = argsError(['photo', '--base-url', BASE, '--out', out]);
      expect(error.message, out).toContain('--out');
      expect(error.message, out).not.toContain(out);
    }
  });

  it('review accounts only', () => {
    const two = parseMediaArgs(
      [
        'photo',
        '--base-url',
        BASE,
        '--out',
        PLAN_OUT,
        '--email',
        'load_41@example.test,load_42@example.test',
      ],
      CTX,
    );
    expect(two.emails).toEqual(['load_41@example.test', 'load_42@example.test']);
    for (const emails of [
      'seed_user_01@example.test',
      'load_51@example.test',
      'someone@example.test',
      'load_41@example.test,load_41@example.test',
      Array.from({ length: 11 }, (_, i) => `load_${String(10 + i)}@example.test`).join(','),
    ]) {
      const error = argsError(['photo', '--base-url', BASE, '--out', PLAN_OUT, '--email', emails]);
      expect(error.message, emails).toContain('--email');
      expect(error.message, emails).not.toContain(emails);
    }
  });
});

type MediaPerfArgsOut = string;

describe('planPosts', () => {
  it('posts are spread by account age', () => {
    const now = new Date();
    expect(
      planPosts([{ newAccountUntil: tomorrow() }, { newAccountUntil: tomorrow() }], 'photo', now),
    ).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
    expect(planPosts([{ newAccountUntil: lastMonth() }], 'photo', now)).toEqual(
      Array.from({ length: 10 }, () => 0),
    );
    expect(planPosts([{ newAccountUntil: tomorrow() }], 'video', now)).toEqual([0, 0, 0]);
    expect(() => planPosts([{ newAccountUntil: tomorrow() }], 'photo', now)).toThrow(
      PerfPreconditionError,
    );
    expect(() => planPosts([{ newAccountUntil: tomorrow() }], 'photo', now)).toThrow(
      'not enough accounts for 10 posts',
    );
    expect(NEW_ACCOUNT_POSTS_A_DAY).toBe(5);
  });
});

describe('clipArgs and policyForm', () => {
  it("the clip is the contract's clip", () => {
    expect(clipArgs('/x.mp4')).toEqual([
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
      '/x.mp4',
    ]);
  });

  it('the policy form puts the fields first and the file last', () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    const form = policyForm({ key: 'k', 'Content-Type': 'image/jpeg', policy: 'p' }, blob, 'a.jpg');
    const entries = [...form.entries()];
    expect(entries.map(([name]) => name)).toEqual(['key', 'Content-Type', 'policy', 'file']);
    expect(entries[0]?.[1]).toBe('k');
    const file = entries[3]?.[1];
    expect(file).toBeInstanceOf(Blob);
    expect((file as Blob).size).toBe(3);
    expect((file as File).name).toBe('a.jpg');
  });
});

function fakeClock(start = 1000): Clock & { sleeps: number[] } {
  let now = start;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => now,
    sleep: (ms) => {
      sleeps.push(ms);
      now += ms;
      return Promise.resolve();
    },
  };
}

function reader(answers: readonly string[], forever?: string): () => Promise<string> {
  let i = 0;
  return () => {
    const answer = answers[i] ?? forever;
    i += 1;
    if (answer === undefined) {
      throw new Error('reader ran out');
    }
    return Promise.resolve(answer);
  };
}

describe('waitUntilLive', () => {
  it('polling stops at live and times from the post response', async () => {
    const clock = fakeClock(1000);
    const result = await waitUntilLive(
      reader(['processing', 'processing', 'processing', 'processing', 'live']),
      clock,
      PHOTO_CAP_MS,
    );
    expect(result).toEqual({ ms: 1000, finalStatus: 'live', polls: 5 });
    expect(clock.sleeps).toEqual([250, 250, 250, 250]);
  });

  it('polling ends on failure, hold, removal and the cap', async () => {
    for (const status of ['failed', 'held', 'removed'] as const) {
      const clock = fakeClock();
      expect(await waitUntilLive(reader([status]), clock, PHOTO_CAP_MS)).toEqual({
        ms: null,
        finalStatus: status,
        polls: 1,
      });
      expect(clock.sleeps).toEqual([]);
    }
    const clock = fakeClock();
    const result = await waitUntilLive(reader([], 'processing'), clock, PHOTO_CAP_MS);
    expect(result).toEqual({
      ms: null,
      finalStatus: 'timeout',
      polls: PHOTO_CAP_MS / POLL_INTERVAL_MS + 1,
    });
  });

  it('a refusal while polling is a transport error', async () => {
    const read = postStatusReader(
      () => Promise.resolve({ status: 429, body: { error: { code: 'rate_limited' } } }),
      '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
    );
    const pending = waitUntilLive(read, fakeClock(), PHOTO_CAP_MS);
    await expect(pending).rejects.toBeInstanceOf(PerfTransportError);
    await expect(pending).rejects.toThrow('GET /v1/posts/:id');
    await expect(pending).rejects.toThrow('429');
    await expect(pending).rejects.not.toThrow('0190a1b2');
  });

  it('the reads of a run stay under the address rule of the post read', async () => {
    // social.publicRead's address rule as the API applies it to a signed-in reader: 120 a minute
    // in memory, so 60 a replica, counted in fixed minutes of the clock.
    for (const start of [0, 1_000, 30_000, 59_000]) {
      const clock = fakeClock(start);
      const limited = limitedReader(clock, 40_000);
      const result = await waitUntilLive(limited.read, clock, VIDEO_CAP_MS, readPacer(clock));
      expect(result.finalStatus, String(start)).toBe('live');
      expect(result.ms, String(start)).toBeGreaterThanOrEqual(40_000);
      expect(result.ms, String(start)).toBeLessThanOrEqual(40_000 + READ_REFILL_MS);
      expect(limited.mostInAMinute(), String(start)).toBeLessThanOrEqual(60);
    }
    // Unpaced, the same reader is refused after 60 reads, 15 seconds into the sample.
    const clock = fakeClock(0);
    const unpaced = waitUntilLive(limitedReader(clock, 40_000).read, clock, VIDEO_CAP_MS);
    await expect(unpaced).rejects.toThrow('429');
  });

  it('the wait for the first read is no part of the time', async () => {
    const clock = fakeClock(0);
    const pace = readPacer(clock);
    for (let i = 0; i < READ_BURST; i += 1) {
      await pace();
    }
    // The bucket is empty: the caller waits for a turn, then makes the post and reads at once.
    await pace();
    const result = await waitUntilLive(reader(['live']), clock, PHOTO_CAP_MS, pace);
    expect(result).toEqual({ ms: 0, finalStatus: 'live', polls: 1 });
    expect(clock.sleeps).toEqual([READ_REFILL_MS]);
  });

  it('the pacer lets a burst through and then one read a refill', async () => {
    const clock = fakeClock(0);
    const pace = readPacer(clock);
    for (let i = 0; i < READ_BURST; i += 1) {
      await pace();
    }
    expect(clock.sleeps).toEqual([]);
    await pace();
    await pace();
    expect(clock.sleeps).toEqual([READ_REFILL_MS, READ_REFILL_MS]);
    // Every 60 seconds of a long run hold at most 57 reads.
    const times: number[] = [];
    const long = fakeClock(0);
    const paced = readPacer(long);
    for (let i = 0; i < 300; i += 1) {
      await paced();
      times.push(long.now());
      await long.sleep(POLL_INTERVAL_MS);
    }
    const most = Math.max(
      ...times.map((t) => times.filter((u) => u >= t && u < t + 60_000).length),
    );
    expect(most).toBeLessThanOrEqual(READ_BURST + 60_000 / READ_REFILL_MS + 1);
  });
});

/**
 * A post read that turns `live` `liveAfterMs` after it is made and answers 429 after the 60th read
 * of a fixed minute, as the API's address rule does.
 */
function limitedReader(
  clock: Clock,
  liveAfterMs: number,
): { read: () => Promise<string>; mostInAMinute: () => number } {
  const t0 = clock.now();
  const perMinute = new Map<number, number>();
  const read = postStatusReader(() => {
    const minute = Math.floor(clock.now() / 60_000);
    const count = (perMinute.get(minute) ?? 0) + 1;
    perMinute.set(minute, count);
    if (count > 60) {
      return Promise.resolve({ status: 429, body: { error: { code: 'rate_limited' } } });
    }
    const status = clock.now() - t0 >= liveAfterMs ? 'live' : 'processing';
    return Promise.resolve({ status: 200, body: { status } });
  }, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b');
  return { read, mostInAMinute: () => Math.max(0, ...perMinute.values()) };
}

function sample(
  ms: number | null,
  index: number,
  status: MediaSample['finalStatus'] = 'live',
): MediaSample {
  return { ms, finalStatus: status, polls: 1, index, account: 0, uploadBytes: 100 };
}

function recordInput(
  mode: 'photo' | 'video',
  samples: MediaSample[],
): Parameters<typeof buildRecord>[0] {
  return {
    mode,
    date: '2026-12-14T00:00:00.000Z',
    gitSha: 'a'.repeat(40),
    environment: 'local',
    device: 'local stand-in',
    baseUrl: BASE,
    client: mode === 'photo' ? PHOTO_CLIENT : VIDEO_CLIENT,
    file: { name: 'f', bytes: 100, sha256: 'b'.repeat(64) },
    accounts: 2,
    samples,
    cleanup: { deleted: samples.length, failed: 0 },
  };
}

describe('buildRecord', () => {
  it('the verdict', () => {
    const ten = Array.from({ length: 10 }, (_, i) => sample(1000 + i * 1000, i));
    const passed = buildRecord(recordInput('photo', ten));
    expect(passed.result).toEqual({ maxMs: 10_000, liveCount: 10, passed: true });
    expect(passed.budget).toBe('BUD-photo-live');
    expect(passed.targetMs).toBe(10_000);
    expect(passed.sampleSize).toBe(10);
    expect(passed.statistic).toBe('max');
    expect(passed.tool).toBe('perf:media');
    expect(passed.target).toBe(
      'each of 10 photo posts live within 10000 ms of the POST /v1/posts response',
    );

    const slow = [...ten.slice(0, 9), sample(10_001, 9)];
    expect(buildRecord(recordInput('photo', slow)).result).toEqual({
      maxMs: 10_001,
      liveCount: 10,
      passed: false,
    });
    const timeout = [...ten.slice(0, 9), sample(null, 9, 'timeout')];
    expect(buildRecord(recordInput('photo', timeout)).result).toEqual({
      maxMs: null,
      liveCount: 9,
      passed: false,
    });

    const video = buildRecord(
      recordInput('video', [sample(30_000, 0), sample(45_000, 1), sample(60_000, 2)]),
    );
    expect(video.budget).toBe('BUD-video-live');
    expect(video.targetMs).toBe(60_000);
    expect(video.sampleSize).toBe(3);
    expect(video.result).toEqual({ maxMs: 60_000, liveCount: 3, passed: true });
    expect(video.target).toBe(
      'each of 3 video posts live within 60000 ms of the POST /v1/posts response',
    );
  });
});

// A fake API, store and tool set for `main`.
type Seen = { method: string; url: string; headers: Record<string, string>; body: unknown };

const CODE = '424242';
const STORE_URL = 'http://localhost:8333/media';
const PHOTO_BYTES = 1234;
const CLIP_BYTES = 4321;
const ISSUES = Array.from({ length: 8 }, (_, i) => ({
  id: `0190a1b2-c3d4-7e5f-8a9b-00000000000${String(i)}`,
  sort: i,
}));

function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

function enoent(): Error {
  return Object.assign(new Error('no such file'), { code: 'ENOENT' });
}

type Fake = {
  deps: Partial<MediaDeps>;
  seen: Seen[];
  printed: string[];
  written: Map<string, string>;
  events: string[];
  violations: string[];
};

function fakeWorld(options: {
  mode: 'photo' | 'video';
  steps?: string[];
  env?: Record<string, string | undefined>;
  spawn?: SpawnFn;
  /** Each post turns live this long after it is made; unset, at its second read. */
  liveAfterMs?: number;
}): Fake {
  const clock = fakeClock();
  const made = new Map<string, number>();
  // The address rule of social.publicRead for a signed-in reader: 60 reads a fixed minute.
  const readsByMinute = new Map<string, number>();
  const seen: Seen[] = [];
  const printed: string[] = [];
  const written = new Map<string, string>();
  const events: string[] = [];
  const violations: string[] = [];
  const steps = [...(options.steps ?? [])];
  const reads = new Map<string, number>();
  let tokens = 0;
  let uploads = 0;
  let clipMade = false;
  let openPost: string | null = null;
  let me = { email: 'load_41@example.test' };

  const json = (status: number, body: unknown): Response =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  const fetchFake = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = urlOf(input);
    const method = init?.method ?? 'GET';
    const headers = { ...((init?.headers ?? {}) as Record<string, string>) };
    let body: unknown = init?.body;
    if (typeof body === 'string') {
      body = JSON.parse(body) as unknown;
    }
    seen.push({ method, url, headers, body });
    if (url === STORE_URL) {
      events.push('store');
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const route = `${method} ${path.replace(/^\/v1\/posts\/.+$/, '/v1/posts/:id')}`;
    events.push(route);
    switch (route) {
      case 'POST /v1/auth/email/start':
        me = { email: (body as { email: string }).email };
        return Promise.resolve(json(200, { pendingToken: 'pending-token-value' }));
      case 'POST /v1/auth/email/verify':
        tokens += 1;
        return Promise.resolve(json(200, { token: `tok-${String(tokens)}` }));
      case 'GET /v1/me': {
        const step = steps.length > 0 ? steps.shift() : 'done';
        return Promise.resolve(
          json(200, { onboardingStep: step, email: me.email, newAccountUntil: tomorrow() }),
        );
      }
      case 'PUT /v1/me/handle':
      case 'PUT /v1/me/issues':
      case 'POST /v1/me/onboarding/skip':
        return Promise.resolve(json(200, {}));
      case 'GET /v1/issues':
        return Promise.resolve(json(200, { items: ISSUES }));
      case 'POST /v1/uploads': {
        if (openPost !== null) {
          violations.push('an upload started before the last post was live');
        }
        uploads += 1;
        const key = `incoming/user/${String(uploads)}.jpg`;
        return Promise.resolve(
          json(201, {
            uploadId: `upload-${String(uploads)}`,
            key,
            method: 'POST',
            url: STORE_URL,
            fields: {
              key,
              'Content-Type': 'image/jpeg',
              policy: 'policy-text',
              'x-amz-signature': 'signature-text',
            },
            headers: {},
            maxBytes: 8_388_608,
            expiresAt: '2026-12-14T00:05:00.000Z',
          }),
        );
      }
      case 'POST /v1/posts': {
        const id = (body as { id: string }).id;
        openPost = id;
        made.set(id, clock.now());
        return Promise.resolve(json(201, { id, status: 'processing' }));
      }
      case 'GET /v1/posts/:id': {
        const id = path.slice('/v1/posts/'.length);
        const n = (reads.get(id) ?? 0) + 1;
        reads.set(id, n);
        const window = `${headers['x-real-ip'] ?? 'runner'} ${String(Math.floor(clock.now() / 60_000))}`;
        const inWindow = (readsByMinute.get(window) ?? 0) + 1;
        readsByMinute.set(window, inWindow);
        if (inWindow > 60) {
          return Promise.resolve(json(429, { error: { code: 'rate_limited' } }));
        }
        const liveAfterMs = options.liveAfterMs;
        const status = (
          liveAfterMs === undefined ? n >= 2 : clock.now() - (made.get(id) ?? 0) >= liveAfterMs
        )
          ? 'live'
          : 'processing';
        if (status === 'live' && openPost === id) {
          openPost = null;
        }
        return Promise.resolve(json(200, { id, status }));
      }
      case 'DELETE /v1/posts/:id':
        return Promise.resolve(new Response(null, { status: 204 }));
      default:
        return Promise.resolve(json(404, { error: { code: 'not_found' } }));
    }
  };

  const spawnFake: SpawnFn = (command, args) => {
    if (command === 'git') {
      return Promise.resolve({ status: 0, stdout: `${'c'.repeat(40)}\n`, stderr: '' });
    }
    if (command.endsWith('ffmpeg')) {
      clipMade = true;
      return Promise.resolve({ status: 0, stdout: '', stderr: '' });
    }
    if (command.endsWith('ffprobe') && args.at(-1)?.endsWith('h264-720p-60s.mp4') === true) {
      return Promise.resolve({
        status: 0,
        stdout: JSON.stringify({
          streams: [
            { codec_type: 'video', codec_name: 'h264', width: 1280, height: 720 },
            { codec_type: 'audio', codec_name: 'aac' },
          ],
          format: { duration: '60.000000' },
        }),
        stderr: '',
      });
    }
    return Promise.reject(enoent());
  };

  const deps: Partial<MediaDeps> = {
    fetch: fetchFake,
    clock,
    spawn: options.spawn ?? spawnFake,
    env: options.env ?? { PERF_REVIEW_CODE: CODE },
    stdout: (line) => {
      printed.push(line);
    },
    readFile: (path) => {
      if (path.endsWith('brand.json')) {
        return Promise.resolve(
          new TextEncoder().encode(
            JSON.stringify({ variants: { staging: { host: STAGING_HOST } } }),
          ),
        );
      }
      if (path.endsWith('photo-1600x2000.jpg')) {
        return Promise.resolve(new Uint8Array(PHOTO_BYTES).fill(7));
      }
      if (path.endsWith('h264-720p-60s.mp4') && clipMade) {
        return Promise.resolve(new Uint8Array(CLIP_BYTES).fill(9));
      }
      return Promise.reject(enoent());
    },
    writeFile: (path, text) => {
      written.set(path, text);
      return Promise.resolve();
    },
    mkdir: () => Promise.resolve(),
    rename: () => Promise.resolve(),
    tmpdir: () => '/fake-tmp',
  };
  return { deps, seen, printed, written, events, violations };
}

const OUT = join(OUTSIDE, 'record.json');
const TWO = ['--email', 'load_41@example.test,load_42@example.test'];

function apiRequests(world: Fake): Seen[] {
  return world.seen.filter((request) => request.url.startsWith(BASE));
}

describe('main', () => {
  it('a run end to end with fakes', async () => {
    const world = fakeWorld({ mode: 'photo' });
    const code = await main(['photo', '--base-url', BASE, '--out', OUT, ...TWO], world.deps);
    expect(code).toBe(0);
    expect(world.violations).toEqual([]);
    const flow = world.events.filter((e) =>
      [
        'POST /v1/uploads',
        'store',
        'POST /v1/posts',
        'GET /v1/posts/:id',
        'DELETE /v1/posts/:id',
      ].includes(e),
    );
    const oneSample = [
      'POST /v1/uploads',
      'store',
      'POST /v1/posts',
      'GET /v1/posts/:id',
      'GET /v1/posts/:id',
    ];
    expect(flow).toEqual([
      ...Array.from({ length: PHOTO_SAMPLE }, () => oneSample).flat(),
      ...Array.from({ length: PHOTO_SAMPLE }, () => 'DELETE /v1/posts/:id'),
    ]);
    const record = JSON.parse(world.written.get(OUT) ?? 'null') as MediaPerfRecord;
    expect(record.samples).toHaveLength(10);
    expect(record.samples.map((s) => s.account)).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
    // Each post is live at its second read; the first samples read 250 ms apart, and the later
    // ones wait for the run's read bucket, so no sample is quicker than one poll.
    expect(record.samples.every((s) => s.polls === 2)).toBe(true);
    expect(record.samples.slice(0, 4).every((s) => s.ms === 250)).toBe(true);
    expect(record.samples.every((s) => s.ms !== null && s.ms >= 250)).toBe(true);
    const slowest = Math.max(...record.samples.map((s) => s.ms ?? 0));
    expect(record.cleanup).toEqual({ deleted: 10, failed: 0 });
    expect(record.environment).toBe('local');
    expect(record.gitSha).toBe('c'.repeat(40));
    expect(record.file.name).toBe('photo-1600x2000.jpg');
    expect(record.file.bytes).toBe(PHOTO_BYTES);
    expect(record.file.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(record.result).toEqual({ maxMs: slowest, liveCount: 10, passed: true });
    expect(world.printed).toEqual([
      `perf:media photo: 10 of 10 live, max ${String(slowest)} ms (target 10000 ms) -> ${OUT}`,
    ]);
    // Each post is deleted by its author, with the author's own address.
    const deletes = world.seen.filter((r) => r.method === 'DELETE');
    expect(deletes.slice(0, 5).every((r) => r.headers.Authorization === 'Bearer tok-1')).toBe(true);
    expect(deletes.slice(5).every((r) => r.headers.Authorization === 'Bearer tok-2')).toBe(true);
    expect(deletes.slice(5).every((r) => r.headers['x-real-ip'] === '198.51.100.202')).toBe(true);
    // The policy form carries the ticket's fields first and the file last.
    const store = world.seen.find((r) => r.url === STORE_URL);
    const form = store?.body as FormData;
    expect([...form.keys()]).toEqual(['key', 'Content-Type', 'policy', 'x-amz-signature', 'file']);
  });

  it('the client header follows the mode', async () => {
    const photo = fakeWorld({ mode: 'photo' });
    await main(['photo', '--base-url', BASE, '--out', OUT, ...TWO], photo.deps);
    for (const request of apiRequests(photo)) {
      expect(request.headers['X-OS-Client'], request.url).toBe('ios/1.0.0');
      expect(Object.keys(request.headers).map((h) => h.toLowerCase())).not.toContain('origin');
    }
    expect(photo.seen.some((r) => 'Origin' in r.headers || 'origin' in r.headers)).toBe(false);
    const first = apiRequests(photo)[0];
    expect(first?.headers['x-real-ip']).toBe('198.51.100.201');

    const video = fakeWorld({ mode: 'video' });
    const code = await main(
      [
        'video',
        '--base-url',
        BASE,
        '--out',
        OUT,
        '--email',
        'load_43@example.test',
        '--address',
        '203',
      ],
      {
        ...video.deps,
        env: { PERF_REVIEW_CODE: CODE, FFMPEG_PATH: '/x/ffmpeg', FFPROBE_PATH: '/x/ffprobe' },
      },
    );
    expect(code).toBe(0);
    for (const request of apiRequests(video)) {
      expect(request.headers['X-OS-Client'], request.url).toBe('android/1.0.0');
      expect(request.headers['x-real-ip']).toBe('198.51.100.203');
    }
    const uploads = apiRequests(video).filter((r) => r.url.endsWith('/v1/uploads'));
    expect(uploads).toHaveLength(3);
    for (const upload of uploads) {
      expect(upload.body).toEqual({
        kind: 'video',
        purpose: 'post',
        contentType: 'video/mp4',
        size: CLIP_BYTES,
      });
    }
    const record = JSON.parse(video.written.get(OUT) ?? 'null') as MediaPerfRecord;
    expect(record.budget).toBe('BUD-video-live');
    expect(record.client).toBe('android/1.0.0');
    expect(record.file).toMatchObject({ name: 'h264-720p-60s.mp4', bytes: CLIP_BYTES });
  });

  it('onboarding is completed when needed', async () => {
    const world = fakeWorld({ mode: 'video', steps: ['handle', 'issues', 'location', 'done'] });
    const code = await main(
      ['video', '--base-url', BASE, '--out', OUT, '--email', 'load_41@example.test'],
      world.deps,
    );
    expect(code).toBe(0);
    const onboarding = apiRequests(world)
      .filter((r) => /\/v1\/(me\/handle|issues|me\/issues|me\/onboarding\/skip)$/.test(r.url))
      .map((r) => ({ route: `${r.method} ${r.url.slice(BASE.length)}`, body: r.body }));
    expect(onboarding).toEqual([
      { route: 'PUT /v1/me/handle', body: { handle: 'load_41' } },
      { route: 'GET /v1/issues', body: undefined },
      {
        route: 'PUT /v1/me/issues',
        body: {
          issues: ISSUES.slice(0, 5).map((issue, i) => ({ issueId: issue.id, starred: i < 2 })),
        },
      },
      { route: 'POST /v1/me/onboarding/skip', body: { step: 'location' } },
    ]);
    // Onboarding ends before the first upload.
    const order = world.events;
    expect(order.lastIndexOf('POST /v1/me/onboarding/skip')).toBeLessThan(
      order.indexOf('POST /v1/uploads'),
    );
  });

  it('no consent request is sent', async () => {
    const world = fakeWorld({ mode: 'photo' });
    expect(await main(['photo', '--base-url', BASE, '--out', OUT, ...TWO], world.deps)).toBe(0);
    expect(world.seen.some((r) => r.url.includes('/v1/me/consents'))).toBe(false);
  });

  it('nothing private is printed or recorded', async () => {
    const world = fakeWorld({ mode: 'photo' });
    expect(await main(['photo', '--base-url', BASE, '--out', OUT, ...TWO], world.deps)).toBe(0);
    const outputs = [world.printed.join('\n'), world.written.get(OUT) ?? ''];
    expect(outputs[1]).not.toBe('');
    for (const text of outputs) {
      for (const marker of [
        '@',
        CODE,
        'tok-',
        'incoming/',
        'x-amz-',
        'pending-token',
        'policy-text',
      ]) {
        expect(text, marker).not.toContain(marker);
      }
    }
  });

  it('no code, no run', async () => {
    const world = fakeWorld({ mode: 'photo', env: {} });
    expect(await main(['photo', '--base-url', BASE, '--out', OUT, ...TWO], world.deps)).toBe(3);
    expect(world.printed).toEqual(['perf:media needs PERF_REVIEW_CODE in the environment']);
    expect(world.seen).toEqual([]);
    const malformed = fakeWorld({ mode: 'photo', env: { PERF_REVIEW_CODE: '12345' } });
    expect(await main(['photo', '--base-url', BASE, '--out', OUT, ...TWO], malformed.deps)).toBe(3);
    expect(malformed.seen).toEqual([]);
  });

  it('a missing ffmpeg is a precondition', async () => {
    const world = fakeWorld({ mode: 'video', spawn: () => Promise.reject(enoent()) });
    expect(
      await main(
        ['video', '--base-url', BASE, '--out', OUT, '--email', 'load_43@example.test'],
        world.deps,
      ),
    ).toBe(3);
    expect(world.printed).toEqual([
      'perf:media: perf:media video needs ffmpeg and ffprobe: set FFMPEG_PATH and FFPROBE_PATH',
    ]);
    expect(world.seen).toEqual([]);
  });

  it('a bad argument exits 2 and too few accounts exit 3 before any post', async () => {
    const bad = fakeWorld({ mode: 'photo' });
    expect(
      await main(['photo', '--base-url', 'https://evil.example.test', '--out', OUT], bad.deps),
    ).toBe(2);
    expect(bad.seen).toEqual([]);
    const one = fakeWorld({ mode: 'photo' });
    expect(
      await main(
        ['photo', '--base-url', BASE, '--out', OUT, '--email', 'load_41@example.test'],
        one.deps,
      ),
    ).toBe(3);
    expect(one.printed).toEqual([
      'perf:media: not enough accounts for 10 posts: give more --email addresses',
    ]);
    expect(one.seen.some((r) => r.url.endsWith('/v1/uploads'))).toBe(false);
    expect(one.written.size).toBe(0);
  });

  it('slow samples are timed without tripping the address rule of the post read', async () => {
    // Three videos, each live 40 seconds after its post, from one account on one address.
    const video = fakeWorld({ mode: 'video', liveAfterMs: 40_000 });
    const videoCode = await main(
      ['video', '--base-url', BASE, '--out', OUT, '--email', 'load_43@example.test'],
      {
        ...video.deps,
        env: { PERF_REVIEW_CODE: CODE, FFMPEG_PATH: '/x/ffmpeg', FFPROBE_PATH: '/x/ffprobe' },
      },
    );
    expect(video.printed.join('\n')).not.toContain('429');
    expect(videoCode).toBe(0);
    const videoRecord = JSON.parse(video.written.get(OUT) ?? 'null') as MediaPerfRecord;
    expect(videoRecord.samples.map((s) => s.finalStatus)).toEqual(['live', 'live', 'live']);
    for (const sample of videoRecord.samples) {
      expect(sample.ms).toBeGreaterThanOrEqual(40_000);
      expect(sample.ms).toBeLessThanOrEqual(40_000 + READ_REFILL_MS);
    }

    // Ten photos on staging, where every account reads from the runner's one address, each live
    // 3 seconds after its post.
    const photo = fakeWorld({ mode: 'photo', liveAfterMs: 3_000 });
    const photoOut = join(OUTSIDE, 'photo-record.json');
    const photoCode = await main(
      ['photo', '--base-url', `https://${STAGING_HOST}`, '--out', photoOut, ...TWO],
      photo.deps,
    );
    expect(photo.printed.join('\n')).not.toContain('429');
    expect(photoCode).toBe(0);
    const photoRecord = JSON.parse(photo.written.get(photoOut) ?? 'null') as MediaPerfRecord;
    expect(photoRecord.result.liveCount).toBe(10);
    for (const sample of photoRecord.samples) {
      expect(sample.ms).toBeLessThanOrEqual(3_000 + READ_REFILL_MS);
    }
  });

  it('a transport error writes no record and still deletes the posts made', async () => {
    const world = fakeWorld({ mode: 'photo' });
    const inner = world.deps.fetch as typeof fetch;
    let posts = 0;
    const failing = ((input: string | URL | Request, init?: RequestInit) => {
      if (urlOf(input).endsWith('/v1/posts') && init?.method === 'POST') {
        posts += 1;
        // The third post is refused for the limit, and again once the run has waited for it.
        if (posts === 3 || posts === 4) {
          return Promise.resolve(
            new Response(JSON.stringify({ error: { code: 'rate_limited' } }), { status: 429 }),
          );
        }
      }
      return inner(input, init);
    }) as typeof fetch;
    expect(
      await main(['photo', '--base-url', BASE, '--out', OUT, ...TWO], {
        ...world.deps,
        fetch: failing,
      }),
    ).toBe(4);
    expect(world.written.size).toBe(0);
    expect(world.seen.filter((r) => r.method === 'DELETE')).toHaveLength(2);
    expect(world.printed.slice(0, 2)).toEqual([
      POST_LIMIT_WAIT_LINE,
      'perf:media: POST /v1/posts answered 429 rate_limited',
    ]);
  });

  it('an unexpected error still deletes the posts made and is not reported as a missed sample', async () => {
    const world = fakeWorld({ mode: 'photo' });
    const inner = world.deps.fetch as typeof fetch;
    let uploads = 0;
    const broken = ((input: string | URL | Request, init?: RequestInit) => {
      if (urlOf(input).endsWith('/v1/uploads') && init?.method === 'POST') {
        uploads += 1;
        // The third upload answers a body that cannot be read: an error that is none of the
        // run's own kinds.
        if (uploads === 3) {
          return Promise.resolve({
            status: 201,
            text: () => Promise.reject(new TypeError('the body stream broke')),
          } as unknown as Response);
        }
      }
      return inner(input, init);
    }) as typeof fetch;
    const code = await main(['photo', '--base-url', BASE, '--out', OUT, ...TWO], {
      ...world.deps,
      fetch: broken,
    });
    expect(code).toBe(4);
    expect(world.written.size).toBe(0);
    expect(world.seen.filter((r) => r.method === 'DELETE')).toHaveLength(2);
    expect(world.printed).toEqual([
      'perf:media: the run stopped on an unexpected TypeError',
      'perf:media: deleted 2 of 2 posts made',
    ]);
  });

  it('a clip cut short by an interrupted encode is made again before the run', async () => {
    const world = fakeWorld({ mode: 'video' });
    const clip = '/fake-tmp/citizenrun-perf-media/h264-720p-60s.mp4';
    // What each path on disk holds: the clip is left cut short until ffmpeg writes a whole one.
    const files = new Map<string, 'cut' | 'whole'>([[clip, 'cut']]);
    const encodedTo: string[] = [];
    const spawn: SpawnFn = (command, args) => {
      const target = args.at(-1) ?? '';
      if (command === 'git') {
        return Promise.resolve({ status: 0, stdout: `${'c'.repeat(40)}\n`, stderr: '' });
      }
      if (command.endsWith('ffmpeg')) {
        encodedTo.push(target);
        files.set(target, 'whole');
        return Promise.resolve({ status: 0, stdout: '', stderr: '' });
      }
      if (command.endsWith('ffprobe') && files.has(target)) {
        return Promise.resolve({
          status: 0,
          stdout: JSON.stringify({
            streams: [{ codec_type: 'video', codec_name: 'h264', width: 1280, height: 720 }],
            format: { duration: files.get(target) === 'whole' ? '60.000000' : '23.400000' },
          }),
          stderr: '',
        });
      }
      return Promise.reject(enoent());
    };
    const inner = world.deps.readFile;
    if (inner === undefined) throw new Error('the fake world reads no files');
    const code = await main(
      ['video', '--base-url', BASE, '--out', OUT, '--email', 'load_43@example.test'],
      {
        ...world.deps,
        spawn,
        env: { PERF_REVIEW_CODE: CODE, FFMPEG_PATH: '/x/ffmpeg', FFPROBE_PATH: '/x/ffprobe' },
        readFile: (path) =>
          files.has(path) ? Promise.resolve(new Uint8Array(CLIP_BYTES).fill(9)) : inner(path),
        rename: (from, to) => {
          const held = files.get(from);
          if (held === undefined) return Promise.reject(enoent());
          files.delete(from);
          files.set(to, held);
          return Promise.resolve();
        },
      },
    );
    expect(code).toBe(0);
    // One encode, written beside the clip and moved into its place only once it probes whole.
    expect(encodedTo).toHaveLength(1);
    expect(encodedTo[0]).not.toBe(clip);
    expect([...files.entries()]).toEqual([[clip, 'whole']]);
  });

  it('a staging run sends no x-real-ip header', async () => {
    const world = fakeWorld({ mode: 'photo' });
    const out = join(OUTSIDE, 'staging-record.json');
    const code = await main(
      ['photo', '--base-url', `https://${STAGING_HOST}`, '--out', out, ...TWO],
      world.deps,
    );
    expect(code).toBe(0);
    const requests = world.seen.filter((r) => r.url.startsWith(`https://${STAGING_HOST}/`));
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(
        Object.keys(request.headers).map((h) => h.toLowerCase()),
        request.url,
      ).not.toContain('x-real-ip');
    }
  });

  it('a post refused for the post limit waits for the next minute and is made then', async () => {
    // perf.yml's video run follows its photo run with the same account: ten photo posts and the
    // first video can fall in one minute of post.create, which allows ten.
    const world = fakeWorld({ mode: 'video' });
    const inner = world.deps.fetch as typeof fetch;
    const clock = world.deps.clock;
    if (clock === undefined) throw new Error('the fake world has no clock');
    let posts = 0;
    // When each post was asked for, in order.
    const asked: number[] = [];
    const limited = ((input: string | URL | Request, init?: RequestInit) => {
      if (urlOf(input).endsWith('/v1/posts') && init?.method === 'POST') {
        posts += 1;
        asked.push(clock.now());
        if (posts === 1) {
          return Promise.resolve(
            new Response(JSON.stringify({ error: { code: 'rate_limited' } }), { status: 429 }),
          );
        }
      }
      return inner(input, init);
    }) as typeof fetch;
    const code = await main(
      ['video', '--base-url', BASE, '--out', OUT, '--email', 'load_43@example.test'],
      {
        ...world.deps,
        fetch: limited,
        env: { PERF_REVIEW_CODE: CODE, FFMPEG_PATH: '/x/ffmpeg', FFPROBE_PATH: '/x/ffprobe' },
      },
    );
    expect(code).toBe(0);
    expect(world.printed).toContain(POST_LIMIT_WAIT_LINE);
    // One more ask than the sample, after a whole window of the limit.
    expect(posts).toBe(4);
    expect((asked[1] ?? 0) - (asked[0] ?? 0)).toBeGreaterThanOrEqual(POST_LIMIT_WAIT_MS);
    const record = JSON.parse(world.written.get(OUT) ?? 'null') as MediaPerfRecord;
    expect(record.samples.map((s) => s.finalStatus)).toEqual(['live', 'live', 'live']);
    // The wait is before the post is made: the sample is timed from the answer that made it.
    for (const sample of record.samples) {
      expect(sample.ms).toBeLessThan(POST_LIMIT_WAIT_MS);
    }
  });
});
