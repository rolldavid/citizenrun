// `filings publish --run <id>` (PIPE-wf-filings): the one publication of a filings run. Every state job of the
// run wrote its stage outputs and its record under `pipeline-state/filings/runs/<run id>/` with
// `--no-publish`; this reads them all, takes each attempted source whose rows differ from its last
// published snapshot, and publishes one filings-only bundle (B-filings-bundle), so J-filings.poll
// never meets two bundles of one run. Then it writes the run's report under `reports/filings/`.
// No line logs a row value, a name, a key or a URL (D-116).
import {
  BUNDLE_SCHEMA_REVISION,
  IsoInstantSchema,
  SlugSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  OverdueSourceAlertSchema,
  readDailyDuePlan,
  reconcileDailyDuePlan,
  writeDailyDuePlan,
} from './due-plan.ts';
import type { OverdueSourceAlert } from './due-plan.ts';
import {
  NATIONAL_ROW_STATES,
  NATIONAL_STATE,
  NationalChecksSchema,
  changedSincePublication,
  publishSources,
  readRunPlan,
  readRunRecords,
} from './run.ts';
import type { Publication, RunStateRecord } from './run.ts';
import { readAttempts, readPublished, readSourceSnapshot, writeAttempts } from './state-files.ts';
import type { AttemptsFile } from './state-files.ts';
import { watchedRegistrationChanges } from './watched.ts';
import type { RegistrationPageChange } from './watched.ts';

const count = z.int().min(0);
const RunIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

/** `reports/filings/<YYYY-MM-DD>/<run id>.json`. */
export function filingsReportKey(day: string, runId: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new RangeError('not a date');
  }
  return `reports/filings/${day}/${RunIdSchema.parse(runId)}.json`;
}

/** The prefix of every filings run report. */
export const FILINGS_REPORTS_PREFIX = 'reports/filings/';

/** The report of one filings run (PIPE-bucket-layout): counts, source ids and hosts only. */
export const FilingsReportSchema = z.strictObject({
  version: z.literal(1),
  run_id: RunIdSchema,
  generated_at: IsoInstantSchema,
  publication: z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('published'), version: z.string().max(40) }),
    z.strictObject({ status: z.literal('none') }),
    z.strictObject({ status: z.literal('deferred') }),
    z.strictObject({ status: z.literal('unreadable') }),
    z.strictObject({ status: z.literal('refused'), reason: z.string().max(40) }),
  ]),
  sources: z.array(
    z.strictObject({
      source: SlugSchema,
      state: StateCodeSchema,
      outcome: z.enum(['full', 'partial', 'not_modified', 'none']),
      reason: z.string().max(40).nullable(),
      rows: count,
      new_keys: count,
      /** True when its rows differ from its last published snapshot and it went into this run's bundle. */
      published: z.boolean(),
      /** The source's change: its `Last-Modified`, else the fetch that found the new body. */
      changed_at: IsoInstantSchema.nullable(),
      /** Seconds from `changed_at` to the publication; null when not published. */
      latency_seconds: count.nullable(),
    }),
  ),
  /** New keys per source (`first-seen`). */
  new_keys: z.record(SlugSchema, count),
  registration_list_changed: z.array(
    z.strictObject({ state: StateCodeSchema, source: SlugSchema }),
  ),
  registration_page_changed: z.array(
    z.strictObject({
      state: StateCodeSchema,
      site_key: z.string().max(200),
      category: z.string().max(60),
      page_kind: z.string().max(60),
      host: z.string().max(253),
      kind: z.enum(['changed', 'gone']),
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
  ),
  /** The national sources' checks when they ran this run; the OpenFEC check reads `skipped` without a key. */
  national: NationalChecksSchema.nullable(),
  /** Per-source overdue/incomplete alerts for planned due sources without a comparable read. */
  overdue_alerts: z.array(OverdueSourceAlertSchema).optional(),
});
export type FilingsReport = z.infer<typeof FilingsReportSchema>;

