// New Jersey's party family (D-950, D-951) checked as its own fragment, before the state's folder has
// state.yaml: the fragment checked alone, validated with the family's rules part and expanded over
// two saved counties, Salem and Sussex. Every expected value is written by hand from
// data/templates/nj/party.yaml, the N.J.S.A. sections it cites, the saved units and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { njRules } from '@citizenrun/rules/states/nj';
import { njPartyPart } from '@citizenrun/rules/states/nj/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nj', 'party');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nj', 'party.yaml');
const PARTY_JURISDICTIONS = [
  ['party:NJ:34033:democratic', 'Salem County Democratic Party'],
  ['party:NJ:34033:republican', 'Salem County Republican Party'],
  ['party:NJ:34037:democratic', 'Sussex County Democratic Party'],
  ['party:NJ:34037:republican', 'Sussex County Republican Party'],
] as const;
const COUNTY_KEY = 'county-committee-member';
const STATE_COMMITTEE_KEY = 'state-committee-member';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no New Jersey
 * part of this family exports: a stand-in part gives them no contest and no track, so the merged
 * fragment validates with the family's part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const t = fragment.template;
  const entries = [
    ...t.legislature,
    t.federal.us_house,
    t.federal.us_senate,
    ...t.statewide,
    ...t.government_types.flatMap((g) => g.offices),
    ...t.special_districts.flatMap((s) => s.offices),
  ];
  const own = (id: string) => id.startsWith('nj_party_');
  return {
    family: 'fixture-sections',
    schedules: [...new Set(entries.map((e) => e.schedule).filter((id) => !own(id)))],
    trackSets: [...new Set(entries.map((e) => e.track_set).filter((id) => !own(id)))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragmentText: string;
let committee: PartyCommittee;
let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  committee = (parseYaml(fragmentText, 'party.yaml') as { party_committee: PartyCommittee })
    .party_committee;
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'NJ',
    holidays: (year) => ({ state: 'NJ', year, holidays: federalHolidays(year) }),
    parts: [njPartyPart, stubPart(fragment)],
  });
  dir = await mkdtemp(join(tmpdir(), 'nj-party-'));
  const templatePath = join(dir, 'nj.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: '2026-12-08',
    now: new Date('2026-12-08T12:00:00.000Z'),
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('New Jersey party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'NJ' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'NJ',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...njPartyPart.schedules, ...njPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('nj_party_')).toBe(true);
    }
  });

  it('county committee seats per county and party follow the statute', () => {
    // N.J.S.A. 19:5-3: elected at the primary for the general election at the intervals the bylaws
    // provide, one male and one female member from each unit of representation.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('N.J.S.A. 19:5-3');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.citation).toBe('N.J.S.A. 19:5-3');
    expect(committee.seats_rule.quote).toBe(
      'The county committee shall consist of one male and one female member from each unit of representation in the county.',
    );
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count?.value ?? null,
        o.term_years?.value ?? null,
        o.schedule,
        o.track_set,
        o.partisan?.citation ?? null,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        COUNTY_KEY,
        'party-precinct-committee',
        null,
        null,
        'nj_party_county_committee',
        'nj_party_county_committee',
        'N.J.S.A. 19:5-1',
        true,
      ],
      [
        'county-chair',
        'party-committee',
        1,
        null,
        'nj_party_county_chair',
        'nj_party_no_filing',
        'N.J.S.A. 19:5-1',
        false,
      ],
      [
        STATE_COMMITTEE_KEY,
        'party-committee',
        null,
        4,
        'nj_party_county_chair',
        'nj_party_no_filing',
        'N.J.S.A. 19:5-1; N.J.S.A. 19:5-4',
        false,
      ],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [
        ['party_member', 'N.J.S.A. 19:23-7'],
        ['residency', 'N.J.S.A. 19:5-3'],
        ['registered_voter', 'N.J.S.A. 19:23-15'],
      ],
      [],
      [],
    ]);
  });

  it('the county-scoped State committee member carries 4-year term and unknown county seat count', () => {
    const stateCommittee = committee.offices.find((o) => o.key === STATE_COMMITTEE_KEY);
    expect(stateCommittee).toMatchObject({
      key: STATE_COMMITTEE_KEY,
      office_type: 'party-committee',
      seat_count_known: false,
      term_years: { value: 4 },
      schedule: 'nj_party_county_chair',
      track_set: 'nj_party_no_filing',
    });
  });

  it('each saved unit expands to its offices', () => {
    // PIPE-expand step 6: one party jurisdiction per county and party of the block, named for the
    // county's TIGER district, each with the block's one office on its county_approx district.
    expect(
      run.expand.jurisdictions
        .filter((j) => j.kind === 'party')
        .map((j): [string, string] => [j.source_key, j.name])
        .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    ).toEqual(PARTY_JURISDICTIONS.map(([key, name]) => [key, name]));
    for (const [key, name] of PARTY_JURISDICTIONS) {
      expect(
        officesOf(run, key).map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.party_selection,
          o.district_key,
          o.placeholder,
        ]),
        key,
      ).toEqual([
        [
          `${name} County Chair`,
          'party-committee',
          1,
          null,
          'party_meeting',
          `county_approx:${key}`,
          false,
        ],
        [
          `${name} County Committee Member`,
          'party-precinct-committee',
          1,
          null,
          'primary_ballot',
          `county_approx:${key}`,
          true,
        ],
        [
          `${name} State Committee Member`,
          'party-committee',
          1,
          4,
          'primary_ballot',
          `county_approx:${key}`,
          false,
        ],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // § 19:5-3 leaves each committee's interval to its bylaws: the saved units carry no result, so
    // no office has a derived cycle and none gets an election (D-330, D-923).
    for (const [key] of PARTY_JURISDICTIONS) {
      const offices = officesOf(run, key);
      expect(offices).toHaveLength(3);
      for (const office of offices) {
        expect(electionsOf(run, office.slug), key).toEqual([]);
      }
    }
  });
});

