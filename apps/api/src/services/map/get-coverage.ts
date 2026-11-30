import { selectCoveredStates } from '@citizenrun/db';
import { coverageAreas } from '@citizenrun/shared';
import type { Coverage } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';

/** E-TILE-06: the covered states and areas are cached in memory this long. */
export const COVERAGE_CACHE_MS = 300_000;

type Cached = { value: Coverage; expiresAt: number };

// One cache per app instance, so each replica and each test app holds its own.
const caches = new WeakMap<Deps, Cached>();

/** The covered states and Jump areas, cached per Deps for 300 seconds by deps.clock. */
export async function getCoverage(deps: Deps): Promise<Coverage> {
  const now = deps.clock.now().getTime();
  const cached = caches.get(deps);
  if (cached !== undefined && now < cached.expiresAt) {
    return cached.value;
  }
  const states = await selectCoveredStates(deps.db);
  const value: Coverage = { states, areas: coverageAreas(states) };
  caches.set(deps, { value, expiresAt: now + COVERAGE_CACHE_MS });
  return value;
}
