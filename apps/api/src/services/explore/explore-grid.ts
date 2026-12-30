import { feedOpen } from '@citizenrun/db';
import { ApiError, isIssueId, localDateTimeIn } from '@citizenrun/shared';
import type {
  ExploreItem,
  ExploreItemPage,
  ExplorePhase,
  IssueId,
  OfficeListQuery,
  OfficeSummary,
  UserIssue,
} from '@citizenrun/shared';
import { keyedHash } from '@citizenrun/shared/crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { civicReadContextOf, loadCandidacyViews, loadOfficeSummaries } from '../civic/loaders.ts';
import { issuePicks } from '../me/change-issues.ts';
import { loadPostViews, postViewContextOf } from '../posts/post-view.ts';
import type { ZipHome } from '../geo/zip-place.ts';
import { NO_HOME } from './home-districts.ts';
import type { HomeDistricts } from './home-districts.ts';
import { listOfficeRows, NO_OFFICE_LIST_OPTIONS, viewerState } from './list-offices.ts';
import type { OfficeListOptions, OfficeListRow } from './list-offices.ts';
import { candidateStreamPage, mixedCandidatePage } from './candidate-stream.ts';
import type { CandidateStreamPhase, MixedCandidateCursor } from './candidate-stream.ts';
import { checkOfficeListCursor, OfficeListCursorSchema } from './office-list-cursor.ts';
import type { OfficeListCursor } from './office-list-cursor.ts';
import { postStreamPage } from './post-stream.ts';
import type { PostStreamCursor, PostStreamPhase } from './post-stream.ts';
import { openingOrStandIn, STAND_IN_LIMIT } from './stand-in.ts';
import {
  likesDigest,
  openingWindow,
  REVISION_CHARS,
  windowedRows,
  windowOf,
} from './opening-window.ts';
import { nextVisitorCursor, openVisitorPage } from './visitor-page.ts';

// L-explore-mix for E-EXP-03: the office, candidate and post streams of each phase, interleaved in
// the repeating pattern office, office, office, office, candidate, post. A slot whose stream has
// nothing left goes to the next office; when offices run out, to candidates, then posts (PB-45).
// Writes nothing and logs nothing.

export const EXPLORE_PATTERN = [
  'office',
  'office',
  'office',
  'office',
  'candidate',
  'post',
] as const; // L-explore-mix
export const EXPLORE_LIMIT_DEFAULT = 24; // E-EXP-03
export const EXPLORE_LIMIT_MAX = 48; // E-EXP-03

/** The grid's own cursor: it carries the place of three streams (E-EXP-03). */
export const EXPLORE_CURSOR_LENGTH = 700;

export type ExploreStreamKind = (typeof EXPLORE_PATTERN)[number];

const PHASES = ['mine', 'state', 'nation'] as const satisfies readonly ExplorePhase[];
const SLOT_COUNT = EXPLORE_PATTERN.length;
// The cards of one statement. Each takes some sixteen blocks, so the 48 of the longest page would pass the
// statement limit while the database holds none of them in memory.
const CARDS_PER_READ = 24;
// When a pattern slot's own stream is out, the first of these that has a row fills it (PB-45).
const FALLBACK_ORDER: readonly ExploreStreamKind[] = ['office', 'candidate', 'post'];
// The day the candidate stream's "election on or after today" is read in (02 section 5.4).
const TODAY_ZONE = 'Pacific/Pago_Pago';
const NO_PICKS: readonly UserIssue[] = [];

const ExploreCursorObjectSchema = z.object({
  v: z.literal(1),
  ph: z.enum(PHASES),
  slot: z
    .number()
    .int()
    .min(0)
    .max(SLOT_COUNT - 1),
  o: OfficeListCursorSchema.nullable(),
  oEnd: z.boolean(),
  c: z
    .object({
      k: z.iso.datetime(),
      id: z.uuid(),
      n: z.int().positive().optional(),
      from: z.iso.datetime().optional(),
    })
    .nullable(),
  cEnd: z.boolean(),
  p: z.object({ k: z.number(), id: z.uuid() }).nullable(),
  pEnd: z.boolean(),
  // The digest of the likes the list is ordered by, in a list of every issue (`likesDigest`).
  l: z.string().length(REVISION_CHARS).optional(),
});

export type ExploreCursor = z.infer<typeof ExploreCursorObjectSchema>;

