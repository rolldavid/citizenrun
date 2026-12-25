// New Hampshire's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over
// the captured rows of Carroll County (33003), Coos County (33007), Hillsborough County (33011) and
// Rockingham County (33015), with the counties part composed alone on the federal holiday list.
// Every expected value is written by hand from the fragment, the cited sections and the capture's
// listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  composeStateRules,
  federalHolidays,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
} from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nhRules } from '@citizenrun/rules/states/nh';
import {
  NH_COUNTY_BIENNIAL,
  NH_COUNTY_COMMISSION,
  NH_COUNTY_FOUR_YEAR,
  NH_COUNTY_PARTISAN,
  nhCountiesPart,
} from '@citizenrun/rules/states/nh/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nh', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nh', 'counties');

const CARROLL = 'census:193707';
const COOS = 'census:169995';
const HILLSBOROUGH = 'census:130731';
const ROCKINGHAM = 'census:169997';
const CAPTURED = [CARROLL, COOS, HILLSBOROUGH, ROCKINGHAM];

/** The state's ten county units, as stage 1 names them (the family record's full-state check). */
const NH_COUNTIES = [
  'Belknap County',
  'Carroll County',
  'Cheshire County',
  'Coos County',
  'Grafton County',
  'Hillsborough County',
  'Merrimack County',
  'Rockingham County',
  'Strafford County',
  'Sullivan County',
];

