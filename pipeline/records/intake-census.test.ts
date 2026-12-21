import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MotionRulesFileSchema,
  loadRecordsFiles,
  loadRubricFilesSync,
} from '../lib/data-files-records.ts';
import type {
  LoadedRecordsFiles,
  RecordsBodyEntry,
  RubricFile,
} from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import type { DumpRow } from '../sources/openstates-dump/tables.ts';
import { censusState, mergeAliases } from './intake-census.ts';
import type { IntakeStateResult } from './intake-census.ts';
import { IntakeReportSchema } from './intake-schemas.ts';
import type { IntakeChamber } from './intake-schemas.ts';
import { readRestoreTables } from './intake-source.ts';
import type { IntakeTables } from './intake-source.ts';
import { createRecordsMethod } from './ingest.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'intake', 'zz-restore');
const AT = '2026-12-03T12:00:00.000Z';
const P = (n: number) =>
  `openstates:ocd-person/00000000-0000-4000-a000-0000000000${String(n).padStart(2, '0')}`;

const RULES = [
  'body: zz-house',
  "version: '2026.1'",
  'rules:',
  '  - id: zz-committee',
  "    match: { question_pattern: '^Do pass' }",
  '    kind: committee',
  '  - id: zz-passage',
  "    match: { question_pattern: '^Third reading' }",
  '    kind: passage',
  '  - id: zz-procedure',
  "    match: { question_pattern: '^Second reading' }",
  '    kind: procedure',
  'default: unknown',
  '',
].join('\n');

let work: string;
let tables: IntakeTables;
let rubric: ReadonlyMap<string, RubricFile>;
let noRules: LoadedRecordsFiles;
let withRules: LoadedRecordsFiles;

/** The fixture set in the restore layout: each `zz-<table>.copy` as `<table>.copy`. */
function restoreCopy(into: string): string {
  mkdirSync(into, { recursive: true });
  for (const file of readdirSync(FIXTURES)) {
    copyFileSync(join(FIXTURES, file), join(into, file.replace(/^zz-/, '')));
  }
  return into;
}

async function census(
  files: LoadedRecordsFiles,
  proposed: { source_name: string; person: string; evidence: string }[] | null = null,
  source: IntakeTables = tables,
): Promise<IntakeStateResult> {
  return censusState({
    state: 'ZZ',
    tables: source,
    bodies: [],
    files,
    method: createRecordsMethod(files, rubric),
    aliasesCommitted: null,
    aliasesProposed: proposed,
    checkedAt: AT,
  });
}

