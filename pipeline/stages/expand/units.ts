// The government units a template is applied to: stage 1's jurisdictions with the listing columns
// the template matches on, and the district each unit's offices stand on.
import type { BDistrict, BDistrictFallback, BJurisdiction } from '@citizenrun/shared';
import type { AddedUnitEntry, TxWaterDistrictAlias } from '../../lib/data-files-added-units.ts';
import type { ParsedListingRow } from '../../sources/census-gus.ts';
import type { TexasWaterMatch } from './tx-water.ts';
import { unitTypeCode } from '../base/listing.ts';

export type ExpandUnitKind =
  'county' | 'city' | 'township' | 'school_district' | 'special_district';

export type ExpandUnit = {
  /** Present only after the legal class and active district have been independently confirmed. */
  readonly txWater?: TexasWaterMatch;
  /** Authoritative state register ID for added non-Census districts (TCEQ/SPDPID/DOLA/OPM/SoS/AFR). */
  readonly stateRegisterId?: string | null;
  /** Verified statutory board size for an added unit (e.g. 5, or 7 under C.R.S. 32-1-902.5). */
  readonly verifiedBoardSize?: number | null;
  readonly key: string; // census:<PID6> or <state_register>:<id>
  readonly kind: ExpandUnitKind;
  readonly name: string;
  readonly population: number | null;
  readonly censusActive: boolean | null;
  readonly timezone: string | null;
  /** The integer before the first space or hyphen of UNIT_TYPE (general purpose units). */
  readonly unitTypeCode: number | null;
  /** FUNCTION_NAME (special districts). */
  readonly functionName: string | null;
  /** SCHOOL_LEVEL_DESCRIPTION. */
  readonly schoolLevel: string | null;
  /** FIPS_STATE + FIPS_COUNTY. */
  readonly countyGeoid: string | null;
  /** FIPS_STATE + FIPS_PLACE (municipalities). */
  readonly placeGeoid: string | null;
  /** The unit's exact tiger: district, else its county_approx: or parent_fallback:...:all district. */
  readonly ownDistrictKey: string;
  /** [ownDistrictKey] when exact; else the via keys of its fallback rows. */
  readonly exactViaKeys: readonly string[];
};

const UNIT_KINDS: ReadonlySet<string> = new Set([
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
]);

