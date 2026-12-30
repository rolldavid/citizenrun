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
import { ohRules } from '@citizenrun/rules/states/oh';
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
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'oh');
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

/** A block with the fields the statute pass adds to its offices removed (D-942). */
function withoutPassFields(block: { key: string } | undefined): unknown {
  if (block === undefined) {
    return undefined;
  }
  const { offices, ...rest } = block as { key: string; offices?: Record<string, unknown>[] };
  if (offices === undefined) {
    return rest;
  }
  return {
    ...rest,
    offices: offices.map((office) => {
      const kept = { ...office };
      delete kept['powers'];
      delete kept['pay'];
      delete kept['term_start'];
      delete kept['eligibility'];
      delete kept['partisan'];
      return kept;
    }),
  };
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
    // The statute pass adds `powers`, `pay`, `term_start`, and `eligibility` to the moved offices;
    // they are stripped from both sides, so every other field is still compared, and the added
    // eligibility rule on soil-and-water-supervisor is verified explicitly.
    for (const block of single.special_districts) {
      expect(
        withoutPassFields(fragment.special_districts.find((b) => b.key === block.key)),
        block.key,
      ).toEqual(withoutPassFields(block));
    }
    const soil = fragment.special_districts.find(
      (b) => b.key === 'soil-and-water-conservation-district',
    ) as { offices?: { key: string; eligibility?: { kind: string; citation: string }[] }[] };
    expect(
      soil.offices
        ?.find((o) => o.key === 'soil-and-water-supervisor')
        ?.eligibility?.map((e) => [e.kind, e.citation]),
    ).toEqual([['residency', 'Ohio Secretary of State, 2027 Ohio Candidate Requirement Guide']]);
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
      // Members are other bodies (R.C. 343.01, 167.01) or joint fire/ambulance boards (R.C. 505.371).
      'Geauga Trumbull Solid Waste Management District',
      'Lake Erie Reg Council of Government',
      'Wellington Community Fire District',
      'Westfield Fire and Rescue District',
      'Ohio School Plan',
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
    // Two supervisor boards and two placeholders.
    expect(offices).toEqual(4);
  });
});

describe('Ohio statute pass, special-district', () => {
  // The merged template (every fragment of data/templates/oh/) with the state's own module, over the
  // `first` capture. The supervisors' board is the only elected special-district office in Ohio.
  const SWCD_POWER_URL = 'https://codes.ohio.gov/ohio-revised-code/section-940.06';
  let merged: PilotRun;
  let units: PilotUnits;

  beforeAll(async () => {
    units = await loadPilotUnits(join(FIXTURES, 'first'));
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: ohRules,
      units,
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The one office of a saved unit in the merged run. */
  function supervisors(name: string) {
    const unit = units.jurisdictions.find((j) => j.name === name);
    if (unit === undefined) {
      throw new Error(`no saved unit named ${name}`);
    }
    const offices = officesOf(merged, unit.source_key);
    expect(
      offices.map((o) => o.office_type_id),
      name,
    ).toEqual(['soil-water-conservation-board']);
    const [office] = offices;
    if (office === undefined) {
      throw new Error(`no office for ${name}`);
    }
    return office;
  }

  // One unit of each block that elects supervisors: '88 - SOIL AND WATER CONSERVATION' (Lucas) and
  // '59 - OTHER NATURAL RESOURCES' (Lorain).
  const UNITS = [
    'Lucas Soil and Water Conservation District',
    'Lorain Soil and Water Conservation District',
  ] as const;

  it('statute powers carry their quotes', () => {
    // R.C. 940.06: the board directs the district's conservation plans and works. The entry's list
    // replaces the type's default, which is the same power, now quoted.
    for (const name of UNITS) {
      const office = supervisors(name);
      const rows = merged.expand.officePowers.filter((p) => p.office_key === office.slug);
      expect(
        rows.map((p) => [p.power_id, p.relevance, p.source_url]),
        name,
      ).toEqual([['soil-water-conservation', 3, SWCD_POWER_URL]]);
      const quote = rows[0]?.quote ?? '';
      // The row's quote is the template entry's own, unchanged.
      type Entries = {
        special_districts: { offices: { key: string; powers: { quote: string }[] }[] }[];
      };
      const entries = (merged.template.template as unknown as Entries).special_districts.flatMap(
        (b) => b.offices,
      );
      expect(
        entries.filter((e) => e.powers.length > 0).map((e) => e.powers[0]?.quote),
        name,
      ).toEqual([quote, quote]);
      expect(
        quote.startsWith(
          'The board of supervisors of a soil and water conservation district have the following powers in addition to its other powers:',
        ),
        name,
      ).toBe(true);
      expect(
        quote.endsWith(
          '(B) To develop plans for the conservation of soil resources, for the control and prevention of soil erosion, and for works of improvement for flood prevention and the conservation, development, utilization, and disposal of water within the district, and to publish those plans and information;',
        ),
        name,
      ).toBe(true);
    }
  });

  it('school and district pay and ceilings', () => {
    // R.C. 940.05(B): a supervisor receives no compensation for the supervisor's services. No
    // section of Chapter 940 states a maximum, so the maximum columns stay empty.
    for (const name of UNITS) {
      const office = supervisors(name);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        name,
      ).toEqual(['none', 0, 'year', null, null]);
    }
  });

  it('no term start is written where the law states none', () => {
    // R.C. 940.04 gives the three-year term and no day it begins, so no supervisor entry has one.
    for (const name of UNITS) {
      expect(supervisors(name).term_years, name).toBe(3);
    }
    type Entries = { special_districts: { offices: { term_start: unknown }[] }[] };
    const template = merged.template.template as unknown as Entries;
    for (const block of template.special_districts) {
      for (const entry of block.offices) {
        expect(entry.term_start).toBeNull();
      }
    }
  });
});
