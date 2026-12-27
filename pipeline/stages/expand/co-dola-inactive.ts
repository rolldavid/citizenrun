// Synchronizes active/inactive status of Colorado special districts from the stored
// Colorado Department of Local Affairs `lginfo.csv` (`DESCRIPTION` column: Active vs Inactive /
// Dissolved). Filters Census-active units that DOLA marks Inactive/Dissolved, and reactivates
// Census-inactive units that DOLA marks Active (e.g., 127 active metropolitan districts hidden
// by the Census inactive flag, including renamed districts matched via `PREV_NAME`).
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { openDatasetFile } from '../../sources/dataset.ts';
import {
  DOLA_DATASET,
  DOLA_FILES,
  districtFallbackKey,
  districtNameKey,
  dolaSpecialDistrictStatus,
  readDolaCounties,
  readDolaGovernments,
} from '../../sources/sd-rosters.ts';
import type { DolaInactiveDistrict } from '../../sources/sd-rosters.ts';
import { newestStoredEdition } from '../../sources/voteview-edition.ts';
import type { ExpandUnit } from './units.ts';

function matchesCounty(unitCounty: string | null, districtCounties: readonly string[]): boolean {
  if (unitCounty === null || districtCounties.length === 0) return true;
  return districtCounties.includes(unitCounty);
}

function indexByKey(
  rows: readonly DolaInactiveDistrict[],
  keyOf: (name: string) => string,
  includePrevName = false,
): Map<string, DolaInactiveDistrict[]> {
  const byKey = new Map<string, DolaInactiveDistrict[]>();
  const add = (key: string, row: DolaInactiveDistrict): void => {
    if (key === '') return;
    const list = byKey.get(key) ?? [];
    if (!list.includes(row)) list.push(row);
    byKey.set(key, list);
  };
  for (const row of rows) {
    add(keyOf(row.name), row);
    if (includePrevName && row.prevName) {
      add(keyOf(row.prevName), row);
    }
  }
  return byKey;
}

/**
 * Identifies Census-inactive Colorado special-district units (`censusActive === false`) that
 * unambiguously match an Active DOLA special district (`DESCRIPTION === 'Active'`) in the same
 * county (by current name or `PREV_NAME`) and match no inactive/dissolved DOLA record in that
 * county. Restores active Colorado special districts hidden by the Census inactive flag.
 */
export function findCoDolaReactivatedUnits(
  units: readonly Pick<ExpandUnit, 'key' | 'name' | 'kind' | 'censusActive' | 'countyGeoid'>[],
  status: {
    readonly active: readonly DolaInactiveDistrict[];
    readonly inactive: readonly DolaInactiveDistrict[];
  },
): ReadonlySet<string> {
  if (status.active.length === 0) return new Set();

  const activeByExact = indexByKey(status.active, districtNameKey, true);
  const activeByFallback = indexByKey(status.active, districtFallbackKey, true);
  const inactiveByExact = indexByKey(status.inactive, districtNameKey, true);
  const inactiveByFallback = indexByKey(status.inactive, districtFallbackKey, true);

  const hasInactiveMatch = (unit: Pick<ExpandUnit, 'name' | 'countyGeoid'>): boolean => {
    const exact = inactiveByExact.get(districtNameKey(unit.name)) ?? [];
    if (exact.some((d) => matchesCounty(unit.countyGeoid, d.countyGeoids))) return true;
    const fallbackKey = districtFallbackKey(unit.name);
    if (fallbackKey === '') return false;
    const fallback = inactiveByFallback.get(fallbackKey) ?? [];
    return fallback.some((d) => matchesCounty(unit.countyGeoid, d.countyGeoids));
  };

  const reactivated = new Set<string>();
  for (const unit of units) {
    if (unit.kind !== 'special_district' || unit.censusActive !== false) continue;
    if (hasInactiveMatch(unit)) continue;

    const exactMatches = (activeByExact.get(districtNameKey(unit.name)) ?? []).filter((d) =>
      matchesCounty(unit.countyGeoid, d.countyGeoids),
    );
    if (exactMatches.length === 1) {
      reactivated.add(unit.key);
      continue;
    }
    if (exactMatches.length > 1) continue;

    const fallbackKey = districtFallbackKey(unit.name);
    if (fallbackKey === '') continue;
    const fallbackMatches = (activeByFallback.get(fallbackKey) ?? []).filter((d) =>
      matchesCounty(unit.countyGeoid, d.countyGeoids),
    );
    if (fallbackMatches.length === 1) {
      reactivated.add(unit.key);
    }
  }

  return reactivated;
}

/**
 * Identifies Census-active Colorado special-district units that unambiguously match an
 * inactive or dissolved DOLA special district (`DESCRIPTION !== 'Active'`) and match no
 * active DOLA special district in the same county.
 */
