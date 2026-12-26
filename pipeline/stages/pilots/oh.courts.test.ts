// Ohio's courts family (D-950, D-951): its fragment checked alone, the entries it took from the single
// file (none: the single file has no court office), and its court offices expanded over the captured
// county rows of Cuyahoga (39035), Franklin (39049), Harrison (39067) and Mercer (39107) with the
// state's module composed with the family's part. Every expected value is written by hand from
// data/templates/oh/courts.yaml, the Revised Code sections it cites and the rules modules.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ohRules } from '@citizenrun/rules/states/oh';
import { ohBaseRules } from '@citizenrun/rules/states/oh/base';
import { ohCourtsPart } from '@citizenrun/rules/states/oh/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'oh', 'courts.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'oh',
  'single-file',
  'zz-oh.yaml',
);
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'oh', 'courts');

const CUYAHOGA = 'census:172248';
const FRANKLIN = 'census:172250';
const HARRISON = 'census:172255';
const MERCER = 'census:132376';

/** Ohio's 88 counties (R.C. 2501.01 places each in one appellate district). */
const COUNTIES = [
  'Adams',
  'Allen',
  'Ashland',
  'Ashtabula',
  'Athens',
  'Auglaize',
  'Belmont',
  'Brown',
  'Butler',
  'Carroll',
  'Champaign',
  'Clark',
  'Clermont',
  'Clinton',
  'Columbiana',
  'Coshocton',
  'Crawford',
  'Cuyahoga',
  'Darke',
  'Defiance',
  'Delaware',
  'Erie',
  'Fairfield',
  'Fayette',
  'Franklin',
  'Fulton',
  'Gallia',
  'Geauga',
  'Greene',
  'Guernsey',
  'Hamilton',
  'Hancock',
  'Hardin',
  'Harrison',
  'Henry',
  'Highland',
  'Hocking',
  'Holmes',
  'Huron',
  'Jackson',
  'Jefferson',
  'Knox',
  'Lake',
  'Lawrence',
  'Licking',
  'Logan',
  'Lorain',
  'Lucas',
  'Madison',
  'Mahoning',
  'Marion',
  'Medina',
  'Meigs',
  'Mercer',
  'Miami',
  'Monroe',
  'Montgomery',
  'Morgan',
  'Morrow',
  'Muskingum',
  'Noble',
  'Ottawa',
  'Paulding',
  'Perry',
  'Pickaway',
  'Pike',
  'Portage',
  'Preble',
  'Putnam',
  'Richland',
  'Ross',
  'Sandusky',
  'Scioto',
  'Seneca',
  'Shelby',
  'Stark',
  'Summit',
  'Trumbull',
  'Tuscarawas',
  'Union',
  'Van Wert',
  'Vinton',
  'Warren',
  'Washington',
  'Wayne',
  'Williams',
  'Wood',
  'Wyandot',
];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature,
 * the federal block and the party committee), which no Ohio module exports: a stand-in part gives them no contest and no
 * track, so the merged fragment validates and expands with the real module.
 */
function stubPart(fragment: FragmentTemplate, module: StateRules): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [
    ...legislature,
    federal.us_house,
    federal.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      module.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      module.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

const MODULE: StateRules = composeStateRules({
  state: 'OH',
  holidays: (year) => ohBaseRules.holidays(year),
  base: ohBaseRules,
  parts: [ohCourtsPart],
});

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT, { stubKinds: { municipality: 'city' } });
  rules = composeStateRules({
    state: 'OH',
    holidays: (year) => ohBaseRules.holidays(year),
    base: ohBaseRules,
    parts: [ohCourtsPart, stubPart(fragment, MODULE)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'oh-courts-'));
  const templatePath = join(scratch, 'oh.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
}, 60_000);

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

function countyEntries(): readonly OfficeEntry[] {
  return only(fragment.template.government_types.filter((t) => t.key === 'county')).offices;
}

/** The keys of the county entries whose pattern matches `<name> County`. */
function entriesOf(name: string): string[] {
  return countyEntries()
    .filter(
      (e) =>
        e.applies_to?.name_pattern != null &&
        new RegExp(e.applies_to.name_pattern).test(`${name} County`),
    )
    .map((e) => e.key);
}

const view = (key: string) =>
  officesOf(run, key).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.seats_up_next,
    o.term_years,
    o.partisan,
    o.district_key,
  ]);

const electionView = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

function officeSlug(jurisdiction: string, title: string): string {
  return only(officesOf(run, jurisdiction).filter((o) => o.title === title)).slug;
}

