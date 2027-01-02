import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SEED_FACT_QUERIES,
  UsageError,
  createApiRestarter,
  ensureClassifierFiles,
  makeReviewCode,
  parseStackArgs,
  readSeedFacts,
  reviewSignInEmails,
  stackBuckets,
  stackDatabaseName,
  stackDatabaseUrl,
  stackEnv,
  stackServerUrl,
  stackStoreEndpoint,
  seedFactScript,
  standInPidFile,
  stopWithin,
  writePidFile,
} from './e2e-stack.ts';
import type { SeedFactKey, SeedFactQuery } from './e2e-stack.ts';

const BASE = { PATH: '/bin' };

function keysStartingWith(env: Record<string, string>, prefixes: readonly string[]): string[] {
  return Object.keys(env).filter((key) => prefixes.some((prefix) => key.startsWith(prefix)));
}

describe('parseStackArgs', () => {
  it('is the seeded stack with nothing started or built by default', () => {
    expect(parseStackArgs([])).toEqual({ up: false, build: false, mode: 'seeded' });
  });

  it('sets all three flags', () => {
    expect(parseStackArgs(['--up', '--build', '--stand-in'])).toEqual({
      up: true,
      build: true,
      mode: 'standIn',
    });
  });

  it('throws a usage error on any other argument', () => {
    expect(() => parseStackArgs(['--nope'])).toThrow(UsageError);
    expect(() => parseStackArgs(['--up', 'extra'])).toThrow(/usage: tsx scripts\/e2e-stack\.ts/);
  });
});

describe('the stack names', () => {
  it('gives each form its database', () => {
    expect(stackDatabaseName('seeded')).toBe('citizenrun_e2e');
    expect(stackDatabaseName('standIn')).toBe('citizenrun_standin');
  });

  it('gives the stand-in the pipeline home data bucket and the seeded stack its own', () => {
    expect(stackBuckets('standIn').data).toBe('data');
    expect(stackBuckets('seeded').data).toBe('e2e-data');
    expect(stackBuckets('seeded')).toEqual({
      media: 'e2e-media',
      data: 'e2e-data',
      backups: 'e2e-backups',
      legal: 'e2e-legal',
    });
    expect(stackBuckets('standIn')).toEqual({
      media: 'standin-media',
      data: 'data',
      backups: 'standin-backups',
      legal: 'standin-legal',
    });
  });

  it('lists the 51 review sign-in addresses', () => {
    const emails = reviewSignInEmails().split(',');
    expect(emails).toHaveLength(51);
    expect(emails[0]).toBe('perf_01@example.test');
    expect(emails[1]).toBe('load_01@example.test');
    expect(emails[50]).toBe('load_50@example.test');
    expect(new Set(emails).size).toBe(51);
  });

  it('makes a six-digit review code with its leading zeros', () => {
    expect(makeReviewCode(() => 42)).toBe('000042');
    expect(makeReviewCode(() => 999_999)).toBe('999999');
  });

  it('asks for a code between 0 and 999999', () => {
    const asked: [number, number][] = [];
    makeReviewCode((min, max) => {
      asked.push([min, max]);
      return min;
    });
    expect(asked).toEqual([[0, 1_000_000]]);
  });
});

describe('the servers', () => {
  it('defaults to the compose stack on localhost', () => {
    expect(stackServerUrl({}).href).toBe(
      'postgres://citizenrun:citizenrun@localhost:5432/postgres',
    );
    expect(stackStoreEndpoint({})).toBe('http://localhost:8333');
    expect(stackDatabaseUrl('seeded', {})).toBe(
      'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
    );
    expect(stackDatabaseUrl('standIn', {})).toBe(
      'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_standin',
    );
  });

  it('takes the server and the store from the harness settings of a job container', () => {
    const base = {
      TEST_DATABASE_URL: 'postgres://citizenrun:citizenrun@postgres:5432/postgres',
      TEST_S3_ENDPOINT: 'http://seaweedfs:8333',
    };
    expect(stackDatabaseUrl('seeded', base)).toBe(
      'postgresql://citizenrun:citizenrun@postgres:5432/citizenrun_e2e',
    );
    expect(stackStoreEndpoint(base)).toBe('http://seaweedfs:8333');
  });

  it('refuses a server or store away from this machine and the compose network', () => {
    expect(() =>
      stackServerUrl({ TEST_DATABASE_URL: 'postgres://u:p@db.example.test:5432/postgres' }),
    ).toThrow(/does not use/);
    expect(() => stackServerUrl({ TEST_DATABASE_URL: 'mysql://u:p@localhost/x' })).toThrow(
      /not a postgres URL/,
    );
    expect(() => stackStoreEndpoint({ TEST_S3_ENDPOINT: 'https://s3.example.test' })).toThrow(
      /does not use/,
    );
  });
});

