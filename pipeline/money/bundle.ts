// PIPE-money-bundle: the newest `s07-funding` output becomes a published `money` bundle. In order:
// the deployed loader's revision, the nothing-new rule, the inputs, the dispute loop and every
// active override, the label changes, the cited filings, the reports, the pipeline-side gates, the
// byte-stable files, ATTRIBUTION.md, the manifest, the pointer, and with an artifact folder the
// promotion artifact; `last-bundle.json` is written last. The pipeline never writes a database
// and never places or releases a hold (INV-82).
import {
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  Hex64Schema,
  IsoInstantSchema,
} from '@citizenrun/shared';
import { KindManifestSchema, KindPointerSchema, MONEY_ROW_SCHEMAS } from '@citizenrun/shared/kinds';
import type { KindManifest, MoneyFileName } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { AttributionSourceMissing } from '../bundle/attribution.ts';
import { BundleRowInvalid, encodeFile } from '../bundle/files.ts';
import { requiredKindKeys, writeArtifact } from '../bundle/promote-artifact.ts';
import { checkoutGitSha, readLoader, versionStamp } from '../bundle/publish.ts';
import { runDisputeLoop } from '../disputes/resolutions.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageMeta, StageResult } from '../lib/runner.ts';
import { newestFailure } from '../stages/shared/stage-io.ts';
import { FEC_OUTAGE_CHECK } from './bulk.ts';
import { changeCauses, labelChanges } from './bundle-labels.ts';
import { applyMoneyOverrides } from './bundle-overrides.ts';
import {
  BULK_STAGE_ID,
  BUNDLE_FILES,
  FUNDING_STAGE,
  FundingOutputMissing,
  MONEY_SCOPE,
  PreviousBundleInvalid,
  moneyPointerKey,
  readFundingOutput,
  readPreviousBundle,
  readRawChecks,
} from './bundle-rows.ts';
import type { BuildReport, MoneyRows, PreviousBundle } from './bundle-rows.ts';
import {
  citedFileNumbers,
  moneyFilingsFrom,
  readSourcesFile,
  renderMoneyAttribution,
} from './bundle-write.ts';
import {
  checkMoneyGates,
  personalDataCheck,
  readerSelftestCheck,
  recomputeComparisons,
} from './gates.ts';
import type { GateContext, GateResult } from './gates.ts';
import { loadCurrentOfficeholders, loadFederalOffices } from './inputs.ts';
import { StatusCacheSchema } from './types.ts';
import type { FilingFact, RawCheckLine } from './types.ts';

export { labelChanges } from './bundle-labels.ts';
export type { ChangeCauses } from './bundle-labels.ts';
export { moneyFilingsFrom, serialiseRows } from './bundle-write.ts';
export type { MoneyRows, PreviousBundle } from './bundle-rows.ts';

/** `pipeline-state/funding/last-bundle.json`: the inputs of the last bundle this pipeline published. */
export const LastBundleSchema = z.strictObject({
  version: z.string().regex(/^\d{8}T\d{6}Z-money$/),
  inputs: z.record(z.string().regex(/^[a-z0-9_]+$/), Hex64Schema),
  published_at: IsoInstantSchema,
});
export type LastBundle = z.infer<typeof LastBundleSchema>;

export type MoneyBundleOptions = {
  /** The workflow's `--exports-dir`: a folder laid out as `record-reports/` and `record-overrides/`; null reads the home only. */
  readonly exportsDir: string | null;
  /** The folder `--artifact-dir` names; null writes no promotion artifact. */
  readonly artifactDir: string | null;
  /** The funding files; the repository's `data/funding/` when absent. */
  readonly files?: FundingFiles;
};

export type MoneyBundleOutcome = { result: StageResult; published: string | null };

