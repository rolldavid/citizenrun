// Ohio's party family (the county central committees) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/oh/party.yaml, the single file data/templates/oh.yaml it was moved out of, Ohio's
// rules module and the Franklin County schedules its fixtures reproduce.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ohBaseRules } from '@citizenrun/rules/states/oh/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'oh', 'party.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'oh',
  'single-file',
  'zz-oh.yaml',
);
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'oh', 'party');

const FRANKLIN_DEMOCRATIC = 'party:OH:39049:democratic';
const FRANKLIN_REPUBLICAN = 'party:OH:39049:republican';
const MERCER_DEMOCRATIC = 'party:OH:39107:democratic';
const MERCER_REPUBLICAN = 'party:OH:39107:republican';

/** The moved entry's narrowing: every county party but Franklin County's Democratic Party. */
const MOVED_APPLIES_TO = {
  name_pattern: '^(?!Franklin County Democratic Party$).*$',
  population_min: null,
  population_max: null,
};

/** R.C. 3517.03: the members are members of the party. */
const PARTY_MEMBER = {
  kind: 'party_member',
  value: 'a member of the party',
  source_url: 'https://codes.ohio.gov/ohio-revised-code/section-3517.03',
  quote: 'All the members of such committees shall be members of the party',
  citation: 'R.C. 3517.03',
};

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a township
 * type, the legislature and the federal block), declared with no contest and no track so the
 * stubbed template validates; this family asserts on none of their offices.
 */
const STUB_PART: StateRulesPart = {
  family: 'stub',
  schedules: ['oh_local_odd', 'oh_state_general'],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
const rules: StateRules = composeStateRules({
  state: 'OH',
  holidays: (year) => ohBaseRules.holidays(year),
  base: ohBaseRules,
  parts: [STUB_PART],
});

let fragmentText: string;
let fragment: { party_committee: PartyCommittee };
let single: StateTemplate;
let units: PilotUnits;
let run: PilotRun;
let tempDir: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = parseYaml(fragmentText, 'party.yaml') as typeof fragment;
  single = asWritten(
    StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'oh.yaml')),
  );
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tempDir = await mkdtemp(join(tmpdir(), 'oh-party-'));
  const templatePath = join(tempDir, 'oh.yaml');
  await writeFile(templatePath, whole.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 60_000);

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

function committeeOffices(jurisdictionKey: string): [string, string, number, string | null][] {
  return officesOf(run, jurisdictionKey).map((o): [string, string, number, string | null] => [
    o.title,
    o.office_type_id,
    o.seats,
    o.party_selection,
  ]);
}

function electionDates(jurisdictionKey: string): [string, string, string | null][] {
  const office = officesOf(run, jurisdictionKey)[0];
  return electionsOf(run, office?.slug ?? '').map((e): [string, string, string | null] => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

describe('Ohio party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'OH' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('the moved entries are unchanged', () => {
    const moved = fragment.party_committee;
    const before = single.party_committee;
    expect(moved.selection).toEqual(before.selection);
    expect(moved.unit).toEqual(before.unit);
    expect(moved.seats_rule).toEqual(before.seats_rule);
    expect(moved.term_years).toEqual(before.term_years);
    expect(moved.parties).toEqual(before.parties);
    // The single file's one office, then the family's Franklin County Democratic entry.
    expect(moved.offices.map((o) => o.key)).toEqual([
      ...before.offices.map((o) => o.key),
      'franklin-democratic-county-central-committee-member',
    ]);
    const [entry] = moved.offices;
    const [was] = before.offices;
    // Corrected with a source: the 2026 schedule leaves Franklin County's Democratic committee out
    // ("Democratic County Central Committee is not up in 2026"), so the second entry takes it.
    expect(was?.applies_to).toBeNull();
    expect(entry?.applies_to).toEqual(MOVED_APPLIES_TO);
    // Completed: the single file left eligibility empty.
    expect(was?.eligibility).toEqual([]);
    expect(entry?.eligibility).toEqual([PARTY_MEMBER]);
    expect({ ...entry, applies_to: null, eligibility: [] }).toEqual(was);
  });

  it('the Franklin County Democratic entry takes the four-year presidential-year schedule', () => {
    const franklin = fragment.party_committee.offices[1];
    expect(franklin?.applies_to?.name_pattern).toBe('^Franklin County Democratic Party$');
    expect(franklin?.office_type).toBe('party-precinct-committee');
    expect(franklin?.term_years?.value).toBe(4);
    expect(franklin?.term_years?.quote).toBe(
      'One from each township and city ward (Democratic 4-year term, Republican 2-year term)',
    );
    expect(franklin?.schedule).toBe('oh_committee_presidential');
    expect(franklin?.track_set).toBe('oh_precinct_committee');
  });

  it('each saved unit expands to its offices', () => {
    const keys = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(keys).toEqual([
      [FRANKLIN_DEMOCRATIC, 'Franklin County Democratic Party'],
      [FRANKLIN_REPUBLICAN, 'Franklin County Republican Party'],
      [MERCER_DEMOCRATIC, 'Mercer County Democratic Party'],
      [MERCER_REPUBLICAN, 'Mercer County Republican Party'],
    ]);
    for (const [key, name] of keys) {
      // One office per county party: the moved entry, or the Franklin Democratic entry.
      expect(committeeOffices(key ?? ''), key).toEqual([
        [
          `${name ?? ''} County Central Committee Member`,
          'party-precinct-committee',
          1,
          'primary_ballot',
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === `county_approx:${FRANKLIN_DEMOCRATIC}`,
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.jurisdiction_key).toBe(FRANKLIN_DEMOCRATIC);
  });

  it('precinct committees per county and party follow their party terms', () => {
    // R.C. 3517.03 and the moved entry: elected at the primary of every even-numbered year; the
    // 2026 primary on 5 May (2026-primary fixtures) and the 2028 presidential primary on 21 March.
    for (const key of [FRANKLIN_REPUBLICAN, MERCER_DEMOCRATIC, MERCER_REPUBLICAN]) {
      const party = key.split(':')[3] ?? '';
      expect(electionDates(key), key).toEqual([
        ['2026-05-05', 'primary', party],
        ['2028-03-21', 'primary', party],
      ]);
    }
    // Franklin County's Democratic committee: four-year terms elected with the presidential
    // primary (2020 and 2024 schedules), not up in 2026 (2026 schedule).
    expect(electionDates(FRANKLIN_DEMOCRATIC)).toEqual([['2028-03-21', 'primary', 'democratic']]);
  });

  it('a committee candidate files a declaration by the 90th day and a write-in by the 72nd', () => {
    const office = officesOf(run, MERCER_DEMOCRATIC)[0];
    const primary = electionsOf(run, office?.slug ?? '').find(
      (e) => e.election_date === '2026-05-05',
    );
    // 2026-primary fixtures: "Filing Deadline (90 days) … 4:00 p.m., February 4, 2026"; the write-in
    // deadline of the 72nd day, Sunday 22 February, moved to Monday 23 February (R.C. 1.14).
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['party_primary', '2026-02-04', '16:00'],
      ['write_in', '2026-02-23', '16:00'],
    ]);
  });
});