describe('stackEnv', () => {
  it('gives the seeded API its settings and no worker-only bucket', () => {
    const env = stackEnv({ mode: 'seeded', role: 'api', base: BASE, reviewCode: null });
    expect(env.APP_ENV).toBe('ci');
    expect(env.NODE_ENV).toBe('production');
    expect(env.PORT).toBe('8080');
    expect(env.PUBLIC_URL).toBe('http://localhost:8080');
    expect(env.DATABASE_URL?.endsWith('/citizenrun_e2e')).toBe(true);
    expect(env.MEDIA_BUCKET).toBe('e2e-media');
    expect(env.MEDIA_ENDPOINT).toBe('http://localhost:8333');
    expect(env.ENABLE_DEV_ROUTES).toBe('true');
    expect(env.CLIENT_IP_HEADER).toBe('x-real-ip');
    expect(env.ADMIN_EMAILS).toBe('admin@example.test');
    expect(keysStartingWith(env, ['LEGAL_', 'DATA_', 'BACKUPS_'])).toEqual([]);
    expect(env.REVIEW_SIGNIN_CODE).toBeUndefined();
  });

  it('the api alone gets the part of the key to private chats, one that protects nothing', () => {
    const of = (role: 'api' | 'worker') =>
      stackEnv({ mode: 'seeded', role, base: BASE, reviewCode: null }).CHAT_STORE_KEYS;
    expect(of('api')).toMatch(/^1:A{43}=$/u);
    expect(of('worker')).toBeUndefined();
  });

  it('the api gets the fixture claims address', () => {
    for (const mode of ['seeded', 'standIn'] as const) {
      const api = stackEnv({ mode, role: 'api', base: BASE, reviewCode: '123456' });
      expect(api.CLAIMS_EMAIL, mode).toBe('claims@example.test');
      const worker = stackEnv({ mode, role: 'worker', base: BASE, reviewCode: '123456' });
      expect('CLAIMS_EMAIL' in worker, mode).toBe(false);
    }
  });

  it('gives the seeded worker its three bucket sets and no dev routes', () => {
    const env = stackEnv({ mode: 'seeded', role: 'worker', base: BASE, reviewCode: null });
    expect(env.LEGAL_BUCKET).toBe('e2e-legal');
    expect(env.DATA_BUCKET).toBe('e2e-data');
    expect(env.BACKUPS_BUCKET).toBe('e2e-backups');
    expect(env.MEDIA_BUCKET).toBe('e2e-media');
    expect(env.ADMIN_URL).toBe('http://localhost:8070');
    expect(env.ENABLE_DEV_ROUTES).toBeUndefined();
    expect(env.CLIENT_IP_HEADER).toBeUndefined();
    for (const prefix of ['MEDIA', 'DATA', 'BACKUPS', 'LEGAL']) {
      expect(env[`${prefix}_ENDPOINT`]).toBe('http://localhost:8333');
      expect(env[`${prefix}_REGION`]).toBe('us-east-1');
      expect(env[`${prefix}_ACCESS_KEY_ID`]).toBe('osdev');
      expect(env[`${prefix}_SECRET_ACCESS_KEY`]).toBe('osdev-secret-key');
    }
  });

  it('gives the stand-in API its database and the review sign-in', () => {
    const env = stackEnv({ mode: 'standIn', role: 'api', base: BASE, reviewCode: '123456' });
    expect(env.APP_ENV).toBe('local');
    expect(env.DATABASE_URL?.endsWith('/citizenrun_standin')).toBe(true);
    expect(env.MEDIA_BUCKET).toBe('standin-media');
    expect(env.REVIEW_SIGNIN_CODE).toBe('123456');
    expect(env.REVIEW_SIGNIN_EMAILS).toBe(reviewSignInEmails());
  });

  it('gives the stand-in worker the data bucket and no review sign-in', () => {
    const env = stackEnv({ mode: 'standIn', role: 'worker', base: BASE, reviewCode: '123456' });
    expect(env.DATA_BUCKET).toBe('data');
    expect(env.LEGAL_BUCKET).toBe('standin-legal');
    expect(env.REVIEW_SIGNIN_CODE).toBeUndefined();
    expect(env.REVIEW_SIGNIN_EMAILS).toBeUndefined();
  });

  it('passes no owner value from the shell to any child', () => {
    const base = {
      RESEND_API_KEY: 're_fixture',
      ANTHROPIC_API_KEY: 'fixture',
      GEO_API_KEY: 'fixture',
      PATH: '/bin',
      HOME: '/home/fixture',
      TEST_DATABASE_URL: 'postgres://citizenrun:citizenrun@127.0.0.1:55432/postgres',
      EMAIL_FROM: 'fixture@example.test',
    };
    for (const mode of ['seeded', 'standIn'] as const) {
      for (const role of ['api', 'worker'] as const) {
        const env = stackEnv({ mode, role, base, reviewCode: '000001' });
        expect(env.RESEND_API_KEY).toBeUndefined();
        expect(env.ANTHROPIC_API_KEY).toBeUndefined();
        expect(env.GEO_API_KEY).toBeUndefined();
        expect(env.EMAIL_FROM).toBeUndefined();
        expect(env.TEST_DATABASE_URL).toBeUndefined();
        expect(env.PATH).toBe('/bin');
        expect(env.HOME).toBe('/home/fixture');
        expect(env.DATABASE_URL).toBe(
          `postgresql://citizenrun:citizenrun@127.0.0.1:55432/${stackDatabaseName(mode)}`,
        );
      }
    }
  });

  it('copies only the six allow-listed shell variables that are set', () => {
    const env = stackEnv({
      mode: 'seeded',
      role: 'worker',
      base: { PATH: '/bin', TZ: 'UTC', NODE_OPTIONS: '--enable-source-maps', SHELL: '/bin/zsh' },
      reviewCode: null,
    });
    expect(env.TZ).toBe('UTC');
    expect(env.NODE_OPTIONS).toBe('--enable-source-maps');
    expect(env.SHELL).toBeUndefined();
    expect('LANG' in env).toBe(false);
    expect('TMPDIR' in env).toBe(false);
  });
});

