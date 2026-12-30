import { dataDigestFacts, listScheduleRuns, newestSnapshot, readDataEngine } from '@citizenrun/db';
import type { DataEngine, DataOpsRunRow, DigestBlocker } from '@citizenrun/db';
import { CronFieldError, nextCronFire } from '@citizenrun/shared';
import type { OpsSnapshot } from '@citizenrun/shared';
import type { JobContext } from '../../context.ts';
import { DATA_DIGEST_LINES } from '../../lib/email/ops-alert.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import { engineValues } from './engine-line.ts';

// J-data-ops.digest: the week's data collection in one ops alert to every admin address (D-986):
// failed and missed runs, new and cleared blockers, files received and the owner's items. Values
// hold workflow and job names, states, blocker titles, dates, counts and the Data page's link.

/** The digest covers the days since this many days before the run. */
export const DIGEST_WINDOW_DAYS = 7;
/** One digest a week, whatever the schedule's catch-up does. */
export const DIGEST_THROTTLE_SECONDS = 6 * 86_400; // J-ops.alert: data_digest
/** A line longer than this is cut, ending in an ellipsis. */
export const DIGEST_LINE_MAX = 100;
/** A fire time counts as missed this long after the job's timeout (E-ADM-62). */
export const MISSED_GRACE_MS = 30 * 60_000;
/** GitHub Actions' own limit for a job that sets no timeout, in minutes. */
export const DEFAULT_TIMEOUT_MINUTES = 360;

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
// The fire times of one cron in a week, at most: one a minute.
const FIRES_PER_CRON_MAX = DIGEST_WINDOW_DAYS * 24 * 60;

function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** `text`, cut to DIGEST_LINE_MAX characters with an ellipsis when longer. */
export function digestLine(text: string): string {
  return text.length <= DIGEST_LINE_MAX ? text : `${text.slice(0, DIGEST_LINE_MAX - 1)}…`;
}

function blockerLine(blocker: DigestBlocker): string {
  return digestLine(`${blocker.state ?? 'US'} · ${blocker.title}`);
}

type JobEvent = { at: number; workflow: string; job: string; word: string };

function jobLine(event: JobEvent): string {
  return digestLine(
    `${event.workflow} · ${event.job}: ${event.word} ${utcDay(new Date(event.at))}`,
  );
}

// One event per failed or partial run: the records of one GitHub run (its matrix shards) share
// a run id; the run failed when any of them did.
function failedRuns(runs: readonly DataOpsRunRow[]): JobEvent[] {
  const byRun = new Map<string, JobEvent>();
  for (const run of runs) {
    if (run.outcome !== 'failure' && run.outcome !== 'partial') {
      continue;
    }
    const workflow = run.workflow ?? run.trigger;
    const job = run.job ?? run.command;
    const key = JSON.stringify([workflow, job, run.runId]);
    const at = run.startedAt.getTime();
    const seen = byRun.get(key);
    const word = run.outcome === 'failure' || seen?.word === 'failure' ? 'failure' : 'partial';
    byRun.set(key, { workflow, job, word, at: Math.min(at, seen?.at ?? at) });
  }
  return [...byRun.values()];
}

// Each scheduled fire time from `since` whose job left no record between the fire and its
// timeout plus the grace, once that bound has passed (E-ADM-62's rule).
function missedFires(
  schedules: OpsSnapshot['schedules'],
  runs: readonly DataOpsRunRow[],
  since: Date,
  now: Date,
): JobEvent[] {
  const missed: JobEvent[] = [];
  for (const entry of schedules) {
    const bound = (entry.timeout_minutes ?? DEFAULT_TIMEOUT_MINUTES) * MINUTE_MS + MISSED_GRACE_MS;
    const starts = runs
      .filter((run) => run.workflow === entry.workflow && run.job === entry.job)
      .map((run) => run.startedAt.getTime());
    for (const cron of entry.crons) {
      let after = new Date(since.getTime() - MINUTE_MS);
      for (let count = 0; count < FIRES_PER_CRON_MAX; count += 1) {
        let fire: Date | null;
        try {
          fire = nextCronFire(cron, after);
        } catch (error) {
          if (error instanceof CronFieldError) {
            break;
          }
          throw error;
        }
        if (fire === null || fire.getTime() + bound > now.getTime()) {
          break;
        }
        const from = fire.getTime();
        if (!starts.some((start) => start >= from && start <= from + bound)) {
          missed.push({ at: from, workflow: entry.workflow, job: entry.job, word: 'missed' });
        }
        after = fire;
      }
    }
  }
  return missed;
}

