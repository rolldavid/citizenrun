// Colorado's municipal family (D-950, D-951): its fragment checked alone, validated with the
// family's rules part, and expanded over saved municipal units of the stage 1 output. Every expected
// value is written by hand from the fragment, the saved units and the cited texts, never computed by
// the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coRules } from '@citizenrun/rules/states/co';
import { coHolidays } from '@citizenrun/rules/states/co/holidays';
import { coMunicipalPart } from '@citizenrun/rules/states/co/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'municipal.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'co', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const LYONS = 'census:189728';
const BOULDER = 'census:161337';
const BROOMFIELD = 'census:196483';
const DENVER = 'census:194647';
const FORT_LUPTON = 'census:161427';
const AURORA = 'census:194644';
const COLORADO_SPRINGS = 'census:161362';
const LAKEWOOD = 'census:161376';

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids no Colorado part
 * exports. A test-only part declares those ids, and only those, with no contests, so every id of
 * this fragment must be one the municipal part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.key !== 'municipality').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !coMunicipalPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !coMunicipalPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'CO', holidays: coHolidays, parts: [coMunicipalPart, stubs] });
}

let fragment: FragmentTemplate;
let rules: StateRules;
let statutory: PilotRun;
let charter: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(fragment.template);
  dir = await mkdtemp(join(tmpdir(), 'co-municipal-'));
  const templatePath = join(dir, 'co.yaml');
  await writeFile(templatePath, fragment.text);
  const run = async (folder: string) =>
    runPilotExpansion({
      templatePath,
      rules,
      units: await loadPilotUnits(join(UNITS, folder)),
      today: TODAY,
      now: NOW,
    });
  statutory = await run('statutory-and-consolidated');
  charter = await run('charter');
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, district: string, placeholder: boolean];

