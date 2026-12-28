// The offices of a chosen place, by level (D-1087): the pure part between the counts endpoint and
// the sheet.
import type { Level, MapPlace, OfficeType } from '@citizenrun/shared';
import type { GetMapPlaceParams, ListOfficesParams } from '@citizenrun/shared/api';

import { districtTitle } from '@/lib/view-models/district-title';

import type { ExploreFilters } from './explore.types';

/** The rows a group shows before "Show all". */
export const PLACE_PREVIEW_ROWS = 3;

export type PlaceOfficeGroup = {
  level: Level;
  count: number;
  /** Offices of `count` with no boundary of their own: say that their area is approximate. */
  approximate: number;
  /** The office types of the group, largest first; `name` is null for a type this build does not know. */
  types: readonly {
    officeTypeId: string;
    name: string | null;
    count: number;
    approximate: number;
  }[];
};

export type PlaceOffices = {
  districtId: string;
  name: string;
  kind: MapPlace['kind'];
  /** The level of the place itself, for its color. */
  level: Level;
  state: string;
  total: number;
  approximate: number;
  /** False: overlapping districts are still being worked out, so the counts are not whole yet. */
  complete: boolean;
  /** The groups with an office, in the API's order: federal, state, county, local, special. */
  groups: readonly PlaceOfficeGroup[];
  /** The levels with no office under the filters. */
  empty: readonly Level[];
};

/** The sheet's groups from the endpoint's answer. */
export function buildPlaceOffices(
  place: MapPlace,
  officeTypes: readonly OfficeType[],
): PlaceOffices {
  const names = new Map(officeTypes.map((type) => [type.id, type.name]));
  const groups = place.groups.map((group): PlaceOfficeGroup => ({
    level: group.level,
    count: group.count,
    approximate: group.approximate,
    types: group.types.map((type) => ({ ...type, name: names.get(type.officeTypeId) ?? null })),
  }));
  return {
    districtId: place.district.id,
    name: districtTitle(place.district.name),
    kind: place.kind,
    level: place.district.level,
    state: place.state,
    total: place.total,
    approximate: groups.reduce((sum, group) => sum + group.approximate, 0),
    complete: place.complete,
    groups: groups.filter((group) => group.count > 0),
    empty: groups.filter((group) => group.count === 0).map((group) => group.level),
  };
}

/**
 * The filters both place endpoints take. "My issues" is no filter here, as on the map: a place lists
 * every office until one issue is chosen. The scope is the place itself, so it is left out.
 */
export function placeFilterParams(
  filters: ExploreFilters,
  selectedIssueId: string | null,
): GetMapPlaceParams {
  return {
    ...(selectedIssueId === null ? {} : { issue: selectedIssueId }),
    ...(filters.minPayCents === null ? {} : { minPay: filters.minPayCents }),
    // false is no filter, so it is left out.
    ...(filters.fitsDayJob ? { fitsDayJob: 'true' as const } : {}),
    ...(filters.maxHours === null ? {} : { maxHours: filters.maxHours }),
    ...(filters.deadlineWithin === null ? {} : { deadlineWithin: filters.deadlineWithin }),
    ...(filters.openSeat ? { openSeat: 'true' as const } : {}),
    ...(filters.voteWithin === null ? {} : { voteWithin: filters.voteWithin }),
    ...(filters.minImpact === null ? {} : { minImpact: filters.minImpact }),
    ...(filters.minEase === null ? {} : { minEase: filters.minEase }),
    ...(filters.level === null ? {} : { level: filters.level }),
  };
}

/** E-EXP-01's query for one group of a place. */
export function placeGroupListParams(
  districtId: string,
  level: Level,
  filters: ExploreFilters,
  selectedIssueId: string | null,
  limit: number,
): ListOfficesParams {
  return {
    ...placeFilterParams(filters, selectedIssueId),
    place: districtId,
    level,
    sort: filters.sort,
    limit,
  };
}