const house = (result: IntakeStateResult): IntakeChamber => {
  const found = result.report.chambers.find((c) => c.body === 'zz-house');
  if (found === undefined) throw new Error('no zz-house');
  return found;
};

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), 'intake-census-'));
  const read = await readRestoreTables(restoreCopy(join(work, 'restore')), '2026-11', ['ZZ'], {
    extractTo: null,
    withText: false,
    fetchedAt: null,
  });
  const zz = read.tables.get('ZZ');
  if (zz === undefined) throw new Error('no ZZ tables');
  tables = zz;
  rubric = loadRubricFilesSync(join(repoRoot(), 'data'));
  noRules = loadRecordsFiles(join(work, 'none'));
  mkdirSync(join(work, 'rules', 'data', 'records', 'motion-rules'), { recursive: true });
  writeFileSync(join(work, 'rules', 'data', 'records', 'motion-rules', 'zz-house.yaml'), RULES);
  withRules = loadRecordsFiles(join(work, 'rules'));
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('censusState', () => {
  it('finds the chambers of the jurisdiction and counts the vote events of each', async () => {
    const result = await census(noRules);
    expect(result.report.state).toBe('ZZ');
    expect(result.report.chambers.map((c) => [c.body, c.registered, c.rule_file])).toEqual([
      ['zz-house', false, false],
      ['zz-senate', false, false],
    ]);
    const c = house(result);
    expect(c.window_from).toBe('2023-01-01');
    expect(c.newest_vote_date).toBe('2023-09-06');
    expect(c.vote_events).toEqual({
      total: 23,
      before_window: 1,
      in_window: 22,
      with_member_votes: 20,
      tally_only: 1,
      no_counts: 1,
    });
    // The committee's vote event is on another organization of the state.
    expect(result.report.other_org_vote_events).toBe(1);
  });

  it('without a rule file every roll call is unknown', async () => {
    const c = house(await census(noRules));
    expect(c.contest).toEqual({ contested: 5, lopsided: 1, unanimous: 15 });
    expect(c.kinds.unknown).toBe(22);
    expect(c.contested_unknown).toBe(5);
    expect(c.unknown_share).toBe(1);
    expect(c.bills).toEqual({
      with_contested_floor_vote: 3,
      with_abstract: 1,
      with_dated_version: 2,
    });
  });

  it('with a rule file the kinds, the contest and the bills follow the rules', async () => {
    const result = await census(withRules);
    const c = house(result);
    expect(c.rule_file).toBe(true);
    expect(c.rule_file_version).toBe('2026.1');
    expect(c.kinds).toMatchObject({ committee: 1, passage: 4, procedure: 1, unknown: 16 });
    // The committee's roll call is not a floor vote.
    expect(c.contest).toEqual({ contested: 4, lopsided: 1, unanimous: 15 });
    expect(c.contested_unknown).toBe(1);
    expect(c.unknown_share).toBeCloseTo(16 / 21, 10);
    expect(c.bills.with_contested_floor_vote).toBe(2);
    const groups = result.motions.get('zz-house') ?? [];
    expect(groups[0]).toMatchObject({
      motionText: 'Motion to adjourn',
      events: 15,
      kind: 'unknown',
    });
    const third = groups.find((g) => g.motionText === 'Third reading');
    expect(third).toMatchObject({
      procedure: 'passage',
      measureType: 'bill',
      events: 4,
      contested: 3,
      kind: 'passage',
      ruleId: 'zz-passage',
      openStatesPassage: true,
    });
    expect(third?.voteIds).toEqual([
      'ocd-vote/00000000-0000-4000-8000-000000000101',
      'ocd-vote/00000000-0000-4000-8000-000000000105',
      'ocd-vote/00000000-0000-4000-8000-000000000106',
    ]);
    const samples = result.samples.get('zz-house') ?? [];
    expect(
      samples.filter((s) => s.set === 'kind' && s.kind === 'passage').map((s) => s.contest),
    ).toEqual(['contested', 'contested', 'contested', 'unanimous']);
    // HB 1 has two passage roll calls.
    expect(samples.filter((s) => s.set === 'repeat_passage').map((s) => [s.bill, s.date])).toEqual([
      ['HB 1', '2023-01-10'],
      ['HB 1', '2023-02-01'],
    ]);
  });

  it('keeps distinct rulings on the same motion visible in the report', async () => {
    const file = withRules.motionRules.get('zz-house');
    if (!file) throw new Error('no rules');
    const qualified = MotionRulesFileSchema.parse({
      ...file,
      rules: [
        {
          id: 'zz-qualified',
          kind: 'procedure',
          match: { question: 'Third reading', measure_title_pattern: 'on roads$' },
        },
        ...file.rules,
      ],
    });
    const out = await census({ ...withRules, motionRules: new Map([['zz-house', qualified]]) });
    const groups = out.motions.get('zz-house')?.filter((g) => g.motionText === 'Third reading');
    expect(groups?.map((g) => [g.ruleId, g.kind, g.events])).toEqual([
      ['zz-passage', 'passage', 3],
      ['zz-qualified', 'procedure', 1],
    ]);
  });

  it('counts the member-vote rows, links and artefacts the stage would', async () => {
    const c = house(await census(noRules));
    expect(c.member_votes).toEqual({
      rows: 81,
      linked_ids: 72,
      linked_aliases: 0,
      artefact_rows: 3,
      unlinked_rows: 6,
      link_rate: 72 / 81,
      link_rate_with_aliases: 72 / 81,
      artefacts_by_word: { present: 1, absent: 2 },
    });
    // A former member has a row only through a reviewed earlier-office link, which the census has none of.
    expect(c.members).toEqual({
      count: 4,
      serving: 4,
      complete_serving: 2,
      more_than_half: false,
      with_aliases: null,
    });
  });

  it('counts independently dated current senators even when every vote lacks a voter ID', async () => {
    const senate = tables.opencivicdata_membership.find(
      (r) => r['person_id'] === P(6).slice('openstates:'.length),
    );
    if (!senate) throw new Error('missing fixture membership');
    const source = {
      ...tables,
      opencivicdata_personvote: tables.opencivicdata_personvote.map((r) => ({
        ...r,
        voter_id: null,
      })),
      opencivicdata_membership: [
        ...tables.opencivicdata_membership,
        senate,
        { ...senate, person_id: P(1).slice('openstates:'.length), start_date: '' },
        { ...senate, person_id: P(2).slice('openstates:'.length), start_date: '2025-01-01' },
        { ...senate, person_id: P(3).slice('openstates:'.length), end_date: '2022-12-31' },
        { ...senate, person_id: P(4).slice('openstates:'.length), start_date: 'bad date' },
        { ...senate, person_id: P(85).slice('openstates:'.length) },
      ],
    };
    const result = await census(
      noRules,
      [{ source_name: 'Fixture Member Six', person: P(6), evidence: 'Journal entry.' }],
      source,
    );
    const chamber = result.report.chambers.find((c) => c.body === 'zz-senate');
    expect(chamber?.members).toEqual({
      count: 2,
      serving: 2,
      complete_serving: 0,
      more_than_half: false,
      with_aliases: { count: 2, serving: 2, complete_serving: 1, more_than_half: false },
    });
    expect(result.members.get('zz-senate')?.map((r) => [r.person, r.counts])).toEqual([
      [P(6), null],
      [P(7), null],
    ]);
  });

  it('lists the unlinked names with their outcomes', async () => {
    const result = await census(noRules);
    const rows = result.unlinked.get('zz-house') ?? [];
    expect(rows.map((r) => [r.sourceName, r.rows, r.outcome])).toEqual([
      ['Fixture', 2, 'ambiguous'],
      ['Four, F.', 2, 'proposed'],
      ['Fixture, O.', 1, 'proposed'],
      ['Nobody', 1, 'no_candidate'],
    ]);
    expect(rows[1]?.candidates).toEqual([
      { person: P(4), basis: ['name_match'], sourceLinkedRows: 0 },
    ]);
    expect(rows[2]?.candidates).toEqual([
      { person: P(1), basis: ['source_linked', 'name_match'], sourceLinkedRows: 19 },
    ]);
    expect(result.unlinked.get('zz-senate')).toEqual([]);
  });

  it('a proposed alias file gives the with_aliases figures beside the plain ones', async () => {
    const result = await census(noRules, [
      { source_name: 'Four, F.', person: P(4), evidence: 'The journal names the member.' },
    ]);
    const c = house(result);
    expect(c.member_votes.linked_ids).toBe(72);
    expect(c.member_votes.linked_aliases).toBe(2);
    expect(c.member_votes.link_rate).toBe(72 / 81);
    expect(c.member_votes.link_rate_with_aliases).toBe(74 / 81);
    expect(c.members.complete_serving).toBe(2);
    expect(c.members.with_aliases).toEqual({
      count: 4,
      serving: 4,
      complete_serving: 3,
      more_than_half: true,
    });
    const four = (result.members.get('zz-house') ?? []).find((m) => m.person === P(4));
    expect(four).toMatchObject({
      basis: 'chamber_membership',
      serving: true,
      counts: { rollCallsInService: 20, rollCallsLinked: 18, complete: false },
      withAliases: { rollCallsInService: 20, rollCallsLinked: 20, complete: true },
    });
  });

  it('reads the sessions, the gap and the 2023 dates', async () => {
    const result = await census(noRules);
    expect(
      result.report.sessions.map((s) => [s.identifier, s.start_date, s.end_date, s.bills, s.gap]),
    ).toEqual([
      ['2022S', '2022-12-07', '2023-06-30', 3, false],
      ['2023B', '2023-09-01', '2023-12-31', 1, false],
      ['2025A', '2025-01-08', '2025-05-30', 2, true],
    ]);
    expect(result.report.sessions[0]?.vote_events).toEqual({ 'zz-house': 21, 'zz-senate': 2 });
    expect(result.report.sessions[0]?.with_member_votes).toEqual({
      'zz-house': 20,
      'zz-senate': 2,
    });
    expect(result.report.first_2023_session_start).toBe('2023-09-01');
    expect(result.report.session_begun_in_2022_with_2023_votes).toBe('2022S');
  });

  it('counts the hosts of the vote and bill sources, lower-cased', async () => {
    const result = await census(noRules);
    expect(result.hosts.map((h) => [h.source, h.host, h.count])).toEqual([
      ['vote_source', 'www.zzleg.example', 22],
      ['vote_source', 'journal.zzleg.example', 2],
      ['bill_source', 'www.zzleg.example', 4],
    ]);
  });

  it('gives a state report the report schema accepts', async () => {
    const result = await census(noRules);
    expect(() =>
      IntakeReportSchema.parse({
        source: {
          transport: 'restore',
          month: '2026-11',
          url: 'https://data.openstates.org/postgres/monthly/2026-11-public.pgdump',
          last_modified: null,
          fetched_at: null,
        },
        ran_at: AT,
        from: '2022-11-01',
        aliases_file: false,
        states: [result.report],
      }),
    ).not.toThrow();
  });
});

