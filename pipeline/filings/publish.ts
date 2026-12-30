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
import { loadSeasonFilings } from '../lib/data-files.ts';
import type { SeasonFilingEntry } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  OverdueSourceAlertSchema,
  readDailyDuePlan,
  reconcileDailyDuePlan,
  writeDailyDuePlan,
} from './due-plan.ts';
import type { OverdueSourceAlert } from './due-plan.ts';
import type { OfficeCoverageRecord } from './office-coverage.ts';
import type {
  FanOutWatchedPagesResult,
  PerRaceExtractionWorkItem,
  WatchedSiteScopeBinding,
} from './registration-events.ts';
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
import {
  DEFAULT_READER_REVISION,
  buildSourceScopeObligation,
  readRunScopeReceipts,
  readStoredBodyRecord,
  reconcileScopeReceipts,
} from './scope-receipts.ts';
import type {
  ScopeObligationRecord,
  ScopeReconciliationResult,
  StoredBodyRecord,
} from './scope-receipts.ts';
import {
  expectationFromSeasonEntry,
  findAuthorityScopedCalendarGaps,
  runOrderedWatchedChangesFanOut,
  runSeasonWatchChecks,
} from './season-watch.ts';
import type {
  AuthorityCalendarContest,
  AuthoritySeasonCalendarGap,
  SeasonWatchRunReceipt,
} from './season-watch.ts';
import { markSlotsCompleted, readSlotLedger, writeSlotLedger } from './slot-seeder.ts';
import { readAttempts, readPublished, readSourceSnapshot, writeAttempts } from './state-files.ts';
import type { AttemptsFile } from './state-files.ts';
import { REGISTRATION_PAGE_KINDS } from './watched.ts';
import type { RegistrationPageChange } from './watched.ts';
import type { ZoneResolver } from './windows.ts';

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
  /** Optional override for watched registration pages (defaults to midnight-spanning `runOrderedWatchedChangesFanOut`). */
  readonly watched?: (ctx: RunContext, since: string) => Promise<RegistrationPageChange[]>;
  /** Local-only sources excluded from automatic overdue retry eligibility. */
  readonly localOnly?: ReadonlySet<string>;
  /** Office coverage records used when fanning out ordered watched page changes per race. */
  readonly coverageRecords?: readonly OfficeCoverageRecord[];
  readonly siteScopes?: readonly WatchedSiteScopeBinding[];
  readonly existingWork?: readonly PerRaceExtractionWorkItem[];
  /** Optional season filing entries override for `runSeasonWatchChecks` and calendar gap checks. */
  readonly seasonEntries?: readonly SeasonFilingEntry[];
  readonly zoneOf?: ZoneResolver;
  /** Optional modeled calendar contests for authority-scoped `findAuthorityScopedCalendarGaps`. */
  readonly calendarContests?: readonly AuthorityCalendarContest[];
  /** Reader revision bound into scope receipt reconciliation (defaults to `reader-v1`). */
  readonly readerRevision?: string;
};

