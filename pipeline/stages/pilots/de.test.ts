// Delaware's template, the folder data/templates/de/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units, and the full-state check over every stage 1 unit the families
// saved. Every expected value below is written by hand from the fragments, the saved units, the
// cited sections and the calendars the fixtures reproduce: the state primary on the second Tuesday
// after the first Monday in September (15 Del. C. § 3101(3)), 15 September 2026 and 12 September
// 2028; the general election on the Tuesday next after the first Monday in November (Del. Const.
// art. V, § 1), 3 November 2026 and 7 November 2028; the school board election on the second
// Tuesday of May (14 Del. C. § 1072(c)), 12 May 2026, 11 May 2027, 9 May 2028 and 8 May 2029. The
// window runs from 400 days before 15 December 2026 (10 November 2025) to 1,095 days after it
// (14 December 2029). The courts family has no capture: the voters elect no judge.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { deRules } from '@citizenrun/rules/states/de';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import { appliesTo } from '../expand/offices.ts';
import type { ExpandUnit, ExpandUnitKind } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'de');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'de');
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

const STATE = 'state:DE';
const STATE_DISTRICT = 'tiger:state:10';
const KENT = 'census:124143';
const NEW_CASTLE = 'census:101811';
const SUSSEX = 'census:193140';
const WILMINGTON = 'census:161529';
const NEWARK = 'census:101815';
const CAPITAL = 'census:124213';
const POLYTECH = 'census:210141';
const PARK = 'census:144355';
const DRBA = 'census:124179';
const NCC_DEMOCRATIC = 'party:DE:10003:democratic';

type Row = [string, string, number, boolean, string];

const runs = new Map<Family, PilotRun>();
let template: StateTemplate;

beforeAll(async () => {
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
    state: 'DE',
    officeTypeIds,
    powerIds,
    rules: deRules,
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
        rules: deRules,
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
      (kind === 'general' || e.party === 'democratic'),
  );
  if (election === undefined) {
    throw new Error(`no ${kind} on ${date} for ${title}`);
  }
  return tracksOf(run, election.source_key).map((t) => [
    t.track,
    t.petition_due,
    t.closes_on,
    t.closes_time,
  ]);
}

const ELECTED_2026 = [
  '2026-09-15 primary democratic',
  '2026-09-15 primary republican',
  '2026-11-03 general',
];
const ELECTED_2028 = [
  '2028-09-12 primary democratic',
  '2028-09-12 primary republican',
  '2028-11-07 general',
];
const MAY_ELECTIONS = [
  '2026-05-12 general',
  '2027-05-11 general',
  '2028-05-09 general',
  '2029-05-08 general',
];

/** The sheriff, recorder of deeds, register of wills and clerk of the peace of a county. */
function rowOffices(county: string, geoid: string): Row[] {
  const district = `tiger:county:${geoid}`;
  return [
    [`${county} County Clerk of the Peace`, 'county-row-other', 1, false, district],
    [`${county} County Recorder of Deeds`, 'county-row-other', 1, false, district],
    [`${county} County Register of Wills`, 'county-row-other', 1, false, district],
    [`${county} County Sheriff`, 'sheriff', 1, false, district],
  ];
}

