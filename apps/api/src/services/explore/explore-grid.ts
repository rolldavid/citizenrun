import { ApiError, isIssueId } from '@citizenrun/shared';
import type { ExploreItem, IssueId, OfficeListQuery } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { civicReadContextOf, loadOfficeSummaries } from '../civic/loaders.ts';
import { loadPostViews } from '../posts/post-view.ts';
import { listOfficeRows, NO_OFFICE_LIST_OPTIONS, viewerState } from './list-offices.ts';
import type { OfficeListOptions, OfficeListRow } from './list-offices.ts';
import { checkOfficeListCursor, OfficeListCursorSchema } from './office-list-cursor.ts';
import type { OfficeListCursor } from './office-list-cursor.ts';
import { postStreamPage } from './post-stream.ts';
import type { PostStreamCursor, PostStreamPhase } from './post-stream.ts';

// L-explore-mix for E-EXP-03: the office and post streams of each phase, interleaved in the
// repeating pattern office, office, office, office, candidate, post. The candidate stream has no
// rows yet, so its slot goes to the next office (PB-45); when offices run out, posts fill the slots.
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

export type ExploreStreamKind = (typeof EXPLORE_PATTERN)[number];
export type ExplorePhase = 'mine' | 'state' | 'nation';

const PHASES = ['mine', 'state', 'nation'] as const;
const SLOT_COUNT = EXPLORE_PATTERN.length;
// When a pattern slot's own stream is out, the first of these that has a row fills it (PB-45).
const FALLBACK_ORDER: readonly ExploreStreamKind[] = ['office', 'candidate', 'post'];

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
  c: z.object({ k: z.iso.datetime(), id: z.uuid() }).nullable(),
  cEnd: z.boolean(),
  p: z.object({ k: z.number(), id: z.uuid() }).nullable(),
  pEnd: z.boolean(),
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
  item: { kind: 'office'; id: string } | { kind: 'post'; id: string };
  o: OfficeListCursor | null;
  p: PostStreamCursor | null;
  pEnd: boolean;
};

/** E-EXP-03's page. */
export async function exploreGrid(
  deps: Deps,
  input: {
    viewerId: string;
    issue: string | null;
    scope: ExplorePhase | null;
    state: string | null;
    cursor: string | null;
    limit: number;
    now: Date;
  },
): Promise<{ items: ExploreItem[]; nextCursor: string | null }> {
  const { viewerId, scope, limit, now } = input;

  // Step 1: the issue set; an empty set matches every office.
  let issues: IssueId[];
  if (input.issue !== null) {
    if (!isIssueId(input.issue) || !(await issueExists(deps, input.issue))) {
      throw new ApiError('invalid_request', { fields: { issue: 'invalid_value' } });
    }
    issues = [input.issue];
  } else {
    issues = await viewerIssues(deps, viewerId);
  }

  // Step 2: the viewer's state, read only where a phase needs it.
  const needsViewerState = scope === null || (scope === 'state' && input.state === null);
  const homeState = needsViewerState ? await viewerState(deps.db, viewerId) : null;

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
  const start = startOf(input.cursor, phases);

  const several = phases.length > 1;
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
    // The state phase leaves out the viewer's districts, the nation phase the viewer's state.
    excludeViewerDistricts: several && phase === 'state',
    excludeStates: several && phase === 'nation' && homeState !== null ? [homeState] : [],
  });
  // The post stream reads the same scopes; a nation phase after a state phase leaves that state out.
  const postPhaseOf = (phase: ExplorePhase): PostStreamPhase => ({
    scope: phase,
    state: phase === 'state' ? stateOfPhase : phase === 'nation' && several ? homeState : null,
    issueIds: issues,
  });

  // Fill limit + 1 slots; the extra one says whether a next page exists.
  const target = limit + 1;
  const filled: Filled[] = [];
  let phaseAt = phases.indexOf(start.ph);
  let slot = start.slot;
  let resume: OfficeListCursor | null = start.o;
  let officesLeft = !start.oEnd;
  // The last post placed, and whether the phase's post stream has more.
  let postAt: PostStreamCursor | null = start.p;
  let postsLeft = !start.pEnd;
  while (filled.length < target) {
    const phase = phases[phaseAt];
    if (phase === undefined) {
      break;
    }
    let buffer: OfficeListRow[] = [];
    let hasMore = officesLeft;
    let postBuffer: Array<{ id: string; e: number }> = [];
    let postsMore = postsLeft;
    // The place of the last post read, which may be ahead of the last post placed.
    let postRead = postAt;
    while (filled.length < target) {
      if (buffer.length === 0 && hasMore) {
        const count = target - filled.length;
        const read = await listOfficeRows(
          deps,
          {
            viewer: { userId: viewerId },
            query: queryOf(phase, count),
            cursor: resume,
            limit: count,
            now,
          },
          optionsOf(phase),
        );
        buffer = read.rows;
        hasMore = read.hasMore && read.rows.length > 0;
      }
      if (postBuffer.length === 0 && postsMore) {
        // Batches of `limit`; a batch shorter than that ends the phase's stream.
        postBuffer = await postStreamPage(
          deps.db,
          viewerId,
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
        candidate: false,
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
            p: postAt,
            pEnd: postBuffer.length === 0 && !postsMore,
          });
          break;
        }
        case 'candidate':
          throw new Error('The candidate stream has no rows yet.');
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
    postAt = null;
    postsLeft = true;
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
          c: null,
          cEnd: true,
          p: last.p,
          pEnd: last.pEnd,
        })
      : null;

  // One read of the offices and one of the posts for the whole page.
  const officeIds = page.flatMap((entry) => (entry.item.kind === 'office' ? [entry.item.id] : []));
  const postIds = page.flatMap((entry) => (entry.item.kind === 'post' ? [entry.item.id] : []));
  const ctx = civicReadContextOf(deps);
  const summaries = await loadOfficeSummaries(deps.db, { ids: officeIds, viewerId, now, ctx });
  const views = await loadPostViews(deps.db, viewerId, postIds, { ...ctx, now });
  const items = page.flatMap(({ item }): ExploreItem[] => {
    if (item.kind === 'office') {
      const office = summaries.get(item.id);
      return office === undefined ? [] : [{ kind: 'office', office }];
    }
    const post = views.get(item.id);
    return post === undefined ? [] : [{ kind: 'post', post }];
  });
  return { items, nextCursor };
}

/** Where a page starts: the decoded cursor, or the first phase's first slot. */
function startOf(raw: string | null, phases: readonly ExplorePhase[]): ExploreCursor {
  const first = phases[0];
  if (first === undefined) {
    throw new Error('L-explore-mix has no phase.');
  }
  if (raw === null) {
    return {
      v: 1,
      ph: first,
      slot: 0,
      o: null,
      oEnd: false,
      c: null,
      cEnd: true,
      p: null,
      pEnd: false,
    };
  }
  const cursor = decodeCursor(ExploreCursorSchema, raw);
  if (!phases.includes(cursor.ph)) {
    throw new ApiError('invalid_cursor');
  }
  if (cursor.o !== null) {
    checkOfficeListCursor(cursor.o, 'opportunity');
  }
  return cursor;
}