// What did not run since the engine was turned off, or before it was turned on again, was not missed.
const isMissed = (event: JobEvent, engine: DataEngine): boolean =>
  engine.on === event.at >= engine.changedAt.getTime();

function numbered(prefix: string, lines: readonly string[]): Record<string, string> {
  const values: Record<string, string> = {};
  lines.slice(0, DATA_DIGEST_LINES).forEach((line, index) => {
    values[`${prefix}${String(index + 1)}`] = line;
  });
  return values;
}

async function digest(ctx: JobContext): Promise<void> {
  const now = ctx.now();
  const since = new Date(now.getTime() - DIGEST_WINDOW_DAYS * DAY_MS);
  const snapshot = await newestSnapshot(ctx.db);
  const runs = await listScheduleRuns(ctx.db, since);
  const engine = await readDataEngine(ctx.db);
  const facts = await dataDigestFacts(ctx.db, since, DATA_DIGEST_LINES);

  // Missed fires count only once scheduled runs report at all (E-ADM-62's `scheduledRunsSeen`);
  // until then the pipeline runs by hand.
  const scheduledRunsSeen = runs.some((run) => run.trigger === 'schedule');
  const events = [
    ...failedRuns(runs),
    ...(scheduledRunsSeen && snapshot !== null
      ? missedFires(snapshot.body.schedules, runs, since, now).filter((event) =>
          isMissed(event, engine),
        )
      : []),
  ].sort((left, right) => right.at - left.at);

  // Saves received: those the newest snapshot's index stored in the week, and uploads copied
  // since then that it does not hold yet.
  const received = new Set<string>();
  for (const save of snapshot?.body.owner_saves?.saves ?? []) {
    if (Date.parse(save.saved_at) >= since.getTime()) {
      received.add(save.save_id);
    }
  }
  for (const id of facts.uploadsCopied) {
    received.add(`u-${id}`);
  }

  const values = {
    ...engineValues(engine),
    since: utcDay(since),
    failures: events.length,
    newBlockers: facts.newBlockers.total,
    cleared: facts.cleared.total,
    received: received.size,
    ownerOpen: facts.owner.open,
    ownerEmailed: facts.owner.emailed,
    ownerReceived: facts.owner.received,
    ...numbered('failure', events.map(jobLine)),
    ...numbered('newBlocker', facts.newBlockers.rows.map(blockerLine)),
    ...numbered('cleared', facts.cleared.rows.map(blockerLine)),
    ...numbered('owner', facts.owner.rows.map(blockerLine)),
    link: `${ctx.env.ADMIN_URL}/admin/data`,
  };
  // Sent every week, an empty one too; a throttled send returns null, which is success.
  const jobId = await ctx.enqueue(
    'ops.alert',
    { kind: 'data_digest', values },
    { throttle: { seconds: DIGEST_THROTTLE_SECONDS, key: 'data_digest' } },
  );
  ctx.log.info('data_ops.digest.done', {
    queued: jobId !== null,
    failures: values.failures,
    newBlockers: values.newBlockers,
    cleared: values.cleared,
    received: values.received,
    ownerOpen: values.ownerOpen,
    ownerEmailed: values.ownerEmailed,
    ownerReceived: values.ownerReceived,
  });
}

/** J-data-ops.digest: builds the week's values from the tables and enqueues one `data_digest` alert. */
export const dataOpsDigest: JobDefinition<'data-ops.digest'> = {
  name: 'data-ops.digest',
  queue: QUEUE_OPTIONS['data-ops.digest'].queue,
  work: QUEUE_OPTIONS['data-ops.digest'].work,
  async handle(_payload, ctx) {
    await digest(ctx);
  },
};
