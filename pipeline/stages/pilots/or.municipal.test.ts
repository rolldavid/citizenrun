// Oregon's municipal family (D-950): the fragment `data/templates/or/municipal.yaml` checked alone
// and validated, through `fragmentTemplateForTest`, with the family's rules part, and expanded over
// the captured units of Portland and Gresham (Multnomah County), Lonerock (Gilliam County, the
// state's least populous city) and Lakeview (Lake County, a town). Every expected value below is
// written by hand from the fragment and its cited sections (ORS 254.035, 254.056, 221.180, 246.021,
// 249.830; HB 4024 (2024) section 17b; Portland City Charter 2-102, 3-101, 3-102, 3-105), never
// computed by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { orRules } from '@citizenrun/rules/states/or';
import {
  OR_MUNI_GENERAL,
  OR_MUNI_NONPARTISAN,
  orMunicipalPart,
} from '@citizenrun/rules/states/or/municipal';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'or', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'or', 'municipal');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

const PORTLAND = 'census:211254'; // the state's most populous city
const GRESHAM = 'census:173685';
const LONEROCK = 'census:133214'; // the least populous
const LAKEVIEW = 'census:133221'; // a town

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'OR',
  holidays: (year) => ({ state: 'OR', year, holidays: federalHolidays(year) }),
  parts: [orMunicipalPart],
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
  tmp = await mkdtemp(join(tmpdir(), 'or-municipal-'));
  const templatePath = join(tmp, 'or.yaml');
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

function electionRows(slug: string) {
  return electionsOf(run, slug).map((e) => [
    e.election_date,
    e.kind,
    ...tracksOf(run, e.source_key)
      .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
  ]);
}

