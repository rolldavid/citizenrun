import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadMotionRulesSync } from '../lib/data-files-records.ts';
import { encodeCopyField } from '../sources/openstates-dump/testing-dump.ts';
import { SidecarSchema } from '../testing/saved-sample.ts';
import { fixtureFileName, saveMotionRuleFixtures } from './intake-fixtures.ts';
import { ExtractMetaSchema } from './intake-schemas.ts';
import type { ExtractMeta } from './intake-schemas.ts';
import { readRestoreTables } from './intake-source.ts';
import { runBodyFixtures } from './motion-rules.fixtures.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'intake', 'zz-restore');
const H01 = 'ocd-vote/00000000-0000-4000-8000-000000000101';
const H02 = 'ocd-vote/00000000-0000-4000-8000-000000000102';
const H03 = 'ocd-vote/00000000-0000-4000-8000-000000000103';
const E01 = 'ocd-vote/00000000-0000-4000-8000-000000000201';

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

const RULES = [
  'body: zz-house',
  "version: '2026.1'",
  'rules:',
  '  - id: zz-passage',
  "    match: { question_pattern: '^Third reading' }",
  '    kind: passage',
  'default: unknown',
  '',
].join('\n');

let work: string;
let root: string;
let restore: string;
let meta: ExtractMeta;

function restoreCopy(into: string): string {
  mkdirSync(into, { recursive: true });
  for (const file of readdirSync(FIXTURES)) {
    copyFileSync(join(FIXTURES, file), join(into, file.replace(/^zz-/, '')));
  }
  return into;
}

const target = () => join(root, 'data', 'records', 'motion-rules', '__fixtures__', 'zz-house');
const save = (voteIds: readonly string[], body = 'zz-house', state = 'ZZ', m = meta) =>
  saveMotionRuleFixtures({ repoRoot: root, restoreDir: restore, meta: m, state, body, voteIds });

