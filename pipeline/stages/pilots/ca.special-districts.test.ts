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
      // Every value equals the single file's, but the four terms the single file left null.
      const restated = {
        ...block,
        offices: block.offices.map((office) =>
          stated.has(office.key) ? { ...office, term_years: UDEL_TERM } : office,
        ),
      };
      expect(own, block.key).toEqual(restated);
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
    // A one-county public utility district: three directors at large (Public Utilities Code § 15951).
    expect(atLargeBoard('Mojave Public Utility District')).toEqual(
      atLarge('Mojave Public Utility District', 'public-power-board', 'Director', 3),
    );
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
      // Members are officers of other bodies (Health and Safety Code § 4730).
      'Sanitation Districts of Los Angeles County',
    ]) {
      expect(officesNamed(name), name).toEqual([]);
    }
  });

  it('a district no entry sizes gets a placeholder', () => {
    for (const name of [
      // No block: a board of three to eleven (Health and Safety Code § 13842), elected or
      // appointed (Public Resources Code §§ 9314(b), 5783.1), three or five by petition (Education
      // Code § 19402), landowner voting not separable by name (Water Code § 35003), or a joint powers
      // or other special act the listing does not name.
      'Fairview Fire Protection District',
      'Alameda County Resource Conservation District',
      'Hayward Area Recreation and Park District',
      'Blanchard-santa Paula Public Library District',
      'Firebaugh Canal Water District',
      'Livermore-amador Valley Transit Authority',
      'Golden Empire Transit Dist',
      // A municipal utility district raised to seven directors by § 11850(a), which names no
      // district: its block's default entry leaves it out.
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
    // 5 + 5 + 5 + 5 + 7 + 9 + 7 offices by area, 11 at-large boards and 8 placeholders.
    expect(boards).toEqual(62);
  });
});
