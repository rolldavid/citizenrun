// Indiana's party family (each major party's precinct committeemen) checked as its own fragment,
// before the state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/in/party.yaml, the Election Division's 2022, 2024 and 2026 calendars, its 2026
// Candidate Guide and Election Administrator's Manual, and the family's part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, daysBefore, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { inRules } from '@citizenrun/rules/states/in';
import { inPartyPart } from '@citizenrun/rules/states/in/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'in', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'in', 'party');

/** Lake County (Central time) and Marion County (Eastern time), the two counties of the capture. */
const COUNTIES = [
  ['18089', 'Lake County'],
  ['18097', 'Marion County'],
] as const;
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
const DEMOCRATIC_KEY = 'democratic-precinct-committeeman';
const REPUBLICAN_KEY = 'republican-precinct-committeeman';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Indiana
 * part of this family exports: a stand-in part gives them no contest and no track, so the merged
 * fragment validates and expands with the family's part.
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
  const own = (id: string) => id.startsWith('in_party_');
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
let scratch: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  committee = (parseYaml(fragmentText, 'party.yaml') as { party_committee: PartyCommittee })
    .party_committee;
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'IN',
    holidays: (year) => ({ state: 'IN', year, holidays: federalHolidays(year) }),
    parts: [inPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'in-party-'));
  const templatePath = join(scratch, 'in.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('Indiana party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'IN' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'IN',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...inPartyPart.schedules, ...inPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('in_party_')).toBe(true);
    }
  });

  it('precinct committees follow the code', () => {
    // Each major party elects its precinct committeemen on its own primary ballot, in its own years
    // (IC 3-10-1-4.5, IC 3-10-1-4.6); both parties allow elected members to finish their terms after a boundary change.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('IC 3-10-1-4.6; IC 3-10-1-5');
    expect(committee.unit).toBe('precinct');
    expect(committee.term_years).toBeNull();
    expect(committee.offices.map((o) => [o.term_years?.value, o.term_years?.citation])).toEqual([
      [4, 'Indiana Democratic Party Rules (April 1, 2026), Rule 11(c)'],
      [4, 'Rules of the Indiana Republican State Committee (June 20, 2026), Rule 3-4(b)'],
    ]);
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to?.name_pattern ?? null,
        o.seats.count,
        o.schedule,
        o.track_set,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        DEMOCRATIC_KEY,
        'party-precinct-committee',
        '^.* Democratic Party$',
        null,
        'in_party_democratic_precinct_committee',
        'in_party_precinct_committee',
        true,
      ],
      [
        REPUBLICAN_KEY,
        'party-precinct-committee',
        '^.* Republican Party$',
        null,
        'in_party_republican_precinct_committee',
        'in_party_precinct_committee',
        true,
      ],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [['party_member', 'IC 3-8-1-32']],
      [['party_member', 'IC 3-8-1-32']],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // precinct committees per county and party: one party jurisdiction per county and party, each
    // with only its own party's entry.
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:IN:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
    );
    for (const [geoid, county] of COUNTIES) {
      for (const [key, label] of PARTIES) {
        const jurisdiction = `party:IN:${geoid}:${key}`;
        expect(
          officesOf(run, jurisdiction).map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.term_years,
            o.party_selection,
            o.district_key,
            o.placeholder,
          ]),
          jurisdiction,
        ).toEqual([
          [
            `${county} ${label} Party Precinct Committeeman`,
            'party-precinct-committee',
            1,
            4,
            'primary_ballot',
            `county_approx:${jurisdiction}`,
            true,
          ],
        ]);
      }
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:IN:18089:democratic',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only, each on its own party's jurisdictions.
    const refs = run.expand.officeRefs
      .filter((r) => r.jurisdiction_kind === 'party')
      .map((r) => [r.party, r.template_key]);
    expect(refs.filter(([party]) => party === 'democratic').map(([, k]) => k)).toEqual([
      DEMOCRATIC_KEY,
      DEMOCRATIC_KEY,
    ]);
    expect(refs.filter(([party]) => party === 'republican').map(([, k]) => k)).toEqual([
      REPUBLICAN_KEY,
      REPUBLICAN_KEY,
    ]);
  });

  it('elections follow the schedules', () => {
    // The window of 2026-12-07 reaches back into 2025 and forward into 2029: the Democratic
    // committeemen's primary of 5 May 2026 and the Republican committeemen's of 2 May 2028
    // (IC 3-10-1-3: 1 May 2028 is a Monday). Neither party is elected in the other's year.
    for (const [geoid] of COUNTIES) {
      const view = (party: string) =>
        officesOf(run, `party:IN:${geoid}:${party}`).map((o) =>
          electionsOf(run, o.slug).map((e) => [e.election_date, e.kind, e.party]),
        );
      expect(view('democratic')).toEqual([
        [
          ['2026-05-05', 'primary', 'democratic'],
          ['2030-05-07', 'primary', 'democratic'],
        ],
      ]);
      expect(view('republican')).toEqual([[['2028-05-02', 'primary', 'republican']]]);
    }
  });

  it('each committeeman files with the county election board by noon', () => {
    const tracks = (jurisdiction: string) => {
      const [office] = officesOf(run, jurisdiction);
      return electionsOf(run, office?.slug ?? '').flatMap((e) =>
        tracksOf(run, e.source_key).map((t) => ({
          election: e.election_date,
          row: [t.track, t.opens_on, t.closes_on, t.closes_time, t.where_to_file],
        })),
      );
    };
    // 2026: from 7 January to noon, 6 February (the 2026 calendar), in Lake County on Central time
    // as in Marion County on Eastern time: the dates and the hour are local.
    for (const [geoid] of COUNTIES) {
      expect(tracks(`party:IN:${geoid}:democratic`).map((t) => t.row)).toEqual([
        ['party_primary', '2026-01-07', '2026-02-06', '12:00', 'County election board'],
        ['party_primary', '2030-01-09', '2030-02-08', '12:00', 'County election board'],
      ]);
    }
    // 2028: 118 days to noon 88 days before the primary of 2 May 2028.
    const [republican] = tracks('party:IN:18097:republican');
    expect(republican?.election).toBe('2028-05-02');
    expect(republican?.row).toEqual([
      'party_primary',
      daysBefore('2028-05-02', 118),
      daysBefore('2028-05-02', 88),
      '12:00',
      'County election board',
    ]);
  });
});

