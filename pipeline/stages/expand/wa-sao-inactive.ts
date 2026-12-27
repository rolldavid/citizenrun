// Filters ended/dissolved Washington special districts from expansion and annotates their
// jurisdiction rows with verified `ended_on` dates from the Washington State Auditor FIT register.
// Never drops a district that also has an active SAO register row (e.g. a renamed district such as
// Mukilteo Water District -> Mukilteo Water and Wastewater District).
import { BJurisdictionSchema, FieldMetaRowSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { normaliseCountyKey } from '../../contacts/feed-cache.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  WA_SAO_FIT_ENDPOINT,
  WaSaoRegisterRowSchema,
  normaliseWaGovName,
} from '../../sources/wa-sao-contacts.ts';
import type { WaSaoRegisterRow } from '../../sources/wa-sao-contacts.ts';
import { z } from 'zod';
import type { ExpandUnit } from './units.ts';

export const WA_SAO_REGISTER_SNAPSHOT_KEY = 'pipeline-state/contacts/feeds/wa-sao-register.json';

export type WaEndedDistrictRecord = {
  readonly unitKey: string;
  readonly name: string;
  readonly endedOn: string;
  readonly sourceUrl: string;
  readonly quote: string;
};

/**
 * Verified ended Washington special districts with a printed SAO FIT end date and no active
 * successor row under the same identity. Mukilteo Water District (census:159206) is intentionally
 * omitted because it was renamed rather than dissolved.
 */
export const WA_SAO_ENDED_DISTRICTS: ReadonlyMap<string, WaEndedDistrictRecord> = new Map(
  (
    [
      ['census:217227', 'Peshastin Water District', '2024-03-26'],
      ['census:114694', 'Douglas County Public Hospital District 3', '2023-11-14'],
      ['census:158897', 'Grays Harbor County Fire Protection District 3', '2019-02-12'],
      ['census:158909', 'Grays Harbor County Fire Protection District 16', '2024-01-01'],
      ['census:205609', 'Grays Harbor County Fire Protection District 11', '2019-02-12'],
      ['census:158941', 'Jefferson County Fire Protection District 3', '2022-12-31'],
      ['census:245625', 'Jefferson County Parks and Recreation District #2', '2020-10-09'],
      ['census:114739', 'Kittitas County Fire Protection District 8', '2018-01-01'],
      ['census:196002', 'Lewis County (Onalaska) Water-Sewer District 5', '2020-06-29'],
      ['census:159073', 'Mason County Fire Protection District 1', '2021-01-21'],
      ['census:159074', 'Mason County Fire Protection District 3', '2024-07-01'],
      ['census:159082', 'Mason County Fire Protection District 17', '2026-01-01'],
      ['census:136267', 'Pacific County (North Cove) Fire Protection District 5', '2021-02-19'],
      ['census:217294', 'Bullerville Utility District', '2017-02-21'],
      ['census:159232', 'Snohomish County Fire Protection District 23', '2023-01-01'],
      ['census:159274', 'Thurston County Fire Protection District 5', '2018-09-01'],
      ['census:136358', 'Cowiche Sewer District', '2024-01-12'],
      ['census:136279', 'Pierce County Fire Protection District 18', '2026-01-01'],
      ['census:202785', 'Pierce County Fire Protection District 21', '2026-01-01'],
    ] as const
  ).map(([unitKey, name, endedOn]) => [
    unitKey,
    {
      unitKey,
      name,
      endedOn,
      sourceUrl: WA_SAO_FIT_ENDPOINT,
      quote: `Washington State Auditor FIT register end date ${endedOn} for ${name}.`,
    },
  ]),
);

const RegisterSnapshotSchema = z.strictObject({
  rows: z.array(WaSaoRegisterRowSchema),
});

function countyMatches(unitCountyName: string | null, rowCounty: string | null): boolean {
  if (unitCountyName === null || rowCounty === null) return true;
  return normaliseCountyKey(unitCountyName) === normaliseCountyKey(rowCounty);
}

/**
 * Checks whether an active SAO register row matches the unit either by exact normalized name
 * or as a rename/expansion sharing the unit's distinctive leading words (e.g.
 * `mukilteo water district` -> `mukilteo water and wastewater district`).
 */
