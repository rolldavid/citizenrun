// Ohio's special-district fragment (D-950): the fragment checked alone, the blocks moved out of the
// single file compared with it, and the fragment expanded over saved special districts with the
// state's own module. The `first` capture holds districts of Lorain, Lucas, Trumbull and Summit
// counties, the `second` those of Medina and Portage counties. Every expected value below is written
// by hand from the fragment's cited sections and the saved units, never computed by the code under
// test; the test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ohBaseRules } from '@citizenrun/rules/states/oh/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'oh', 'special-districts.yaml');
const SINGLE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'oh',
  'single-file',
  'zz-oh.yaml',
);
const FIXTURES = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'oh',
  'special-districts',
);
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

/** The blocks this fragment took from the single file, in its order. */
const MOVED = [
  'joint-fire-district',
  'joint-township-hospital-district',
  'soil-and-water-conservation-district',
] as const;

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template name schedules and track
 * sets of their own that the Ohio module does not export (`oh_partisan` and `oh_nonpartisan` it
 * does). This part answers them with no contest and no track, so the stubbed sections validate and
 * expand to nothing this test reads.
 */
const STUBBED_IDS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['oh_state_general', 'oh_state_primary', 'oh_local_odd'],
  trackSets: ['oh_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'OH',
  holidays: (year) => ohBaseRules.holidays(year),
  base: ohBaseRules,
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
  dir = await mkdtemp(join(tmpdir(), 'oh-special-districts-'));
  const { text } = await fragmentTemplateForTest(FRAGMENT);
  const templatePath = join(dir, 'oh.yaml');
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

/** Type, title, seats, placeholder and district key of each office of the unit. */
function board(name: string) {
  return officesNamed(name).map((o) => [
    o.office_type_id,
    o.title,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

describe('OH special-districts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'OH' })).toEqual({
      ok: true,
    });
  });

  it('the moved entries are unchanged', async () => {
    type Blocks = { special_districts: { key: string }[] };
    const single = parseYaml(await readFile(SINGLE, 'utf8'), 'oh.yaml') as Blocks;
    const fragment = parseYaml(
      await readFile(FRAGMENT, 'utf8'),
      'special-districts.yaml',
    ) as Blocks;
    // The single file holds a valid template.
    StateTemplateSchema.parse(single);
    expect(single.special_districts.map((block) => block.key)).toEqual([...MOVED]);
    // The moved blocks keep their order at the head of the fragment, so every unit they classified
    // is classified as before, and each equals the single file's block value for value.
    expect(fragment.special_districts.slice(0, MOVED.length).map((b) => b.key)).toEqual([...MOVED]);
    for (const block of single.special_districts) {
      expect(
        fragment.special_districts.find((b) => b.key === block.key),
        block.key,
      ).toEqual(block);
    }
  });

  it('each saved unit expands to its offices', () => {
    // Five supervisors, elected at large (R.C. 940.04, 940.05): the moved block for
    // '88 - SOIL AND WATER CONSERVATION' and the new one for the district the listing files under
    // '59 - OTHER NATURAL RESOURCES'.
    for (const name of [
      'Lucas Soil and Water Conservation District',
      'Lorain Soil and Water Conservation District',
    ]) {
      const { key } = unitOf(name);
      expect(board(name), name).toEqual([
        [
          'soil-water-conservation-board',
          `${name} Board of Supervisors`,
          5,
          false,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('an appointed or ex officio district gets no office', () => {
    for (const name of [
      // Moved blocks: a representative of each member (R.C. 505.371); the townships' trustees
      // (R.C. 513.07).
      'Eagle Joint Fire District',
      'Akron-bath-copley Joint Township Hospital District',
      // The township's own trustees (R.C. 505.37); boards appointed as the creating agreement,
      // resolution or petition provides (R.C. 505.375, 505.71, 755.14, 308.04, 306.33).
      'Lafayette Township Fire and Rescue District',
      'Mantua-shalersville Ambulance and Fire District',
      'Central Lorain County Joint Ambulance District',
      'Richfield Joint Recreation District',
      'Akron-canton Regional Airport Authority',
      'Metro Regional Transit Authority (akron)',
      // Appointed by a court or judge (R.C. 6115.10, 6101.10, 1545.05, 511.18).
      'Toledo Area Sanitary District',
      'Reno Beach-howard Farms Conservancy District',
      'Lorain County Metropolitan Park District',
      'Howland Township Park District',
      // Appointed by other officers (R.C. 3375.40, 3375.90, 3735.27, 5540.02, 4582.03, 343.011).
      'Akron-summit County Public Library District',
      'Northeast Ohio Regional Library System',
      'Akron Metropolitan Housing Authority',
      'Lorain County Transportation Improvement District',
      'Lorain County Port Authority',
      'Summit-akron Solid Waste Management Authority',
      // Members are other bodies (R.C. 343.01, 167.01).
      'Geauga Trumbull Solid Waste Management District',
      'Lake Erie Reg Council of Government',
    ]) {
      expect(officesNamed(name), name).toEqual([]);
    }
  });

  it('a district no block classifies gets a placeholder', () => {
    for (const name of [
      // A water authority and a wastewater district: regional water and sewer districts elect or
      // appoint their trustees as each petition provides (R.C. 6119.04), so no block is written.
      'Rural Lorain County Water Authority',
      'Lorco Rural Wastewater District',
      // Fire districts whose names do not say which of R.C. 505.37, 505.371 or 505.375 made them.
      'Wellington Community Fire District',
      'Westfield Fire and Rescue District',
      // A pool no block names.
      'Ohio School Plan',
    ]) {
      expect(
        officesNamed(name).map((o) => [o.office_type_id, o.title, o.seats, o.placeholder]),
        name,
      ).toEqual([['special-district-other', name, 1, true]]);
    }
  });

  it('elections follow the schedules', () => {
    // The supervisors' schedule `oh_swcd` gives no contest: the commission conducts the elections
    // and the sections read name no date. A placeholder office has no schedule of its own. So no
    // office of this family has an election yet.
    let offices = 0;
    for (const capture of [first, second]) {
      for (const unit of capture.units.jurisdictions) {
        if (!unit.source_key.startsWith('census:')) {
          continue;
        }
        for (const office of officesOf(capture.run, unit.source_key)) {
          offices += 1;
          expect(electionsOf(capture.run, office.slug), office.title).toEqual([]);
        }
      }
    }
    // Two supervisor boards and five placeholders.
    expect(offices).toEqual(7);
  });
});
