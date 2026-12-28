import { localDateTimeIn } from '@citizenrun/shared';
import type { BundleManifest, Logger } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { dataBundles } from '../schema/bundles.ts';
import type { MediaAssetWriter } from './assets.ts';
import { refuseContactPoints } from './contact-points.ts';
import { BundleGeometryManifestError, BundleManifestTooLargeError } from './errors.ts';
import {
  assetsGate,
  checkCompatibility,
  checkPipelineChecks,
  geometryGate,
  personalDataGate,
  sqlGates,
  stagingGates,
} from './gates.ts';
import type { AssetRef } from './gates.ts';
import { HOLD_TODAY_ZONE } from './holds.ts';
import { fitRoles, refusePeopleRows } from './people-over-time.ts';
import type { BundleReader } from './reader.ts';
import { READ_EVERY_FILE, chooseUnchangedFiles, withoutFiles } from './unchanged-files.ts';
import type { UnchangedFiles } from './unchanged-files.ts';
import { clearStaging, stageFullFiles, stageGeometry } from './stage.ts';
import type { StageReport, StagedFile } from './stage.ts';
import { BundleStatsSchema, emptyStats, initialStats } from './stats.ts';
import type { BundleStats, GateResult } from './stats.ts';
import { LENIENT_FILES, countKey } from './tables.ts';
import { fitUnnamedSeats, leftOutWarnings } from './unnamed-seats.ts';

// The first half of PIPE-loader: read the manifest, stage, and evaluate every gate before any live
// table, media object or user row is written (CTL-30, D-504).

export type PreparedLoad = {
  readonly bundleId: string;
  /** The manifest without the files of `unchanged`: what this load reads. */
  readonly manifest: BundleManifest;
  /** The manifest as published. */
  readonly published: BundleManifest;
  readonly unchanged: UnchangedFiles;
  readonly geometry: { readonly staged: boolean; readonly states: readonly string[] };
  readonly rows: Readonly<Partial<Record<StagedFile, number>>>;
  readonly deferred: StageReport['deferred']; // D-958: counted, never loaded
  readonly gates: readonly GateResult[]; // every gate evaluated, all passed
  readonly assets: readonly AssetRef[];
  readonly stats: BundleStats; // initialStats with counts.rows and gates filled
};

export type PrepareOutcome =
  | { readonly ok: true; readonly prepared: PreparedLoad }
  | { readonly ok: false; readonly stats: BundleStats };

function isInvalidManifest(error: unknown): boolean {
  return (
    error instanceof SyntaxError ||
    error instanceof BundleManifestTooLargeError ||
    (error instanceof Error && error.name === 'ZodError')
  );
}

/** The `deferred:<file>` entries of stats.counts (D-958): the file's valid lines, nothing loaded. */
export function deferredCounts(deferred: StageReport['deferred']): BundleStats['counts'] {
  const counts: BundleStats['counts'] = {};
  for (const [file, rows] of Object.entries(deferred)) {
    counts[`deferred:${file}`] = { rows, inserted: 0, updated: 0, retired: 0 };
  }
  return counts;
}

/**
 * The stats a filings bundle starts from (PIPE-loader step 11): its schema_version, no geometry,
 * no datasets and no two-source fields; counts, gates and holds empty; nothing matched yet.
 */
export function filingsStats(manifest: BundleManifest): BundleStats {
  return { ...emptyStats(), schema_version: manifest.schema_version, two_source_fields: 0 };
}

/** The stats.counts of staged files: every file but `filings`, whose rows no civic table upserts (J-filings.match counts them in stats.match). */
export function stagedCounts(rows: StageReport['rows']): BundleStats['counts'] {
  const counts: BundleStats['counts'] = {};
  for (const [file, n] of Object.entries(rows)) {
    if (file !== 'filings') {
      counts[countKey(file)] = { rows: n, inserted: 0, updated: 0, retired: 0 };
    }
  }
  return counts;
}

function withCounts(
  stats: BundleStats,
  report: StageReport,
  gates: readonly GateResult[],
): BundleStats {
  const counts = stagedCounts(report.rows);
  Object.assign(counts, deferredCounts(report.deferred));
  return { ...stats, counts, gates: [...gates] };
}

/** Sets the bundle's row to `rejected` with its stats. Nothing else is written (D-504). */
export async function recordRejection(db: Db, bundleId: string, stats: BundleStats): Promise<void> {
  const checked = BundleStatsSchema.parse(stats);
  await db
    .update(dataBundles)
    .set({ status: 'rejected', stats: checked })
    .where(eq(dataBundles.id, bundleId));
}

async function reject(db: Db, bundleId: string, stats: BundleStats): Promise<PrepareOutcome> {
  await recordRejection(db, bundleId, stats);
  await clearStaging(db);
  return { ok: false, stats };
}

async function bundleRowKind(db: Db, bundleId: string): Promise<string | null> {
  const [row] = await db
    .select({ kind: dataBundles.kind })
    .from(dataBundles)
    .where(eq(dataBundles.id, bundleId));
  return row?.kind ?? null;
}

async function previousGeometryVersion(db: Db): Promise<string | null> {
  // index: data_bundles_loaded
  const [row] = await db.execute<{ version: string | null }>(
    sql`select stats ->> 'geometry_version' as version from data_bundles
        where kind = 'full' and status = 'loaded'
        order by loaded_at desc
        limit 1`,
    'objects',
  );
  return row?.version ?? null;
}