describe('the worker of both forms', () => {
  it('the worker links admin alerts to the local admin server', () => {
    for (const mode of ['seeded', 'standIn'] as const) {
      const worker = stackEnv({ mode, role: 'worker', base: BASE, reviewCode: '000001' });
      expect(worker.ADMIN_URL, mode).toBe('http://localhost:8070');
      const api = stackEnv({ mode, role: 'api', base: BASE, reviewCode: '000001' });
      expect(api.ADMIN_URL, mode).toBeUndefined();
    }
  });

  it("gives the worker the shell's media tool paths only when they are set", () => {
    const base = {
      PATH: '/bin',
      FFMPEG_PATH: '/opt/homebrew/bin/ffmpeg',
      FFPROBE_PATH: '/opt/homebrew/bin/ffprobe',
    };
    for (const mode of ['seeded', 'standIn'] as const) {
      const worker = stackEnv({ mode, role: 'worker', base, reviewCode: null });
      expect(worker.FFMPEG_PATH, mode).toBe('/opt/homebrew/bin/ffmpeg');
      expect(worker.FFPROBE_PATH, mode).toBe('/opt/homebrew/bin/ffprobe');
      const api = stackEnv({ mode, role: 'api', base, reviewCode: null });
      expect(api.FFMPEG_PATH, mode).toBeUndefined();
      expect(api.FFPROBE_PATH, mode).toBeUndefined();
      const bare = stackEnv({ mode, role: 'worker', base: BASE, reviewCode: null });
      expect('FFMPEG_PATH' in bare, mode).toBe(false);
      expect('FFPROBE_PATH' in bare, mode).toBe(false);
    }
  });

  it('the stack fetches the classifier files first', async () => {
    const calls: { dest: string }[] = [];
    await ensureClassifierFiles('/repo', {
      fetchModels: (options) => {
        calls.push({ dest: options.dest });
        return Promise.resolve({ present: ['a.onnx'], fetched: ['b.onnx'], missing: [] });
      },
    });
    expect(calls).toEqual([{ dest: '/repo/apps/worker/models' }]);

    await expect(
      ensureClassifierFiles('/repo', {
        fetchModels: () =>
          Promise.resolve({ present: ['a.onnx'], fetched: [], missing: ['b.onnx'] }),
      }),
    ).rejects.toThrow(
      'the classifier files could not be fetched; run node scripts/fetch-models.ts',
    );
    await expect(
      ensureClassifierFiles('/repo', {
        fetchModels: () => Promise.reject(new Error('model download failed: b.onnx 404')),
      }),
    ).rejects.toThrow(
      'the classifier files could not be fetched; run node scripts/fetch-models.ts',
    );
  });
});

/** A statement with every run of whitespace collapsed to one space. */
function collapsed(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim();
}

