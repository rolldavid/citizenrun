import { searchRerankFacts, seatsKnownSql, toSearchRerankOffice, wholeElectorateSql } from '@citizenrun/db';
import type { SearchRerankFact } from '@citizenrun/db';
import { SEARCH_RERANK_EXPORT_OFFICES, searchRerankFeatures, scoredContested } from '@citizenrun/shared';
import type { ResultView, SearchRerankQuery } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { EXPORT_BATCH, afterExportBatch } from './export-writer.ts';
import type { NdjsonGzWriter } from './export-writer.ts';

// The civic files of J-ml.export: the votes-to-win, Ease calibration, filing matcher and search
// training rows. Civic data, numbers and codes only; nothing that names a user (INV-08).

/** A query seen this many times or more is exported (J-ml.export). */
export const SEARCH_EXPORT_MIN_COUNT = 5; // J-ml.export
/** The searches read per batch: each needs the facts of up to 20 offices, bound in one statement. */
const SEARCH_EXPORT_BATCH = 1_000; // J-ml.export

type VotesRow = {
  id: string;
  officeId: string;
  officeTypeId: string;
  state: string;
  electionDate: string;
  kind: string;
  turnoutClass: string;
  electorateKind: string;
  totalVotes: number | null;
  winnerVotes: number | null;
  marginVotes: number | null;
  contested: boolean | null;
  candidates: ResultView['candidates'];
  /** The votes of the row whatever its seat, by which `contested` is read. */
  castVotes: number | null;
  castForWinner: number | null;
  certified: boolean;
  /** Null when the office's number of seats is not known (D-1111). */
  seats: number | null;
  seatsUpNext: number | null;
  electorate: number | null;
  population: number | null;
  population18: number | null;
  geometryQuality: string;
};

/** Writes `votes.ndjson.gz`: one line per `results` row with its office, office type and district. */
export async function writeVotesFile(ctx: JobContext, writer: NdjsonGzWriter): Promise<number> {
  let lines = 0;
  let after: string | null = null;
  for (;;) {
    // index: results_pkey
    const rows: VotesRow[] = await ctx.db.execute<VotesRow>(
      sql`select r.id, r.office_id as "officeId", o.office_type_id as "officeTypeId", o.state,
                 to_char(r.election_date, 'YYYY-MM-DD') as "electionDate", r.kind,
                 r.turnout_class as "turnoutClass", t.electorate as "electorateKind",
                 -- The votes on a seat of a part of the voters are no share of the whole office's.
                 case when w.whole then r.total_votes end as "totalVotes",
                 case when w.whole then r.winner_votes end as "winnerVotes",
                 case when w.whole then r.margin_votes end as "marginVotes", r.contested, r.certified,
                 r.candidates, r.total_votes as "castVotes", r.winner_votes as "castForWinner",
                 case when ${seatsKnownSql('o')} then o.seats end as seats,
                 o.seats_up_next as "seatsUpNext", o.electorate, d.population,
                 d.population_18 as "population18", d.geometry_quality as "geometryQuality"
          from results r
          join offices o on o.id = r.office_id
          join office_types t on t.id = o.office_type_id
          join districts d on d.id = o.district_id
          cross join lateral (select ${wholeElectorateSql(sql`r`)} as whole) w
          where (${after}::uuid is null or r.id > ${after}::uuid)
          order by r.id
          limit ${EXPORT_BATCH}::int`,
      'objects',
    );
    for (const row of rows) {
      await writer.write({
        office_id: row.officeId,
        office_type_id: row.officeTypeId,
        state: row.state,
        election_date: row.electionDate,
        kind: row.kind,
        turnout_class: row.turnoutClass,
        electorate_kind: row.electorateKind,
        total_votes: row.totalVotes,
        winner_votes: row.winnerVotes,
        margin_votes: row.marginVotes,
        // As scoring reads it, so the model learns from the value it is later asked with.
        contested: scoredContested({
          contested: row.contested,
          candidates: row.candidates,
          totalVotes: row.castVotes,
          winnerVotes: row.castForWinner,
        }),
        certified: row.certified,
        seats: row.seats,
        seats_up_next: row.seatsUpNext,
        electorate: row.electorate,
        population: row.population,
        population_18: row.population18,
        geometry_quality: row.geometryQuality,
      });
      lines += 1;
    }
    after = rows[rows.length - 1]?.id ?? null;
    await afterExportBatch(ctx);
    if (rows.length < EXPORT_BATCH) {
      return lines;
    }
  }
}

type EaseRow = {
  officeId: string;
  electionId: string;
  takenOn: string;
  ease: string | null; // numeric arrives as text
  easeInputs: unknown;
  votesToWin: number | null;
};

