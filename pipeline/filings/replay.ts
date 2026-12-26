// Replay of archived candidate lists (PIPE-filings-replay, P8-68): one filings-only bundle per day
// in a local folder, from the bodies under raw/filings/. Without `publish` it reads the bucket and
// writes nothing to it; with it, for one day, it then publishes that day's `full` sources as a
// filings-only bundle versioned at publication time. A source with no body on a day is `none` for
// that day and nothing is inferred (D-328).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addDays } from '@citizenrun/rules';
import {
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  BundleManifestSchema,
  filingsReadChecks,
} from '@citizenrun/shared';
import type { BFiling, BundleManifest, FilingsRead } from '@citizenrun/shared';
import { publishFilingsBundle } from '../bundle/filings-bundle.ts';
import type { PublishResult } from '../bundle/filings-bundle.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { FILING_ADAPTERS } from './adapters/index.ts';
import { loadParseContext } from './context.ts';
import { archivedBodyOfDay, bodySha256, indexRawFilings } from './raw-snapshot.ts';
import type { PartLabels, SourceIndex } from './raw-snapshot.ts';
import { buildFilingRows, checkoutGitSha, personalRowCount, snapshotStatus } from './run.ts';
import { isComplete, readParts, sortFilings, unstatedAfter } from './state-files.ts';
import { FilingFormatError, isMultiPartSource } from './types.ts';
import type { FilingAdapter, ParseResult } from './types.ts';

export type ReplayOptions = {
  readonly state: string;
  readonly from: string;
  readonly to: string;
  readonly out: string;
  readonly adapters?: readonly FilingAdapter[];
  /** `--publish`: publish the day's bundle; only with `from` equal to `to`. */
  readonly publish?: boolean;
  /** BUNDLE_SCHEMA_REVISION; only tests set it. */
  readonly writerRevision?: number;
};

export type ReplayDay = {
  readonly day: string;
  readonly dir: string;
  readonly sources: readonly { source: string; snapshot: 'full' | 'none'; rows: number }[];
  /** With `publish`, the day's publication. */
  readonly publication?: PublishResult;
};

/** The replay could not run: no git checkout to name in the manifests. */
export class ReplayGitShaError extends Error {
  override readonly name = 'ReplayGitShaError';
}

