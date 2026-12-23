import { placeOfficeCounts } from '@citizenrun/db';
import type { PlaceOfficeCount } from '@citizenrun/db';
import { ApiError, localDateTimeIn } from '@citizenrun/shared';
import type { Level, MapPlace, OfficeListQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { PREFILTER_ZONE, hasIssues, officeListFiltersOf } from './list-offices.ts';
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

/** The offices a resident of the place can vote for, by level, under the filters of `query` (D-1087). */
export async function getMapPlace(
  deps: Deps,
  input: {
    viewer: Pick<Viewer, 'userId'>;
    districtId: string;
    query: OfficeListQuery;
    now: Date;
  },
): Promise<MapPlace> {
  const { viewer, query, now } = input;
  const place = await readPlace(deps.db, input.districtId);
  if (place === null) {
    throw new ApiError('not_found');
  }
  const personal = await hasIssues(deps.db, viewer.userId);
  const rows = await placeOfficeCounts(deps.db, {
    place: place.kind === 'state' ? { state: place.state } : { id: place.id },
    filters: officeListFiltersOf(query, viewer.userId, {
      near: null,
      bbox: null,
      excludeViewerDistricts: false,
      excludeStates: [],
    }),
    viewer: personal ? { personal: true, viewerId: viewer.userId } : { personal: false },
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
