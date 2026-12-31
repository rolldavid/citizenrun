import {
  PLACE_SET_MAX,
  SET_PATH_MAX,
  countSetCandidates,
  lookupDistrictsAtPoint,
  narrows,
  officeListRankedPage,
  officeListSetPage,
  officeOpeningPage,
  officeZoneSql,
} from '@citizenrun/db';
import type {
  Db,
  OfficeListAfter,
  OfficeListFilters,
  OfficeListRow as OfficeListDbRow,
  OfficeListSet,
  OpeningOf,
} from '@citizenrun/db';
import { ApiError, daysUntil, localDateTimeIn } from '@citizenrun/shared';
import type {
  BboxFilter,
  NearFilter,
  OfficeListPage,
  OfficeListQuery,
  OfficeSummary,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { civicReadContextOf, loadOfficeSummaries } from '../civic/loaders.ts';
import type { ZipHome } from '../geo/zip-place.ts';
import { boundScanPage } from './bound-scan.ts';
import { readPlace } from './place.ts';
import { bboxBox, bboxTooLarge, nearBox } from './coordinate-sets.ts';
import { officeListCursorOf, readOfficeListCursor } from './office-list-cursor.ts';
import type { OfficeListCursor } from './office-list-cursor.ts';
import { nextVisitorCursor, openVisitorPage } from './visitor-page.ts';

// L-office-list for E-EXP-01, E-EXP-02 and E-EXP-03: the set path for a district, a jurisdiction,
// the viewer's own districts, a point or a box, the ranked path for a state or the nation. Nothing
// is written, and neither the query nor a coordinate is ever logged.

/** What E-EXP-02 and L-explore-mix add to the office list query; coordinates stay in memory. */
export type OfficeListOptions = {
  near: NearFilter | null;
  bbox: BboxFilter | null;
  /** The home of a ZIP code, read in place of the viewer's own districts and state (D-1088). */
  home: ZipHome | null;
  /** Leave out the offices of the viewer's districts (L-explore-mix's state phase). */
  excludeViewerDistricts: boolean;
  /** Leave out the offices of these states (L-explore-mix's nation phase). */
  excludeStates: readonly string[];
  /**
   * Begin the nation's list with the opening order when nothing weighs it, and nothing narrows it but one
   * level of government, which has an order of its own (L-office-list):
   * `unasked` when the query leaves the scope open too, `placeless` when the caller knows that the viewer
   * has no place, `blended` when offices chosen by the viewer's likes came before (L-explore-window), so
   * that the order after them is everyone's.
   */
  opening?: 'unasked' | 'placeless' | 'blended';
  /** Leave out these offices, which came before the list (L-explore-window). */
  excludeOfficeIds?: readonly string[];
};

export const NO_OFFICE_LIST_OPTIONS: OfficeListOptions = {
  near: null,
  bbox: null,
  home: null,
  excludeViewerDistricts: false,
  excludeStates: [],
};

/** One office of L-office-list with the cursor that resumes after it. */
export type OfficeListRow = { id: string; resume: OfficeListCursor };

export type OfficeListRowsInput = {
  /** Null for a visitor with no account (D-1088). */
  viewer: Pick<Viewer, 'userId'> | null;
  query: OfficeListQuery;
  cursor: OfficeListCursor | null;
  limit: number;
  now: Date;
};

// The zone whose date is the earliest anywhere: every deadline still open is on or after it.
export const PREFILTER_ZONE = 'Pacific/Pago_Pago';

type Scope = 'mine' | 'state' | 'nation';

/** The state code of the President's and the Vice President's offices (D-943). */
const NATION_STATE = 'US';

/** Whether the viewer has a user_issues row: personal Impact, else single-issue (E-EXP-01 step 2). */
async function hasIssues(db: Db, userId: string): Promise<boolean> {
  // index: user_issues_pkey
  const rows = await db.execute<{ found: boolean }>(
    sql`select exists (select 1 from user_issues where user_id = ${userId}::uuid) as found`,
    'objects',
  );
  return rows[0]?.found === true;
}

/**
 * Whose issues weigh the Impact: the viewer's once they have chosen any. Null otherwise, which is
 * single-issue mode: a visitor's always (D-1088).
 */
export async function personalViewerId(db: Db, userId: string | null): Promise<string | null> {
  return userId !== null && (await hasIssues(db, userId)) ? userId : null;
}

type StoredDeadline = { nextFilingDeadline: string | null; timezone: string | null };

/** The stored deadline and zone of each id, for the exact day test of rows the bound scan returned. */
async function deadlinesOf(db: Db, ids: readonly string[]): Promise<Map<string, StoredDeadline>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: offices_pkey, jurisdictions_pkey
  const rows = await db.execute<{
    id: string;
    nextFilingDeadline: string | null;
    timezone: string | null;
  }>(
    sql`select o.id, o.next_filing_deadline::text as "nextFilingDeadline", ${officeZoneSql('j')} as timezone
        from offices o
        join jurisdictions j on j.id = o.jurisdiction_id
        where o.id = any(${sql.param(ids)}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

async function hasDistricts(db: Db, userId: string): Promise<boolean> {
  // index: user_districts_pkey
  const rows = await db.execute<{ found: boolean }>(
    sql`select exists (select 1 from user_districts where user_id = ${userId}::uuid) as found`,
    'objects',
  );
  return rows[0]?.found === true;
}

/** The state of most of the viewer's districts, ties by code, and of a measured ZIP code the one that holds most of it; null with no districts (L-explore-mix step 2). */
export async function viewerState(db: Db, userId: string): Promise<string | null> {
  // index: user_districts_pkey, districts_pkey, jurisdictions_pkey
  const rows = await db.execute<{ state: string }>(
    sql`select j.state::text as state
        from user_districts ud
        join districts d on d.id = ud.district_id
        join jurisdictions j on j.id = d.jurisdiction_id
        where ud.user_id = ${userId}::uuid
        group by j.state
        order by min(ud.share_rank) nulls last, count(*) desc, j.state
        limit 1`,
    'objects',
  );
  return rows[0]?.state ?? null;
}

async function everyState(db: Db): Promise<string[]> {
  // index: state_rules_pkey
  const rows = await db.execute<{ state: string }>(
    sql`select state::text as state from state_rules order by state`,
    'objects',
  );
  return rows.map((row) => row.state);
}

/** The scope of the office list query: as given; else `state` with a state; else `mine` with districts and no area; else `nation`. */
async function resolveScope(
  db: Db,
  userId: string | null,
  query: OfficeListQuery,
  options: OfficeListOptions,
): Promise<Scope> {
  if (query.scope !== undefined) {
    if (query.scope === 'mine' && userId === null && options.home === null) {
      // A visitor has no districts of their own.
      throw new ApiError('unauthenticated');
    }
    return query.scope;
  }
  if (query.state !== undefined) {
    return 'state';
  }
  const noArea =
    query.district === undefined &&
    query.place === undefined &&
    query.jurisdiction === undefined &&
    options.near === null &&
    options.bbox === null;
  if (noArea) {
    if (options.home !== null || (userId !== null && (await hasDistricts(db, userId)))) {
      return 'mine';
    }
  }
  return 'nation';
}

/**
 * A state named by `place` is that state's list; any other place is the set path's. An unknown or
 * undrawable district answers 400.
 */
async function resolvePlace(
  db: Db,
  query: OfficeListQuery,
): Promise<{ query: OfficeListQuery; placeId: string | null }> {
  if (query.place === undefined) {
    return { query, placeId: null };
  }
  const place = await readPlace(db, query.place);
  if (place === null) {
    throw new ApiError('invalid_request', { fields: { place: 'invalid_value' } });
  }
  return place.kind === 'state'
    ? { query: { ...query, scope: 'state', state: place.state }, placeId: null }
    : { query, placeId: place.id };
}

export function officeListFiltersOf(
  query: OfficeListQuery,
  userId: string | null,
  options: OfficeListOptions,
  /** The moment an open seat is judged at. */
  now: Date,
): OfficeListFilters {
  return {
    issueIds: query.issue ?? null,
    levels: query.level ?? null,
    officeTypeIds: query.officeType ?? null,
    jurisdictionKinds: query.jurisdictionKind ?? null,
    minPayCents: query.minPay ?? null,
    fitsDayJob: query.fitsDayJob === true,
    maxHours: query.maxHours ?? null,
    deadlineWithinDays: query.deadlineWithin ?? null,
    minImpact: query.minImpact ?? null,
    minEase: query.minEase ?? null,
    openAt: query.openSeat === true ? now : null,
    voteWithin: query.voteWithin === undefined ? null : { now, days: query.voteWithin },
    q: query.q ?? null,
    excludeDistrictsOf: options.excludeViewerDistricts && options.home === null ? userId : null,
    excludeDistrictIds: options.excludeViewerDistricts ? (options.home?.districtIds ?? null) : null,
    excludeStates: options.excludeStates.length > 0 ? options.excludeStates : null,
    excludeOfficeIds: options.excludeOfficeIds ?? null,
  };
}

/** Whether the list has every office: no filter, no typed words, nothing left out. */
function isUnfiltered(filters: OfficeListFilters): boolean {
  return (
    !narrows(filters) &&
    filters.q === null &&
    (filters.excludeDistrictsOf ?? null) === null &&
    (filters.excludeDistrictIds ?? null) === null &&
    (filters.excludeStates ?? null) === null
  );
}

/** The opening order of a list with no filter, or with one level alone; null for any other list. */
function openingOf(filters: OfficeListFilters): OpeningOf | null {
  const { levels } = filters;
  if (!isUnfiltered({ ...filters, levels: null }) || (levels !== null && levels.length !== 1)) {
    return null;
  }
  const level = levels?.[0] ?? null;
  return { level };
}

/** At most `want` + 1 offices outside the opening order after `after`, by Opportunity. */
type OpeningRead = {
  of: OpeningOf;
  todayPagoPago: string;
  excludeOfficeIds: readonly string[] | null;
  rest: (after: OfficeListAfter, want: number) => Promise<OfficeListDbRow[]>;
};

/**
 * A page of the list that begins with the opening order and goes on with every other office by
 * Opportunity. Null for a first page while no scoring run has made the order yet: the list is then
 * by Opportunity from its start.
 */
async function openingRows(
  db: Db,
  input: { cursor: OfficeListCursor | null; limit: number; opening: OpeningRead },
): Promise<{ rows: OfficeListRow[]; hasMore: boolean; total: null } | null> {
  const { cursor, limit, opening } = input;
  const { todayPagoPago, excludeOfficeIds } = opening;
  const place = cursor?.w ?? 0;
  const first =
    place === 'past'
      ? []
      : await officeOpeningPage(db, {
          ...opening.of,
          todayPagoPago,
          excludeOfficeIds,
          place,
          limit: limit + 1,
        });
  if (cursor === null && first.length === 0) {
    return null;
  }
  const found: OfficeListRow[] = first.map((row) => ({
    id: row.id,
    resume: { v: 1, s: 'opportunity', k: row.k, id: row.id, p: false, w: row.place },
  }));
  if (found.length <= limit) {
    const after =
      place === 'past' && cursor !== null ? { k: cursor.k, id: cursor.id, p: false } : null;
    const others = await opening.rest(after, limit - found.length);
    found.push(
      ...others.map((row): OfficeListRow => ({
        id: row.id,
        resume: { v: 1, s: 'opportunity', k: row.k, id: row.id, p: false, w: 'past' },
      })),
    );
  }
  return { rows: found.slice(0, limit), hasMore: found.length > limit, total: null };
}

/** Whether the row's deadline is within `days` days in its own zone, today included (L-days-until). */
function withinDays(row: OfficeListDbRow, days: number, now: Date): boolean {
  if (row.nextFilingDeadline === null) {
    return false;
  }
  const left = daysUntil(row.nextFilingDeadline, row.timezone, now);
  return left >= 0 && left <= days;
}

/**
 * L-office-list's rows, each with the cursor that resumes after it; `hasMore` when a further row
 * exists. A box over 12 by 8 degrees answers 422 `area_too_large` before any statement.
 */
export async function listOfficeRows(
  deps: Deps,
  input: OfficeListRowsInput,
  options: OfficeListOptions,
): Promise<{ rows: OfficeListRow[]; hasMore: boolean; total: number | null }> {
  const { db } = deps;
  const { viewer, cursor, limit, now } = input;
  const userId = viewer?.userId ?? null;
  const { query, placeId } = await resolvePlace(db, input.query);
  if (options.bbox !== null && bboxTooLarge(options.bbox)) {
    throw new ApiError('area_too_large');
  }
  if (query.state !== undefined && (await flagsOf(deps).stateRule(query.state)) === null) {
    throw new ApiError('invalid_request', { fields: { state: 'invalid_value' } });
  }
  const scope = await resolveScope(db, userId, query, options);
  let state = query.state ?? null;
  if (scope === 'state' && state === null) {
    state = options.home?.state ?? (userId === null ? null : await viewerState(db, userId));
    if (state === null) {
      throw new ApiError('invalid_request', { fields: { state: 'required' } });
    }
  }

  const todayPagoPago = localDateTimeIn(PREFILTER_ZONE, now).date;
  const filters = officeListFiltersOf(query, userId, options, now);
  const personalId =
    options.opening === 'blended' && scope === 'nation' ? null : await personalViewerId(db, userId);
  const listViewer =
    personalId !== null
      ? { personal: true as const, viewerId: personalId }
      : { personal: false as const };
  const deadlineWithin = query.deadlineWithin ?? null;
  const setPath =
    query.district !== undefined ||
    placeId !== null ||
    query.jurisdiction !== undefined ||
    options.near !== null ||
    options.bbox !== null ||
    scope === 'mine';

  let opening: OpeningRead | null = null;
  let fetchPage: (after: OfficeListAfter, withTotal: boolean) => Promise<OfficeListDbRow[]>;
  let countable = false;
  if (setPath) {
    const near = options.near;
    const set: OfficeListSet = {
      mineUserId: scope === 'mine' && options.home === null ? userId : null,
      mineDistrictIds: scope === 'mine' ? (options.home?.districtIds ?? null) : null,
      districtId: query.district ?? null,
      includeContained: query.includeContained,
      placeId,
      jurisdictionId: query.jurisdiction ?? null,
      state: scope === 'state' ? state : null,
      near:
        near === null
          ? null
          : {
              lng: near.lng,
              lat: near.lat,
              radiusKm: near.radiusKm,
              // L-point-lookup, exact and approximate rows.
              pointDistrictIds: (
                await lookupDistrictsAtPoint(db, { lng: near.lng, lat: near.lat })
              ).map((row) => row.id),
              box: nearBox(near),
            },
      bbox: options.bbox === null ? null : bboxBox(options.bbox),
    };
    // PB-43: a seat still to be named appears in its district's and jurisdiction's sheets.
    const keepPlaceholders =
      set.districtId !== null || placeId !== null || set.jurisdictionId !== null;
    const max = placeId === null ? SET_PATH_MAX : PLACE_SET_MAX;
    if ((await countSetCandidates(db, { set, keepPlaceholders, max })) > max) {
      throw new ApiError('area_too_large');
    }
    countable = true;
    fetchPage = (after, withTotal) =>
      officeListSetPage(db, {
        set,
        keepPlaceholders,
        filters,
        sort: query.sort,
        viewer: listViewer,
        todayPagoPago,
        after,
        limit,
        withTotal,
      });
  } else {
    // A state's list includes the nation's offices, the President and the Vice President (D-943).
    const read = scope === 'state' && state !== null ? [state, NATION_STATE] : await everyState(db);
    // L-explore-mix's nation phase reads no row of the states it leaves out.
    const states = read.filter((code) => !options.excludeStates.includes(code));
    const sort = query.sort;
    if (
      personalId !== null &&
      (sort === 'opportunity' || sort === 'overall' || sort === 'impact')
    ) {
      // L-office-list step 3: the bound scan; the page is exact without scoring every office.
      fetchPage = async (after) => {
        // readOfficeListCursor admits only a number or null for these sorts.
        const k = after?.k ?? null;
        if (typeof k === 'string') {
          throw new ApiError('invalid_cursor');
        }
        const rows = await boundScanPage(db, {
          sort,
          scope: scope === 'state' ? 'state' : 'nation',
          states,
          viewerId: personalId,
          filters,
          cursor: after === null ? null : { k, id: after.id },
          limit,
          todayPagoPago,
          log: deps.logger,
        });
        const deadlines =
          deadlineWithin === null
            ? new Map<string, StoredDeadline>()
            : await deadlinesOf(
                db,
                rows.map((row) => row.id),
              );
        return rows.map((row) => {
          const stored = deadlines.get(row.id);
          return {
            id: row.id,
            k: row.key,
            p: false,
            nextFilingDeadline: stored?.nextFilingDeadline ?? null,
            timezone: stored?.timezone ?? null,
            total: null,
          };
        });
      };
    } else {
      const ranked = { states, filters, sort, viewer: listViewer, todayPagoPago };
      fetchPage = (after) => officeListRankedPage(db, { ...ranked, after, limit });
      // A signed-in viewer with districts reads the nation only by asking for it, and keeps its order.
      const placeless =
        options.home === null &&
        (userId === null || query.scope === undefined || options.opening !== 'unasked');
      const of = openingOf(filters);
      if (
        options.opening !== undefined &&
        scope === 'nation' &&
        placeless &&
        sort === 'opportunity' &&
        of !== null
      ) {
        opening = {
          of,
          todayPagoPago,
          excludeOfficeIds: options.excludeOfficeIds ?? null,
          rest: (after, want) =>
            officeListRankedPage(db, { ...ranked, after, limit: want, pastOpening: of }),
        };
      }
    }
  }

  if (opening !== null && (cursor === null || cursor.w !== undefined)) {
    const opened = await openingRows(db, { cursor, limit, opening });
    if (opened !== null) {
      return opened;
    }
  }

  const withTotal = countable && cursor === null && deadlineWithin === null;
  const wanted = limit + 1;
  const kept: OfficeListDbRow[] = [];
  let after: OfficeListAfter = cursor === null ? null : { k: cursor.k, id: cursor.id, p: cursor.p };
  let first: OfficeListDbRow | undefined;
  for (let round = 0; kept.length < wanted; round += 1) {
    const rows = await fetchPage(after, withTotal && round === 0);
    if (round === 0) {
      first = rows[0];
    }
    for (const row of rows) {
      if (deadlineWithin === null || withinDays(row, deadlineWithin, now)) {
        kept.push(row);
      }
    }
    const last = rows.at(-1);
    // A refill continues after the last fetched row, kept or not, so a dropped row is read once.
    if (rows.length < wanted || last === undefined || deadlineWithin === null) {
      break;
    }
    after = { k: last.k, id: last.id, p: last.p };
  }

  const rows = kept.slice(0, limit).map((row): OfficeListRow => ({
    id: row.id,
    resume: { v: 1, s: query.sort, k: row.k, id: row.id, p: row.p },
  }));
  return {
    rows,
    hasMore: kept.length > limit,
    total: withTotal ? (first?.total ?? 0) : null,
  };
}

/**
 * E-EXP-01 and E-EXP-02: one page of the office list. A visitor (null) gets public offices alone, in
 * the pages and to the depth of visitor-page.ts (D-1088).
 */
export async function listOffices(
  deps: Deps,
  input: { viewer: Pick<Viewer, 'userId'> | null; query: OfficeListQuery; now: Date },
  options: OfficeListOptions = NO_OFFICE_LIST_OPTIONS,
): Promise<OfficeListPage> {
  const { viewer, query, now } = input;
  const visitorPage =
    viewer === null
      ? openVisitorPage(deps.keyRing, 'offices', {
          cursor: query.cursor ?? null,
          limit: query.limit,
          now,
        })
      : null;
  const raw = visitorPage === null ? (query.cursor ?? null) : visitorPage.cursor;
  const limit = visitorPage?.limit ?? query.limit;
  const cursor = raw === null ? null : readOfficeListCursor(raw, query.sort);
  const { rows, hasMore, total } = await listOfficeRows(
    deps,
    { viewer, query, cursor, limit, now },
    { ...options, opening: 'unasked' },
  );
  const last = rows.at(-1);
  const resume = hasMore && last !== undefined ? officeListCursorOf(query.sort, last.resume) : null;
  const nextCursor =
    visitorPage === null
      ? resume
      : nextVisitorCursor(deps.keyRing, 'offices', visitorPage, resume, now);
  const summaries = await loadOfficeSummaries(deps.db, {
    ids: rows.map((row) => row.id),
    viewerId: viewer?.userId ?? null,
    now,
    ctx: civicReadContextOf(deps),
  });
  const items = rows.flatMap((row): OfficeSummary[] => {
    const summary = summaries.get(row.id);
    return summary === undefined ? [] : [summary];
  });
  return { items, nextCursor, total };
}