/** `publish` with a range of days: one day per call (`replay.publish_one_day`). */
export class ReplayPublishRangeError extends Error {
  override readonly name = 'ReplayPublishRangeError';
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

type SourceDay = {
  source: string;
  snapshot: 'full' | 'none';
  fetchedAt: string | null;
  /** What the read proves (isComplete, unstatedAfter). */
  proven: FilingsRead;
  rows: BFiling[];
};

type SourceInput = { adapter: FilingAdapter; index: SourceIndex; labels: PartLabels };

/** One source on one day: its rows when its body parses to a `full` snapshot, else `none`. */
async function replaySource(
  ctx: RunContext,
  input: SourceInput,
  day: string,
  parse: Parameters<FilingAdapter['parse']>[1],
  previousRows: number | null,
): Promise<{ result: SourceDay; hadBody: boolean }> {
  const { adapter } = input;
  const none: SourceDay = {
    source: adapter.id,
    snapshot: 'none',
    fetchedAt: null,
    proven: { complete: false, incomplete: null, unstated: [] },
    rows: [],
  };
  const multi = isMultiPartSource(adapter);
  const archived = await archivedBodyOfDay(ctx.bucket, {
    index: input.index,
    day,
    combineParts: multi ? (parts) => adapter.combineParts(parts) : null,
    labels: input.labels,
  });
  if (archived.kind !== 'body') {
    return { result: none, hadBody: false };
  }
  let parsed: ParseResult;
  try {
    parsed = adapter.parse(archived.body, parse);
  } catch (error) {
    if (!(error instanceof FilingFormatError)) {
      ctx.log.warn('filings.replay_parse_failed', {
        source: adapter.id,
        day,
        errorClass: error instanceof Error ? error.name.slice(0, 100) : 'UnknownError',
      });
    }
    return { result: none, hadBody: true };
  }
  const built = buildFilingRows(adapter, parsed);
  const rows = built.rows.length;
  const errors = parsed.errors + built.dropped;
  const status = snapshotStatus({ rows, errors, previousRows, withheld: parsed.withheld ?? 0 });
  if (status.snapshot === 'none' || personalRowCount(built.rows) > 0) {
    return { result: none, hadBody: true };
  }
  return {
    result: {
      source: adapter.id,
      snapshot: 'full',
      fetchedAt: archived.snapshot.fetchedAt,
      proven: {
        complete: await isComplete(ctx.bucket, adapter.id, {
          errors,
          startedAt: new Date(archived.snapshot.fetchedAt),
          parts: archived.parts,
        }),
        // Since when is not known of an archived day.
        incomplete: null,
        unstated: unstatedAfter(built).map(({ filing }) => filing),
      },
      rows: built.rows,
    },
    hadBody: true,
  };
}

/** The manifest of one replayed day, in the schema's key order, parsed before it is returned. */
function dayManifest(input: {
  ctx: RunContext;
  state: string;
  day: string;
  gitSha: string;
  file: { sha256: string; bytes: number; rows: number };
  sources: readonly SourceDay[];
}): BundleManifest {
  return BundleManifestSchema.parse({
    format: 'citizenrun-bundle',
    kind: 'filings',
    version: `${input.day.replaceAll('-', '')}T000000Z-filings`,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: BUNDLE_SCHEMA_REVISION,
    created_at: input.ctx.now.toISOString(),
    git_sha: input.gitSha,
    geometry_version: null,
    tiger_vintage: null,
    states: [input.state],
    files: [
      {
        name: 'filings',
        state: null,
        path: 'filings.ndjson.gz',
        sha256: input.file.sha256,
        bytes: input.file.bytes,
        rows: input.file.rows,
      },
    ],
    assets: [],
    datasets: {},
    checks: [
      { name: 'personal_data', passed: true, detail: `rows ${String(input.file.rows)}` },
      ...input.sources.flatMap(({ source, proven }) =>
        filingsReadChecks(source, input.state, proven),
      ),
    ],
    filing_sources: input.sources.map((source) => ({
      source: source.source,
      state: input.state,
      snapshot: source.snapshot,
      fetched_at: source.fetchedAt,
      rows: source.rows.length,
    })),
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  });
}

/**
 * Parses each day's archived bodies of the state's sources and writes `<out>/<day>/filings.ndjson.gz`
 * and `manifest.json` for every day that holds a body of any source; the same inputs give the same
 * bytes. Throws ReplayGitShaError outside a git checkout.
 */
export async function replayFilings(
  ctx: RunContext,
  opts: ReplayOptions,
): Promise<readonly ReplayDay[]> {
  if (opts.publish === true && opts.from !== opts.to) {
    throw new ReplayPublishRangeError('replay publishes one day per call');
  }
  const adapters = (opts.adapters ?? FILING_ADAPTERS)
    .filter((adapter) => adapter.state === opts.state)
    .sort((a, b) => byteOrder(a.id, b.id));
  if (adapters.length === 0 || opts.from > opts.to) {
    return [];
  }
  const gitSha = checkoutGitSha();
  if (gitSha === null) {
    throw new ReplayGitShaError('replay names the checkout commit in each manifest');
  }
  const inputs: SourceInput[] = [];
  for (const adapter of adapters) {
    inputs.push({
      adapter,
      index: await indexRawFilings(ctx.bucket, opts.state, adapter.id),
      labels: isMultiPartSource(adapter) ? await readParts(ctx.bucket, adapter.id) : {},
    });
  }
  // The stage outputs are today's for every replayed day; only `today` moves.
  const base = await loadParseContext(ctx, opts.state, opts.from);
  const previous = new Map<string, number | null>();
  const days: ReplayDay[] = [];
  for (let day = opts.from; day <= opts.to; day = addDays(day, 1)) {
    const parse = { ...base, today: day };
    const sources: SourceDay[] = [];
    let anyBody = false;
    for (const input of inputs) {
      const { result, hadBody } = await replaySource(
        ctx,
        input,
        day,
        parse,
        previous.get(input.adapter.id) ?? null,
      );
      anyBody ||= hadBody;
      sources.push(result);
      previous.set(input.adapter.id, result.snapshot === 'full' ? result.rows.length : null);
    }
    if (!anyBody) {
      continue;
    }
    const rows = sortFilings(sources.flatMap((source) => source.rows));
    const body = encodeNdjsonGz(rows);
    const manifest = dayManifest({
      ctx,
      state: opts.state,
      day,
      gitSha,
      file: { sha256: bodySha256(body), bytes: body.byteLength, rows: rows.length },
      sources,
    });
    const dir = join(opts.out, day);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'filings.ndjson.gz'), body);
    writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    // The day's `full` sources, rows as written, published at publication time so the loader
    // takes them after any full bundle it has loaded.
    const publication =
      opts.publish === true
        ? await publishFilingsBundle(
            ctx,
            sources.flatMap((source) =>
              source.snapshot === 'full' && source.fetchedAt !== null
                ? [
                    {
                      source: source.source,
                      state: opts.state,
                      fetchedAt: source.fetchedAt,
                      proven: source.proven,
                      rows: source.rows,
                    },
                  ]
                : [],
            ),
            opts.writerRevision === undefined ? {} : { writerRevision: opts.writerRevision },
          )
        : undefined;
    days.push({
      day,
      dir,
      sources: sources.map((source) => ({
        source: source.source,
        snapshot: source.snapshot,
        rows: source.rows.length,
      })),
      ...(publication === undefined ? {} : { publication }),
    });
  }
  return days;
}

/**
 * The `filings replay` command: the replayed days and the exit code, 1 when `publish` was asked
 * and the day's bundle was not published (no body that day gives `nothing_to_publish`).
 */
export async function runReplay(
  ctx: RunContext,
  opts: ReplayOptions,
): Promise<{ days: readonly ReplayDay[]; publication: PublishResult | null; exitCode: 0 | 1 }> {
  const days = await replayFilings(ctx, opts);
  if (opts.publish !== true) {
    return { days, publication: null, exitCode: 0 };
  }
  const publication =
    days[0]?.publication ??
    (await publishFilingsBundle(
      ctx,
      [],
      opts.writerRevision === undefined ? {} : { writerRevision: opts.writerRevision },
    ));
  return { days, publication, exitCode: publication.status === 'published' ? 0 : 1 };
}
