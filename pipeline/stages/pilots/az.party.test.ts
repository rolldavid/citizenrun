// Arizona's party family (each party's precinct committeemen) checked as its own fragment, before
// the state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/az/party.yaml, A.R.S. 16-201, 16-311, 16-312, 16-821 and 16-822 and the family's
// part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { azRules } from '@citizenrun/rules/states/az';
import { azPartyPart } from '@citizenrun/rules/states/az/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'az', 'party');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'az', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'az');
const SECTION_821 = 'https://www.azleg.gov/ars/16/00821.htm';
const SECTION_822 = 'https://www.azleg.gov/ars/16/00822.htm';
const KEY = 'precinct-committeeman';
const PARTIES = [
  ['democratic', 'Democratic'],
  ['green', 'Green'],
  ['libertarian', 'Libertarian'],
  ['no_labels', 'No Labels'],
  ['republican', 'Republican'],
] as const;
const COUNTIES = [
  ['04011', 'Greenlee County'],
  ['04013', 'Maricopa County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Arizona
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
  const own = (id: string) => id.startsWith('az_party_');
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
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  committee = (parseYaml(fragmentText, 'party.yaml') as { party_committee: PartyCommittee })
    .party_committee;
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'AZ',
    holidays: (year) => ({ state: 'AZ', year, holidays: federalHolidays(year) }),
    parts: [azPartyPart, stubPart(fragment)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'az-party-'));
  const templatePath = join(tmp, 'az.yaml');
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
  await rm(tmp, { recursive: true, force: true });
});

describe('Arizona party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'AZ' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'AZ',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...azPartyPart.schedules, ...azPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('az_party_')).toBe(true);
    }
  });

  it('party committees follow the code: one or more seats per precinct', () => {
    // 16-821(A): one precinct committeeman for each party in each precinct, and one more for each
    // 125 voters registered in the party there, chosen at the primary (D-318).
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('A.R.S. § 16-821(A)');
    expect(committee.selection.source_url).toBe(SECTION_821);
    expect(committee.seats_rule.value).toMatch(/^one or more seats per precinct/);
    expect(committee.seats_rule.value).toContain('125');
    expect(committee.seats_rule.quote).toContain(
      'one additional precinct committeeman for each one hundred twenty-five voters or major fraction thereof registered in the party in the precinct',
    );
    expect(committee.unit).toBe('precinct');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.term_years?.citation).toBe('A.R.S. § 16-822(F)');
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.title,
        o.seats.arrangement,
        o.seats.count,
        o.term_years?.value ?? null,
        o.term_start?.value ?? null,
        o.schedule,
        o.track_set,
        o.partisan?.value ?? null,
        o.pay,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        KEY,
        'party-precinct-committee',
        '{jurisdiction} Precinct Committeeman',
        'at_large',
        // The count needs each precinct's party registration: never computed (D-318).
        null,
        2,
        { month: 10, day: 1, nth_weekday: null, year_offset: 0 },
        'az_party_primary',
        'az_party_precinct_committee',
        true,
        { local: true },
        true,
      ],
    ]);
    expect(committee.offices[0]?.eligibility.map((e) => [e.kind, e.value, e.citation])).toEqual([
      ['party_member', 'a member of the recognized political party', 'A.R.S. § 16-822(A)'],
      ['registered_voter', 'a registered voter in the precinct', 'A.R.S. § 16-822(A)'],
      ['residency', 'a resident of the precinct', 'A.R.S. § 16-821(A)'],
    ]);
  });

  it('precinct committee seats per county and party', () => {
    // One party jurisdiction per county and listed party (PIPE-expand step 6), each with one office
    // standing for the party's precinct committeemen of the county, its seat count left to each
    // precinct's registration (the placeholder flag), chosen on the primary ballot. Greenlee is the
    // smallest county, Maricopa the largest.
    for (const [geoid, county] of COUNTIES) {
      for (const [party, name] of PARTIES) {
        const key = `party:AZ:${geoid}:${party}`;
        expect(
          officesOf(run, key).map((o) => [
            o.title,
            o.office_type_id,
            o.seats,
            o.placeholder,
            o.term_years,
            o.party_selection,
            o.district_key,
          ]),
          key,
        ).toEqual([
          [
            `${county} ${name} Party Precinct Committeeman`,
            'party-precinct-committee',
            1,
            true,
            2,
            'primary_ballot',
            `county_approx:${key}`,
          ],
        ]);
      }
    }
    expect(
      run.expand.offices.filter((o) => o.office_type_id === 'party-precinct-committee'),
    ).toHaveLength(10);
  });

  it('elections in the primary years, with their filing tracks', () => {
    // The window runs from about a year before today to three years after: the primaries of
    // 21 July 2026 and 18 July 2028 (16-201), each the office's own party's. The nomination paper
    // from the 150th to the 120th day before (16-311(A)), by 5:00 p.m. (16-311(F)): 2026, Saturday
    // 21 February moved to Monday 23 February, to Monday 23 March; 2028, Saturday 19 February moved
    // past Presidents' Day (Monday 21 February) to Tuesday 22 February, to Monday 20 March. The
    // write-in paper by 5:00 p.m. on the 106th day before (16-312(B)(2)): Monday 6 April 2026 and
    // Monday 3 April 2028.
    const [office] = officesOf(run, 'party:AZ:04011:libertarian');
    if (office === undefined) {
      throw new Error('no Greenlee County Libertarian office');
    }
    expect(
      electionsOf(run, office.slug).map((e) => [
        e.election_date,
        e.kind,
        e.party,
        ...tracksOf(run, e.source_key).map((t) => [
          t.track,
          t.opens_on,
          t.closes_on,
          t.closes_time,
        ]),
      ]),
    ).toEqual([
      [
        '2026-07-21',
        'primary',
        'libertarian',
        ['party_primary', '2026-02-23', '2026-03-23', '17:00'],
        ['write_in', null, '2026-04-06', '17:00'],
      ],
      [
        '2028-07-18',
        'primary',
        'libertarian',
        ['party_primary', '2028-02-22', '2028-03-20', '17:00'],
        ['write_in', null, '2028-04-03', '17:00'],
      ],
    ]);
    for (const election of electionsOf(run, office.slug)) {
      const writeIn = tracksOf(run, election.source_key).find((t) => t.track === 'write_in');
      expect(writeIn?.where_to_file).toBe('the county elections officer');
      expect(writeIn?.field_meta.where_to_file?.source_url).toContain('00311.htm');
    }
  });
});

