// California's special-district fragment (D-950): the fragment checked alone, the blocks moved out of
// the single file compared with it, and the fragment expanded over saved special districts with the
// state's own module. The `first` capture holds districts of Alameda, Fresno, Kern and Ventura
// counties, the `second` those of Lassen, Los Angeles and Sacramento counties. Every expected value
// below is written by hand from the fragment's cited statutes and the saved units, never computed by
// the code under test; the test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { caRules } from '@citizenrun/rules/states/ca';
import { caBaseRules } from '@citizenrun/rules/states/ca/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ca', 'special-districts.yaml');
const SINGLE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ca',
  'single-file',
  'zz-ca.yaml',
);
const FIXTURES = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ca',
  'special-districts',
);
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

/** The blocks this fragment took from the single file, in its order. */
const MOVED = [
  'county-water-district',
  'municipal-water-district',
  'irrigation-district',
  'water-storage-district',
  'healthcare-district',
  'community-services-district',
  'cemetery-district',
  'mosquito-abatement-district',
  'reclamation-district',
] as const;

/**
 * The directors whose term the single file left null and the fragment states: each principal act
 * makes its district subject to the Uniform District Election Law, whose § 10507 gives four years.
 */
const TERM_STATED = [
  'county-water-district-director',
  'municipal-water-district-director',
  'irrigation-district-director',
  'community-services-district-director',
] as const;

const UDEL_TERM = {
  value: 4,
  source_url:
    'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=ELEC&sectionNum=10507',
  quote:
    'Except as otherwise provided in this part, the term of office of each elective officer, elected or appointed pursuant to this part, is four years or until his or her successor qualifies and takes office.',
  citation: 'Cal. Elections Code § 10507',
};

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template name schedules and track
 * sets of their own (`ca_state_general`, …) that the California module does not export. This part
 * answers them with no contest and no track, so the stubbed sections validate and expand to
 * nothing this test reads.
 */
const STUBBED_IDS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ca_state_general', 'ca_state_primary', 'ca_local_odd'],
  trackSets: ['ca_partisan', 'ca_party', 'ca_nonpartisan'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'CA',
  holidays: (year) => caRules.holidays(year),
  base: caBaseRules,
  parts: [STUBBED_IDS],
});

type Capture = { readonly units: PilotUnits; readonly run: PilotRun };

/** A block without the fields the statute pass adds to its offices or classifier extra unit keys. */
function withoutStatutePass<
  B extends { readonly classifier?: Record<string, unknown>; readonly offices: readonly object[] },
>(block: B) {
  const classifier =
    block.classifier === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(block.classifier).filter(([key]) => key !== 'extra_unit_keys'),
        );
  return {
    ...block,
    ...(classifier === undefined ? {} : { classifier }),
    offices: block.offices.map((office) =>
      Object.fromEntries(
        Object.entries(office).filter(
          ([key]) => key !== 'powers' && key !== 'term_start' && key !== 'eligibility',
        ),
      ),
    ),
  };
}

let dir: string;
let first: Capture;
let second: Capture;

