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
import { mtRules } from '@citizenrun/rules/states/mt';
import {
  MT_MUNI_MUNICIPAL,
  MT_MUNI_NONPARTISAN,
  MT_MUNI_UNANCHORED,
  mtMunicipalPart,
} from '@citizenrun/rules/states/mt/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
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
      mayor?.partisan?.value,
      mayor?.placeholder,
    ]).toEqual([
      'mayor',
      CONSOLIDATED_EXCLUDED,
      'at_large',
      1,
      4,
      MT_MUNI_UNANCHORED,
      MT_MUNI_NONPARTISAN,
      false,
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
      { local: true },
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

// The statute pass (D-942): the merged template, the folder data/templates/mt/, expanded with the
// registered module over the same saved units. Each power below is written by hand from the
// section the fragment cites; the quote of each row is the fragment entry's own.
const MERGED = join(repoRoot(), 'data', 'templates', 'mt');
const MCA = 'https://mca.legmt.gov/bills/mca/';
const VETO = `${MCA}title_0070/chapter_0050/part_0420/section_0060/0070-0050-0420-0060.html`;
const POLICE_SUPERVISION = `${MCA}title_0070/chapter_0320/part_0410/section_0030/0070-0320-0410-0030.html`;
const ZONING = `${MCA}title_0760/chapter_0020/part_0030/section_0010/0760-0020-0030-0010.html`;
const TAX_LEVY = `${MCA}title_0070/chapter_0060/part_0400/section_0360/0070-0060-0400-0360.html`;
const ABATEMENT = `${MCA}title_0150/chapter_0240/part_0140/section_0020/0150-0240-0140-0020.html`;
const WATER_RATES = `${MCA}title_0070/chapter_0130/part_0430/section_0040/0070-0130-0430-0040.html`;
const BUILDING_CODES = `${MCA}title_0500/chapter_0600/part_0030/section_0010/0500-0600-0030-0010.html`;
const STREETS = `${MCA}title_0070/chapter_0140/part_0410/section_0010/0070-0140-0410-0010.html`;
const POLICE_ORDINANCES = `${MCA}title_0070/chapter_0320/part_0410/section_0040/0070-0320-0410-0040.html`;
const EMPLOYEES = `${MCA}title_0070/chapter_0050/part_0410/section_0100/0070-0050-0410-0100.html`;
const TERMS = `${MCA}title_0070/chapter_0040/part_0410/section_0070/0070-0040-0410-0070.html`;

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string];

const byPower = (a: PowerRow, b: PowerRow): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

/**
 * The mayor shares by the veto of an ordinance or resolution (7-5-4206(1)), the council able to
 * pass it again by two thirds, and by the charge of the police department (7-32-4103).
 */
const MAYOR_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 2, VETO],
  ['police-jail-budget', 2, POLICE_SUPERVISION],
];

/** A city or town council's powers under the general statutes (Titles 7, 15, 50 and 76). */
const COUNCIL_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, ZONING],
  ['property-tax-levy', 3, TAX_LEVY],
  ['tax-abatements', 3, ABATEMENT],
  ['water-supply-rates', 3, WATER_RATES],
  ['building-energy-codes', 2, BUILDING_CODES],
  ['local-transport-funding', 2, STREETS],
  ['police-jail-budget', 2, POLICE_ORDINANCES],
  ['public-employee-bargaining', 2, EMPLOYEES],
];

describe('Montana statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: mtRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.key === 'municipality')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return only;
  }

  function powersOf(slug: string) {
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  function powerRows(slug: string): PowerRow[] {
    return powersOf(slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? ''])
      .sort(byPower);
  }

  it('statute powers carry their quotes', () => {
    const quotes = new Map(entry('mayor').powers.map((p) => [p.power, p.quote]));
    for (const [key, title] of [
      [KALISPELL, 'Kalispell city Mayor'],
      [COLUMBIA_FALLS, 'Columbia Falls city Mayor'],
      [LIMA, 'Lima town Mayor'],
    ] as const) {
      const slug = mergedOffice(key, title).slug;
      expect(powerRows(slug), title).toEqual([...MAYOR_POWERS].sort(byPower));
      for (const row of powersOf(slug)) {
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
        expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
      }
    }
    expect(
      powersOf(mergedOffice(KALISPELL, 'Kalispell city Mayor').slug).find(
        (p) => p.power_id === 'police-jail-budget',
      )?.quote,
    ).toBe(
      'The mayor in all cities and towns or the manager in those cities operating under the commission-manager plan has charge of and supervision over the police department.',
    );
  });

  it("a placeholder council keeps its entry's powers out of the expansion", () => {
    // Every council's size is its municipality's, so the council is a placeholder (PIPE-expand
    // step 2): its entry cites the statute's powers, and its office carries none.
    expect(
      entry('city-council').powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
    ).toEqual(COUNCIL_POWERS);
    expect(entry('city-council').powers.find((p) => p.power === 'zoning-land-use')?.citation).toBe(
      'MCA 76-2-301',
    );
    const council = mergedOffice(KALISPELL, 'Kalispell city Council');
    expect(council.placeholder).toBe(true);
    expect(powersOf(council.slug)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 7-4-4107(1): "on the first Monday in January after such election".
    const rule = { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 };
    for (const key of ['mayor', 'city-council']) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        rule,
        TERMS,
        'MCA 7-4-4107(1)',
      ]);
    }
    // The councils elected at the 2025 and 2027 municipal generals, and a mayor elected in 2029,
    // begin their terms on these Mondays.
    const council = entry('city-council').term_start?.value;
    expect(council === undefined ? null : termStartDate(council, 2025)).toBe('2026-01-05');
    expect(council === undefined ? null : termStartDate(council, 2027)).toBe('2028-01-03');
    const mayor = entry('mayor').term_start?.value;
    expect(mayor === undefined ? null : termStartDate(mayor, 2029)).toBe('2030-01-07');
  });
});