const federal = (year: number) => ({ state: 'NH', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no New Hampshire part exports yet. A test-only part declares those ids, and only
 * those, with no contests, so the merged template validates while every id of this fragment must
 * be one the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !nhCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !nhCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'NH', holidays: federal, parts: [nhCountiesPart, stubs] });
}

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'nh-counties-'));
  const templatePath = join(tmp, 'nh.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean, string | null];

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

/** The county's offices as [title, office type, seats, placeholder, district key], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byTitle);
}

/** The five officers of RSA 653:1, V, each elected at large in its county. */
function officers(county: string, geoid: string): Row[] {
  const district = `tiger:county:${geoid}`;
  return [
    [`${county} County Attorney`, 'district-attorney', 1, false, district],
    [`${county} County Register of Deeds`, 'county-row-other', 1, false, district],
    [`${county} County Register of Probate`, 'county-row-other', 1, false, district],
    [`${county} County Sheriff`, 'sheriff', 1, false, district],
    [`${county} County Treasurer`, 'county-treasurer', 1, false, district],
  ];
}

/** Three commissioners elected by the voters of their own districts (parent fallback districts). */
function districtCommissioners(county: string, key: string): Row[] {
  return [1, 2, 3].map((n): Row => [
    `${county} County Commissioner, District ${String(n)}`,
    'county-commission',
    1,
    false,
    `parent_fallback:${key}:district-${String(n)}`,
  ]);
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function elected(primary: string, general: string): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// RSA 653:7 and 653:8: the window from 400 days before 16 December 2026 to 1,095 days after it
// holds the 2026 and 2028 elections; from 2028 the primary is on the second Tuesday in June.
const ELECTED_2026 = elected('2026-09-08', '2026-11-03');
const ELECTED_2028 = elected('2028-06-13', '2028-11-07');

describe('New Hampshire counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'NH' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'NH',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    expect(offices).toHaveLength(41);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [NH_COUNTY_BIENNIAL, NH_COUNTY_COMMISSION, NH_COUNTY_FOUR_YEAR].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([NH_COUNTY_PARTISAN]);
    // County conventions set pay under RSA 23:7. RSA 548:17 fixes the register of probate salary.
    expect(template.county_pay).toBe('mixed');
    expect(nhCountiesPart.countyPay).toBeUndefined();
    expect(template.county_sets).toEqual([]);
    expect(offices.every((o) => o.district === null && o.partisan?.value === true)).toBe(true);
    // The commissioners of the eight rotating counties serve four or two years by turn (RSA
    // 653:1, VI), so their entries carry no single term.
    expect(offices.filter((o) => o.term_years === null).map((o) => o.schedule)).toEqual(
      Array<string>(24).fill(NH_COUNTY_COMMISSION),
    );
  });

  it('county officers per county', () => {
    const rows = (key: string) =>
      countyOffices(key).filter((row) => row[1] !== 'county-commission');
    expect(rows(CARROLL)).toEqual(officers('Carroll', '33003'));
    expect(rows(COOS)).toEqual(officers('Coos', '33007'));
    expect(rows(HILLSBOROUGH)).toEqual(officers('Hillsborough', '33011'));
    expect(rows(ROCKINGHAM)).toEqual(officers('Rockingham', '33015'));
  });

  it('commissioners by district fall back to the county', () => {
    const rows = (key: string) =>
      countyOffices(key).filter((row) => row[1] === 'county-commission');
    // RSA 653:1, VI(a), (g), (i): elected by the voters of each district of RSA 662:4.
    expect(rows(HILLSBOROUGH)).toEqual(districtCommissioners('Hillsborough', HILLSBOROUGH));
    expect(rows(COOS)).toEqual(districtCommissioners('Coos', COOS));
    expect(rows(ROCKINGHAM)).toEqual(districtCommissioners('Rockingham', ROCKINGHAM));
    // RSA 653:1, VI(b): Carroll's commissioner of each district is elected by all its voters.
    expect(rows(CARROLL)).toEqual(
      [1, 2, 3].map((n): Row => [
        `Carroll County Commissioner, District ${String(n)}`,
        'county-commission',
        1,
        false,
        'tiger:county:33003',
      ]),
    );
  });

  it('elections follow the schedules', () => {
    // Two-year officers and Hillsborough's commissioners: 2026 and 2028.
    for (const title of [
      'Hillsborough County Sheriff',
      'Hillsborough County Attorney',
      'Carroll County Register of Probate',
      'Hillsborough County Commissioner, District 2',
    ]) {
      const key = title.startsWith('Carroll') ? CARROLL : HILLSBOROUGH;
      expect(electionDates(key, title), title).toEqual([...ELECTED_2026, ...ELECTED_2028]);
    }
    // RSA 653:1, V: Rockingham's officers were elected for four years in 2026, Coos's in 2024.
    const elected2030 = [
      ['2030-06-11', 'primary', 'democratic'],
      ['2030-06-11', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    expect(electionDates(ROCKINGHAM, 'Rockingham County Sheriff')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(electionDates(COOS, 'Coos County Treasurer')).toEqual(ELECTED_2028);
    // RSA 653:1, VI(i): Coos elected districts 1 and 3 in 2026 and elects 1 and 2 in 2028.
    expect(electionDates(COOS, 'Coos County Commissioner, District 1')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    expect(electionDates(COOS, 'Coos County Commissioner, District 2')).toEqual(ELECTED_2028);
    expect(electionDates(COOS, 'Coos County Commissioner, District 3')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    // RSA 653:1, VI(b): Carroll elected districts 2 and 3 in 2026 and elects 1 and 3 in 2028.
    expect(electionDates(CARROLL, 'Carroll County Commissioner, District 1')).toEqual(ELECTED_2028);
    expect(electionDates(CARROLL, 'Carroll County Commissioner, District 3')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    // RSA 653:1, VI(g): Rockingham elected districts 1 and 3 in 2026 and elects 1 and 2 in 2028.
    expect(electionDates(ROCKINGHAM, 'Rockingham County Commissioner, District 2')).toEqual(
      ELECTED_2028,
    );
  });

  it('party and independent filers have their own deadlines', () => {
    const sheriff = officeByTitle(HILLSBOROUGH, 'Hillsborough County Sheriff');
    const elections = electionsOf(run, sheriff.slug);
    const closes = (kind: string, date: string) => {
      const election = elections.find(
        (e) =>
          e.kind === kind &&
          e.election_date === date &&
          (kind === 'general' || e.party === 'republican'),
      );
      return tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.petition_due,
      ]);
    };
    // The 2026 calendar: June 3 - 12, nomination papers to supervisors by August 5.
    expect(closes('primary', '2026-09-08')).toEqual([
      ['party_primary', '2026-06-03', '2026-06-12', null],
    ]);
    expect(closes('general', '2026-11-03')).toEqual([
      ['independent', '2026-06-03', '2026-06-12', '2026-08-05'],
    ]);
    // 2028: the first Friday in March and the Friday of the following week (RSA 655:14 from
    // January 1, 2028); nomination papers to supervisors on the Friday five weeks before.
    expect(closes('primary', '2028-06-13')).toEqual([
      ['party_primary', '2028-03-03', '2028-03-10', null],
    ]);
    expect(closes('general', '2028-11-07')).toEqual([
      ['independent', '2028-03-03', '2028-03-10', '2028-05-12'],
    ]);
  });

  it('limits the statutory salary to registers of probate, including the two county-specific entries', () => {
    for (const key of CAPTURED) {
      const offices = officesOf(run, key);
      const probate = offices.filter((office) => office.title.endsWith(' Register of Probate'));
      expect(probate).toHaveLength(1);
      for (const office of offices) {
        if (office === probate[0]) {
          expect(office).toMatchObject({
            pay_kind: 'salary',
            pay_amount_cents: 10_000,
            pay_period: 'year',
            pay_annual_cents: 10_000,
          });
          expect(office.field_meta['pay_annual_cents']).toMatchObject({
            source_url: 'https://gc.nh.gov/rsa/html/LVI/548/548-mrg.htm',
            rule_citation: 'RSA 548:17',
          });
        } else {
          expect(office.pay_annual_cents, office.title).toBeNull();
        }
      }
    }
  });

  it('every county unit gets an office', () => {
    // The captured counties: offices and no placeholder.
    for (const key of CAPTURED) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
    // The family's share of the full-state check: each of the state's ten counties matches the
    // five officers and its commissioners (one by-district entry or three district entries).
    const offices = template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    for (const name of NH_COUNTIES) {
      const matching = offices.filter((o) =>
        new RegExp(o.applies_to?.name_pattern ?? '').test(name),
      );
      const commissioners = matching.filter((o) => o.office_type === 'county-commission');
      expect(matching.length - commissioners.length, name).toBe(5);
      const expected = name === 'Hillsborough County' || name === 'Strafford County' ? 1 : 3;
      expect(commissioners.length, name).toBe(expected);
    }
  });
});

const rsa = (path: string) => `https://gc.nh.gov/rsa/html/${path}`;

/** A power row as [power id, relevance, source_url, citation]. */
type PowerRow = [string, number, string, string];

// RSA 24:14, II; Hillsborough and Rockingham by RSA 24:13-c, VII ("Notwithstanding any other law").
const BUDGET: PowerRow = ['property-tax-levy', 2, rsa('II/24/24-mrg.htm'), 'RSA 24:14, II'];
const BUDGET_HR: PowerRow = ['property-tax-levy', 2, rsa('II/24/24-mrg.htm'), 'RSA 24:13-c, VII'];
const CORRECTIONS: PowerRow = [
  'police-jail-budget',
  2,
  rsa('II/30-B/30-B-mrg.htm'),
  'RSA 30-B:6, I',
];
const BARGAINING: PowerRow = [
  'public-employee-bargaining',
  2,
  rsa('XXIII/273-A/273-A-1.htm'),
  'RSA 273-A:1, II',
];
// RSA 28:7-b: only the counties whose districts in RSA 662:4 hold an unincorporated place.
const UNORGANIZED_ZONING: PowerRow = ['zoning-land-use', 2, rsa('II/28/28-mrg.htm'), 'RSA 28:7-b'];

const COMMISSION = [BUDGET, CORRECTIONS, BARGAINING];
const COMMISSION_HR = [BUDGET_HR, CORRECTIONS, BARGAINING];
const COMMISSION_UNORGANIZED = [...COMMISSION, UNORGANIZED_ZONING];

const SHERIFF: PowerRow[] = [['jail-and-patrol', 2, rsa('VII/104/104-mrg.htm'), 'RSA 104:6, I']];
const COUNTY_ATTORNEY: PowerRow[] = [['charging-decisions', 2, rsa('I/7/7-mrg.htm'), 'RSA 7:34']];
const TREASURER: PowerRow[] = [
  ['public-fund-investment', 2, rsa('II/29/29-mrg.htm'), 'RSA 29:1, IV'],
];

describe('New Hampshire statute pass, county', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'nh');
  let mergedTemplate: StateTemplate;
  let merged: PilotRun;

  beforeAll(async () => {
    mergedTemplate = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(MERGED), 'data/templates/nh'),
    );
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: nhRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function countyEntries(): OfficeEntry[] {
    return mergedTemplate.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
  }

  function mergedEntry(key: string): OfficeEntry {
    const found = countyEntries().filter((o) => o.key === key);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  /** The merged template's entry behind one office of the run. */
  function entryOf(unit: string, title: string): OfficeEntry {
    const slug = mergedOffice(unit, title).slug;
    const ref = merged.expand.officeRefs.find((r) => r.slug === slug);
    return mergedEntry(ref?.template_key ?? '');
  }

  function powerRows(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  const rowsOf = (entry: OfficeEntry) =>
    entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.citation]);

  // The expansion orders an office's rows by power id, not by the entry's order.
  const byPower = <T extends readonly unknown[]>(a: T, b: T) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  it('statute powers carry their quotes', () => {
    const expected: [string, string, readonly PowerRow[]][] = [
      [HILLSBOROUGH, 'Hillsborough County Commissioner, District 2', COMMISSION_HR],
      [ROCKINGHAM, 'Rockingham County Commissioner, District 2', COMMISSION_HR],
      [CARROLL, 'Carroll County Commissioner, District 1', COMMISSION_UNORGANIZED],
      [COOS, 'Coos County Commissioner, District 3', COMMISSION_UNORGANIZED],
      [HILLSBOROUGH, 'Hillsborough County Sheriff', SHERIFF],
      [ROCKINGHAM, 'Rockingham County Sheriff', SHERIFF],
      [COOS, 'Coos County Attorney', COUNTY_ATTORNEY],
      [HILLSBOROUGH, 'Hillsborough County Attorney', COUNTY_ATTORNEY],
      [CARROLL, 'Carroll County Treasurer', TREASURER],
      [ROCKINGHAM, 'Rockingham County Treasurer', TREASURER],
    ];
    for (const [unit, title, powers] of expected) {
      const entry = entryOf(unit, title);
      expect(rowsOf(entry), title).toEqual(powers);
      const rows = powerRows(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.source_url]),
        title,
      ).toEqual(powers.map(([id, relevance, url]) => [id, relevance, url]).sort(byPower));
      // Each row carries its entry's own quote and page.
      expect(
        rows.map((r) => [r.power_id, r.quote, r.source_url]),
        title,
      ).toEqual(entry.powers.map((p) => [p.power, p.quote, p.source_url]).sort(byPower));
    }
    expect(
      powerRows(HILLSBOROUGH, 'Hillsborough County Commissioner, District 1').find(
        (r) => r.power_id === 'property-tax-levy',
      )?.quote,
    ).toBe(
      'If the county convention does not adopt its annual budget by September 1 the budget as proposed by the county commissioners shall take effect.',
    );
    expect(
      powerRows(COOS, 'Coos County Attorney').find((r) => r.power_id === 'charging-decisions')
        ?.quote,
    ).toBe(
      "The county attorney of each county shall be under the direction of the attorney general, and, in the absence of the latter, he or she shall perform all the duties of the attorney general's office for the county.",
    );
    // Every county's commissioners carry their own county's list, and every officer entry its
    // office's list.
    const lists: [string, number, readonly PowerRow[]][] = [
      ['^Belknap County$', 3, COMMISSION],
      ['^Carroll County$', 3, COMMISSION_UNORGANIZED],
      ['^Cheshire County$', 3, COMMISSION],
      ['^Coos County$', 3, COMMISSION_UNORGANIZED],
      ['^Grafton County$', 3, COMMISSION_UNORGANIZED],
      ['^Hillsborough County$', 1, COMMISSION_HR],
      ['^Merrimack County$', 3, COMMISSION],
      ['^Rockingham County$', 3, COMMISSION_HR],
      ['^Strafford County$', 1, COMMISSION],
      ['^Sullivan County$', 3, COMMISSION],
    ];
    const bodies = countyEntries().filter((o) => o.office_type === 'county-commission');
    for (const [pattern, count, powers] of lists) {
      const own = bodies.filter((o) => o.applies_to?.name_pattern === pattern);
      expect(own, pattern).toHaveLength(count);
      for (const entry of own) {
        expect(rowsOf(entry), entry.key).toEqual(powers);
      }
    }
    expect(bodies).toHaveLength(26);
    for (const [type, powers] of [
      ['sheriff', SHERIFF],
      ['district-attorney', COUNTY_ATTORNEY],
      ['county-treasurer', TREASURER],
    ] as const) {
      const own = countyEntries().filter((o) => o.office_type === type);
      expect(own, type).toHaveLength(3);
      for (const entry of own) {
        expect(rowsOf(entry), entry.key).toEqual(powers);
      }
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // A commission default that no section of RSA 23, 24, 28 or 30-B grants the commissioners
    // is not carried; zoning only where the county holds an unincorporated place (RSA 28:7-b).
    const dropped = [
      'building-energy-codes',
      'tax-abatements',
      'local-wage-labor-standards',
      'public-health-programs',
      'local-transport-funding',
    ];
    for (const [unit, title, extra] of [
      [HILLSBOROUGH, 'Hillsborough County Commissioner, District 3', ['zoning-land-use']],
      [ROCKINGHAM, 'Rockingham County Commissioner, District 1', ['zoning-land-use']],
      [CARROLL, 'Carroll County Commissioner, District 2', []],
      [COOS, 'Coos County Commissioner, District 1', []],
    ] as const) {
      const ids = powerRows(unit, title).map((r) => r.power_id);
      for (const id of [...dropped, ...extra]) {
        expect(defaults.get('county-commission')?.has(id), id).toBe(true);
        expect(ids, `${title} ${id}`).not.toContain(id);
      }
      expect(
        powerRows(unit, title).every((r) => r.quote !== null),
        title,
      ).toBe(true);
    }
    // The sheriff's default (relevance 3) gives way to the statute's row: the county department
    // of corrections is the commissioners' (RSA 30-B:3, I), so the sheriff holds law enforcement
    // only beside the other police.
    expect(defaults.get('sheriff')?.get('jail-and-patrol')).toBe(3);
    expect(powerRows(COOS, 'Coos County Sheriff').map((r) => [r.power_id, r.relevance])).toEqual([
      ['jail-and-patrol', 2],
    ]);
    // The registers have no national default and no power id names their duties, so no rows.
    expect(defaults.get('county-row-other')).toBeUndefined();
    for (const [unit, title] of [
      [CARROLL, 'Carroll County Register of Deeds'],
      [CARROLL, 'Carroll County Register of Probate'],
      [ROCKINGHAM, 'Rockingham County Register of Deeds'],
    ] as const) {
      expect(entryOf(unit, title).powers, title).toEqual([]);
      expect(powerRows(unit, title), title).toEqual([]);
    }
  });

  it('county terms start on the first Wednesday after the first Tuesday in January', () => {
    // RSA 653:10: county officers-elect assume office "on the first Wednesday after the first
    // Tuesday in January" (on or after January 2: 2027-01-06 and 2031-01-08).
    const statutory = (year: number) => firstWeekdayAfter(nthWeekdayOfMonth(year, 1, 2, 1), 3);
    expect(statutory(2027)).toBe('2027-01-06');
    expect(statutory(2027)).toBe(nthWeekdayOfMonth(2027, 1, 3, 1));
    expect(statutory(2031)).toBe('2031-01-08');
    expect(statutory(2031)).not.toBe(nthWeekdayOfMonth(2031, 1, 3, 1));
    expect(countyEntries()).toHaveLength(41);
    const wedAfterFirstTue = {
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'wed',
      year_offset: 1,
    };
    for (const entry of countyEntries()) {
      expect(entry.term_start?.value, entry.key).toEqual(wedAfterFirstTue);
      expect(entry.term_start?.citation, entry.key).toBe('RSA 653:10');
    }
  });
});
