import {
  bucketOffices,
  COMPLETE_BUCKET,
  issueBucket,
  openingHead,
  pageRepeats,
  poolOffices,
} from '@citizenrun/db';
import type { PoolScope, WindowOffice } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { UserIssue } from '@citizenrun/shared';
import { keyedHash } from '@citizenrun/shared/crypto';
import type { Deps } from '../../deps.ts';
import type { ZipHome } from '../geo/zip-place.ts';
import type { OfficeListRow } from './list-offices.ts';
import type { OfficeListCursor } from './office-list-cursor.ts';

// The first offices of Explore when no issue filters it (L-explore-window). Four places repeat: an office
// on an issue the person likes, one with a complete record, another on a liked issue, another complete one.
// The text gives the second place to what is popular. No count of follows is large enough to show without
// showing a person, so completeness has that place too. After these offices the list goes on in its
// ordinary order without them. Likes choose and order here; they never leave an office out.

/** The offices that are blended; the ordinary order follows. */
export const WINDOW_PLACES = 48;
/** The offices of an issue read beyond its turns. */
const SPARE_PLACES = 12;
/** The characters of the digest a cursor carries. */
export const REVISION_CHARS = 16;

/** The first offices, and a digest that changes with them and with the likes they were chosen by. */
export type OpeningWindow = { ids: string[]; revision: string };

/**
 * The blend of the buckets. `liked` holds one list for each liked issue, which take turns. Each office has
 * one place. A bucket with nothing left gives its place to the others and then to the general order. With
 * `mixed` a bucket gives the first of its offices that repeats a state and a kind the least.
 */
export function blendOffices(input: {
  liked: readonly (readonly WindowOffice[])[];
  complete: readonly WindowOffice[];
  general: readonly WindowOffice[];
  places: number;
  mixed: boolean;
}): WindowOffice[] {
  const { complete, general, places, mixed } = input;
  const taken = new Set<string>();
  const order: WindowOffice[] = [];
  const nextOf = (offices: readonly WindowOffice[]): WindowOffice | undefined => {
    const left = offices.filter((office) => !taken.has(office.id));
    if (!mixed) {
      return left[0];
    }
    const repeats = pageRepeats(order);
    return left.reduce<{ office: WindowOffice; many: number } | null>((best, office) => {
      const many = best?.many === 0 ? 0 : repeats(office);
      return best === null || many < best.many ? { office, many } : best;
    }, null)?.office;
  };
  const turns = [...input.liked];
  const nextLiked = (): WindowOffice | undefined => {
    for (let tried = 0; tried < input.liked.length; tried += 1) {
      const issue = turns.shift() ?? [];
      turns.push(issue);
      const office = nextOf(issue);
      if (office !== undefined) {
        return office;
      }
    }
    return undefined;
  };
  while (order.length < places) {
    const office =
      order.length % 2 === 0
        ? (nextLiked() ?? nextOf(complete) ?? nextOf(general))
        : (nextOf(complete) ?? nextOf(general) ?? nextLiked());
    if (office === undefined) {
      break;
    }
    taken.add(office.id);
    order.push(office);
  }
  return order;
}

/** The window of a scope: the nation's is made of the stored orders, any other of its strongest offices. */
export async function openingWindow(
  deps: Deps,
  input: {
    viewerId: string | null;
    /** What the viewer likes. */
    picks: readonly UserIssue[];
    home: ZipHome | null;
    phase: 'mine' | 'state' | 'nation';
    /** The state of the `state` phase. */
    state: string | null;
    todayPagoPago: string;
  },
): Promise<OpeningWindow> {
  const { viewerId, picks, home, phase, state, todayPagoPago } = input;
  // The starred issues take the first turns.
  const issueIds = [...picks]
    .sort((a, b) => Number(b.starred) - Number(a.starred))
    .map((pick) => pick.issueId);
  let window: WindowOffice[];
  if (phase === 'nation') {
    // Side by side: with nothing in memory each takes a while.
    const [buckets, general] = await Promise.all([
      bucketOffices(deps.db, {
        buckets: [
          { bucket: COMPLETE_BUCKET, places: 2 * WINDOW_PLACES },
          ...issueIds.map((id) => ({
            bucket: issueBucket(id),
            // Its turns, and as many again as leave room for offices that others have taken.
            places: Math.ceil(WINDOW_PLACES / issueIds.length) + SPARE_PLACES,
          })),
        ],
        todayPagoPago,
      }),
      // Twice the places, for offices the other buckets have taken.
      openingHead(deps.db, { limit: 2 * WINDOW_PLACES, todayPagoPago }),
    ]);
    window = blendOffices({
      liked: issueIds.map((id) => buckets.get(issueBucket(id)) ?? []),
      complete: buckets.get(COMPLETE_BUCKET) ?? [],
      general,
      places: WINDOW_PLACES,
      mixed: true,
    });
  } else {
    const scope = poolScopeOf({ viewerId, home, state: phase === 'state' ? state : null });
    const pool = await poolOffices(deps.db, {
      scope,
      viewerId: picks.length > 0 ? viewerId : null,
    });
    const recorded = (tier: 'complete' | 'partial') =>
      pool.filter((office) => office.completeness === tier);
    window = blendOffices({
      liked: issueIds.map((id) => pool.filter((office) => office.issueIds.includes(id))),
      complete: [...recorded('complete'), ...recorded('partial')],
      general: pool,
      places: WINDOW_PLACES,
      mixed: false,
    });
  }
  const ids = window.map((office) => office.id);
  return { ids, revision: revisionOf(deps, { viewerId, phase, state, picks, ids }) };
}