describe('Arizona statute pass, party', () => {
  const TERM_QUOTE =
    'The term of office of a precinct committeeman is two years and begins on October 1 after the primary election at which the precinct committeeman was a candidate and continues until October 1 after the following primary election at which a precinct committeeman is elected.';
  const ELIGIBLE_QUOTE =
    'Any member of a recognized political party who is a registered voter in the precinct is eligible to seek the office of precinct committeeman of that party in that precinct.';
  const RESIDING_QUOTE =
    'the members of a political party entitled to representation pursuant to section 16-804 residing in each precinct shall choose one of their number as a county precinct committeeman';
  const COMMON_ELECTOR = 'https://www.azleg.gov/const/7/15.htm';
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'AZ',
      officeTypeIds,
      powerIds,
      rules: azRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: azRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's party block unchanged.
    expect(merged.party_committee).toEqual(fragment.template.party_committee);
    const [entry] = merged.party_committee.offices;
    if (entry === undefined) {
      throw new Error('no precinct committeeman entry');
    }
    expect(merged.party_committee.offices.map((o) => o.key)).toEqual([KEY]);

    // O-D: the term begins on 1 October after the primary (16-822(F)), in the template and in the
    // template output.
    expect(entry.term_start).toEqual({
      value: { month: 10, day: 1, nth_weekday: null, year_offset: 0 },
      source_url: SECTION_822,
      quote: TERM_QUOTE,
      citation: 'A.R.S. § 16-822(F)',
    });
    expect(mergedRun.template.template.party_committee.offices[0]?.term_start).toEqual(
      entry.term_start,
    );

    // The election code's qualifications: a party member and registered voter in the precinct
    // (16-822(A)), residing in the precinct (16-821(A)).
    expect(
      entry.eligibility.map((row) => [
        row.kind,
        row.value,
        row.source_url,
        row.quote,
        row.citation,
      ]),
    ).toEqual([
      [
        'party_member',
        'a member of the recognized political party',
        SECTION_822,
        ELIGIBLE_QUOTE,
        'A.R.S. § 16-822(A)',
      ],
      [
        'registered_voter',
        'a registered voter in the precinct',
        SECTION_822,
        ELIGIBLE_QUOTE,
        'A.R.S. § 16-822(A)',
      ],
      [
        'residency',
        'a resident of the precinct',
        SECTION_821,
        RESIDING_QUOTE,
        'A.R.S. § 16-821(A)',
      ],
    ]);
    expect(entry.job_restrictions).toEqual([]);

    // The state's common row is the constitution's qualified-elector rule, a kind the entry sets.
    expect(merged.eligibility_common.map((row) => [row.kind, row.source_url])).toEqual([
      ['registered_voter', COMMON_ELECTOR],
    ]);

    // Each saved county's party offices carry exactly the entry's rows, ordered by kind, in place
    // of the common one.
    const expected = (['residency', 'registered_voter', 'party_member'] as const).map((kind) => {
      const row = entry.eligibility.find((r) => r.kind === kind);
      return {
        kind,
        value: row?.value,
        quote: row?.quote,
        source_url: row?.source_url,
        // The harness grounds nothing, so one ungrounded source is low.
        confidence: 'low',
      };
    });
    let seen = 0;
    for (const [geoid, county] of COUNTIES) {
      for (const [party, name] of PARTIES) {
        const key = `party:AZ:${geoid}:${party}`;
        const offices = officesOf(mergedRun, key);
        expect(
          offices.map((o) => o.title),
          key,
        ).toEqual([`${county} ${name} Party Precinct Committeeman`]);
        for (const office of offices) {
          expect(office.eligibility, office.title).toEqual(expected);
          expect((office.eligibility ?? []).some((row) => row.source_url === COMMON_ELECTOR)).toBe(
            false,
          );
          expect(office.term_years, office.title).toBe(2);
          seen += 1;
        }
      }
    }
    expect(seen).toBe(COUNTIES.length * PARTIES.length);
  });
});
