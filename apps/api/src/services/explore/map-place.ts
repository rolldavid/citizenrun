import { placeOfficeCounts } from '@citizenrun/db';
import type { PlaceOfficeCount } from '@citizenrun/db';
import { ApiError, localDateTimeIn } from '@citizenrun/shared';
import type { Level, MapPlace, OfficeListQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { PREFILTER_ZONE, officeListFiltersOf, personalViewerId } from './list-offices.ts';
import { readPlace } from './place.ts';

/** The order of the groups: from the whole country to the smallest district. */
const GROUP_ORDER: readonly Level[] = ['federal', 'state', 'county', 'local', 'special'];

function groupOf(level: Level, rows: readonly PlaceOfficeCount[]): MapPlace['groups'][number] {
  const own = rows.filter((row) => row.level === level);
  return {
    level,
    count: own.reduce((sum, row) => sum + row.count, 0),
    approximate: own.reduce((sum, row) => sum + row.approximate, 0),
    types: own.map(({ officeTypeId, count, approximate }) => ({
      officeTypeId,
      count,
      approximate,
    })),
  };
}

/** The offices whose districts cover some or all of the place, by level, under the filters of `query` (D-1087). */
export async function getMapPlace(
  deps: Deps,
  input: {
    /** Null for a visitor with no account (D-1088). */
    viewer: Pick<Viewer, 'userId'> | null;
    districtId: string;
    query: OfficeListQuery;
    now: Date;
  },
): Promise<MapPlace> {
  const { query, now } = input;
  const userId = input.viewer?.userId ?? null;
  const place = await readPlace(deps.db, input.districtId);
  if (place === null) {
    throw new ApiError('not_found');
  }
  const personalId = await personalViewerId(deps.db, userId);
  const rows = await placeOfficeCounts(deps.db, {
    place: place.kind === 'state' ? { state: place.state } : { id: place.id },
    filters: officeListFiltersOf(query, userId, {
      near: null,
      bbox: null,
      excludeViewerDistricts: false,
      excludeStates: [],
      home: null,
    }),
    viewer: personalId === null ? { personal: false } : { personal: true, viewerId: personalId },
    todayPagoPago: localDateTimeIn(PREFILTER_ZONE, now).date,
    now,
  });
  const groups = GROUP_ORDER.map((level) => groupOf(level, rows));
  return {
    district: place.district,
    kind: place.kind,
    state: place.state,
    complete: place.complete,
    total: groups.reduce((sum, group) => sum + group.count, 0),
    groups,
  };
}