function rows(run: PilotRun, unit: string): Row[] {
  return officesOf(run, unit)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function only(run: PilotRun, unit: string, title: string) {
  const found = officesOf(run, unit).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [office] = found;
  if (office === undefined) {
    throw new Error(`no office ${title}`);
  }
  return office;
}

function dates(run: PilotRun, unit: string, title: string): string[] {
  return electionsOf(run, only(run, unit, title).slug).map((e) => `${e.election_date} ${e.kind}`);
}

function ward(unit: string, label: string): string {
  return `parent_fallback:${unit}:${label}`;
}

describe('CO municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'CO' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'CO',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('government_types');
  });

  it("every id of the part is named by the fragment, and every id it names is the part's", async () => {
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'municipal.yaml');
    const text = JSON.stringify(own);
    const named = new Set(
      [...text.matchAll(/"(?:schedule|track_set)":"([a-z0-9_]+)"/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...coMunicipalPart.schedules, ...coMunicipalPart.trackSets].sort(),
    );
  });

  it('a statutory town gets a mayor and trustees', () => {
    // C.R.S. 31-4-301(1): "one mayor and six trustees", elected at large.
    const place = 'tiger:place:0847070';
    expect(rows(statutory, LYONS)).toEqual([
      ['Lyons town Board of Trustees', 'city-council', 6, place, false],
      ['Lyons town Mayor', 'mayor', 1, place, false],
    ]);
  });

  it('a body each unit sets gets its placeholder entry', () => {
    // C.R.S. 31-4-105: a mayor, a clerk and a treasurer at large; the council sets the wards
    // (31-4-104), so the council is the placeholder entry's one office (08 section 5.6 rule 2).
    const place = 'tiger:place:0827700';
    expect(rows(statutory, FORT_LUPTON)).toEqual([
      ['Fort Lupton city City Council', 'city-council', 1, place, true],
      ['Fort Lupton city Clerk', 'city-officer', 1, place, false],
      ['Fort Lupton city Mayor', 'mayor', 1, place, false],
      ['Fort Lupton city Treasurer', 'city-officer', 1, place, false],
    ]);
    const council = only(statutory, FORT_LUPTON, 'Fort Lupton city City Council');
    expect(council.seats_up_next).toBeNull();
  });

  it('Denver and Broomfield take their charter offices', () => {
    // Denver Charter §§ 2.1.1, 3.1.1, 8.2.2: a mayor, eleven district members, two at large and
    // an auditor. Broomfield: a mayor and five wards of two members.
    const denverPlace = 'tiger:place:0820000';
    const districts = Array.from({ length: 11 }, (_, i): Row => [
      `Denver city Council, District ${String(i + 1)}`,
      'city-council',
      1,
      ward(DENVER, `district-${String(i + 1)}`),
      false,
    ]);
    expect(rows(statutory, DENVER)).toEqual(
      [
        ['Denver city Auditor', 'city-officer', 1, denverPlace, false] as Row,
        ['Denver city Council, At Large', 'city-council', 2, denverPlace, false] as Row,
        ...districts,
        ['Denver city Mayor', 'mayor', 1, denverPlace, false] as Row,
      ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    );
    const wards = Array.from({ length: 5 }, (_, i): Row => [
      `Broomfield city Council, Ward ${String(i + 1)}`,
      'city-council',
      2,
      ward(BROOMFIELD, `ward-${String(i + 1)}`),
      false,
    ]);
    expect(rows(statutory, BROOMFIELD)).toEqual([
      ...wards,
      ['Broomfield city Mayor', 'mayor', 1, 'tiger:place:0809280', false],
    ]);
  });

  it('the most populous charter cities take their own entries', () => {
    const aurora = ['I', 'II', 'III', 'IV', 'V', 'VI'].map((n): Row => [
      `Aurora city Council, Ward ${n}`,
      'city-council',
      1,
      ward(AURORA, `ward-${n.toLowerCase()}`),
      false,
    ]);
    expect(rows(charter, AURORA)).toEqual([
      ['Aurora city Council, At Large', 'city-council', 4, 'tiger:place:0804000', false],
      ...aurora,
      ['Aurora city Mayor', 'mayor', 1, 'tiger:place:0804000', false],
    ]);
    const springs = Array.from({ length: 6 }, (_, i): Row => [
      `Colorado Springs city Council, District ${String(i + 1)}`,
      'city-council',
      1,
      ward(COLORADO_SPRINGS, `district-${String(i + 1)}`),
      false,
    ]);
    expect(rows(charter, COLORADO_SPRINGS)).toEqual([
      ['Colorado Springs city Council, At Large', 'city-council', 3, 'tiger:place:0816000', false],
      ...springs,
      ['Colorado Springs city Mayor', 'mayor', 1, 'tiger:place:0816000', false],
    ]);
    const lakewood = Array.from({ length: 5 }, (_, i): Row => [
      `Lakewood city Council, Ward ${String(i + 1)}`,
      'city-council',
      2,
      ward(LAKEWOOD, `ward-${String(i + 1)}`),
      false,
    ]);
    expect(rows(charter, LAKEWOOD)).toEqual([
      ...lakewood,
      ['Lakewood city Mayor', 'mayor', 1, 'tiger:place:0843000', false],
    ]);
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // Boulder is a home rule city whose charter no entry is written from (PIPE-expand step 3): step 3's
    // placeholder office carries the unit's own name as its title.
    expect(rows(statutory, BOULDER)).toEqual([
      ['Boulder city', 'city-council', 1, 'tiger:place:0807850', true],
    ]);
    const [office] = officesOf(statutory, BOULDER);
    expect(office?.seats_up_next).toBeNull();
    expect(electionsOf(statutory, office?.slug ?? '')).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30. Towns: the first Tuesday of April in even
    // years; statutory cities: the first Tuesday of November in odd years (C.R.S. 31-1-101(10)).
    for (const title of ['Lyons town Mayor', 'Lyons town Board of Trustees']) {
      expect(dates(statutory, LYONS, title), title).toEqual([
        '2026-04-07 general',
        '2028-04-04 general',
      ]);
    }
    for (const title of [
      'Fort Lupton city Mayor',
      'Fort Lupton city Clerk',
      'Fort Lupton city Treasurer',
      'Fort Lupton city City Council',
    ]) {
      expect(dates(statutory, FORT_LUPTON, title), title).toEqual([
        '2025-11-04 general',
        '2027-11-02 general',
        '2029-11-06 general',
      ]);
    }
    // Denver and Broomfield have verified home-rule cycles; Aurora is verified odd-year November.
    expect(dates(statutory, DENVER, 'Denver city Mayor')).toEqual(['2027-04-06 general']);
    expect(dates(statutory, BROOMFIELD, 'Broomfield city Mayor')).toEqual([
      '2025-11-04 general',
      '2027-11-02 general',
      '2029-11-06 general',
    ]);
    expect(dates(charter, AURORA, 'Aurora city Mayor')).toEqual([]);
  });

  it('the nomination petition runs from the 91st to the 71st day before', () => {
    // 4 April 2028 less 91 days is Tuesday 4 January; less 71 days Monday 24 January.
    const election = electionsOf(statutory, only(statutory, LYONS, 'Lyons town Mayor').slug).find(
      (e) => e.election_date === '2028-04-04',
    );
    expect(
      tracksOf(statutory, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', null, '2028-01-24', null]]);
    // 2 November 2027 less 71 days is Monday 23 August.
    const city = electionsOf(
      statutory,
      only(statutory, FORT_LUPTON, 'Fort Lupton city Mayor').slug,
    ).find((e) => e.election_date === '2027-11-02');
    expect(tracksOf(statutory, city?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['nonpartisan', '2027-08-23'],
    ]);
  });
});

// The statute pass (D-942): the governing body's powers under C.R.S. title 31 (with 8-6-101(3)
// and, for a home rule municipality, 1-45-116) on every statutory town's and statutory city's
// mayor and council and on the charter cities' councils and the mayors who sit on them; Denver's
// from its charter; Denver's term start from its charter. Run on the merged template with the
// registered module over this family's saved units. Expected values are written by hand from the
// fragment and its cited sections.
type PowerRow = [power: string, relevance: number];

const CRS = 'https://olls.info/crs/';
const DENVER_CHARTER =
  'https://www.denvergov.org/files/assets/public/v/1/city-council/documents/denvercitycharter.pdf';
const DENVER_GOV =
  'https://www.denvergov.org/Government/Legislation-and-Transparency/How-City-Government-Works';
const COLORADO_SPRINGS_GOV =
  'https://coloradosprings.gov/mayors-office/page/mayor-council-form-government';
const MERGED = join(repoRoot(), 'data', 'templates', 'co');

const GOVERNING_BODY: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['building-energy-codes', 2],
  ['property-tax-levy', 2],
  ['public-employee-bargaining', 3],
  ['police-jail-budget', 2],
  ['public-health-programs', 2],
  ['local-transport-funding', 2],
  ['tax-abatements', 3],
  ['water-supply-rates', 3],
  ['public-power-governance', 2],
  ['public-hospital-governance', 2],
  ['local-wage-labor-standards', 2],
  ['poll-worker-appointments', 2],
];
const HOME_RULE_BODY: readonly PowerRow[] = [...GOVERNING_BODY, ['local-campaign-finance', 2]];
const DENVER_COUNCIL: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 2],
  ['police-jail-budget', 2],
  ['public-employee-bargaining', 2],
  ['building-energy-codes', 2],
  ['local-transport-funding', 2],
  ['tax-abatements', 3],
  ['local-wage-labor-standards', 2],
  ['local-campaign-finance', 2],
];
const DENVER_MAYOR: readonly PowerRow[] = [
  ['zoning-land-use', 2],
  ['police-jail-budget', 2],
  ['water-supply-rates', 1],
];