const MONEY_SOURCE_ROOTS = {
  'fec-raw': 'https://docquery.fec.gov/dcdev/posted/',
  'fec-rss': 'https://efilingapps.fec.gov/rss/generate',
  'fec-api': 'https://api.open.fec.gov/v1/',
} as const;

const MANIFEST_FILE = 'manifest.json';
const ATTRIBUTION_FILE = 'ATTRIBUTION.md';
const ONE_SECOND_MS = 1000;

type Check = { name: string; passed: boolean; detail: string };

/** The command's exit code: 1 when any check failed (nothing published, or the artifact failed), else 0. */
export function moneyBundleExitCode(outcome: MoneyBundleOutcome): 0 | 1 {
  return outcome.result.checks.some((check) => !check.passed) ? 1 : 0;
}

function outcome(
  checks: readonly Check[],
  published: string | null,
  extra: Partial<Pick<StageResult, 'files' | 'datasets'>> = {},
): MoneyBundleOutcome {
  return {
    result: { files: extra.files ?? [], checks, datasets: extra.datasets ?? {} },
    published,
  };
}

function refused(ctx: RunContext, reason: string, detail = ''): MoneyBundleOutcome {
  ctx.log.warn('money.bundle_refused', { reason });
  return outcome([{ name: reason, passed: false, detail }], null);
}

/** The first `<stamp>-money` version from `now` whose manifest is not yet in the bucket. */
async function freeVersion(ctx: RunContext): Promise<string> {
  for (let at = ctx.now.getTime(); ; at += ONE_SECOND_MS) {
    const version = `${versionStamp(new Date(at))}-money`;
    if ((await ctx.bucket.head(bucketKeys.bundleFile(version, MANIFEST_FILE))) === null) {
      return version;
    }
  }
}

/** Item 2: the reason to publish nothing, or null. */
async function nothingNew(ctx: RunContext, funding: StageMeta): Promise<string | null> {
  const outage = await newestFailure(ctx, BULK_STAGE_ID, MONEY_SCOPE);
  if (
    outage !== null &&
    outage.failedChecks.includes(FEC_OUTAGE_CHECK) &&
    outage.finishedAt > funding.finished_at
  ) {
    return 'fec_outage';
  }
  const last = await ctx.bucket.getJson(
    bucketKeys.fundingStateKey('last-bundle.json'),
    LastBundleSchema,
  );
  if (last !== null) {
    const inputs = Object.fromEntries(funding.files.map((file) => [file.name, file.sha256]));
    const same =
      Object.keys(inputs).length === Object.keys(last.inputs).length &&
      Object.entries(inputs).every(([name, sha]) => last.inputs[name] === sha);
    if (same) {
      return 'nothing_new';
    }
  }
  return null;
}

/** The current officeholders of the House and the Senate, for the comparisons' reach counts. */
async function officeholders(ctx: RunContext): Promise<GateContext['currentOfficeholders']> {
  const offices = await loadFederalOffices(ctx);
  const typeOf = new Map(offices.map((office) => [office.officeKey, office.officeType]));
  const out: { personKey: string; officeType: 'us-house' | 'us-senate' }[] = [];
  for (const holder of await loadCurrentOfficeholders(ctx, offices)) {
    const officeType = typeOf.get(holder.office_key);
    if (officeType !== undefined) {
      out.push({ personKey: holder.person_key, officeType });
    }
  }
  return out;
}

