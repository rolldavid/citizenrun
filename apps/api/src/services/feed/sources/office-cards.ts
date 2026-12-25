import { activeOffices, offices, opportunitySql, personalImpactSql } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { FEED_CONSTANTS, officeItemKey } from '@citizenrun/shared';
import type { FeedCandidate, Logger, ReasonRefs } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { featuredPersonIds } from '../featured-person.ts';
import { daysBetween, emptyCandidate } from './candidate-base.ts';
import { loadOfficeFacts, officeCandidateFields } from './office-rows.ts';
import type { OfficeFacts } from './office-rows.ts';
import { newestStageResults } from './stage-result.ts';
import type { StageResult } from './stage-result.ts';
import type { ViewerContext } from './viewer-context.ts';

// S4 of L-feed-sources: the office cards. (a) every office of the viewer's districts, (b) the best
// of the viewer's state by Opportunity, (c) the best of the nation, each outside the ones before
// and outside the offices already served (L-feed-continuation). (b) and (c) use the bound scan of
// L-office-list over offices_state_rank. Nothing here is logged but feed.scan_cap, with its scope.

export const FEED_RANKED_SCAN = {
  stateBatch: 500,
  nationBatchPerState: 50,
  stateCap: 64_000,
  nationCapPerState: 12_800,
} as const; // L-office-list (PB-11)
/** L-opportunity: an office's Opportunity is never more than this factor times its rank_base. */
export const RANK_BASE_BOUND_FACTOR = 100;
// The floor on rank_base is lowered by this share, so that no rounding of a key's float8 can leave out
// a row whose key would equal it.
const FLOOR_SLACK = '0.999999999';

const R = FEED_CONSTANTS.relationship;
const CAPS = FEED_CONSTANTS.sources;

const so = alias(offices, 'o');

// The first round's keyset keeps every row with a rank_base.
const FIRST_BOUND = 'Infinity';
const FIRST_ID = '00000000-0000-0000-0000-000000000000';

type ScanRow = { id: string; key: number | null };