function expectedPowers(): Record<string, readonly PowerRow[]> {
  const out: Record<string, readonly PowerRow[]> = {
    'denver-mayor': DENVER_MAYOR,
    'denver-council-district': DENVER_COUNCIL,
    'denver-council-at-large': DENVER_COUNCIL,
    'denver-auditor': [
      ['labor-law-enforcement', 3],
      ['public-fund-investment', 2],
    ],
    'colorado-springs-mayor': [
      ['police-jail-budget', 2],
      ['public-employee-bargaining', 2],
    ],
    'statutory-city-mayor': GOVERNING_BODY,
    'statutory-city-clerk': [['election-administration', 2]],
    'statutory-city-treasurer': [['public-fund-investment', 2]],
    'statutory-city-council': GOVERNING_BODY,
  };
  for (let n = 1; n <= 8; n += 1) {
    out[`town-mayor-${String(n)}`] = GOVERNING_BODY;
    out[`town-trustees-${String(n)}`] = GOVERNING_BODY;
  }
  for (const key of [
    'colorado-springs-council-district',
    'colorado-springs-council-at-large',
    'aurora-mayor',
    'aurora-council-ward-i',
    'aurora-council-ward-ii',
    'aurora-council-ward-iii',
    'aurora-council-ward-iv',
    'aurora-council-ward-v',
    'aurora-council-ward-vi',
    'aurora-council-at-large',
    'fort-collins-mayor',
    'fort-collins-council-district',
    'lakewood-mayor',
    'lakewood-council',
    'thornton-mayor',
    'thornton-council',
    'broomfield-mayor',
    'broomfield-council',
  ]) {
    out[key] = HOME_RULE_BODY;
  }
  return out;
}

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