describe('mergeAliases', () => {
  it('keeps the committed aliases and adds the proposed ones', () => {
    expect(
      mergeAliases(
        [{ source_name: 'Fixture, O.', person: P(1) }],
        [
          { source_name: 'Four, F.', person: P(4), evidence: 'The journal names the member.' },
          { source_name: ' Fixture,  O.', person: P(1), evidence: 'The same person.' },
        ],
      ),
    ).toEqual([
      { source_name: ' Fixture,  O.', person: P(1) },
      { source_name: 'Four, F.', person: P(4) },
    ]);
  });

  it('refuses a name given two people', () => {
    expect(() =>
      mergeAliases(
        [{ source_name: 'Fixture, O.', person: P(1) }],
        [{ source_name: 'Fixture, O.', person: P(2), evidence: 'Another person.' }],
      ),
    ).toThrow('intake.alias_conflict');
  });
});

/**
 * The second fixture state's rows under the first one's jurisdiction id. The shared body-key rules
 * accept ZZ as the only fixture state, so the census of ZY's chambers runs as ZZ's: the second
 * state's lower chamber is read as `zz-house` and its single chamber as `zz-legislature`.
 */
function asFirstState(tables: IntakeTables): IntakeTables {
  const from = 'ocd-jurisdiction/country:us/state:zy/government';
  const to = 'ocd-jurisdiction/country:us/state:zz/government';
  const relabel = (rows: readonly DumpRow[]): DumpRow[] =>
    rows.map((row) =>
      Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v === from ? to : v])),
    );
  return Object.fromEntries(
    Object.entries(tables).map(([table, rows]) => [table, relabel(rows)]),
  ) as unknown as IntakeTables;
}

