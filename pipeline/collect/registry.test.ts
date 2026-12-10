import { describe, expect, it } from 'vitest';
import { PIPELINE_STATES } from '../lib/states.ts';
import { COLLECT_RECIPES, recipesById, registryProblems } from './registry.ts';
import type { RegistryRow } from './registry.ts';
import type { CollectRecipe } from './types.ts';

/**
 * A fixture register: the rows each recipe's hand-off names, with their states. The real
 * data/sources.yaml gains these rows later; its own case is added then.
 */
const FIXTURE_REGISTER: readonly RegistryRow[] = [
  { id: 'ar-sos', state: 'AR' },
  { id: 'co-tracer-bulk', state: 'CO' },
  { id: 'co-tracer-candidates', state: 'CO' },
  { id: 'id-registration-stats', state: 'ID' },
  { id: 'ky-sos', state: 'KY' },
  { id: 'ky-sos-statewide', state: 'KY' },
  { id: 'ma-sos', state: 'MA' },
  { id: 'mt-sos', state: 'MT' },
  { id: 'nc-sbe-county-boards', state: 'NC' },
  { id: 'nh-cfs', state: 'NH' },
  { id: 'nm-sos', state: 'NM' },
  { id: 'oh-cfs', state: 'OH' },
  { id: 'sc-ec', state: 'SC' },
  { id: 'sd-sos', state: 'SD' },
  { id: 'wa-scheduled-races', state: 'WA' },
  { id: 'wa-sos', state: 'WA' },
];

const STATE_CODES = new Set([...PIPELINE_STATES.map((state) => state.code), 'US']);

function fake(id: string, sourceId: string, state: string): CollectRecipe {
  return {
    id,
    sourceId,
    state,
    kind: 'render',
    hosts: ['a.example.test'],
    sink: 'collected',
    run: () => Promise.reject(new Error('not run')),
  };
}

describe('the recipe registry', () => {
  it('lists every recipe once, sorted by id', () => {
    const ids = COLLECT_RECIPES.map((recipe) => recipe.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
    // Each package's recipes are in it.
    for (const id of [
      'ar-sos-candidates',
      'co-tracer-bulk',
      'co-tracer-candidates-export',
      'id-registration-totals',
      'ky-sos',
      'ky-sos-statewide',
      'ma-sos',
      'mt-sos-export',
      'nc-sbe-county-boards',
      'nh-cfs-export',
      'nm-sos-candidate-list',
      'oh-cfs-flag',
      'sc-ec-candidate-tracking',
      'sd-sos-who-filed',
      'wa-scheduled-races-export',
      'wa-sos-export',
    ]) {
      expect(ids, id).toContain(id);
    }
    expect(recipesById().size).toBe(ids.length);
  });

  it("every recipe's state is a state code", () => {
    for (const recipe of COLLECT_RECIPES) {
      expect(STATE_CODES.has(recipe.state), recipe.id).toBe(true);
    }
  });

  it("every recipe's source is a row of the fixture register, with the row's state", () => {
    expect(registryProblems(COLLECT_RECIPES, FIXTURE_REGISTER)).toEqual([]);
  });

  it('names a duplicate id, a state that is no state, a missing row and a wrong state', () => {
    const rows: RegistryRow[] = [{ id: 'zz-source', state: 'NC' }];
    expect(
      registryProblems(
        [
          fake('zz-one', 'zz-source', 'NC'),
          fake('zz-one', 'zz-source', 'NC'),
          fake('zz-two', 'zz-source', 'ZZ'),
          fake('zz-three', 'zz-missing', 'NC'),
          fake('zz-four', 'zz-source', 'WA'),
        ],
        rows,
      ),
    ).toEqual([
      'recipe zz-one: the id is used twice',
      'recipe zz-two: ZZ is not a state code',
      "recipe zz-two: its state ZZ is not its row's state NC",
      'recipe zz-three: the register has no row zz-missing',
      "recipe zz-four: its state WA is not its row's state NC",
    ]);
  });
});
