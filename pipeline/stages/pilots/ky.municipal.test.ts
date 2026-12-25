// Kentucky's municipal family (D-950): the fragment `data/templates/ky/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Jefferson County (21111) and Fayette County (21067): the Louisville/Jefferson County metro
// government, the Lexington-Fayette urban county government, Jeffersontown (a city of 29,388) and
// Kingsley (a city of 400). Every expected value below is written by hand from the fragment, the
// capture's rows and the rules, never computed by the code under test. Only this family's offices
// (the city government type) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { kyRules } from '@citizenrun/rules/states/ky';
import { kyMunicipalPart } from '@citizenrun/rules/states/ky/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ky', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ky', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const LOUISVILLE = 'census:165866';
const LEXINGTON = 'census:165831';
const JEFFERSONTOWN = 'census:165865';
const KINGSLEY = 'census:105400';
const ALL = [LOUISVILLE, LEXINGTON, JEFFERSONTOWN, KINGSLEY];

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ky_state_general', 'ky_state_primary'],
  trackSets: ['ky_partisan', 'ky_nonpartisan', 'ky_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'ky-municipal-'));
  const templatePath = join(dir, 'ky.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'KY',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'KY', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, kyMunicipalPart],
    }),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [title: string, type: string, seats: number, placeholder: boolean];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function datesOf(slug: string): [string, string, string | null][] {
  return electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  expect(found, `${key} ${title}`).toBeDefined();
  return found;
}

/**
 * The elections in the window (today less 400 days to today plus 1,095 days), worked by hand: the
 * primaries on May 19, 2026 and May 16, 2028 (the Tuesdays after the third Mondays of May, the 18th
 * and the 15th) and the regular elections on November 3, 2026 and November 7, 2028 (the Tuesdays
 * after the first Mondays of November).
 */