/** The manifest's datasets: the bulk parses, the build's own, and the raw filings, RSS feed and API when used. */
async function moneyDatasets(
  ctx: RunContext,
  funding: StageMeta,
  rawMeta: StageMeta | null,
  facts: readonly FilingFact[],
  rows: MoneyRows,
): Promise<KindManifest['datasets']> {
  const bulk = await readStageMeta(ctx.bucket, BULK_STAGE_ID, MONEY_SCOPE);
  const out: Record<string, { edition: string; downloaded_on: string; source_url: string }> = {
    ...(bulk?.datasets ?? {}),
    ...funding.datasets,
  };
  const day = (instant: string) => instant.slice(0, 10);
  const add = (id: keyof typeof MONEY_SOURCE_ROOTS, date: string) => {
    if (!Object.keys(out).some((key) => key === id || key.startsWith(`${id}@`))) {
      out[id] = { edition: date, downloaded_on: date, source_url: MONEY_SOURCE_ROOTS[id] };
    }
  };
  if (rows.money_filers.some((filer) => filer.itemised_from === 'raw')) {
    add('fec-raw', day(rawMeta?.finished_at ?? funding.finished_at));
  }
  if (facts.some((fact) => fact.source === 'log')) {
    const cache = await ctx.bucket.getJson(
      bucketKeys.fundingStateKey('status-cache.json'),
      StatusCacheSchema,
    );
    add('fec-rss', day(cache?.rss_read_at ?? funding.finished_at));
  }
  if (rows.donor_entities.some((entity) => entity.connected_org_source === 'api')) {
    add('fec-api', day(funding.finished_at));
  }
  return out;
}

const REPORT_NAME = /^(report|queue)_([a-z0-9_]+)$/;

/** `report_<x>` to `<x>.json`, `queue_<x>` to `queues/<x>.json`, underscores as hyphens. */
export function reportPath(file: string): string | null {
  const match = REPORT_NAME.exec(file);
  if (match?.[1] === undefined || match[2] === undefined) {
    return null;
  }
  const name = `${match[2].replaceAll('_', '-')}.json`;
  return match[1] === 'queue' ? `queues/${name}` : name;
}

/** Item 8: the build's reports and queues, and the dispute loop's counts, under `reports/funding/<version>/`. */
async function copyReports(
  ctx: RunContext,
  version: string,
  reports: readonly BuildReport[],
  disputeCounts: Readonly<Record<string, number>>,
): Promise<number> {
  let written = 0;
  const put = async (path: string, value: unknown) => {
    const body = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await ctx.bucket.putBytes(bucketKeys.fundingReportKey(version, path), body, 'application/json');
    written += 1;
  };
  for (const report of reports) {
    const path = reportPath(report.name);
    if (path !== null) {
      await put(path, report.rows.length === 1 ? report.rows[0] : report.rows);
    }
  }
  await put('disputes.json', disputeCounts);
  return written;
}

type Encoded = { name: MoneyFileName; bytes: Uint8Array; sha256: string; rows: number };

function encodeAll(rows: MoneyRows): Encoded[] {
  return BUNDLE_FILES.map((name) => {
    const encoded = encodeFile(rows[name] as unknown[], MONEY_ROW_SCHEMAS[name], name);
    return { name, ...encoded };
  });
}

function filingsCited(rows: MoneyRows, facts: readonly FilingFact[], checkedAt: string) {
  return moneyFilingsFrom(
    facts,
    citedFileNumbers({ receipts: rows.money_receipts, filers: rows.money_filers }),
    checkedAt,
  );
}

type Prepared = {
  readonly rows: MoneyRows;
  readonly checks: GateResult[];
  readonly disputeCounts: Readonly<Record<string, number>>;
};