export function findCoDolaInactiveUnits(
  units: readonly ExpandUnit[],
  status: {
    readonly active: readonly DolaInactiveDistrict[];
    readonly inactive: readonly DolaInactiveDistrict[];
  },
): ReadonlySet<string> {
  if (status.inactive.length === 0) return new Set();

  const activeByExact = indexByKey(status.active, districtNameKey);
  const activeByFallback = indexByKey(status.active, districtFallbackKey);
  const inactiveByExact = indexByKey(status.inactive, districtNameKey);
  const inactiveByFallback = indexByKey(status.inactive, districtFallbackKey);

  const hasActiveMatch = (unit: ExpandUnit): boolean => {
    const exact = activeByExact.get(districtNameKey(unit.name)) ?? [];
    if (exact.some((d) => matchesCounty(unit.countyGeoid, d.countyGeoids))) return true;
    const fallbackKey = districtFallbackKey(unit.name);
    if (fallbackKey === '') return false;
    const fallback = activeByFallback.get(fallbackKey) ?? [];
    return fallback.some((d) => matchesCounty(unit.countyGeoid, d.countyGeoids));
  };

  const inactiveUnits = new Set<string>();
  for (const unit of units) {
    if (unit.kind !== 'special_district' || unit.censusActive !== true) continue;
    if (hasActiveMatch(unit)) continue;

    const exactMatches = (inactiveByExact.get(districtNameKey(unit.name)) ?? []).filter((d) =>
      matchesCounty(unit.countyGeoid, d.countyGeoids),
    );
    if (exactMatches.length === 1) {
      inactiveUnits.add(unit.key);
      continue;
    }
    if (exactMatches.length > 1) continue;

    const fallbackKey = districtFallbackKey(unit.name);
    if (fallbackKey === '') continue;
    const fallbackMatches = (inactiveByFallback.get(fallbackKey) ?? []).filter((d) =>
      matchesCounty(unit.countyGeoid, d.countyGeoids),
    );
    if (fallbackMatches.length === 1) {
      inactiveUnits.add(unit.key);
    }
  }

  return inactiveUnits;
}

/**
 * Reads the newest stored Colorado DOLA `lginfo.csv` (and optional `lg2cnty.csv`) from the
 * pipeline bucket without making network requests, returning both:
 * - `inactive`: Census-active units that DOLA marks Inactive/Dissolved (skip during expansion)
 * - `reactivated`: Census-inactive units that DOLA marks Active (restore during expansion and notices)
 */
export async function coDolaUnitStatus(
  ctx: RunContext,
  units: readonly Pick<ExpandUnit, 'key' | 'name' | 'kind' | 'censusActive' | 'countyGeoid'>[],
): Promise<{
  readonly inactive: ReadonlySet<string>;
  readonly reactivated: ReadonlySet<string>;
}> {
  const infoEdition = await newestStoredEdition(ctx, DOLA_DATASET, DOLA_FILES.info);
  if (infoEdition === null) return { inactive: new Set(), reactivated: new Set() };

  const governments = await readDolaGovernments(
    await openDatasetFile(ctx, bucketKeys.dataset(DOLA_DATASET, infoEdition, DOLA_FILES.info)),
  );
  const countyEdition = await newestStoredEdition(ctx, DOLA_DATASET, DOLA_FILES.counties);
  const counties =
    countyEdition === null
      ? new Map<string, readonly string[]>()
      : await readDolaCounties(
          await openDatasetFile(
            ctx,
            bucketKeys.dataset(DOLA_DATASET, countyEdition, DOLA_FILES.counties),
          ),
        );

  const status = dolaSpecialDistrictStatus({ governments, counties });
  const inactive = findCoDolaInactiveUnits(units as readonly ExpandUnit[], status);
  const reactivated = findCoDolaReactivatedUnits(units, status);
  ctx.log.info('expand.co_dola_status', {
    state: 'CO',
    edition: infoEdition,
    dolaActive: status.active.length,
    dolaInactive: status.inactive.length,
    filteredUnits: inactive.size,
    reactivatedUnits: reactivated.size,
  });
  return { inactive, reactivated };
}

/**
 * Reads the newest stored Colorado DOLA `lginfo.csv` (and optional `lg2cnty.csv`) from the
 * pipeline bucket without making network requests, returning unit keys for inactive/dissolved
 * special districts that should be skipped during expansion.
 */
export async function coDolaInactiveUnits(
  ctx: RunContext,
  units: readonly ExpandUnit[],
): Promise<ReadonlySet<string>> {
  const { inactive } = await coDolaUnitStatus(ctx, units);
  return inactive;
}
