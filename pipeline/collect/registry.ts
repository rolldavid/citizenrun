// Every collect recipe (PIPE-collect, D-1005), sorted by id. The collect command runs a register
// row's `recipe` from this list, and the snapshot archiver's `collect` kind runs a list's recipe.
// The archiver imports this file only when it runs (a dynamic import), because some recipes import
// the archiver's sidecar schema.
import { PIPELINE_STATES } from '../lib/states.ts';
import { arSosRecipe } from './recipes/ar/ar-sos.ts';
import { idRegistrationStatsRecipe } from './recipes/id/id-registration-stats.ts';
import { kySosStatewideRecipe } from './recipes/ky/ky-sos-statewide.ts';
import { kySosRecipe } from './recipes/ky/ky-sos.ts';
import { maSosRecipe } from './recipes/ma/ma-sos.ts';
import { NAMED_RECIPES } from './recipes/named/index.ts';
import { ncSbeCountyBoards } from './recipes/nc/nc-sbe-county-boards.ts';
import { nmSosCandidateList } from './recipes/nm/nm-sos-candidate-list.ts';
import { scEcRecipe } from './recipes/sc/sc-ec.ts';
import { sdSosRecipe } from './recipes/sd/sd-sos.ts';
import type { CollectRecipe } from './types.ts';

function byId(a: CollectRecipe, b: CollectRecipe): number {
  return Buffer.compare(Buffer.from(a.id), Buffer.from(b.id));
}

export const COLLECT_RECIPES: readonly CollectRecipe[] = Object.freeze(
  [
    ...NAMED_RECIPES,
    arSosRecipe,
    idRegistrationStatsRecipe,
    kySosRecipe,
    kySosStatewideRecipe,
    maSosRecipe,
    ncSbeCountyBoards,
    nmSosCandidateList,
    scEcRecipe,
    sdSosRecipe,
  ].sort(byId),
);

/** The recipes by id; a duplicate id keeps the first (registryProblems names it). */
export function recipesById(
  recipes: readonly CollectRecipe[] = COLLECT_RECIPES,
): ReadonlyMap<string, CollectRecipe> {
  const byIdMap = new Map<string, CollectRecipe>();
  for (const recipe of recipes) {
    if (!byIdMap.has(recipe.id)) {
      byIdMap.set(recipe.id, recipe);
    }
  }
  return byIdMap;
}

/** What the registry check reads of a register row. */
export type RegistryRow = { readonly id: string; readonly state?: string | undefined };

const STATE_CODES: ReadonlySet<string> = new Set([
  ...PIPELINE_STATES.map((state) => state.code),
  'US',
]);

/**
 * The problems of a recipe list against a register: a duplicate id, a state that is not a state
 * code (or `US`), a source the register has no row for, and a state other than the row's.
 */
export function registryProblems(
  recipes: readonly CollectRecipe[],
  rows: readonly RegistryRow[],
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const rowsById = new Map(rows.map((row) => [row.id, row] as const));
  for (const recipe of recipes) {
    if (seen.has(recipe.id)) {
      problems.push(`recipe ${recipe.id}: the id is used twice`);
    }
    seen.add(recipe.id);
    if (!STATE_CODES.has(recipe.state)) {
      problems.push(`recipe ${recipe.id}: ${recipe.state} is not a state code`);
    }
    const row = rowsById.get(recipe.sourceId);
    if (row === undefined) {
      problems.push(`recipe ${recipe.id}: the register has no row ${recipe.sourceId}`);
      continue;
    }
    if (row.state !== undefined && row.state !== recipe.state) {
      problems.push(
        `recipe ${recipe.id}: its state ${recipe.state} is not its row's state ${row.state}`,
      );
    }
  }
  return problems;
}