const PARTISAN: [string, string, string | null][] = [
  ['2026-05-19', 'primary', 'democratic'],
  ['2026-05-19', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
  ['2028-05-16', 'primary', 'democratic'],
  ['2028-05-16', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

const LOUISVILLE_NAME = 'Louisville/Jefferson County metro government';
const LEXINGTON_NAME = 'Lexington-Fayette urban county';

describe('Kentucky municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'KY' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...kyMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...kyMunicipalPart.trackSets].sort(),
    );
    // Kentucky has no townships.
    expect(fragment.template.government_types.filter((t) => t.kind === 'township')).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    for (const [key, name] of [
      [JEFFERSONTOWN, 'Jeffersontown city'],
      [KINGSLEY, 'Kingsley city'],
    ] as const) {
      // A legislative body of six to twelve members set by ordinance (KRS 83A.030(1)) takes the
      // body's placeholder.
      expect(rows(key), name).toEqual([
        [`${name} City Legislative Body`, 'city-council', 1, false],
        [`${name} Mayor`, 'mayor', 1, false],
      ]);
    }
  });

  it('Louisville Metro and Lexington-Fayette take their offices', () => {
    const louisville = rows(LOUISVILLE);
    // 26 council districts (KRS 67C.103(2)) and the mayor.
    expect(louisville).toHaveLength(27);
    expect(louisville.filter((r) => r[1] === 'mayor')).toEqual([
      [`${LOUISVILLE_NAME} Mayor`, 'mayor', 1, false],
    ]);
    const districts = louisville.filter((r) => r[1] === 'city-council');
    expect(districts).toHaveLength(26);
    expect(districts.map((r) => r[0]).sort()).toEqual(
      Array.from(
        { length: 26 },
        (_, i) => `${LOUISVILLE_NAME} Council Member, District ${String(i + 1)}`,
      ).sort(),
    );
    expect(districts.every((r) => r[2] === 1 && !r[3])).toBe(true);
    // A by-district or at-large office of the generic city does not reach the metro government.
    expect(louisville.some((r) => r[0].includes('City Legislative Body'))).toBe(false);

    const lexington = rows(LEXINGTON);
    // Twelve district members, three at large (the vice mayor and two members) and the mayor's
    // placeholder: 15 members, as the government's page says.
    expect(lexington).toHaveLength(14);
    expect(lexington.filter((r) => r[1] === 'mayor')).toEqual([
      [`${LEXINGTON_NAME} Mayor`, 'mayor', 1, true],
    ]);
    expect(lexington.filter((r) => r[0].endsWith('At-Large'))).toEqual([
      [`${LEXINGTON_NAME} Council Member At-Large`, 'city-council', 3, false],
    ]);
    const lexDistricts = lexington.filter((r) => r[0].includes(', District '));
    expect(lexDistricts.map((r) => r[0]).sort()).toEqual(
      Array.from(
        { length: 12 },
        (_, i) => `${LEXINGTON_NAME} Council Member, District ${String(i + 1)}`,
      ).sort(),
    );
  });

  it('two-year legislative bodies are elected at every regular election', () => {
    expect(
      datesOf(officeTitled(JEFFERSONTOWN, 'Jeffersontown city City Legislative Body')?.slug ?? ''),
      'Jeffersontown city City Legislative Body',
    ).toEqual(PARTISAN);
    // Kingsley waives the nonpartisan primary under KRS 83A.045(2)(b): regular election only.
    expect(
      datesOf(officeTitled(KINGSLEY, 'Kingsley city City Legislative Body')?.slug ?? ''),
      'Kingsley city City Legislative Body',
    ).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('four-year offices and the two governments wait for a derived cycle', () => {
    // No saved unit has a result-derived cycle, and no source anchors a mayor's four-year years or
    // the two governments' cycles (D-923): none of those offices gets an election.
    for (const key of ALL) {
      for (const o of officesOf(run, key)) {
        if (o.office_type_id === 'mayor' || key === LOUISVILLE || key === LEXINGTON) {
          expect(datesOf(o.slug), o.title).toEqual([]);
        }
      }
    }
  });

  it('the 2028 papers are due at 4 p.m. on January 7 and June 6', () => {
    // Wednesday November 3, 2027 follows Monday November 1; Friday January 7, 2028 follows Monday
    // January 3; Tuesday June 6, 2028 follows Monday June 5. The county clerk's fee is $50.00
    // (KRS 64.012(1)(v)); the nominating papers need two signers.
    const shape = (key: string) =>
      tracksOf(run, key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.signatures,
      ]);

    const partisanBody = officeTitled(JEFFERSONTOWN, 'Jeffersontown city City Legislative Body');
    const partisanElections = electionsOf(run, partisanBody?.slug ?? '');
    const partisanAt = (date: string, kind: string, party: string | null) =>
      partisanElections.find(
        (e) => e.election_date === date && e.kind === kind && e.party === party,
      )?.source_key ?? '';
    expect(shape(partisanAt('2028-05-16', 'primary', 'democratic'))).toEqual([
      ['party_primary', '2027-11-03', '2028-01-07', '16:00', 5000, 2],
    ]);
    expect(shape(partisanAt('2028-05-16', 'primary', 'republican'))).toEqual([
      ['party_primary', '2027-11-03', '2028-01-07', '16:00', 5000, 2],
    ]);
    expect(shape(partisanAt('2028-11-07', 'general', null))).toEqual([
      ['independent', '2027-11-03', '2028-06-06', '16:00', 5000, 2],
    ]);

    // Kingsley is a nonpartisan city that waives the primary: nonpartisan candidates file by June 6.
    const nonpartisanBody = officeTitled(KINGSLEY, 'Kingsley city City Legislative Body');
    const nonpartisanGeneral =
      electionsOf(run, nonpartisanBody?.slug ?? '').find(
        (e) => e.election_date === '2028-11-07' && e.kind === 'general',
      )?.source_key ?? '';
    expect(shape(nonpartisanGeneral)).toEqual([
      ['nonpartisan', '2027-11-03', '2028-06-06', '16:00', 5000, 2],
    ]);
  });

  it("the family's share of the full-state check: every saved unit gets an office", () => {
    for (const key of ALL) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power and term start is quoted from the Kentucky Revised Statutes as the
// Legislative Research Commission publishes each section; every expected value is written by hand
// from those sections.
describe('Kentucky statute pass, municipal', () => {
  const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ky');
  const KRS = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';

  type PowerRow = readonly [power: string, relevance: number];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: kyRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's entry of this family with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'city')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no municipal entry ${key}`);
    }
    return found;
  }

  /** The power rows of the merged run's office of this unit with this title, sorted by power. */
  function powerRows(unit: string, title: string) {
    const office = officesOf(merged, unit).find((o) => o.title === title);
    if (office === undefined) {
      throw new Error(`no office ${title}`);
    }
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** An entry's powers as the same rows, sorted by power. */
  function entryRows(key: string) {
    return mergedEntry(key)
      .powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  const powersOf = (key: string): PowerRow[] =>
    mergedEntry(key).powers.map((p): PowerRow => [p.power, p.relevance]);

  const LOUISVILLE_DISTRICT_1 = `${LOUISVILLE_NAME} Council Member, District 1`;

  it('the merged folder carries this fragment', () => {
    for (const entry of fragment.template.government_types.flatMap((t) => t.offices)) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
  });

  it('statute powers carry their quotes', () => {
    // A mayor-council city's mayor approves or vetoes every ordinance (KRS 83A.130(6)), so shares
    // the zoning, levy and landlord-tenant ordinances, and appoints and removes the city's employees
    // (83A.130(9)).
    expect(powersOf('ky-muni-mayor')).toEqual([
      ['zoning-land-use', 2],
      ['property-tax-levy', 2],
      ['rent-tenant-rules', 2],
      ['public-employee-bargaining', 2],
    ]);
    expect(mergedEntry('ky-muni-mayor').powers.map((p) => [p.citation, p.source_url])).toEqual([
      ['KRS 83A.130(6)', `${KRS}25182`],
      ['KRS 83A.130(6)', `${KRS}25182`],
      ['KRS 83A.130(6)', `${KRS}25182`],
      ['KRS 83A.130(9)', `${KRS}25182`],
    ]);
    // The legislative body: zoning once the planning commission's plan is adopted (KRS 100.201(2)),
    // the yearly levy (92.280(1)), the landlord-tenant act whole or not at all (383.500), the pay
    // plan (83A.070(2)) and the city's own water and power works and their prices (96.170).
    expect(powersOf('ky-muni-legislative-body')).toEqual([
      ['zoning-land-use', 2],
      ['property-tax-levy', 2],
      ['rent-tenant-rules', 2],
      ['public-employee-bargaining', 2],
      ['water-supply-rates', 2],
      ['public-power-governance', 2],
    ]);
    // The metro mayor approves or vetoes the council's ordinances (KRS 67C.105(5)(i)) and bargains
    // with the police officers' representative (67C.402(4)).
    expect(powersOf('ky-muni-louisville-mayor')).toEqual([
      ['zoning-land-use', 2],
      ['property-tax-levy', 2],
      ['rent-tenant-rules', 2],
      ['public-employee-bargaining', 2],
    ]);
    // The metro council levies taxes within the law's limits and may override the mayor's veto
    // (KRS 67C.103(13)); zoning and the landlord-tenant act as any legislative body.
    expect(powersOf('ky-muni-louisville-council')).toEqual([
      ['zoning-land-use', 2],
      ['property-tax-levy', 2],
      ['rent-tenant-rules', 2],
    ]);
    // The urban county council's ordinances stand unless the chief executive vetoes them (KRS
    // 67A.070(4)); it fixes the employees' classes and salaries (67A.300(1)).
    const urbanCounty: PowerRow[] = [
      ['zoning-land-use', 2],
      ['property-tax-levy', 2],
      ['rent-tenant-rules', 2],
      ['public-employee-bargaining', 2],
    ];
    expect(powersOf('ky-muni-lexington-council-district')).toEqual(urbanCounty);
    expect(powersOf('ky-muni-lexington-council-at-large')).toEqual(urbanCounty);
    expect(mergedEntry('ky-muni-lexington-council-at-large').powers).toEqual(
      mergedEntry('ky-muni-lexington-council-district').powers,
    );

    // Each office of the saved units carries its entry's rows, quote and page.
    for (const [unit, title, key] of [
      [JEFFERSONTOWN, 'Jeffersontown city Mayor', 'ky-muni-mayor'],
      [KINGSLEY, 'Kingsley city Mayor', 'ky-muni-mayor-nonpartisan-june'],
      [LOUISVILLE, `${LOUISVILLE_NAME} Mayor`, 'ky-muni-louisville-mayor'],
      [LOUISVILLE, LOUISVILLE_DISTRICT_1, 'ky-muni-louisville-council'],
      [LOUISVILLE, `${LOUISVILLE_NAME} Council Member, District 26`, 'ky-muni-louisville-council'],
      [
        LEXINGTON,
        `${LEXINGTON_NAME} Council Member, District 12`,
        'ky-muni-lexington-council-district',
      ],
      [
        LEXINGTON,
        `${LEXINGTON_NAME} Council Member At-Large`,
        'ky-muni-lexington-council-at-large',
      ],
    ] as const) {
      const rows = powerRows(unit, title);
      expect(rows, title).toEqual(entryRows(key));
      expect(rows.length, title).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row[2]?.length ?? 0, `${title} ${row[0]}`).toBeGreaterThan(0);
        expect(row[3]?.startsWith(KRS), `${title} ${row[0]}`).toBe(true);
      }
    }
    expect(
      powerRows(LOUISVILLE, `${LOUISVILLE_NAME} Mayor`).map((r) => [r[0], r[2]]),
    ).toContainEqual([
      'public-employee-bargaining',
      'the mayor of a consolidated local government or his designated authorized representative shall represent the consolidated local government in collective bargaining with the labor organization.',
    ]);
    // A placeholder office takes no power row until its count is read (PIPE-expand step 2): the
    // generic legislative body and Lexington's mayor.
    expect(powerRows(KINGSLEY, 'Kingsley city City Legislative Body')).toHaveLength(6);
    expect(powerRows(JEFFERSONTOWN, 'Jeffersontown city City Legislative Body')).toHaveLength(6);
    expect(powerRows(LEXINGTON, `${LEXINGTON_NAME} Mayor`)).toEqual([]);
    expect(mergedEntry('ky-muni-lexington-mayor').powers).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The city council's defaults no section read grants to the metro council are not carried: the
    // building code is the state's mandatory code (KRS 198B.050(1)), regulated utility rates reach
    // only a franchise older than the Constitution (96.190(2)), the mayor bargains (67C.402(4)), and
    // no section read grants abatements, wage standards, the police budget by name, health
    // programs, street funding or campaign finance rules.
    const council = powerRows(LOUISVILLE, LOUISVILLE_DISTRICT_1).map((r) => r[0]);
    for (const dropped of [
      'building-energy-codes',
      'utility-rates',
      'tax-abatements',
      'local-wage-labor-standards',
      'police-jail-budget',
      'public-health-programs',
      'local-transport-funding',
      'local-campaign-finance',
      'public-employee-bargaining',
    ]) {
      expect(defaults.get('city-council')?.has(dropped), dropped).toBe(true);
      expect(council, dropped).not.toContain(dropped);
    }
    // Carried at the statute's relevance, not the default's: rent rules are the General
    // Assembly's to write (KRS 65.875, 383.500), and zoning waits on the planning commission.
    const relevance = (unit: string, title: string, id: string) =>
      powerRows(unit, title).find((r) => r[0] === id)?.[1];
    expect(defaults.get('city-council')?.get('rent-tenant-rules')).toBe(3);
    expect(relevance(LOUISVILLE, LOUISVILLE_DISTRICT_1, 'rent-tenant-rules')).toBe(2);
    expect(defaults.get('mayor')?.get('zoning-land-use')).toBe(3);
    expect(relevance(KINGSLEY, 'Kingsley city Mayor', 'zoning-land-use')).toBe(2);
    // Added beyond the mayor's three defaults: the levy, which the mayor's veto reaches.
    expect(defaults.get('mayor')?.has('property-tax-levy')).toBe(false);
    expect(relevance(KINGSLEY, 'Kingsley city Mayor', 'property-tax-levy')).toBe(2);
  });

  it('terms start as the law says', () => {
    // KRS 83A.040(1) and (4): a city's mayor and legislative body members take office "on the first
    // day of January following" the election.
    for (const key of ['ky-muni-mayor', 'ky-muni-legislative-body']) {
      const rule = mergedEntry(key).term_start;
      expect([rule?.value, rule?.source_url], key).toEqual([
        { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
        `${KRS}58058`,
      ]);
      expect(rule == null ? null : termStartDate(rule.value, 2026), key).toBe('2027-01-01');
    }
    expect(mergedEntry('ky-muni-mayor').term_start?.citation).toBe('KRS 83A.040(1)');
    expect(mergedEntry('ky-muni-legislative-body').term_start?.citation).toBe('KRS 83A.040(4)');
    // KRS 67C.105(2)(b) and 67C.103(4): the metro mayor and council members take office on the
    // first Monday in January after the election; after 3 November 2026 that is 4 January 2027.
    for (const [key, citation, id] of [
      ['ky-muni-louisville-mayor', 'KRS 67C.105(2)(b)', '55789'],
      ['ky-muni-louisville-council', 'KRS 67C.103(4)', '57991'],
    ] as const) {
      const rule = mergedEntry(key).term_start;
      expect([rule?.value, rule?.citation, rule?.source_url], key).toEqual([
        { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
        citation,
        `${KRS}${id}`,
      ]);
      expect(rule == null ? null : termStartDate(rule.value, 2026), key).toBe('2027-01-04');
    }
    // The urban county government's offices take their terms from its charter, which no government
    // host serves: no start is written.
    for (const key of [
      'ky-muni-lexington-mayor',
      'ky-muni-lexington-council-district',
      'ky-muni-lexington-council-at-large',
    ]) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });
});
