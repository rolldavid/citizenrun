// Montana's municipal family (D-950): the fragment `data/templates/mt/municipal.yaml` checked alone
// and validated, through `fragmentTemplateForTest`, with the family's rules part, and expanded over
// the captured units of Kalispell and Columbia Falls (Flathead County's most and least populous
// cities), Lima town (Beaverhead County) and Butte-Silver Bow (the consolidated city-county). Every expected
// value below is written by hand from the fragment and its cited sections (MCA 7-3-201, 7-4-4101,
// 7-4-4302, 7-4-4402), never computed by the code under test. Only this family's offices are
// asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  MT_MUNI_MUNICIPAL,
  MT_MUNI_NONPARTISAN,
  MT_MUNI_UNANCHORED,
  mtMunicipalPart,
} from '@citizenrun/rules/states/mt/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

/** Both default entries leave out the two consolidated city-county governments. */
const CONSOLIDATED_EXCLUDED = {
  name_pattern: '^(?!Anaconda-Deer Lodge County$|Butte-Silver Bow$).*$',
  population_min: null,
  population_max: null,
};

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mt', 'municipal');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const KALISPELL = 'census:190755'; // population 31,296
const COLUMBIA_FALLS = 'census:169446'; // population 5,713
const LIMA = 'census:129999'; // population 220
const BUTTE_SILVER_BOW = 'census:108124'; // the consolidated city-county

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'MT',
  holidays: (year) => ({ state: 'MT', year, holidays: federalHolidays(year) }),
  parts: [mtMunicipalPart],
});

/**
 * The part with the ids of the sections fragmentTemplateForTest stubs from the fixture template,
 * which give no contest and no track, so the stubbed sections validate; every id of the fragment
 * itself is answered by the part.
 */
function withStubIds(rules: StateRules, template: StateTemplate): StateRules {
  const own = new Set([...rules.schedules, ...rules.trackSets]);
  const named = [
    ...template.statewide,
    ...template.legislature,
    ...template.government_types.flatMap((t) => t.offices),
    ...template.special_districts.flatMap((b) => b.offices),
    ...template.party_committee.offices,
    template.federal.us_house,
    template.federal.us_senate,
  ];
  const stubSchedules = new Set(named.map((e) => e.schedule).filter((id) => !own.has(id)));
  const stubTrackSets = new Set(named.map((e) => e.track_set).filter((id) => !own.has(id)));
  return {
    ...rules,
    schedules: [...rules.schedules, ...stubSchedules],
    trackSets: [...rules.trackSets, ...stubTrackSets],
    contests: (input) => (stubSchedules.has(input.office.schedule) ? [] : rules.contests(input)),
    filingTracks: (input) =>
      stubTrackSets.has(input.office.trackSet) ? [] : rules.filingTracks(input),
    certificationDate: (input) =>
      stubSchedules.has(input.office.schedule) ? null : rules.certificationDate(input),
  };
}

let fragment: FragmentTemplate;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'mt-municipal-'));
  const templatePath = join(tmp, 'mt.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubIds(PART_RULES, fragment.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function unitOffices(key: string) {
  return officesOf(run, key)
    .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
}