/** Items 3 to 7: the final rows and every check of the manifest, the gates last. */
async function prepare(
  ctx: RunContext,
  funding: { rows: MoneyRows; facts: readonly FilingFact[] },
  previous: PreviousBundle | null,
  rawChecks: readonly RawCheckLine[],
  files: FundingFiles,
  exportsDir: string | null,
  holders: GateContext['currentOfficeholders'],
): Promise<Prepared> {
  const now = ctx.now.toISOString();
  const build: MoneyRows = {
    ...funding.rows,
    money_filings: filingsCited(funding.rows, funding.facts, now),
  };
  const loop = await runDisputeLoop(ctx, build, previous, files, exportsDir);
  const applied = applyMoneyOverrides(build, loop.overrides, files);
  const rows: MoneyRows = { ...applied.rows };
  if (applied.changed) {
    // Rows left out by an override change the comparisons the loader recomputes (gate 13).
    rows.money_comparisons = recomputeComparisons(rows, holders, now);
  }
  rows.money_filings = filingsCited(rows, funding.facts, now);
  rows.label_changes = labelChanges(
    previous,
    rows,
    changeCauses({ previous, overrides: loop.overrides.map((o) => o.override), files }),
    ctx.today,
  );
  rows.override_resolutions = loop.overrideResolutions;
  rows.record_report_resolutions = loop.reportResolutions;
  const checks = [
    ...checkMoneyGates(rows, { currentOfficeholders: holders, previous, files }),
    readerSelftestCheck(rawChecks),
    personalDataCheck(rows),
  ];
  return { rows, checks, disputeCounts: { ...loop.counts, ...applied.counts } };
}

/** The checks whose failure stops the publish: gates 1 to 13 and the personal-data scan. */
function blocking(check: GateResult): boolean {
  return !check.passed;
}

/**
 * PIPE-money-bundle. Returns the checks it ran (a failed one names why nothing was published, or
 * that the promotion artifact failed after the bundle was published) and the published version.
 */