/** key desc (null last), then id ascending. */
function compareRanked(a: ScanRow, b: ScanRow): number {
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

type StateScan = {
  state: string;
  read: number;
  /** The last row's rank_base as numeric text, for the keyset. */
  afterBound: string | null;
  afterId: string | null;
  /** The largest key an unread row of this state can have. */
  unreadBound: number | null;
  exhausted: boolean;
  capped: boolean;
};

/** One row a round: its best offices, and for each state how many rows it read and the last of them. */
type RoundRow = {
  best: ScanRow[];
  ends: {
    state: string;
    read: number;
    last_id: string;
    last_rank_base: string;
    last_bound: number;
  }[];
};

/** The best `limit` offices of the given states by Opportunity, read per state by the bound scan. */
export async function topOfficesByOpportunity(
  tx: Tx,
  ctx: ViewerContext,
  input: {
    states: readonly string[];
    excludeIds: ReadonlySet<string>;
    limit: number;
    batchPerState: number;
    capPerState: number;
    /** Where feed.scan_cap goes; the scope is the only field it carries. */
    log?: Logger;
    scope?: 'state' | 'nation';
  },
): Promise<string[]> {
  if (input.states.length === 0 || input.limit <= 0) {
    return [];
  }
  // With no issue every Impact is 0, so the order is rank_base itself (PB-12's rule), and the
  // bound of an unread row is its state's last rank_base.
  const byRankBase = ctx.issues.length === 0;
  const exclude = sql.param([...input.excludeIds]);
  const scans: StateScan[] = [...new Set(input.states)].map((state) => ({
    state,
    read: 0,
    afterBound: null,
    afterId: null,
    unreadBound: null,
    exhausted: false,
    capped: false,
  }));
  // The best `limit` rows read so far, best first: no other row read can be in the result.
  let found: ScanRow[] = [];
  let batch = input.batchPerState;
  let certain = false;

  for (;;) {
    const active = scans.filter((scan) => !scan.exhausted && !scan.capped);
    if (active.length === 0) {
      break;
    }
    // Once `limit` rows are known, a row whose bound is below the last of them cannot be among the
    // best, so it is not read; a state that then reads fewer rows than it takes has none left. With
    // that floor a round reads every row that can still count, up to the cap, and is the last one.
    const kth = found[input.limit - 1]?.key ?? null;
    const takes = active.map((scan) =>
      Math.min(kth === null ? batch : input.capPerState, input.capPerState - scan.read),
    );
    const floor =
      kth === null
        ? sql``
        : sql`and ${so.rankBase} >= ${String(kth)}::numeric / ${byRankBase ? 1 : RANK_BASE_BOUND_FACTOR}::numeric * ${FLOOR_SLACK}::numeric`;
    const key = byRankBase
      ? sql`${so.rankBase}::float8`
      : sql`(${opportunitySql(personalImpactSql(ctx.userId, 'o'), 'o')})::float8`;
    // The rows stay in Postgres: a round reads thousands and only the best `limit` can matter.
    // index: offices_state_rank; office_issues_pkey and user_issues_pkey (inside L-impact-sql)
    const [round] = await tx.execute<RoundRow>(
      sql`with st(state, after_bound, after_id, take) as (
            select * from unnest(${sql.param(active.map((scan) => scan.state))}::char(2)[],
                                 ${sql.param(active.map((scan) => scan.afterBound ?? FIRST_BOUND))}::numeric[],
                                 ${sql.param(active.map((scan) => scan.afterId ?? FIRST_ID))}::uuid[],
                                 ${sql.param(takes)}::int[])
          ), r as materialized (
          select st.state, x.id, x.rank_base, x.key
          from st
          cross join lateral (
            select ${so.id} as id, ${so.rankBase} as rank_base, ${key} as key
            from ${offices} ${so}
            where ${so.state} = st.state and ${activeOffices(so)} and not ${so.placeholder}
              and ${so.rankBase} is not null
              and ${so.rankBase} <= st.after_bound
              and (${so.rankBase} < st.after_bound or ${so.id} > st.after_id)
              ${floor}
              and ${so.id} <> all(${exclude}::uuid[])
            order by ${so.rankBase} desc nulls last, ${so.id}
            limit st.take
          ) x
          )
          select coalesce((
              select json_agg(json_build_object('id', b.id, 'key', b.key))
              from (select r.id, r.key from r order by r.key desc nulls last, r.id limit ${input.limit}) b
            ), '[]') as best,
            coalesce((
              select json_agg(json_build_object(
                'state', e.state::text, 'read', e.read, 'last_id', e.last_id,
                'last_rank_base', e.last_rank_base::text,
                'last_bound', (${byRankBase ? 1 : RANK_BASE_BOUND_FACTOR}::numeric * e.last_rank_base)::float8))
              from (
                select r.state, count(*)::int as read, min(r.rank_base) as last_rank_base,
                       (array_agg(r.id order by r.rank_base, r.id desc))[1] as last_id
                from r group by r.state
              ) e
            ), '[]') as ends`,
      'objects',
    );
    found = [...found, ...(round?.best ?? [])].sort(compareRanked).slice(0, input.limit);
    const ends = new Map((round?.ends ?? []).map((end) => [end.state, end]));
    active.forEach((scan, index) => {
      const take = takes[index] ?? 0;
      const end = ends.get(scan.state);
      const read = end?.read ?? 0;
      scan.read += read;
      if (end !== undefined) {
        scan.afterBound = end.last_rank_base;
        scan.afterId = end.last_id;
        scan.unreadBound = end.last_bound;
      }
      if (read < take) {
        scan.exhausted = true;
      } else if (scan.read >= input.capPerState) {
        scan.capped = true;
      }
    });
    if (boundHolds(found, input.limit, scans)) {
      certain = true;
      break;
    }
    batch *= 2;
  }

  const exhausted = scans.every((scan) => scan.exhausted);
  if (!certain && !exhausted) {
    // A cap ended the scan before the bound held: the result is built from the rows found.
    input.log?.warn('feed.scan_cap', {
      scope: input.scope ?? (scans.length === 1 ? 'state' : 'nation'),
    });
  }
  const ranked = [...found];
  const withKey = ranked.filter((row) => row.key !== null).length;
  if (exhausted && withKey < input.limit) {
    // Offices with no rank_base have no Opportunity: they follow every scored office, by id.
    const take = input.limit - withKey;
    // index: offices_state_rank (the rows whose rank_base is null)
    const nullRows = await tx.execute<{ id: string }>(
      sql`select x.id
          from unnest(${sql.param(scans.map((scan) => scan.state))}::char(2)[]) as st(state)
          cross join lateral (
            select ${so.id} as id
            from ${offices} ${so}
            where ${so.state} = st.state and ${activeOffices(so)} and not ${so.placeholder}
              and ${so.rankBase} is null
              and ${so.id} <> all(${exclude}::uuid[])
            order by ${so.rankBase} desc nulls last, ${so.id}
            limit ${take}
          ) x
          order by x.id
          limit ${take}`,
      'objects',
    );
    ranked.push(...nullRows.map((row) => ({ id: row.id, key: null })));
    ranked.sort(compareRanked);
  }
  return ranked.slice(0, input.limit).map((row) => row.id);
}

/**
 * The stop test over the best rows known, best first: at least `limit` of them and the `limit`-th best key strictly above the bound
 * of every state still holding unread rows (an unread row equal to the bound could sort before it,
 * since ties break by id). A null `limit`-th key is certain only once every state is exhausted.
 */
function boundHolds(
  found: readonly ScanRow[],
  limit: number,
  scans: readonly StateScan[],
): boolean {
  if (found.length < limit) {
    return false;
  }
  const kth = found[limit - 1];
  if (kth === undefined) {
    return false;
  }
  const open = scans.filter((scan) => !scan.exhausted);
  if (kth.key === null) {
    return open.length === 0;
  }
  const key = kth.key;
  return open.every((scan) => scan.unreadBound !== null && key > scan.unreadBound);
}

type Tier = 'a' | 'b' | 'c';

function isRelated(ctx: ViewerContext, officeId: string): boolean {
  return (
    ctx.followedOfficeIds.has(officeId) ||
    ctx.bookmarkedOfficeIds.has(officeId) ||
    ctx.declaredOfficeIds.has(officeId)
  );
}

function relationshipOf(ctx: ViewerContext, f: OfficeFacts, tier: Tier): number {
  if (isRelated(ctx, f.id)) {
    return R.followedOffice;
  }
  if (tier === 'a') {
    return f.districtGeometryQuality === 'county_approx' ? R.state : R.district;
  }
  return tier === 'b' ? R.state : R.nation;
}

/** contested = false, or a margin under the ratio of the total (compared in floating point). */
function sleeperKind(result: StageResult | undefined): 'uncontested' | 'close' | null {
  if (result === undefined) {
    return null;
  }
  if (result.contested === false) {
    return 'uncontested';
  }
  const { marginVotes, totalVotes } = result;
  if (
    totalVotes !== null &&
    totalVotes > 0 &&
    marginVotes !== null &&
    marginVotes / totalVotes < CAPS.sleeperMarginRatio
  ) {
    return 'close';
  }
  return null;
}

/** Opportunity desc (null last), then key. */
function compareByOpportunity(a: FeedCandidate, b: FeedCandidate): number {
  if (a.opportunity !== b.opportunity) {
    if (a.opportunity === null) {
      return 1;
    }
    if (b.opportunity === null) {
      return -1;
    }
    return b.opportunity - a.opportunity;
  }
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/** S4: office cards, run_against or sleeper_win, for (a), (b) and (c) in that order. */
export async function officeCards(
  tx: Tx,
  ctx: ViewerContext,
  now: Date,
  servedOfficeIds: ReadonlySet<string>,
  log?: Logger,
): Promise<FeedCandidate[]> {
  const tiers = new Map<string, Tier>();

  if (ctx.districts.length > 0) {
    // index: offices_district
    const districtRows = await tx.execute<{ id: string }>(
      sql`select ${so.id} as id from ${offices} ${so}
          where ${so.districtId} = any(${sql.param(ctx.districts.map((d) => d.id))}::uuid[])
            and ${activeOffices(so)} and not ${so.placeholder}
          order by ${so.id}`,
      'objects',
    );
    for (const row of districtRows) {
      tiers.set(row.id, 'a');
    }
  }

  if (ctx.state !== null) {
    const stateIds = await topOfficesByOpportunity(tx, ctx, {
      states: [ctx.state],
      excludeIds: new Set([...tiers.keys(), ...servedOfficeIds]),
      limit: CAPS.stateOfficesCap,
      batchPerState: FEED_RANKED_SCAN.stateBatch,
      capPerState: FEED_RANKED_SCAN.stateCap,
      scope: 'state',
      ...(log === undefined ? {} : { log }),
    });
    for (const id of stateIds) {
      tiers.set(id, 'b');
    }
  }

  // index: state_rules_pkey
  const stateRows = await tx.execute<{ state: string }>(
    sql`select s.state::text as state from state_rules s order by s.state`,
    'objects',
  );
  const nationIds = await topOfficesByOpportunity(tx, ctx, {
    states: stateRows.map((row) => row.state),
    excludeIds: new Set([...tiers.keys(), ...servedOfficeIds]),
    limit: CAPS.nationOfficesCap,
    batchPerState: FEED_RANKED_SCAN.nationBatchPerState,
    capPerState: FEED_RANKED_SCAN.nationCapPerState,
    scope: 'nation',
    ...(log === undefined ? {} : { log }),
  });
  for (const id of nationIds) {
    tiers.set(id, 'c');
  }

  const ids = [...tiers.keys()];
  const facts = await loadOfficeFacts(tx, ctx, ids);
  const stages = await newestStageResults(tx, ids);

  const candidates: FeedCandidate[] = [];
  const sleepers: {
    candidate: FeedCandidate;
    result: StageResult;
    kind: 'uncontested' | 'close';
  }[] = [];
  for (const [id, tier] of tiers) {
    const f = facts.get(id);
    if (f === undefined) {
      continue;
    }
    const r = relationshipOf(ctx, f, tier);
    const reasonRefs: ReasonRefs = {
      follow: r === R.followedOffice ? { type: 'office', id } : null,
      district: tier === 'a' ? f.districtId : null,
      state: r === R.state ? ctx.state : null,
    };
    const candidate: FeedCandidate = {
      ...emptyCandidate(officeItemKey(id), 'run_against', 'office_cards', r),
      ...officeCandidateFields(f, ctx, now),
      officeId: id,
      officeIds: [id],
      daysSinceChange: daysBetween(f.changedAt, now),
      reasonRefs,
    };
    candidates.push(candidate);
    const result = stages.get(id);
    const kind = sleeperKind(result);
    if (kind !== null && result !== undefined && candidate.issueIds.length > 0) {
      sleepers.push({ candidate, result, kind });
    }
  }

  sleepers.sort((a, b) => compareByOpportunity(a.candidate, b.candidate));
  const asSleeper = new Map<string, { result: StageResult; kind: 'uncontested' | 'close' }>();
  for (const sleeper of sleepers.slice(0, CAPS.sleeperCap)) {
    asSleeper.set(sleeper.candidate.key, sleeper);
  }

  const runAgainstIds = candidates
    .filter((candidate) => !asSleeper.has(candidate.key))
    .map((candidate) => candidate.officeId)
    .filter((id): id is string => id !== null);
  const people = await featuredPersonIds(tx, runAgainstIds, now);

  return candidates.map((candidate) => {
    const sleeper = asSleeper.get(candidate.key);
    if (sleeper !== undefined) {
      return {
        ...candidate,
        cardType: 'sleeper_win',
        resultId: sleeper.result.resultId,
        sleeper: sleeper.kind,
      };
    }
    return {
      ...candidate,
      personId: candidate.officeId === null ? null : (people.get(candidate.officeId) ?? null),
    };
  });
}
