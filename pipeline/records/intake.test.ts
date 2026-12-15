import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IntakeReportSchema } from './intake-schemas.ts';
import {
  RECORDS_INTAKE_FIXTURES_USAGE,
  RECORDS_INTAKE_USAGE,
  intakeOutRefusal,
  parseIntakeArgs,
  runRecordsIntake,
  runRecordsIntakeArgv,
} from './intake.ts';
import type { IntakeArgs, IntakeDeps } from './intake.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'intake', 'zz-restore');
const NOW = new Date('2026-12-03T12:00:00.000Z');
const BASE = '/x/root';
const parse = (argv: readonly string[], base = BASE) => parseIntakeArgs(argv, base);
const H01 = 'ocd-vote/00000000-0000-4000-8000-000000000101';
const P4 = 'openstates:ocd-person/00000000-0000-4000-a000-000000000004';

const BODY = [
  '- key: zz-house',
  '  name: Fixture House',
  '  tier: state',
  '  scope: ZZ',
  '  state: ZZ',
  '  office_type_ids: [state-house]',
  '  jurisdiction: null',
  '  legistar_client: null',
  '  source: openstates',
  '  screen: off',
  '  clerk_contact_url: null',
  '  coverage: votes',
  '  coverage_reason: null',
  '  stage_target: off',
  '  window_from: 2023-01-01',
  '  minutes_url: null',
  '  official_hosts: [www.zzleg.example]',
  '  sort: 1',
  '',
].join('\n');

let work: string;
let root: string;
let restore: string;
let lines: string[];
let printed: string[];

function restoreCopy(into: string): string {
  mkdirSync(into, { recursive: true });
  for (const file of readdirSync(FIXTURES)) {
    copyFileSync(join(FIXTURES, file), join(into, file.replace(/^zz-/, '')));
  }
  return into;
}

function deps(overrides: Partial<IntakeDeps> = {}): IntakeDeps {
  return {
    repoRoot: root,
    now: NOW,
    ctx: null,
    isIgnored: () => Promise.resolve(true),
    log: createLogger({ service: 'pipeline', level: 'info', sink: (line) => lines.push(line) }),
    print: (line) => printed.push(line),
    printError: (line) => printed.push(line),
    ...overrides,
  };
}

/** Each log line's code: the reason of a usage error or a failure, else its event. */
const events = (): { event: string }[] =>
  lines.map((line) => {
    const parsed = JSON.parse(line) as { event: string; reason?: string };
    return { event: parsed.reason ?? parsed.event };
  });