describe('Oregon municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'OR' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'OR',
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
      [...orMunicipalPart.schedules, ...orMunicipalPart.trackSets].sort(),
    );
    for (const id of named) {
      expect(id.startsWith('or_muni_'), id).toBe(true);
    }
  });

  it("writes the city type only, with Portland's offices and the council placeholder", () => {
    // Oregon has no township government: every municipal unit is a city (UNIT_TYPE 2).
    expect(
      municipalTypes().map((type) => [
        type.key,
        type.kind,
        type.unit_type_codes,
        type.elected.value,
        type.elected.citation,
        type.offices.map((o) => o.key),
      ]),
    ).toEqual([
      [
        'city',
        'city',
        [2],
        true,
        'ORS 254.035(2)',
        [
          'portland-mayor',
          'portland-auditor',
          'portland-city-council',
          'eugene-mayor',
          'salem-mayor',
          'eugene-water-electric-board',
          'springfield-utility-board',
          'ashland-park-commission',
          'ashland-municipal-judge',
          'prescott-recorder',
          'prescott-treasurer',
          'ballot-verified-elected-mayor',
          'city-council',
        ],
      ],
    ]);
    const [type] = municipalTypes();
    const [mayor, auditor, council, eugeneMayor, salemMayor] = type?.offices ?? [];
    const placeholder = type?.offices.find((o) => o.key === 'city-council');
    expect([
      eugeneMayor?.applies_to?.name_pattern,
      eugeneMayor?.term_years?.value,
      eugeneMayor?.partisan?.value,
      salemMayor?.applies_to?.name_pattern,
      salemMayor?.term_years?.value,
      salemMayor?.partisan?.value,
    ]).toEqual(['^Eugene city$', 4, false, '^Salem city$', 2, false]);
    // Charter 3-101: the Mayor elected in November 2024 for four years; the Auditor for an initial
    // two years, then four; those elected take office on the January 1 following the general.
    expect([
      mayor?.applies_to?.name_pattern,
      mayor?.seats.count?.value,
      mayor?.term_years?.value,
      mayor?.stagger,
      mayor?.term_start?.value,
      mayor?.partisan?.value,
    ]).toEqual([
      '^Portland city$',
      1,
      4,
      [{ group: 'A', seats: 1, every: 4, first: 2024 }],
      { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      false,
    ]);
    expect([auditor?.office_type, auditor?.term_years?.value, auditor?.stagger]).toEqual([
      'city-officer',
      4,
      [{ group: 'A', seats: 1, every: 4, first: 2026 }],
    ]);
    // Charter 2-102: twelve Councilors, four districts of three.
    expect([
      council?.seats.arrangement,
      council?.seats.district_count?.value,
      council?.seats.per_district,
      council?.seats.label_pattern,
      council?.body_size?.value,
      council?.term_years?.value,
      council?.stagger,
    ]).toEqual(['by_district', 4, 3, 'District {n}', 12, 4, []]);
    // Every other city's council: the charter sets its size, so the placeholder entry.
    expect([
      placeholder?.applies_to,
      placeholder?.seat_count_known,
      placeholder?.seats,
      placeholder?.body_size,
      placeholder?.stagger,
      placeholder?.term_years,
      placeholder?.schedule,
      placeholder?.track_set,
      placeholder?.pay,
    ]).toEqual([
      null,
      false,
      { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      null,
      [],
      null,
      OR_MUNI_GENERAL,
      OR_MUNI_NONPARTISAN,
      { local: true },
    ]);
  });

  it('the calendar page is the Secretary of State candidate manual', () => {
    expect(fragment.template.calendar_pages.filter((page) => page.scope === 'city')).toEqual([
      expect.objectContaining({
        url: 'https://sos.oregon.gov/elections/Documents/county-city-district-candidates.pdf',
        scope: 'city',
      }),
    ]);
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(GRESHAM)).toEqual([
      ['Gresham city Council', 'city-council', 1, false, 'tiger:place:4131250'],
    ]);
    expect(unitOffices(LONEROCK)).toEqual([
      ['Lonerock city Council', 'city-council', 1, false, 'tiger:place:4143400'],
    ]);
    expect(unitOffices(LAKEVIEW)).toEqual([
      ['Lakeview town Council', 'city-council', 1, false, 'tiger:place:4140700'],
    ]);
    // Portland: its Mayor and Auditor, one three-seat office per council district on districts
    // drawn from the city (no council-district layer), and no council placeholder beside them.
    expect(unitOffices(PORTLAND)).toEqual([
      ['Portland city Auditor', 'city-officer', 1, false, 'tiger:place:4159000'],
      ...[1, 2, 3, 4].map((n) => [
        `Portland city Council, District ${String(n)}`,
        'city-council',
        3,
        false,
        `parent_fallback:${PORTLAND}:district-${String(n)}`,
      ]),
      ['Portland city Mayor', 'mayor', 1, false, 'tiger:place:4159000'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-04 to 2029-12-08. The general election is the first Tuesday
    // after the first Monday in November of each even year (ORS 254.056(1)); city candidates file
    // from the 15th day after the primary (the third Tuesday in May) to 5 p.m. on the 70th day
    // before the general (ORS 221.180(2), 246.021(1)), and from 2026 an elected incumbent by the
    // 77th day (HB 4024 (2024) section 17b).
    const y2026 = [
      '2026-11-03',
      'general',
      ['incumbent', '2026-06-03', '2026-08-18', '17:00'],
      ['nonpartisan', '2026-06-03', '2026-08-25', '17:00'],
    ];
    const y2028 = [
      '2028-11-07',
      'general',
      ['incumbent', '2028-05-31', '2028-08-22', '17:00'],
      ['nonpartisan', '2028-05-31', '2028-08-29', '17:00'],
    ];
    for (const key of [GRESHAM, LONEROCK, LAKEVIEW]) {
      expect(electionRows(officeOf(key, 'city-council').slug)).toEqual([y2026, y2028]);
    }
    // Portland's Mayor in 2028 (first 2024, every four years); its Auditor in 2026 (first 2026).
    expect(electionRows(officeOf(PORTLAND, 'mayor').slug)).toEqual([y2028]);
    expect(electionRows(officeOf(PORTLAND, 'city-officer').slug)).toEqual([
      y2026,
      [
        '2030-11-05',
        'general',
        ['incumbent', '2030-06-05', '2030-08-20', '17:00'],
        ['nonpartisan', '2030-06-05', '2030-08-27', '17:00'],
      ],
    ]);
    // A council district's four-year seats fall in the cycle its district number sets (charter
    // 3-101), which a by-district entry cannot give: no dated election.
    for (const office of officesOf(run, PORTLAND).filter(
      (o) => o.office_type_id === 'city-council',
    )) {
      expect(electionsOf(run, office.slug)).toEqual([]);
    }
  });
});

// The statute pass (D-942): the merged template, the folder data/templates/or/, expanded with the
// registered module over the same saved units. Each power below is written by hand from the
// section the fragment cites; the quote of each row is the fragment entry's own.
const MERGED = join(repoRoot(), 'data', 'templates', 'or');
const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors/';
const PLANNING = `${ORS}ors227.html`;
const BUDGET = `${ORS}ors294.html`;
const UTILITIES = `${ORS}ors221.html`;
const ENTERPRISE_ZONES = `${ORS}ors285C.html`;
const MINIMUM_WAGE = `${ORS}ors653.html`;
const BARGAINING = `${ORS}ors243.html`;
const CHARTER = 'https://www.portland.gov/charter/';

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string];

const byPower = (a: PowerRow, b: PowerRow): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

/**
 * The powers every city council holds by statute: permits and zone changes (ORS 227.170(2)), an
 * enterprise zone sponsor's exemption agreement (285C.160(1)), the minimum wage only where
 * 653.017(3) allows, and bargaining as a public employer (243.650(4)).
 */
const STATUTE_COUNCIL_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, PLANNING],
  ['tax-abatements', 2, ENTERPRISE_ZONES],
  ['local-wage-labor-standards', 2, MINIMUM_WAGE],
  ['public-employee-bargaining', 2, BARGAINING],
];