function officeOf(key: string, type: string) {
  const found = officesOf(run, key).filter((o) => o.office_type_id === type);
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${type} office of ${key}`);
  }
  return only;
}

function municipalTypes() {
  return fragment.template.government_types.filter(
    (type) => type.kind === 'city' || type.kind === 'township',
  );
}

describe('Montana municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'MT' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'MT',
      officeTypeIds: reference.officeTypeIds,
      powerIds: reference.powerIds,
      rules: withStubIds(PART_RULES, fragment.template),
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      municipalTypes().flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...mtMunicipalPart.schedules, ...mtMunicipalPart.trackSets].sort(),
    );
    for (const id of named) {
      expect(id.startsWith('mt_muni_'), id).toBe(true);
    }
  });

  it('writes the municipality type only, with a mayor and the council placeholder', () => {
    // The consolidated city-county governments are municipal units in the listing; their charters
    // set their offices (the counties family's entries), so neither default entry applies to them.
    const pattern = new RegExp(CONSOLIDATED_EXCLUDED.name_pattern);
    expect(pattern.test('Kalispell city')).toBe(true);
    expect(pattern.test('Butte-Silver Bow')).toBe(false);
    expect(pattern.test('Anaconda-Deer Lodge County')).toBe(false);
    // Montana's municipalities are cities and towns (7-1-4111); no township government exists.
    expect(
      municipalTypes().map((type) => [
        type.key,
        type.kind,
        type.unit_type_codes,
        type.elected.value,
        type.offices.map((o) => o.key),
      ]),
    ).toEqual([['municipality', 'city', [2], true, ['mayor', 'city-council']]]);
    const [type] = municipalTypes();
    const [mayor, council] = type?.offices ?? [];
    // 7-3-201: one elected executive, the mayor, elected at large; 7-4-4302: a term of 4 years.
    expect([
      mayor?.office_type,
      mayor?.applies_to,
      mayor?.seats.arrangement,
      mayor?.seats.count?.value,
      mayor?.term_years?.value,
      mayor?.schedule,
      mayor?.track_set,
      mayor?.partisan,
      mayor?.placeholder,
    ]).toEqual([
      'mayor',
      CONSOLIDATED_EXCLUDED,
      'at_large',
      1,
      4,
      MT_MUNI_UNANCHORED,
      MT_MUNI_NONPARTISAN,
      null,
      undefined,
    ]);
    expect(mayor?.eligibility.map((e) => [e.kind, e.value, e.citation])).toEqual([
      ['min_age', '21', 'MCA 7-4-4301(1)(a)'],
      ['residency', 'resident of the state for at least 3 years', 'MCA 7-4-4301(1)(b)'],
      [
        'residency',
        'resident of the city or town for at least 2 years preceding the election',
        'MCA 7-4-4301(1)(c)',
      ],
      ['other', 'a citizen of the United States', 'MCA 7-4-4104(1)'],
    ]);
    // The council's size is each municipality's (7-3-113(2), 7-3-223, 7-5-4401): the body is the
    // placeholder entry of 08 section 5.6 rule 2, with its 4-year term (7-4-4402(1)) and no count.
    expect([
      council?.office_type,
      council?.applies_to,
      council?.placeholder,
      council?.seats,
      council?.body_size,
      council?.stagger,
      council?.term_years?.value,
      council?.schedule,
      council?.pay,
    ]).toEqual([
      'city-council',
      CONSOLIDATED_EXCLUDED,
      true,
      { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      null,
      [],
      4,
      MT_MUNI_MUNICIPAL,
      null,
    ]);
  });

  it('the calendar page is on a county election host', () => {
    expect(fragment.template.calendar_pages.filter((page) => page.scope === 'city')).toEqual([
      expect.objectContaining({
        url: 'https://flatheadcounty.gov/department-directory/election/candidate-filling',
        scope: 'city',
      }),
    ]);
  });
  it('each saved unit expands to its offices', () => {
    // A city or town: the mayor and the council placeholder (08 section 5.6 rule 2: one office,
    // placeholder, its size each municipality's), on the unit's place district.
    const cityOffices = (name: string, district: string) => [
      [`${name} Council`, 'city-council', 1, true, district],
      [`${name} Mayor`, 'mayor', 1, false, district],
    ];
    expect(unitOffices(KALISPELL)).toEqual(cityOffices('Kalispell city', 'tiger:place:3040075'));
    expect(unitOffices(COLUMBIA_FALLS)).toEqual(
      cityOffices('Columbia Falls city', 'tiger:place:3016600'),
    );
    expect(unitOffices(LIMA)).toEqual(cityOffices('Lima town', 'tiger:place:3043525'));
    // Butte-Silver Bow takes neither default entry (its charter governs); alone, the fragment
    // gives it PIPE-expand step 3's placeholder office of the type.
    expect(unitOffices(BUTTE_SILVER_BOW)).toEqual([
      ['Butte-Silver Bow', 'city-council', 1, true, 'tiger:concity:3011390'],
    ]);
  });

  it('the council is elected at each odd-year municipal election; the mayor has no year', () => {
    // The window runs from 2025-11-02 to 2029-12-06. The municipal general is the first Tuesday
    // after the first Monday in November of each odd year (13-1-104 (3)); the primary, if needed, the
    // Tuesday after the second Monday in September (13-1-107 (2)).
    const council = officeOf(KALISPELL, 'city-council');
    const rows = electionsOf(run, council.slug).map((e) => [
      e.election_date,
      e.kind,
      ...tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
    ]);
    // From Ch. 643, L. 2025: the declaration 105 to 90 days before the primary (13-10-201 (7)),
    // the write-in by 5 p.m. on the 90th day before the general (13-1-403 (2)(a)).
    expect(rows).toEqual([
      ['2025-11-04', 'general', ['write_in', null, '2025-08-06', '17:00']],
      ['2027-09-14', 'primary', ['nonpartisan', '2027-06-01', '2027-06-16', '17:00']],
      ['2027-11-02', 'general', ['write_in', null, '2027-08-04', '17:00']],
      ['2029-09-11', 'primary', ['nonpartisan', '2029-05-29', '2029-06-13', '17:00']],
      ['2029-11-06', 'general', ['write_in', null, '2029-08-08', '17:00']],
    ]);
    // The mayor's four-year term falls in a year each municipality's history sets (D-923).
    for (const key of [KALISPELL, COLUMBIA_FALLS, LIMA]) {
      expect(electionsOf(run, officeOf(key, 'mayor').slug)).toEqual([]);
    }
  });
});
