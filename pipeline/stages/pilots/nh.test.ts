// New Hampshire's template, the folder data/templates/nh/ merged from its family fragments, expanded
// in process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units, and the full-state check over every stage 1 unit the families
// saved. Every expected value below is written by hand from the fragments, the saved units, the
// cited sections and the calendars the fixtures reproduce: the state primary on the second Tuesday
// in September (RSA 653:8), 8 September 2026, and from 2028 the second Tuesday in June (2026, 44),
// 13 June 2028; the general election on the Tuesday after the first Monday in November (RSA 653:7),
// 3 November 2026 and 7 November 2028; the town election on the second Tuesday in March
// (RSA 669:1, I), 10 March 2026, 9 March 2027, 14 March 2028 and 13 March 2029. The window runs
// from 400 days before 16 December 2026 (11 November 2025) to 1,095 days after it (15 December
// 2029). The courts family has no capture: the voters elect no judge.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { nhRules } from '@citizenrun/rules/states/nh';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import { appliesTo } from '../expand/offices.ts';
import type { ExpandUnit, ExpandUnitKind } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nh');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nh');
/** The families with a saved capture, in the family order (the courts family has none). */
const FAMILIES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'party',
] as const;
type Family = (typeof FAMILIES)[number];

const STATE = 'state:NH';
const STATE_DISTRICT = 'tiger:state:33';
const CARROLL = 'census:193707';
const COOS = 'census:169995';
const HILLSBOROUGH = 'census:130731';
const ROCKINGHAM = 'census:169997';
const BOW = 'census:170063';
const SALEM = 'census:170082';
const NASHUA = 'census:108944';
const ALTON = 'census:181136';
const OYSTER_RIVER = 'census:188409';
const LACONIA_SCHOOLS = 'census:186515';
const FREEDOM_WATER = 'census:130770';
const CARROLL_CONSERVATION = 'census:108979';
const ANDOVER_FIRE = 'census:152217';
const HILLSBOROUGH_DEMOCRATIC = 'party:NH:33011:democratic';

type Row = [string, string, number, boolean, string];

const runs = new Map<Family, PilotRun>();
let template: StateTemplate;

beforeAll(async () => {
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
    state: 'NH',
    officeTypeIds,
    powerIds,
    rules: nhRules,
    isFixture: false,
  });
  if (!result.ok) {
    throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('\n'));
  }
  template = result.template;
  for (const name of FAMILIES) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: nhRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 300_000);