function isUnitKind(kind: BJurisdiction['kind']): kind is ExpandUnitKind {
  return UNIT_KINDS.has(kind);
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The units of the state, and the number left out because they have no district. */
export function planUnits(
  state: string,
  jurisdictions: readonly BJurisdiction[],
  districts: readonly BDistrict[],
  fallbacks: readonly BDistrictFallback[],
  listing: ReadonlyMap<string, ParsedListingRow>,
): { readonly units: readonly ExpandUnit[]; readonly withoutDistrict: number } {
  const owned = new Map<string, BDistrict[]>();
  for (const district of districts) {
    const list = owned.get(district.jurisdiction_key) ?? [];
    list.push(district);
    owned.set(district.jurisdiction_key, list);
  }
  const viaOf = new Map<string, string[]>();
  for (const row of fallbacks) {
    const list = viaOf.get(row.district_key) ?? [];
    list.push(row.via_district_key);
    viaOf.set(row.district_key, list);
  }
  const units: ExpandUnit[] = [];
  let withoutDistrict = 0;
  for (const jurisdiction of jurisdictions) {
    if (jurisdiction.state !== state || !isUnitKind(jurisdiction.kind)) {
      continue;
    }
    const key = jurisdiction.source_key;
    const own = (owned.get(key) ?? []).sort((a, b) => byteOrder(a.source_key, b.source_key));
    const exact = own.find((d) => d.source_key.startsWith('tiger:'));
    const approx =
      own.find((d) => d.source_key === `county_approx:${key}`) ??
      own.find((d) => d.source_key === `parent_fallback:${key}:all`);
    const ownDistrict = exact ?? approx;
    if (ownDistrict === undefined) {
      withoutDistrict += 1;
      continue;
    }
    const listed = listing.get(key.slice('census:'.length)) ?? null;
    const fipsCounty = listed?.fips_county ?? null;
    const fipsPlace = listed?.fips_place ?? null;
    const cousubCountyGeoid =
      /^tiger:cousub:(\d{5})\d{5}$/u.exec(ownDistrict.source_key)?.[1] ?? null;
    units.push({
      key,
      kind: jurisdiction.kind,
      name: jurisdiction.name,
      population: jurisdiction.population,
      censusActive: jurisdiction.census_active,
      timezone: jurisdiction.timezone,
      unitTypeCode:
        listed !== null && listed.tab === 'General Purpose' ? unitTypeCode(listed.unit_type) : null,
      functionName: listed?.function_name ?? null,
      schoolLevel: listed?.school_level_description ?? null,
      countyGeoid:
        listed !== null && fipsCounty !== null
          ? `${listed.fips_state}${fipsCounty}`
          : cousubCountyGeoid,
      placeGeoid: listed !== null && fipsPlace !== null ? `${listed.fips_state}${fipsPlace}` : null,
      ownDistrictKey: ownDistrict.source_key,
      // A boundary upgrade keeps the original county_approx key and removes its fallback rows.
      exactViaKeys:
        ownDistrict.geometry_quality === 'exact'
          ? [ownDistrict.source_key]
          : [...(viaOf.get(ownDistrict.source_key) ?? [])].sort(byteOrder),
    });
  }
  units.sort((a, b) => byteOrder(a.key, b.key));
  return { units, withoutDistrict };
}

/**
 * The state's county, city, township, school and special district units with their listing columns
 * (the parsed listing keyed by PID6). A unit with no district of its own is left out.
 */
export function unitsFor(
  state: string,
  jurisdictions: readonly BJurisdiction[],
  districts: readonly BDistrict[],
  fallbacks: readonly BDistrictFallback[],
  listing: ReadonlyMap<string, ParsedListingRow>,
): readonly ExpandUnit[] {
  return planUnits(state, jurisdictions, districts, fallbacks, listing).units;
}

const DISTRICT_KIND_WORDS_RE =
  /\b(?:municipal\s+utility\s+district|water\s+control\s+and\s+improvement\s+district|fresh\s+water\s+supply\s+district|special\s+utility\s+district|utility\s+district|water\s+supply\s+district|municipal\s+management\s+district|management\s+district|municipal\s+water\s+authority|improvement\s+district|water\s+district|limited\s+district|conservation\s+district|emergency\s+services?\s+district|metropolitan\s+district|special\s+road\s+district|fire\s+protection\s+district|ambulance\s+district|sewer\s+district|mud|wcid|fwsd|sud|ud|wsd|mwa|mmd|md|esd|srd|swrd)\b/giu;

const TX_MANAGEMENT_RE = /\bmanagement\s+district\b/iu;

/**
 * Strips district kind words, county suffixes, punctuation, and common spelling typos so runtime
 * deduplication catches same-board spelling/kind variants (e.g. FWSD 4-A vs Fresh Water Supply
 * District No. 4-A, Lakeside WCID 2B vs 2-B, Cedar Bayou Park Utlity vs UD) while preserving
 * distinct numbered sister districts.
 */
export function normalizeDistrictCoreName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\butlity\b/gu, 'utility')
    .replace(/\bdistict\b/gu, 'district')
    .replace(/\bof\s+[a-z0-9 &.,'-]+count(?:y|ies)\b/gu, '')
    .replace(/\([^)]*\)/gu, '')
    .replace(DISTRICT_KIND_WORDS_RE, '')
    .replace(/\bno\.?\s*/gu, '')
    .replace(/\bcount(?:y|ies)\b/gu, '')
    .replace(/\bco\.?\b/gu, '')
    .replace(/[^a-z0-9]+/gu, '');
}

export type MergeAddedUnitsOptions = {
  /** Verified Texas state-number & same-board aliases to block duplicate unit creation. */
  readonly txAliases?: readonly TxWaterDistrictAlias[];
  /** Optional default timezone for added units in this state. */
  readonly defaultTimezone?: string | null;
};

export type MergeAddedUnitsResult = {
  readonly units: readonly ExpandUnit[];
  readonly added: readonly ExpandUnit[];
  readonly skippedDuplicate: readonly string[];
  readonly skippedHeld: readonly string[];
};

