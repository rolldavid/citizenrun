import { ApiError } from '@citizenrun/shared';
import type { TileFilterKeys } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';

// L-tile-serve steps 1 and 2 (D-445, PB-26): the current tile version, and what a requested
// version is served as.

/** T-tile_versions: the current version is cached in memory this long. */
export const TILE_VERSION_CACHE_MS = 60_000;

/** The current version when no row is current (D-445); it fails the version pattern. */
const NO_CURRENT_VERSION = 'none';

/** The current version and the filter keys of its tiles; null keys with a version made before they existed. */
export type CurrentTiles = { version: string; filterKeys: TileFilterKeys | null };

type Cached = { value: CurrentTiles; expiresAt: number };

// One cache per app instance, so each replica and each test app holds its own.
const caches = new WeakMap<Deps, Cached>();

function remember(deps: Deps, value: CurrentTiles): void {
  caches.set(deps, { value, expiresAt: deps.clock.now().getTime() + TILE_VERSION_CACHE_MS });
}

/** The current tile_versions row, its version 'none' when no row is current; cached per Deps for 60 seconds by deps.clock. */
export async function currentTiles(deps: Deps): Promise<CurrentTiles> {
  const cached = caches.get(deps);
  if (cached !== undefined && deps.clock.now().getTime() < cached.expiresAt) {
    return cached.value;
  }
  const rows = await deps.db.execute<CurrentTiles>(
    // index: tile_versions_one_current
    sql`select version, filter_keys as "filterKeys" from tile_versions where status = 'current'`,
    'objects',
  );
  const value = rows[0] ?? { version: NO_CURRENT_VERSION, filterKeys: null };
  remember(deps, value);
  return value;
}

/** The current tile_versions.version, or 'none' when no row is current. */
export async function currentTileVersion(deps: Deps): Promise<string> {
  return (await currentTiles(deps)).version;
}

export type ResolvedTileVersion = { status: 'current' | 'retired'; current: string };

/**
 * Resolves a requested version (already matching TILE_VERSION_PATTERN): the current one, or a
 * retired one served with the current bytes; throws ApiError('not_found') for an unknown or warming
 * version, and for every version when none is current.
 */
export async function resolveTileVersion(
  deps: Deps,
  requested: string,
): Promise<ResolvedTileVersion> {
  const current = await currentTileVersion(deps);
  if (current !== NO_CURRENT_VERSION && requested === current) {
    return { status: 'current', current };
  }
  const rows = await deps.db.execute<{ status: string; filterKeys: TileFilterKeys | null }>(
    // index: tile_versions_version_key
    sql`select status, filter_keys as "filterKeys" from tile_versions where version = ${requested}::text`,
    'objects',
  );
  const status = rows[0]?.status;
  if (status === 'current') {
    // The cached value is stale: the requested version became current since it was read.
    remember(deps, { version: requested, filterKeys: rows[0]?.filterKeys ?? null });
    return { status: 'current', current: requested };
  }
  if (status === 'retired' && current !== NO_CURRENT_VERSION) {
    return { status: 'retired', current };
  }
  throw new ApiError('not_found');
}
