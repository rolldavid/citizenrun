import { searchRerankFacts, toSearchRerankOffice } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  SEARCH_LOG_TOP_POWERS,
  featureVector,
  isRerankHoldout,
  mergeSearch,
  predict,
  rerankBranch,
  roundHalfAwayFromZero,
  searchRerankFeatures,
} from '@citizenrun/shared';
import type { SearchType } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SearchRerankCache } from './rerank-cache.ts';

// L-search step 4 over L-search-rerank: the order inside each office branch while a search_rerank
// model is active, and whether the search is logged. Nothing here logs (CTL-33).

// The decimals searchLogRow keeps of a power score (L-search-log-rules).
const LOGGED_SCORE_DIGITS = 4;

/** The logged powers of L-search-rerank: exactly what searchLogRow writes as power_scores, in camel case. */
export function loggedPowersOf(
  kept: readonly { powerId: string; score: number }[],
): { powerId: string; score: number }[] {
  return kept.slice(0, SEARCH_LOG_TOP_POWERS).map((power) => ({
    powerId: power.powerId,
    score: roundHalfAwayFromZero(power.score, LOGGED_SCORE_DIGITS),
  }));
}

export type BranchLists = { powerOffices: readonly string[]; nameOffices: readonly string[] };

/** The office ids of mergeSearch over the given lists, in its order (people and users left out). */
export function rulesOfficeOrder(input: {
  type: SearchType;
  normalized: string;
  bestPowerScore: number | null;
  lists: BranchLists;
  exactOffices?: ReadonlySet<string>;
  guessedOffices?: ReadonlySet<string>;
  placedOffices?: ReadonlySet<string>;
  titledOffices?: ReadonlySet<string>;
  stateOffices?: ReadonlySet<string>;
  powersElsewhere?: boolean;
  officeBodies?: ReadonlyMap<string, string>;
}): string[] {
  const { hits } = mergeSearch({
    type: input.type,
    normalized: input.normalized,
    bestPowerScore: input.bestPowerScore,
    powerOffices: input.lists.powerOffices,
    nameOffices: input.lists.nameOffices,
    ...(input.exactOffices === undefined ? {} : { exactOffices: input.exactOffices }),
    ...(input.guessedOffices === undefined ? {} : { guessedOffices: input.guessedOffices }),
    ...(input.placedOffices === undefined ? {} : { placedOffices: input.placedOffices }),
    ...(input.titledOffices === undefined ? {} : { titledOffices: input.titledOffices }),
    ...(input.stateOffices === undefined ? {} : { stateOffices: input.stateOffices }),
    ...(input.powersElsewhere === undefined ? {} : { powersElsewhere: input.powersElsewhere }),
    ...(input.officeBodies === undefined ? {} : { officeBodies: input.officeBodies }),
    people: [],
    users: [],
  });
  return hits.filter((hit) => hit.type === 'office').map((hit) => hit.id);
}

/**
 * The ids among officeIds whose district is one of the viewer's user_districts. For this request's
 * order only: never logged, stored or returned (INV-02).
 */
export async function viewerDistrictOfficeIds(
  db: Db,
  viewerId: string | null,
  officeIds: readonly string[],
): Promise<Set<string>> {
  if (viewerId === null || officeIds.length === 0) {
    return new Set();
  }
  const rows = await db.execute<{ id: string }>(
    sql`-- index: offices_pkey; user_districts primary key
select o.id from offices o
where o.id = any(${sql.param([...officeIds])}::uuid[])
  and exists (select 1 from user_districts ud where ud.user_id = ${viewerId} and ud.district_id = o.district_id)`,
    'objects',
  );
  return new Set(rows.map((row) => row.id));
}

export type RerankInput = {
  /** Null for a visitor, who has no districts. */
  viewerId: string | null;
  normalized: string;
  type: SearchType;
  limit: number;
  bestPowerScore: number | null;
  kept: readonly { powerId: string; score: number }[];
  lists: BranchLists;
  /** The offices whose whole title is the query: they lead the rules order. */
  exactOffices: ReadonlySet<string>;
  /** The offices whose name is only guessed: they come after those of the powers. */
  guessedOffices: ReadonlySet<string>;
  /** The offices of the place the query names by a state's name and a word: next after the exact ones. */
  placedOffices: ReadonlySet<string>;
  /** The offices whose title the query is, but for the place: they come next. */
  titledOffices: ReadonlySet<string>;
  /** When the query names a state, the offices it asks for there: they lead the names. */
  stateOffices?: ReadonlySet<string>;
  /** The query names a place and no office there holds a power (`mergeSearch`). */
  powersElsewhere: boolean;
  /** The body that each office of a power is a seat of. */
  officeBodies: ReadonlyMap<string, string>;
  now: Date;
};

/**
 * L-search step 4. No active model, or the holdout: the lists unchanged and `log` true. Otherwise
 * each list in rerankBranch's order, with the same ids, and `log` false.
 */
export async function rerankBranchLists(
  deps: { db: Db; rerank: SearchRerankCache },
  input: RerankInput,
): Promise<BranchLists & { log: boolean }> {
  await deps.rerank.ensureFresh(input.now);
  const { model } = deps.rerank.current();
  if (model === null || isRerankHoldout(input.normalized, input.now)) {
    return { ...input.lists, log: true };
  }
  const rules = rulesOfficeOrder(input);
  if (rules.length < 2) {
    return { ...input.lists, log: false };
  }
  const loggedPowers = loggedPowersOf(input.kept);
  const loggedPowerIds = loggedPowers.map((power) => power.powerId);
  const facts = await searchRerankFacts(deps.db, rules, loggedPowerIds);
  const districts = await viewerDistrictOfficeIds(deps.db, input.viewerId, rules);
  const query = {
    normalized: input.normalized,
    loggedPowers,
    // The result_count the rules order would log.
    officeCount: Math.min(input.limit, rules.length),
  };
  const scores = new Map<string, number>();
  rules.forEach((id, rulesRank) => {
    const fact = facts.get(id);
    // An office with no fact has no score and sorts last in its group.
    if (fact !== undefined) {
      const features = searchRerankFeatures(
        toSearchRerankOffice(fact, loggedPowerIds),
        rulesRank,
        query,
      );
      scores.set(id, predict(model, featureVector(model, features)));
    }
  });
  return {
    powerOffices: rerankBranch(input.lists.powerOffices, scores, districts),
    nameOffices: rerankBranch(input.lists.nameOffices, scores, districts),
    log: false,
  };
}
