import { civicId } from '@citizenrun/shared';
import { KindBundleStatsSchema } from '@citizenrun/shared/kinds';
import type { KindBundleStats, KindManifest } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { BundleManifestTooLargeError } from './errors.ts';
import type { LoadOptions } from './load.ts';
import { resolvePersonKeys } from './load-money-resolve.ts';
import { applyRecordResolutions, countOrphanedRecordHolds } from './load-records-after.ts';
import { loadRecordsExecutive, loadRecordsExecutiveLabels } from './load-records-executive.ts';
import {
  checkRecordReferences,
  skipPendingRecordRows,
  stagedRecordPersonKeys,
} from './load-records-resolve.ts';
import {
  checkRecordsManifest,
  chooseRecordsParts,
  deleteRecordsStaging,
  fileKey,
  recordsFailureDetail,
  stageRecordsFiles,
  stagedRowCounts,
} from './load-records-stage.ts';
import { loadRecordsService, recordsServiceParts } from './load-records-service.ts';
import { applyRecordsUpsert } from './load-records-upsert.ts';
import { recordsGate10, runRecordsGates } from './records-gates.ts';
import { runRecordsAssertions } from './records-asserts.ts';
import type { KindBundleReader } from './reader.ts';

// loadRecordsBundle of PIPE-records-loader: the ten steps of the records loader, in order. Every
// rejection and hold goes through finish(), which writes the bundle row and clears this bundle's
// staging. Steps 7 to 10 run in one transaction with no bucket call inside it. The core never
// takes the civic lock (J-records.load does) and never logs.

export type RecordsLoadOptions = Omit<LoadOptions, 'media'>; // media is unused
export type RecordsLoadResult = {
  readonly status: 'loaded' | 'rejected' | 'held';
  readonly stats: KindBundleStats;
  /** Resolutions that changed nothing, for the job's log line. */
  readonly ignored: { readonly overrideResolutions: number; readonly reportResolutions: number };
};

type GateEntry = KindBundleStats['gates'][number];

const NO_IGNORED = { overrideResolutions: 0, reportResolutions: 0 } as const;

/** A statement of the receipts rule returned rows: the transaction rolls back and the bundle is rejected with `gate`. */
class RecordsAssertionError extends Error {
  override readonly name = 'RecordsAssertionError';
  readonly gate: string;
  readonly detail: string;

  constructor(gate: string, detail: string) {
    super(`The live record rows fail ${gate}.`);
    this.gate = gate;
    this.detail = detail;
  }
}

/** The name of the foreign key a database error reports as violated (23503), looking through wrapped causes. */
function foreignKeyViolation(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    const code = 'code' in current ? current.code : undefined;
    if (code === '23503') {
      const constraint = 'constraint' in current ? current.constraint : undefined;
      return typeof constraint === 'string' ? constraint : 'a foreign key';
    }
    current = 'cause' in current ? current.cause : undefined;
  }
  return null;
}

function isInvalidManifest(error: unknown): boolean {
  return (
    error instanceof SyntaxError ||
    error instanceof BundleManifestTooLargeError ||
    (error instanceof Error && error.name === 'ZodError')
  );
}

/** The stats of a records load: 02's keys with the geometry, two-source and match keys null, and no notices. */
function baseStats(manifest: KindManifest | null): KindBundleStats {
  const datasets: KindBundleStats['datasets'] = {};
  for (const [name, dataset] of Object.entries(manifest?.datasets ?? {})) {
    datasets[name] = { edition: dataset.edition, downloaded_on: dataset.downloaded_on };
  }
  return {
    schema_version: manifest?.schema_version ?? null,
    geometry_version: null,
    counts: {},
    gates: [],
    holds: [],
    datasets,
    two_source_fields: null,
    notices: { deadline_changed: 0, new_candidacies: 0 },
    matched_at: null,
    match: null,
    files: null,
    parts_loaded: null,
    pending_filings: null,
    race_downgrades: null,
    overrides_retired: null,
    report_resolutions: null,
    holds_orphaned: null,
  };
}

