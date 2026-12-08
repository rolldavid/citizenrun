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
import { ohBaseRules } from '@citizenrun/rules/states/oh/base';
import { ohCourtsPart } from '@citizenrun/rules/states/oh/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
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
  fragment = await fragmentTemplateForTest(FRAGMENT);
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
});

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
    // Only the fixture's legislature and federal block were stubbed, and the county type for the
    // extension entry.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:county',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
    // Every id the fragment names is the base module's or the part's, and the part's is named.
    const entries = templateOfficeEntries(fragment.template).map(({ entry }) => entry);
    const courts = entries.filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
    // The fragment's 14 statewide entries and 69 county entries; the rest is the stubbed township.
    expect(courts).toHaveLength(83);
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
    const sets = fragment.template.county_sets;
    expect(sets).toHaveLength(12);
    const members = sets.flatMap((s) => s.counties);
    expect(members).toHaveLength(88);
    expect([...members].sort()).toEqual(
      COUNTIES.map((_, i) => `39${String(2 * i + 1).padStart(3, '0')}`),
    );
    // The judges of the twelve courts sum to 69 (R.C. 2501.02(B) and 2501.011 to 2501.013).
    const appeals = fragment.template.statewide.filter((e) => e.district !== null);
    expect(appeals.map((e) => e.seats.count?.value)).toEqual([6, 5, 4, 4, 6, 5, 4, 12, 5, 8, 5, 5]);
    // R.C. 2301.02: 311 judges in all, each county's in one office or, where R.C. 2301.03 elects
    // judges to a division, one office for each division; Champaign's probate judge is a judge of its
    // domestic relations-juvenile-probate division (R.C. 2301.03(DD)), so 312 seats.
    const commonPleas = countyEntries().filter((e) => e.key.startsWith('common-pleas-'));
    let judges = 0;
    for (const name of COUNTIES) {
      const entries = commonPleas.filter((e) => entriesOf(name).includes(e.key));
      expect(entries.length, name).toBeGreaterThanOrEqual(1);
      expect(new Set(entries.map((e) => e.title)).size, name).toBe(entries.length);
      judges += entries.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0);
    }
    expect(judges).toBe(312);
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
    // Common pleas and probate judges: the years of each seat are unknown (D-923), so no seat is up.
    expect(view(MERCER)).toEqual([
      ['Celina Municipal Court Judge', 'trial-judge', 1, 1, 6, false, 'tiger:county:39107'],
      [
        'Mercer County Court of Common Pleas Judge',
        'trial-judge',
        1,
        null,
        6,
        false,
        'tiger:county:39107',
      ],
      [
        'Mercer County Court of Common Pleas, Probate Division Judge',
        'trial-judge',
        1,
        null,
        6,
        false,
        'tiger:county:39107',
      ],
    ]);
    expect(view(HARRISON)).toEqual([
      [
        'Harrison County Court of Common Pleas Judge',
        'trial-judge',
        1,
        null,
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
        null,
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
        null,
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
    // Common pleas and probate judges: no year from a cited source (D-923).
    for (const [unit, title] of [
      [FRANKLIN, 'Franklin County Court of Common Pleas, General Division Judge'],
      [FRANKLIN, 'Franklin County Court of Common Pleas, Domestic Relations Division Judge'],
      [FRANKLIN, 'Franklin County Court of Common Pleas, Probate Division Judge'],
      [CUYAHOGA, 'Cuyahoga County Court of Common Pleas, General Division Judge'],
      [HARRISON, 'Harrison County Court of Common Pleas Judge'],
    ] as const) {
      expect(electionView(officeSlug(unit, title)), title).toEqual([]);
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