function family(name: Family): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byTitle);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): string[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

function tracksOn(
  run: PilotRun,
  jurisdictionKey: string,
  title: string,
  date: string,
  kind: 'primary' | 'general',
) {
  const office = officeByTitle(run, jurisdictionKey, title);
  const election = electionsOf(run, office.slug).find(
    (e) =>
      e.election_date === date &&
      e.kind === kind &&
      (kind === 'general' || e.party === 'republican'),
  );
  if (election === undefined) {
    throw new Error(`no ${kind} on ${date} for ${title}`);
  }
  return tracksOf(run, election.source_key).map((t) => [
    t.track,
    t.opens_on,
    t.petition_due,
    t.closes_on,
    t.closes_time,
  ]);
}

const ELECTED_2026 = [
  '2026-09-08 primary democratic',
  '2026-09-08 primary republican',
  '2026-11-03 general',
];
const ELECTED_2028 = [
  '2028-06-13 primary democratic',
  '2028-06-13 primary republican',
  '2028-11-07 general',
];
const MARCH_ELECTIONS = [
  '2026-03-10 general',
  '2027-03-09 general',
  '2028-03-14 general',
  '2029-03-13 general',
];

/** A county's five officers of RSA 653:1, V, on the county's own district. */
function countyOfficers(county: string, geoid: string): Row[] {
  const district = `tiger:county:${geoid}`;
  return [
    [`${county} County Attorney`, 'district-attorney', 1, false, district],
    [`${county} County Register of Deeds`, 'county-row-other', 1, false, district],
    [`${county} County Register of Probate`, 'county-row-other', 1, false, district],
    [`${county} County Sheriff`, 'sheriff', 1, false, district],
    [`${county} County Treasurer`, 'county-treasurer', 1, false, district],
  ];
}

/** The six town officers RSA 669:15 and 31:22 make elective in every town, plus RSA 202-A:6 library trustees for towns with municipal libraries. */
function townOffices(name: string, key: string): Row[] {
  const district = `tiger:cousub:${key}`;
  return [
    [`Library trustee, ${name}`, 'township-officer', 1, false, district],
    [`Selectman, ${name}`, 'township-board', 3, false, district],
    [`Supervisor of the checklist, ${name}`, 'township-officer', 3, false, district],
    [`Town clerk, ${name}`, 'township-officer', 1, false, district],
    [`Town moderator, ${name}`, 'township-officer', 1, false, district],
    [`Town treasurer, ${name}`, 'township-officer', 1, false, district],
    [`Trustee of trust funds, ${name}`, 'township-officer', 3, false, district],
  ];
}

describe('New Hampshire, the merged template', () => {
  it('the template validates', () => {
    expect([template.state, template.name, template.rules_module]).toEqual([
      'NH',
      'New Hampshire',
      'nh',
    ]);
    // RSA 653:1, I: the Governor; the Executive Council's five entries are held (family record).
    expect(template.statewide.map((e) => e.key)).toEqual(['governor']);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    expect(template.county_sets).toEqual([]);
    // County conventions set pay under RSA 23:7. RSA 548:17 fixes the register of probate salary.
    expect(template.county_pay).toBe('mixed');
    expect(template.party_committee.offices.map((o) => o.key)).toEqual(['county-committee-member']);
    expect(template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['county', 'county'],
      ['city', 'city'],
      ['town', 'township'],
      ['school-district', 'school_district'],
    ]);
    expect(template.special_districts.map((b) => b.key)).toEqual([
      'village-fire-district',
      'village-water-district',
      'conservation-district',
      'village-district',
      'housing-authority',
      'cooperative-alliance-for-seacoast-transportation',
      'greater-derry-salem-cooperative-alliance-for-regional-transportation',
      'village-district-or-precinct',
      'village-district-or-precinct-2',
    ]);
    // Each id an entry names is one the module exports, and each id the module exports is named.
    const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
      entries.flatMap((e) => [e.schedule, e.track_set]);
    const named = new Set([
      ...ids(template.government_types.flatMap((t) => t.offices)),
      ...ids(template.statewide),
      ...ids(template.legislature),
      ...ids(Object.values(template.federal)),
      ...ids(template.special_districts.flatMap((b) => b.offices)),
      ...ids(template.party_committee.offices),
    ]);
    const exported = new Set([...nhRules.schedules, ...nhRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('NH')).toBe(nhRules);
  });

  it("the merged template expands each family's unit", async () => {
    // Statewide: the Governor on the state's district (RSA 653:1, I); the legislators and members of
    // Congress are stage 2's refs: 24 Senate and 164 House districts, 2 U.S. House districts and the
    // two Senate seats.
    expect(
      rows(family('statewide'), STATE).filter(
        (r) => !['us-senate', 'us-house', 'state-senate', 'state-house'].includes(r[1]),
      ),
    ).toEqual([['Governor of New Hampshire', 'governor', 1, false, STATE_DISTRICT]]);
    const refs = (await loadPilotUnits(join(FIXTURE, 'statewide'))).knownRefs;
    expect(
      ['state-senate', 'state-house', 'us-house', 'us-senate'].map(
        (type) => refs.filter((ref) => ref.office_type_id === type).length,
      ),
    ).toEqual([24, 164, 2, 2]);
    // Counties: Hillsborough's three commissioners by district (RSA 653:1, VI(a); RSA 662:4) and
    // Carroll's, each elected by all the county's voters (VI(b)); each county's five officers.
    const counties = family('counties');
    expect(rows(counties, HILLSBOROUGH)).toEqual(
      [
        ...[1, 2, 3].map((n): Row => [
          `Hillsborough County Commissioner, District ${String(n)}`,
          'county-commission',
          1,
          false,
          `parent_fallback:${HILLSBOROUGH}:district-${String(n)}`,
        ]),
        ...countyOfficers('Hillsborough', '33011'),
      ].sort(byTitle),
    );
    expect(rows(counties, CARROLL)).toEqual(
      [
        ...[1, 2, 3].map((n): Row => [
          `Carroll County Commissioner, District ${String(n)}`,
          'county-commission',
          1,
          false,
          'tiger:county:33003',
        ]),
        ...countyOfficers('Carroll', '33003'),
      ].sort(byTitle),
    );
    // Municipal: Bow on the default (three selectmen and the town officers, RSA 41:8-e, 669:15);
    // Salem's charter body of nine Town Councilors; Nashua, whose charter no entry reads, on step
    // 3's placeholder.
    const municipal = family('municipal');
    expect(rows(municipal, BOW)).toEqual(townOffices('Bow town', '3301306500').sort(byTitle));
    expect(
      rows(municipal, SALEM)
        .filter((r) => r[1] === 'township-board')
        .map((r) => [r[0], r[2], r[3]]),
    ).toEqual([['Town Councilor, Salem town', 9, false]]);
    expect(officesOf(municipal, NASHUA).map((o) => [o.office_type_id, o.placeholder])).toEqual([
      ['city-council', true],
    ]);
    // Schools: Alton's board of three (RSA 671:4); Oyster River's seven (its Policy BB); Laconia's
    // board on the city entry's placeholder (its charter sets it).
    const schools = family('schools');
    expect(rows(schools, ALTON).map((r) => [r[0], r[1], r[2], r[3]])).toEqual([
      ['Alton School District School Board', 'school-board', 3, false],
    ]);
    expect(rows(schools, OYSTER_RIVER).map((r) => [r[0], r[2], r[3]])).toEqual([
      ['Oyster River Cooperative School District School Board', 7, false],
    ]);
    expect(rows(schools, LACONIA_SCHOOLS).map((r) => [r[0], r[2], r[3]])).toEqual([
      ['Laconia School District Board of Education', 1, true],
    ]);
    // Special districts: a village water precinct's moderator, clerk, three commissioners and
    // treasurer (RSA 670:2); a conservation district's supervisors are appointed (RSA 432:13), so
    // no office; a fire district not named a village district or precinct takes step 3's
    // placeholder.
    const districts = family('special-districts');
    const area = `county_approx:${FREEDOM_WATER}`;
    expect(rows(districts, FREEDOM_WATER)).toEqual([
      ['Clerk, Freedom Village Water Precinct', 'special-district-other', 1, false, area],
      ['Commissioner, Freedom Village Water Precinct', 'water-district-board', 3, false, area],
      ['Moderator, Freedom Village Water Precinct', 'special-district-other', 1, false, area],
      ['Treasurer, Freedom Village Water Precinct', 'special-district-other', 1, false, area],
    ]);
    expect(officesOf(districts, CARROLL_CONSERVATION)).toEqual([]);
    expect(rows(districts, ANDOVER_FIRE)).toEqual([
      [
        'Andover Fire District Board',
        'fire-district-board',
        1,
        false,
        `county_approx:${ANDOVER_FIRE}`,
      ],
    ]);
    // Party: one county committee office per county and party, chosen at the convention
    // (RSA 667:22), its size the convention's (a placeholder).
    expect(
      officesOf(family('party'), HILLSBOROUGH_DEMOCRATIC).map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.party_selection,
        o.placeholder,
        o.district_key,
      ]),
    ).toEqual([
      [
        'Hillsborough County Democratic Party County Committee Member',
        'party-committee',
        1,
        'party_meeting',
        true,
        `county_approx:${HILLSBOROUGH_DEMOCRATIC}`,
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // The Governor every two years (RSA 653:1), the primary in June from 2028.
    expect(datesOf(family('statewide'), STATE, 'Governor of New Hampshire')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    // Two-year county officers; Rockingham's sheriff for four years from 2022 (RSA 653:1, V);
    // Coos's second commissioner district in 2028 only (RSA 653:1, VI(i)).
    const counties = family('counties');
    expect(datesOf(counties, HILLSBOROUGH, 'Hillsborough County Sheriff')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    expect(datesOf(counties, ROCKINGHAM, 'Rockingham County Sheriff')).toEqual([
      ...ELECTED_2026,
      '2030-06-11 primary democratic',
      '2030-06-11 primary republican',
      '2030-11-05 general',
    ]);
    expect(datesOf(counties, COOS, 'Coos County Commissioner, District 2')).toEqual(ELECTED_2028);
    // One selectman and one councilor at each March town election (RSA 41:8; Salem's charter).
    expect(datesOf(family('municipal'), BOW, 'Selectman, Bow town')).toEqual(MARCH_ELECTIONS);
    expect(datesOf(family('municipal'), SALEM, 'Town Councilor, Salem town')).toEqual(
      MARCH_ELECTIONS,
    );
    // School boards at the town election (RSA 40:13, VII; 671:22).
    expect(datesOf(family('schools'), ALTON, 'Alton School District School Board')).toEqual(
      MARCH_ELECTIONS,
    );
    // A village district meets on its own day (RSA 670:1), a party chooses its committee at
    // convention: no date.
    expect(
      datesOf(
        family('special-districts'),
        FREEDOM_WATER,
        'Commissioner, Freedom Village Water Precinct',
      ),
    ).toEqual([]);
    expect(
      datesOf(
        family('party'),
        HILLSBOROUGH_DEMOCRATIC,
        'Hillsborough County Democratic Party County Committee Member',
      ),
    ).toEqual([]);
  });

  it('filing tracks follow the rules on the state holidays', () => {
    // 2026: declarations of candidacy and of intent from Wednesday 3 June to 5 p.m. on Friday
    // 12 June (RSA 655:14, 655:14-a, 652:20); both offices’ nomination papers to the supervisors
    // by Wednesday 5 August (RSA 655:41, I); a county officer's papers to the Secretary of State by
    // Wednesday 2 September (RSA 655:43, I).
    const statewide = family('statewide');
    expect(
      tracksOn(statewide, STATE, 'Governor of New Hampshire', '2026-09-08', 'primary'),
    ).toEqual([['party_primary', '2026-06-03', null, '2026-06-12', '17:00']]);
    expect(
      tracksOn(statewide, STATE, 'Governor of New Hampshire', '2026-11-03', 'general'),
    ).toEqual([['independent', '2026-06-03', '2026-08-05', '2026-06-12', '17:00']]);
    expect(
      tracksOn(
        family('counties'),
        HILLSBOROUGH,
        'Hillsborough County Sheriff',
        '2026-11-03',
        'general',
      ).map((t) => [t[0], t[1], t[2], t[3]]),
    ).toEqual([['independent', '2026-06-03', '2026-08-05', '2026-06-12']]);
    // 2028: the first Friday in March (3 March) to the Friday of the following week (10 March),
    // RSA 655:14 from 1 January 2028.
    expect(
      tracksOn(
        family('counties'),
        HILLSBOROUGH,
        'Hillsborough County Sheriff',
        '2028-06-13',
        'primary',
      ).map((t) => [t[0], t[1], t[3]]),
    ).toEqual([['party_primary', '2028-03-03', '2028-03-10']]);
    expect(
      tracksOn(
        family('counties'),
        HILLSBOROUGH,
        'Hillsborough County Sheriff',
        '2028-11-07',
        'general',
      ),
    ).toEqual([['independent', '2028-03-03', '2028-05-12', '2028-03-10', '17:00']]);
    // 2027 town election: declarations from the seventh Wednesday before it (20 January) to the
    // Friday of the following week (29 January), before 5 o'clock (RSA 669:19, 671:19, 652:20).
    expect(
      tracksOn(family('municipal'), SALEM, 'Town Councilor, Salem town', '2027-03-09', 'general'),
    ).toEqual([['nonpartisan', '2027-01-20', null, '2027-01-29', '17:00']]);
    expect(
      tracksOn(
        family('schools'),
        ALTON,
        'Alton School District School Board',
        '2027-03-09',
        'general',
      ),
    ).toEqual([['nonpartisan', '2027-01-20', null, '2027-01-29', '17:00']]);
    // Towns whose ballot vs. floor status is unverified show the RSA 669:19 dates with
    // ask-the-town-clerk guidance (RSA 669:11, 669:19, 669:54).
    expect(
      tracksOn(family('municipal'), BOW, 'Selectman, Bow town', '2027-03-09', 'general'),
    ).toEqual([['nonpartisan', '2027-01-20', null, '2027-01-29', '17:00']]);
  });

  it('every capture passes the expansion checks', () => {
    expect(runs.size).toBe(FAMILIES.length);
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

type SavedUnit = {
  readonly key: string;
  readonly kind: ExpandUnitKind;
  readonly name: string;
  readonly UNIT_TYPE?: string | null;
  readonly FUNCTION_NAME: string | null;
  readonly SCHOOL_LEVEL_DESCRIPTION?: string | null;
  readonly POPULATION: number | null;
};

function expandUnit(unit: SavedUnit): ExpandUnit {
  const code = /^(\d+)/.exec(unit.UNIT_TYPE ?? '')?.[1];
  return {
    key: unit.key,
    kind: unit.kind,
    name: unit.name,
    population: unit.POPULATION,
    censusActive: true,
    timezone: null,
    unitTypeCode: code === undefined ? null : Number(code),
    functionName: unit.FUNCTION_NAME,
    schoolLevel: unit.SCHOOL_LEVEL_DESCRIPTION ?? null,
    countyGeoid: null,
    placeGeoid: null,
    ownDistrictKey: `county_approx:${unit.key}`,
    exactViaKeys: [],
  };
}

type Coverage = 'entry' | 'placeholder entry' | 'step 3 placeholder' | 'not elected' | 'uncovered';

/** How expansion places a unit: on an entry, a `placeholder: true` entry, step 3, or nowhere. */
function coverage(unit: SavedUnit): Coverage {
  const match = matchUnit(expandUnit(unit), template);
  if (match.kind === 'special_district') {
    const block = template.special_districts[match.index];
    if (block === undefined) {
      return 'uncovered';
    }
    if (!block.elected.value) {
      return 'not elected';
    }
    return block.offices.length > 0 ? 'entry' : 'step 3 placeholder';
  }
  if (match.kind === 'none') {
    // A special district no block classifies gets PIPE-expand step 3's placeholder office.
    return unit.kind === 'special_district' ? 'step 3 placeholder' : 'uncovered';
  }
  const type = template.government_types[match.index];
  if (type === undefined) {
    return 'uncovered';
  }
  if (!type.elected.value) {
    return 'not elected';
  }
  const applying = type.offices.filter((entry, j) =>
    appliesTo(
      entry,
      `government_types.${String(match.index)}.offices.${String(j)}`,
      unit.name,
      unit.POPULATION,
    ),
  );
  if (applying.some((entry) => entry.placeholder !== true)) {
    return 'entry';
  }
  // A type with no applying entry gives each unit PIPE-expand step 3's placeholder office.
  return applying.length > 0 ? 'placeholder entry' : 'step 3 placeholder';
}

async function ndjson(path: string): Promise<SavedUnit[]> {
  return (await readFile(path, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as SavedUnit);
}

async function json(path: string): Promise<SavedUnit[]> {
  return JSON.parse(await readFile(path, 'utf8')) as SavedUnit[];
}

/** The ten counties of stage 1 (`stage-out/s01-base/NH`), as the counties family's record lists them. */
const COUNTIES: readonly (readonly [string, string])[] = [
  ['census:130730', 'Belknap County'],
  [CARROLL, 'Carroll County'],
  ['census:169994', 'Cheshire County'],
  [COOS, 'Coos County'],
  ['census:108941', 'Grafton County'],
  [HILLSBOROUGH, 'Hillsborough County'],
  ['census:169996', 'Merrimack County'],
  [ROCKINGHAM, 'Rockingham County'],
  ['census:202147', 'Strafford County'],
  ['census:204916', 'Sullivan County'],
];

describe('New Hampshire, the full-state check', () => {
  it('every unit gets an office or a placeholder', async () => {
    // Every unit of stage-out/s01-base/NH as the families saved them: the ten counties (the
    // counties family's capture holds four of them), 13 cities and 221 towns, 177 school districts
    // and 121 special districts. The state unit takes the Governor above.
    const countyCapture = await loadPilotUnits(join(FIXTURE, 'counties'));
    expect(
      countyCapture.jurisdictions
        .filter((j) => j.kind === 'county')
        .map((j) => j.source_key)
        .sort(),
    ).toEqual([CARROLL, COOS, HILLSBOROUGH, ROCKINGHAM].sort());
    const counties: SavedUnit[] = COUNTIES.map(([key, name]) => ({
      key,
      kind: 'county',
      name,
      FUNCTION_NAME: null,
      POPULATION: null,
    }));
    const units = [
      ...counties,
      ...(await json(join(FIXTURE, 'municipal', 'units.json'))),
      ...(await ndjson(join(FIXTURE, 'schools', 'school-units.ndjson'))),
      ...(await json(join(FIXTURE, 'special-districts', 'special-district-units.json'))),
    ];
    expect(units).toHaveLength(542);
    const counts: Record<string, Partial<Record<Coverage, number>>> = {};
    for (const unit of units) {
      const kind = (counts[unit.kind] ??= {});
      const placed = coverage(unit);
      kind[placed] = (kind[placed] ?? 0) + 1;
    }
    expect(counts).toEqual({
      // Each county on its officers' and its commissioners' entries.
      county: { entry: 10 },
      // Manchester and Concord on their charter entries; the other eleven on step 3's placeholder.
      city: { entry: 2, 'step 3 placeholder': 11 },
      // Every town on the default or its cited entries.
      township: { entry: 221 },
      // 132 boards of three and Oyster River's; 42 on the cooperative, city and interstate
      // placeholder entries; Coos County School District and Pasquaney on step 3's placeholder.
      school_district: { entry: 133, 'placeholder entry': 42, 'step 3 placeholder': 2 },
      // 83 village districts and precincts on their entries; 33 appointed boards (10 conservation
      // districts, 21 housing authorities, COAST and CART); 5 no block classifies.
      special_district: { entry: 83, 'not elected': 33, 'step 3 placeholder': 5 },
    });
    const uncovered = units.filter((unit) => coverage(unit) === 'uncovered');
    expect(uncovered.map((unit) => unit.name)).toEqual([]);
    // Party jurisdictions are made by step 6, not stage 1: the capture's 2 counties x 2 parties,
    // each with its committee office (10 x 2 = 20 over the state).
    const party = family('party').expand.jurisdictions.filter((j) => j.kind === 'party');
    expect(party).toHaveLength(4);
    for (const j of party) {
      expect(officesOf(family('party'), j.source_key), j.source_key).toHaveLength(1);
    }
  });
});

describe('New Hampshire statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed (statewide, counties,
  // municipal, schools and special districts wrote values; courts and party changed only their
  // comments, and their cases read the absences those comments state), each reading on the merged
  // expansion over that family's saved units the rows the family wrote, worked by hand from its
  // fragment and the section it quotes. An entry with a `powers` list replaces its type's defaults;
  // an entry with none keeps them, unquoted (PIPE-data-relevance).
  const RSA = (path: string) => `https://gc.nh.gov/rsa/html/${path}`;
  const MANCHESTER = 'census:170001';
  const CONCORD = 'census:204917';
  const CONCORD_CHARTER = 'https://www.concordnh.gov/DocumentCenter/View/103';
  type PowerRow = [string, number, string | null, string | null];

  /** The office's power rows as the expansion writes them: [power, relevance, quote, source_url]. */
  function powersOf(name: Family, key: string, title: string): PowerRow[] {
    const run = family(name);
    const slug = officeByTitle(run, key, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** The rows without their quotes: [power, relevance, source_url]. */
  function cited(name: Family, key: string, title: string) {
    return powersOf(name, key, title).map((r) => [r[0], r[1], r[3]]);
  }

  it('statewide: the Governor appoints and approves, the General Court elects the officers', () => {
    // RSA 490-F:7, III; 400-A:3; 273:1; 100-A:14, I; 6:8, I; 21-N:10, III; 14:9; 363:3.
    expect(cited('statewide', STATE, 'Governor of New Hampshire')).toEqual([
      ['bail-and-sentencing', 1, RSA('LI/490-F/490-F-mrg.htm')],
      ['insurance-rate-review', 1, RSA('XXXVII/400-A/400-A-3.htm')],
      ['labor-law-enforcement', 1, RSA('XXIII/273/273-1.htm')],
      ['pension-investment', 1, RSA('VI/100-A/100-A-14.htm')],
      ['public-fund-investment', 2, RSA('I/6/6-mrg.htm')],
      ['state-education-policy', 1, RSA('I/21-N/21-N-10.htm')],
      ['state-legislation', 2, RSA('I/14/14-mrg.htm')],
      ['utility-rates', 1, RSA('XXXIV/363/363-mrg.htm')],
    ]);
    expect(
      powersOf('statewide', STATE, 'Governor of New Hampshire').find(
        (r) => r[0] === 'public-fund-investment',
      )?.[2],
    ).toBe(
      'All funds over which the state has exclusive control, aside from such sums of money as the treasurer may deem necessary to hold or deposit for meeting current expenses, shall be invested by the treasurer, with the approval of the governor and council',
    );
    // RSA 14:8 quotes the two defaults; RSA 14:2-b's organizational convening elects the
    // secretary of state and the state treasurer. Both chambers carry the same four rows.
    for (const chamber of template.legislature) {
      expect(chamber.powers.map((p) => [p.power, p.relevance, p.citation])).toEqual([
        ['state-legislation', 2, 'RSA 14:8'],
        ['state-health-law', 2, 'RSA 14:8'],
        ['election-administration', 1, 'RSA 14:2-b'],
        ['public-fund-investment', 1, 'RSA 14:2-b'],
      ]);
      // RSA 655:29 (age, domicile, felony) with RSA 655:7 or 655:8 (remaining an inhabitant).
      expect(chamber.eligibility.map((e) => e.kind)).toEqual([
        'min_age',
        'residency',
        'residency',
        'other',
      ]);
      expect(chamber.job_restrictions.map((j) => j.kind)).toEqual(['outside_employment_ban']);
    }
    expect(template.legislature.map((c) => c.eligibility[2]?.citation)).toEqual([
      'RSA 655:7 (N.H. Const. pt. 2, art. 29)',
      'RSA 655:8 (N.H. Const. pt. 2, art. 14)',
    ]);
    // N.H. Const. pt. II, art. 42: Thursday following the first Wednesday after the first Tuesday
    // of January (on or after January 3); elected in 2026, in office on 7 January 2027.
    const govStart = template.statewide[0]?.term_start ?? null;
    expect(govStart?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 3,
      weekday: 'thu',
      year_offset: 1,
    });
    expect(govStart?.citation).toBe('N.H. Const. pt. II, art. 42');
    expect(govStart === null ? null : termStartDate(govStart.value, 2026)).toBe('2027-01-07');
  });

  it("counties: the convention's budget leaves the commissioners a share, and Coos zones", () => {
    // RSA 24:14, II, 30-B:6, I, 273-A:1, II, and for a county with unincorporated places 28:7-b.
    const commission = (county: string) => [
      ['police-jail-budget', 2, RSA('II/30-B/30-B-mrg.htm')],
      ['property-tax-levy', 2, RSA('II/24/24-mrg.htm')],
      ['public-employee-bargaining', 2, RSA('XXIII/273-A/273-A-1.htm')],
      ...(county === 'Coos' ? [['zoning-land-use', 2, RSA('II/28/28-mrg.htm')]] : []),
    ];
    expect(cited('counties', COOS, 'Coos County Commissioner, District 1')).toEqual(
      commission('Coos'),
    );
    expect(cited('counties', HILLSBOROUGH, 'Hillsborough County Commissioner, District 1')).toEqual(
      commission('Hillsborough'),
    );
    // RSA 24:13-c, VII: Hillsborough's budget falls back on the commissioners' after September 1.
    expect(
      powersOf('counties', HILLSBOROUGH, 'Hillsborough County Commissioner, District 1').find(
        (r) => r[0] === 'property-tax-levy',
      )?.[2],
    ).toBe(
      'If the county convention does not adopt its annual budget by September 1 the budget as proposed by the county commissioners shall take effect.',
    );
    // RSA 104:6, I; 7:34; 29:1, IV: each officer's default at 2.
    expect(cited('counties', COOS, 'Coos County Sheriff')).toEqual([
      ['jail-and-patrol', 2, RSA('VII/104/104-mrg.htm')],
    ]);
    expect(cited('counties', COOS, 'Coos County Attorney')).toEqual([
      ['charging-decisions', 2, RSA('I/7/7-mrg.htm')],
    ]);
    expect(cited('counties', COOS, 'Coos County Treasurer')).toEqual([
      ['public-fund-investment', 2, RSA('II/29/29-mrg.htm')],
    ]);
    // The registers' duties match no id, and their type has no default.
    expect(powersOf('counties', COOS, 'Coos County Register of Deeds')).toEqual([]);
    // RSA 653:10: first Wednesday after the first Tuesday in January (on or after January 2).
    const county = template.government_types.find((t) => t.kind === 'county');
    expect(county?.offices.every((o) => o.term_start !== null)).toBe(true);
    expect(county?.offices[0]?.term_start?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'wed',
      year_offset: 1,
    });
  });

  it("municipal: the select board sets the investment policy, Concord's term starts in January", () => {
    // RSA 41:9, VII: the selectmen's investment policy.
    expect(cited('municipal', BOW, 'Selectman, Bow town')).toEqual([
      ['public-fund-investment', 2, RSA('III/41/41-9.htm')],
    ]);
    // RSA 654:25 in the supervisors' own words; RSA 31:25 the trustees' own policy, each at 3.
    expect(powersOf('municipal', BOW, 'Supervisor of the checklist, Bow town')).toEqual([
      [
        'election-administration',
        3,
        'the supervisors of the checklist shall compile and correct the checklist.',
        RSA('LXIII/654/654-25.htm'),
      ],
    ]);
    expect(cited('municipal', BOW, 'Trustee of trust funds, Bow town')).toEqual([
      ['public-fund-investment', 3, RSA('III/31/31-25.htm')],
    ]);
    // Manchester's Mayor: zoning and building code (RSA 672:8, I(c)), police (47:13), bargaining.
    expect(cited('municipal', MANCHESTER, 'Mayor, Manchester city')).toEqual([
      ['building-energy-codes', 2, RSA('XII/155-A/155-A-mrg.htm')],
      ['police-jail-budget', 2, RSA('III/47/47-mrg.htm')],
      ['public-employee-bargaining', 2, RSA('XXIII/273-A/273-A-1.htm')],
      ['zoning-land-use', 2, RSA('LXIV/674/674-mrg.htm')],
    ]);
    // Concord Charter § 10: the council regulates campaign reporting by ordinance.
    expect(
      cited('municipal', CONCORD, 'Mayor, Concord city').filter((r) => r[2] === CONCORD_CHARTER),
    ).toEqual([
      ['local-campaign-finance', 3, CONCORD_CHARTER],
      ['property-tax-levy', 2, CONCORD_CHARTER],
    ]);
    // Charter § 11: the officers elected in November 2027 take office on 1 January 2028.
    const city = template.government_types.find((t) => t.kind === 'city');
    const concord = city?.offices.find((o) => o.key === 'concord-mayor')?.term_start?.value;
    expect(concord === undefined ? null : termStartDate(concord, 2027)).toBe('2028-01-01');
  });

  it('schools: the board governs, shares the levy and the bargaining, and the district pays it', () => {
    // RSA 198:4, 273-A:1, II, 189:1-a, II; RSA 195:5 and 195:12 for a cooperative board.
    expect(cited('schools', ALTON, 'Alton School District School Board')).toEqual([
      ['property-tax-levy', 2, RSA('XV/198/198-mrg.htm')],
      ['public-employee-bargaining', 2, RSA('XXIII/273-A/273-A-1.htm')],
      ['school-governance', 3, RSA('XV/189/189-mrg.htm')],
    ]);
    expect(
      cited('schools', OYSTER_RIVER, 'Oyster River Cooperative School District School Board'),
    ).toEqual([
      ['property-tax-levy', 2, RSA('XV/195/195-mrg.htm')],
      ['public-employee-bargaining', 2, RSA('XXIII/273-A/273-A-1.htm')],
      ['school-governance', 3, RSA('XV/195/195-mrg.htm')],
    ]);
    // A placeholder office takes no powers.
    expect(
      powersOf('schools', LACONIA_SCHOOLS, 'Laconia School District Board of Education'),
    ).toEqual([]);
    // RSA 194:10: the district meeting sets the salaries, so the pay is local and no column is set.
    const district = template.government_types.find((t) => t.kind === 'school_district');
    expect(district?.offices.find((o) => o.key === 'school-board')?.pay).toEqual({ local: true });
    const alton = officeByTitle(family('schools'), ALTON, 'Alton School District School Board');
    expect([alton.pay_kind, alton.pay_amount_cents, alton.pay_max_cents]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("special districts: a water precinct's commissioners set its rates and sit on its recount", () => {
    // RSA 38:28 (the governing body, RSA 21:48), 670:11, and 41:9, VII held by RSA 52:8.
    const precinct = 'Freedom Village Water Precinct';
    expect(cited('special-districts', FREEDOM_WATER, `Commissioner, ${precinct}`)).toEqual([
      ['election-administration', 2, RSA('LXIII/670/670-mrg.htm')],
      ['public-fund-investment', 2, RSA('III/41/41-mrg.htm')],
      ['water-supply-rates', 3, RSA('III/38/38-mrg.htm')],
    ]);
    // RSA 41:29, IV: the treasurer invests under the commissioners' policy.
    expect(powersOf('special-districts', FREEDOM_WATER, `Treasurer, ${precinct}`)).toEqual([
      [
        'public-fund-investment',
        2,
        'Whenever the town treasurer has in custody an excess of funds which are not immediately needed for the purpose of expenditure, the town treasurer shall invest the same in accordance with the investment policy adopted by the selectmen under RSA 41:9, VII.',
        RSA('III/41/41-mrg.htm'),
      ],
    ]);
    expect(cited('special-districts', FREEDOM_WATER, `Moderator, ${precinct}`)).toEqual([
      ['election-administration', 2, RSA('LXIII/670/670-mrg.htm')],
    ]);
    // Andover Fire District takes the unsized village-district-or-precinct board, with no power rows.
    expect(powersOf('special-districts', ANDOVER_FIRE, 'Andover Fire District Board')).toEqual([]);
    // RSA 670:2: an officer assumes office on election and qualification, no calendar day.
    const offices = template.special_districts.flatMap((b) => b.offices);
    expect(offices.filter((o) => o.term_start !== null).map((o) => o.key)).toEqual([]);
  });

  it('courts: no judge is elected and none stands for retention', () => {
    // RSA 490:1, 491:1, 490-F:3 and 455-A:1 appoint every justice; RSA 493:2 vacates at 70.
    const courtTypes = new Set(['state-appellate-judge', 'trial-judge', 'justice-of-the-peace']);
    for (const name of FAMILIES) {
      const run = family(name);
      expect(run.expand.offices.filter((o) => courtTypes.has(o.office_type_id))).toEqual([]);
      expect(run.expand.elections.filter((e) => e.kind === 'retention')).toEqual([]);
    }
    expect(template.statewide.filter((o) => courtTypes.has(o.office_type))).toEqual([]);
    expect(template.county_sets.filter((s) => s.id.startsWith('court-'))).toEqual([]);
  });

  it('party: Title LXIII gives a county committee member no term start and no qualification', () => {
    // RSA 667:21, I and 667:22: the convention chooses the committee for 2 years.
    const [member] = template.party_committee.offices;
    expect([member?.term_start, member?.eligibility, member?.job_restrictions]).toEqual([
      null,
      [],
      [],
    ]);
    const office = officeByTitle(
      family('party'),
      HILLSBOROUGH_DEMOCRATIC,
      'Hillsborough County Democratic Party County Committee Member',
    );
    expect([office.term_years, office.party_selection]).toEqual([2, 'party_meeting']);
  });
});