/**
 * Merges verified non-Census districts from `data/added-units.yaml` into a state's `ExpandUnit`
 * list while preventing duplicate creation of any board already present in the Census listing.
 * - Blocks every Texas state number mapped as `state_number`, `renamed`, `same_board`, or
 *   `hold_for_review` in `data/tx-water-district-aliases.yaml`.
 * - Blocks Texas management districts (often appointed).
 * - Blocks any candidate whose kind-stripped core name equals an existing unit in the same county
 *   UNLESS its state district number is explicitly marked `distinct_board` (such as Johnson County
 *   MUD 2 and Gillespie County MUD 1).
 */
export function mergeAddedUnits(
  state: string,
  existingUnits: readonly ExpandUnit[],
  addedEntries: readonly AddedUnitEntry[],
  opts: MergeAddedUnitsOptions = {},
): MergeAddedUnitsResult {
  const existingKeys = new Set(existingUnits.map((u) => u.key));
  const existingCores = new Map<string, Set<string | null>>();
  for (const unit of existingUnits) {
    if (unit.kind !== 'special_district') continue;
    const core = normalizeDistrictCoreName(unit.name);
    if (core === '') continue;
    const counties = existingCores.get(core) ?? new Set<string | null>();
    counties.add(unit.countyGeoid);
    existingCores.set(core, counties);
  }

  const blockedTxNumbers = new Set<string>();
  const distinctTxNumbers = new Set<string>();
  for (const alias of opts.txAliases ?? []) {
    if (alias.match_kind === 'distinct_board') {
      distinctTxNumbers.add(alias.state_district_number);
    } else {
      blockedTxNumbers.add(alias.state_district_number);
    }
  }

  const added: ExpandUnit[] = [];
  const skippedDuplicate: string[] = [];
  const skippedHeld: string[] = [];

  for (const entry of addedEntries) {
    if (entry.state !== state) continue;
    if (existingKeys.has(entry.key)) {
      skippedDuplicate.push(entry.key);
      continue;
    }
    if (
      state === 'TX' &&
      (TX_MANAGEMENT_RE.test(entry.name) || TX_MANAGEMENT_RE.test(entry.district_type))
    ) {
      skippedHeld.push(entry.key);
      continue;
    }
    if (state === 'TX' && blockedTxNumbers.has(entry.state_register_id)) {
      skippedDuplicate.push(entry.key);
      continue;
    }

    const core = normalizeDistrictCoreName(entry.name);
    const existingForCore = core !== '' ? existingCores.get(core) : undefined;
    const isExplicitDistinct = state === 'TX' && distinctTxNumbers.has(entry.state_register_id);
    if (
      !isExplicitDistinct &&
      existingForCore !== undefined &&
      (entry.county_geoid === null ||
        existingForCore.has(entry.county_geoid) ||
        existingForCore.has(null))
    ) {
      skippedDuplicate.push(entry.key);
      continue;
    }

    const ownDistrictKey =
      entry.kind === 'city' && entry.place_geoid
        ? `tiger:place:${entry.place_geoid}`
        : entry.county_geoid !== null
          ? `county_approx:${entry.key}`
          : `parent_fallback:${entry.key}:all`;
    const unit: ExpandUnit = {
      key: entry.key,
      kind: entry.kind,
      name: entry.name,
      population: null,
      censusActive: true,
      timezone: opts.defaultTimezone ?? null,
      unitTypeCode: null,
      functionName: entry.kind === 'special_district' ? entry.district_type : null,
      schoolLevel: null,
      countyGeoid: entry.county_geoid,
      placeGeoid: entry.place_geoid ?? null,
      ownDistrictKey,
      exactViaKeys:
        entry.kind === 'city' && entry.place_geoid
          ? [`tiger:place:${entry.place_geoid}`]
          : entry.county_geoid !== null
            ? [`tiger:county:${entry.county_geoid}`]
            : [],
      stateRegisterId: entry.state_register_id,
      verifiedBoardSize: entry.board_size,
    };
    added.push(unit);
    existingKeys.add(unit.key);
    if (core !== '') {
      const counties = existingCores.get(core) ?? new Set<string | null>();
      counties.add(entry.county_geoid);
      existingCores.set(core, counties);
    }
  }

  const units = [...existingUnits, ...added].sort((a, b) => byteOrder(a.key, b.key));
  return { units, added, skippedDuplicate, skippedHeld };
}