// For each snapshot of the batch: true when one of its election's `won` candidacies has a person
// who was not an officeholder of the office on `taken_on`, false when every one was, null with
// none. Two queries per batch, never one per row.
async function newcomerWon(
  ctx: JobContext,
  rows: readonly EaseRow[],
): Promise<Map<string, boolean | null>> {
  const result = new Map<string, boolean | null>();
  if (rows.length === 0) {
    return result;
  }
  const electionIds = [...new Set(rows.map((row) => row.electionId))];
  // index: candidacies_election
  const won = await ctx.db.execute<{ electionId: string; personId: string }>(
    sql`select election_id as "electionId", person_id as "personId" from candidacies
        where election_id = any(${sql.param(electionIds)}::uuid[]) and status = 'won'`,
    'objects',
  );
  const winners = new Map<string, string[]>();
  for (const row of won) {
    winners.set(row.electionId, [...(winners.get(row.electionId) ?? []), row.personId]);
  }
  const pairs: { officeId: string; personId: string; takenOn: string }[] = [];
  for (const row of rows) {
    for (const personId of winners.get(row.electionId) ?? []) {
      pairs.push({ officeId: row.officeId, personId, takenOn: row.takenOn });
    }
  }
  const held = new Set<string>();
  if (pairs.length > 0) {
    // index: officeholders_office
    const holders = await ctx.db.execute<{ officeId: string; personId: string; takenOn: string }>(
      sql`select k.office_id as "officeId", k.person_id as "personId",
                 to_char(k.taken_on, 'YYYY-MM-DD') as "takenOn"
          from unnest(${sql.param(pairs.map((pair) => pair.officeId))}::uuid[],
                      ${sql.param(pairs.map((pair) => pair.personId))}::uuid[],
                      ${sql.param(pairs.map((pair) => pair.takenOn))}::date[])
               as k(office_id, person_id, taken_on)
          where exists (
            select 1 from officeholders h
            where h.office_id = k.office_id and h.person_id = k.person_id
              and (h.since is null or h.since <= k.taken_on)
              and (h.until is null or h.until >= k.taken_on))`,
      'objects',
    );
    for (const row of holders) {
      held.add(`${row.officeId}|${row.personId}|${row.takenOn}`);
    }
  }
  for (const row of rows) {
    const people = winners.get(row.electionId) ?? [];
    const key = `${row.officeId}|${row.electionId}`;
    if (people.length === 0) {
      result.set(key, null);
    } else {
      result.set(
        key,
        people.some((personId) => !held.has(`${row.officeId}|${personId}|${row.takenOn}`)),
      );
    }
  }
  return result;
}

/**
 * Writes `ease.ndjson.gz`: one line per `office_score_snapshots` row whose election has a
 * certified result, with `newcomer_won`.
 */
export async function writeEaseFile(ctx: JobContext, writer: NdjsonGzWriter): Promise<number> {
  let lines = 0;
  let after: { officeId: string; electionId: string } | null = null;
  for (;;) {
    // index: office_score_snapshots_pkey; results_election for the certified result
    const rows: EaseRow[] = await ctx.db.execute<EaseRow>(
      sql`select s.office_id as "officeId", s.election_id as "electionId",
                 to_char(s.taken_on, 'YYYY-MM-DD') as "takenOn", s.ease::text as ease,
                 s.ease_inputs as "easeInputs", s.votes_to_win as "votesToWin"
          from office_score_snapshots s
          where (${after?.officeId ?? null}::uuid is null
                 or (s.office_id, s.election_id) > (${after?.officeId ?? null}::uuid, ${after?.electionId ?? null}::uuid))
            and exists (select 1 from results r where r.election_id = s.election_id and r.certified)
          order by s.office_id, s.election_id
          limit ${EXPORT_BATCH}::int`,
      'objects',
    );
    const newcomer = await newcomerWon(ctx, rows);
    for (const row of rows) {
      await writer.write({
        office_id: row.officeId,
        election_id: row.electionId,
        taken_on: row.takenOn,
        ease: row.ease === null ? null : Number(row.ease),
        ease_inputs: row.easeInputs,
        votes_to_win: row.votesToWin,
        newcomer_won: newcomer.get(`${row.officeId}|${row.electionId}`) ?? null,
      });
      lines += 1;
    }
    const last = rows[rows.length - 1];
    after = last === undefined ? null : { officeId: last.officeId, electionId: last.electionId };
    await afterExportBatch(ctx);
    if (rows.length < EXPORT_BATCH) {
      return lines;
    }
  }
}

/**
 * Writes `matcher.ndjson.gz`: the features and resolution of each decided filing. Never the raw
 * filing, a name, the suggestions or who decided.
 */
export async function writeMatcherFile(ctx: JobContext, writer: NdjsonGzWriter): Promise<number> {
  let lines = 0;
  let after: string | null = null;
  for (;;) {
    // index: unmatched_filings_pkey
    const rows: { id: string; features: unknown; resolution: string }[] = await ctx.db.execute<{
      id: string;
      features: unknown;
      resolution: string;
    }>(
      sql`select id, features, resolution from unmatched_filings
          where kind = 'filing' and resolution is not null
            and (${after}::uuid is null or id > ${after}::uuid)
          order by id
          limit ${EXPORT_BATCH}::int`,
      'objects',
    );
    for (const row of rows) {
      await writer.write({ features: row.features, resolution: row.resolution });
      lines += 1;
    }
    after = rows[rows.length - 1]?.id ?? null;
    await afterExportBatch(ctx);
    if (rows.length < EXPORT_BATCH) {
      return lines;
    }
  }
}

