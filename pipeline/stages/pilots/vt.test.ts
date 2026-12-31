// Vermont's template, the folder data/templates/vt/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units, and the full-state check over the families' compact unit lists.
// Every expected value below is written by hand from the fragments, the captures' listing rows, the
// cited sections and the calendars the fixtures reproduce: the primary on the second Tuesday in
// August (17 V.S.A. § 2351), 11 August 2026 and 8 August 2028; the general on the first Tuesday
// after the first Monday in November (§ 2103(15)), 3 November 2026 and 7 November 2028; town
// meeting on the first Tuesday of March (§ 2640(a)), 3 March 2026, 2 March 2027, 7 March 2028 and
// 6 March 2029. The window runs from 400 days before 15 December 2026 (10 November 2025) to 1,095
// days after it (14 December 2029).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { vtRules } from '@citizenrun/rules/states/vt';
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
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'vt');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'vt');
const FAMILIES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Family = (typeof FAMILIES)[number];

const STATE = 'state:VT';
const STATE_DISTRICT = 'tiger:state:50';
const CHITTENDEN_COUNTY = 'census:135927';
const BRATTLEBORO_TOWN = 'census:194169';
const JAMAICA_TOWN = 'census:176652';
const WINOOSKI_CITY = 'census:176548';
const HARTFORD_SCHOOLS = 'census:183337';
const BURLINGTON_SCHOOLS = 'census:118907';
const BUELS_GORE_SCHOOLS = 'census:213573';
const ALGIERS_FIRE = 'census:220249';
const EDWARD_FARRAR = 'census:248840';
const MILTON_FIRE = 'census:218247';
const BOLTON_TOWN = 'census:176589';
const CHITTENDEN_PARTIES = [
  'party:VT:50007:democratic',
  'party:VT:50007:progressive',
  'party:VT:50007:republican',
];

type Row = [string, string, number, boolean, string];
type ElectionRow = [string, string, string | null];

const runs = new Map<Family, PilotRun>();
let template: StateTemplate;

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

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e): ElectionRow => [e.election_date, e.kind, e.party]);
}

/** The three major parties' primaries (the Secretary of State's parties page), then the general. */
function elected(primary: string, general: string): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'progressive'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

const ELECTED_2026 = elected('2026-08-11', '2026-11-03');
const ELECTED_2028 = elected('2028-08-08', '2028-11-07');
const TOWN_MEETINGS: ElectionRow[] = [
  ['2026-03-03', 'general', null],
  ['2027-03-02', 'general', null],
  ['2028-03-07', 'general', null],
  ['2029-03-06', 'general', null],
];
const JUSTICE_GENERALS: ElectionRow[] = [
  ['2026-11-03', 'general', null],
  ['2028-11-07', 'general', null],
];

/** A town's seven officers of 17 V.S.A. §§ 2646 and 2649 and its justices of the peace. */
function townRows(town: string, cousub: string, justices: number, byVote: boolean): Row[] {
  const district = `tiger:cousub:${cousub}`;
  return [
    [`Auditor, ${town} town`, 'township-officer', 3, false, district],
    [`First constable, ${town} town`, 'township-officer', 1, false, district],
    [`Justice of the peace, ${town} town`, 'trial-judge', justices, byVote, district],
    [`Lister, ${town} town`, 'township-officer', 3, false, district],
    [`Selectboard member, ${town} town`, 'township-board', 3, false, district],
    [`Town clerk, ${town} town`, 'township-officer', 1, false, district],
    [`Town moderator, ${town} town`, 'township-officer', 1, false, district],
    [`Town treasurer, ${town} town`, 'township-officer', 1, false, district],
  ];
}

