import { narrows, rankedNarrowedPage, rankedNullRows, rankedScanRound } from '@citizenrun/db';
import type { Db, OfficeListFilters, RankedSort, RankedStateCursor } from '@citizenrun/db';
import type { Logger } from '@citizenrun/shared';

// The bound scan of L-office-list step 3 (PB-11): a personal `opportunity`, `overall` or
// `impact` list over a state or the nation, exact without scoring every office. Each round reads
// the next rows of every state still being read; the page is certain once its (limit + 1)th value
// is strictly above every bound still unread. Once that value is known, a round reads only the rows
// whose bound can still reach it.

export const BOUND_SCAN_FIRST_BATCH_STATE = 2_000; // L-office-list
export const BOUND_SCAN_FIRST_BATCH_NATION = 200; // L-office-list
export const BOUND_SCAN_CAP_STATE = 64_000; // L-office-list
export const BOUND_SCAN_CAP_NATION = 12_800; // L-office-list

export type ScanRow = { id: string; key: number | null };

/** key desc (null last), then id asc: the order of L-office-list step 5. */
export function compareRanked(a: ScanRow, b: ScanRow): number {
  if (a.key !== b.key) {
    if (a.key === null) {
      return 1;
    }
    if (b.key === null) {
      return -1;
    }
    return b.key - a.key;
  }
  if (a.id === b.id) {
    return 0;
  }
  return a.id < b.id ? -1 : 1;
}

/** Whether a row lies after the cursor (step 5's rule). */
export function isAfterCursor(
  row: ScanRow,
  cursor: { k: number | null; id: string } | null,
): boolean {
  if (cursor === null) {
    return true;
  }
  if (cursor.k === null) {
    return row.key === null && row.id > cursor.id;
  }
  if (row.key === null) {
    return true;
  }
  return row.key < cursor.k || (row.key === cursor.k && row.id > cursor.id);
}

/** The stop test: at least limit + 1 rows found after the cursor and the (limit + 1)th key strictly above every unread bound. */
export function boundHolds(
  found: readonly ScanRow[],
  limit: number,
  unreadBounds: readonly number[],
): boolean {
  if (found.length < limit + 1) {
    return false;
  }
  const last = [...found].sort(compareRanked)[limit];
  if (last === undefined) {
    return false;
  }
  const { key } = last;
  if (key === null) {
    return unreadBounds.length === 0;
  }
  return unreadBounds.every((bound) => key > bound);
}

/** The (limit + 1)th key found so far, which an unread row must reach to change the page; null with fewer rows. */
export function floorOf(found: readonly ScanRow[], limit: number): number | null {
  return [...found].sort(compareRanked)[limit]?.key ?? null;
}

type StateScan = {
  state: string;
  read: number;
  lastBound: string | null;
  lastId: string | null;
  lastBoundValue: number | null;
  exhausted: boolean;
  capped: boolean;
};

function reading(scan: StateScan): boolean {
  return !scan.exhausted && !scan.capped;
}

/** One page of a personal ranked list: at most limit + 1 rows in page order. */
export async function boundScanPage(
  db: Db,
  args: {
    sort: RankedSort;
    scope: 'state' | 'nation';
    states: readonly string[];
    viewerId: string;
    filters: OfficeListFilters;
    cursor: { k: number | null; id: string } | null;
    limit: number;
    todayPagoPago: string;
    log: Logger;
  },
  opts: { firstBatch?: number; cap?: number } = {},
): Promise<ScanRow[]> {
  const { sort, scope, viewerId, filters, cursor, limit, todayPagoPago } = args;
  if (narrows(filters) || filters.q !== null) {
    // A filter or a typed word can leave only offices far down every state's order, or none.
    return rankedNarrowedPage(
      db,
      { sort, viewerId, states: args.states, filters, cursor, take: limit + 1, todayPagoPago },
      opts.firstBatch,
    );
  }
  const cap = opts.cap ?? (scope === 'state' ? BOUND_SCAN_CAP_STATE : BOUND_SCAN_CAP_NATION);
  let batch =
    opts.firstBatch ??
    (scope === 'state' ? BOUND_SCAN_FIRST_BATCH_STATE : BOUND_SCAN_FIRST_BATCH_NATION);
  const scans: StateScan[] = args.states.map((state) => ({
    state,
    read: 0,
    lastBound: null,
    lastId: null,
    lastBoundValue: null,
    exhausted: false,
    capped: false,
  }));
  const found: ScanRow[] = [];
  // A null cursor key lies after every non-null row, so the scan goes straight to the null rows.
  let readNulls = cursor !== null && cursor.k === null;
  while (!readNulls) {
    const active = scans.filter(reading);
    const takes = new Map(active.map((scan) => [scan.state, Math.min(batch, cap - scan.read)]));
    const states: RankedStateCursor[] = active.map((scan) => ({
      state: scan.state,
      afterBound: scan.lastBound,
      afterId: scan.lastId,
      take: takes.get(scan.state) ?? 0,
    }));
    const round = await rankedScanRound(db, {
      sort,
      viewerId,
      states,
      filters,
      todayPagoPago,
      minKey: floorOf(found, limit),
    });
    for (const row of round.rows) {
      if (isAfterCursor(row, cursor)) {
        found.push(row);
      }
    }
    const reads = new Map(round.states.map((state) => [state.state, state]));
    for (const scan of active) {
      const take = takes.get(scan.state) ?? 0;
      const got = reads.get(scan.state);
      const read = got?.read ?? 0;
      scan.read += read;
      if (got !== undefined) {
        scan.lastBound = got.lastBound;
        scan.lastId = got.lastId;
        scan.lastBoundValue = got.lastBoundValue;
      }
      if (read < take) {
        scan.exhausted = true;
      } else if (scan.read >= cap) {
        scan.capped = true;
      }
    }
    const unread = scans.flatMap((scan) =>
      scan.exhausted || scan.lastBoundValue === null ? [] : [scan.lastBoundValue],
    );
    if (boundHolds(found, limit, unread)) {
      break;
    }
    if (scans.some(reading)) {
      batch *= 2;
      continue;
    }
    if (scans.some((scan) => scan.capped)) {
      // PB-11: the sort and scope only, never a filter, a score or the viewer.
      args.log.warn('explore.scan_cap', { sort, scope });
      break;
    }
    // Every state is exhausted with fewer than limit + 1 rows: the rows with a null value follow.
    readNulls = true;
  }
  const page = found.sort(compareRanked).slice(0, limit + 1);
  if (readNulls && page.length < limit + 1) {
    const nulls = await rankedNullRows(db, {
      sort,
      viewerId,
      states: args.states,
      afterId: cursor !== null && cursor.k === null ? cursor.id : null,
      take: limit + 1 - page.length,
      filters,
      todayPagoPago,
    });
    page.push(...nulls.map((row) => ({ id: row.id, key: null })));
  }
  return page;
}