/** The cursor of L-explore-mix: the phase, the next pattern slot and each stream's place. */
export const ExploreCursorSchema: z.ZodType<ExploreCursor> = ExploreCursorObjectSchema;

/** The phases of L-explore-mix (PB-14). */
export function explorePhases(input: {
  scope: ExplorePhase | null;
  hasDistricts: boolean;
}): ExplorePhase[] {
  if (input.scope !== null) {
    return [input.scope];
  }
  return input.hasDistricts ? ['mine', 'state', 'nation'] : ['nation'];
}

/** The stream that fills a pattern slot, or null when the phase's streams are all exhausted (PB-45). */
export function slotKind(
  slot: number,
  available: Readonly<Record<ExploreStreamKind, boolean>>,
): ExploreStreamKind | null {
  const wanted = EXPLORE_PATTERN[slot];
  if (wanted !== undefined && available[wanted]) {
    return wanted;
  }
  return FALLBACK_ORDER.find((kind) => available[kind]) ?? null;
}

function partsOf<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, part) =>
    items.slice(part * size, (part + 1) * size),
  );
}

/** Whether the issue exists. index: issues_pkey */
async function issueExists(deps: Deps, issueId: string): Promise<boolean> {
  const rows = await deps.db.execute<{ found: boolean }>(
    sql`select exists (select 1 from issues where id = ${issueId}) as found`,
    'objects',
  );
  return rows[0]?.found === true;
}

/** The viewer's issues, by id. index: user_issues_pkey */
async function viewerIssues(deps: Deps, viewerId: string): Promise<IssueId[]> {
  const rows = await deps.db.execute<{ issueId: string }>(
    sql`select issue_id as "issueId" from user_issues
        where user_id = ${viewerId}::uuid
        order by issue_id`,
    'objects',
  );
  return rows.map((row) => row.issueId).filter(isIssueId);
}

// One filled slot, with the place of each stream right after it: the cursor of a page ending there.
type Filled = {
  phase: ExplorePhase;
  slot: number;
  item:
    | { kind: 'office'; id: string }
    | { kind: 'candidate'; id: string; officeId: string }
    | { kind: 'post'; id: string };
  o: OfficeListCursor | null;
  c: MixedCandidateCursor | null;
  cEnd: boolean;
  p: PostStreamCursor | null;
  pEnd: boolean;
};

export type ExploreGridInput = {
  /** Null for a visitor with no account (D-1088). */
  viewerId: string | null;
  /** The home of a ZIP code (E-EXP-06), read in place of the viewer's districts and state. */
  home: ZipHome | null;
  issue: string | null;
  /**
   * Every issue, whatever the viewer likes: the likes only choose and order the first offices
   * (L-explore-window). Without it and without `issue`, the grid holds the viewer's issues alone.
   */
  allIssues: boolean;
  scope: ExplorePhase | null;
  state: string | null;
  cursor: string | null;
  limit: number;
  now: Date;
};

/**
 * The page of E-EXP-03 and E-EXP-06. A visitor gets public items alone, in the pages and to the
 * depth of visitor-page.ts.
 */
export async function exploreGrid(deps: Deps, input: ExploreGridInput): Promise<ExploreItemPage> {
  if (input.viewerId !== null) {
    return firstOrNextPage(deps, input);
  }
  const page = openVisitorPage(deps.keyRing, 'explore', input);
  const read = await firstOrNextPage(deps, { ...input, cursor: page.cursor, limit: page.limit });
  return {
    ...read,
    nextCursor: nextVisitorCursor(deps.keyRing, 'explore', page, read.nextCursor, input.now),
  };
}

/** The first page of Explore as a visitor who chose nothing gets it, with the grid's own cursor. */
export function visitorOpening(deps: Deps, now: Date): Promise<ExploreItemPage> {
  return gridPage(deps, {
    viewerId: null,
    home: null,
    issue: null,
    allIssues: true,
    scope: null,
    state: null,
    cursor: null,
    limit: STAND_IN_LIMIT,
    now,
  });
}

const running = new WeakMap<Deps, Map<string, Promise<ExploreItemPage>>>();

/**
 * `gridPage`; visitors who ask for the same page while it is being read share the one read. Never a
 * person's, and never a ZIP code's. Nothing is kept once it is read.
 */