async function expandCapture(name: string, templatePath: string): Promise<Capture> {
  const units = await loadPilotUnits(join(FIXTURES, name));
  const run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
  return { units, run };
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ca-special-districts-'));
  const { text } = await fragmentTemplateForTest(FRAGMENT);
  const templatePath = join(dir, 'ca.yaml');
  await writeFile(templatePath, text);
  first = await expandCapture('first', templatePath);
  second = await expandCapture('second', templatePath);
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function unitOf(name: string): { readonly capture: Capture; readonly key: string } {
  for (const capture of [first, second]) {
    const unit = capture.units.jurisdictions.find((j) => j.name === name);
    if (unit !== undefined) {
      return { capture, key: unit.source_key };
    }
  }
  throw new Error(`no saved unit named ${name}`);
}

function officesNamed(name: string) {
  const { capture, key } = unitOf(name);
  return officesOf(capture.run, key);
}

/** Type, title, seats and placeholder of each office of the unit, in source-key order. */
function board(name: string) {
  return officesNamed(name).map((o) => [o.office_type_id, o.title, o.seats, o.placeholder]);
}

/** The offices of a board elected from numbered areas: type, title, seats and district key. */
function byArea(
  name: string,
  label: 'Division' | 'Ward' | 'District',
  count: number,
  type: string,
) {
  const { key } = unitOf(name);
  const slug = label.toLowerCase();
  return Array.from({ length: count }, (_, i) => [
    type,
    `${name} Director, ${label} ${String(i + 1)}`,
    1,
    `parent_fallback:${key}:${slug}-${String(i + 1)}`,
  ]);
}

function areaBoard(name: string) {
  return officesNamed(name).map((o) => [o.office_type_id, o.title, o.seats, o.district_key]);
}

/** One at-large board office on the district's county approximation. */
function atLarge(name: string, type: string, title: string, seats: number) {
  const { key } = unitOf(name);
  return [[type, `${name} ${title}`, seats, false, `county_approx:${key}`]];
}

function atLargeBoard(name: string) {
  return officesNamed(name).map((o) => [
    o.office_type_id,
    o.title,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

describe('CA special-districts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'CA' })).toEqual({
      ok: true,
    });
  });

  it('the moved entries are unchanged', async () => {
    type Office = { key: string; term_years: unknown };
    type Block = { key: string; offices: Office[] };
    type Blocks = { special_districts: Block[] };
    const single = parseYaml(await readFile(SINGLE, 'utf8'), 'ca.yaml') as Blocks;
    const fragment = parseYaml(
      await readFile(FRAGMENT, 'utf8'),
      'special-districts.yaml',
    ) as Blocks;
    // The single file holds a valid template.
    StateTemplateSchema.parse(single);
    expect(single.special_districts.map((block) => block.key)).toEqual([...MOVED]);
    // The moved blocks keep their order at the head of the fragment, so every unit they classified
    // is classified as before.
    expect(fragment.special_districts.slice(0, MOVED.length).map((b) => b.key)).toEqual([...MOVED]);
    const stated = new Set<string>(TERM_STATED);
    for (const block of single.special_districts) {
      const own = fragment.special_districts.find((b) => b.key === block.key);
      expect(own, block.key).toBeDefined();
      for (const office of block.offices) {
        if (stated.has(office.key)) {
          expect(office.term_years, office.key).toBeNull();
        }
      }
      // Every value equals the single file's, but the four terms the single file left null and the
      // powers and term starts the statute pass added (checked in the statute pass block below).
      const restated = {
        ...block,
        offices: block.offices.map((office) =>
          stated.has(office.key) ? { ...office, term_years: UDEL_TERM } : office,
        ),
      };
      expect(own === undefined ? own : withoutStatutePass(own), block.key).toEqual(
        withoutStatutePass(restated),
      );
    }
  });

  it('each saved unit expands to its offices', () => {
    // Moved blocks. A county water district: five directors (Water Code § 30500).
    expect(atLargeBoard('Alameda County Water District')).toEqual(
      atLarge('Alameda County Water District', 'water-district-board', 'Director', 5),
    );
    // A municipal water district: five directors, one per division (Water Code § 71250).
    expect(areaBoard('North of the River Municipal Water District')).toEqual(
      byArea('North of the River Municipal Water District', 'Division', 5, 'water-district-board'),
    );
    // An irrigation district: five divisions (Water Code §§ 21550, 21551).
    expect(areaBoard('Fresno Irrigation District')).toEqual(
      byArea('Fresno Irrigation District', 'Division', 5, 'water-district-board'),
    );
    // A healthcare district: five directors (Health and Safety Code § 32100).
    expect(atLargeBoard('Washington Township Health Care District')).toEqual(
      atLarge('Washington Township Health Care District', 'hospital-district-board', 'Director', 5),
    );
    // A community services district: five directors (Government Code § 61040(a)).
    expect(atLargeBoard('Del Rey Community Services District')).toEqual(
      atLarge('Del Rey Community Services District', 'special-district-other', 'Director', 5),
    );

    // New blocks. A sanitary district: five members of the board (Health and Safety Code § 6480(a)).
    for (const name of ['Castro Valley Sanitary District', 'North of River Sanitary Dist 1']) {
      expect(atLargeBoard(name), name).toEqual(
        atLarge(name, 'water-district-board', 'Director', 5),
      );
    }
    // A public utility district starts at three directors and voters may raise it to five
    // (Public Utilities Code §§ 15951, 15972); unverified districts stay unsized until read.
    expect(atLargeBoard('Mojave Public Utility District')).toEqual(
      atLarge('Mojave Public Utility District', 'public-power-board', 'Director', 1),
    );
    expect(officesNamed('Mojave Public Utility District')[0]?.seat_count_known).toBe(false);
    // Municipal utility districts: five directors, one from each ward (§ 11801); the Sacramento
    // district seven, in seven wards (§§ 11857, 11857.1).
    expect(areaBoard('Southern San Joaquin Mun Utility Dist')).toEqual(
      byArea('Southern San Joaquin Mun Utility Dist', 'Ward', 5, 'water-district-board'),
    );
    expect(areaBoard('Lassen Municipal Utility District')).toEqual(
      byArea('Lassen Municipal Utility District', 'Ward', 5, 'public-power-board'),
    );
    expect(areaBoard('Sacramento Municipal Utility District')).toEqual(
      byArea('Sacramento Municipal Utility District', 'Ward', 7, 'public-power-board'),
    );
    // Memorial districts: five directors (Military and Veterans Code § 1197).
    for (const name of ['Clovis Memorial District', 'Fillmore Piru Memorial District']) {
      expect(atLargeBoard(name), name).toEqual(
        atLarge(name, 'special-district-other', 'Director', 5),
      );
    }
    // A police protection district: three commissioners (Health and Safety Code § 20060).
    expect(atLargeBoard('Orange Cove Police Protection Dist')).toEqual(
      atLarge('Orange Cove Police Protection Dist', 'special-district-other', 'Commissioner', 3),
    );
    // A harbor district: five harbor commissioners (Harbors and Navigation Code § 6050).
    expect(atLargeBoard('Oxnard Harbor District')).toEqual(
      atLarge('Oxnard Harbor District', 'special-district-other', 'Commissioner', 5),
    );
    // An airport district: five directors (Public Utilities Code § 22401).
    expect(atLargeBoard('Indian Wells Valley Airport District')).toEqual(
      atLarge('Indian Wells Valley Airport District', 'special-district-other', 'Director', 5),
    );
    // BART: nine directors elected by election districts numbered 1 to 9 (§§ 28745, 28745.4).
    expect(areaBoard('San Francisco Bay Area Rapid Transit District')).toEqual(
      byArea('San Francisco Bay Area Rapid Transit District', 'District', 9, 'transit-board'),
    );
    // AC Transit: seven directors, one from each ward (§§ 24801, 24830). The listing writes the
    // name with a lower-case "contra"; the block's exact-name pattern is case-insensitive.
    expect(areaBoard('Alameda-contra Costa Transit District')).toEqual(
      byArea('Alameda-contra Costa Transit District', 'Ward', 7, 'transit-board'),
    );
  });

  it('a landowner-voter or appointed kind gets no office', () => {
    for (const name of [
      // Landowners vote (Water Code §§ 41001, 50704).
      'Buena Vista Water Storage Dist',
      'Zalda Reclamation District 801',
      // Appointed by the board of supervisors or a mayor (Health and Safety Code §§ 9021, 2022,
      // 2850, 34270 and 34271; Food and Agricultural Code § 8501).
      'Clovis Cemetery District',
      'Alameda County Mosquito Abatement District',
      'Livermore Housing Authority',
      'Big Valley Pest Abatement Dist',
      'Kern Co Citrus Pest Control Dist',
      // Members are officers of other bodies (Health and Safety Code § 4730) or appointed via
      // joint powers agreement or transit district enabling acts.
      'Sanitation Districts of Los Angeles County',
      'Livermore-amador Valley Transit Authority',
      'Golden Empire Transit Dist',
    ]) {
      expect(officesNamed(name), name).toEqual([]);
    }
  });

  it('a district no entry sizes gets a placeholder, and newly classified kinds get their boards', () => {
    // County water district matched via explicit unit key (Water Code § 30500).
    expect(atLargeBoard('Firebaugh Canal Water District')).toEqual(
      atLarge('Firebaugh Canal Water District', 'water-district-board', 'Director', 5),
    );
    // Library district with unknown seat count (Education Code § 19402: three or five trustees).
    expect(board('Blanchard-santa Paula Public Library District')).toEqual([
      ['special-district-other', 'Blanchard-santa Paula Public Library District Board', 1, false],
    ]);
    for (const name of [
      // No block: a board of three to eleven (Health and Safety Code § 13842), elected or
      // appointed (Public Resources Code §§ 9314(b), 5783.1), or a municipal utility district
      // raised to seven directors by § 11850(a) whose default entry leaves it out.
      'Fairview Fire Protection District',
      'Alameda County Resource Conservation District',
      'Hayward Area Recreation and Park District',
      'East Bay Municipal Utility District',
    ]) {
      expect(board(name), name).toEqual([['special-district-other', name, 1, true]]);
    }
  });

  it('elections follow the schedules', () => {
    // Every board here is elected for four-year terms in classes on a two-year cycle with no stagger
    // group stated (Elections Code § 10505(c)), or at the statewide general under `ca_local_general`,
    // which gives no contest: no source gives each seat's year, so none has an election yet (D-923).
    let boards = 0;
    for (const capture of [first, second]) {
      for (const unit of capture.units.jurisdictions) {
        for (const office of officesOf(capture.run, unit.source_key)) {
          boards += 1;
          expect(electionsOf(capture.run, office.slug), office.title).toEqual([]);
        }
      }
    }
    // 5 + 5 + 5 + 5 + 7 + 9 + 7 offices by area, 13 at-large boards and 4 placeholders.
    expect(boards).toEqual(60);
  });
});