describe('Ohio courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'OH' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'OH',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Only the fixture's legislature and federal block were stubbed, and the county and municipality
    // types for the extension entries.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:county',
        'government_types:municipality',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
    // Every id the fragment names is the base module's or the part's, and the part's is named.
    const entries = templateOfficeEntries(fragment.template).map(({ entry }) => entry);
    const courts = entries.filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
    // The fragment's 24 statewide entries (14 appellate, 10 trial courts on township unions), 87 county
    // entries (including single-division R.C. 2301.02 start-day splits) and 11 municipality entries.
    expect(courts).toHaveLength(122);
    for (const entry of courts) {
      expect(MODULE.schedules).toContain(entry.schedule);
      expect(MODULE.trackSets).toContain(entry.track_set);
    }
    expect(courts.some((e) => e.track_set === 'oh_court_appeals')).toBe(true);
  });

  it('the moved entries are unchanged', async () => {
    // The single file holds no court office, no county set and no court entry to move: the family's
    // entries are all new, and none of its keys is a key of the single file.
    const single = StateTemplateSchema.parse(
      parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'oh.yaml'),
    );
    const singleEntries = templateOfficeEntries(single).map(({ entry }) => entry);
    expect(singleEntries.filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type))).toEqual(
      [],
    );
    expect(single.county_sets).toEqual([]);
    const singleKeys = new Set(singleEntries.map((e) => e.key));
    const fragmentKeys = templateOfficeEntries(fragment.template).map(({ entry }) => entry.key);
    expect(fragmentKeys.filter((key) => singleKeys.has(key))).toEqual([]);
  });

  it('every county is in one appellate district and has its common pleas judges', () => {
    // R.C. 2501.01: twelve districts covering the 88 counties, whose GEOIDs are 39001 to 39175 by odd
    // numbers in alphabetical order.
    const sets = fragment.template.county_sets.filter((s) => s.id.endsWith('-appellate-district'));
    expect(sets).toHaveLength(12);
    const members = sets.flatMap((s) => s.counties);
    expect(members).toHaveLength(88);
    expect([...members].sort()).toEqual(
      COUNTIES.map((_, i) => `39${String(2 * i + 1).padStart(3, '0')}`),
    );
    // The judges of the twelve courts sum to 69 (R.C. 2501.02(B) and 2501.011 to 2501.013).
    const appeals = fragment.template.statewide.filter(
      (e) => e.district !== null && e.office_type === 'state-appellate-judge',
    );
    expect(appeals.map((e) => e.seats.count?.value)).toEqual([6, 5, 4, 4, 6, 5, 4, 12, 5, 8, 5, 5]);
    // R.C. 2301.02: 311 judges in all, each county's in one office or, where R.C. 2301.03 elects
    // judges to a division, one office for each division; Champaign's probate judge is a judge of its
    // domestic relations-juvenile-probate division (R.C. 2301.03(DD)), so 312 seats; with the six
    // judges of Cuyahoga's juvenile court division (R.C. 2153.02), elected apart from them, 318.
    const commonPleas = countyEntries().filter((e) => e.key.startsWith('common-pleas-'));
    let judges = 0;
    for (const name of COUNTIES) {
      const entries = commonPleas.filter((e) => entriesOf(name).includes(e.key));
      expect(entries.length, name).toBeGreaterThanOrEqual(1);
      expect(new Set(entries.map((e) => e.title)).size, name).toBe(entries.length);
      judges += entries.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0);
    }
    expect(judges).toBe(318);
    // R.C. 2101.02 and 2301.02: a probate judge in every county but the six whose common pleas judge
    // does the probate work and Champaign (R.C. 2301.03(DD)); Cuyahoga has two (R.C. 2101.021).
    const noProbate = ['Champaign', 'Harrison', 'Henry', 'Morgan', 'Morrow', 'Noble', 'Wyandot'];
    for (const name of COUNTIES) {
      const probate = entriesOf(name).filter((key) => key.startsWith('probate-judge'));
      const want = noProbate.includes(name)
        ? []
        : name === 'Cuyahoga'
          ? ['probate-judge-cuyahoga']
          : ['probate-judge'];
      expect(probate, name).toEqual(want);
    }
  });

  it('each saved unit expands to its offices', () => {
    // Window 2025-10-12 to 2029-11-15; the next general that elects each office.
    expect(view('state:OH')).toEqual([
      [
        'Chief Justice of the Supreme Court of Ohio',
        'state-appellate-judge',
        1,
        1,
        6,
        true,
        'tiger:state:39',
      ],
      [
        'Justice of the Supreme Court of Ohio',
        'state-appellate-judge',
        6,
        2,
        6,
        true,
        'tiger:state:39',
      ],
      [
        'Judge of the Eighth District Court of Appeals',
        'state-appellate-judge',
        12,
        4,
        6,
        true,
        'county_union:OH:eighth-appellate-district',
      ],
      [
        'Judge of the Seventh District Court of Appeals',
        'state-appellate-judge',
        4,
        1,
        6,
        true,
        'county_union:OH:seventh-appellate-district',
      ],
      [
        'Judge of the Tenth District Court of Appeals',
        'state-appellate-judge',
        8,
        4,
        6,
        true,
        'county_union:OH:tenth-appellate-district',
      ],
      [
        'Judge of the Third District Court of Appeals',
        'state-appellate-judge',
        4,
        2,
        6,
        true,
        'county_union:OH:third-appellate-district',
      ],
    ]);
    // Single-seat common pleas and probate judges have known six-year cycles.
    expect(view(MERCER)).toEqual([
      ['Celina Municipal Court Judge', 'trial-judge', 1, 1, 6, false, 'tiger:county:39107'],
      [
        'Mercer County Court of Common Pleas Judge',
        'trial-judge',
        1,
        1,
        6,
        false,
        'tiger:county:39107',
      ],
      [
        'Mercer County Court of Common Pleas, Probate Division Judge',
        'trial-judge',
        1,
        1,
        6,
        false,
        'tiger:county:39107',
      ],
    ]);
    // Harrison's county court (R.C. 1907.11(A)): its one judge's next general is 2030.
    expect(view(HARRISON)).toEqual([
      ['Harrison County County Court Judge', 'trial-judge', 1, 1, 6, false, 'tiger:county:39067'],
      [
        'Harrison County Court of Common Pleas Judge',
        'trial-judge',
        1,
        1,
        6,
        false,
        'tiger:county:39067',
      ],
    ]);
    // R.C. 2301.03(A) elects seven of Franklin's 24 judges to the division of domestic relations.
    expect(view(FRANKLIN)).toEqual([
      [
        'Franklin County Court of Common Pleas, Domestic Relations Division Judge',
        'trial-judge',
        7,
        null,
        6,
        false,
        'tiger:county:39049',
      ],
      [
        'Franklin County Court of Common Pleas, General Division Judge',
        'trial-judge',
        17,
        null,
        6,
        false,
        'tiger:county:39049',
      ],
      [
        'Franklin County Court of Common Pleas, Probate Division Judge',
        'trial-judge',
        1,
        1,
        6,
        false,
        'tiger:county:39049',
      ],
      [
        'Franklin County Municipal Court Judge',
        'trial-judge',
        15,
        9,
        6,
        false,
        'tiger:county:39049',
      ],
    ]);
    // R.C. 2301.03(L)(1) elects five of Cuyahoga's 39 judges to the division of domestic relations.
    expect(view(CUYAHOGA)).toEqual([
      [
        'Cuyahoga County Court of Common Pleas, Domestic Relations Division Judge',
        'trial-judge',
        5,
        5,
        6,
        false,
        'tiger:county:39035',
      ],
      [
        'Cuyahoga County Court of Common Pleas, General Division Judge',
        'trial-judge',
        34,
        null,
        6,
        false,
        'tiger:county:39035',
      ],
      [
        'Cuyahoga County Court of Common Pleas, Juvenile Court Division Judge',
        'trial-judge',
        6,
        null,
        6,
        false,
        'tiger:county:39035',
      ],
      [
        'Cuyahoga County Court of Common Pleas, Probate Division Judge',
        'trial-judge',
        2,
        null,
        6,
        false,
        'tiger:county:39035',
      ],
    ]);
  });

  it('courts of appeals sit on their county unions', () => {
    // One exact district per set an office stands on, narrowed to the captured counties, by key.
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:'))
      .map((d) => [d.source_key, d.name, d.geometry_quality]);
    expect(unions).toEqual([
      ['county_union:OH:eighth-appellate-district', 'Eighth Appellate District', 'exact'],
      ['county_union:OH:seventh-appellate-district', 'Seventh Appellate District', 'exact'],
      ['county_union:OH:tenth-appellate-district', 'Tenth Appellate District', 'exact'],
      ['county_union:OH:third-appellate-district', 'Third Appellate District', 'exact'],
    ]);
    // The Tenth District elects two judges in 2026 and four in 2028 (R.C. 2501.02(B), 2501.012(C)),
    // at the even years' party primaries and generals (R.C. 3501.01(C), (E)).
    const tenth = officeSlug('state:OH', 'Judge of the Tenth District Court of Appeals');
    expect(electionView(tenth)).toEqual([
      ['2026-05-05', 'primary', 'democratic'],
      ['2026-05-05', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2028-03-21', 'primary', 'democratic'],
      ['2028-03-21', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('elections follow the schedules', () => {
    // The chief justice: elected in 2022 and every six years after (R.C. 2503.02).
    const chief = officeSlug('state:OH', 'Chief Justice of the Supreme Court of Ohio');
    expect(electionView(chief)).toEqual([
      ['2028-03-21', 'primary', 'democratic'],
      ['2028-03-21', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    // Two justices in each even year (R.C. 2503.03).
    const justices = officeSlug('state:OH', 'Justice of the Supreme Court of Ohio');
    expect(electionView(justices)).toEqual(
      electionView(officeSlug('state:OH', 'Judge of the Tenth District Court of Appeals')),
    );
    // The Franklin County Municipal Court: three judges in 2025 (1971's three), nine in 2027 (1967's
    // seven, 1991's and 1997's) and three in 2029 (1969's two and 1975's), at the odd years' generals.
    const franklinMunicipal = officeSlug(FRANKLIN, 'Franklin County Municipal Court Judge');
    expect(electionView(franklinMunicipal)).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    // The Celina Municipal Court: one judge from 1957, every six years: 2029.
    const celina = officeSlug(MERCER, 'Celina Municipal Court Judge');
    expect(electionView(celina)).toEqual([['2029-11-06', 'general', null]]);
    // Multi-seat common pleas divisions without per-seat stagger have no election years yet.
    for (const [unit, title] of [
      [FRANKLIN, 'Franklin County Court of Common Pleas, General Division Judge'],
      [FRANKLIN, 'Franklin County Court of Common Pleas, Domestic Relations Division Judge'],
      [CUYAHOGA, 'Cuyahoga County Court of Common Pleas, General Division Judge'],
    ] as const) {
      expect(electionView(officeSlug(unit, title)), title).toEqual([]);
    }
    // Single-seat probate (R.C. 2101.02) and Harrison common pleas follow their 2026/2032 cycle.
    for (const [unit, title] of [
      [FRANKLIN, 'Franklin County Court of Common Pleas, Probate Division Judge'],
      [HARRISON, 'Harrison County Court of Common Pleas Judge'],
    ] as const) {
      expect(electionView(officeSlug(unit, title)), title).toEqual([
        ['2026-05-05', 'primary', 'democratic'],
        ['2026-05-05', 'primary', 'republican'],
        ['2026-11-03', 'general', null],
        ['2032-03-16', 'primary', 'democratic'],
        ['2032-03-16', 'primary', 'republican'],
        ['2032-11-02', 'general', null],
      ]);
    }
  });

  it('a court of appeals candidate files on the published 2026 dates', () => {
    const tenth = officeSlug('state:OH', 'Judge of the Tenth District Court of Appeals');
    const primary = only(
      electionsOf(run, tenth).filter(
        (e) => e.election_date === '2026-05-05' && e.party === 'democratic',
      ),
    );
    // The 2026 Franklin County schedule: declarations at 4 p.m. on 4 February, write-ins on
    // 23 February (the 72nd day, Sunday 22 February, moved by R.C. 1.14).
    expect(
      tracksOf(run, primary.source_key).map((t) => [t.track, t.closes_on, t.where_to_file]),
    ).toEqual([
      [
        'party_primary',
        '2026-02-04',
        "the board of elections of the county holding the major portion of the district's population",
      ],
      [
        'write_in',
        '2026-02-23',
        "the board of elections of the most populous county of the court's district",
      ],
    ]);
  });
});

// The statute pass on the merged template (data/templates/oh/, every family's fragment), expanded with
// the registered module over the same saved units and over the pass's own (Belmont and Lawrence
// counties, Lakewood city and Lawrence County's fourteen townships). Expected values are written by
// hand from the courts fragment and the Revised Code sections it cites (D-942: O-D for the term
// starts). Ohio puts no judge to a retention vote (Ohio Const. art. IV, sec. 6(A)), so no retention
// case is written; its trial courts on unions are the municipal and county courts whose territory is
// whole townships (08 section 5.6 rule 5).
describe('Ohio statute pass, court', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'oh');
  const RC = 'https://codes.ohio.gov/ohio-revised-code/section-';
  const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);
  const BAIL_COMMON_PLEAS = {
    power_id: 'bail-and-sentencing',
    relevance: 3,
    quote:
      'The court of common pleas has original jurisdiction of all crimes and offenses, except in cases of minor offenses the exclusive jurisdiction of which is vested in courts inferior to the court of common pleas.',
    source_url: `${RC}2931.03`,
  };
  const BAIL_MUNICIPAL = {
    power_id: 'bail-and-sentencing',
    relevance: 3,
    quote:
      'The municipal court has jurisdiction to hear misdemeanor cases committed within its territory',
    source_url: `${RC}1901.20`,
  };
  const BAIL_JUVENILE = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote:
      'the juvenile court has original jurisdiction under the Revised Code: (1) To hear and determine all cases of misdemeanors charging adults with any act or omission with respect to any child',
    source_url: `${RC}2151.23`,
  };
  const BAIL_APPEALS = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote:
      'The appellate court may increase, reduce, or otherwise modify a sentence that is appealed under this section or may vacate the sentence and remand the matter to the sentencing court for resentencing.',
    source_url: `${RC}2953.08`,
  };
  const BAIL_SUPREME = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote:
      'the supreme court shall review upon appeal the sentence of death at the same time that they review the other issues in the case.',
    source_url: `${RC}2929.05`,
  };
  const BAIL_COUNTY = {
    power_id: 'bail-and-sentencing',
    relevance: 3,
    quote: 'a county court has jurisdiction of all misdemeanor cases.',
    source_url: `${RC}1907.02`,
  };
  const HOUSING = {
    power_id: 'housing-court',
    relevance: 2,
    quote:
      "any judge of a county or municipal court or a court of common pleas, within the judge's proper area of jurisdiction, may inquire about persons who make unlawful and forcible entry into lands or tenements and detain them",
    source_url: `${RC}1923.01`,
  };

  const STATUTE_FIXTURE = join(FIXTURE, '..', 'statute', 'courts');
  const BELMONT = 'census:132367';
  const LAWRENCE = 'census:172261';
  const LAKEWOOD = 'census:132415';

  let merged: StateTemplate;
  let statute: PilotRun;
  let saved: PilotRun;

  beforeAll(async () => {
    merged = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(MERGED), 'data/templates/oh'),
    );
    statute = await runPilotExpansion({
      templatePath: MERGED,
      rules: ohRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    saved = await runPilotExpansion({
      templatePath: MERGED,
      rules: ohRules,
      units: await loadPilotUnits(STATUTE_FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The court offices of a unit in the pass's own saved units. */
  function savedCourts(jurisdictionKey: string) {
    return officesOf(saved, jurisdictionKey)
      .filter((o) => COURT_TYPES.has(o.office_type_id))
      .toSorted((a, b) => a.title.localeCompare(b.title));
  }

  /** The named court offices of a unit in the pass's own saved units, with their elections. */
  function savedView(jurisdictionKey: string, titles: readonly string[]) {
    return savedCourts(jurisdictionKey)
      .filter((o) => titles.includes(o.title))
      .map((o) => [
        o.title,
        o.seats,
        o.seats_up_next,
        o.term_years,
        o.partisan,
        o.district_key,
        electionsOf(saved, o.slug).map((e) => [e.election_date, e.kind, e.party]),
      ]);
  }

  it('trial courts sit on their county unions', () => {
    // R.C. 1901.02(B) and (C)(1): the Ironton and Lawrence County municipal courts divide Lawrence
    // County's fourteen townships seven and seven; each set's members are those townships' county
    // subdivisions, so each court is a statewide office on its union (08 section 5.6 rules 5 and 12).
    const unions = saved.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:OH:') && d.source_key.endsWith('court'))
      .map((d) => [d.source_key, d.name, d.geometry_quality]);
    expect(unions).toEqual([
      ['county_union:OH:ironton-municipal-court', 'Ironton Municipal Court', 'exact'],
      [
        'county_union:OH:lawrence-county-municipal-court',
        'Lawrence County Municipal Court',
        'exact',
      ],
    ]);
    const sets = new Map(merged.county_sets.map((set) => [set.id, set.counties]));
    const ironton = sets.get('ironton-municipal-court') ?? [];
    const lawrence = sets.get('lawrence-county-municipal-court') ?? [];
    expect([ironton.length, lawrence.length]).toEqual([7, 7]);
    expect([...ironton, ...lawrence].every((g) => /^39087\d{5}$/.test(g))).toBe(true);
    expect(new Set([...ironton, ...lawrence]).size).toBe(14);
    // The unions' members are whole townships, ten-digit county subdivision GEOIDs (08 section 5.2):
    // Highland County's sixteen townships but Madison for the Hillsboro court, Madison alone for the
    // county court (R.C. 1901.02(B), 1907.01); Huron township for the Huron court, whose county
    // subdivision leaves out Sandusky as R.C. 1901.02(B) does.
    const hillsboro = sets.get('hillsboro-municipal-court') ?? [];
    const highland = sets.get('highland-county-court') ?? [];
    expect([hillsboro.length, highland.length]).toEqual([16, 1]);
    expect(new Set([...hillsboro, ...highland]).size).toBe(17);
    expect([...hillsboro, ...highland].every((g) => /^39071\d{5}$/.test(g))).toBe(true);
    expect(sets.get('huron-municipal-court')?.length).toBe(1);
    const trialUnions = merged.statewide.filter(
      (e) => e.office_type === 'trial-judge' && e.district !== null,
    );
    expect(trialUnions.map((e) => e.district?.county_union).sort()).toEqual(
      [...sets.keys()].filter((id) => !id.endsWith('-appellate-district')).sort(),
    );
    // One judge each, elected in 1951 and 1981 and every six years after (R.C. 1901.08): 2029.
    expect(
      savedView('state:OH', [
        'Ironton Municipal Court Judge',
        'Lawrence County Municipal Court Judge',
      ]),
    ).toEqual([
      [
        'Ironton Municipal Court Judge',
        1,
        1,
        6,
        false,
        'county_union:OH:ironton-municipal-court',
        [['2029-11-06', 'general', null]],
      ],
      [
        'Lawrence County Municipal Court Judge',
        1,
        1,
        6,
        false,
        'county_union:OH:lawrence-county-municipal-court',
        [['2029-11-06', 'general', null]],
      ],
    ]);
    // No county court sits in Lawrence County: its two municipal courts cover it (R.C. 1907.01).
    expect(savedCourts(LAWRENCE).map((o) => o.title)).toEqual([
      'Lawrence County Court of Common Pleas Judge',
      'Lawrence County Court of Common Pleas, Probate Division Judge',
    ]);
  });

  it('county courts and the courts of one city stand on their unit', () => {
    // Belmont County has no municipal court, so its county court district is the whole county
    // (R.C. 1907.01): three part-time judges, one elected in 1992 and two in 1994 (R.C. 1907.11(A)),
    // at the even years' generals with no primary (R.C. 1907.13(C)): one seat in 2028.
    expect(savedView(BELMONT, ['Belmont County County Court Judge'])).toEqual([
      [
        'Belmont County County Court Judge',
        3,
        1,
        6,
        false,
        'tiger:county:39013',
        [['2028-11-07', 'general', null]],
      ],
    ]);
    // The Lakewood Municipal Court's territory is the city (R.C. 1901.02(A)): one judge from 1955,
    // so 2027; its filing follows the city's charter or R.C. 1901.07(B) and gives no track yet.
    expect(savedView(LAKEWOOD, ['Lakewood Municipal Court Judge'])).toEqual([
      [
        'Lakewood Municipal Court Judge',
        1,
        1,
        6,
        false,
        'tiger:place:3941664',
        [['2027-11-02', 'general', null]],
      ],
    ]);
    const lakewood = only(savedCourts(LAKEWOOD));
    const general = only(electionsOf(saved, lakewood.slug));
    expect(tracksOf(saved, general.source_key)).toEqual([]);
    // The county court's general: the write-in declaration of R.C. 3513.041, 72 days before.
    const belmont = only(
      savedCourts(BELMONT).filter((o) => o.title === 'Belmont County County Court Judge'),
    );
    const belmontGeneral = only(electionsOf(saved, belmont.slug));
    expect(tracksOf(saved, belmontGeneral.source_key).map((t) => [t.track, t.closes_on])).toEqual([
      ['write_in', '2028-08-28'],
    ]);
    expect(powersOf(belmont.slug, saved)).toEqual([BAIL_COUNTY, HOUSING]);
    const ironton = only(
      savedCourts('state:OH').filter((o) => o.title === 'Ironton Municipal Court Judge'),
    );
    expect(powersOf(ironton.slug, saved)).toEqual([BAIL_MUNICIPAL, HOUSING]);
  });

  function courtsOf(jurisdictionKey: string) {
    return officesOf(statute, jurisdictionKey)
      .filter((o) => COURT_TYPES.has(o.office_type_id))
      .toSorted((a, b) => a.title.localeCompare(b.title));
  }

  function courtSlug(jurisdictionKey: string, title: string): string {
    return only(courtsOf(jurisdictionKey).filter((o) => o.title === title)).slug;
  }

  function powersOf(slug: string, from: PilotRun = statute) {
    return from.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => ({
        power_id: p.power_id,
        relevance: p.relevance,
        quote: p.quote,
        source_url: p.source_url,
      }));
  }

  function mergedEntry(key: string): OfficeEntry {
    return only(
      [...merged.statewide, ...merged.government_types.flatMap((t) => t.offices)].filter(
        (e) => e.key === key,
      ),
    );
  }

  it('courts of one county are county offices', () => {
    const view = (key: string) =>
      courtsOf(key).map((o) => [o.title, o.seats, o.term_years, o.partisan, o.district_key]);
    expect(view(FRANKLIN)).toEqual([
      [
        'Franklin County Court of Common Pleas, Domestic Relations Division Judge',
        7,
        6,
        false,
        'tiger:county:39049',
      ],
      [
        'Franklin County Court of Common Pleas, General Division Judge',
        17,
        6,
        false,
        'tiger:county:39049',
      ],
      [
        'Franklin County Court of Common Pleas, Probate Division Judge',
        1,
        6,
        false,
        'tiger:county:39049',
      ],
      ['Franklin County Municipal Court Judge', 15, 6, false, 'tiger:county:39049'],
    ]);
    // R.C. 2153.02: Cuyahoga's juvenile court division has six judges of its own.
    expect(view(CUYAHOGA)).toEqual([
      [
        'Cuyahoga County Court of Common Pleas, Domestic Relations Division Judge',
        5,
        6,
        false,
        'tiger:county:39035',
      ],
      [
        'Cuyahoga County Court of Common Pleas, General Division Judge',
        34,
        6,
        false,
        'tiger:county:39035',
      ],
      [
        'Cuyahoga County Court of Common Pleas, Juvenile Court Division Judge',
        6,
        6,
        false,
        'tiger:county:39035',
      ],
      [
        'Cuyahoga County Court of Common Pleas, Probate Division Judge',
        2,
        6,
        false,
        'tiger:county:39035',
      ],
    ]);
    // R.C. 2301.02: Harrison's one common pleas judge also serves as its probate judge. No municipal
    // court has territory in Harrison County, so its county court's district is the whole county
    // (R.C. 1907.01) and its judge an office of the county.
    expect(view(HARRISON)).toEqual([
      ['Harrison County County Court Judge', 1, 6, false, 'tiger:county:39067'],
      ['Harrison County Court of Common Pleas Judge', 1, 6, false, 'tiger:county:39067'],
    ]);
  });

  it('statute powers carry their quotes', () => {
    for (const [unit, title, want] of [
      [
        FRANKLIN,
        'Franklin County Court of Common Pleas, General Division Judge',
        [BAIL_COMMON_PLEAS, HOUSING],
      ],
      [MERCER, 'Mercer County Court of Common Pleas Judge', [BAIL_COMMON_PLEAS, HOUSING]],
      [HARRISON, 'Harrison County Court of Common Pleas Judge', [BAIL_COMMON_PLEAS, HOUSING]],
      [FRANKLIN, 'Franklin County Municipal Court Judge', [BAIL_MUNICIPAL, HOUSING]],
      [MERCER, 'Celina Municipal Court Judge', [BAIL_MUNICIPAL, HOUSING]],
      [
        CUYAHOGA,
        'Cuyahoga County Court of Common Pleas, Juvenile Court Division Judge',
        [BAIL_JUVENILE],
      ],
      ['state:OH', 'Judge of the Tenth District Court of Appeals', [BAIL_APPEALS]],
      ['state:OH', 'Chief Justice of the Supreme Court of Ohio', [BAIL_SUPREME]],
      ['state:OH', 'Justice of the Supreme Court of Ohio', [BAIL_SUPREME]],
    ] as const) {
      expect(powersOf(courtSlug(unit, title)), title).toEqual(want);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Domestic relations division judges carry R.C. 1923.01(A) housing-court jurisdiction at
    // relevance 1 (not the unquoted trial-judge defaults); probate division judges carry
    // R.C. 2101.23 contempt/order authority at relevance 1.
    const domesticHousing = {
      ...HOUSING,
      relevance: 1,
    };
    const probateBail = {
      power_id: 'bail-and-sentencing',
      relevance: 1,
      quote:
        "The probate judge may keep order in the judge's court and has authority throughout the state to compel performance of any duty incumbent upon any fiduciary appointed by or accounting to the judge. The probate judge may punish any contempt of the judge's authority as that contempt might be punished in the court of common pleas.",
      source_url: `${RC}2101.23`,
    };
    expect(
      powersOf(
        courtSlug(
          FRANKLIN,
          'Franklin County Court of Common Pleas, Domestic Relations Division Judge',
        ),
      ),
    ).toEqual([domesticHousing]);
    for (const [unit, title] of [
      [FRANKLIN, 'Franklin County Court of Common Pleas, Probate Division Judge'],
      [CUYAHOGA, 'Cuyahoga County Court of Common Pleas, Probate Division Judge'],
    ] as const) {
      expect(powersOf(courtSlug(unit, title)), title).toEqual([probateBail]);
    }
  });

  it('terms start as the law says', () => {
    // R.C. 2503.02, 2101.02, 1901.07(A) and 2301.03(CC)(1) and (Z)(1), each the year after the
    // election.
    for (const [key, value, electedIn, begins] of [
      ['chief-justice-of-the-supreme-court', { month: 1, day: 1 }, 2028, '2029-01-01'],
      ['probate-judge', { month: 2, day: 9 }, 2026, '2027-02-09'],
      ['municipal-court-judge-celina', { month: 1, day: 1 }, 2029, '2030-01-01'],
      ['county-municipal-court-judge-a', { month: 1, day: 1 }, 2029, '2030-01-01'],
      ['common-pleas-family-court-judge-logan', { month: 1, day: 2 }, 2028, '2029-01-02'],
      [
        'common-pleas-domestic-relations-juvenile-probate-judge-marion',
        { month: 2, day: 9 },
        2028,
        '2029-02-09',
      ],
      // R.C. 1907.13(C): a county court judge's term from the first day of January after.
      ['county-court-judge-a', { month: 1, day: 1 }, 2030, '2031-01-01'],
      ['muskingum-county-court-judge', { month: 1, day: 1 }, 2028, '2029-01-01'],
      ['ironton-municipal-court-judge', { month: 1, day: 1 }, 2029, '2030-01-01'],
      ['municipal-court-judge-lakewood', { month: 1, day: 1 }, 2027, '2028-01-01'],
      ['municipal-court-judge-findlay', { month: 1, day: 1 }, 2027, '2028-01-01'],
      ['probate-judge-cuyahoga', { month: 2, day: 9 }, 2026, '2027-02-09'],
      ['common-pleas-drug-court-judge-hamilton', { month: 1, day: 3 }, 2026, '2027-01-03'],
    ] as const) {
      const start = mergedEntry(key).term_start;
      expect(start?.value, key).toEqual({ ...value, nth_weekday: null, year_offset: 1 });
      expect(start === null ? null : termStartDate(start.value, electedIn), key).toBe(begins);
    }
    expect(mergedEntry('chief-justice-of-the-supreme-court').term_start?.quote).toBe(
      'shall hold office for six years commencing on the first day of January next after his election.',
    );
    // Single-division common pleas courts and single-county divisions with statutory R.C. 2301.02
    // / 2301.03 seat start dates now carry exact single-day or per_seat term_start rules.
    expect(mergedEntry('common-pleas-judge-1a').term_start?.value).toEqual({
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
    const franklinStart = mergedEntry('common-pleas-judge-franklin').term_start?.value;
    expect(franklinStart && 'kind' in franklinStart ? franklinStart.kind : null).toBe('per_seat');
    expect(franklinStart && 'seats' in franklinStart ? franklinStart.seats.length : 0).toBe(17);

    // R.C. 2503.03: Supreme Court associate justices begin on January 1 or January 2.
    expect(mergedEntry('justice-of-the-supreme-court').term_start?.value).toEqual({
      kind: 'window',
      not_before: { kind: 'fixed', month: 1, day: 1, year_offset: 1 },
      not_after: { kind: 'fixed', month: 1, day: 2, year_offset: 1 },
    });
    // Entries whose multi-seat or multi-division start dates remain unmapped still carry null.
    for (const key of [
      'tenth-district-court-of-appeals-judge',
      'common-pleas-juvenile-court-judge-cuyahoga',
      'municipal-court-judge-franklin',
      'municipal-court-judge-delaware',
      // R.C. 1907.11(A): Belmont's and Jefferson's two 1994 judges begin on 1 and 2 January; R.C.
      // 1901.08: Dayton's judges begin on successive days.
      'county-court-judge-belmont',
      'jefferson-county-court-judge',
      'municipal-court-judge-dayton',
    ]) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });

  it('judges carry the qualifications the Revised Code states', () => {
    const kinds = (key: string) => mergedEntry(key).eligibility.map((e) => [e.kind, e.citation]);
    expect(kinds('chief-justice-of-the-supreme-court')).toEqual([
      ['other', 'Ohio Const. art. IV, sec. 6(C)'],
      ['other', 'R.C. 2503.01'],
      ['other', 'R.C. 2503.01'],
    ]);
    expect(kinds('tenth-district-court-of-appeals-judge')).toEqual([
      ['other', 'Ohio Const. art. IV, sec. 6(C)'],
      ['other', 'R.C. 2501.02(A)'],
      ['other', 'R.C. 2501.02(A)'],
    ]);
    expect(kinds('common-pleas-judge-franklin')).toEqual([
      ['other', 'Ohio Const. art. IV, sec. 6(C)'],
      ['residency', 'R.C. 2301.01(A)'],
      ['other', 'R.C. 2301.01(A)'],
      ['other', 'R.C. 2301.01(A)'],
    ]);
    expect(kinds('probate-judge')).toEqual([
      ['other', 'Ohio Const. art. IV, sec. 6(C)'],
      ['residency', 'R.C. 2301.01(A), applied by R.C. 2101.02'],
      ['other', 'R.C. 2301.01(A), applied by R.C. 2101.02'],
      ['other', 'R.C. 2301.01(A), applied by R.C. 2101.02'],
    ]);
    expect(kinds('municipal-court-judge-celina')).toEqual([
      ['other', 'Ohio Const. art. IV, sec. 6(C)'],
      ['registered_voter', 'R.C. 1901.06(A)'],
      ['residency', 'R.C. 1901.06(A)'],
      ['other', 'R.C. 1901.06(A)'],
      ['other', 'R.C. 1901.06(A)'],
    ]);
    expect(kinds('county-court-judge-a')).toEqual([
      ['other', 'Ohio Const. art. IV, sec. 6(C)'],
      ['registered_voter', 'R.C. 1907.13(A)'],
      ['residency', 'R.C. 1907.13(A)'],
      ['other', 'R.C. 1907.13(A)'],
      ['other', 'R.C. 1907.13(A), (B)'],
    ]);
    expect(kinds('tuscarawas-county-court-judge')).toEqual(kinds('county-court-judge-a'));
    expect(kinds('municipal-court-judge-lakewood')).toEqual(kinds('municipal-court-judge-celina'));
    expect(kinds('common-pleas-juvenile-court-judge-cuyahoga')).toEqual([
      ['other', 'Ohio Const. art. IV, sec. 6(C)'],
      ['registered_voter', 'R.C. 2153.02'],
      ['residency', 'R.C. 2153.02'],
      ['other', 'R.C. 2153.02'],
    ]);
  });
});
