// Colorado's party family (the precinct caucus offices) checked as its own fragment, before the
// state's folder has state.yaml. Every expected value below is written by hand from
// data/templates/co/party.yaml, C.R.S. 1-3-102 and 1-3-103 and the family's rules part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coPartyPart } from '@citizenrun/rules/states/co/party';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'party.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'co', 'party');
const STATUTES = 'https://olls.info/crs/crs2026-title-01.htm';

/** The two parties the Secretary of State's 2026 election calendar names as holding caucuses. */
const PARTIES = ['democratic', 'republican'] as const;
/** Denver and Hinsdale counties, the two counties of the saved capture. */
const COUNTIES = [
  ['08031', 'Denver County'],
  ['08053', 'Hinsdale County'],
] as const;
const PARTY_KEYS = ['county-assembly-delegate', 'precinct-committeeperson'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which no
 * Colorado part of this family exports: a stand-in part gives them no contest and no track, so the
 * merged fragment validates and expands with the family's part.
 */
function stubPart(template: StateTemplate): StateRulesPart {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.statewide,
    ...template.government_types.flatMap((g) => g.offices),
    ...template.special_districts.flatMap((s) => s.offices),
  ];
  const own = (id: string) => id.startsWith('co_party_');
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
    state: 'CO',
    holidays: (year) => ({ state: 'CO', year, holidays: federalHolidays(year) }),
    parts: [coPartyPart, stubPart(fragment.template)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'co-party-'));
  const templatePath = join(scratch, 'co.yaml');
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

describe('Colorado party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'party', { officeTypeIds }, { state: 'CO' })).toEqual({
      ok: true,
    });
    // Merged with the fixture sections, it validates with the family's part.
    const validated = validateTemplateText(fragment.text, {
      state: 'CO',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('every id of the part is named by the fragment', () => {
    const named = committee.offices.flatMap((o) => [o.schedule, o.track_set]);
    for (const id of [...coPartyPart.schedules, ...coPartyPart.trackSets]) {
      expect(named).toContain(id);
    }
    for (const id of named) {
      expect(id.startsWith('co_party_')).toBe(true);
    }
  });

  it('party committees follow the code', () => {
    // 1-3-102: precinct committeepersons and county assembly delegates are elected at the party's
    // precinct caucuses, two committeepersons in each precinct; 1-3-103(1)(a): two-year terms.
    expect(committee.selection.value).toBe('caucus');
    expect(committee.selection.citation).toBe('C.R.S. 1-3-102(1)(a)(I)');
    expect(committee.unit).toBe('precinct');
    expect(committee.seats_rule.citation).toBe('C.R.S. 1-3-103(1)(a)');
    expect(committee.term_years?.value).toBe(2);
    expect(committee.parties).toEqual([...PARTIES]);
    expect(
      committee.offices.map((o) => [
        o.key,
        o.office_type,
        o.seats.count?.value ?? null,
        o.seats.count?.citation ?? null,
        o.term_years?.value ?? null,
        o.placeholder,
      ]),
    ).toEqual([
      [
        'precinct-committeeperson',
        'party-precinct-committee',
        2,
        'C.R.S. 1-3-102(2)(a)',
        2,
        undefined,
      ],
      ['county-assembly-delegate', 'party-precinct-committee', null, null, null, true],
    ]);
    for (const office of committee.offices) {
      expect(office.schedule).toBe('co_party_caucus');
      expect(office.track_set).toBe('co_party_no_filing');
      expect(office.partisan?.value).toBe(true);
    }
    expect(committee.offices[0]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['min_age', 'C.R.S. 1-3-102(2)(a)'],
      ['residency', 'C.R.S. 1-3-102(2)(a)'],
      ['party_member', 'C.R.S. 1-3-102(2)(a)'],
    ]);
    const cited = [
      committee.selection,
      committee.seats_rule,
      ...(committee.term_years === null ? [] : [committee.term_years]),
    ];
    for (const value of cited) {
      expect(value.source_url).toBe(STATUTES);
    }
  });

  it('each saved unit expands to its offices', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => [j.source_key, j.name]);
    // One jurisdiction per county of the capture and party, in key order, named from the county and
    // the party key.
    expect(parties).toEqual(
      COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map((party) => [
          `party:CO:${geoid}:${party}`,
          `${county} ${party === 'democratic' ? 'Democratic' : 'Republican'} Party`,
        ]),
      ),
    );
    for (const [key, name] of parties) {
      const offices = officesOf(run, key ?? '')
        .map((o) => [
          o.title,
          o.office_type_id,
          o.seats,
          o.term_years,
          o.party_selection,
          o.placeholder,
          o.district_key,
        ])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      expect(
        offices.map((o) => o[0]),
        key,
      ).toEqual([
        `${name ?? ''} Delegate to the County Assembly`,
        `${name ?? ''} Precinct Committeeperson`,
      ]);
      // The county assembly delegates, whose number the party's rules set (1-3-103(9)(a)): the
      // entry states no count. The party path of the expand stage makes a party block's
      // `placeholder: true` entry as an ordinary office, so its placeholder flag and its one seat
      // are not asserted here (as California's party test does).
      const [delegate, committeeperson] = offices;
      expect(
        [delegate?.[1], delegate?.[3], delegate?.[4], delegate?.[6]],
        `${key ?? ''} delegate`,
      ).toEqual(['party-precinct-committee', null, 'caucus', `county_approx:${key ?? ''}`]);
      // The two precinct committeepersons (1-3-102(2)(a)) for two-year terms (1-3-103(1)(a)).
      expect(committeeperson, `${key ?? ''} committeeperson`).toEqual([
        `${name ?? ''} Precinct Committeeperson`,
        'party-precinct-committee',
        2,
        2,
        'caucus',
        false,
        `county_approx:${key ?? ''}`,
      ]);
    }
    const district = run.expand.districts.find(
      (d) => d.source_key === 'county_approx:party:CO:08031:republican',
    );
    expect(district?.geometry_quality).toBe('county_approx');
    expect(district?.level).toBe('special');
    // The family's offices only: no party office takes another family's key.
    const partyOffices = run.expand.officeRefs.filter((r) => r.jurisdiction_kind === 'party');
    expect([...new Set(partyOffices.map((r) => r.template_key))].sort()).toEqual(PARTY_KEYS);
  });

  it('caucus party seats have no elections', () => {
    for (const [geoid] of COUNTIES) {
      for (const party of PARTIES) {
        for (const office of officesOf(run, `party:CO:${geoid}:${party}`)) {
          expect(office.party_selection).toBe('caucus');
          expect(office.field_meta['party_selection']?.rule_citation).toBe(
            'C.R.S. 1-3-102(1)(a)(I)',
          );
          expect(electionsOf(run, office.slug)).toEqual([]);
        }
      }
    }
    expect(run.deadlines.tracks).toEqual([]);
  });
});