const MERGED = join(repoRoot(), 'data', 'templates', 'ca');

/** A California code section's page on the Legislature's code site. */
function section(code: string, num: string): string {
  return `https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=${code}&sectionNum=${num}`;
}

type PowerRef = readonly [string, number, string];

/**
 * Each special-district office entry the pass gave powers: power, relevance and the section that
 * grants it, as read in the code (D-319's relevance rule: 3 when the board decides, 2 when it
 * shares the decision).
 */
const STATUTE_POWERS: Record<string, readonly PowerRef[]> = {
  'county-water-district-director': [['water-supply-rates', 3, section('WAT', '31025')]],
  'municipal-water-district-director': [['water-supply-rates', 3, section('WAT', '71614')]],
  'irrigation-district-director': [['water-supply-rates', 3, section('WAT', '22252')]],
  'memorial-district-director': [['property-tax-levy', 3, section('MVC', '1192')]],
  'healthcare-district-director': [
    ['public-hospital-governance', 3, section('HSC', '32125')],
    ['public-employee-bargaining', 3, section('HSC', '32121')],
  ],
  'community-services-district-director': [
    ['public-employee-bargaining', 3, section('GOV', '61060')],
    ['property-tax-levy', 2, section('GOV', '61121')],
  ],
  'sanitary-district-director': [
    ['property-tax-levy', 3, section('HSC', '6697')],
    ['public-employee-bargaining', 3, section('HSC', '6517')],
  ],
  'sacramento-municipal-utility-district-director': [
    ['public-power-governance', 3, section('PUC', '12809')],
    ['large-load-contracts', 2, section('PUC', '12809')],
  ],
  'municipal-utility-district-power-director': [
    ['public-power-governance', 3, section('PUC', '12809')],
    ['large-load-contracts', 2, section('PUC', '12809')],
  ],
  'municipal-utility-district-director': [['water-supply-rates', 3, section('PUC', '12809')]],
  'public-utility-district-director': [
    ['public-power-governance', 3, section('PUC', '16467')],
    ['large-load-contracts', 2, section('PUC', '16467')],
    ['water-supply-rates', 3, section('PUC', '16467')],
    ['public-employee-bargaining', 3, section('PUC', '16192')],
  ],
  'public-utility-district-director-odd': [
    ['public-power-governance', 3, section('PUC', '16467')],
    ['large-load-contracts', 2, section('PUC', '16467')],
    ['water-supply-rates', 3, section('PUC', '16467')],
    ['public-employee-bargaining', 3, section('PUC', '16192')],
  ],
  'police-protection-district-commissioner': [
    ['police-jail-budget', 3, section('HSC', '20071')],
    ['public-employee-bargaining', 3, section('HSC', '20071')],
  ],
  'harbor-district-commissioner': [['public-employee-bargaining', 3, section('HNC', '6061')]],
  'airport-district-director': [['public-employee-bargaining', 2, section('PUC', '22439')]],
  'bay-area-rapid-transit-district-director': [
    ['transit-service-fares', 3, section('PUC', '29038')],
    ['public-employee-bargaining', 3, section('PUC', '28812')],
  ],
  'alameda-contra-costa-transit-district-director': [
    ['transit-service-fares', 3, section('PUC', '25807')],
  ],
  'community-planning-group-member': [['zoning-land-use', 1, section('GOV', '31010')]],
};