export type PublishRunResult = {
  readonly publication: Publication;
  readonly report: FilingsReport;
  readonly exitCode: 0 | 1;
  readonly seasonWatch?: SeasonWatchRunReceipt | null;
  readonly calendarGaps?: readonly AuthoritySeasonCalendarGap[];
  readonly orderedWatchedFanOut?: FanOutWatchedPagesResult | null;
  readonly scopeReconciliation?: ScopeReconciliationResult;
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
  let orderedWatchedFanOut: FanOutWatchedPagesResult | null = null;
  try {
    if (deps.watched !== undefined) {
      pages = await deps.watched(ctx, ctx.today);
    } else {
      const ordered = await runOrderedWatchedChangesFanOut(ctx, {
        coverageRecords: deps.coverageRecords ?? [],
        ...(deps.siteScopes !== undefined ? { siteScopes: deps.siteScopes } : {}),
        ...(deps.existingWork !== undefined ? { existingWork: deps.existingWork } : {}),
      });
      orderedWatchedFanOut = ordered.fanOut;
      const publicByKey = new Map<string, RegistrationPageChange>();
      for (const pointer of ordered.orderedPointers) {
        if (
          (pointer.event_kind !== 'changed' && pointer.event_kind !== 'gone') ||
          !REGISTRATION_PAGE_KINDS.has(pointer.page_kind)
        ) {
          continue;
        }
        const key = `${pointer.state}|${pointer.site_key}|${pointer.page_kind}|${pointer.host}|${pointer.event_kind}|${pointer.day}`;
        if (!publicByKey.has(key)) {
          publicByKey.set(key, {
            state: pointer.state,
            site_key: pointer.site_key,
            category: pointer.category,
            page_kind: pointer.page_kind,
            host: pointer.host,
            kind: pointer.event_kind,
            day: pointer.day,
            observed_at: pointer.observed_at,
          });
        }
      }
      pages = [...publicByKey.values()].sort(
        (a, b) =>
          byteOrder(a.state, b.state) ||
          byteOrder(a.day, b.day) ||
          byteOrder(a.host, b.host) ||
          byteOrder(a.site_key, b.site_key) ||
          byteOrder(a.page_kind, b.page_kind) ||
          byteOrder(a.kind, b.kind),
      );
      ctx.log.info('filings.watched_fan_out', {
        runId,
        pointers: ordered.orderedPointers.length,
        addedWork: ordered.fanOut.counts.addedWork,
        addedReviews: ordered.fanOut.counts.addedReviews,
        unresolvedHostReports: ordered.fanOut.counts.unresolvedHostReports,
      });
    }
  } catch (error) {
    // The watched pages are reported only; their absence never stops a publication.
    ctx.log.warn('filings.watched_unread', {
      errorClass: error instanceof Error ? error.name.slice(0, 100) : 'UnknownError',
    });
  }

  let seasonWatch: SeasonWatchRunReceipt | null = null;
  let calendarGaps: AuthoritySeasonCalendarGap[] = [];
  try {
    seasonWatch = await runSeasonWatchChecks(ctx, {
      ...(deps.seasonEntries !== undefined ? { entries: deps.seasonEntries } : {}),
      ...(deps.zoneOf !== undefined ? { zoneOf: deps.zoneOf } : {}),
    });
    if (deps.calendarContests !== undefined) {
      const entriesForGaps = deps.seasonEntries ?? (await loadSeasonFilings());
      calendarGaps = findAuthorityScopedCalendarGaps(
        entriesForGaps.map((entry) => expectationFromSeasonEntry(entry)),
        deps.calendarContests,
      );
      if (calendarGaps.length > 0) {
        ctx.log.warn('filings.season_calendar_gaps', {
          runId,
          gaps: calendarGaps.length,
        });
      }
    }
  } catch (error) {
    ctx.log.warn('filings.season_watch_unread', {
      errorClass: error instanceof Error ? error.name.slice(0, 100) : 'UnknownError',
    });
  }

  const readerRevision = deps.readerRevision ?? DEFAULT_READER_REVISION;
  const persistedScopeReceipts = await readRunScopeReceipts(ctx.bucket, runId);
  const scopeReceiptsBySource = new Map<string, typeof persistedScopeReceipts>();
  for (const receipt of persistedScopeReceipts) {
    const list = scopeReceiptsBySource.get(receipt.source) ?? [];
    list.push(receipt);
    scopeReceiptsBySource.set(receipt.source, list);
  }
  const scopeObligations: ScopeObligationRecord[] = [];
  const storedBodies = new Map<string, StoredBodyRecord>();
  for (const entry of attempted) {
    const sourceReceipts = scopeReceiptsBySource.get(entry.source) ?? [];
    const bodyRec = await readStoredBodyRecord(ctx.bucket, entry.source);
    if (bodyRec !== null) {
      storedBodies.set(bodyRec.bodySha256, bodyRec);
    }
    const baseObligation =
      sourceReceipts[0]?.coverageManifest[0]?.obligation ??
      bodyRec?.coverageManifest[0]?.obligation;
    if (baseObligation !== undefined) {
      scopeObligations.push({
        source: entry.source,
        obligation: { ...baseObligation, revision: readerRevision },
        requiredReaderRevision: readerRevision,
      });
    } else {
      scopeObligations.push(
        buildSourceScopeObligation({
          state: entry.state,
          source: entry.source,
          jurisdictionKey: null,
          expectedPublicationDay: ctx.today,
          track: 'daily',
          revision: readerRevision,
        }),
      );
    }
  }
  const scopeReconciliation = reconcileScopeReceipts({
    obligations: scopeObligations,
    receipts: persistedScopeReceipts,
    storedBodies,
  });
  if (scopeObligations.length > 0) {
    ctx.log.info('filings.scope_reconciliation', {
      runId,
      closed: scopeReconciliation.closed.length,
      open: scopeReconciliation.open.length,
      reparseRequired: scopeReconciliation.reparseRequired.length,
    });
  }

  if (!ctx.bucket.dryRun) {
    const slotLedger = await readSlotLedger(ctx.bucket);
    if (slotLedger !== null) {
      const closedSources = new Set<string>(scopeReconciliation.closed.map((item) => item.source));
      const completedSlotKeys = new Set<string>(
        slotLedger.slots
          .filter(
            (slot) =>
              (slot.status === 'delivered' || slot.status === 'pending') &&
              closedSources.has(slot.source),
          )
          .map((slot) => slot.slot_key),
      );
      if (completedSlotKeys.size > 0) {
        const updatedLedger = markSlotsCompleted(slotLedger, completedSlotKeys, ctx.now);
        await writeSlotLedger(ctx.bucket, updatedLedger);
      }
    }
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
    seasonWatch,
    calendarGaps,
    orderedWatchedFanOut,
    scopeReconciliation,
  };
}