type SearchRow = {
  id: string; // bigint arrives as text
  query: string;
  resultCount: number | null;
  powerScores: { power_id: string; score: number }[] | null; // as searchLogRow wrote them
  resultOfficeIds: string[] | null;
  clickedOfficeId: string | null;
  day: string;
};

function firstOfficeIds(row: SearchRow): string[] {
  return (row.resultOfficeIds ?? []).slice(0, SEARCH_RERANK_EXPORT_OFFICES);
}

// The current facts of the offices of a whole batch, for the powers its searches logged.
async function batchFacts(
  ctx: JobContext,
  rows: readonly SearchRow[],
): Promise<Map<string, SearchRerankFact>> {
  const officeIds = new Set(rows.flatMap(firstOfficeIds));
  const powerIds = new Set(
    rows.flatMap((row) => (row.powerScores ?? []).map((power) => power.power_id)),
  );
  return searchRerankFacts(ctx.db, [...officeIds], [...powerIds]);
}

// The re-rank inputs of one search (L-search-rerank): the three values of the search and one entry
// per office among the first 20 shown that has an offices row. An office without one gets no entry
// and the others keep their rank; with no entry at all the three values are null.
function rerankColumns(
  row: SearchRow,
  facts: ReadonlyMap<string, SearchRerankFact>,
): Record<string, unknown> {
  const loggedPowers = (row.powerScores ?? []).map((power) => ({
    powerId: power.power_id,
    score: power.score,
  }));
  const loggedPowerIds = loggedPowers.map((power) => power.powerId);
  const query: SearchRerankQuery = {
    normalized: row.query,
    loggedPowers,
    officeCount: row.resultCount ?? (row.resultOfficeIds ?? []).length,
  };
  const results: Record<string, unknown>[] = [];
  let first: Record<string, number> | null = null;
  let clicked = false;
  for (const [rank, officeId] of firstOfficeIds(row).entries()) {
    const fact = facts.get(officeId);
    if (fact === undefined) {
      continue;
    }
    const f = searchRerankFeatures(toSearchRerankOffice(fact, loggedPowerIds), rank, query);
    const clickedHere: boolean = !clicked && officeId === row.clickedOfficeId;
    clicked ||= clickedHere;
    first ??= f;
    results.push({
      rules_rank: f.rules_rank,
      office_level: f.office_level,
      power_match: f.power_match,
      power_relevance: f.power_relevance,
      ...(f.log10_population === undefined ? {} : { log10_population: f.log10_population }),
      clicked: clickedHere ? 1 : 0,
    });
  }
  return {
    best_power_score: first?.best_power_score ?? null,
    result_count: first?.result_count ?? null,
    question: first?.question ?? null,
    results,
  };
}

/**
 * Writes `search.ndjson.gz`: the logged searches whose lower-cased query was seen at least five
 * times (J-ml.export), in id order, each with the re-rank inputs of its first offices.
 */
export async function writeSearchFile(ctx: JobContext, writer: NdjsonGzWriter): Promise<number> {
  const frequent = await ctx.db.execute<{ q: string }>(
    sql`select lower(query) as q from search_log
        group by 1 having count(*) >= ${SEARCH_EXPORT_MIN_COUNT}::int`,
    'objects',
  );
  if (frequent.length === 0) {
    return 0;
  }
  const queries = frequent.map((row) => row.q);
  let lines = 0;
  let after: string | null = null;
  for (;;) {
    // index: search_log_pkey. The order is by the column, not by the text alias of the select list:
    // the cursor compares numbers.
    const rows: SearchRow[] = await ctx.db.execute<SearchRow>(
      sql`select id::text as id, query, result_count as "resultCount", power_scores as "powerScores",
                 result_office_ids::text[] as "resultOfficeIds",
                 clicked_office_id as "clickedOfficeId",
                 to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as day
          from search_log
          where lower(query) = any(${sql.param(queries)}::text[])
            and (${after}::bigint is null or id > ${after}::bigint)
          order by search_log.id
          limit ${SEARCH_EXPORT_BATCH}::int`,
      'objects',
    );
    const facts = await batchFacts(ctx, rows);
    for (const row of rows) {
      await writer.write({
        query: row.query,
        power_scores: row.powerScores,
        result_office_ids: row.resultOfficeIds,
        clicked_office_id: row.clickedOfficeId,
        day: row.day,
        ...rerankColumns(row, facts),
      });
      lines += 1;
    }
    after = rows[rows.length - 1]?.id ?? null;
    await afterExportBatch(ctx);
    if (rows.length < SEARCH_EXPORT_BATCH) {
      return lines;
    }
  }
}