export type PublishRunDeps = {
  /** BUNDLE_SCHEMA_REVISION; only tests set it. */
  readonly writerRevision?: number;
  /** The watched registration pages' changes since a UTC day (`watchedRegistrationChanges` by default). */
  readonly watched?: (ctx: RunContext, since: string) => Promise<RegistrationPageChange[]>;
  /** Local-only sources excluded from automatic overdue retry eligibility. */
  readonly localOnly?: ReadonlySet<string>;
};

export type PublishRunResult = {
  readonly publication: Publication;
  readonly report: FilingsReport;
  readonly exitCode: 0 | 1;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** An HTTP date (`Last-Modified`) as an ISO instant, or null when it does not read. */
export function httpDateInstant(value: string | null): string | null {
  if (value === null) return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/**
 * Puts back into attempts.json each attempt of the run that a concurrent write of another job of
 * the run lost: an entry older than the run's, or none. Writes nothing when none is missing.
 */
export async function mergeRunAttempts(
  bucket: DataBucket,
  records: readonly RunStateRecord[],
): Promise<number> {
  const attempts: AttemptsFile = { ...(await readAttempts(bucket)) };
  let merged = 0;
  for (const record of records) {
    for (const entry of record.sources) {
      const current = attempts[entry.source];
      if (current === undefined || current.attempted_at < entry.attempted_at) {
        attempts[entry.source] = {
          state: entry.state,
          attempted_at: entry.attempted_at,
          outcome: entry.outcome,
        };
        merged += 1;
      }
    }
  }
  if (merged > 0) {
    await writeAttempts(bucket, attempts);
  }
  return merged;
}

/**
 * Reads the run's records, publishes one filings-only bundle with every attempted source (`full`
 * or not modified) whose rows differ from its last published snapshot, and writes the report.
 * A `full` source whose files do not read back is a defect: nothing is published (`unreadable`).
 * A dry run writes nothing.
 */
export async function publishRun(
  ctx: RunContext,
  runId: string,
  deps: PublishRunDeps = {},
): Promise<PublishRunResult> {
  const records = await readRunRecords(ctx.bucket, runId);
  if (!ctx.bucket.dryRun) {
    await mergeRunAttempts(ctx.bucket, records);
  }
  const published = await readPublished(ctx.bucket);
  const attempted = records
    .flatMap((record) => record.sources)
    .sort((a, b) => byteOrder(a.source, b.source) || byteOrder(a.state, b.state));
  const { toPublish, unreadable } = await changedSincePublication(ctx, attempted);
  const publication: Publication = unreadable
    ? { status: 'unreadable' }
    : ctx.bucket.dryRun
      ? { status: 'none' }
      : await publishSources(ctx, toPublish, deps.writerRevision ?? BUNDLE_SCHEMA_REVISION);

  const after = publication.status === 'published' ? await readPublished(ctx.bucket) : published;
  const publishedIds = new Set(
    publication.status === 'published' ? toPublish.map((read) => read.source) : [],
  );
  const readById = new Map(toPublish.map((read) => [read.source, read]));
  const sources = attempted.map((entry) => {
    const read = readById.get(entry.source);
    const snapshot = read?.parts[0]?.snapshot;
    const changedAt =
      snapshot === undefined
        ? null
        : (httpDateInstant(snapshot.last_modified) ?? snapshot.fetched_at);
    const publishedAt = after[entry.source]?.published_at ?? null;
    const isPublished = publishedIds.has(entry.source);
    return {
      source: entry.source,
      state: entry.state,
      outcome: entry.outcome,
      reason: entry.reason,
      rows: entry.rows,
      new_keys: entry.new_keys,
      published: isPublished,
      changed_at: isPublished ? changedAt : null,
      latency_seconds:
        isPublished && changedAt !== null && publishedAt !== null
          ? Math.max(0, Math.round((Date.parse(publishedAt) - Date.parse(changedAt)) / 1000))
          : null,
    };
  });

  let pages: RegistrationPageChange[] = [];
  try {
    pages = await (deps.watched ?? watchedRegistrationChanges)(ctx, ctx.today);
  } catch (error) {
    // The watched pages are reported only; their absence never stops a publication.
    ctx.log.warn('filings.watched_unread', {
      errorClass: error instanceof Error ? error.name.slice(0, 100) : 'UnknownError',
    });
  }
  const national = records.find((record) => record.state === NATIONAL_STATE)?.checks ?? null;
  const newKeys: Record<string, number> = {};
  for (const entry of attempted) {
    newKeys[entry.source] = (newKeys[entry.source] ?? 0) + entry.new_keys;
  }

  let overdueAlerts: readonly OverdueSourceAlert[] = [];
  const dailyPlan = await readDailyDuePlan(ctx.bucket, ctx.today);
  if (dailyPlan !== null) {
    const runPlan = await readRunPlan(ctx.bucket, runId);
    const plannedSources =
      runPlan === null
        ? null
        : new Set([
            ...Object.values(runPlan.sources).flat(),
            ...Object.values(runPlan.snapshot_sources).flat(),
          ]);
    const preservedEvidenceBySource = new Map<string, string | null>();
    for (const entry of dailyPlan.entries) {
      if (entry.kind !== 'adapter') continue;
      let snap = null;
      if (entry.state === NATIONAL_STATE) {
        for (const rowState of NATIONAL_ROW_STATES) {
          snap = await readSourceSnapshot(ctx.bucket, rowState, entry.identity.source);
          if (snap !== null) break;
        }
      } else {
        snap = await readSourceSnapshot(ctx.bucket, entry.state, entry.identity.source);
      }
      preservedEvidenceBySource.set(entry.identity.source, snap?.fetched_at ?? null);
    }
    const reconciled = reconcileDailyDuePlan({
      dailyPlan,
      runId,
      plannedSources,
      receipts: attempted,
      now: ctx.now,
      preservedEvidenceBySource,
      ...(deps.localOnly === undefined ? {} : { localOnly: deps.localOnly }),
    });
    overdueAlerts = reconciled.alerts;
    if (!ctx.bucket.dryRun) {
      await writeDailyDuePlan(ctx.bucket, reconciled.updatedPlan);
    }
    for (const alert of overdueAlerts) {
      ctx.log.warn('filings.source_overdue_alert', {
        runId,
        source: alert.identity.source,
        state: alert.state,
        issuer: alert.identity.issuer,
        scope: alert.identity.scope,
        expectedPublicationDay: alert.identity.expected_publication_day,
        track: alert.identity.track,
        alertStatus: alert.alert_status,
        reason: alert.reason,
        preservedEvidenceAt: alert.preserved_evidence_at,
        evidenceAgeHours: alert.evidence_age_hours,
        retryEligible: alert.retry_eligible,
        publicationStatus: publication.status,
      });
    }
  }

  const report = FilingsReportSchema.parse({
    version: 1,
    run_id: runId,
    generated_at: new Date().toISOString(),
    publication:
      publication.status === 'published'
        ? { status: 'published', version: publication.version }
        : publication.status === 'refused'
          ? { status: 'refused', reason: publication.reason }
          : { status: publication.status },
    sources,
    new_keys: newKeys,
    registration_list_changed: records
      .flatMap((record) =>
        record.registration_list_changed.map((source) => ({ state: record.state, source })),
      )
      .sort((a, b) => byteOrder(a.state, b.state) || byteOrder(a.source, b.source)),
    registration_page_changed: pages.map((page) => ({
      state: page.state,
      site_key: page.site_key,
      category: page.category,
      page_kind: page.page_kind,
      host: page.host,
      kind: page.kind,
      day: page.day,
    })),
    national,
    ...(overdueAlerts.length > 0 ? { overdue_alerts: [...overdueAlerts] } : {}),
  });
  if (!ctx.bucket.dryRun) {
    await ctx.bucket.putJson(filingsReportKey(ctx.today, runId), report, FilingsReportSchema);
  }
  ctx.log.info('filings.publish_run', {
    runId,
    states: records.length,
    attempted: attempted.length,
    published: publishedIds.size,
    status: publication.status,
    newKeys: Object.values(newKeys).reduce((a, b) => a + b, 0),
    listsChanged: report.registration_list_changed.length,
    pagesChanged: report.registration_page_changed.length,
  });
  return {
    publication,
    report,
    exitCode: publication.status === 'refused' || publication.status === 'unreadable' ? 1 : 0,
  };
}