describe('New Jersey statute pass, party', () => {
  // The merged folder (every family's fragment) expanded with the registered module over the
  // family's saved units, Salem County and Sussex County. The pass adds the candidate's acceptance
  // of N.J.S.A. 19:23-15 as a registered-voter row; § 19:5-3 has the members take office by the third
  // Saturday after the certification of the results, a latest day counted from the canvass, so no
  // term start is written.
  const TODAY = '2026-12-08';
  const NOW = new Date('2026-12-08T12:00:00.000Z');
  const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nj');
  const ELECTIONS_1_9 = 'https://nj.gov/state/dos-statutes-elections-19-01-09.shtml';
  const ELECTIONS_20_29 = 'https://nj.gov/state/dos-statutes-elections-19-20-29.shtml';
  const ACCEPTANCE = {
    kind: 'registered_voter',
    value: 'a resident of and a legal voter in the jurisdiction of the office',
    source_url: ELECTIONS_20_29,
    quote:
      'Such acceptance shall certify that the candidate is a resident of and a legal voter in the jurisdiction of the office for which the nomination is to be made',
    citation: 'N.J.S.A. 19:23-15',
  };

  let mergedCommittee: PartyCommittee;
  let merged: PilotRun;

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(text, {
      state: 'NJ',
      officeTypeIds,
      powerIds,
      rules: njRules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    mergedCommittee = (parseYaml(text, 'nj') as { party_committee: PartyCommittee })
      .party_committee;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: njRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('party offices carry their statute fields', () => {
    // The merged template holds the fragment's committee unchanged.
    expect(mergedCommittee).toEqual(committee);
    const [entry] = mergedCommittee.offices;
    expect(entry?.key).toBe(COUNTY_KEY);
    // The wave's two rows, unchanged, then the pass's row.
    expect(entry?.eligibility).toEqual([
      expect.objectContaining({
        kind: 'party_member',
        source_url: ELECTIONS_20_29,
        citation: 'N.J.S.A. 19:23-7',
      }),
      expect.objectContaining({
        kind: 'residency',
        source_url: ELECTIONS_1_9,
        citation: 'N.J.S.A. 19:5-3',
      }),
      ACCEPTANCE,
    ]);
    expect(entry?.job_restrictions).toEqual([]);
    // O-D: written explicitly as null in the fragment, and null in the template output.
    expect(entry && 'term_start' in entry).toBe(true);
    expect(entry?.term_start).toBeNull();
    expect(
      merged.template.template.party_committee.offices.map((o) => [
        o.key,
        o.term_start,
        o.term_years?.value ?? null,
      ]),
    ).toEqual([
      [COUNTY_KEY, null, null],
      ['county-chair', null, null],
      [STATE_COMMITTEE_KEY, null, 4],
    ]);

    // Every party office of the saved counties carries the entry's three rows in the expansion's
    // kind order (residency, registered_voter, party_member); the state writes no common row. The
    // harness grounds nothing, so each row is low. No office has an election.
    const source = entry?.eligibility ?? [];
    const rows = [1, 2, 0].map((i) => ({
      kind: source[i]?.kind,
      value: source[i]?.value,
      quote: source[i]?.quote,
      source_url: source[i]?.source_url,
      confidence: 'low',
    }));
    expect(rows.map((r) => r.kind)).toEqual(['residency', 'registered_voter', 'party_member']);
    for (const [jurisdiction] of PARTY_JURISDICTIONS) {
      const offices = officesOf(merged, jurisdiction);
      expect(
        offices.map((o) => [o.office_type_id, o.party_selection, o.term_years]),
        jurisdiction,
      ).toEqual([
        ['party-committee', 'party_meeting', null],
        ['party-precinct-committee', 'primary_ballot', null],
        ['party-committee', 'primary_ballot', 4],
      ]);
      const committeeMember = offices.find((o) => o.office_type_id === 'party-precinct-committee');
      expect(committeeMember?.eligibility, jurisdiction).toEqual(rows);
      for (const office of offices) {
        expect(electionsOf(merged, office.slug)).toEqual([]);
      }
    }
  });
});