/**
 * Every other city's council: with those, the Local Budget Law's levy and appropriations
 * (294.456(1)(a)) and public utility rates subject to the Public Utility Commission (221.420(2)(c)).
 */
const COUNCIL_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, PLANNING],
  ['property-tax-levy', 2, BUDGET],
  ['police-jail-budget', 2, BUDGET],
  ['utility-rates', 2, UTILITIES],
  ['tax-abatements', 2, ENTERPRISE_ZONES],
  ['local-wage-labor-standards', 2, MINIMUM_WAGE],
  ['public-employee-bargaining', 2, BARGAINING],
];

/**
 * Portland's Council: the levy (charter 7-110) as its own budget committee (2-128), utility rates
 * (10-106), streets (2-105(a)18) and the charter's campaign contribution limits (3-305(a)).
 */
const PORTLAND_COUNCIL_POWERS: readonly PowerRow[] = [
  ...STATUTE_COUNCIL_POWERS,
  ['property-tax-levy', 3, `${CHARTER}7/1/110`],
  ['police-jail-budget', 2, `${CHARTER}2/1/128`],
  ['utility-rates', 2, `${CHARTER}10/1/106`],
  ['local-transport-funding', 2, `${CHARTER}2/1/105`],
  ['local-campaign-finance', 2, `${CHARTER}3/3/305`],
];

/**
 * Portland's Mayor is not a member of the Council (2-102): a deciding vote on a tie (2-401(e)), the
 * Chief of Police and the proposed budget (2-401(g), (h)).
 */
const PORTLAND_MAYOR_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 2, `${CHARTER}2/4/401`],
  ['police-jail-budget', 2, `${CHARTER}2/4/401`],
];

