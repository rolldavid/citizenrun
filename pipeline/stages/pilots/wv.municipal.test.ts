// West Virginia's municipal family (D-950): the fragment `data/templates/wv/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part over saved units:
// Charleston city and Cedar Grove town (Kanawha County, 54039) and Barboursville village (Cabell
// County, 54011). Every expected value below is written by hand from the fragment, the capture's
// listing rows and the rules, never computed by the code under test. Only this family's offices
// (the city government type) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { wvRules } from '@citizenrun/rules/states/wv';
import { wvMunicipalPart } from '@citizenrun/rules/states/wv/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wv', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wv', 'municipal');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

// The listing's political description: CITY, TOWN and VILLAGE.
const CHARLESTON = 'census:176983'; // population 46,482
const CEDAR_GROVE = 'census:114909'; // population 685
const BARBOURSVILLE = 'census:114899'; // population 4,326
const UNITS = [
  [CHARLESTON, 'Charleston city', 'tiger:place:5414600'],
  [CEDAR_GROVE, 'Cedar Grove town', 'tiger:place:5413924'],
  [BARBOURSVILLE, 'Barboursville village', 'tiger:place:5404276'],
] as const;

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['wv_state_general', 'wv_state_primary'],
  trackSets: ['wv_partisan', 'wv_nonpartisan', 'wv_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'wv-municipal-'));
  const templatePath = join(dir, 'wv.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'WV',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'WV', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, wvMunicipalPart],
    }),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [
  title: string,
  type: string,
  seats: number,
  placeholder: boolean,
  district: string,
];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('West Virginia municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'WV' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect(named.map((o) => [o.key, o.office_type, o.placeholder === true])).toEqual([
      ['municipal-mayor', 'mayor', false],
      ['municipal-recorder', 'city-officer', false],
      ['municipal-council', 'city-council', true],
      ['charleston-mayor', 'mayor', false],
      ['charleston-treasurer', 'city-officer', false],
      ['charleston-council-at-large', 'city-council', false],
      ['charleston-council-ward', 'city-council', false],
      ['morgantown-council-ward', 'city-council', false],
    ]);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...wvMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...wvMunicipalPart.trackSets].sort(),
    );
  });

  it('each saved unit expands to its offices', () => {
    // § 8-5-7(a): unless its charter provides otherwise, every municipality elects a mayor, a
    // recorder and council members; Charleston's charter (§ 35) elects a mayor, treasurer, and
    // 26 council members (6 at-large and 20 ward seats).
    for (const [key, name, district] of UNITS.slice(1)) {
      expect(rows(key), name).toEqual([
        [`${name} Council`, 'city-council', 1, true, district],
        [`${name} Mayor`, 'mayor', 1, false, district],
        [`${name} Recorder`, 'city-officer', 1, false, district],
      ]);
    }
    const charlestonRows = rows(CHARLESTON);
    expect(charlestonRows).toHaveLength(23); // Mayor + Treasurer + Council At-Large (6) + Wards 1..20
    expect(charlestonRows.reduce((sum, row) => sum + row[2], 0)).toBe(28); // + 1 Municipal Judge in courts = 29
    expect(charlestonRows).toContainEqual([
      'Charleston city Mayor',
      'mayor',
      1,
      false,
      'tiger:place:5414600',
    ]);
    expect(charlestonRows).toContainEqual([
      'Charleston city Treasurer',
      'city-officer',
      1,
      false,
      'tiger:place:5414600',
    ]);
    expect(charlestonRows).toContainEqual([
      'Charleston city Council At-Large',
      'city-council',
      6,
      false,
      'tiger:place:5414600',
    ]);
    expect(charlestonRows).toContainEqual([
      'Charleston city Council, Ward 1',
      'city-council',
      1,
      false,
      'parent_fallback:census:176983:ward-1',
    ]);
    expect(charlestonRows).toContainEqual([
      'Charleston city Council, Ward 20',
      'city-council',
      1,
      false,
      'parent_fallback:census:176983:ward-20',
    ]);
  });

  it('a body each unit sets gets its placeholder entry', () => {
    // Cedar Grove and Barboursville have no sourced council count, so each gets one council
    // placeholder; Charleston has sourced charter seats and therefore no placeholder.
    for (const [key, name, district] of UNITS.slice(1)) {
      const councils = officesOf(run, key).filter((o) => o.office_type_id === 'city-council');
      expect(councils, name).toHaveLength(1);
      const council = councils[0];
      expect(council?.title).toBe(`${name} Council`);
      expect(council?.placeholder).toBe(true);
      expect(council?.seats).toBe(1);
      expect(council?.district_key).toBe(district);
      expect(council?.field_meta['seats']).toBeUndefined();
      expect([
        council?.body_size,
        council?.seats_up_next,
        council?.term_years,
        council?.partisan,
        council?.pay_annual_cents,
        council?.pay_amount_cents,
        council?.filing_fee_cents,
        council?.signatures_required,
        council?.where_to_file,
      ]).toEqual([null, null, null, null, null, null, null, null, null]);
      const powers = run.expand.officePowers.filter((p) => p.office_key === council?.slug);
      expect(powers).toEqual([]);
    }
    expect(
      run.expand.offices.filter((o) => o.placeholder && o.title.endsWith(' Council')),
    ).toHaveLength(2);
  });

  it('elections follow the schedules and spring towns compute January filing dates', () => {
    // Generic municipalities set their own election day (§§ 8-5-5, 3-1-31(a)), so `wv_muni_local_date`
    // gives no contest; Charleston's 23 municipal offices follow `wv_muni_charleston_general`
    // (quadrennial November general elections).
    const genericOffices = UNITS.slice(1).flatMap(([key]) => officesOf(run, key));
    expect(genericOffices).toHaveLength(6);
    for (const office of genericOffices) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
    const charlestonOffices = officesOf(run, CHARLESTON);
    expect(charlestonOffices).toHaveLength(23);
    for (const office of charlestonOffices) {
      expect(
        electionsOf(run, office.slug).map((e) => e.election_date),
        office.title,
      ).toContain('2026-11-03');
    }
    const juneTracks = wvRules.filingTracks({
      office: {
        state: 'WV',
        templateKey: 'municipal-mayor',
        officeTypeId: 'mayor',
        jurisdictionKind: 'city',
        countyGeoid: '54039',
        partisan: null,
        schedule: 'wv_muni_local_date',
        trackSet: 'wv_muni_local_filing',
        staggerGroup: null,
        termYears: null,
        payAnnualCents: null,
        population: 685,
        derivedCycle: null,
      },
      contest: { date: '2027-06-01', kind: 'general', party: null },
    });
    expect(juneTracks.map((t) => [t.opensOn?.value, t.closesOn.value])).toEqual([
      ['2027-01-11', '2027-01-30'],
    ]);
    expect(juneTracks[0]?.whereToFile?.value).toContain('check with your town recorder');
  });
});