const RATES_MUD =
  'The rates and charges for commodities or service furnished by a district shall be fixed by the board.';
const RATES_PUD =
  'So far as possible the board shall fix such charges for commodities or service furnished by any revenue producing utility as will pay all of the expenses of the government of the district, or such portion as the board determines justly apportionable to such utility.';

const FIRST_FRIDAY_OF_DECEMBER = {
  month: 12,
  day: null,
  nth_weekday: { n: 1, weekday: 'fri' },
  year_offset: 0,
};
const JANUARY_FIRST_NEXT = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

const UDEL_START = {
  value: FIRST_FRIDAY_OF_DECEMBER,
  source_url: section('ELEC', '10554'),
  quote:
    'Elective officers, elected or appointed pursuant to this part, take office at noon on the first Friday in December next following the general district election.',
  citation: 'Cal. Elections Code § 10554',
};

/** Each entry's term start: the rule and the section that states it, or null where none is written. */
const TERM_STARTS: Record<string, readonly [unknown, string] | null> = {
  'county-water-district-director': [FIRST_FRIDAY_OF_DECEMBER, section('ELEC', '10554')],
  'municipal-water-district-director': [FIRST_FRIDAY_OF_DECEMBER, section('WAT', '71253')],
  'irrigation-district-director': [FIRST_FRIDAY_OF_DECEMBER, section('WAT', '21101')],
  'healthcare-district-director': [FIRST_FRIDAY_OF_DECEMBER, section('ELEC', '10554')],
  'community-services-district-director': [FIRST_FRIDAY_OF_DECEMBER, section('GOV', '61042')],
  'sanitary-district-director': [FIRST_FRIDAY_OF_DECEMBER, section('ELEC', '10554')],
  'sacramento-municipal-utility-district-director': [JANUARY_FIRST_NEXT, section('PUC', '11863')],
  'municipal-utility-district-power-director': [JANUARY_FIRST_NEXT, section('PUC', '11863')],
  'municipal-utility-district-director': [JANUARY_FIRST_NEXT, section('PUC', '11863')],
  'public-utility-district-director': [FIRST_FRIDAY_OF_DECEMBER, section('ELEC', '10554')],
  'public-utility-district-director-odd': [FIRST_FRIDAY_OF_DECEMBER, section('ELEC', '10554')],
  'memorial-district-director': [FIRST_FRIDAY_OF_DECEMBER, section('ELEC', '10554')],
  'police-protection-district-commissioner': [FIRST_FRIDAY_OF_DECEMBER, section('ELEC', '10554')],
  // Harbor commissioners start on the first Monday after January 1 (Harbors and Navigation Code
  // § 6050: on or after January 2). AC Transit's dated terms (Public Utilities Code § 24863) have
  // no rule.
  'harbor-district-commissioner': [
    { kind: 'on_or_after', month: 1, from_day: 2, weekday: 'mon', year_offset: 1 },
    section('HNC', '6050'),
  ],
  'airport-district-director': [FIRST_FRIDAY_OF_DECEMBER, section('ELEC', '10554')],
  'bay-area-rapid-transit-district-director': [FIRST_FRIDAY_OF_DECEMBER, section('ELEC', '10554')],
  'alameda-contra-costa-transit-district-director': null,
  'harbor-or-port-district-board': null,
  'levee-district-board': null,
  'library-district-board': null,
  'california-water-district-resident-director-5': null,
  'california-water-district-resident-director-7': null,
  'community-planning-group-member': [
    { kind: 'on_or_after', month: 1, from_day: 2, weekday: 'mon', year_offset: 1 },
    'https://www.sandiegocounty.gov/content/sdc/pds/CommunityGroups.html',
  ],
  'water-conservation-district-board': null,
};