const args = (argv: readonly string[]): IntakeArgs => {
  const parsed = parse(argv);
  if ('error' in parsed) throw new Error(parsed.error);
  return parsed;
};

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'intake-'));
  root = join(work, 'repo');
  mkdirSync(join(root, 'data', 'records'), { recursive: true });
  writeFileSync(join(root, 'data', 'records', 'bodies.yaml'), BODY);
  restore = restoreCopy(join(work, 'restore'));
  lines = [];
  printed = [];
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('parseIntakeArgs', () => {
  it('reads the census form and the fixture form', () => {
    expect(
      parse(['--state', 'ZZ,ZY', '--out', '/x/out', '--from-restore=/x/r', '--month', '2026-11']),
    ).toEqual({
      states: ['ZZ', 'ZY'],
      out: '/x/out',
      fromRestore: '/x/r',
      month: '2026-11',
      fetchedAt: null,
      extractTo: null,
      withText: false,
      aliases: null,
      saveFixtures: null,
      body: null,
    });
    expect(
      parse([
        '--state',
        'ZZ',
        '--from-restore',
        '/x/r',
        '--month',
        '2026-11',
        '--save-fixtures',
        `${H01},${H01}`,
        '--body',
        'zz-house',
        '--fetched-at',
        '2026-11-02T03:04:05Z',
      ]),
    ).toMatchObject({
      saveFixtures: [H01],
      body: 'zz-house',
      fetchedAt: '2026-11-02T03:04:05.000Z',
      out: null,
    });
    expect(
      parse(['--state', 'ZZ', '--out', '/x/o', '--extract-to', '/x/e', '--with-text']),
    ).toMatchObject({ extractTo: '/x/e', withText: true });
  });

  it('reads a relative path against the base it is given, the repository root', () => {
    expect(
      parse(['--state', 'ZZ', '--out', 'out', '--aliases', '../a.yaml'], '/x/start'),
    ).toMatchObject({
      out: '/x/start/out',
      aliases: '/x/a.yaml',
    });
  });

  it('names each usage error by its code', () => {
    const code = (argv: string[]) => {
      const parsed = parse(argv);
      return 'error' in parsed ? parsed.error : null;
    };
    expect(code(['--out', '/x'])).toBe('intake.bad_state');
    expect(code(['--state', 'zz', '--out', '/x'])).toBe('intake.bad_state');
    expect(code(['--state', 'ZZ,all', '--out', '/x'])).toBe('intake.bad_state');
    expect(code(['--state', 'ZZ'])).toBe('intake.out_required');
    expect(code(['--state', 'ZZ', '--out', '/x', '--from-restore', '/r'])).toBe(
      'intake.missing_month',
    );
    expect(code(['--state', 'ZZ', '--out', '/x', '--month', '2026-11'])).toBe(
      'intake.missing_month',
    );
    expect(
      code(['--state', 'ZZ', '--out', '/x', '--from-restore', '/r', '--month', '2026-13']),
    ).toBe('intake.missing_month');
    expect(code(['--state', 'ZZ', '--out', '/x', '--fetched-at', '2026-11-02T00:00:00Z'])).toBe(
      'intake.bad_fetched_at',
    );
    expect(
      code([
        '--state',
        'ZZ',
        '--out',
        '/x',
        '--from-restore',
        '/r',
        '--month',
        '2026-11',
        '--fetched-at',
        '2026-11-02',
      ]),
    ).toBe('intake.bad_fetched_at');
    expect(code(['--state', 'ZZ', '--out', '/x', '--with-text'])).toBe(
      'intake.with_text_needs_extract',
    );
    expect(code(['--state', 'ZZ', '--out', '/x', '--body', 'zz-house'])).toBe(
      'intake.bad_combination',
    );
    expect(
      code([
        '--state',
        'ZZ',
        '--out',
        '/x',
        '--from-restore',
        '/r',
        '--month',
        '2026-11',
        '--save-fixtures',
        H01,
        '--body',
        'zz-house',
      ]),
    ).toBe('intake.bad_combination');
    expect(code(['--state', 'ZZ', '--save-fixtures', H01, '--body', 'zz-house'])).toBe(
      'intake.bad_combination',
    );
    expect(
      code([
        '--state',
        'ZZ,ZY',
        '--from-restore',
        '/r',
        '--month',
        '2026-11',
        '--save-fixtures',
        H01,
        '--body',
        'zz-house',
      ]),
    ).toBe('intake.bad_combination');
    expect(code(['--state', 'ZZ', '--out', '/x', '--dry-run'])).toBe('intake.unknown_option');
    expect(code(['--state', 'ZZ', '--out', '/x', '--out', '/y'])).toBe('intake.unknown_option');
    expect(code(['ZZ'])).toBe('intake.unknown_option');
  });

  it('a usage error logs its code and one usage line, and exits 2', async () => {
    expect(await runRecordsIntakeArgv(['--state', 'ZZ'], deps())).toBe(2);
    expect(events().map((e) => e.event)).toEqual(['intake.out_required']);
    expect(printed).toEqual([
      'intake.out_required',
      `usage: pnpm run pipeline ${RECORDS_INTAKE_USAGE}`,
    ]);
    printed.length = 0;
    expect(await runRecordsIntakeArgv(['--state', 'ZZ', '--save-fixtures', H01], deps())).toBe(2);
    expect(printed).toEqual([
      'intake.bad_combination',
      `usage: pnpm run pipeline ${RECORDS_INTAKE_FIXTURES_USAGE}`,
    ]);
  });
});

