import { describe, expect, it } from 'vitest';
import { loadSnapshotSources, loadSources } from '../lib/data-files.ts';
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

  it("every recipe's source is a row of data/sources.yaml, and every row's recipe is that row's", async () => {
    const rows = await loadSources();
    expect(registryProblems(COLLECT_RECIPES, rows)).toEqual([]);
    const recipes = recipesById();
    const named = rows.filter((row) => row.recipe !== undefined);
    expect(named.length).toBeGreaterThan(0);
    for (const row of named) {
      const recipe = recipes.get(row.recipe ?? '');
      expect(recipe, `${row.id}: ${row.recipe ?? ''}`).toBeDefined();
      expect(recipe?.sourceId, row.id).toBe(row.id);
    }
    // Every recipe is named by its own row, so the collect plan runs it.
    for (const recipe of COLLECT_RECIPES) {
      expect(rows.find((row) => row.id === recipe.sourceId)?.recipe, recipe.id).toBe(recipe.id);
    }
  });

  it('a snapshot entry of the collect kind names a list recipe of its own source and state', async () => {
    const recipes = recipesById();
    const entries = (await loadSnapshotSources()).flatMap((entry) =>
      entry.recipe.kind === 'collect' ? [{ entry, id: entry.recipe.recipe }] : [],
    );
    expect(entries.length).toBeGreaterThan(0);
    for (const { entry, id } of entries) {
      const recipe = recipes.get(id);
      expect(recipe, `${entry.source}: ${id}`).toBeDefined();
      expect(recipe?.sourceId, id).toBe(entry.source);
      expect(recipe?.state, id).toBe(entry.state);
      expect(recipe?.sink, id).toBe('raw_filings');
    }
  });

  it("a collect snapshot entry whose row is browser-local or manual is blocked, left to the owner's machine", async () => {
    const rows = new Map((await loadSources()).map((row) => [row.id, row]));
    const entries = (await loadSnapshotSources()).filter(
      (entry) => entry.recipe.kind === 'collect',
    );
    for (const entry of entries) {
      const mode = rows.get(entry.source)?.mode;
      if (mode === 'browser-local' || mode === 'manual') {
        expect(entry.blocked, entry.source).toBe(true);
      }
    }
    // Arkansas stays browser-local because robots.txt disallows its DataTables endpoint.
    for (const id of ['ar-sos']) {
      const row = rows.get(id);
      expect(row?.mode, id).toBe('browser-local');
      expect(row?.owner_item, id).toBeDefined();
      expect(entries.find((entry) => entry.source === id)?.blocked, id).toBe(true);
    }
    // Montana's ASP.NET CSV export works over plain HTTP and is not blocked.
    expect(rows.get('mt-sos')?.mode).toBe('http');
    expect(entries.find((entry) => entry.source === 'mt-sos')?.blocked).not.toBe(true);
  });
});