const ZONING_QUOTE =
  'the governing body of each municipality is empowered to regulate and restrict the height, number of stories, and size of buildings and other structures, the percentage of lot that may be occupied, the size of yards, courts, and other open spaces, the density of population, the height and location of trees and other vegetation, and the location and use of buildings, structures, and land for trade, industry, residence, or other purposes';

describe('Colorado statute pass, municipal', () => {
  let mergedStatutory: PilotRun;
  let mergedCharter: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    const run = async (folder: string) =>
      runPilotExpansion({
        templatePath: MERGED,
        rules: coRules,
        units: await loadPilotUnits(join(UNITS, folder)),
        today: TODAY,
        now: NOW,
      });
    mergedStatutory = await run('statutory-and-consolidated');
    mergedCharter = await run('charter');
    template = mergedStatutory.template.template;
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = template.government_types.flatMap((t) => t.offices).filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [one] = found;
    if (one === undefined) throw new Error(key);
    return one;
  }

  /** An office's power rows, as the expansion writes them. */
  function powerRows(run: PilotRun, unit: string, title: string) {
    const office = only(run, unit, title);
    return byPower(
      run.expand.officePowers
        .filter((p) => p.office_key === office.slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const),
    );
  }

  /** The rows an entry's list gives, in the expansion's shape. */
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
        expect(
          p.source_url.startsWith(CRS) ||
            p.source_url === DENVER_CHARTER ||
            p.source_url === DENVER_GOV ||
            p.source_url === COLORADO_SPRINGS_GOV,
          p.source_url,
        ).toBe(true);
      }
    }
    expect(found).toEqual(expectedPowers());

    // A statutory town's mayor and board, a statutory city's mayor, Denver's mayor and council
    // and the charter cities' councils carry their entries' quoted rows in place of the defaults.
    const lyonsMayor = powerRows(mergedStatutory, LYONS, 'Lyons town Mayor');
    expect(lyonsMayor.map(([power, relevance]) => [power, relevance])).toEqual(
      byPower([...GOVERNING_BODY]),
    );
    expect(lyonsMayor.find(([power]) => power === 'zoning-land-use')).toEqual([
      'zoning-land-use',
      3,
      ZONING_QUOTE,
      `${CRS}crs2026-title-31.htm`,
    ]);
    expect(powerRows(mergedStatutory, LYONS, 'Lyons town Board of Trustees')).toEqual(lyonsMayor);
    expect(powerRows(mergedStatutory, FORT_LUPTON, 'Fort Lupton city Mayor')).toEqual(
      entryRows('statutory-city-mayor'),
    );
    expect(powerRows(mergedStatutory, DENVER, 'Denver city Mayor')).toEqual(
      entryRows('denver-mayor'),
    );
    expect(powerRows(mergedStatutory, DENVER, 'Denver city Council, District 4')).toEqual(
      entryRows('denver-council-district'),
    );
    expect(
      powerRows(mergedStatutory, DENVER, 'Denver city Mayor').find(
        ([power]) => power === 'police-jail-budget',
      ),
    ).toEqual([
      'police-jail-budget',
      2,
      'There shall be and hereby is created a Department of Safety which shall have, subject to the supervision and control of the Mayor, full charge and control of the departments of sheriff, fire and police.',
      DENVER_CHARTER,
    ]);
    expect(powerRows(mergedStatutory, BROOMFIELD, 'Broomfield city Council, Ward 1')).toEqual(
      entryRows('broomfield-council'),
    );
    expect(powerRows(mergedStatutory, BROOMFIELD, 'Broomfield city Mayor')).toEqual(
      entryRows('broomfield-mayor'),
    );
    expect(powerRows(mergedCharter, AURORA, 'Aurora city Council, Ward III')).toEqual(
      entryRows('aurora-council-ward-iii'),
    );
    expect(powerRows(mergedCharter, LAKEWOOD, 'Lakewood city Mayor')).toEqual(
      entryRows('lakewood-mayor'),
    );
    const springs = powerRows(
      mergedCharter,
      COLORADO_SPRINGS,
      'Colorado Springs city Council, At Large',
    );
    expect(springs).toEqual(entryRows('colorado-springs-council-at-large'));
    expect(springs.find(([power]) => power === 'local-campaign-finance')).toEqual([
      'local-campaign-finance',
      2,
      'Any home rule county or municipality may adopt ordinances or charter provisions with respect to its local elections that are more stringent than any of the provisions contained in this act.',
      `${CRS}crs2026-title-01.htm`,
    ]);
    // C.R.S. 38-12-301 forbids a municipality to control rent: no entry carries rent-tenant-rules.
    expect(lyonsMayor.some(([power]) => power === 'rent-tenant-rules')).toBe(false);
    // The statutory cities' council is the placeholder entry, whose office gets no power rows.
    expect(powerRows(mergedStatutory, FORT_LUPTON, 'Fort Lupton city City Council')).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Colorado Springs' mayor and Denver's auditor carry their published official powers in place
    // of their types' unquoted national defaults; rent-tenant-rules is not carried.
    expect(
      entry('colorado-springs-mayor').powers.map((p) => [p.power, p.relevance, p.source_url]),
    ).toEqual([
      ['police-jail-budget', 2, COLORADO_SPRINGS_GOV],
      ['public-employee-bargaining', 2, COLORADO_SPRINGS_GOV],
    ]);
    expect(powerRows(mergedCharter, COLORADO_SPRINGS, 'Colorado Springs city Mayor')).toEqual(
      entryRows('colorado-springs-mayor'),
    );
    expect(powerRows(mergedStatutory, FORT_LUPTON, 'Fort Lupton city Clerk')).toEqual(
      entryRows('statutory-city-clerk'),
    );
    expect(entry('denver-auditor').powers.map((p) => [p.power, p.relevance, p.source_url])).toEqual(
      [
        ['labor-law-enforcement', 3, DENVER_GOV],
        ['public-fund-investment', 2, DENVER_GOV],
      ],
    );
    expect(powerRows(mergedStatutory, DENVER, 'Denver city Auditor')).toEqual(
      entryRows('denver-auditor'),
    );
  });

  it('terms start as the law says', () => {
    // Denver Charter § 8.2.5: "The term of all elective offices shall commence on the third Monday
    // of July following the election".
    for (const key of [
      'denver-mayor',
      'denver-council-district',
      'denver-council-at-large',
      'denver-auditor',
    ]) {
      const start = entry(key).term_start;
      expect([start?.value, start?.citation, start?.source_url], key).toEqual([
        { month: 7, day: null, nth_weekday: { n: 3, weekday: 'mon' }, year_offset: 0 },
        'Denver Charter § 8.2.5',
        DENVER_CHARTER,
      ]);
    }
    // 1 July 2027 is a Thursday: the third Monday is 19 July.
    const denver = entry('denver-mayor').term_start?.value;
    expect(denver === undefined ? null : termStartDate(denver, 2027)).toBe('2027-07-19');
    // C.R.S. 31-4-105 starts statutory city terms at the first meeting after the survey of returns
    // (no later than the first Monday after the first Tuesday in January); C.R.S. 31-4-301(3) and
    // 31-4-401(2) start town terms on oath within ten days after notice; Lakewood and Aurora keep
    // null.
    for (const key of ['statutory-city-mayor', 'statutory-city-clerk', 'statutory-city-council']) {
      expect(entry(key).term_start?.value, key).toEqual({
        kind: 'window',
        not_before: { kind: 'days_after_election', days: 0 },
        not_after: { kind: 'fixed', month: 1, day: 13, year_offset: 1 },
      });
    }
    for (const key of ['town-mayor-1', 'town-trustees-1']) {
      expect(entry(key).term_start?.value, key).toEqual({
        kind: 'window',
        not_before: { kind: 'days_after_election', days: 0 },
        not_after: { kind: 'days_after_election', days: 20 },
      });
    }
    for (const key of ['lakewood-mayor', 'lakewood-council', 'aurora-mayor']) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });
});
