// PIPE-records-bundle for the local bodies and the review queues: each scope's person-match
// queues and the merged earlier-office queue copied under the version before the gates decide
// (PIPE-records-reports "Review queues"); the datasets of the local bodies that carried a roll call
// (12a 7.2) and their credits, one line per body in `sort` order (B-attribution). Logs nothing.
import type { KindManifest } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { AttributionSourceMissing } from '../bundle/attribution.ts';
import type { SourcesFile } from '../bundle/attribution.ts';
import { recordsReportKey } from '../lib/bucket.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import type { RunContext } from '../lib/runner.ts';
import { readStageMeta } from '../lib/runner.ts';
import { CIVICCLERK_TENANTS, civicclerkHost } from '../sources/civicclerk.ts';
import { SOCRATA_SETS } from '../sources/socrata-votes.ts';
import { byteOrder } from './bundle-assemble.ts';
import type { FinalRows } from './bundle-assemble.ts';
import type { ScopeReports } from './bundle-rows.ts';
import { LOCAL_STAGE } from './local.ts';
import { PriorOfficeQueueSchema } from './prior-office.ts';

/** The merged earlier-office queue of every scope: never under a scope folder. */
export const MergedPriorOfficeQueueSchema = z.strictObject({
  proposals: PriorOfficeQueueSchema.shape.proposals,
  unnamed: PriorOfficeQueueSchema.shape.unnamed,
  counts: PriorOfficeQueueSchema.shape.counts,
});
export type MergedPriorOfficeQueue = z.infer<typeof MergedPriorOfficeQueueSchema>;

export const PERSON_MATCH_QUEUE_DIR = 'queues/person-matches';
export const PRIOR_OFFICE_QUEUE_PATH = 'queues/prior-office.json';

/** JSON of a report, as the owner reads it. */
function reportBytes(value: unknown): Uint8Array {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/** Every scope's earlier-office queue as one: rows sorted, counts summed by key; null with none. */
export function mergePriorOfficeQueues(
  reports: readonly Pick<ScopeReports, 'queues'>[],
): MergedPriorOfficeQueue | null {
  const queues = reports.flatMap((report) =>
    report.queues?.priorOffice ? [report.queues.priorOffice] : [],
  );
  if (queues.length === 0) return null;
  const counts: Record<string, number> = {};
  for (const queue of queues) {
    for (const [key, n] of Object.entries(queue.counts)) counts[key] = (counts[key] ?? 0) + n;
  }
  return MergedPriorOfficeQueueSchema.parse({
    proposals: queues
      .flatMap((queue) => queue.proposals)
      .sort(
        (a, b) =>
          byteOrder(a.body, b.body) ||
          byteOrder(a.person, b.person) ||
          byteOrder(a.earlier_person, b.earlier_person) ||
          byteOrder(a.from, b.from),
      ),
    unnamed: queues
      .flatMap((queue) => queue.unnamed)
      .sort(
        (a, b) =>
          byteOrder(a.body, b.body) ||
          byteOrder(a.earlier_person, b.earlier_person) ||
          byteOrder(a.from, b.from),
      ),
    counts: Object.fromEntries(Object.entries(counts).sort(([a], [b]) => byteOrder(a, b))),
  });
}

/**
 * The review queues under `reports/records/<version>/queues/`: each local body's person matches
 * as `person-matches/<body key with : as _>.json`, and every scope's earlier offices merged as
 * `prior-office.json`. Returns the number of files written.
 */
export async function copyReviewQueues(
  ctx: RunContext,
  version: string,
  reports: readonly Pick<ScopeReports, 'queues'>[],
): Promise<number> {
  let written = 0;
  const bodies = reports
    .flatMap((report) => report.queues?.personMatches ?? [])
    .sort((a, b) => byteOrder(a.body_key, b.body_key));
  for (const queue of bodies) {
    await ctx.bucket.putBytes(
      recordsReportKey(
        version,
        `${PERSON_MATCH_QUEUE_DIR}/${queue.body_key.replaceAll(':', '_')}.json`,
      ),
      reportBytes(queue),
      'application/json',
    );
    written += 1;
  }
  const merged = mergePriorOfficeQueues(reports);
  if (merged !== null) {
    await ctx.bucket.putBytes(
      recordsReportKey(version, PRIOR_OFFICE_QUEUE_PATH),
      reportBytes(merged),
      'application/json',
    );
    written += 1;
  }
  return written;
}

/** The `data/sources.yaml` id of a local body's source; throws for a source with none. */
export function localDatasetId(entry: RecordsBodyEntry): string {
  const client = entry.legistar_client ?? '';
  switch (entry.source) {
    case 'legistar':
      return 'legistar';
    case 'civicclerk':
      return 'civicclerk-votes';
    case 'socrata': {
      const set = SOCRATA_SETS[client];
      if (set === undefined) throw new AttributionSourceMissing(`socrata:${client}`);
      return set.source;
    }
    case 'voteview':
    case 'openstates':
    case 'none':
      throw new AttributionSourceMissing(entry.source);
  }
}

const PLAIN_HTTPS = /^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~/-]*)?$/;

/**
 * A dataset's `source_url`: the entry's `url` when it is a plain https URL, else the root of its
 * host; for CivicClerk the API host of the body's tenant.
 */
function datasetUrl(entry: RecordsBodyEntry, url: string): string {
  if (entry.source === 'civicclerk') {
    const tenant = CIVICCLERK_TENANTS[entry.legistar_client ?? ''];
    if (tenant !== undefined) return `https://${civicclerkHost(tenant)}/`;
  }
  return PLAIN_HTTPS.test(url) ? url : `https://${new URL(url).host}/`;
}

/**
 * The datasets and credits of the local bodies that carried a roll call in the final rows: one
 * dataset per source id (the first body of a source names its URL), edition and download date the
 * UTC date of the newest `s13-records-local` output of their states; one credit per body in
 * `sort` order, `<body name>: <the dataset's attribution>`. None when no local body carried one.
 */
export async function localDatasets(
  ctx: RunContext,
  bodies: readonly RecordsBodyEntry[],
  rows: Pick<FinalRows, 'roll_calls'>,
  sources: SourcesFile,
): Promise<{ datasets: KindManifest['datasets']; credits: string[] }> {
  const carriedKeys = new Set(rows.roll_calls.map((row) => row.body_key));
  const carried = bodies
    .filter((body) => body.tier === 'local' && carriedKeys.has(body.key))
    .sort((a, b) => a.sort - b.sort || byteOrder(a.key, b.key));
  if (carried.length === 0) return { datasets: {}, credits: [] };
  let newest: string | null = null;
  for (const state of [...new Set(carried.map((body) => body.state ?? body.scope))].sort(
    byteOrder,
  )) {
    const meta = await readStageMeta(ctx.bucket, LOCAL_STAGE, state);
    if (meta !== null && (newest === null || meta.finished_at > newest)) newest = meta.finished_at;
  }
  const byId = new Map(sources.map((entry) => [entry.id, entry]));
  const datasets: KindManifest['datasets'] = {};
  const credits: string[] = [];
  for (const body of carried) {
    const id = localDatasetId(body);
    const source = byId.get(id);
    if (source === undefined || source.forbidden || source.link_only === true) {
      throw new AttributionSourceMissing(id);
    }
    credits.push(`${body.name}: ${source.attribution ?? source.publisher}`);
    if (newest === null || datasets[id] !== undefined) continue;
    const day = newest.slice(0, 10);
    datasets[id] = { edition: day, downloaded_on: day, source_url: datasetUrl(body, source.url) };
  }
  return { datasets, credits };
}