/** Answers each fact's statement from fixed rows, and records the parameters it was given. */
function fakeQuery(
  rows: Readonly<Record<SeedFactKey, readonly Record<string, unknown>[]>>,
  asked: { key: SeedFactKey; params: readonly string[] }[] = [],
): SeedFactQuery {
  return (key, params) => {
    asked.push({ key, params });
    return Promise.resolve(rows[key]);
  };
}

/** Rows a fixture database would give: a district id and point, and two office slugs. */
const FIXTURE_ROWS = {
  durhamPoint: [{ district_id: '00000000-0000-4000-8000-000000000001', lat: 36.03, lng: -78.87 }],
  officeWithDeadline: [{ slug: 'zz-fixture-office-with-deadline' }],
  officeNotKnown: [{ slug: 'zz-fixture-office-not-known' }],
  postOfSeed02: [{ id: '00000000-0000-4000-8000-000000000002' }],
} as const;

describe('the seed facts', () => {
  it('seed fact queries are complete', () => {
    expect(Object.keys(SEED_FACT_QUERIES).sort()).toEqual([
      'durhamPoint',
      'officeNotKnown',
      'officeWithDeadline',
      'postOfSeed02',
    ]);
    const point = collapsed(SEED_FACT_QUERIES.durhamPoint);
    expect(point).toContain('d.id as district_id');
    expect(point).toContain('as lat');
    expect(point).toContain('as lng');
    for (const key of ['officeWithDeadline', 'officeNotKnown'] as const) {
      const sql = collapsed(SEED_FACT_QUERIES[key]);
      expect(sql, key).toContain('o.retired_at is null');
      expect(sql, key).toContain('dc.id = $1');
    }
    const notKnown = collapsed(SEED_FACT_QUERIES.officeNotKnown);
    expect(notKnown).toContain('o.pay_annual_cents is null');
    expect(notKnown).toContain('o.pay_amount_cents is null');
    expect(notKnown).toContain("o.pay_kind is distinct from 'none'");
    // A repost is newer than the account's own posts in the seed data and is no page of its own.
    const post = collapsed(SEED_FACT_QUERIES.postOfSeed02);
    expect(post).toContain("u.handle = 'seed_user_02' and p.kind = 'post' and p.status = 'live'");
    expect(post).toContain('order by p.created_at desc, p.id desc limit 1');
    // Every value is bound: no statement holds a placeholder of a template or a quoted parameter.
    for (const sql of Object.values(SEED_FACT_QUERIES)) {
      expect(sql).not.toContain('${');
      expect(sql).not.toMatch(/'\$\d/);
    }
  });

  it('officeWithDeadline does not read next_filing_deadline', () => {
    const sql = collapsed(SEED_FACT_QUERIES.officeWithDeadline);
    expect(sql).not.toContain('next_filing_deadline');
    expect(sql).not.toContain('next_election_id');
    for (const part of [
      'from elections e',
      'e.retired_at is null',
      "e.kind not in ('primary_runoff', 'general_runoff')",
      'e.filing_deadline >= t.today',
      'e.filing_deadline is null and e.election_date > t.today',
      'coalesce(e.filing_deadline, e.election_date), e.election_date',
      "array['primary', 'general', 'special', 'primary_runoff', 'general_runoff']",
      'ne.filing_deadline is not null',
      'order by ne.filing_deadline, o.slug',
    ]) {
      expect(sql).toContain(part);
    }
  });

  it('reads the facts and binds the district to the two offices', async () => {
    const asked: { key: SeedFactKey; params: readonly string[] }[] = [];
    expect(await readSeedFacts(fakeQuery(FIXTURE_ROWS, asked))).toEqual({
      durhamPoint: { lat: 36.03, lng: -78.87 },
      officeWithDeadline: 'zz-fixture-office-with-deadline',
      officeNotKnown: 'zz-fixture-office-not-known',
      postOfSeed02: '00000000-0000-4000-8000-000000000002',
    });
    const district = FIXTURE_ROWS.durhamPoint[0].district_id;
    expect(asked).toEqual([
      { key: 'durhamPoint', params: [] },
      { key: 'officeWithDeadline', params: [district] },
      { key: 'officeNotKnown', params: [district] },
      { key: 'postOfSeed02', params: [] },
    ]);
  });

  it('a missing fact stops the stack', async () => {
    await expect(readSeedFacts(fakeQuery({ ...FIXTURE_ROWS, officeNotKnown: [] }))).rejects.toThrow(
      'seed fact officeNotKnown not found',
    );
    await expect(
      readSeedFacts(fakeQuery({ ...FIXTURE_ROWS, officeWithDeadline: [] })),
    ).rejects.toThrow(
      'seed fact officeWithDeadline not found: an office in Durham County whose next fileable election has a filing deadline today or later',
    );
    await expect(readSeedFacts(fakeQuery({ ...FIXTURE_ROWS, durhamPoint: [] }))).rejects.toThrow(
      'seed fact durhamPoint not found: the Durham County district with a label point',
    );
    await expect(readSeedFacts(fakeQuery({ ...FIXTURE_ROWS, postOfSeed02: [] }))).rejects.toThrow(
      'seed fact postOfSeed02 not found: a live post written by seed_user_02',
    );
  });

  it('prepares the statement and passes each value as a psql variable', () => {
    const script = seedFactScript('select 1 where $1 = $2', 2);
    expect(script).toContain('prepare seed_fact as select');
    expect(script).toContain("execute seed_fact(:'p1', :'p2');");
    expect(seedFactScript('select 1', 0)).toContain('execute seed_fact;');
  });
});

/** A promise and the function that settles it. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** Fakes of a restart's three steps that record what they were asked, in order. */
function fakeRestart(waitReady: () => Promise<boolean>) {
  const calls: string[] = [];
  const printed: string[] = [];
  const restarter = createApiRestarter({
    stopApi: () => {
      calls.push('stopApi');
      return Promise.resolve();
    },
    startApi: () => {
      calls.push('startApi');
      return Promise.resolve();
    },
    waitReady: () => {
      calls.push('waitReady');
      return waitReady();
    },
    print: (line) => printed.push(line),
  });
  return { calls, printed, restarter };
}

describe("the stand-in's api restart", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('the pid file lives in the temporary folder', () => {
    expect(standInPidFile()).toBe(join(tmpdir(), 'citizenrun-standin.pid'));
  });

  it('the pid file holds the process id alone, for this user only', () => {
    const folder = mkdtempSync(join(tmpdir(), 'e2e-stack-'));
    try {
      const file = join(folder, 'stand-in.pid');
      writeFileSync(file, 'left over from an earlier run', { mode: 0o644 });
      writePidFile(file);
      expect(readFileSync(file, 'utf8')).toBe(String(process.pid));
      expect(statSync(file).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('a restart stops the api, starts it again and waits', async () => {
    const { calls, printed, restarter } = fakeRestart(() => Promise.resolve(true));
    expect(await restarter.restart()).toBe('restarted');
    expect(calls).toEqual(['stopApi', 'startApi', 'waitReady']);
    expect(printed).toEqual(['e2e-stack: api restart started', 'e2e-stack: api restart done']);
  });

  it('a second signal during a restart is ignored', async () => {
    const ready = deferred<boolean>();
    const { calls, printed, restarter } = fakeRestart(() => ready.promise);
    const first = restarter.restart();
    expect(await restarter.restart()).toBe('already_restarting');
    ready.resolve(true);
    expect(await first).toBe('restarted');
    expect(calls.filter((call) => call === 'startApi')).toHaveLength(1);
    expect(printed).toHaveLength(2);
    // Once it is done, the next signal restarts again.
    expect(await restarter.restart()).toBe('restarted');
  });

  it('a restart that never becomes ready fails', async () => {
    const { printed, restarter } = fakeRestart(() => Promise.resolve(false));
    expect(await restarter.restart()).toBe('failed');
    expect(printed).toEqual(['e2e-stack: api restart started']);
  });

  it('kills a child that has not drained in time, and only then', async () => {
    vi.useFakeTimers();
    const signals: unknown[] = [];
    const exit = deferred<null>();
    const stopped = stopWithin(
      {
        child: {
          exitCode: null,
          signalCode: null,
          kill: (signal) => {
            signals.push(signal);
            if (signal === 'SIGKILL') {
              exit.resolve(null);
            }
            return true;
          },
        },
        exited: exit.promise,
      },
      45_000,
    );
    await vi.advanceTimersByTimeAsync(44_999);
    expect(signals).toEqual(['SIGTERM']);
    await vi.advanceTimersByTimeAsync(1);
    await stopped;
    expect(signals).toEqual(['SIGTERM', 'SIGKILL']);
  });

  it('sends no kill to a child that drained', async () => {
    vi.useFakeTimers();
    const signals: unknown[] = [];
    const exit = deferred<null>();
    const kill = (signal: unknown): boolean => {
      signals.push(signal);
      exit.resolve(null);
      return true;
    };
    await stopWithin(
      { child: { exitCode: null, signalCode: null, kill }, exited: exit.promise },
      45_000,
    );
    await vi.advanceTimersByTimeAsync(45_000);
    expect(signals).toEqual(['SIGTERM']);
  });
});
