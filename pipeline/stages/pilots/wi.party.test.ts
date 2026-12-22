// Wisconsin's party family (the committeemen and committeewomen and the county committee officers)
// checked as its own fragment, before the state's folder has state.yaml. Every expected value below
// is written by hand from data/templates/wi/party.yaml, Wis. Stat. 8.17 and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wiRules } from '@citizenrun/rules/states/wi';
import { wiPartyPart } from '@citizenrun/rules/states/wi/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wi', 'party.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'wi');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wi', 'party');
const STATUTE = 'https://docs.legis.wisconsin.gov/statutes/statutes/8/17';
/** Wis. Stat. 8.17(1)(b): the committeeman's or committeewoman's two qualifications. */
const MEMBER_QUOTE =
  'To be eligible to serve as its committeeman or committeewoman, an individual shall be, at the time of filing nomination papers or at the time of appointment under this section, a resident of the election district which he or she is chosen to represent and shall be at least 18 years of age.';
/** Wis. Stat. 8.17(5)(b): the county committee officers' qualification. */
const OFFICER_QUOTE = 'They are required to be party members in good standing.';

/** The five parties with a separate ballot at the 2026 partisan primary, in the notice's order. */
const PARTIES = [
  ['republican', 'Republican'],
  ['democratic', 'Democratic'],
  ['constitution', 'Constitution'],
  ['libertarian', 'Libertarian'],
  ['wisconsin_green', 'Wisconsin Green'],
] as const;
/** Dane County and Milwaukee County, the two counties of the saved capture. */
const COUNTIES = [
  ['55025', 'Dane County'],
  ['55079', 'Milwaukee County'],
] as const;

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Wisconsin part of this family exports: a stand-in part gives them no contest and no track, so
 * the merged fragment validates and expands with the family's part.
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
  const own = (id: string) => id.startsWith('wi_party_');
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
    state: 'WI',
    holidays: (year) => ({ state: 'WI', year, holidays: federalHolidays(year) }),
    parts: [wiPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'wi-party-'));
  const templatePath = join(scratch, 'wi.yaml');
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