describe('intakeOutRefusal', () => {
  it('refuses a folder in the repository that git does not ignore, and nothing outside it', async () => {
    const notIgnored = () => Promise.resolve(false);
    const inRepo = args(['--state', 'ZZ', '--out', join(root, 'pipeline', 'intake-check')]);
    expect(await intakeOutRefusal(inRepo, root, notIgnored)).toBe('intake.out_not_ignored');
    expect(await intakeOutRefusal(inRepo, root, () => Promise.resolve(true))).toBeNull();
    const extract = args([
      '--state',
      'ZZ',
      '--out',
      join(work, 'out'),
      '--extract-to',
      join(root, 'x'),
    ]);
    expect(await intakeOutRefusal(extract, root, notIgnored)).toBe('intake.out_not_ignored');
    expect(
      await intakeOutRefusal(args(['--state', 'ZZ', '--out', join(work, 'out')]), root, notIgnored),
    ).toBeNull();
  });
});

describe('runRecordsIntake', () => {
  it('writes the report and every state file from a restore folder', async () => {
    const out = join(work, 'out');
    const code = await runRecordsIntake(
      args(['--state', 'ZZ', '--out', out, '--from-restore', restore, '--month', '2026-11']),
      deps(),
    );
    expect(code).toBe(0);
    const report = IntakeReportSchema.parse(
      JSON.parse(readFileSync(join(out, 'intake.json'), 'utf8')),
    );
    expect(report.source).toEqual({
      transport: 'restore',
      month: '2026-11',
      url: 'https://data.openstates.org/postgres/monthly/2026-11-public.pgdump',
      last_modified: 'Sun, 01 Nov 2026 01:37:31 GMT',
      fetched_at: '2026-11-02T00:00:00.000Z',
    });
    expect(report.ran_at).toBe(NOW.toISOString());
    expect(report.aliases_file).toBe(false);
    expect(report.states[0]?.chambers.map((c) => [c.body, c.registered])).toEqual([
      ['zz-house', true],
      ['zz-senate', false],
    ]);
    expect(readdirSync(join(out, 'zz')).sort()).toEqual([
      'hosts.csv',
      'intake.md',
      'members-zz-house.csv',
      'members-zz-senate.csv',
      'motions-zz-house.csv',
      'motions-zz-senate.csv',
      'samples-zz-house.csv',
      'samples-zz-senate.csv',
      'sessions.csv',
      'unlinked-zz-house.csv',
      'unlinked-zz-senate.csv',
    ]);
    const md = readFileSync(join(out, 'zz', 'intake.md'), 'utf8');
    expect(md).toContain('## Warnings');
    expect(md).toContain('zz-house: 5 contested roll calls are unknown');
    expect(md).toContain('session 2025A: bills and no vote event');
    const unlinked = readFileSync(join(out, 'zz', 'unlinked-zz-house.csv'), 'utf8').split('\n');
    expect(unlinked[0]).toBe('voter_name,rows,first_date,last_date,outcome,candidates,examples');
    expect(unlinked[2]).toContain(
      `"Four, F.",2,2023-02-14,2023-02-15,proposed,"${P4} (name_match, 0)"`,
    );
    // Logs carry counts and codes, never a name.
    expect(events().map((e) => e.event)).toEqual([
      'intake.started',
      'intake.state_done',
      'intake.done',
    ]);
    expect(lines.join('\n')).not.toContain('Fixture');
    expect(lines.join('\n')).not.toContain('Nobody');
  });

  it('with a proposed alias file reports the with_aliases figures', async () => {
    const out = join(work, 'out');
    const aliases = join(work, 'proposed.yaml');
    writeFileSync(
      aliases,
      [
        '- source_name: Four, F.',
        `  person: ${P4}`,
        '  evidence: The journal names the member.',
        '',
      ].join('\n'),
    );
    const code = await runRecordsIntake(
      args([
        '--state',
        'ZZ',
        '--out',
        out,
        '--from-restore',
        restore,
        '--month',
        '2026-11',
        '--aliases',
        aliases,
      ]),
      deps(),
    );
    expect(code).toBe(0);
    const report = IntakeReportSchema.parse(
      JSON.parse(readFileSync(join(out, 'intake.json'), 'utf8')),
    );
    expect(report.aliases_file).toBe(true);
    expect(report.states[0]?.chambers[0]?.members.with_aliases).toMatchObject({
      complete_serving: 3,
      more_than_half: true,
    });
  });

  it('a bad or missing alias file fails the run', async () => {
    const out = join(work, 'out');
    const aliases = join(work, 'proposed.yaml');
    writeFileSync(aliases, ['- source_name: Four, F.', `  person: ${P4}`, ''].join('\n'));
    const run = (file: string) =>
      runRecordsIntake(
        args([
          '--state',
          'ZZ',
          '--out',
          out,
          '--from-restore',
          restore,
          '--month',
          '2026-11',
          '--aliases',
          file,
        ]),
        deps(),
      );
    expect(await run(aliases)).toBe(1);
    expect(await run(join(work, 'absent.yaml'))).toBe(1);
    expect(events().map((e) => e.event)).toEqual([
      'intake.aliases_invalid',
      'intake.aliases_missing',
    ]);
    expect(existsSync(out)).toBe(false);
  });

  it('refuses an output folder git does not ignore before reading anything', async () => {
    const out = join(root, 'pipeline', 'intake-check');
    const code = await runRecordsIntake(
      args(['--state', 'ZZ', '--out', out, '--from-restore', restore, '--month', '2026-11']),
      deps({ isIgnored: () => Promise.resolve(false) }),
    );
    expect(code).toBe(2);
    expect(events().map((e) => e.event)).toEqual(['intake.out_not_ignored']);
    expect(existsSync(out)).toBe(false);
  });

  it('a missing table or jurisdiction fails with its code and writes nothing', async () => {
    const out = join(work, 'out');
    expect(
      await runRecordsIntake(
        args(['--state', 'ZX', '--out', out, '--from-restore', restore, '--month', '2026-11']),
        deps(),
      ),
    ).toBe(1);
    unlinkSync(join(restore, 'opencivicdata_bill.copy'));
    expect(
      await runRecordsIntake(
        args(['--state', 'ZZ', '--out', out, '--from-restore', restore, '--month', '2026-11']),
        deps(),
      ),
    ).toBe(1);
    expect(
      events()
        .filter((e) => e.event !== 'intake.started')
        .map((e) => e.event),
    ).toEqual(['intake.no_jurisdiction', 'dump_table_missing']);
    // A restore folder is the local answer already; no local fetch is asked for.
    expect(existsSync(out)).toBe(false);
  });

  it('saves fixtures and prints each case', async () => {
    const code = await runRecordsIntake(
      args([
        '--state',
        'ZZ',
        '--from-restore',
        restore,
        '--month',
        '2026-11',
        '--save-fixtures',
        H01,
        '--body',
        'zz-house',
      ]),
      deps(),
    );
    expect(code).toBe(0);
    expect(printed).toEqual([
      'openstates_ocd-vote_00000000-0000-4000-8000-000000000101.json\twritten\t2023-01-10\tThird reading\tyes=90\tno=10',
    ]);
    const dir = join(root, 'data', 'records', 'motion-rules', '__fixtures__', 'zz-house');
    expect(readdirSync(dir).sort()).toEqual([
      'openstates_ocd-vote_00000000-0000-4000-8000-000000000101.json',
      'openstates_ocd-vote_00000000-0000-4000-8000-000000000101.json.meta.json',
    ]);
    // A body that is not the vote's chamber is refused.
    expect(
      await runRecordsIntake(
        args([
          '--state',
          'ZZ',
          '--from-restore',
          restore,
          '--month',
          '2026-11',
          '--save-fixtures',
          'ocd-vote/00000000-0000-4000-8000-000000000201',
          '--body',
          'zz-house',
        ]),
        deps(),
      ),
    ).toBe(1);
    expect(events().at(-1)?.event).toBe('intake.body_mismatch');
  });
});