function sharedPage(deps: Deps, input: ExploreGridInput): Promise<ExploreItemPage> {
  const { viewerId, home, issue, allIssues, scope, state, cursor, limit } = input;
  if (viewerId !== null || home !== null) {
    return gridPage(deps, input);
  }
  const reads = running.get(deps) ?? new Map<string, Promise<ExploreItemPage>>();
  running.set(deps, reads);
  const key = JSON.stringify([issue, allIssues, scope, state, cursor, limit]);
  const known = reads.get(key);
  if (known !== undefined) {
    return known;
  }
  const read = gridPage(deps, input).finally(() => {
    reads.delete(key);
  });
  reads.set(key, read);
  return read;
}

/** `gridPage`; the first page of a grid that nothing narrows has a stand-in for a busy database. */
function firstOrNextPage(deps: Deps, input: ExploreGridInput): Promise<ExploreItemPage> {
  const read = () => sharedPage(deps, input);
  const isOpening =
    input.cursor === null &&
    input.home === null &&
    input.issue === null &&
    input.scope === null &&
    input.state === null &&
    (input.allIssues || input.viewerId === null) &&
    input.limit >= STAND_IN_LIMIT;
  if (!isOpening) {
    return read();
  }
  // A visitor's own list with every issue goes on after the stand-in, which is its first page.
  const restart = input.viewerId === null && input.allIssues ? null : ownListCursor();
  const { viewerId } = input;
  const own = viewerId === null ? null : { who: viewerId, order: () => orderedBy(deps, viewerId) };
  return openingOrStandIn(deps, { now: input.now, restart, own }, read);
}

/**
 * A digest of what is a person's own in their opening list: the likes and the districts it is ordered by, and
 * the offices they follow, saved or run for, which its cards may mark.
 */
async function orderedBy(deps: Deps, viewerId: string): Promise<string> {
  const viewer = sql`${viewerId}::uuid`;
  const [picks, [own]] = await Promise.all([
    issuePicks(deps.db, viewerId),
    // index: user_districts_pkey, follows_pkey, bookmarks_pkey, declarations_one_open
    deps.db.execute<{ digest: string }>(
      sql`select md5(jsonb_build_array(
            (select string_agg(district_id::text, ' ' order by district_id)
             from user_districts where user_id = ${viewer}),
            (select string_agg(target_id::text, ' ' order by target_id)
             from follows where follower_id = ${viewer} and target_type = 'office'),
            (select string_agg(office_id::text, ' ' order by office_id)
             from bookmarks where user_id = ${viewer}),
            (select string_agg(id::text, ' ' order by id)
             from declarations where user_id = ${viewer} and ended_at is null))::text) as digest`,
      'objects',
    ),
  ]);
  const likes = picks.map((pick) => [pick.issueId, pick.starred]);
  const text = JSON.stringify([4, viewerId, likes, own?.digest ?? null]);
  return keyedHash(deps.keyRing, { kind: 'order', text });
}

