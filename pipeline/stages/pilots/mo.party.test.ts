// Missouri's party family (each established party's county and city committees) checked as its own
// fragment, before the state's folder has state.yaml. Every expected value below is written by hand
// from data/templates/mo/party.yaml, RSMo 115.121, 115.349, 115.453, 115.607 to 115.613, the City of
// St. Louis election board's dates page, Jackson County's 2026 election information, and the
// family's part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { moPartyPart } from '@citizenrun/rules/states/mo/party';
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

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mo', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mo', 'party');

/** The four counties of the capture, in key order: Jackson, St. Louis County, Scott, St. Louis city. */
const COUNTIES = [
  ['29095', 'Jackson County'],
  ['29189', 'St. Louis County'],
  ['29201', 'Scott County'],
  ['29510', 'St. Louis city'],
] as const;
/** The established parties, in the key order the jurisdictions sort in. */
const PARTIES = [
  ['democratic', 'Democratic'],
  ['libertarian', 'Libertarian'],
  ['republican', 'Republican'],
] as const;
const ST_LOUIS_KEY = 'st-louis-committee-member';
const COUNTY_KEY = 'county-committee-member';
/** The City of St. Louis and St. Louis County: the entry of RSMo 115.609's first sentence. */
const ST_LOUIS = new Set(['29189', '29510']);

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no Missouri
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
  const own = (id: string) => id.startsWith('mo_party_');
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
    state: 'MO',
    holidays: (year) => ({ state: 'MO', year, holidays: federalHolidays(year) }),
    parts: [moPartyPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'mo-party-'));
  const templatePath = join(scratch, 'mo.yaml');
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

describe('Missouri party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'MO' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'MO',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...moPartyPart.schedules, ...moPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('mo_party_')).toBe(true);
    }
  });

  it('the committees follow the code', () => {
    // RSMo 115.607.1, 115.609, 115.611.1; the established parties the Secretary of State lists.
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('RSMo 115.611.1');
    expect(committee.unit).toBe('district');
    expect(committee.seats_rule.citation).toBe('RSMo 115.607.1');
    expect(committee.term_years).toBeNull();
    expect(committee.parties).toEqual(['democratic', 'republican', 'libertarian']);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to?.name_pattern ?? null,
        o.seats.count,
        o.term_years?.value ?? null,
        o.schedule,
        o.track_set,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        ST_LOUIS_KEY,
        'party-precinct-committee',
        '^St\\. Louis (County|city) ',
        null,
        4,
        'mo_party_committee_gubernatorial',
        'mo_party_committee',
        true,
      ],
      [
        COUNTY_KEY,
        'party-precinct-committee',
        '^(?!St\\. Louis (County|city) ).*$',
        null,
        null,
        'mo_party_committee',
        'mo_party_committee',
        true,
      ],
    ]);
    expect(committee.offices.map((o) => o.eligibility.map((e) => [e.kind, e.citation]))).toEqual([
      [['residency', 'RSMo 115.607.1']],
      [['residency', 'RSMo 115.607.1']],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // committee seats per county and party: one party jurisdiction per county and established party,
    // each with the one entry its county takes.
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([key, label]) => [`party:MO:${geoid}:${key}`, `${county} ${label} Party`]),
      ),
    );
    for (const [geoid, county] of COUNTIES) {
      for (const [key, label] of PARTIES) {
        const jurisdiction = `party:MO:${geoid}:${key}`;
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
            `${county} ${label} Party Committeeman or Committeewoman`,
            'party-precinct-committee',
            1,
            ST_LOUIS.has(geoid) ? 4 : null,
            'primary_ballot',
            `county_approx:${jurisdiction}`,
            true,
          ],
        ]);
      }
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:MO:29510:democratic',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // St. Louis County and the City of St. Louis take the gubernatorial entry; the others the county one.
    const refs = run.expand.officeRefs
      .filter((r) => r.jurisdiction_kind === 'party')
      .map((r) => [r.jurisdiction_key.split(':')[2], r.template_key])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(refs).toEqual(
      COUNTIES.flatMap(([geoid]) =>
        PARTIES.map(() => [geoid, ST_LOUIS.has(geoid) ? ST_LOUIS_KEY : COUNTY_KEY]),
      ),
    );
  });

  it('elections follow the schedules', () => {
    // The window of 2026-12-07 holds the primaries of 4 August 2026 and 8 August 2028 (RSMo
    // 115.121.2: 7 August 2028 is the first Monday). Every county but the two St. Louis units elects
    // at both; those two only in 2028, the primary before the gubernatorial election (RSMo 115.609).
    for (const [geoid] of COUNTIES) {
      for (const [party] of PARTIES) {
        const view = officesOf(run, `party:MO:${geoid}:${party}`).map((o) =>
          electionsOf(run, o.slug).map((e) => [e.election_date, e.kind, e.party]),
        );
        expect(view, `${geoid} ${party}`).toEqual([
          ST_LOUIS.has(geoid)
            ? [['2028-08-08', 'primary', party]]
            : [
                ['2026-08-04', 'primary', party],
                ['2028-08-08', 'primary', party],
              ],
        ]);
      }
    }
  });

  it('each candidate files with the election authority by 5:00 p.m.', () => {
    const tracks = (jurisdiction: string, date: string) => {
      const [office] = officesOf(run, jurisdiction);
      return electionsOf(run, office?.slug ?? '')
        .filter((e) => e.election_date === date)
        .flatMap((e) =>
          tracksOf(run, e.source_key).map((t) => [
            t.track,
            t.opens_on,
            t.closes_on,
            t.closes_time,
            t.where_to_file,
          ]),
        );
    };
    // 2026: from the last Tuesday in February to 5:00 p.m. on the last Tuesday in March (the Scott
    // County notice), and the write-in declaration by 5:00 p.m. on the second Friday before.
    expect(tracks('party:MO:29201:republican', '2026-08-04')).toEqual([
      ['party_primary', '2026-02-24', '2026-03-31', '17:00', 'County or city election authority'],
      ['write_in', null, '2026-07-24', '17:00', 'County or city election authority'],
    ]);
    // 2028: the last Tuesday in February of a leap year is the 29th.
    expect(tracks('party:MO:29510:democratic', '2028-08-08')).toEqual([
      ['party_primary', '2028-02-29', '2028-03-28', '17:00', 'County or city election authority'],
      ['write_in', null, '2028-07-28', '17:00', 'County or city election authority'],
    ]);
  });
});