describe('censusState over a single chamber', () => {
  let zy: IntakeTables;

  /** The `bodies.yaml` entry of the fixture's single chamber (a test entry, never written). */
  const ZY_LEGISLATURE: RecordsBodyEntry = {
    key: 'zz-legislature',
    name: 'Fixture Two Legislature',
    tier: 'state',
    scope: 'ZZ',
    state: 'ZZ',
    office_type_ids: ['state-senate'],
    jurisdiction: null,
    legistar_client: null,
    source: 'openstates',
    screen: 'off',
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: '2023-01-01',
    minutes_url: null,
    official_hosts: ['www.zyleg.example'],
    sort: 9910,
  };

  const censusZy = (bodies: readonly RecordsBodyEntry[]): Promise<IntakeStateResult> =>
    censusState({
      state: 'ZZ',
      tables: zy,
      bodies,
      files: noRules,
      method: createRecordsMethod(noRules, rubric),
      aliasesCommitted: null,
      aliasesProposed: null,
      checkedAt: AT,
    });

  const chamber = (result: IntakeStateResult, body: string): IntakeChamber => {
    const found = result.report.chambers.find((c) => c.body === body);
    if (found === undefined) throw new Error(`no ${body}`);
    return found;
  };

  beforeAll(async () => {
    const read = await readRestoreTables(restoreCopy(join(work, 'restore-zy')), '2026-11', ['ZY'], {
      extractTo: null,
      withText: false,
      fetchedAt: null,
    });
    const tablesZy = read.tables.get('ZY');
    if (tablesZy === undefined) throw new Error('no ZY tables');
    zy = asFirstState(tablesZy);
  });

  it('a legislature organization is a chamber in the census whether or not it is registered', async () => {
    const unregistered = await censusZy([]);
    expect(unregistered.report.chambers.map((c) => [c.body, c.registered])).toEqual([
      ['zz-house', false],
      ['zz-legislature', false],
    ]);
    expect(unregistered.report.other_org_vote_events).toBe(0);
    const registered = await censusZy([ZY_LEGISLATURE]);
    expect(registered.report.chambers.map((c) => [c.body, c.registered])).toEqual([
      ['zz-house', false],
      ['zz-legislature', true],
    ]);
    expect(chamber(registered, 'zz-legislature').vote_events.total).toBe(3);
    expect(chamber(registered, 'zz-house').vote_events.total).toBe(1);
  });

  it("the zy single chamber's contest counts and unlinked name equal a hand count", async () => {
    // By hand from the fixture: 401 is 30 to 19 (contested), 402 is 45 to 4 (lopsided), 403 is
    // 49 to 0 (unanimous); six member-vote rows, one of them ("Eleven, F.", on 403) with no id.
    const result = await censusZy([ZY_LEGISLATURE]);
    const c = chamber(result, 'zz-legislature');
    expect(c.vote_events).toEqual({
      total: 3,
      before_window: 0,
      in_window: 3,
      with_member_votes: 3,
      tally_only: 0,
      no_counts: 0,
    });
    expect(c.contest).toEqual({ contested: 1, lopsided: 1, unanimous: 1 });
    expect(c.kinds.unknown).toBe(3);
    expect(c.contested_unknown).toBe(1);
    expect(c.member_votes).toMatchObject({
      rows: 6,
      linked_ids: 5,
      artefact_rows: 0,
      unlinked_rows: 1,
      link_rate: 5 / 6,
    });
    const unlinked = result.unlinked.get('zz-legislature') ?? [];
    expect(unlinked.map((r) => [r.sourceName, r.rows])).toEqual([['Eleven, F.', 1]]);
    // The name matches one member of the chamber, Fixture Member Eleven, who has no row on 403.
    expect(unlinked.map((r) => [r.outcome, r.candidates.map((x) => x.person)])).toEqual([
      ['proposed', ['openstates:ocd-person/00000000-0000-4000-a000-000000000011']],
    ]);
    expect(c.members).toEqual({
      count: 2,
      serving: 2,
      complete_serving: 1,
      more_than_half: false,
      with_aliases: null,
    });
  });
});