function poolScopeOf(of: {
  viewerId: string | null;
  home: ZipHome | null;
  state: string | null;
}): PoolScope {
  if (of.state !== null) {
    return { state: of.state };
  }
  if (of.home !== null) {
    return { districtIds: of.home.districtIds };
  }
  if (of.viewerId === null) {
    // A visitor has no districts of their own.
    throw new ApiError('unauthenticated');
  }
  return { userId: of.viewerId };
}

/** Keyed, so nobody who reads a cursor can test which likes it was made with. */
function revisionOf(
  deps: Deps,
  of: {
    viewerId: string | null;
    phase: string;
    state: string | null;
    picks: readonly UserIssue[];
    ids: readonly string[];
  },
): string {
  const picks = of.picks.map((pick) => [pick.issueId, pick.starred]);
  const text = JSON.stringify([1, of.viewerId, of.phase, of.state, picks, of.ids]);
  return keyedHash(deps.keyRing, { kind: 'order', text }).slice(0, REVISION_CHARS);
}

/**
 * A digest of what a person likes, for the cursors of a list that is ordered by it. Keyed like the
 * window's.
 */
export function likesDigest(deps: Deps, viewerId: string, picks: readonly UserIssue[]): string {
  const text = JSON.stringify([2, viewerId, picks.map((pick) => [pick.issueId, pick.starred])]);
  return keyedHash(deps.keyRing, { kind: 'order', text }).slice(0, REVISION_CHARS);
}

/**
 * The window the offices of `cursor` go on under. A cursor made with another window, or with none, is
 * refused, so the reader begins again. For a visitor only a scoring run changes the window, and their list
 * never fails for it: within the first offices it starts again (`'again'`); after them it goes on, and
 * nothing is left out of it any more, so an office that is among the first ones only now still comes.
 */
export function windowOf(
  cursor: OfficeListCursor | null,
  window: OpeningWindow | null,
  isVisitor: boolean,
): OpeningWindow | 'again' | null {
  if (cursor === null || cursor.b?.r === window?.revision) {
    return window;
  }
  if (!isVisitor || cursor.b === undefined || window === null) {
    throw new ApiError('invalid_cursor');
  }
  return cursor.b.n === 'past' ? { ids: [], revision: cursor.b.r } : 'again';
}

/**
 * A page of the offices that begin with `window` and go on with `rest`, the scope's ordinary list without
 * the offices of the window.
 */
export async function windowedRows(
  window: OpeningWindow,
  input: { cursor: OfficeListCursor | null; limit: number },
  rest: (
    cursor: OfficeListCursor | null,
    limit: number,
  ) => Promise<{ rows: OfficeListRow[]; hasMore: boolean }>,
): Promise<{ rows: OfficeListRow[]; hasMore: boolean }> {
  const { cursor, limit } = input;
  const r = window.revision;
  const from = cursor === null ? 0 : (cursor.b?.n ?? 'past');
  const rows: OfficeListRow[] =
    from === 'past'
      ? []
      : window.ids.slice(from, from + limit).map((id, index) => ({
          id,
          resume: { v: 1, s: 'opportunity', k: null, id, p: false, b: { n: from + index + 1, r } },
        }));
  if (from !== 'past' && from + limit < window.ids.length) {
    return { rows, hasMore: true };
  }
  const left = limit - rows.length;
  // Asked for one office when the page is full, to learn whether another page follows.
  const more = await rest(from === 'past' ? cursor : null, Math.max(left, 1));
  rows.push(
    ...more.rows.slice(0, left).map((row): OfficeListRow => ({
      id: row.id,
      resume: { ...row.resume, b: { n: 'past', r } },
    })),
  );
  return { rows, hasMore: more.hasMore || more.rows.length > left };
}
