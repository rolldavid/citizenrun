import {
  addOfficeWords,
  dropRetiredNextVotes,
  refreshOfficeOpeningOrder,
  refreshOfficePowerTops,
  writeNextVotes,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { SCORE_LIST_KEY, retireEndedOffices } from '@citizenrun/db/bundle';
import {
  EASE_WEIGHTS,
  EaseInputsSchema,
  EffortSchema,
  daysUntil,
  localDateTimeIn,
  scoreOffice,
} from '@citizenrun/shared';
import type { OfficeScores } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { deferForCivicLock, withCivicLock } from '../../lib/civic-lock.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { loadScoringBatch } from './offices-inputs.ts';
import type { ScoringBatch } from './offices-inputs.ts';
import { loadActiveVotesModels } from './votes-models.ts';

// J-score.offices: recomputes the stored scores of offices with scoreOffice, in id order and one
// transaction per batch, under the civic lock. A full pass takes every live office; the pass after
// a load takes those listed in offices_to_score, where each load adds the offices it changed. An
// office leaves the list in the transaction that scores it, so a run that fails keeps the rest, and
// a full pass empties it. With each batch it stores the day of each office's next vote, which the
// list and the map filter by. What looks at all offices, the first offices of each power and those
// of the list, and the vote days of offices that are gone, is for the full pass alone (D-1140).
// A pass over the list that finds a full pass waiting leaves the list to it, so no office is scored
// twice; the full pass never looks for the other, so the two cannot wait for each other.
// First it retires the offices of the governments that have ended, so nothing scored or listed after
// it offers one (D-1111). It writes only the values that changed, never `search` or `changed_at`
// (D-459), and snapshots Ease as it stood when filing closed.

/** Offices per batch (J-score.offices). */
export const SCORE_BATCH_SIZE = 2_000;

type RunCounts = {
  /** What was scored: a scoped run that finds no opening order yet makes the full pass. */
  scope: 'all' | 'offices';
  offices: number;
  updated: number;
  snapshots: number;
  batches: number;
  /** The offices retired because their government ended (D-1111). */
  ended: number;
};

/** One office's new score columns, snake_case, as the update's jsonb_to_recordset reads them. */
function scoreRecord(id: string, scores: OfficeScores): Record<string, unknown> {
  // The stored shapes are checked when written: a failure throws and the job retries.
  const easeInputs = scores.easeInputs === null ? null : EaseInputsSchema.parse(scores.easeInputs);
  const effort = scores.effort === null ? null : EffortSchema.parse(scores.effort);
  return {
    id,
    scale: scores.scale,
    pivot: scores.pivot,
    term_factor: scores.termFactor,
    ease: scores.ease,
    ease_inputs: easeInputs,
    ease_confidence: scores.easeConfidence,
    entrenched: scores.entrenched,
    decided_in: scores.decidedIn,
    votes_to_win: scores.votesToWin,
    votes_low: scores.votesLow,
    votes_high: scores.votesHigh,
    votes_estimated: scores.votesEstimated,
    effort,
    rank_base: scores.rankBase,
    next_election_id: scores.nextElectionId,
    next_filing_deadline: scores.nextFilingDeadline,
    // D-943 item 4: pay, relevance confidence and the combined rank's office part.
    pay_sort_cents: scores.paySortCents,
    pay_sort_basis: scores.paySortBasis,
    term_pay_cents: scores.termPayCents,
    effective_hourly_cents: scores.effectiveHourlyCents,
    pay_factor: scores.payFactor,
    relevance_basis: scores.relevanceBasis,
    confidence_factor: scores.confidenceFactor,
    overall_base: scores.overallBase,
    retention_only: scores.retentionOnly,
  };
}

/** The offices whose stored next election's deadline is today or past in their zone: the snapshot list. */
function snapshotsDue(batch: ScoringBatch, now: Date): { office_id: string; taken_on: string }[] {
  const due: { office_id: string; taken_on: string }[] = [];
  for (const [officeId, entry] of batch.inputs) {
    const stored = entry.elections.find((election) => election.id === entry.storedNextElectionId);
    if (
      stored?.filingDeadline !== null &&
      stored?.filingDeadline !== undefined &&
      daysUntil(stored.filingDeadline, entry.zone, now) <= 0
    ) {
      due.push({ office_id: officeId, taken_on: localDateTimeIn(entry.zone, now).date });
    }
  }
  return due;
}

/** Copies the stored Ease, its inputs and votes to win of each listed office; a second run is a no-op. */
async function writeSnapshots(
  tx: Tx,
  due: readonly { office_id: string; taken_on: string }[],
): Promise<number> {
  if (due.length === 0) {
    return 0;
  }
  // index: offices_pkey; office_score_snapshots_pkey
  const inserted = await tx.execute<{ office_id: string }>(
    sql`insert into office_score_snapshots
          (office_id, election_id, taken_on, ease, ease_inputs, votes_to_win)
        select o.id, o.next_election_id, v.taken_on, o.ease, o.ease_inputs, o.votes_to_win
        from jsonb_to_recordset(${JSON.stringify(due)}::jsonb) as v(office_id uuid, taken_on date)
        join offices o on o.id = v.office_id
        where o.next_election_id is not null
        on conflict (office_id, election_id) do nothing
        returning office_id`,
    'objects',
  );
  return inserted.length;
}

/** Writes the score columns of each office whose values changed; returns how many rows changed. */
async function writeScores(tx: Tx, records: readonly Record<string, unknown>[]): Promise<number> {
  if (records.length === 0) {
    return 0;
  }
  // index: offices_pkey
  const updated = await tx.execute<{ id: string }>(
    sql`update offices o set
          scale = v.scale, pivot = v.pivot, term_factor = v.term_factor, ease = v.ease,
          ease_inputs = v.ease_inputs, ease_confidence = v.ease_confidence,
          entrenched = v.entrenched, decided_in = v.decided_in, votes_to_win = v.votes_to_win,
          votes_low = v.votes_low, votes_high = v.votes_high, votes_estimated = v.votes_estimated,
          effort = v.effort, rank_base = v.rank_base, next_election_id = v.next_election_id,
          next_filing_deadline = v.next_filing_deadline, pay_sort_cents = v.pay_sort_cents,
          pay_sort_basis = v.pay_sort_basis, term_pay_cents = v.term_pay_cents,
          effective_hourly_cents = v.effective_hourly_cents, pay_factor = v.pay_factor,
          relevance_basis = v.relevance_basis, confidence_factor = v.confidence_factor,
          overall_base = v.overall_base, retention_only = v.retention_only,
          updated_at = greatest(o.updated_at, now())
        from jsonb_to_recordset(${JSON.stringify(records)}::jsonb) as v(id uuid, scale numeric,
          pivot numeric, term_factor numeric, ease numeric, ease_inputs jsonb, ease_confidence text,
          entrenched boolean, decided_in text, votes_to_win int, votes_low int, votes_high int,
          votes_estimated boolean, effort jsonb, rank_base numeric, next_election_id uuid,
          next_filing_deadline date, pay_sort_cents bigint, pay_sort_basis text,
          term_pay_cents bigint, effective_hourly_cents bigint, pay_factor numeric,
          relevance_basis text, confidence_factor numeric, overall_base numeric,
          retention_only boolean)
        where o.id = v.id
          and (o.scale, o.pivot, o.term_factor, o.ease, o.ease_inputs, o.ease_confidence,
               o.entrenched, o.decided_in, o.votes_to_win, o.votes_low, o.votes_high,
               o.votes_estimated, o.effort, o.rank_base, o.next_election_id, o.next_filing_deadline,
               o.pay_sort_cents, o.pay_sort_basis, o.term_pay_cents, o.effective_hourly_cents,
               o.pay_factor, o.relevance_basis, o.confidence_factor, o.overall_base,
               o.retention_only)
              is distinct from
              (v.scale, v.pivot, v.term_factor, v.ease, v.ease_inputs, v.ease_confidence,
               v.entrenched, v.decided_in, v.votes_to_win, v.votes_low, v.votes_high,
               v.votes_estimated, v.effort, v.rank_base, v.next_election_id, v.next_filing_deadline,
               v.pay_sort_cents, v.pay_sort_basis, v.term_pay_cents, v.effective_hourly_cents,
               v.pay_factor, v.relevance_basis, v.confidence_factor, v.overall_base,
               v.retention_only)
        returning o.id`,
    'objects',
  );
  return updated.length;
}

// The zone whose date is the earliest anywhere: a filing that is still open somewhere is open on it.
const TODAY_ZONE = 'Pacific/Pago_Pago';

/** Takes the next `limit` offices off the list, in the caller's transaction. */
async function takeFromList(tx: Tx, limit: number): Promise<string[]> {
  // index: offices_to_score_pkey
  const rows = await tx.execute<{ id: string }>(
    sql`delete from offices_to_score q
        using (select office_id from offices_to_score order by office_id limit ${limit}) x
        where q.office_id = x.office_id
        returning q.office_id::text as id`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/** Whether the full pass has made the orders the office list opens with, of all levels, of each and the buckets. */
async function hasOpeningOrders(db: Db): Promise<boolean> {
  // index: office_opening_order_pkey; office_level_order_pkey; office_bucket_order_pkey
  const [row] = await db.execute<{ made: boolean }>(
    sql`select exists (select 1 from office_opening_order)
               and exists (select 1 from office_level_order)
               and exists (select 1 from office_bucket_order) as made`,
    'objects',
  );
  return row?.made === true;
}

/**
 * How far ahead a waiting full pass may start and still be left the list: past the wait for a busy
 * lock and a first retry, short of a second one.
 */
const FULL_PASS_SOON_SECONDS = 600;

/** Whether a full pass is queued, or waits to try again, and starts by then. */
async function fullPassWaits(db: Db): Promise<boolean> {
  const [row] = await db.execute<{ waits: boolean }>(
    sql`select exists (
          select 1 from pgboss.job j
          where j.name = 'score.offices' and j.state in ('created', 'retry')
            and j.data ->> 'scope' = 'all'
            and j.start_after <= now() + make_interval(secs => ${FULL_PASS_SOON_SECONDS}::int)) as waits`,
    'objects',
  );
  return row?.waits === true;
}

/** A J-score.offices definition that walks the offices `batchSize` at a time. */
export function createScoreOfficesJob(opts: { batchSize: number }): JobDefinition<'score.offices'> {
  return {
    name: 'score.offices',
    queue: QUEUE_OPTIONS['score.offices'].queue,
    work: QUEUE_OPTIONS['score.offices'].work,
    async handle(payload, ctx) {
      // Before the lock, so a pass that has nothing to do neither holds it nor waits for it. The first
      // pass of a new database is a full one and is never left to another.
      if (
        payload.scope === 'offices' &&
        (await hasOpeningOrders(ctx.db)) &&
        (await fullPassWaits(ctx.db))
      ) {
        ctx.log.info('score.offices.left_to_full_pass', { reason: payload.reason });
        return;
      }
      // One instant for every batch, so a run that crosses midnight scores one date.
      const now = ctx.now();
      const run = async (): Promise<RunCounts> => {
        // A database whose orders are not made yet does not wait for the night.
        const listed = payload.scope === 'offices' && (await hasOpeningOrders(ctx.db));
        const counts: RunCounts = {
          scope: listed ? 'offices' : 'all',
          offices: 0,
          updated: 0,
          snapshots: 0,
          batches: 0,
          ended: await retireEndedOffices(ctx.db, now),
        };
        // One read and one compile per run, under the lock and before the first batch (D-638):
        // every batch scores with this set, and the next run reads again.
        const votes = await loadActiveVotesModels(ctx.db, ctx.log);
        const votesModels = votes === null ? null : votes.models;
        let afterId: string | null = null;
        for (;;) {
          if (ctx.signal.aborted) {
            throw new RetryableJobError('shutdown');
          }
          const from: string | null = afterId;
          const done = await ctx.db.transaction(async (tx) => {
            const ids = listed ? await takeFromList(tx, opts.batchSize) : null;
            const batch = await loadScoringBatch(tx, {
              ...(ids === null ? { afterId: from, limit: opts.batchSize } : { ids }),
              now,
              votesModels,
            });
            if (batch.offices.length === 0) {
              // Listed offices that are retired by now are passed over.
              return { taken: ids?.length ?? 0, size: 0, lastId: null };
            }
            const records: Record<string, unknown>[] = [];
            for (const office of batch.offices) {
              const entry = batch.inputs.get(office.id);
              if (entry !== undefined) {
                records.push(scoreRecord(office.id, scoreOffice(entry.input, EASE_WEIGHTS, now)));
              }
            }
            counts.snapshots += await writeSnapshots(tx, snapshotsDue(batch, now));
            counts.updated += await writeScores(tx, records);
            await writeNextVotes(
              tx,
              [...batch.inputs].map(([officeId, { nextVoteOn }]) => ({
                officeId,
                voteOn: nextVoteOn,
              })),
            );
            // Those of an office that a writer without search_words added or brought back.
            const scored = batch.offices.map((office) => office.id);
            await addOfficeWords(tx, scored);
            if (ids === null) {
              // index: offices_to_score_pkey
              await tx.execute(
                sql`delete from offices_to_score where office_id = any(${sql.param(scored)}::uuid[])`,
              );
            }
            return {
              taken: ids?.length ?? scored.length,
              size: scored.length,
              lastId: scored.at(-1) ?? null,
            };
          });
          if (done.taken === 0) {
            break;
          }
          counts.offices += done.size;
          counts.batches += 1;
          await ctx.touch();
          afterId = done.lastId;
          if (done.taken < opts.batchSize) {
            break;
          }
        }
        if (listed) {
          return counts;
        }
        // What is left names offices that are retired or gone.
        // index: offices_to_score_pkey; offices_pkey
        await ctx.db.execute(
          sql`delete from offices_to_score q
              where not exists (select 1 from offices o
                                where o.id = q.office_id and o.retired_at is null)`,
        );
        await dropRetiredNextVotes(ctx.db);
        await refreshOfficePowerTops(ctx.db);
        await refreshOfficeOpeningOrder(ctx.db, localDateTimeIn(TODAY_ZONE, now).date);
        return counts;
      };
      const locked = await withCivicLock(ctx.db, run);
      if (!locked.ran) {
        // With its own key a waiting list never takes the one place of a full pass, nor the reverse.
        await deferForCivicLock(
          ctx,
          'score.offices',
          payload,
          payload.scope === 'offices' ? { singletonKey: SCORE_LIST_KEY } : {},
        );
        return;
      }
      // A null id is a send the stately queue refused: a pre-warm is already queued and will run
      // on these scores.
      const queued = await ctx.enqueue('tiles.prewarm', { reason: 'score' });
      ctx.log.info('score.offices.done', {
        reason: payload.reason,
        scope: locked.value.scope,
        offices: locked.value.offices,
        updated: locked.value.updated,
        snapshots: locked.value.snapshots,
        batches: locked.value.batches,
        ended: locked.value.ended,
        prewarm: queued !== null,
      });
    },
  };
}

export const scoreOffices: JobDefinition<'score.offices'> = createScoreOfficesJob({
  batchSize: SCORE_BATCH_SIZE,
});