beforeAll(async () => {
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
    state: 'VT',
    officeTypeIds,
    powerIds,
    rules: vtRules,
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
        rules: vtRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 300_000);

describe('Vermont, the merged template', () => {
  it('the template validates', () => {
    expect([template.state, template.name, template.rules_module]).toEqual(['VT', 'Vermont', 'vt']);
    // Vt. Const. ch. II, §§ 43, 48 and 3 V.S.A. § 151: the six statewide officers; two member-elected
    // pension boards (16 V.S.A. § 1942(b)(4), 24 V.S.A. § 5062(a)(1)(B)).
    expect(template.statewide.map((e) => e.office_type)).toEqual([
      'governor',
      'statewide-executive-other',
      'secretary-of-state',
      'state-treasurer',
      'statewide-executive-other',
      'attorney-general',
      'pension-board',
      'pension-board',
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    expect(template.parties_with_primaries).toEqual(['democratic', 'progressive', 'republican']);
    // 32 V.S.A. §§ 1182, 1183 fix the sheriffs' and State's Attorneys' pay; the high bailiff has fees.
    expect(template.county_pay).toBe('mixed');
    expect(template.party_committee.selection.value).toBe('caucus');
    // The counties family's three officers and the courts family's two judges on one type, each
    // elected at large in every county.
    const county = template.government_types.filter((t) => t.kind === 'county');
    expect(county.map((t) => t.offices.map((o) => o.key))).toEqual([
      ['sheriff', 'states-attorney', 'high-bailiff', 'assistant-judges', 'probate-judge'],
    ]);
    expect(county[0]?.offices.every((o) => o.applies_to === null)).toBe(true);
    expect(template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['county', 'county'],
      ['city', 'city'],
      ['town', 'township'],
      ['school-district', 'school_district'],
    ]);
    expect(template.county_sets).toEqual([]);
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
    const exported = new Set([...vtRules.schedules, ...vtRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('VT')).toBe(vtRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the six officers and the two pension boards on the state's district.
    expect(rows(family('statewide'), STATE)).toEqual([
      ['Attorney General of Vermont', 'attorney-general', 1, false, STATE_DISTRICT],
      ['Auditor of Accounts of Vermont', 'statewide-executive-other', 1, false, STATE_DISTRICT],
      [
        'Board of Trustees of the State Teachers’ Retirement System, trustees elected by the members of the System',
        'pension-board',
        2,
        false,
        STATE_DISTRICT,
      ],
      ['Governor of Vermont', 'governor', 1, false, STATE_DISTRICT],
      ['Lieutenant Governor of Vermont', 'statewide-executive-other', 1, false, STATE_DISTRICT],
      [
        'Retirement Board of the Municipal Employees’ Retirement System, employee representatives elected by the membership of the System',
        'pension-board',
        2,
        false,
        STATE_DISTRICT,
      ],
      ['Secretary of State of Vermont', 'secretary-of-state', 1, false, STATE_DISTRICT],
      ['State Treasurer of Vermont', 'state-treasurer', 1, false, STATE_DISTRICT],
    ]);
    // Counties and courts: the county officers and the two assistant judges and the probate judge
    // (Vt. Const. ch. II, §§ 50, 51; 4 V.S.A. § 272) on the county's district.
    const chittenden = 'tiger:county:50007';
    for (const name of ['counties', 'courts'] as const) {
      const probate = officeByTitle(
        family(name),
        CHITTENDEN_COUNTY,
        'Chittenden County Probate Judge',
      );
      expect(probate.pay_annual_cents).toBe(17_686_600);
      expect(probate.field_meta['pay_annual_cents']?.rule_citation).toBe(
        '32 V.S.A. § 1142(a) effective 2026-07-12',
      );
      expect(
        officeByTitle(family(name), CHITTENDEN_COUNTY, 'Chittenden County Assistant Judge')
          .pay_annual_cents,
      ).toBeNull();
      expect(rows(family(name), CHITTENDEN_COUNTY), name).toEqual([
        ['Chittenden County Assistant Judge', 'trial-judge', 2, false, chittenden],
        ['Chittenden County High Bailiff', 'county-row-other', 1, false, chittenden],
        ['Chittenden County Probate Judge', 'trial-judge', 1, false, chittenden],
        ['Chittenden County Sheriff', 'sheriff', 1, false, chittenden],
        ["Chittenden County State's Attorney", 'district-attorney', 1, false, chittenden],
      ]);
    }
    // Municipal and courts: an Australian-ballot town of 5,000 and more, and a town under 1,000 on
    // the justices' placeholder entry (Vt. Const. ch. II, § 52).
    expect(rows(family('municipal'), BRATTLEBORO_TOWN)).toEqual(
      townRows('Brattleboro', '5002507900', 15, false),
    );
    expect(rows(family('municipal'), JAMAICA_TOWN)).toEqual(
      townRows('Jamaica', '5002536175', 1, true),
    );
    expect(rows(family('courts'), BOLTON_TOWN)).toEqual(townRows('Bolton', '5000706550', 7, false));
    // A city whose charter no entry reads: the council placeholder and its fifteen justices.
    expect(rows(family('municipal'), WINOOSKI_CITY)).toEqual([
      ['City Council, Winooski city', 'city-council', 1, true, 'tiger:place:5085150'],
      ['Justice of the peace, Winooski city', 'trial-judge', 15, false, 'tiger:place:5085150'],
    ]);
    // Schools: Hartford elects five directors under 16 V.S.A. § 423(b); a charter city's
    // board on the placeholder entry; a gore's district on PIPE-expand step 3's placeholder.
    expect(rows(family('schools'), HARTFORD_SCHOOLS)).toEqual([
      [
        'Hartford School District Board of School Directors',
        'school-board',
        5,
        false,
        'tiger:unsd:5004590',
      ],
    ]);
    expect(rows(family('schools'), BURLINGTON_SCHOOLS)).toEqual([
      ['Burlington School District School Board', 'school-board', 1, true, 'tiger:unsd:5002820'],
    ]);
    expect(rows(family('schools'), BUELS_GORE_SCHOOLS)).toEqual([
      [
        'Buels Gore School District',
        'school-board',
        1,
        true,
        `county_approx:${BUELS_GORE_SCHOOLS}`,
      ],
    ]);
    // Special districts: a numbered fire district's officers (20 V.S.A. § 2485), a chartered one
    // on the placeholder, the utility district's commissioners.
    const algiers = `county_approx:${ALGIERS_FIRE}`;
    expect(rows(family('special-districts'), ALGIERS_FIRE)).toEqual([
      ['Clerk, Algiers Fire District 1', 'special-district-other', 1, false, algiers],
      ['Collector of taxes, Algiers Fire District 1', 'special-district-other', 1, false, algiers],
      [
        'Prudential Committee member, Algiers Fire District 1',
        'fire-district-board',
        3,
        false,
        algiers,
      ],
      ['Treasurer, Algiers Fire District 1', 'special-district-other', 1, false, algiers],
    ]);
    expect(rows(family('special-districts'), MILTON_FIRE)).toEqual([
      [
        'Milton Fire District 1 Board',
        'fire-district-board',
        1,
        false,
        `county_approx:${MILTON_FIRE}`,
      ],
    ]);
    const efud = `county_approx:${EDWARD_FARRAR}`;
    expect(rows(family('special-districts'), EDWARD_FARRAR)).toEqual([
      [
        'Utility Commissioner (one-year term), Edward Farrar Utility District',
        'water-district-board',
        2,
        false,
        efud,
      ],
      [
        'Utility Commissioner (three-year term), Edward Farrar Utility District',
        'water-district-board',
        3,
        false,
        efud,
      ],
    ]);
    // Party: one party jurisdiction per county and major party, its town committee and county
    // committee seats chosen at the caucus (17 V.S.A. §§ 2304, 2305).
    for (const key of CHITTENDEN_PARTIES) {
      const party = key.split(':')[3] ?? '';
      const name = `Chittenden County ${party.charAt(0).toUpperCase()}${party.slice(1)} Party`;
      expect(rows(family('party'), key), key).toEqual([
        [`${name} County Committee Member`, 'party-committee', 1, true, `county_approx:${key}`],
        [
          `${name} Town Committee Member`,
          'party-precinct-committee',
          1,
          true,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // The six officers every two years; the pension boards' dates are their boards' (no election).
    const statewide = family('statewide');
    expect(datesOf(statewide, STATE, 'Governor of Vermont')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    expect(
      datesOf(
        statewide,
        STATE,
        'Board of Trustees of the State Teachers’ Retirement System, trustees elected by the members of the System',
      ),
    ).toEqual([]);
    // Four-year county officers and judges in 2026 (2030 is past the window); the high bailiff
    // biennially.
    const counties = family('counties');
    for (const title of [
      'Chittenden County Sheriff',
      "Chittenden County State's Attorney",
      'Chittenden County Assistant Judge',
      'Chittenden County Probate Judge',
    ]) {
      expect(datesOf(counties, CHITTENDEN_COUNTY, title), title).toEqual([
        ...ELECTED_2026,
        ['2030-08-13', 'primary', 'democratic'],
        ['2030-08-13', 'primary', 'progressive'],
        ['2030-08-13', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
      ]);
    }
    expect(datesOf(counties, CHITTENDEN_COUNTY, 'Chittenden County High Bailiff')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    // Town officers at each town meeting; justices of the peace at each general.
    const municipal = family('municipal');
    expect(datesOf(municipal, BRATTLEBORO_TOWN, 'Selectboard member, Brattleboro town')).toEqual(
      TOWN_MEETINGS,
    );
    expect(datesOf(municipal, JAMAICA_TOWN, 'Justice of the peace, Jamaica town')).toEqual(
      JUSTICE_GENERALS,
    );
    expect(datesOf(municipal, WINOOSKI_CITY, 'City Council, Winooski city')).toEqual([]);
    // A town school district meets with the town; a charter city's district on its own date.
    const schools = family('schools');
    expect(
      datesOf(schools, HARTFORD_SCHOOLS, 'Hartford School District Board of School Directors'),
    ).toEqual(TOWN_MEETINGS);
    expect(datesOf(schools, BURLINGTON_SCHOOLS, 'Burlington School District School Board')).toEqual(
      [],
    );
    // The utility district on the second Wednesday of May (its charter, § 8(a)); a fire district's
    // meeting has no dated notice, so no election.
    const districts = family('special-districts');
    expect(
      datesOf(
        districts,
        EDWARD_FARRAR,
        'Utility Commissioner (three-year term), Edward Farrar Utility District',
      ),
    ).toEqual([
      ['2026-05-13', 'general', null],
      ['2027-05-12', 'general', null],
      ['2028-05-10', 'general', null],
      ['2029-05-09', 'general', null],
    ]);
    expect(
      datesOf(districts, ALGIERS_FIRE, 'Prudential Committee member, Algiers Fire District 1'),
    ).toEqual([]);
    // Party seats chosen at the caucus: no election.
    for (const key of CHITTENDEN_PARTIES) {
      for (const office of officesOf(family('party'), key)) {
        expect(electionsOf(family('party'), office.slug), key).toEqual([]);
      }
    }
  });

  it('filing tracks follow the rules', () => {
    const tracksOn = (
      run: PilotRun,
      key: string,
      title: string,
      date: string,
      party: string | null,
    ) => {
      const office = officeByTitle(run, key, title);
      const election = electionsOf(run, office.slug).find(
        (e) => e.election_date === date && e.party === party,
      );
      if (election === undefined) {
        throw new Error(`no election ${date} for ${title}`);
      }
      return tracksOf(run, election.source_key).map((t) => [t.track, t.closes_on, t.closes_time]);
    };
    // 2027: the sixth Monday before Tuesday 2 March is 25 January (17 V.S.A. § 2681(a)(1)(A)); a
    // floor-nomination town files nothing (§ 2680(a)).
    const municipal = family('municipal');
    expect(
      tracksOn(
        municipal,
        BRATTLEBORO_TOWN,
        'Selectboard member, Brattleboro town',
        '2027-03-02',
        null,
      ),
    ).toEqual([['nonpartisan', '2027-01-25', '17:00']]);
    expect(
      tracksOn(municipal, JAMAICA_TOWN, 'Selectboard member, Jamaica town', '2027-03-02', null),
    ).toEqual([]);
    // A justice of the peace files an independent statement with the town clerk by the third
    // Monday in July (§ 2402(d)(1)(B)): 17 July 2028; no party primary track.
    expect(
      tracksOn(
        municipal,
        BRATTLEBORO_TOWN,
        'Justice of the peace, Brattleboro town',
        '2028-11-07',
        null,
      ),
    ).toEqual([['independent', '2028-07-17', '17:00']]);
    // The county officers: the primary petition to the fourth Thursday after the first Monday in
    // May (§ 2356(a)), the independent statement to the Thursday before the primary (§ 2402(d)).
    const counties = family('counties');
    expect(
      tracksOn(
        counties,
        CHITTENDEN_COUNTY,
        'Chittenden County Sheriff',
        '2026-08-11',
        'republican',
      ),
    ).toEqual([['party_primary', '2026-05-28', '17:00']]);
    expect(
      tracksOn(counties, CHITTENDEN_COUNTY, 'Chittenden County Sheriff', '2026-11-03', null),
    ).toEqual([['independent', '2026-08-06', '17:00']]);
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
  readonly POPULATION: number | null;
  readonly SCHOOL_LEVEL_DESCRIPTION?: string | null;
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
    return block.offices.length > 0 ? 'entry' : 'uncovered';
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
  return applying.length > 0 ? 'placeholder entry' : 'step 3 placeholder';
}

describe('Vermont, the full-state check', () => {
  it('every unit gets an office or a placeholder', async () => {
    // Every unit of stage-out/s01-base/VT the families saved as compact lists: the municipal
    // family's 276 towns, cities and villages, the schools family's 122 school districts and the
    // special-districts family's 157 special districts. The 14 counties take every county entry,
    // none narrowed (asserted in `the template validates`).
    const read = async (path: string) =>
      JSON.parse(await readFile(join(FIXTURE, path), 'utf8')) as readonly SavedUnit[];
    const units = [
      ...(await read('municipal/units.json')),
      ...(await read('schools/school-units.json')),
      ...(await read('special-districts/special-district-units.json')),
    ];
    const counts: Record<string, Partial<Record<Coverage, number>>> = {};
    for (const unit of units) {
      const kind = (counts[unit.kind] ??= {});
      const placed = coverage(unit);
      kind[placed] = (kind[placed] ?? 0) + 1;
    }
    expect(counts).toEqual({
      // 237 towns, each with its seven officers and its justices.
      township: { entry: 237 },
      // 29 villages and Burlington, South Burlington and Rutland on entries; Barre, Essex
      // Junction, Montpelier, Newport, St. Albans, Vergennes and Winooski on the council's
      // placeholder entry (with their justices of the peace, which are entries).
      city: { entry: 39 },
      // 53 boards with cited counts, 67 on the charter or articles placeholder entries, Buels
      // Gore and the Jay/Westfield joint district on step 3's placeholder.
      school_district: { entry: 53, 'placeholder entry': 67, 'step 3 placeholder': 2 },
      // 95 fire/water/utility districts on entries; 56 units of appointed or landowner-elected
      // blocks; 6 unclassified units on step 3's placeholder.
      special_district: { entry: 95, 'not elected': 56, 'step 3 placeholder': 6 },
    });
    const uncovered = units.filter((unit) => coverage(unit) === 'uncovered');
    expect(uncovered.map((unit) => unit.name)).toEqual([]);
  });
});

describe('Vermont statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed (statewide, municipal,
  // schools, special districts, courts and party; the counties fragment did not change), each
  // reading on the merged expansion over that family's saved units the rows the family wrote,
  // worked by hand from its fragment and the section it quotes. An entry with a `powers` list
  // replaces its type's defaults; an entry with none keeps them, unquoted (PIPE-data-relevance).
  const LEG = 'https://legislature.vermont.gov/statutes/';
  const CONSTITUTION = `${LEG}constitution-of-the-state-of-vermont/`;
  const CHAPTER = (title: string, chapter: string) => `${LEG}fullchapter/${title}/${chapter}`;
  const SECTION = (path: string) => `${LEG}section/${path}`;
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

  it('statewide: the Secretary of State keeps the checklist, the Governor appoints and vetoes', () => {
    // 17 V.S.A. §§ 2154(a) and 2907, each at 2: the town clerks and the prosecutors share them.
    expect(powersOf('statewide', STATE, 'Secretary of State of Vermont')).toEqual([
      [
        'election-administration',
        2,
        'The Secretary of State shall maintain a uniform and nondiscriminatory statewide voter checklist. This checklist shall serve as the official voter registration list for all elections in the State.',
        CHAPTER('17', '043'),
      ],
      [
        'election-rules-enforcement',
        2,
        'The Secretary of State shall administer this chapter and shall perform all duties required under this chapter.',
        CHAPTER('17', '061'),
      ],
    ]);
    // Vt. Const. ch. II, §§ 11 and 32; 32 V.S.A. § 431(a); 3 V.S.A. § 522(a)(4); 30 V.S.A. § 3(c);
    // 16 V.S.A. § 161; 21 V.S.A. § 1(b).
    expect(cited('statewide', STATE, 'Governor of Vermont')).toEqual([
      ['bail-and-sentencing', 1, CONSTITUTION],
      ['labor-law-enforcement', 1, CHAPTER('21', '001')],
      ['pension-investment', 1, CHAPTER('03', '017')],
      ['public-fund-investment', 2, CHAPTER('32', '007')],
      ['state-education-policy', 1, CHAPTER('16', '003')],
      ['state-legislation', 2, CONSTITUTION],
      ['utility-rates', 1, CHAPTER('30', '001')],
    ]);
    // The member-elected trustees elect one member of the commission that invests the funds
    // (3 V.S.A. § 522(a)(2)): 1, not the type's default 3.
    expect(
      cited(
        'statewide',
        STATE,
        'Board of Trustees of the State Teachers’ Retirement System, trustees elected by the members of the System',
      ),
    ).toEqual([['pension-investment', 1, CHAPTER('03', '017')]]);
  });

  it('municipal: the selectboard plans the roads, the clerk keeps the absentee list', () => {
    // 19 V.S.A. § 304(a)(19) at 2; 24 V.S.A. § 933 at 1.
    expect(cited('municipal', BRATTLEBORO_TOWN, 'Selectboard member, Brattleboro town')).toEqual([
      ['local-transport-funding', 2, SECTION('19/003/00304')],
      ['public-employee-bargaining', 1, SECTION('24/033/00933')],
    ]);
    // 17 V.S.A. § 2534(b).
    expect(powersOf('municipal', JAMAICA_TOWN, 'Town clerk, Jamaica town')).toEqual([
      [
        'election-administration',
        2,
        'Upon receipt of the valid applications, the town clerk shall update the Secretary of State’s statewide list of early or absentee voters by a method approved by the Secretary of State.',
        SECTION('17/051/02534'),
      ],
    ]);
    // § 2658: the moderator presides over municipal meetings and declares votes except where the
    // Australian ballot is used; both floor and Australian-ballot town moderators carry the quoted
    // row at relevance 1.
    expect(cited('municipal', JAMAICA_TOWN, 'Town moderator, Jamaica town')).toEqual([
      ['election-administration', 1, SECTION('17/055/02658')],
    ]);
    expect(powersOf('municipal', BRATTLEBORO_TOWN, 'Town moderator, Brattleboro town')).toEqual([
      [
        'election-administration',
        1,
        'The moderator shall be the presiding officer of municipal meetings, shall decide questions of order and shall make public declaration of votes taken, except in elections using the Australian ballot system.',
        SECTION('17/055/02658'),
      ],
    ]);
    // Town officers' pay is the town's vote, or the selectboard's (24 V.S.A. §§ 932, 933).
    const town = family('municipal').template.template.government_types.find(
      (t) => t.kind === 'township',
    );
    expect(town?.offices.find((o) => o.key === 'town-clerk-floor-1')?.pay).toMatchObject({
      local: true,
      set_by: 'town_meeting',
      citation: '24 V.S.A. § 932',
    });
  });

  it('schools: a town board sets policy and bargains through its council', () => {
    // 16 V.S.A. §§ 563(1) at 3 and 2004(a) at 2; the levy and abatement defaults are not carried.
    expect(
      powersOf('schools', HARTFORD_SCHOOLS, 'Hartford School District Board of School Directors'),
    ).toEqual([
      [
        'public-employee-bargaining',
        2,
        'The school board, through its negotiations council, shall, upon request, negotiate with representatives of the teachers’ or administrators’ organization negotiations council on matters of salary, related economic conditions of employment',
        CHAPTER('16', '057'),
      ],
      [
        'school-governance',
        3,
        'The school board of a school district, in addition to other duties and authority specifically assigned by law: (1) Shall determine the educational policies of the school district.',
        CHAPTER('16', '009'),
      ],
    ]);
    // The charter city's board is on a placeholder entry: no power row (PIPE-expand step 2).
    expect(
      powersOf('schools', BURLINGTON_SCHOOLS, 'Burlington School District School Board'),
    ).toEqual([]);
    // § 423(a): the term begins the day of election, the annual meeting on the first Tuesday of
    // March (17 V.S.A. § 2640(a)): 2 March 2027. Pay is the electorate's vote (§ 562(5)).
    const board = family('schools')
      .template.template.government_types.find((t) => t.kind === 'school_district')
      ?.offices.find((o) => o.key === 'town-school-directors-a');
    const rule = board?.term_start?.value;
    expect(rule === undefined ? null : termStartDate(rule, 2027)).toBe('2027-03-02');
    expect(board?.pay).toEqual({ local: true });
  });

  it('special districts: the prudential committee levies, the utility board sets the rates', () => {
    // 20 V.S.A. § 2601.
    expect(
      powersOf(
        'special-districts',
        ALGIERS_FIRE,
        'Prudential Committee member, Algiers Fire District 1',
      ),
    ).toEqual([
      [
        'property-tax-levy',
        2,
        'The prudential committee and collector shall have the same power in assessing, levying, and collecting the tax, as town officers have in assessing and collecting town taxes, including the collection of interest on overdue taxes.',
        CHAPTER('20', '171'),
      ],
    ]);
    // The clerk keeps the record (§ 2487): no id, and the type has no default.
    expect(powersOf('special-districts', ALGIERS_FIRE, 'Clerk, Algiers Fire District 1')).toEqual(
      [],
    );
    // The charter's § 6(a)(2) to (4).
    expect(
      cited(
        'special-districts',
        EDWARD_FARRAR,
        'Utility Commissioner (three-year term), Edward Farrar Utility District',
      ),
    ).toEqual([
      ['property-tax-levy', 2, CHAPTER('24APPENDIX', '705')],
      ['public-fund-investment', 2, CHAPTER('24APPENDIX', '705')],
      ['water-supply-rates', 3, CHAPTER('24APPENDIX', '705')],
    ]);
  });

  it('courts: the assistant judges set the county tax, the justices sit on the board', () => {
    // 24 V.S.A. § 133(d) at 3; the trial-judge defaults are not carried.
    expect(cited('courts', CHITTENDEN_COUNTY, 'Chittenden County Assistant Judge')).toEqual([
      ['property-tax-levy', 3, SECTION('24/005/00133')],
    ]);
    // The Probate Division's jurisdiction matches no id: the probate judge keeps the type's
    // defaults, unquoted.
    expect(powersOf('courts', CHITTENDEN_COUNTY, 'Chittenden County Probate Judge')).toEqual([
      ['bail-and-sentencing', 3, null, null],
      ['housing-court', 2, null, null],
    ]);
    // A town's justices: the ballot delivery (17 V.S.A. § 2538(a)(2)) and, as members of the
    // board of civil authority, its election officers (§ 2454(a)) and grand list appeals
    // (32 V.S.A. § 4404(a)).
    expect(cited('courts', BOLTON_TOWN, 'Justice of the peace, Bolton town')).toEqual([
      ['assessment-appeals', 2, SECTION('32/131/04404')],
      ['election-administration', 2, SECTION('17/051/02538')],
      ['poll-worker-appointments', 3, SECTION('17/051/02454')],
    ]);
    // A city's justices: the ballot delivery only (a charter may make the board otherwise).
    expect(cited('courts', WINOOSKI_CITY, 'Justice of the peace, Winooski city')).toEqual([
      ['election-administration', 2, SECTION('17/051/02538')],
    ]);
  });

  it('party: a county committee delegate is a voter of the town and of the county', () => {
    // 17 V.S.A. §§ 2308(b) and 2309(b)(2), the registered-voter rows in the entry's order.
    const run = family('party');
    for (const key of CHITTENDEN_PARTIES) {
      const member = officesOf(run, key).find((o) => o.office_type_id === 'party-committee');
      expect(
        (member?.eligibility ?? [])
          .filter((e) => e.kind === 'registered_voter')
          .map((e) => [e.value, e.source_url]),
        key,
      ).toEqual([
        [
          'a voter of the town that elects the delegate; need not be a member of the town committee',
          CHAPTER('17', '045'),
        ],
        ['a voter of the county', CHAPTER('17', '045')],
      ]);
    }
  });
});
