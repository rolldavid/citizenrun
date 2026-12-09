import {
  nameOffices,
  powerHitsForOffices,
  powerNames,
  powerOffices,
  scorePowers,
  searchUsersSql,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  ApiError,
  keptPowers,
  mergeSearch,
  normalizeQuery,
  roundHalfAwayFromZero,
  searchLogRow,
  synonymGroups,
} from '@citizenrun/shared';
import type { SearchItem, SearchResult, SearchType, UserSummary } from '@citizenrun/shared';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { loadOfficeSummaries } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { loadUserSummaries } from '../users/user-summary.ts';
import { insertSearchLog } from './search-log.ts';
import { issueSearchId } from './search-token.ts';
import type { SynonymMap } from './synonym-cache.ts';

// L-search: the endpoint steps of E-EXP-04 over the search logic and SQL of L-search-normalize to
// L-search-log-rules. Nothing here logs: not the query, not its normalized form, not a score
// (CTL-33).

export type SearchDeps = {
  db: Db;
  keyRing: KeyRing;
  ctx: CivicReadContext;
  synonyms: (now: Date) => Promise<SynonymMap>;
};

export type SearchInput = {
  viewerId: string;
  q: string;
  type: SearchType;
  limit: number;
  now: Date;
};

// SearchResult.powers keeps three decimals.
const POWER_SCORE_DIGITS = 3;
// The shortest user prefix searched (CTL-42).
export const USER_PREFIX_MIN_CHARS = 2;

/** The user branch's prefix: the query lower-cased with one leading `@` removed. */
export function userPrefix(q: string): string {
  const lower = q.toLowerCase();
  return lower.startsWith('@') ? lower.slice(1) : lower;
}

/** The user accounts the user branch finds for the viewer, best first (L-search-name-sql, users). */
async function searchUserIds(db: Db, viewerId: string, prefix: string): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(searchUsersSql(viewerId, prefix), 'objects');
  return rows.map((row) => row.id);
}

/** The user items of the given ids in order, from one loadUserSummaries call. */
async function userItems(
  deps: SearchDeps,
  input: SearchInput,
  ids: readonly string[],
): Promise<SearchItem[]> {
  if (ids.length === 0) {
    return [];
  }
  const users: Map<string, UserSummary> = await loadUserSummaries(deps.db, input.viewerId, ids, {
    media: deps.ctx.media,
    now: input.now,
  });
  return ids.flatMap((id): SearchItem[] => {
    const user = users.get(id);
    return user === undefined ? [] : [{ kind: 'user', user }];
  });
}

/** The answer to a query with nothing left, and to a type whose branch does not exist yet. */
function emptyResult(): SearchResult {
  return { searchId: null, intent: 'name', powers: [], items: [] };
}

/** E-EXP-04: L-search-normalize to L-search-merge in order, the office items, the log row and the searchId. */
export async function runSearch(deps: SearchDeps, input: SearchInput): Promise<SearchResult> {
  const { db } = deps;
  // The user branch runs for `user` and `all` on a prefix of at least two characters (CTL-42):
  // shorter is refused for `user` and skips the branch for `all`.
  const prefix = input.type === 'user' || input.type === 'all' ? userPrefix(input.q) : null;
  const searchUsers = prefix !== null && Array.from(prefix).length >= USER_PREFIX_MIN_CHARS;
  if (input.type === 'user' && !searchUsers) {
    throw new ApiError('invalid_request', { fields: { q: 'too_short' } });
  }
  const normalized = normalizeQuery(input.q);
  // The person branch answers nothing until it exists.
  if (normalized === null || input.type === 'person') {
    return emptyResult();
  }
  const userIds = searchUsers ? await searchUserIds(db, input.viewerId, prefix) : [];
  if (input.type === 'user') {
    // Only the user branch: no power or office statement, and nothing logged.
    const { hits } = mergeSearch({
      type: 'user',
      normalized,
      bestPowerScore: null,
      powerOffices: [],
      nameOffices: [],
      people: [],
      users: userIds,
    });
    const ids = hits.map((hit) => hit.id).slice(0, input.limit);
    return { searchId: null, intent: 'name', powers: [], items: await userItems(deps, input, ids) };
  }
  const groups = synonymGroups(normalized, await deps.synonyms(input.now));
  const scores = await scorePowers(db, groups, normalized);
  const kept = keptPowers(scores);
  // The best of every power, so a best under the keep threshold still decides powerFirst.
  const bestPowerScore = scores[0]?.score ?? null;
  const keptIds = kept.map((row) => row.powerId);
  const powerIds = await powerOffices(db, { keptPowerIds: keptIds, viewerId: input.viewerId });
  const nameIds = (await nameOffices(db, normalized)).map((row) => row.officeId);
  const { hits, powerFirst } = mergeSearch({
    type: input.type,
    normalized,
    bestPowerScore,
    powerOffices: powerIds,
    nameOffices: nameIds,
    people: [],
    users: userIds,
  });
  const officeHits = hits.filter((hit) => hit.type === 'office').slice(0, input.limit);
  const summaries = await loadOfficeSummaries(db, {
    ids: officeHits.map((hit) => hit.id),
    viewerId: input.viewerId,
    now: input.now,
    ctx: deps.ctx,
  });
  const shown = officeHits.flatMap((hit) => {
    const office = summaries.get(hit.id);
    return office === undefined ? [] : [{ hit, office }];
  });
  const shownIds = shown.map(({ hit }) => hit.id);

  // SearchResult.powerId: the kept power the office holds that comes first in kept's order (score
  // descending, then power id). Called whenever a power is kept, so the statements do not depend
  // on the page.
  const keptRank = new Map(keptIds.map((id, index) => [id, index]));
  const firstKeptPower = new Map<string, string>();
  if (kept.length > 0) {
    for (const row of await powerHitsForOffices(db, shownIds, keptIds)) {
      const current = firstKeptPower.get(row.officeId);
      const rank = keptRank.get(row.powerId) ?? Number.POSITIVE_INFINITY;
      const currentRank =
        current === undefined
          ? Number.POSITIVE_INFINITY
          : (keptRank.get(current) ?? Number.POSITIVE_INFINITY);
      if (rank < currentRank) {
        firstKeptPower.set(row.officeId, row.powerId);
      }
    }
  }
  const officeItems: SearchItem[] = shown.map(({ hit, office }) => ({
    kind: 'office',
    office,
    via: hit.branch,
    powerId: hit.branch === 'power' ? (firstKeptPower.get(hit.id) ?? null) : null,
  }));
  // L-search-merge places users after every office; a user result is never logged.
  const userHitIds = hits.filter((hit) => hit.type === 'user').map((hit) => hit.id);
  const items: SearchItem[] = [...officeItems, ...(await userItems(deps, input, userHitIds))];

  // L-search step 3: the row holds the offices shown, in order, after the limit and the loader.
  const row = searchLogRow(input.q, normalized, kept, shownIds);
  const searchId =
    row === null ? null : issueSearchId(deps.keyRing, await insertSearchLog(db, row), input.now);

  let powers: SearchResult['powers'] = [];
  if (powerFirst && kept.length > 0) {
    const names = new Map((await powerNames(db, keptIds)).map((power) => [power.id, power.name]));
    // Every kept power is a powers row, so each has its name.
    powers = kept.flatMap((power) => {
      const name = names.get(power.powerId);
      return name === undefined
        ? []
        : [
            {
              powerId: power.powerId,
              name,
              score: roundHalfAwayFromZero(power.score, POWER_SCORE_DIGITS),
            },
          ];
    });
  }
  return { searchId, intent: powerFirst ? 'power' : 'name', powers, items };
}