// The statute pass (D-942): the mayor's entry carries the powers the Code grants the mayor and,
// because the mayor, the recorder and the council members together form the governing body
// (§ 8-5-7(a)), the governing body's own powers; the council's placeholder entry carries the body's
// powers too, but a placeholder office gets no power rows (PIPE-expand step 2). Run on the merged
// template with the registered module, over this family's saved units. Expected values are written
// by hand from the fragment and its cited sections.
type PowerRow = [power: string, relevance: number];

const CODE = 'https://code.wvlegislature.gov/';
const MERGED = join(repoRoot(), 'data', 'templates', 'wv');

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  'municipal-mayor': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 3],
    ['water-supply-rates', 2],
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['bail-and-sentencing', 2],
    ['public-health-programs', 2],
    ['public-hospital-governance', 2],
    ['election-administration', 2],
  ],
  'municipal-recorder': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 3],
    ['water-supply-rates', 2],
    ['local-transport-funding', 2],
    ['public-health-programs', 2],
    ['public-hospital-governance', 2],
    ['election-administration', 2],
  ],
  'municipal-council': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 3],
    ['water-supply-rates', 2],
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['public-health-programs', 2],
    ['public-hospital-governance', 2],
    ['election-administration', 2],
  ],
  'charleston-mayor': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 3],
    ['water-supply-rates', 2],
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['bail-and-sentencing', 2],
    ['public-health-programs', 2],
    ['public-hospital-governance', 2],
    ['election-administration', 2],
  ],
  'charleston-council-at-large': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 3],
    ['water-supply-rates', 2],
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['public-health-programs', 2],
    ['public-hospital-governance', 2],
    ['election-administration', 2],
  ],
  'charleston-council-ward': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 3],
    ['water-supply-rates', 2],
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['public-health-programs', 2],
    ['public-hospital-governance', 2],
    ['election-administration', 2],
  ],
  'morgantown-council-ward': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 3],
    ['water-supply-rates', 2],
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['public-health-programs', 2],
    ['public-hospital-governance', 2],
    ['election-administration', 2],
  ],
};

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('West Virginia statute pass, municipal', () => {
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: wvRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    template = merged.template.template;
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = template.government_types.flatMap((t) => t.offices).filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(key);
    return only;
  }

  /** An office's power rows by power id, as the expansion writes them. */
  function powerRows(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const slug = found[0]?.slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const),
    );
  }

  /** The rows the entry's list gives, in the expansion's shape. */
  function entryRows(key: string) {
    return byPower(
      entry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const),
    );
  }

  it('statute powers carry their quotes', () => {
    const own = new Set(
      fragment.template.government_types.flatMap((t) => t.offices.map((o) => o.key)),
    );
    const found: Record<string, PowerRow[]> = {};
    for (const o of template.government_types.flatMap((t) => t.offices)) {
      if (!own.has(o.key) || o.powers.length === 0) continue;
      found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
      for (const p of o.powers) {
        expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
        expect(p.citation.trim(), `${o.key} ${p.power}`).not.toBe('');
        expect(p.source_url.startsWith(CODE), p.source_url).toBe(true);
      }
    }
    expect(found).toEqual(STATUTE_POWERS);

    // Each saved municipality's mayor carries the entry's quoted rows in place of the national
    // defaults; generic councils are placeholders with none, while Charleston's concrete council
    // entries carry the governing-body powers.
    for (const [key, name] of UNITS) {
      const mayor = powerRows(key, `${name} Mayor`);
      expect(mayor, name).toEqual(entryRows('municipal-mayor'));
      expect(
        mayor.map(([power, relevance]) => [power, relevance]),
        name,
      ).toEqual(byPower([...(STATUTE_POWERS['municipal-mayor'] ?? [])]));
    }
    for (const [key, name] of UNITS.slice(1)) {
      expect(powerRows(key, `${name} Council`), name).toEqual([]);
    }
    expect(powerRows(CHARLESTON, 'Charleston city Council At-Large')).toEqual(
      entryRows('charleston-council-at-large'),
    );
    // The quotes the expansion carries are the Code's own words.
    const charleston = powerRows(CHARLESTON, 'Charleston city Mayor');
    expect(charleston.find(([power]) => power === 'zoning-land-use')).toEqual([
      'zoning-land-use',
      3,
      '(a) The governing body of a municipality or a county may regulate land use within its jurisdiction by:',
      `${CODE}8A-7-1/`,
    ]);
    expect(charleston.find(([power]) => power === 'police-jail-budget')).toEqual([
      'police-jail-budget',
      2,
      'He shall have control of the police of the municipality and may appoint special police officers whenever he deems it necessary, except when otherwise provided by law',
      `${CODE}8-10-1/`,
    ]);
    expect(charleston.find(([power]) => power === 'public-employee-bargaining')).toEqual([
      'public-employee-bargaining',
      3,
      '(a) Notwithstanding any charter provision to the contrary, the governing body of every municipality shall by ordinance fix or cause to be fixed the salary or compensation of every municipal officer and employee',
      `${CODE}8-5-12/`,
    ]);
    // The mayor's national default rent-tenant-rules is not carried: no section read grants it.
    expect(charleston.some(([power]) => power === 'rent-tenant-rules')).toBe(false);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Under W. Va. Code § 8-5-7(a), the recorder sits on the municipal governing body and carries
    // its nine statutory governing-body powers in place of the city-officer national default.
    expect(entry('municipal-recorder').powers).toHaveLength(9);
    for (const [key, name] of UNITS.slice(1)) {
      expect(powerRows(key, `${name} Recorder`), name).toEqual(entryRows('municipal-recorder'));
    }
    expect(entry('charleston-treasurer').powers).toHaveLength(0);
  });

  it('a term start whose year each municipality sets is left unwritten', () => {
    // § 8-5-9: terms "shall commence on July 1, following their election"; the election is each
    // municipality's (with a May primary or a November general, § 3-1-31(a), or a charter day until
    // 2032, § 8-5-5(b)), so the year after the election is not fixed for the state and no rule is
    // written.
    for (const key of ['municipal-mayor', 'municipal-recorder', 'municipal-council']) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });
});