describe('California statute pass, special-district', () => {
  let mergedFirst: PilotRun;
  let mergedSecond: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    const run = async (name: string) =>
      runPilotExpansion({
        templatePath: MERGED,
        rules: caRules,
        units: await loadPilotUnits(join(FIXTURES, name)),
        today: TODAY,
        now: NOW,
      });
    [mergedFirst, mergedSecond] = await Promise.all([run('first'), run('second')]);
    template = mergedFirst.template.template;
  }, 120_000);

  /** The merged run that holds the unit, and the unit's offices there. */
  function mergedOffices(name: string) {
    const { capture, key } = unitOf(name);
    const run = capture === first ? mergedFirst : mergedSecond;
    return { run, offices: officesOf(run, key) };
  }

  /** The power rows of every office of the unit: id, relevance, source and quote. */
  function powerRows(name: string) {
    const { run, offices } = mergedOffices(name);
    expect(offices.length, name).toBeGreaterThan(0);
    return offices.map((office) =>
      run.expand.officePowers
        .filter((p) => p.office_key === office.slug)
        .map((p) => [p.power_id, p.relevance, p.source_url, p.quote]),
    );
  }

  function entries() {
    return template.special_districts.flatMap((b) => b.offices);
  }

  /** Every office of the unit carries exactly these power rows, in any order. */
  function expectRows(name: string, rows: readonly (readonly [string, number, string, string])[]) {
    const byPower = (a: readonly unknown[], b: readonly unknown[]) =>
      String(a[0]).localeCompare(String(b[0]));
    for (const office of powerRows(name)) {
      expect([...office].sort(byPower), name).toEqual([...rows].sort(byPower));
    }
  }

  it('statute powers carry their quotes', () => {
    const found: Record<string, readonly PowerRef[]> = {};
    for (const entry of entries()) {
      if (entry.powers.length > 0) {
        found[entry.key] = entry.powers.map((p) => [p.power, p.relevance, p.source_url] as const);
      }
      for (const p of entry.powers) {
        expect(p.quote.trim(), `${entry.key} ${p.power}`).not.toBe('');
        expect(new URL(p.source_url).hostname, entry.key).toBe('leginfo.legislature.ca.gov');
      }
    }
    expect(found).toEqual(STATUTE_POWERS);

    // Each saved district's offices carry the quoted rows in place of the national defaults.
    expectRows('Alameda County Water District', [
      [
        'water-supply-rates',
        3,
        section('WAT', '31025'),
        'The district shall fix and through the general manager collect the water rates.',
      ],
    ]);
    expectRows('North of the River Municipal Water District', [
      [
        'water-supply-rates',
        3,
        section('WAT', '71614'),
        'A district may fix the rates at which water shall be sold. Different rates may be established for different classes or conditions of service, but rates shall be uniform throughout the district for like classes and conditions of service.',
      ],
    ]);
    expectRows('Fresno Irrigation District', [
      [
        'water-supply-rates',
        3,
        section('WAT', '22252'),
        'When any charges for the use of water are fixed by a district the water for the use of which the charges have been fixed shall be distributed equitably as determined by the board among those offering to make the required payment.',
      ],
    ]);
    expectRows('Washington Township Health Care District', [
      [
        'public-hospital-governance',
        3,
        section('HSC', '32125'),
        'The board of directors shall be responsible for the operation of all health care facilities owned or leased by the district, according to the best interests of the public health and shall make and enforce all rules, regulations and bylaws necessary for the administration, government, protection and maintenance of health care facilities under their management and all property belonging thereto and may prescribe the terms upon which patients may be admitted thereto.',
      ],
      [
        'public-employee-bargaining',
        3,
        section('HSC', '32121'),
        'to determine the number of, and appoint, all officers and employees and to fix their compensation. The officers and employees shall hold their offices or positions at the pleasure of the boards of directors.',
      ],
    ]);
    for (const name of [
      'Sacramento Municipal Utility District',
      'Lassen Municipal Utility District',
    ]) {
      expectRows(name, [
        ['public-power-governance', 3, section('PUC', '12809'), RATES_MUD],
        ['large-load-contracts', 2, section('PUC', '12809'), RATES_MUD],
      ]);
    }
    expectRows('Southern San Joaquin Mun Utility Dist', [
      ['water-supply-rates', 3, section('PUC', '12809'), RATES_MUD],
    ]);
    expectRows('Mojave Public Utility District', [
      ['public-power-governance', 3, section('PUC', '16467'), RATES_PUD],
      ['large-load-contracts', 2, section('PUC', '16467'), RATES_PUD],
      ['water-supply-rates', 3, section('PUC', '16467'), RATES_PUD],
      [
        'public-employee-bargaining',
        3,
        section('PUC', '16192'),
        'The board shall fix the hours of labor or service required of all employees of the district, and their compensation, and shall employ all necessary employees or may by ordinance provide for their employment by the several officers of the district.',
      ],
    ]);
    expectRows('Orange Cove Police Protection Dist', [
      [
        'police-jail-budget',
        3,
        section('HSC', '20071'),
        'The district board shall determine the number of employees, if any, necessary for the proper care and protection of the life and property of residents in the district.',
      ],
      [
        'public-employee-bargaining',
        3,
        section('HSC', '20071'),
        'Except as provided in subdivision (c), the district board shall appoint all district employees and prescribe their duties and compensation.',
      ],
    ]);
    expectRows('Oxnard Harbor District', [
      [
        'public-employee-bargaining',
        3,
        section('HNC', '6061'),
        'The board shall fix the compensation or salary of all subordinate officers or employees of the district.',
      ],
    ]);
    expectRows('Indian Wells Valley Airport District', [
      [
        'public-employee-bargaining',
        2,
        section('PUC', '22439'),
        'full power to employ and discharge all employees and assistants at pleasure, prescribe their duties, and, subject to the approval of the board, to fix their compensation.',
      ],
    ]);
    expectRows('San Francisco Bay Area Rapid Transit District', [
      [
        'transit-service-fares',
        3,
        section('PUC', '29038'),
        'The rates and charges for service furnished pursuant to this part shall be fixed by a two-thirds vote of the board and shall be reasonable.',
      ],
      [
        'public-employee-bargaining',
        3,
        section('PUC', '28812'),
        'The compensation of all district officers and employees, except as otherwise provided in this part, shall be fixed by ordinance or resolution of the directors.',
      ],
    ]);
    expectRows('Alameda-contra Costa Transit District', [
      [
        'transit-service-fares',
        3,
        section('PUC', '25807'),
        'The rates and charges for service furnished pursuant to this part shall be fixed by the board and shall be reasonable.',
      ],
    ]);
    expectRows('Del Rey Community Services District', [
      [
        'public-employee-bargaining',
        3,
        section('GOV', '61060'),
        '(f) To appoint employees, to define their qualifications and duties, and to provide a schedule of compensation for performance of their duties.',
      ],
      [
        'property-tax-levy',
        2,
        section('GOV', '61121'),
        'A district may levy special taxes pursuant to: (a) Article 3.5 (commencing with Section 50075) of Chapter 1 of Part 1 of Division 1 of Title 5. The special taxes shall be applied uniformly to all taxpayers or all real property within the district, except that unimproved property may be taxed at a lower rate than improved property.',
      ],
    ]);
    expectRows('Castro Valley Sanitary District', [
      [
        'property-tax-levy',
        3,
        section('HSC', '6697'),
        'District taxes may be assessed, levied, and collected for any or all of the following purposes: (a) To pay the principal and interest of the bonds issued by the district. (b) To raise money for any of the purposes stated in Sections 6512 and 6660 hereof. (c) To pay any lawful claims against the district. (d) To pay the running expenses of the district.',
      ],
      [
        'public-employee-bargaining',
        3,
        section('HSC', '6517'),
        'It may employ and pay necessary agents and assistants.',
      ],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Memorial directors carry their cited MVC § 1192 special-tax power.
    expectRows('Clovis Memorial District', [
      [
        'property-tax-levy',
        3,
        section('MVC', '1192'),
        'Every district may: (a) Cause to be levied and collected in any year a special tax not to exceed three-tenths of one cent ($0.003) on the one dollar ($1) of assessed valuation of all the taxable property in the district',
      ],
    ]);
  });

  it('terms start as the law says', () => {
    const found: Record<string, readonly [unknown, string] | null> = {};
    for (const entry of entries()) {
      found[entry.key] =
        entry.term_start === null ? null : [entry.term_start.value, entry.term_start.source_url];
    }
    expect(found).toEqual(TERM_STARTS);
    const county = entries().find((e) => e.key === 'county-water-district-director');
    expect(county?.term_start).toEqual(UDEL_START);
    // Directors elected on 2027-11-02 take office on Friday 2027-12-03; a municipal utility
    // director elected in 2026 on 2027-01-01.
    const udel = county?.term_start?.value;
    expect(udel && termStartDate(udel, 2027)).toBe('2027-12-03');
    const mud = entries().find((e) => e.key === 'municipal-utility-district-director');
    const january = mud?.term_start?.value;
    expect(january && termStartDate(january, 2026)).toBe('2027-01-01');
  });

  it('school and district pay and ceilings', () => {
    const pay = (name: string) =>
      mergedOffices(name).offices.map((o) => [
        o.pay_kind,
        o.pay_amount_cents,
        o.pay_period,
        o.pay_annual_cents,
        o.pay_max_cents,
        o.pay_max_period,
      ]);
    // "Members shall serve without compensation" (Military and Veterans Code § 1197); "Every
    // commissioner shall serve without compensation" (Health and Safety Code § 20069).
    expect(pay('Clovis Memorial District')).toEqual([['none', 0, 'year', 0, null, null]]);
    expect(pay('Orange Cove Police Protection Dist')).toEqual([['none', 0, 'year', 0, null, null]]);
    // A board that sets its own pay within a cap its principal act lets it raise (Water Code
    // §§ 20201, 20202): pay left to the body, and no maximum stated.
    expect(pay('Alameda County Water District')).toEqual([[null, null, null, null, null, null]]);
  });

  it('resident-voted California water districts are elected with 49 verified seats', () => {
    const landownerBlock = template.special_districts.find(
      (b) => b.key === 'california-water-district',
    );
    const residentBlock = template.special_districts.find(
      (b) => b.key === 'california-water-district-resident-voter',
    );
    expect(landownerBlock).toBeDefined();
    expect(residentBlock).toBeDefined();
    expect(landownerBlock?.elected.value).toBe(false);
    expect(residentBlock?.elected.value).toBe(true);

    const expectedResidentKeys = [
      'census:100906',
      'census:123410',
      'census:123448',
      'census:142587',
      'census:142601',
      'census:143236',
      'census:198608',
      'census:204067',
      'census:211278',
    ];
    for (const key of expectedResidentKeys) {
      expect(landownerBlock?.classifier.unit_keys ?? []).not.toContain(key);
      expect(residentBlock?.classifier.unit_keys ?? []).toContain(key);
    }
    const fiveSeat = residentBlock?.offices.find(
      (o) => o.key === 'california-water-district-resident-director-5',
    );
    const sevenSeat = residentBlock?.offices.find(
      (o) => o.key === 'california-water-district-resident-director-7',
    );
    expect(fiveSeat?.seats.count?.value).toBe(5);
    expect(fiveSeat?.applies_to?.unit_keys).toHaveLength(7);
    expect(sevenSeat?.seats.count?.value).toBe(7);
    expect(sevenSeat?.applies_to?.unit_keys).toHaveLength(2);
    const totalSeats =
      (fiveSeat?.seats.count?.value ?? 0) * (fiveSeat?.applies_to?.unit_keys?.length ?? 0) +
      (sevenSeat?.seats.count?.value ?? 0) * (sevenSeat?.applies_to?.unit_keys?.length ?? 0);
    expect(totalSeats).toBe(49);
  });

  it('public utility districts leave seat count open to 3 or 5 and split Kirkwood Meadows odd-year schedule', () => {
    const pudBlock = template.special_districts.find((b) => b.key === 'public-utility-district');
    expect(pudBlock).toBeDefined();
    const evenOffice = pudBlock?.offices.find((o) => o.key === 'public-utility-district-director');
    const oddOffice = pudBlock?.offices.find(
      (o) => o.key === 'public-utility-district-director-odd',
    );
    expect(evenOffice).toBeDefined();
    expect(oddOffice).toBeDefined();
    expect(evenOffice?.schedule).toBe('ca_local_general');
    expect(evenOffice?.seats.count).toBeNull();
    expect(evenOffice?.body_size).toBeNull();
    expect(evenOffice?.seat_count_known).toBe(false);
    expect(evenOffice?.legal_sizes?.value).toEqual([3, 5]);
    expect(evenOffice?.applies_to?.exclude_unit_keys).toContain('census:141886');
    expect(oddOffice?.schedule).toBe('ca_udel_odd');
    expect(oddOffice?.applies_to?.unit_keys).toEqual(['census:141886']);
    expect(oddOffice?.seat_count_known).toBe(false);
    expect(oddOffice?.legal_sizes?.value).toEqual([3, 5]);
  });
});
