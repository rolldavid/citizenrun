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
import { termStartDate } from '../../templates/term-start.ts';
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
        // 15 Del. C. § 3113: a convention "may" choose, and no section says that one does.
        null,
        `county_approx:${NCC_DEMOCRATIC}`,
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // The Governor every fourth year from 2024 (art. III, § 5): 2028 in the window; the Attorney
    // General from 2022 (art. III, § 21): 2026.
    expect(datesOf(family('statewide'), STATE, 'Governor of Delaware')).toEqual(ELECTED_2028);
    const elected2030 = [
      '2030-09-10 primary democratic',
      '2030-09-10 primary republican',
      '2030-11-05 general',
    ];
    expect(datesOf(family('statewide'), STATE, 'Attorney General of Delaware')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    // County offices in the midterm or the presidential years, at the state primary and election.
    expect(datesOf(family('counties'), NEW_CASTLE, 'New Castle County Sheriff')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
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

describe('Delaware statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed (statewide, counties,
  // municipal, schools and special districts wrote values; courts and party changed only their
  // comments, and their cases read the absences those comments state), each reading on the merged
  // expansion over that family's saved units the rows the family wrote, worked by hand from its
  // fragment and the section it quotes. An entry with a `powers` list replaces its type's defaults;
  // an entry with none keeps them, unquoted (PIPE-data-relevance).
  const CODE = (path: string) => `https://delcode.delaware.gov/${path}/index.html`;
  const ARTICLE = (n: string) =>
    `https://delcode.delaware.gov/constitution/constitution-${n}.shtml`;
  const MIDDLETOWN = 'census:194930';
  const DOVER = 'census:207645';
  const MIDDLETOWN_CHARTER = 'https://charters.delaware.gov/middletown.html';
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

  it('statewide: the Governor appoints, the Treasurer invests by the Board, the Senate confirms', () => {
    // Art. III, § 18(a); art. IV, § 3(a); 26 Del. C. § 103(a); 14 Del. C. § 104(a)(1);
    // 29 Del. C. §§ 2716(b), 8308(e)(2).
    expect(cited('statewide', STATE, 'Governor of Delaware')).toEqual([
      ['bail-and-sentencing', 1, ARTICLE('05')],
      ['pension-investment', 1, CODE('title29/c083/sc01')],
      ['public-fund-investment', 1, CODE('title29/c027')],
      ['state-education-policy', 1, CODE('title14/c001/sc01')],
      ['state-legislation', 2, ARTICLE('04')],
      ['utility-rates', 1, CODE('title26/c001/sc01')],
    ]);
    // § 2716(e)(1): the Board sets the policies, so 2, not the default 3; the pension default is
    // not carried (the Board of Pension Trustees invests, § 8308).
    const treasurer = powersOf('statewide', STATE, 'State Treasurer of Delaware');
    expect(treasurer.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['public-fund-investment', 2, CODE('title29/c027')],
    ]);
    expect(treasurer[0]?.[2]).toBe(
      'The investment of money belonging to the State shall be made by the State Treasurer in accordance with policies established by the Board and subject to the terms, conditions and other matters, including the designation of permissible investments relating to the investment of the money belonging to the State, except for money deposited in any state pension fund or funds of the State Deferred Compensation Program.',
    );
    // 18 Del. C. § 2507: the Commissioner alone disapproves a filing, so 3, not the default 2.
    expect(cited('statewide', STATE, 'Insurance Commissioner of Delaware')).toEqual([
      ['insurance-rate-review', 3, CODE('title18/c025')],
    ]);
    // 29 Del. C. § 2505(c) and 19 Del. C. § 1102A(l).
    expect(cited('statewide', STATE, 'Attorney General of Delaware')).toEqual([
      ['charging-decisions', 3, CODE('title29/c025/sc01')],
      ['labor-law-enforcement', 2, CODE('title19/c011')],
    ]);
    // 29 Del. C. § 2906(a): biennial audits of state agency financial transactions.
    expect(powersOf('statewide', STATE, 'Auditor of Accounts of Delaware')).toEqual([
      [
        'public-fund-investment',
        2,
        'The Auditor shall conduct audits of all the financial transactions of all state agencies. To the extent possible, the Auditor shall conduct the audits at least once every 2 years.',
        CODE('title29/c029'),
      ],
    ]);
    // Art. IV, § 3(a): the Senate confirms the judges; art. II, § 21 bars both chambers' members.
    const [senate, house] = template.legislature;
    expect(senate?.powers.map((p) => [p.power, p.relevance, p.citation])).toEqual([
      ['state-legislation', 2, 'Del. Const. art. II, § 1'],
      ['state-health-law', 2, 'Del. Const. art. II, § 1'],
      ['bail-and-sentencing', 1, 'Del. Const. art. IV, § 3(a)'],
    ]);
    expect(house?.powers.map((p) => [p.power, p.relevance, p.citation])).toEqual([
      ['state-legislation', 2, 'Del. Const. art. II, § 1'],
      ['state-health-law', 2, 'Del. Const. art. II, § 1'],
    ]);
    for (const chamber of [senate, house]) {
      expect(chamber?.eligibility.map((e) => e.kind)).toEqual([
        'min_age',
        'residency',
        'residency',
        'other',
      ]);
      expect(chamber?.eligibility[3]?.citation).toBe('Del. Const. art. II, § 21');
    }
  });

  it("counties: Kent's Levy Court fixes the rate, the sheriff attends the courts under 10 Del. C. § 2104(a)", () => {
    // 9 Del. C. §§ 4901(a), 4110(b)(1), 4122, 4125(a) and 16 Del. C. § 7601: five rows in place of
    // the county-commission defaults.
    const kent = 'Kent County Levy Court Commissioner, At-Large';
    expect(cited('counties', KENT, kent)).toEqual([
      ['assessment-appeals', 1, CODE('title9/c041/sc02')],
      ['building-energy-codes', 2, CODE('title16/c076')],
      ['property-tax-levy', 3, CODE('title9/c041/sc02')],
      ['public-fund-investment', 2, CODE('title9/c041/sc02')],
      ['zoning-land-use', 3, CODE('title9/c049/sc01')],
    ]);
    expect(powersOf('counties', KENT, kent).find((r) => r[0] === 'property-tax-levy')?.[2]).toBe(
      'This grant of power includes the power to: (1) Fix a tax rate upon the assessed valuation of all real property in Kent County, subject to assessment by the County;',
    );
    // 10 Del. C. § 2104(a): attending the courts of law and equity replaces the sheriff default.
    expect(powersOf('counties', KENT, 'Kent County Sheriff')).toEqual([
      [
        'jail-and-patrol',
        2,
        'The sheriff of each county, in person or by a deputy, shall attend the several courts of law and equity during every term thereof in the sheriff’s county.',
        CODE('title10/c021'),
      ],
    ]);
    // Art. III, § 24: a sheriff elected on 3 November 2026 begins on Tuesday 5 January 2027.
    const county = template.government_types.find((t) => t.kind === 'county');
    const sheriff = county?.offices.find((o) => o.key === 'kent-county-sheriff')?.term_start?.value;
    expect(sheriff === undefined ? null : termStartDate(sheriff, 2026)).toBe('2027-01-05');
  });

  it("municipal: Middletown's council holds the charter's powers, Dover's term starts in May", () => {
    // 22 Del. C. § 301 and Middletown Charter §§ 3, 5, 10, 11, 13, 14.
    expect(cited('municipal', MIDDLETOWN, 'Town Council member, Middletown town')).toEqual([
      ['building-energy-codes', 3, MIDDLETOWN_CHARTER],
      ['local-transport-funding', 3, MIDDLETOWN_CHARTER],
      ['property-tax-levy', 3, MIDDLETOWN_CHARTER],
      ['public-employee-bargaining', 3, MIDDLETOWN_CHARTER],
      ['public-power-governance', 3, MIDDLETOWN_CHARTER],
      ['tax-abatements', 3, MIDDLETOWN_CHARTER],
      ['water-supply-rates', 3, MIDDLETOWN_CHARTER],
      ['zoning-land-use', 3, CODE('title22/c003/sc01')],
    ]);
    // § 7: the mayor approves or vetoes the ordinances, so zoning at 2 and no other row.
    expect(cited('municipal', MIDDLETOWN, 'Mayor, Middletown town')).toEqual([
      ['zoning-land-use', 2, MIDDLETOWN_CHARTER],
    ]);
    expect(officeByTitle(family('municipal'), DOVER, 'Mayor, Dover city').office_type_id).toBe(
      'mayor',
    );
    // Dover Charter § 9: the officers elected in April 2027 take office on Monday 10 May 2027.
    const city = template.government_types.find((t) => t.kind === 'city');
    const dover = city?.offices.find((o) => o.key === 'dover-mayor')?.term_start?.value;
    expect(dover === undefined ? null : termStartDate(dover, 2027)).toBe('2027-05-10');
  });

  it('schools: the board shares the levy and the bargaining and serves without pay', () => {
    // 14 Del. C. § 1043 (the wave's), § 1903(a) and § 4002(f), (q); no abatement row (§ 1917(a)).
    const board = 'Capital School District Board of Education';
    expect(cited('schools', CAPITAL, board)).toEqual([
      ['property-tax-levy', 2, CODE('title14/c019/sc01')],
      ['public-employee-bargaining', 2, CODE('title14/c040')],
      ['school-governance', 3, CODE('title14/c010/sc03')],
    ]);
    // § 1046: no compensation.
    const office = officeByTitle(family('schools'), CAPITAL, board);
    expect([
      office.pay_kind,
      office.pay_amount_cents,
      office.pay_period,
      office.pay_max_cents,
      office.pay_max_period,
    ]).toEqual(['none', 0, 'year', null, null]);
  });

  it("special districts: the park board is the district's corporate authority", () => {
    // 9 Del. C. §§ 750(a), 747, 771(a), each at 3 (§ 740); the type has no default.
    const title = 'Park commissioner, Delaware City Community Park District';
    expect(cited('special-districts', PARK, title)).toEqual([
      ['property-tax-levy', 3, CODE('title9/c007/sc04')],
      ['public-employee-bargaining', 3, CODE('title9/c007/sc03')],
      ['public-fund-investment', 3, CODE('title9/c007/sc06')],
    ]);
    // § 740: without compensation; chapter 7 fixes no day a term begins.
    const office = officeByTitle(family('special-districts'), PARK, title);
    expect([office.pay_kind, office.pay_amount_cents, office.pay_max_cents]).toEqual([
      'none',
      0,
      null,
    ]);
    const park = template.special_districts.find((b) => b.key === 'park-district');
    expect(park?.offices[0]?.term_start).toBeNull();
  });

  it('courts: no judge is elected and none stands for retention', () => {
    // Del. Const. art. IV, § 3(a): every judge is appointed with the Senate's consent.
    const courtTypes = new Set(['state-appellate-judge', 'trial-judge', 'justice-of-the-peace']);
    for (const name of FAMILIES) {
      const run = family(name);
      expect(run.expand.offices.filter((o) => courtTypes.has(o.office_type_id))).toEqual([]);
      expect(run.expand.elections.filter((e) => e.kind === 'retention')).toEqual([]);
    }
    expect(template.statewide.filter((o) => courtTypes.has(o.office_type))).toEqual([]);
  });

  it('party: Title 15 gives a county committee member no term start and no qualification', () => {
    // § 101(9) leaves the committee to the party; §§ 204, 217 and 301(d) qualify other offices.
    const [member] = template.party_committee.offices;
    expect([
      member?.term_start,
      member?.term_years,
      member?.eligibility,
      member?.job_restrictions,
    ]).toEqual([null, null, [], []]);
    const office = officeByTitle(
      family('party'),
      NCC_DEMOCRATIC,
      'New Castle County Democratic Party County Committee Member',
    );
    expect(office.term_years).toBeNull();
  });
});