beforeEach(async () => {
  work = mkdtempSync(join(tmpdir(), 'intake-fixtures-'));
  root = join(work, 'repo');
  mkdirSync(join(root, 'data', 'records', 'motion-rules'), { recursive: true });
  writeFileSync(join(root, 'data', 'records', 'bodies.yaml'), BODY);
  writeFileSync(join(root, 'data', 'records', 'motion-rules', 'zz-house.yaml'), RULES);
  restore = restoreCopy(join(work, 'restore'));
  meta = (
    await readRestoreTables(restore, '2026-11', ['ZZ'], {
      extractTo: null,
      withText: false,
      fetchedAt: null,
    })
  ).meta;
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('saveMotionRuleFixtures', () => {
  it('writes a case the fixture runner reads, with its sidecar', async () => {
    const saved = await save([H01]);
    expect(saved).toEqual([
      {
        file: 'openstates_ocd-vote_00000000-0000-4000-8000-000000000101.json',
        status: 'written',
        voteId: H01,
        date: '2023-01-10',
        motionText: 'Third reading',
        yes: 90,
        no: 10,
        bill: 'HB 1',
      },
    ]);
    const file = join(target(), fixtureFileName(H01));
    const sidecar = SidecarSchema.parse(JSON.parse(readFileSync(`${file}.meta.json`, 'utf8')));
    expect(sidecar).toMatchObject({
      url: 'https://data.openstates.org/postgres/monthly/2026-11-public.pgdump',
      fetchedAt: '2026-11-02T00:00:00.000Z',
      contentType: 'application/json',
      originalSha256: meta.tables['opencivicdata_voteevent']?.original_sha256,
    });
    expect(sidecar.transformations).toEqual([
      `kept the 1 lines of opencivicdata_voteevent for vote event ${H01} (original ${meta.tables['opencivicdata_voteevent']?.original_sha256 ?? ''})`,
      `kept the 2 lines of opencivicdata_votecount for vote event ${H01} (original ${meta.tables['opencivicdata_votecount']?.original_sha256 ?? ''})`,
      `kept the 1 lines of opencivicdata_bill for vote event ${H01} (original ${meta.tables['opencivicdata_bill']?.original_sha256 ?? ''})`,
      `kept the 1 lines of opencivicdata_billversion for vote event ${H01} (original ${meta.tables['opencivicdata_billversion']?.original_sha256 ?? ''})`,
    ]);
    // The runner classifies the case once expected.yaml, which is never written here, names it.
    expect(existsSync(join(target(), 'expected.yaml'))).toBe(false);
    writeFileSync(
      join(target(), 'expected.yaml'),
      [
        `${fixtureFileName(H01)}:`,
        '  kind: passage',
        '  yes_relation: for_measure',
        '  not_counted_reason: null',
        '',
      ].join('\n'),
    );
    const rules = loadMotionRulesSync(join(root, 'data')).get('zz-house');
    if (rules === undefined) throw new Error('no rules');
    const results = await runBodyFixtures(root, 'zz-house', rules);
    expect(results.map((r) => [r.file, r.pass, r.problem])).toEqual([
      [fixtureFileName(H01), true, null],
    ]);
  });

  it('saves only derived totals for an event missing its counts and replays its contest', async () => {
    const path = join(restore, 'opencivicdata_votecount.copy');
    writeFileSync(
      path,
      readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => !line.includes(H01))
        .join('\n'),
    );
    const members = join(restore, 'opencivicdata_personvote.copy');
    const rows = readFileSync(members, 'utf8').split('\n');
    const first = rows.find((line) => line.startsWith(H01));
    if (!first) throw new Error('missing fixture member');
    rows.splice(
      rows.indexOf(first),
      0,
      first,
      first.replace('\tyes\t', '\tno\t'),
      [H01, '\\N', 'no', 'unlinked', 'Private marker', ''].join('\t'),
      [H01, '\\N', 'yes', 'artefact', 'Aye', ''].join('\t'),
    );
    writeFileSync(members, rows.join('\n'));
    const [saved] = await save([H01]);
    expect(saved).toMatchObject({ yes: 4, no: 1 });
    const file = join(target(), fixtureFileName(H01));
    const text = readFileSync(file, 'utf8');
    expect(JSON.parse(text)).toMatchObject({
      votecount: { rows: [] },
      member_tally: { yes: 4, no: 1 },
    });
    const sidecar = SidecarSchema.parse(JSON.parse(readFileSync(file + '.meta.json', 'utf8')));
    expect(sidecar.transformations?.at(-1)).toContain('opencivicdata_personvote');
    expect(text + JSON.stringify(sidecar)).not.toMatch(/ocd-person|Private marker|zz-pv-/u);
    writeFileSync(
      join(target(), 'expected.yaml'),
      fixtureFileName(H01) +
        ':\n  kind: passage\n  yes_relation: for_measure\n  not_counted_reason: null\n',
    );
    const fileRules = loadMotionRulesSync(join(root, 'data')).get('zz-house');
    if (!fileRules) throw new Error('no rules');
    const [result] = await runBodyFixtures(root, 'zz-house', fileRules);
    expect(result).toMatchObject({
      pass: true,
      decided: { yes_count: 4, no_count: 1, contest: 'contested' },
    });
  });

  it('keeps a single explicit zero without scanning for fallback rows', async () => {
    const path = join(restore, 'opencivicdata_votecount.copy');
    writeFileSync(
      path,
      readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => !line.includes(H01) || !line.includes('\tyes\t'))
        .join('\n')
        .replace('\t10\t' + H01, '\t0\t' + H01),
    );
    rmSync(join(restore, 'opencivicdata_personvote.copy'));
    const [saved] = await save([H01]);
    expect(saved).toMatchObject({ yes: null, no: 0 });
    expect(
      JSON.parse(readFileSync(join(target(), fixtureFileName(H01)), 'utf8')),
    ).not.toHaveProperty('member_tally');
  });

  it("keeps each line's fields as the copy line holds them", async () => {
    await save([H01]);
    const doc = JSON.parse(readFileSync(join(target(), fixtureFileName(H01)), 'utf8')) as {
      voteevent: { columns: string[]; row: (string | null)[] };
      votecount: { columns: string[]; rows: (string | null)[][] };
    };
    expect(Object.keys(doc)).toEqual(['voteevent', 'votecount', 'bill', 'billversion']);
    const lines = readFileSync(join(restore, 'opencivicdata_voteevent.copy'), 'utf8').split('\n');
    const original = lines.find((line) => line.startsWith(`${H01}\t`));
    expect(doc.voteevent.row.map(encodeCopyField).join('\t')).toBe(original);
    const statement = lines.find((line) => line.startsWith('COPY '));
    expect(statement).toContain(`(${doc.voteevent.columns.join(', ')})`);
    const counts = readFileSync(join(restore, 'opencivicdata_votecount.copy'), 'utf8').split('\n');
    for (const row of doc.votecount.rows) {
      expect(counts).toContain(row.map(encodeCopyField).join('\t'));
    }
  });

  it('leaves a case with the same bytes alone and refuses one with other bytes', async () => {
    await save([H01]);
    expect((await save([H01]))[0]?.status).toBe('unchanged');
    const file = join(target(), fixtureFileName(H02));
    mkdirSync(target(), { recursive: true });
    writeFileSync(file, '{}\n');
    await expect(save([H01, H02])).rejects.toMatchObject({ code: 'intake.fixture_exists' });
    expect(readFileSync(file, 'utf8')).toBe('{}\n');
  });

  it('checks every vote before writing anything', async () => {
    await expect(save([H01], 'zz-senate')).rejects.toMatchObject({ code: 'intake.body_unknown' });
    await expect(save([H01], 'zz-house', 'ZY')).rejects.toMatchObject({
      code: 'intake.body_unknown',
    });
    await expect(
      save([H01, 'ocd-vote/00000000-0000-4000-8000-000000000999']),
    ).rejects.toMatchObject({ code: 'intake.vote_not_found' });
    await expect(save([H01, E01])).rejects.toMatchObject({ code: 'intake.body_mismatch' });
    await expect(save([H01, H03])).rejects.toMatchObject({ code: 'intake.vote_without_bill' });
    const unknown = ExtractMetaSchema.parse({ ...meta, fetched_at: null });
    await expect(save([H01], 'zz-house', 'ZZ', unknown)).rejects.toMatchObject({
      code: 'intake.fetched_at_unknown',
    });
    expect(existsSync(target())).toBe(false);
  });
});