export async function runMoneyBundle(
  ctx: RunContext,
  opts: MoneyBundleOptions,
): Promise<MoneyBundleOutcome> {
  const files = opts.files ?? loadFundingFiles(repoRoot());

  // 1. The deployed loader's revision (PIPE-bundle-writer).
  const loader = await readLoader(ctx, BUNDLE_SCHEMA_REVISION);
  if (loader.kind === 'missing') {
    return refused(ctx, 'loader_missing');
  }
  if (loader.kind === 'too_old') {
    return refused(ctx, 'loader_too_old');
  }

  // 2. Nothing new: the last good bundle stays.
  const fundingMeta = await readStageMeta(ctx.bucket, FUNDING_STAGE, MONEY_SCOPE);
  if (fundingMeta === null) {
    return refused(ctx, `input:${FUNDING_STAGE}`, 'no complete output');
  }
  const skip = await nothingNew(ctx, fundingMeta);
  if (skip !== null) {
    ctx.log.info('money.bundle_skipped', { reason: skip });
    return outcome([{ name: 'bundle_skipped', passed: true, detail: skip }], null);
  }
  const gitSha = checkoutGitSha();
  if (gitSha === null) {
    return refused(ctx, 'git_sha_missing');
  }

  // 3. Inputs.
  let funding: Awaited<ReturnType<typeof readFundingOutput>>;
  let previous: PreviousBundle | null;
  try {
    funding = await readFundingOutput(ctx, fundingMeta);
    previous = await readPreviousBundle(ctx);
  } catch (error) {
    if (error instanceof FundingOutputMissing) {
      return refused(ctx, `input:${FUNDING_STAGE}`, error.message);
    }
    if (error instanceof PreviousBundleInvalid) {
      return refused(ctx, 'previous_bundle_invalid', error.message);
    }
    throw error;
  }
  const raw = await readRawChecks(ctx);
  const holders = await officeholders(ctx);
  const version = await freeVersion(ctx);

  // 4 to 7: the dispute loop, the overrides, the label changes, the cited filings and the checks.
  const prepared = await prepare(
    ctx,
    funding,
    previous,
    raw.lines,
    files,
    opts.exportsDir,
    holders,
  );

  // 8. The reports, before the gates decide, so a refused bundle still leaves them.
  const reports = await copyReports(ctx, version, funding.reports, prepared.disputeCounts);
  ctx.log.info('money.reports_copied', { version, files: reports });

  const failed = prepared.checks.filter(blocking);
  if (failed.length > 0) {
    ctx.log.warn('money.bundle_refused', {
      reason: 'gates',
      gates: failed.map((check) => check.name),
    });
    return outcome(prepared.checks, null);
  }

  // 9 to 11: the files, ATTRIBUTION.md, the manifest last, then the pointer.
  let encoded: Encoded[];
  let manifest: KindManifest;
  let attribution: string;
  try {
    encoded = encodeAll(prepared.rows);
    const datasets = await moneyDatasets(ctx, fundingMeta, raw.meta, funding.facts, prepared.rows);
    manifest = KindManifestSchema.parse({
      format: 'citizenrun-bundle',
      kind: 'money',
      version,
      schema_version: BUNDLE_SCHEMA_VERSION,
      schema_revision: BUNDLE_SCHEMA_REVISION,
      created_at: ctx.now.toISOString(),
      git_sha: gitSha,
      scopes: ['federal'],
      bodies: [],
      rule_version: null,
      rubric_version: null,
      files: encoded.map((file) => ({
        name: file.name,
        part: '',
        path: `${file.name}.ndjson.gz`,
        sha256: file.sha256,
        bytes: file.bytes.byteLength,
        rows: file.rows,
      })),
      datasets,
      checks: prepared.checks,
      reports_path: `reports/funding/${version}/`,
      attribution_path: `bundles/${version}/${ATTRIBUTION_FILE}`,
    });
    attribution = renderMoneyAttribution(manifest, readSourcesFile());
  } catch (error) {
    if (
      error instanceof BundleRowInvalid ||
      error instanceof AttributionSourceMissing ||
      error instanceof z.ZodError
    ) {
      return refused(ctx, 'bundle_invalid', error.name);
    }
    throw error;
  }
  for (const file of encoded) {
    await ctx.bucket.putBytes(
      bucketKeys.bundleFile(version, `${file.name}.ndjson.gz`),
      file.bytes,
      'application/gzip',
    );
  }
  await ctx.bucket.putBytes(
    bucketKeys.bundleFile(version, ATTRIBUTION_FILE),
    Buffer.from(attribution, 'utf8'),
    'text/markdown; charset=utf-8',
  );
  await ctx.bucket.putJson(
    bucketKeys.bundleFile(version, MANIFEST_FILE),
    manifest,
    KindManifestSchema,
  );
  await ctx.bucket.putJson(
    moneyPointerKey(),
    {
      kind: 'money',
      version,
      manifest: bucketKeys.bundleFile(version, MANIFEST_FILE),
      published_at: ctx.now.toISOString(),
    },
    KindPointerSchema,
  );
  ctx.log.info('money.bundle_published', {
    version,
    files: encoded.length,
    rows: encoded.reduce((sum, file) => sum + file.rows, 0),
  });
  const result = {
    files: encoded.map((file) => ({ name: file.name, rows: file.rows, sha256: file.sha256 })),
    datasets: manifest.datasets,
  };

  // 12. The promotion artifact, complete: every money bundle is complete.
  if (opts.artifactDir !== null) {
    try {
      await writeArtifact(ctx, {
        dir: opts.artifactDir,
        kind: 'money',
        version,
        keys: requiredKindKeys(version, manifest),
        complete: true,
      });
    } catch (error) {
      ctx.log.error('money.artifact_failed', {
        version,
        error: error instanceof Error ? error.name : 'unknown',
      });
      // last-bundle.json is left as it was, so the next run publishes again with a new artifact.
      return outcome(
        [...prepared.checks, { name: 'promotion_artifact', passed: false, detail: 'not written' }],
        version,
        result,
      );
    }
  }

  // Last: the inputs this bundle was built from, for the next run's nothing-new rule.
  await ctx.bucket.putJson(
    bucketKeys.fundingStateKey('last-bundle.json'),
    {
      version,
      inputs: Object.fromEntries(fundingMeta.files.map((file) => [file.name, file.sha256])),
      published_at: ctx.now.toISOString(),
    },
    LastBundleSchema,
  );
  return outcome(prepared.checks, version, result);
}