describe('Oregon statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: orRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.key === 'city')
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

  /**
   * The office's rows as [power, relevance, source] in power order, and each row's quote equal to
   * its entry's.
   */
  function expectPowers(
    jurisdictionKey: string,
    title: string,
    entryKey: string,
    expected: readonly PowerRow[],
  ): void {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    expect(powerRows(slug), title).toEqual([...expected].sort(byPower));
    const quotes = new Map(entry(entryKey).powers.map((p) => [p.power, p.quote]));
    for (const row of powersOf(slug)) {
      expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
      expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
    }
  }

  it('statute powers carry their quotes', () => {
    expectPowers(PORTLAND, 'Portland city Mayor', 'portland-mayor', PORTLAND_MAYOR_POWERS);
    expect(
      powersOf(mergedOffice(PORTLAND, 'Portland city Mayor').slug).find(
        (p) => p.power_id === 'zoning-land-use',
      )?.quote,
    ).toBe(
      'Vote on matters before the Council in case of a tie, when the Mayor casts the deciding vote.',
    );
    // Each of Portland's four district offices carries the Council's powers.
    for (let n = 1; n <= 4; n += 1) {
      expectPowers(
        PORTLAND,
        `Portland city Council, District ${String(n)}`,
        'portland-city-council',
        PORTLAND_COUNCIL_POWERS,
      );
    }
    const district1 = mergedOffice(PORTLAND, 'Portland city Council, District 1').slug;
    expect(powersOf(district1).find((p) => p.power_id === 'property-tax-levy')?.quote).toBe(
      'The Council shall, subject to applicable statutory provisions and at the time provided by law, levy upon all property not exempt from taxation, taxes for the coming fiscal year',
    );
    expect(powersOf(district1).find((p) => p.power_id === 'zoning-land-use')?.quote).toBe(
      'The city council shall prescribe one or more rules stating that all decisions made by the council on permits and zone changes will be based on factual information, including adopted comprehensive plans and land use regulations.',
    );
    // The Auditor is not a core type of the pass: its entry lists no powers.
    expect(entry('portland-auditor').powers).toEqual([]);
  });

  it("a placeholder council keeps its entry's powers out of the expansion", () => {
    // Every other city's council is the placeholder (its size each charter sets): the entry cites
    // the statutes' powers, and its office carries none (PIPE-expand step 2).
    expect(
      entry('city-council').powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
    ).toEqual(COUNCIL_POWERS);
    expect(
      entry('city-council').powers.find((p) => p.power === 'property-tax-levy')?.citation,
    ).toBe(
      'ORS 294.456(1)(a) (the amount may not exceed what the budget committee approved, 294.456(1)(c)(C))',
    );
    for (const [key, title] of [
      [GRESHAM, 'Gresham city Council'],
      [LONEROCK, 'Lonerock city Council'],
      [LAKEVIEW, 'Lakeview town Council'],
    ] as const) {
      const office = mergedOffice(key, title);
      expect(office.placeholder, title).toBe(false);
      expect(office.seat_count_known, title).toBe(false);
      expect(powersOf(office.slug).length, title).toBeGreaterThan(0);
    }
  });

  it('defaults the statutes bar are not carried', () => {
    // Rent control (ORS 91.225(2)) and a local building code (ORS 455.040(1)) are the state's: no
    // entry of the family lists them, and no office of a saved city carries them.
    const barred = ['rent-tenant-rules', 'building-energy-codes'];
    for (const key of ['portland-mayor', 'portland-city-council', 'city-council']) {
      expect(
        entry(key).powers.filter((p) => barred.includes(p.power)),
        key,
      ).toEqual([]);
    }
    for (const key of [PORTLAND, GRESHAM, LONEROCK, LAKEVIEW]) {
      for (const office of officesOf(merged, key)) {
        expect(
          powersOf(office.slug).filter((p) => barred.includes(p.power_id)),
          office.title,
        ).toEqual([]);
      }
    }
  });

  it('terms start as the law says', () => {
    // Portland charter 3-101: "those elected take office on the January 1 following the general
    // election in which they are elected".
    const rule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    for (const key of ['portland-mayor', 'portland-auditor', 'portland-city-council']) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        rule,
        `${CHARTER}3/1/101`,
        'Portland City Charter § 3-101',
      ]);
    }
    // The Auditor elected in 2026 and the Mayor elected in 2028 take office on these days.
    const auditor = entry('portland-auditor').term_start?.value;
    expect(auditor === undefined ? null : termStartDate(auditor, 2026)).toBe('2027-01-01');
    const mayor = entry('portland-mayor').term_start?.value;
    expect(mayor === undefined ? null : termStartDate(mayor, 2028)).toBe('2029-01-01');
    // General-law city councils start at the first council meeting in the year following
    // election (ORS 221.120(3): January 1 to January 31 organizational meeting window).
    const councilStart = entry('city-council').term_start;
    expect(councilStart?.value).toEqual({
      kind: 'window',
      not_before: { kind: 'fixed', month: 1, day: 1, year_offset: 1 },
      not_after: { kind: 'fixed', month: 1, day: 31, year_offset: 1 },
    });
    expect(councilStart?.citation).toBe('ORS 221.120(3)');
  });

  it('elects no township officers: Oregon has no township government', () => {
    const types = merged.template.template.government_types;
    expect(types.filter((t) => t.kind === 'township')).toEqual([]);
    const officeTypes = new Set(types.flatMap((t) => t.offices.map((o) => o.office_type)));
    expect(officeTypes.has('township-officer')).toBe(false);
    expect(officeTypes.has('township-board')).toBe(false);
  });
});