describe('Wisconsin party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'WI' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'WI',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...wiPartyPart.schedules, ...wiPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('wi_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // 8.17(5)(b): the committeemen, committeewomen and county officers are elected at the
    // party's combined meeting; 8.17(1)(b): one per election district.
    expect(committee.selection.value).toBe('party_meeting');
    expect(committee.selection.citation).toBe('Wis. Stat. 8.17(5)(b)');
    expect(committee.unit).toBe('district');
    expect(committee.seats_rule.citation).toBe('Wis. Stat. 8.17(1)(b)');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(PARTIES.map(([key]) => key));
    expect(committee.offices.map((o) => [o.key, o.office_type, o.placeholder])).toEqual([
      ['committeeman-committeewoman', 'party-precinct-committee', undefined],
      ['county-committee-officer', 'party-committee', undefined],
    ]);
    const [member, officer] = committee.offices;
    expect(member?.seats.count?.value).toBe(1);
    expect(officer?.seats.count?.value).toBe(4);
    for (const entry of committee.offices) {
      expect(entry.schedule).toBe('wi_party_meeting');
      expect(entry.track_set).toBe('wi_party_meeting');
      expect(entry.term_years).toBeNull();
    }
    expect(member?.eligibility.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '18'],
      ['residency', 'resident of the election district he or she is chosen to represent'],
    ]);
    expect(officer?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['party_member', 'Wis. Stat. 8.17(5)(b)'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // The output is in key order: one jurisdiction per county of the capture and party.
    const expected = COUNTIES.flatMap(([geoid, county]) =>
      PARTIES.map(([key, label]) => [`party:WI:${geoid}:${key}`, `${county} ${label} Party`]),
    ).sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1));
    expect(parties).toEqual(expected);
    expect(parties).toHaveLength(10);
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '')
        .map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.party_selection,
          o.district_key,
          o.placeholder,
        ])
        .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
      // Two offices per county party: the committee officers (four seats, 8.17(5)(b)) and the
      // office standing for its committeemen and committeewomen (one per district, 8.17(1)(b)).
      expect(offices, key).toEqual([
        [
          `${name ?? ''} County Committee Officer`,
          'party-committee',
          4,
          null,
          'party_meeting',
          `county_approx:${key ?? ''}`,
          false,
        ],
        [
          `${name ?? ''} Committeeman or Committeewoman`,
          'party-precinct-committee',
          1,
          null,
          'party_meeting',
          `county_approx:${key ?? ''}`,
          false,
        ],
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:WI:55079:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
  });

  it('party committees per county and party have no elections', () => {
    for (const [geoid] of COUNTIES) {
      for (const [key] of PARTIES) {
        const offices = officesOf(run, `party:WI:${geoid}:${key}`);
        expect(offices).toHaveLength(2);
        for (const office of offices) {
          expect(office.party_selection).toBe('party_meeting');
          expect(office.field_meta['party_selection']?.rule_citation).toBe('Wis. Stat. 8.17(5)(b)');
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});

describe('Wisconsin statute pass, party', () => {
  // The merged folder (every family's fragment) validated and expanded with the registered module
  // over the family's saved units, Dane and Milwaukee.
  let merged: StateTemplate;
  let mergedRun: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'WI',
      officeTypeIds,
      powerIds,
      rules: wiRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = validated.template;
    mergedRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: wiRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('party offices carry their statute fields', () => {
    // The merged folder carries the fragment's committee as the fragment writes it.
    expect(asWritten(merged.party_committee)).toEqual(asWritten(committee));
    // Written explicitly on both offices: the term begins at the combined meeting (8.17(5)(b)),
    // whose day each county committee sets, so the code fixes no calendar day.
    for (const written of committee.offices) {
      expect('term_start' in written, written.key).toBe(true);
      expect(written.term_start, written.key).toBeNull();
    }
    const [member, officer] = merged.party_committee.offices;
    expect(member?.term_start).toBeNull();
    expect(officer?.term_start).toBeNull();
    expect(
      mergedRun.template.template.party_committee.offices.map((o) => [o.key, o.term_start]),
    ).toEqual([
      ['committeeman-committeewoman', null],
      ['county-committee-officer', null],
    ]);
    // The election code's qualifications, as the fragment writes them.
    expect(member?.eligibility.map((e) => [e.kind, e.value, e.source_url, e.quote])).toEqual([
      ['min_age', '18', STATUTE, MEMBER_QUOTE],
      [
        'residency',
        'resident of the election district he or she is chosen to represent',
        STATUTE,
        MEMBER_QUOTE,
      ],
    ]);
    expect(officer?.eligibility.map((e) => [e.kind, e.value, e.source_url, e.quote])).toEqual([
      ['party_member', 'a member in good standing of the party', STATUTE, OFFICER_QUOTE],
    ]);
    expect(member?.job_restrictions).toEqual([]);
    expect(officer?.job_restrictions).toEqual([]);
    // The state has no common row that a party office would take for a kind it does not set.
    expect(merged.eligibility_common).toEqual([]);

    // A saved county's party offices: the rows reach each office, and no election is made.
    for (const [key] of PARTIES) {
      const offices = [...officesOf(mergedRun, `party:WI:55025:${key}`)].sort((a, b) =>
        a.office_type_id.localeCompare(b.office_type_id),
      );
      expect(
        offices.map((o) => ({
          type: o.office_type_id,
          termYears: o.term_years,
          selection: o.party_selection,
          eligibility: o.eligibility?.map((e) => [e.kind, e.value, e.source_url, e.quote]) ?? null,
        })),
      ).toEqual([
        {
          type: 'party-committee',
          termYears: null,
          selection: 'party_meeting',
          eligibility: [
            ['party_member', 'a member in good standing of the party', STATUTE, OFFICER_QUOTE],
          ],
        },
        {
          type: 'party-precinct-committee',
          termYears: null,
          selection: 'party_meeting',
          eligibility: [
            ['min_age', '18', STATUTE, MEMBER_QUOTE],
            [
              'residency',
              'resident of the election district he or she is chosen to represent',
              STATUTE,
              MEMBER_QUOTE,
            ],
          ],
        },
      ]);
      for (const office of offices) {
        expect(electionsOf(mergedRun, office.slug)).toEqual([]);
      }
    }
  });
});
