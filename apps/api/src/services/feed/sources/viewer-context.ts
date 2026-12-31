import { activeDistricts, districts } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { localDateTimeIn } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

// What every feed source reads about the viewer (L-feed-sources). Seven statements, each on the
// index named above it. The ids it holds are private to the viewer and never logged.

/** The zone whose date is "today" in a list query's date parameter: the last United States zone to change date. */
const PREFILTER_ZONE = 'Pacific/Pago_Pago';

export type GeometryQuality = 'exact' | 'parent_fallback' | 'county_approx';

export type ViewerDistrict = {
  id: string;
  level: string;
  geometryQuality: GeometryQuality;
  state: string;
  /** user_districts.share_rank */
  rank?: number | null;
};

export type ViewerContext = {
  userId: string;
  /** users.personalize */
  personalize: boolean;
  /** users.feed_revision, read before anything else of the viewer. */
  feedRevision: number;
  /** Any user_districts row, retired districts included: FeedUser.hasDistricts. */
  hasDistrictRows: boolean;
  /** users.districts_stale_at */
  districtsStaleAt: Date | null;
  /** The viewer's districts that are not retired, with their jurisdiction's state. */
  districts: ViewerDistrict[];
  /** "The user's state" (L-feed-sources); null with no districts. */
  state: string | null;
  /** user_issues */
  issues: { issueId: string; starred: boolean }[];
  /** issues.id to issues.sort, every issue. */
  issueSort: ReadonlyMap<string, number>;
  followedUserIds: ReadonlySet<string>;
  followedPersonIds: ReadonlySet<string>;
  followedOfficeIds: ReadonlySet<string>;
  bookmarkedOfficeIds: ReadonlySet<string>;
  /** Offices of the viewer's open declarations (ended_at null). */
  declaredOfficeIds: ReadonlySet<string>;
  /** Today's calendar date in Pacific/Pago_Pago, YYYY-MM-DD. */
  todayPagoPago: string;
};

const GEOMETRY_QUALITIES: ReadonlySet<string> = new Set<GeometryQuality>([
  'exact',
  'parent_fallback',
  'county_approx',
]);

function geometryQualityOf(value: string): GeometryQuality {
  if (!GEOMETRY_QUALITIES.has(value)) {
    throw new RangeError('A district has an unknown geometry quality.');
  }
  return value as GeometryQuality; // checked against the three values above
}

const vd = alias(districts, 'd');
const UNRANKED = Number.MAX_SAFE_INTEGER;

/**
 * The user's state: the state of the viewer's `state`-level district when there is one (of several
 * the one with the largest part of their ZIP code, else the smaller code); otherwise the most frequent state among the districts,
 * ties to the smaller code; otherwise null.
 */
export function viewerState(list: readonly ViewerDistrict[]): string | null {
  const stateLevel = list
    .filter((district) => district.level === 'state')
    .sort((a, b) => (a.rank ?? UNRANKED) - (b.rank ?? UNRANKED) || (a.state < b.state ? -1 : 1));
  const first = stateLevel[0]?.state;
  if (first !== undefined) {
    return first;
  }
  const counts = new Map<string, number>();
  for (const district of list) {
    counts.set(district.state, (counts.get(district.state) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [state, count] of counts) {
    if (count > bestCount || (count === bestCount && best !== null && state < best)) {
      best = state;
      bestCount = count;
    }
  }
  return best;
}

/** The viewer context of one feed build. */
export async function loadViewerContext(
  tx: Tx,
  viewerId: string,
  now: Date,
): Promise<ViewerContext> {
  // index: users_pkey; user_districts_pkey (user_id prefix)
  const [user] = await tx.execute<{
    personalize: boolean;
    feed_revision: number;
    stale_ms: number | string | null;
    has_district_rows: boolean;
  }>(
    sql`select u.personalize, u.feed_revision,
               (extract(epoch from u.districts_stale_at) * 1000)::float8 as stale_ms,
               exists (select 1 from user_districts ud where ud.user_id = ${viewerId}::uuid) as has_district_rows
        from users u
        where u.id = ${viewerId}::uuid`,
    'objects',
  );
  if (user === undefined) {
    throw new Error('The feed viewer has no users row.');
  }

  // index: user_districts_pkey (user_id prefix); districts_pkey; jurisdictions_pkey
  const districtRows = await tx.execute<{
    id: string;
    level: string;
    geometry_quality: string;
    state: string;
    rank: number | null;
  }>(
    sql`select ${vd.id} as id, ${vd.level} as level, ${vd.geometryQuality} as geometry_quality, j.state,
               ud.share_rank as rank
        from user_districts ud
        join ${districts} ${vd} on ${vd.id} = ud.district_id
        join jurisdictions j on j.id = ${vd.jurisdictionId}
        where ud.user_id = ${viewerId}::uuid and ${activeDistricts(vd)}
        order by ${vd.id}`,
    'objects',
  );

  // index: user_issues_pkey (user_id prefix)
  const issueRows = await tx.execute<{ issue_id: string; starred: boolean }>(
    sql`select ui.issue_id, ui.starred from user_issues ui
        where ui.user_id = ${viewerId}::uuid
        order by ui.issue_id`,
    'objects',
  );

  // index: issues_pkey (the whole reference table of issues)
  const sortRows = await tx.execute<{ id: string; sort: number }>(
    sql`select i.id, i.sort from issues i`,
    'objects',
  );

  // index: follows_follower
  const followRows = await tx.execute<{ target_type: string; target_id: string }>(
    sql`select f.target_type, f.target_id from follows f where f.follower_id = ${viewerId}::uuid`,
    'objects',
  );

  // index: bookmarks_user
  const bookmarkRows = await tx.execute<{ office_id: string }>(
    sql`select b.office_id from bookmarks b where b.user_id = ${viewerId}::uuid`,
    'objects',
  );

  // index: declarations_user
  const declarationRows = await tx.execute<{ office_id: string }>(
    sql`select dc.office_id from declarations dc
        where dc.user_id = ${viewerId}::uuid and dc.ended_at is null`,
    'objects',
  );

  const viewerDistricts = districtRows.map((row) => ({
    id: row.id,
    level: row.level,
    geometryQuality: geometryQualityOf(row.geometry_quality),
    state: row.state,
    rank: row.rank,
  }));
  const followed = (type: string): Set<string> =>
    new Set(followRows.filter((row) => row.target_type === type).map((row) => row.target_id));
  return {
    userId: viewerId,
    personalize: user.personalize,
    feedRevision: user.feed_revision,
    hasDistrictRows: user.has_district_rows,
    districtsStaleAt: user.stale_ms === null ? null : new Date(Number(user.stale_ms)),
    districts: viewerDistricts,
    state: viewerState(viewerDistricts),
    issues: issueRows.map((row) => ({ issueId: row.issue_id, starred: row.starred })),
    issueSort: new Map(sortRows.map((row) => [row.id, row.sort])),
    followedUserIds: followed('user'),
    followedPersonIds: followed('person'),
    followedOfficeIds: followed('office'),
    bookmarkedOfficeIds: new Set(bookmarkRows.map((row) => row.office_id)),
    declaredOfficeIds: new Set(declarationRows.map((row) => row.office_id)),
    todayPagoPago: localDateTimeIn(PREFILTER_ZONE, now).date,
  };
}