const TEMPLATE = join(repoRoot(), 'data', 'templates', 'in');
const GUIDE_2026 = 'https://www.in.gov/dA/1eada35c3e/2026-Candidate-Guide.FINAL.pdf?language_id=1';
/** IC 3-8-1-32 as the 2026 Candidate Guide quotes it, the entries' one eligibility row. */
const PARTY_RULES_QUOTE =
  'of a political party in the state whose nominee received at least ten percent (10%) of the total vote cast for secretary of state at the last election must comply with any candidate requirement set by state party rules.';
/** The order of an office's merged eligibility kinds (B-offices). */
const KIND_ORDER = [
  'min_age',
  'residency',
  'registered_voter',
  'party_member',
  'outside_employment_ban',
  'resign_to_run',
  'other',
];

describe('Indiana statute pass, party', () => {
  let merged: PilotRun;
  let mergedCommittee: PartyCommittee;
  let common: StateTemplate['eligibility_common'];

  beforeAll(async () => {
    const text = await readTemplateFile(TEMPLATE);
    const template = StateTemplateSchema.parse(parseYaml(text, 'in'));
    mergedCommittee = template.party_committee;
    common = template.eligibility_common;
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: inRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged template keeps the family's two entries. Each carries the one qualification the
    // election code states for a precinct committeeman candidate, that state party rules set the
    // candidate requirements (IC 3-8-1-32). Neither a board declaration nor a tie decision
    // is a fixed calendar date.
    expect(mergedCommittee.offices.map((o) => o.key)).toEqual([DEMOCRATIC_KEY, REPUBLICAN_KEY]);
    for (const entry of mergedCommittee.offices) {
      expect(entry.term_start, entry.key).toBeNull();
      expect(entry.job_restrictions, entry.key).toEqual([]);
      expect(
        entry.eligibility.map((e) => [e.kind, e.source_url, e.quote, e.citation]),
        entry.key,
      ).toEqual([['party_member', GUIDE_2026, PARTY_RULES_QUOTE, 'IC 3-8-1-32']]);
    }

    // Lake and Marion: each county party's one committeeman office carries its own entry's row,
    // with the fragment's value, quote and page. The expansion also gives it the state's common
    // rows (the statewide family's `eligibility_common`; today IC 3-8-1-1(b)'s registered-voter
    // row) of every kind the entry does not set, entry rows first within a kind, in kind order
    // (PIPE-expand step 2).
    const entryKinds = new Set(
      mergedCommittee.offices.flatMap((o) => o.eligibility.map((e) => e.kind)),
    );
    const commonRows = common.filter((e) => !entryKinds.has(e.kind));
    const expected = (rows: StateTemplate['eligibility_common']) =>
      [...rows, ...commonRows]
        .map((e, index) => ({ e, index, rank: KIND_ORDER.indexOf(e.kind) }))
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
        .map(({ e }) => [e.kind, e.value, e.quote, e.source_url]);
    for (const [geoid] of COUNTIES) {
      for (const [party, key] of [
        ['democratic', DEMOCRATIC_KEY],
        ['republican', REPUBLICAN_KEY],
      ] as const) {
        const jurisdiction = `party:IN:${geoid}:${party}`;
        const offices = officesOf(merged, jurisdiction);
        expect(
          offices.map((o) => o.office_type_id),
          jurisdiction,
        ).toEqual(['party-precinct-committee']);
        const office = offices[0];
        expect(office?.term_years).toBe(4);
        expect(office?.placeholder).toBe(true);
        expect(office?.field_meta['term_years']?.source_url).toBe(
          party === 'democratic'
            ? 'https://indems.org/wp-content/uploads/2026/04/IDP-Rules-March-2026-1.pdf'
            : 'https://indiana.gop/wp-content/uploads/sites/24/2026/08/6.20.26-Rules-of-the-Indiana-Republican-Party.pdf',
        );
        const own = mergedCommittee.offices.find((o) => o.key === key)?.eligibility ?? [];
        expect(own.map((e) => e.kind)).toEqual(['party_member']);
        expect(
          (offices[0]?.eligibility ?? []).map((e) => [e.kind, e.value, e.quote, e.source_url]),
          jurisdiction,
        ).toEqual(expected(own));
      }
    }
  });
});