async function gridPage(deps: Deps, input: ExploreGridInput): Promise<ExploreItemPage> {
  const { viewerId, home, scope, limit, now } = input;
  if (scope === 'mine' && viewerId === null && home === null) {
    // A visitor has no districts of their own.
    throw new ApiError('unauthenticated');
  }
  const homeDistricts: HomeDistricts =
    home !== null
      ? { districtIds: home.districtIds }
      : viewerId !== null
        ? { userId: viewerId }
        : NO_HOME;

  if (input.allIssues && input.issue !== null) {
    throw new ApiError('invalid_request', { fields: { allIssues: 'not_allowed' } });
  }
  // Step 1: the issue set; an empty set matches every office.
  let issues: IssueId[];
  if (input.issue !== null) {
    if (!isIssueId(input.issue) || !(await issueExists(deps, input.issue))) {
      throw new ApiError('invalid_request', { fields: { issue: 'invalid_value' } });
    }
    issues = [input.issue];
  } else {
    issues = viewerId === null || input.allIssues ? [] : await viewerIssues(deps, viewerId);
  }

  // Step 2: the home state, read only where a phase needs it.
  const needsViewerState = scope === null || (scope === 'state' && input.state === null);
  const homeState =
    home !== null
      ? home.state
      : needsViewerState && viewerId !== null
        ? await viewerState(deps.db, viewerId)
        : null;

  // The scope and the state.
  if (input.state !== null && scope !== 'state') {
    throw new ApiError('invalid_request', { fields: { state: 'not_allowed' } });
  }
  const phaseState = scope === 'state' ? (input.state ?? homeState) : null;
  if (scope === 'state' && phaseState === null) {
    throw new ApiError('invalid_request', { fields: { state: 'required' } });
  }

  // The phases and where this page starts.
  const phases = explorePhases({ scope, hasDistricts: homeState !== null });
  let start = startOf(input.cursor, phases);
  // Every phase is ordered by the likes: once they change, the list goes on only from its start.
  const picks =
    viewerId !== null && input.allIssues ? await issuePicks(deps.db, viewerId) : NO_PICKS;
  const likes =
    viewerId !== null && input.allIssues ? likesDigest(deps, viewerId, picks) : undefined;
  if (likes !== undefined && !hasReadNothing(start) && start.l !== likes) {
    throw new ApiError('invalid_cursor');
  }

  const several = phases.length > 1;
  // Nothing chosen and no place: the offices begin with the opening order (L-office-list) and the
  // candidates are mixed alike. A signed-in viewer who asked for the nation by name keeps its order.
  const opening =
    home === null &&
    issues.length === 0 &&
    phases[0] === 'nation' &&
    (viewerId === null || scope === null || input.allIssues);
  // The state phase reads the given state, else the viewer's.
  const stateOfPhase = phaseState ?? homeState;
  const queryOf = (phase: ExplorePhase, count: number): OfficeListQuery => ({
    scope: phase,
    ...(phase === 'state' && stateOfPhase !== null ? { state: stateOfPhase } : {}),
    includeContained: true,
    ...(issues.length > 0 ? { issue: issues } : {}),
    sort: 'opportunity',
    limit: count,
  });
  const optionsOf = (phase: ExplorePhase): OfficeListOptions => ({
    ...NO_OFFICE_LIST_OPTIONS,
    home,
    // The state phase leaves out the viewer's districts, the nation phase the viewer's state.
    excludeViewerDistricts: several && phase === 'state',
    excludeStates: several && phase === 'nation' && homeState !== null ? [homeState] : [],
    ...(opening ? { opening: 'placeless' as const } : {}),
  });
  // The post stream reads the same scopes; a nation phase after a state phase leaves that state out.
  const postPhaseOf = (phase: ExplorePhase): PostStreamPhase => ({
    scope: phase,
    state: phase === 'state' ? stateOfPhase : phase === 'nation' && several ? homeState : null,
    issueIds: issues,
  });
  // The candidate stream reads the office stream's scope of each phase.
  const candidatePhaseOf = (phase: ExplorePhase): CandidateStreamPhase => {
    const options = optionsOf(phase);
    return {
      scope: phase,
      state: phase === 'state' ? stateOfPhase : null,
      excludeViewerDistricts: options.excludeViewerDistricts,
      excludeStates: options.excludeStates,
      issueIds: issues,
    };
  };
  const todayPagoPago = localDateTimeIn(TODAY_ZONE, now).date;

  const [firstPhase] = phases;
  const current =
    input.allIssues && firstPhase !== undefined && start.ph === firstPhase
      ? await openingWindow(deps, {
          viewerId,
          picks,
          home,
          phase: firstPhase,
          state: phaseState,
          todayPagoPago,
        })
      : null;
  const under = windowOf(start.o, current, viewerId === null);
  if (under === 'again') {
    start = beginning(start.ph);
  }
  const window = under === 'again' ? current : under;

  // Fill limit + 1 slots; the extra one says whether a next page exists.
  const target = limit + 1;
  const filled: Filled[] = [];
  let phaseAt = phases.indexOf(start.ph);
  let slot = start.slot;
  let resume: OfficeListCursor | null = start.o;
  let officesLeft = !start.oEnd;
  // The last candidacy placed, and whether the phase's candidate stream has more.
  let candidateAt: MixedCandidateCursor | null = start.c;
  let candidatesLeft = !start.cEnd;
  // The last post placed, and whether the phase's post stream has more.
  let postAt: PostStreamCursor | null = start.p;
  // Without the feed the post stream counts as ended, and offices and candidates take its places.
  const feed = feedOpen();
  let postsLeft = feed && !start.pEnd;
  while (filled.length < target) {
    const phase = phases[phaseAt];
    if (phase === undefined) {
      break;
    }
    let buffer: OfficeListRow[] = [];
    let hasMore = officesLeft;
    let candidateBuffer: Array<{ id: string; officeId: string; at: MixedCandidateCursor }> = [];
    let candidatesMore = candidatesLeft;
    // The place of the last candidacy read, which may be ahead of the last one placed.
    let candidateRead = candidateAt;
    let postBuffer: Array<{ id: string; e: number }> = [];
    let postsMore = postsLeft;
    // The place of the last post read, which may be ahead of the last post placed.
    let postRead = postAt;
    while (filled.length < target) {
      if (buffer.length === 0 && hasMore) {
        const count = target - filled.length;
        const listed = (
          cursor: OfficeListCursor | null,
          take: number,
          options = optionsOf(phase),
        ) =>
          listOfficeRows(
            deps,
            {
              viewer: viewerId === null ? null : { userId: viewerId },
              query: queryOf(phase, take),
              cursor,
              limit: take,
              now,
            },
            options,
          );
        const read =
          window !== null && phase === firstPhase
            ? await windowedRows(window, { cursor: resume, limit: count }, (cursor, take) =>
                listed(cursor, take, {
                  ...optionsOf(phase),
                  opening: 'blended',
                  excludeOfficeIds: window.ids,
                }),
              )
            : await listed(resume, count);
        buffer = read.rows;
        hasMore = read.hasMore && read.rows.length > 0;
      }
      if (candidateBuffer.length === 0 && candidatesMore) {
        const candidatePhase = candidatePhaseOf(phase);
        if (opening) {
          const read = await mixedCandidatePage(
            deps.db,
            candidatePhase,
            candidateRead,
            limit,
            todayPagoPago,
          );
          candidateBuffer = read.rows;
          candidatesMore = read.more;
        } else {
          // Batches of `limit`; a batch shorter than that ends the phase's stream.
          const rows = await candidateStreamPage(
            deps.db,
            homeDistricts,
            candidatePhase,
            candidateRead,
            limit,
            todayPagoPago,
          );
          candidateBuffer = rows.map(({ id, officeId, k }) => ({ id, officeId, at: { k, id } }));
          candidatesMore = rows.length === limit;
        }
        candidateRead = candidateBuffer.at(-1)?.at ?? candidateRead;
      }
      if (postBuffer.length === 0 && postsMore) {
        // Batches of `limit`; a batch shorter than that ends the phase's stream.
        postBuffer = await postStreamPage(
          deps.db,
          viewerId,
          homeDistricts,
          postPhaseOf(phase),
          postRead,
          limit,
          now,
        );
        postsMore = postBuffer.length === limit;
        const lastRead = postBuffer.at(-1);
        postRead = lastRead === undefined ? postRead : { k: lastRead.e, id: lastRead.id };
      }
      const kind = slotKind(slot, {
        office: buffer.length > 0,
        candidate: candidateBuffer.length > 0,
        post: postBuffer.length > 0,
      });
      if (kind === null) {
        break;
      }
      switch (kind) {
        case 'office': {
          const row = buffer.shift();
          if (row === undefined) {
            throw new Error('The office stream offered a row it does not hold.');
          }
          resume = row.resume;
          filled.push({
            phase,
            slot,
            item: { kind: 'office', id: row.id },
            o: resume,
            c: candidateAt,
            cEnd: candidateBuffer.length === 0 && !candidatesMore,
            p: postAt,
            pEnd: postBuffer.length === 0 && !postsMore,
          });
          break;
        }
        case 'post': {
          const post = postBuffer.shift();
          if (post === undefined) {
            throw new Error('The post stream offered a row it does not hold.');
          }
          // The keyset keeps E exactly as the database returned it.
          postAt = { k: post.e, id: post.id };
          filled.push({
            phase,
            slot,
            item: { kind: 'post', id: post.id },
            o: resume,
            c: candidateAt,
            cEnd: candidateBuffer.length === 0 && !candidatesMore,
            p: postAt,
            pEnd: postBuffer.length === 0 && !postsMore,
          });
          break;
        }
        case 'candidate': {
          const candidate = candidateBuffer.shift();
          if (candidate === undefined) {
            throw new Error('The candidate stream offered a row it does not hold.');
          }
          candidateAt = candidate.at;
          filled.push({
            phase,
            slot,
            item: { kind: 'candidate', id: candidate.id, officeId: candidate.officeId },
            o: resume,
            c: candidateAt,
            cEnd: candidateBuffer.length === 0 && !candidatesMore,
            p: postAt,
            pEnd: postBuffer.length === 0 && !postsMore,
          });
          break;
        }
      }
      // The slot runs across phases, so a slot's place in the pattern is its place in the grid.
      slot = (slot + 1) % SLOT_COUNT;
    }
    if (filled.length >= target) {
      break;
    }
    phaseAt += 1;
    resume = null;
    officesLeft = true;
    candidateAt = null;
    candidatesLeft = true;
    postAt = null;
    postsLeft = feed;
  }

  const page = filled.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    filled.length === target && last !== undefined
      ? encodeCursor(ExploreCursorSchema, {
          v: 1,
          ph: last.phase,
          slot: (last.slot + 1) % SLOT_COUNT,
          o: last.o,
          oEnd: false,
          c: last.c,
          cEnd: last.cEnd,
          p: last.p,
          pEnd: last.pEnd,
          ...(likes === undefined ? {} : { l: likes }),
        })
      : null;

  // The offices (the candidates' offices among them), the candidacies and the posts of the whole page.
  const officeIds = page.flatMap(({ item }) => {
    switch (item.kind) {
      case 'office':
        return [item.id];
      case 'candidate':
        return [item.officeId];
      case 'post':
        return [];
    }
  });
  const candidacyIds = page.flatMap(({ item }) => (item.kind === 'candidate' ? [item.id] : []));
  const postIds = page.flatMap(({ item }) => (item.kind === 'post' ? [item.id] : []));
  const ctx = civicReadContextOf(deps);
  const [parts, candidacies] = await Promise.all([
    Promise.all(
      partsOf([...new Set(officeIds)], CARDS_PER_READ).map((ids) =>
        loadOfficeSummaries(deps.db, { ids, viewerId, now, ctx }),
      ),
    ),
    loadCandidacyViews(deps.db, { ids: candidacyIds, viewerId, now, ctx }),
  ]);
  const summaries = new Map<string, OfficeSummary>(parts.flatMap((part) => [...part]));
  const views = await loadPostViews(deps.db, viewerId, postIds, await postViewContextOf(deps, now));
  const items = page.flatMap(({ item, phase }): ExploreItem[] => {
    switch (item.kind) {
      case 'office': {
        const office = summaries.get(item.id);
        return office === undefined ? [] : [{ kind: 'office', office, phase }];
      }
      case 'candidate': {
        // A candidacy whose office does not resolve is left out (E-EXP-03 step 2).
        const candidacy = candidacies.get(item.id);
        const office = summaries.get(item.officeId);
        return candidacy === undefined || office === undefined
          ? []
          : [{ kind: 'candidate', candidacy, office, phase }];
      }
      case 'post': {
        const post = views.get(item.id);
        return post === undefined ? [] : [{ kind: 'post', post, phase }];
      }
    }
  });
  return { items, nextCursor, state: phases.includes('state') ? stateOfPhase : null };
}

