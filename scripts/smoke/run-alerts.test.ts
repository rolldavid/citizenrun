import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { psqlArgs, SmokeArgsError } from './lib.ts';
import { checkPlan, main, parseRunAlertsArgs, SQL } from './run-alerts.ts';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STANDIN_DB = 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_standin';
const SEEDED_DB = 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e';
const RUN_DIR = '/tmp/smoke-run-fixture';

const STANDIN = [
  'standin',
  '--base-url',
  'http://localhost:8080',
  '--email',
  'load_30@example.test',
  '--address-start',
  '201',
  '--database-url',
  STANDIN_DB,
  '--out',
  '.review-evidence/smoke/standin.json',
];
const STAGING = [
  'standin',
  '--base-url',
  'https://staging.example.test',
  '--email',
  'perf_01@example.test',
  '--address-start',
  '171',
  '--out',
  '/tmp/m04-staging-standin.json',
];
const SEEDED = [
  'seeded',
  '--database-url',
  SEEDED_DB,
  '--stack-log',
  `${RUN_DIR}/seeded-1.log`,
  '--work-dir',
  RUN_DIR,
  '--address-start',
  '206',
  '--out',
  '.review-evidence/smoke/seeded.json',
];
const DRY_RUN = [
  'seeded',
  '--dry-run',
  '--database-url',
  SEEDED_DB,
  '--stack-log',
  `${RUN_DIR}/seeded-dry.log`,
  '--work-dir',
  RUN_DIR,
  '--address-start',
  '211',
  '--out',
  '.review-evidence/smoke/dry-run.json',
];

function refusedNaming(argv: readonly string[], flag: string): void {
  let caught: unknown = null;
  try {
    parseRunAlertsArgs(argv);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(SmokeArgsError);
  expect((caught as Error).message).toContain(flag);
}

function withFlag(argv: readonly string[], flag: string, value: string): string[] {
  const index = argv.indexOf(flag);
  return index < 0 ? [...argv, flag, value] : argv.map((arg, i) => (i === index + 1 ? value : arg));
}

describe('run-alerts', () => {
  it('parses each mode', () => {
    expect(parseRunAlertsArgs(STANDIN)).toMatchObject({
      mode: 'standin',
      addressStart: 201,
      databaseUrl: STANDIN_DB,
      states: ['NC', 'TX', 'WA', 'LA', 'VA'],
    });
    expect(parseRunAlertsArgs(STAGING)).toMatchObject({ mode: 'standin', databaseUrl: null });
    expect(parseRunAlertsArgs(SEEDED)).toMatchObject({
      mode: 'seeded',
      dryRun: false,
      addressStart: 206,
    });
    expect(parseRunAlertsArgs(DRY_RUN)).toMatchObject({
      mode: 'seeded',
      dryRun: true,
      addressStart: 211,
    });
    expect(parseRunAlertsArgs([...STANDIN, '--states', 'VA,NC'])).toMatchObject({
      states: ['NC', 'VA'],
    });

    refusedNaming([...STANDIN, '--stack-log', '/tmp/x.log'], '--stack-log');
    refusedNaming([...STANDIN, '--dry-run'], '--dry-run');
    refusedNaming([...SEEDED, '--email', 'load_30@example.test'], '--email');
    refusedNaming([...STAGING, '--database-url', STANDIN_DB], '--database-url');
    refusedNaming(withFlag(SEEDED, '--work-dir', `${REPO_ROOT}tmp-run`), '--work-dir');
    refusedNaming([...STANDIN, '--states', 'NC,XX'], '--states');
    refusedNaming(withFlag(STANDIN, '--out', 'x.json'), '--out');
    refusedNaming(withFlag(STANDIN, '--email', 'someone@example.test'), '--email');
    refusedNaming(withFlag(SEEDED, '--database-url', STANDIN_DB), '--database-url');
    refusedNaming([...STANDIN, '--unknown', 'x'], '--unknown');

    expect(parseRunAlertsArgs(withFlag(STANDIN, '--out', '/tmp/x.json')).out).toBe('/tmp/x.json');
    expect(parseRunAlertsArgs(withFlag(STANDIN, '--out', '.review-evidence/x.json')).out).toBe(
      '.review-evidence/x.json',
    );
  });

  it('never repeats a value in a refusal', () => {
    let caught: unknown = null;
    try {
      parseRunAlertsArgs(withFlag(STANDIN, '--email', 'someone@example.test'));
    } catch (error) {
      caught = error;
    }
    expect((caught as Error).message).not.toContain('example.test');
  });

  it('the review code comes from the environment', async () => {
    const requests: string[] = [];
    const printed: string[] = [];
    const fakeFetch = ((url: string) => {
      requests.push(url);
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as typeof fetch;
    const code = await main(withFlag(STANDIN, '--out', '/tmp/smoke-never-written.json'), {
      fetch: fakeFetch,
      env: {},
      print: (line) => {
        printed.push(line);
      },
      now: () => new Date('2027-03-02T03:30:00Z'),
      sleep: () => Promise.resolve(),
    });
    expect(code).toBe(3);
    expect(requests).toEqual([]);
    expect(printed).toEqual(['run-alerts: PERF_REVIEW_CODE is not set']);
  });

  it('the dry run skips every wait', () => {
    expect(checkPlan('seeded', true)).toEqual([
      'seed-activity',
      'zones',
      'accounts',
      'office-choice',
      'dry-load',
      'dry-send',
      'unsubscribe-probe',
    ]);
    expect(checkPlan('seeded', false)).toEqual([
      'seed-activity',
      'zones',
      'accounts',
      'office-choice',
      'declare',
      'load',
      'reminder',
      'public-declaration',
      'receipts',
      'deadline-changed',
      'unsubscribe-probe',
    ]);
    expect(checkPlan('standin', false)).toEqual([
      'standin-preconditions',
      'account',
      'offices',
      'declarations',
      'forms',
      'ics',
      'feed',
      'withdraw',
    ]);
  });
});

describe('the queries', () => {
  it('every query names its values in a form psql accepts', () => {
    const names = new Set<string>();
    for (const sql of Object.values(SQL)) {
      for (const match of sql.matchAll(/:'([^']+)'/g)) {
        names.add(match[1] ?? '');
      }
    }
    expect(names.size).toBeGreaterThan(0);
    for (const name of names) {
      expect(() => psqlArgs(SEEDED_DB, { [name]: 'x' }), name).not.toThrow();
    }
  });
});