describe('Delaware, the merged template', () => {
  it('the template validates', () => {
    expect([template.state, template.name, template.rules_module]).toEqual([
      'DE',
      'Delaware',
      'de',
    ]);
    // Del. Const. art. III, §§ 2, 19 and 21 and 18 Del. C. § 301: the six statewide officers.
    expect(template.statewide.map((e) => e.key)).toHaveLength(6);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    expect(template.county_sets).toEqual([]);
    // The county governments set every county officer's pay.
    expect(template.county_pay).toBe('local');
    expect(template.party_committee.offices.map((o) => o.key)).toEqual(['county-committee-member']);
    expect(template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['county', 'county'],
      ['municipality', 'city'],
      ['school-district', 'school_district'],
      ['vocational-technical-district', 'school_district'],
    ]);
    expect(template.special_districts.map((b) => b.key)).toEqual([
      'water-and-sewer-authority',
      'tax-ditch',
      'district-library',
      'housing-authority',
      'park-district',
      'municipal-electric-company',
      'delaware-river-and-bay-authority',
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
    const exported = new Set([...deRules.schedules, ...deRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('DE')).toBe(deRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the six officers on the state's district (the legislators and members of Congress
    // are stage 2's).
    expect(
      rows(family('statewide'), STATE).filter(
        (r) => !['us-senate', 'us-house', 'state-senate', 'state-house'].includes(r[1]),
      ),
    ).toEqual([
      ['Attorney General of Delaware', 'attorney-general', 1, false, STATE_DISTRICT],
      ['Auditor of Accounts of Delaware', 'statewide-executive-other', 1, false, STATE_DISTRICT],
      ['Governor of Delaware', 'governor', 1, false, STATE_DISTRICT],
      ['Insurance Commissioner of Delaware', 'insurance-commissioner', 1, false, STATE_DISTRICT],
      ['Lieutenant Governor of Delaware', 'statewide-executive-other', 1, false, STATE_DISTRICT],
      ['State Treasurer of Delaware', 'state-treasurer', 1, false, STATE_DISTRICT],
    ]);
    // Counties: New Castle County's Executive and Council (a President at large and 12 districts,
    // 9 Del. C. §§ 1111, 1141), Sussex County's five council districts (§ 7002), and each county's
    // four row officers.
    const counties = family('counties');
    const fallback = (key: string, title: string, n: number): Row => [
      `${title}, District ${String(n)}`,
      'county-commission',
      1,
      false,
      `parent_fallback:${key}:district-${String(n)}`,
    ];
    const newCastle = 'New Castle County';
    expect(rows(counties, NEW_CASTLE)).toEqual(
      [
        [
          `${newCastle} Council President`,
          'county-commission',
          1,
          false,
          'tiger:county:10003',
        ] satisfies Row,
        [
          `${newCastle} Executive`,
          'county-executive',
          1,
          false,
          'tiger:county:10003',
        ] satisfies Row,
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) =>
          fallback(NEW_CASTLE, `${newCastle} Council Member`, n),
        ),
        ...rowOffices('New Castle', '10003'),
      ].sort(byTitle),
    );
    expect(rows(counties, SUSSEX)).toEqual(
      [
        ...[1, 2, 3, 4, 5].map((n) => fallback(SUSSEX, 'Sussex County Council Member', n)),
        ...rowOffices('Sussex', '10005'),
      ].sort(byTitle),
    );
    expect(rows(counties, KENT)).toHaveLength(11);
    // Municipal: Wilmington's mayor, council president, four at-large and eight district members
    // and treasurer; Newark, whose charter was not transcribed, takes step 3's placeholder.
    const municipal = family('municipal');
    expect(rows(municipal, WILMINGTON).map((r) => [r[0], r[1], r[2], r[3]])).toEqual([
      ['City Council member at large, Wilmington city', 'city-council', 4, false],
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => [
        `City Council member, Wilmington city District ${String(n)}`,
        'city-council',
        1,
        false,
      ]),
      ['City Treasurer, Wilmington city', 'city-officer', 1, false],
      ['Mayor, Wilmington city', 'mayor', 1, false],
      ['President of City Council, Wilmington city', 'city-council', 1, false],
    ]);
    const newark = officesOf(municipal, NEWARK);
    expect(newark.map((o) => o.placeholder)).toEqual([true]);
    // Schools: Capital's general-law board of five (14 Del. C. § 1052(a)); Polytech's board is
    // appointed by the Governor (§ 1064(a)), so no office.
    const schools = family('schools');
    expect(rows(schools, CAPITAL).map((r) => [r[0], r[1], r[2], r[3]])).toEqual([
      ['Capital School District Board of Education', 'school-board', 5, false],
    ]);
    expect(officesOf(schools, POLYTECH)).toEqual([]);
    // Special districts: the park district's seven commissioners (9 Del. C. § 712(a)); the
    // Delaware River and Bay Authority's commissioners are appointed, so no office.
    const districts = family('special-districts');
    expect(rows(districts, PARK)).toEqual([
      [
        'Park commissioner, Delaware City Community Park District',
        'special-district-other',
        7,
        false,
        `county_approx:${PARK}`,
      ],
    ]);
    expect(officesOf(districts, DRBA)).toEqual([]);
    // Party: one county committee seat per county and major party (PIPE-expand step 6).
    expect(
      officesOf(family('party'), NCC_DEMOCRATIC).map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.party_selection,
        o.district_key,
      ]),
    ).toEqual([
      [
        'New Castle County Democratic Party County Committee Member',
        'party-committee',
        1,
        'party_meeting',
        `county_approx:${NCC_DEMOCRATIC}`,
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // The Governor every fourth year from 2024 (art. III, § 5): 2028 in the window; the Attorney
    // General from 2022 (art. III, § 21): 2026.
    expect(datesOf(family('statewide'), STATE, 'Governor of Delaware')).toEqual(ELECTED_2028);
    expect(datesOf(family('statewide'), STATE, 'Attorney General of Delaware')).toEqual(
      ELECTED_2026,
    );
    // County offices in the midterm or the presidential years, at the state primary and election.
    expect(datesOf(family('counties'), NEW_CASTLE, 'New Castle County Sheriff')).toEqual(
      ELECTED_2026,
    );
    expect(datesOf(family('counties'), NEW_CASTLE, 'New Castle County Executive')).toEqual(
      ELECTED_2028,
    );
    // Wilmington in the presidential years; a charter town on step 3's placeholder has none.
    expect(datesOf(family('municipal'), WILMINGTON, 'Mayor, Wilmington city')).toEqual(
      ELECTED_2028,
    );
    // School boards every May; the park board and the party committee have no published date.
    expect(
      datesOf(family('schools'), CAPITAL, 'Capital School District Board of Education'),
    ).toEqual(MAY_ELECTIONS);
    expect(
      datesOf(
        family('special-districts'),
        PARK,
        'Park commissioner, Delaware City Community Park District',
      ),
    ).toEqual([]);
    expect(
      datesOf(
        family('party'),
        NCC_DEMOCRATIC,
        'New Castle County Democratic Party County Committee Member',
      ),
    ).toEqual([]);
  });

  it('filing tracks follow the rules on the state holidays', () => {
    // 2026: the notification of candidacy by noon on Tuesday 14 July (§ 3101(1)); the unaffiliated
    // declaration and petition by Tuesday 1 September (§ 3002(b)); the write-in declaration by
    // 20 September, a Sunday, so Monday 21 September at 4:30 p.m. (§§ 3402(c), 102).
    expect(
      tracksOn(family('statewide'), STATE, 'Attorney General of Delaware', '2026-09-15', 'primary'),
    ).toEqual([['party_primary', null, '2026-07-14', '12:00']]);
    expect(
      tracksOn(family('statewide'), STATE, 'Attorney General of Delaware', '2026-11-03', 'general'),
    ).toEqual([
      ['independent', '2026-09-01', '2026-09-01', null],
      ['write_in', null, '2026-09-21', '16:30'],
    ]);
    // 2028: the notification by noon on Tuesday 11 July; 1 September 2028 is a Friday and
    // 20 September a Wednesday, so neither moves.
    expect(
      tracksOn(family('municipal'), WILMINGTON, 'Mayor, Wilmington city', '2028-09-12', 'primary'),
    ).toEqual([['party_primary', null, '2028-07-11', '12:00']]);
    expect(
      tracksOn(family('municipal'), WILMINGTON, 'Mayor, Wilmington city', '2028-11-07', 'general'),
    ).toEqual([
      ['independent', '2028-09-01', '2028-09-01', null],
      ['write_in', null, '2028-09-20', '16:30'],
    ]);
    // The school board's notice of candidacy by 4:30 p.m. on the first Friday in March: 5 March
    // 2027 (14 Del. C. § 1075(a)(1)a.).
    expect(
      tracksOn(
        family('schools'),
        CAPITAL,
        'Capital School District Board of Education',
        '2027-05-11',
        'general',
      ).map((t) => [t[0], t[2], t[3]]),
    ).toEqual([['nonpartisan', '2027-03-05', '16:30']]);
    // A party's county committee has no election, so no filing track.
    const party = family('party');
    const committees = party.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .flatMap((j) => officesOf(party, j.source_key));
    expect(committees).toHaveLength(6);
    expect(committees.flatMap((o) => electionsOf(party, o.slug))).toEqual([]);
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

describe('Delaware, the full-state check', () => {
  it('every unit gets an office or a placeholder', async () => {
    // Every unit of stage-out/s01-base/DE as the families saved them: the three counties (the
    // counties family's capture holds all three), 57 municipalities, 19 school districts and 255
    // special districts. The state unit takes the six statewide officers above.
    const countyCapture = await loadPilotUnits(join(FIXTURE, 'counties'));
    expect(
      countyCapture.jurisdictions
        .filter((j) => j.kind === 'county')
        .map((j) => j.source_key)
        .sort(),
    ).toEqual([NEW_CASTLE, KENT, SUSSEX].sort());
    const counties: SavedUnit[] = [
      [KENT, 'Kent County'],
      [NEW_CASTLE, 'New Castle County'],
      [SUSSEX, 'Sussex County'],
    ].map(([key, name]) => ({
      key: key ?? '',
      kind: 'county',
      name: name ?? '',
      FUNCTION_NAME: null,
      POPULATION: null,
    }));
    const units = [
      ...counties,
      ...(await ndjson(join(FIXTURE, 'municipal', 'units.ndjson'))),
      ...(await ndjson(join(FIXTURE, 'schools', 'school-units.ndjson'))),
      ...(JSON.parse(
        await readFile(join(FIXTURE, 'special-districts', 'special-district-units.json'), 'utf8'),
      ) as SavedUnit[]),
    ];
    expect(units).toHaveLength(334);
    const counts: Record<string, Partial<Record<Coverage, number>>> = {};
    for (const unit of units) {
      const kind = (counts[unit.kind] ??= {});
      const placed = coverage(unit);
      kind[placed] = (kind[placed] ?? 0) + 1;
    }
    expect(counts).toEqual({
      // Each county on its own entries.
      county: { entry: 3 },
      // Wilmington, Dover, Middletown and Milford on their charter entries; the other 53 on step
      // 3's placeholder.
      city: { entry: 4, 'step 3 placeholder': 53 },
      // The 16 reorganized districts on their boards; the 3 vocational-technical boards appointed.
      school_district: { entry: 16, 'not elected': 3 },
      // The park district on its commissioners; the 254 others in the six appointed or
      // landowner-elected blocks.
      special_district: { entry: 1, 'not elected': 254 },
    });
    const uncovered = units.filter((unit) => coverage(unit) === 'uncovered');
    expect(uncovered.map((unit) => unit.name)).toEqual([]);
    // Party jurisdictions are made by step 6, not stage 1: 3 counties x 2 parties, each with its
    // committee office.
    const party = family('party').expand.jurisdictions.filter((j) => j.kind === 'party');
    expect(party).toHaveLength(6);
    for (const j of party) {
      expect(officesOf(family('party'), j.source_key), j.source_key).toHaveLength(1);
    }
  });
});