/** Writes a rejected or held bundle row with its stats, clears its staging and returns. */
async function finish(
  db: Db,
  bundleId: string,
  status: 'rejected' | 'held',
  stats: KindBundleStats,
): Promise<RecordsLoadResult> {
  const checked = KindBundleStatsSchema.parse(stats);
  await db.execute(
    sql`update data_bundles set status = ${status}, stats = ${JSON.stringify(checked)}::jsonb
        where id = ${bundleId}::uuid`,
  );
  await deleteRecordsStaging(db, bundleId);
  return { status, stats: checked, ignored: NO_IGNORED };
}

const passed = (name: string, detail: string | null = null): GateEntry => ({
  name,
  passed: true,
  detail,
});
const failed = (name: string, detail: string): GateEntry => ({ name, passed: false, detail });

/** PIPE-records-loader: stages, gates and loads one records bundle. */
export async function loadRecordsBundle(
  db: Db,
  reader: KindBundleReader,
  manifestPath: string,
  opts: RecordsLoadOptions,
): Promise<RecordsLoadResult> {
  const { bundleId } = opts;

  // 1. Manifest.
  let manifest: KindManifest;
  try {
    manifest = await reader.readKindManifest(manifestPath);
  } catch (error) {
    if (!isInvalidManifest(error)) {
      throw error;
    }
    return finish(db, bundleId, 'rejected', {
      ...baseStats(null),
      gates: [failed('schema_valid', 'manifest')],
    });
  }
  const stats = baseStats(manifest);
  const gates: GateEntry[] = [];
  const reject = (entries: readonly GateEntry[], extra: Partial<KindBundleStats> = {}) =>
    finish(db, bundleId, 'rejected', { ...stats, ...extra, gates: [...gates, ...entries] });

  const rejection = checkRecordsManifest(manifest);
  if (rejection?.gate === 'schema_valid' && rejection.detail === 'manifest kind') {
    return reject([failed(rejection.gate, rejection.detail)]);
  }
  if (rejection?.gate === 'schema_compatible') {
    return reject([failed(rejection.gate, rejection.detail)]);
  }
  gates.push(passed('schema_compatible'));
  if (rejection !== null) {
    return reject([failed(rejection.gate, rejection.detail)]);
  }
  gates.push(passed('pipeline_checks'));

  // 2. Choose parts; 3. stage.
  const choice = await chooseRecordsParts(db, manifest);
  const report = await stageRecordsFiles(db, reader, choice, bundleId);
  const schemaGate =
    report.schemaFailureTotal === 0
      ? passed('schema_valid')
      : failed(
          'schema_valid',
          recordsFailureDetail(report.schemaFailureTotal, report.schemaFailures),
        );
  if (report.checksumFailures.length > 0) {
    return reject([failed('checksums', report.checksumFailures.join(', ')), schemaGate]);
  }
  gates.push(passed('checksums'));
  if (!schemaGate.passed) {
    return reject([schemaGate]);
  }
  gates.push(schemaGate);

  // 4. Resolve.
  const persons = await resolvePersonKeys(db, await stagedRecordPersonKeys(db, bundleId));
  const pending = await skipPendingRecordRows(db, bundleId, persons.pending);
  const effective = { bundleId, persons: persons.resolved, stagedParts: choice.stagedParts };
  const references = await checkRecordReferences(db, effective, persons);
  if (references.total > 0) {
    return reject(
      [failed('references', recordsFailureDetail(references.total, references.failures))],
      { pending_filings: pending.rows },
    );
  }
  gates.push(passed('references'));

  // 5. Gates: every one runs, so the admin sees every problem.
  const context = { db, manifest, now: opts.now, reader, ...effective };
  for (const result of await runRecordsGates(context)) {
    gates.push({ name: result.name, passed: result.passed, detail: result.detail });
  }
  if (gates.some((gate) => !gate.passed)) {
    return reject([], { pending_filings: pending.rows });
  }

  // 6. Hold.
  if (!opts.approved) {
    const { holds } = await recordsGate10(context);
    if (holds.length > 0) {
      // Nothing is notified here: J-records.load sends the one bundle_held alert.
      return finish(db, bundleId, 'held', {
        ...stats,
        gates,
        holds: [...holds],
        pending_filings: pending.rows,
      });
    }
  }

  // stats.files: every listed file, staged or skipped. A part that lost rows to a pending filing
  // key is left out, so the next load stages it again and loads them once the filing is matched.
  const files: Record<string, string> = {};
  for (const file of manifest.files) {
    const key = fileKey(file.name, file.part);
    if (!pending.parts.has(key)) {
      files[key] = file.sha256;
    }
  }
  const partsLoaded = [...choice.stagedParts];
  const rows = await stagedRowCounts(db, bundleId);
  const measurePartStaged = choice.loadedMeasureParts.size > 0;

  // 7 to 10, in one transaction.
  let outcome: { stats: KindBundleStats; ignored: RecordsLoadResult['ignored'] };
  try {
    outcome = await db.transaction(async (tx) => {
      let counts: KindBundleStats['counts'];
      try {
        counts = await applyRecordsUpsert(tx, {
          bundleId,
          now: opts.now,
          persons: persons.resolved,
          stagedParts: choice.stagedParts,
          rows,
        });
        counts.executive_actions = await loadRecordsExecutive(
          tx,
          { bundleId, rows: rows.executive_actions ?? 0 },
          choice.stagedParts,
        );
        counts.executive_action_labels = await loadRecordsExecutiveLabels(
          tx,
          { bundleId, rows: rows.executive_action_labels ?? 0 },
          choice.stagedParts,
        );
        // After record_body_members, which the attendance rows stand on.
        Object.assign(
          counts,
          await loadRecordsService(
            tx,
            { bundleId, persons: persons.resolved, now: opts.now },
            recordsServiceParts(choice.stagedParts),
          ),
        );
      } catch (error) {
        const constraint = foreignKeyViolation(error);
        if (constraint === null) {
          throw error;
        }
        throw new RecordsAssertionError('references', `refused by ${constraint}`);
      }
      // A label changed in place can touch a claim of a body this load did not reload.
      const bodyIds = measurePartStaged
        ? (
            await tx.execute<{ body_id: string }>(
              sql`select distinct body_id from position_claims order by 1`,
              'objects',
            )
          ).map((row) => row.body_id)
        : [...choice.loadedBodies].map((key) => civicId('record_bodies', key));
      const assertion = await runRecordsAssertions(tx, bodyIds);
      if (assertion !== null) {
        throw new RecordsAssertionError(assertion.gate, `${String(assertion.rows)} rows`);
      }
      const resolutions = await applyRecordResolutions(tx, {
        bundleId,
        now: opts.now,
        enqueue: opts.enqueue,
      });
      const orphaned = await countOrphanedRecordHolds(tx);
      const loaded = KindBundleStatsSchema.parse({
        ...stats,
        counts,
        gates,
        files,
        parts_loaded: partsLoaded,
        pending_filings: pending.rows,
        race_downgrades: null,
        overrides_retired: resolutions.overridesRetired,
        report_resolutions: resolutions.reportResolutions,
        holds_orphaned: orphaned,
      } satisfies KindBundleStats);
      await tx.execute(
        sql`update data_bundles
            set status = 'loaded', loaded_at = ${opts.now.toISOString()}::timestamptz,
                stats = ${JSON.stringify(loaded)}::jsonb
            where id = ${bundleId}::uuid`,
      );
      return {
        stats: loaded,
        ignored: {
          overrideResolutions: resolutions.ignoredOverrides,
          reportResolutions: resolutions.ignoredReports,
        },
      };
    });
  } catch (error) {
    // A deferred foreign key (a quote's replaced_by) is checked at commit.
    const constraint = error instanceof RecordsAssertionError ? null : foreignKeyViolation(error);
    const failure =
      error instanceof RecordsAssertionError
        ? error
        : constraint === null
          ? null
          : new RecordsAssertionError('references', `refused by ${constraint}`);
    if (failure === null) {
      throw error;
    }
    // The transaction rolled back: the live tables are as they were. The gate's earlier staged
    // entry is replaced by its live failure, so the first failing gate is the one named.
    return finish(db, bundleId, 'rejected', {
      ...stats,
      pending_filings: pending.rows,
      gates: gates.map((gate) =>
        gate.name === failure.gate ? failed(gate.name, failure.detail) : gate,
      ),
    });
  }
  await deleteRecordsStaging(db, bundleId);
  return { status: 'loaded', stats: outcome.stats, ignored: outcome.ignored };
}