function hasActiveRegisterMatch(
  unitNorm: string,
  unitCounty: string | null,
  activeByNorm: ReadonlyMap<string, readonly WaSaoRegisterRow[]>,
  activeRows: readonly WaSaoRegisterRow[],
): boolean {
  const exact = activeByNorm.get(unitNorm) ?? [];
  if (exact.some((r) => countyMatches(unitCounty, r.county))) return true;

  const unitStem = unitNorm
    .replace(/\bdistrict\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (unitStem.length < 6 || /\d/.test(unitStem)) return false;
  for (const row of activeRows) {
    if (!countyMatches(unitCounty, row.county)) continue;
    const rowNorm = normaliseWaGovName(row.common_name);
    if (rowNorm.startsWith(`${unitStem} `) || rowNorm.includes(` ${unitStem} `)) {
      return true;
    }
  }
  return false;
}

/**
 * Identifies active Census special-district units in Washington that have a printed SAO end date
 * and NO active SAO register row. Never marks a renamed district (such as Mukilteo Water District)
 * as ended when an active register row matches it.
 */
export function findWaSaoEndedUnits(
  units: readonly ExpandUnit[],
  registerRows: readonly WaSaoRegisterRow[] = [],
  countyNameByGeoid?: ReadonlyMap<string, string>,
): ReadonlyMap<string, WaEndedDistrictRecord> {
  const activeRows: WaSaoRegisterRow[] = [];
  const activeByNorm = new Map<string, WaSaoRegisterRow[]>();
  const endedByNorm = new Map<string, WaSaoRegisterRow[]>();

  for (const row of registerRows) {
    const key = normaliseWaGovName(row.common_name);
    if (key === '') continue;
    if (row.is_active && row.end_date === null) {
      activeRows.push(row);
      const list = activeByNorm.get(key) ?? [];
      list.push(row);
      activeByNorm.set(key, list);
    } else if (row.end_date !== null) {
      const list = endedByNorm.get(key) ?? [];
      list.push(row);
      endedByNorm.set(key, list);
    }
  }

  const result = new Map<string, WaEndedDistrictRecord>();
  for (const unit of units) {
    if (unit.kind !== 'special_district' || unit.censusActive !== true) continue;
    const unitNorm = normaliseWaGovName(unit.name);
    const unitCounty =
      unit.countyGeoid !== null && countyNameByGeoid !== undefined
        ? (countyNameByGeoid.get(unit.countyGeoid) ?? null)
        : null;

    if (
      registerRows.length > 0 &&
      hasActiveRegisterMatch(unitNorm, unitCounty, activeByNorm, activeRows)
    ) {
      continue;
    }

    const staticHit = WA_SAO_ENDED_DISTRICTS.get(unit.key);
    if (staticHit !== undefined) {
      result.set(unit.key, staticHit);
      continue;
    }

    if (registerRows.length === 0) continue;
    const endedMatches = (endedByNorm.get(unitNorm) ?? []).filter((r) =>
      countyMatches(unitCounty, r.county),
    );
    if (endedMatches.length === 1) {
      const hit = endedMatches[0];
      if (hit !== undefined && hit.end_date !== null) {
        result.set(unit.key, {
          unitKey: unit.key,
          name: unit.name,
          endedOn: hit.end_date,
          sourceUrl: WA_SAO_FIT_ENDPOINT,
          quote: `Washington State Auditor FIT register end date ${hit.end_date} for ${hit.common_name}.`,
        });
      }
    }
  }

  return result;
}

/**
 * Reads any cached WA SAO FIT register snapshot from the pipeline bucket without making network
 * requests and returns ended Washington special-district units.
 */
export async function waSaoEndedUnits(
  ctx: RunContext,
  units: readonly ExpandUnit[],
): Promise<ReadonlyMap<string, WaEndedDistrictRecord>> {
  let registerRows: readonly WaSaoRegisterRow[] = [];
  try {
    const snap = await ctx.bucket.getJson(WA_SAO_REGISTER_SNAPSHOT_KEY, RegisterSnapshotSchema);
    if (snap !== null) {
      registerRows = snap.rows;
    }
  } catch {
    registerRows = [];
  }
  const ended = findWaSaoEndedUnits(units, registerRows);
  ctx.log.info('expand.wa_sao_inactive', {
    state: 'WA',
    registerRows: registerRows.length,
    filteredUnits: ended.size,
  });
  return ended;
}

/**
 * Writes verified `ended_on` dates and `field_meta.ended_on` proof onto ended Washington
 * special-district jurisdictions without touching active or renamed districts.
 */
export function applyWaEndedJurisdictions(
  jurisdictions: readonly BJurisdiction[],
  checkedAt: string,
  endedMap: ReadonlyMap<string, WaEndedDistrictRecord> = WA_SAO_ENDED_DISTRICTS,
): BJurisdiction[] {
  return jurisdictions.map((j) => {
    if (j.state !== 'WA' || j.kind !== 'special_district') return j;
    if ((j.ended_on ?? null) !== null) return j;
    const ended = endedMap.get(j.source_key);
    if (ended === undefined) return j;
    const proof = FieldMetaRowSchema.parse({
      source_url: ended.sourceUrl,
      quote: ended.quote,
      confidence: 'medium',
      checked_at: checkedAt,
    });
    return BJurisdictionSchema.parse({
      ...j,
      ended_on: ended.endedOn,
      field_meta: {
        ...j.field_meta,
        ended_on: proof,
      },
    });
  });
}
