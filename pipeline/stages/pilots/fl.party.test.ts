// Florida's party family (each major party's executive committee members and the Republican state
// committeemen and committeewomen) checked as its own fragment, before the state's folder has
// state.yaml. Every expected value below is written by hand from data/templates/fl/party.yaml, the
// Florida Election Code (ss. 99.012, 100.031, 100.061, 103.091) and the family's part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { flHolidays } from '@citizenrun/rules/states/fl/holidays';
import { flPartyPart } from '@citizenrun/rules/states/fl/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { PartyCommittee } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'fl', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'fl', 'party');

/** Liberty County and Miami-Dade County, the two counties of the capture, in key order. */
const COUNTIES = [
  ['12077', 'Liberty County'],
  ['12086', 'Miami-Dade County'],
] as const;
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;
const PRECINCT = 'precinct-committee-member';
const STATE_COMMITTEE = 'state-committee-member';

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Florida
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
  const own = (id: string) => id.startsWith('fl_party_');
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
    state: 'FL',
    holidays: flHolidays,
    parts: [flPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'fl-party-'));
  const templatePath = join(scratch, 'fl.yaml');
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

describe('Florida party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'FL' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'FL',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...flPartyPart.schedules, ...flPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('fl_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // A major party may have its state and county executive committees elected for four-year
    // terms at the primary of each presidential election year (s. 103.091(4)); a county committee
    // holds at least a committeeman and a committeewoman per precinct (s. 103.091(1)).
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('s. 103.091(4), F.S.');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.value.startsWith('one or more seats per precinct')).toBe(true);
    expect(committee.seats_rule.quote).toContain('at least two members, a man and a woman');
    expect(committee.term_years?.value).toBe(4);
    expect(committee.parties).toEqual(['democratic', 'republican']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to?.name_pattern ?? null,
        o.seats.count,
        o.term_years?.value,
        o.term_start?.value,
        o.schedule,
        o.track_set,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        PRECINCT,
        'party-precinct-committee',
        null,
        null,
        4,
        { month: 12, day: 1, nth_weekday: null, year_offset: 0 },
        'fl_party_executive_committee',
        'fl_party_executive_committee',
        true,
      ],
      [
        STATE_COMMITTEE,
        'party-committee',
        '^.* Republican Party$',
        null,
        4,
        { month: 12, day: 1, nth_weekday: null, year_offset: 0 },
        'fl_party_executive_committee',
        'fl_party_executive_committee',
        true,
      ],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [['residency', 's. 103.091(1), F.S.']],
      [['party_member', 's. 103.091(1), F.S.']],
    ]);
  });

  it('resign-to-run is a cited restriction', () => {
    // The brief's case for this family: s. 99.012(7)(a) exempts "Political party offices", so no
    // party office carries a resign_to_run entry.
    for (const office of committee.offices) {
      expect(office.job_restrictions, office.key).toEqual([]);
    }
  });

  it('party committees per county and party', () => {
    // One party jurisdiction per county and party; every one has the executive committee office,
    // and only a Republican one has the state committee office.
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:FL:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
    );
    for (const [geoid, county] of COUNTIES) {
      for (const [key, label] of PARTIES) {
        const jurisdiction = `party:FL:${geoid}:${key}`;
        const name = `${county} ${label} Party`;
        const precinctOffice = [
          `${name} Precinct Committeeman and Committeewoman`,
          'party-precinct-committee',
          1,
          4,
          'primary_ballot',
          `county_approx:${jurisdiction}`,
          true,
        ];
        const stateOffice = [
          `${name} State Committeeman and Committeewoman`,
          'party-committee',
          1,
          4,
          'primary_ballot',
          `county_approx:${jurisdiction}`,
          true,
        ];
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
        ).toEqual(key === 'republican' ? [precinctOffice, stateOffice] : [precinctOffice]);
      }
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:FL:12086:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    const refs = run.expand.officeRefs
      .filter((r) => r.jurisdiction_kind === 'party')
      .map((r) => [r.party, r.template_key]);
    expect(refs).toEqual([
      ['democratic', PRECINCT],
      ['republican', PRECINCT],
      ['republican', STATE_COMMITTEE],
      ['democratic', PRECINCT],
      ['republican', PRECINCT],
      ['republican', STATE_COMMITTEE],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window of 2026-12-14 reaches back into 2025 and forward into 2029: the only presidential
    // year in it is 2028, whose primary is 22 August (s. 100.061: eleven weeks before the general
    // of 7 November 2028), each on the party's own ballot. 2026 elects no committee member.
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        for (const office of officesOf(run, `party:FL:${geoid}:${party}`)) {
          expect(
            electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
            office.slug,
          ).toEqual([['2028-08-22', 'primary', party]]);
        }
      }
    }
  });

  it('qualifying runs from noon of the 71st to noon of the 67th day before the primary', () => {
    // 2028 worked by hand: 71 days before 22 August is Monday 12 June and 67 days before is
    // Friday 16 June, at noon, with the officers s. 103.091(4) names; no fee or petition is stated
    // for a party office, so both are null ("not known yet").
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        for (const office of officesOf(run, `party:FL:${geoid}:${party}`)) {
          expect(
            electionsOf(run, office.slug).flatMap((e) =>
              tracksOf(run, e.source_key).map((t) => [
                e.election_date,
                t.track,
                t.opens_on,
                t.closes_on,
                t.closes_time,
                t.fee_cents,
                t.signatures,
                t.where_to_file,
              ]),
            ),
            office.slug,
          ).toEqual([
            [
              '2028-08-22',
              'party_primary',
              '2028-06-12',
              '2028-06-16',
              '12:00',
              null,
              null,
              'the supervisor of elections or the Department of State',
            ],
          ]);
        }
      }
    }
  });
});