/**
 * Reads the manifest at `manifestPath` (relative to the reader's root manifest folder, so
 * 'manifest.json' for the root manifest itself), stages the bundle and evaluates every gate in
 * GATE_ORDER, stopping at the first failing step. A failure records the bundle as `rejected` and
 * clears staging; success leaves the staged rows for the upsert.
 */
export async function prepareLoad(
  db: Db,
  reader: BundleReader,
  manifestPath: string,
  opts: {
    readonly bundleId: string;
    readonly media: MediaAssetWriter;
    readonly now: Date;
    readonly log?: Logger;
  },
): Promise<PrepareOutcome> {
  const { bundleId, media, now } = opts;
  let published: BundleManifest;
  try {
    published = await reader.readManifest(manifestPath);
  } catch (error) {
    if (!isInvalidManifest(error)) {
      throw error;
    }
    const gates = [{ name: 'schema_compatible', passed: false, detail: 'manifest invalid' }];
    return reject(db, bundleId, { ...emptyStats(), gates });
  }
  // The kind the row was inserted with decides what the manifest must be; a manifest of another
  // kind fails schema_compatible (B-manifest).
  const kind = (await bundleRowKind(db, bundleId)) === 'filings' ? 'filings' : 'full';
  const filings = kind === 'filings';
  const initial = filings ? filingsStats(published) : initialStats(published);
  const gates: GateResult[] = [checkCompatibility(published, kind)];
  if (gates[0]?.passed === true) {
    gates.push(checkPipelineChecks(published));
  }
  if (gates.some((result) => !result.passed)) {
    return reject(db, bundleId, { ...initial, gates });
  }
  const unchanged = filings
    ? READ_EVERY_FILE
    : await chooseUnchangedFiles(db, published, { bundleId, now });
  const manifest = withoutFiles(published, unchanged.names);
  const base =
    unchanged.names.size === 0
      ? initial
      : { ...initial, skipped_files: [...unchanged.names].sort() };

  await clearStaging(db, opts.log);
  const report = await stageFullFiles(db, reader, manifest, bundleId);
  let geometry: { staged: boolean; states: string[] } = { staged: false, states: [] };
  if (!filings) {
    const previous = await previousGeometryVersion(db);
    try {
      geometry = await stageGeometry(
        db,
        reader,
        { bundleId, manifest, previousGeometryVersion: previous },
        report,
      );
    } catch (error) {
      if (!(error instanceof BundleGeometryManifestError)) {
        throw error;
      }
      gates[0] = error.gate;
      return reject(db, bundleId, withCounts(base, report, gates));
    }
  }

  gates.push(...stagingGates(report));
  if (gates.some((result) => !result.passed)) {
    // Later gates would run on untrusted rows.
    return reject(db, bundleId, withCounts(base, report, gates));
  }
  const files = manifest.files.map((file) => file.name);
  // Freshly staged rows have no planner statistics; without them the reference gates' anti-joins
  // over staging run as nested loops that scan a staged file once per row of another.
  await db.execute(sql`analyze staging.bundle_rows, staging.district_geometry`);
  // Before the gates, so that no row left out can fail one (D-1125).
  const contactPoints = files.includes('contact_points')
    ? {
        contact_points: await refuseContactPoints(
          db,
          bundleId,
          report,
          now,
          unchanged.names.has('offices'),
        ),
      }
    : null;
  const today = localDateTimeIn(HOLD_TODAY_ZONE, now).date;
  await db.transaction(async (tx) => {
    // Their pages of a thousand rows take less time to run than to compile.
    await tx.execute(sql`select set_config('jit', 'off', true)`);
    await refusePeopleRows(tx, bundleId, new Set(files), report, today);
    if (files.includes('officeholders')) {
      await fitRoles(tx, bundleId, report, today);
    }
  });
  gates.push(
    ...(await sqlGates(db, bundleId, files, report, filings ? 'filings' : 'full', {
      names: unchanged.names,
      today,
    })),
  );
  gates.push(personalDataGate(report));
  if (files.includes('offices')) {
    await fitUnnamedSeats(db, bundleId, report, {
      today,
      // A file the edition does not have, or has unchanged, is live as it was.
      leftOut: {
        officeholders: !files.includes('officeholders'),
        elections: !files.includes('elections'),
      },
    });
  }
  gates.push(...leftOutWarnings(report));
  let assets: { gate: GateResult; assets: AssetRef[] } | null = null;
  if (!filings) {
    // A filings bundle has no geometry and no asset (PIPE-loader, last paragraph).
    gates.push(await geometryGate(db, bundleId));
    assets = await assetsGate(db, reader, manifest, bundleId, media);
    gates.push(assets.gate);
  }

  const refused = {
    ...contactPoints,
    ...Object.fromEntries(
      LENIENT_FILES.filter((file) => file !== 'contact_points' && files.includes(file)).map(
        (file) => [file, report.refusedRows[file] ?? {}],
      ),
    ),
  };
  const stats = {
    ...withCounts(base, report, gates),
    ...(Object.keys(refused).length === 0 ? {} : { refused_rows: refused }),
    ...(Object.keys(report.leftOut).length === 0 ? {} : { left_out_items: report.leftOut }),
  };
  if (gates.some((result) => !result.passed)) {
    return reject(db, bundleId, stats);
  }
  return {
    ok: true,
    prepared: {
      bundleId,
      manifest,
      published,
      unchanged,
      geometry,
      rows: report.rows,
      deferred: report.deferred,
      gates,
      assets: assets?.assets ?? [],
      stats,
    },
  };
}
