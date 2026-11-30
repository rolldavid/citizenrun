import {
  nameOffices,
  powerHitsForOffices,
  powerNames,
  powerOffices,
  scorePowers,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  keptPowers,
  mergeSearch,
  normalizeQuery,
  roundHalfAwayFromZero,
  searchLogRow,
  synonymGroups,
} from '@citizenrun/shared';
import type { SearchItem, SearchResult, SearchType } from '@citizenrun/shared';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { loadOfficeSummaries } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { insertSearchLog } from './search-log.ts';
import { issueSearchId } from './search-token.ts';
import type { SynonymMap } from './synonym-cache.ts';

// L-search: the endpoint steps of E-EXP-04 over the search logic and SQL of L-search-normalize to
// L-search-log-rules. Nothing here logs: not the query, not its normalized form, not a score
// (CTL-33, R-103).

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

/** The answer to a query with nothing left, and to a type whose branch does not exist yet. */
function emptyResult(): SearchResult {
  return { searchId: null, intent: 'name', powers: [], items: [] };
}

/** E-EXP-04: L-search-normalize to L-search-merge in order, the office items, the log row and the searchId. */
export async function runSearch(deps: SearchDeps, input: SearchInput): Promise<SearchResult> {
  const { db } = deps;
  const normalized = normalizeQuery(input.q);
  // R-046: the person and user branches answer nothing until they exist.
  if (normalized === null || input.type === 'person' || input.type === 'user') {
    return emptyResult();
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
    users: [],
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
  const items: SearchItem[] = shown.map(({ hit, office }) => ({
    kind: 'office',
    office,
    via: hit.branch,
    powerId: hit.branch === 'power' ? (firstKeptPower.get(hit.id) ?? null) : null,
  }));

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