/** The place before the first slot of a phase. */
function beginning(ph: ExplorePhase): ExploreCursor {
  return {
    v: 1,
    ph,
    slot: 0,
    o: null,
    oEnd: false,
    c: null,
    cEnd: false,
    p: null,
    pEnd: false,
  };
}

/** The cursor of a grid's own first page: the nation's beginning, which no page before it ends at. */
function ownListCursor(): string {
  return encodeCursor(ExploreCursorSchema, beginning('nation'));
}

/** Whether the cursor stands before anything was placed: a list begins there, whatever its first phase. */
function hasReadNothing(cursor: ExploreCursor): boolean {
  const { slot, o, oEnd, c, cEnd, p, pEnd } = cursor;
  return slot === 0 && o === null && c === null && p === null && !oEnd && !cEnd && !pEnd;
}

/** Where a page starts: the decoded cursor, or the first phase's first slot. */
function startOf(raw: string | null, phases: readonly ExplorePhase[]): ExploreCursor {
  const first = phases[0];
  if (first === undefined) {
    throw new Error('L-explore-mix has no phase.');
  }
  if (raw === null) {
    return beginning(first);
  }
  const cursor = decodeCursor(ExploreCursorSchema, raw, EXPLORE_CURSOR_LENGTH);
  if (hasReadNothing(cursor)) {
    return beginning(first);
  }
  if (!phases.includes(cursor.ph)) {
    throw new ApiError('invalid_cursor');
  }
  if (cursor.o !== null) {
    checkOfficeListCursor(cursor.o, 'opportunity');
  }
  return cursor;
}
