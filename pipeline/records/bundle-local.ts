// PIPE-records-bundle for the local bodies and the review queues: each scope's person-match
// queues and the merged earlier-office queue copied under the version before the gates decide
// (PIPE-records-reports "Review queues"); the datasets of the local bodies that carried a roll call
// (12a 7.2) and their credits, one line per body in `sort` order (B-attribution), then one line
// for the minutes bodies naming the governments' own hosts (D-942 O-Q). Logs nothing.
import type { BRecordBody, KindManifest } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { AttributionSourceMissing } from '../bundle/attribution.ts';
import type { SourcesFile } from '../bundle/attribution.ts';
import { recordsReportKey } from '../lib/bucket.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import type { SocrataVoteSetsFile } from '../lib/data-files-minutes.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import { readStageMeta } from '../lib/runner.ts';
import { CIVICCLERK_TENANTS, civicclerkHost } from '../sources/civicclerk.ts';
import { SOCRATA_SETS } from '../sources/socrata-votes.ts';
import { voteSetClient, voteSetResourceUrl } from '../sources/socrata-vote-set.ts';
import type { BodyEntry } from './bodies.ts';
import { byteOrder } from './bundle-assemble.ts';
import type { FinalRows } from './bundle-assemble.ts';
import type { ScopeReports } from './bundle-rows.ts';
import { LOCAL_STAGE } from './local.ts';
import { MINUTES_STAGE } from './minutes.ts';
import { ODW_ATTRIBUTION, ODW_BODY_PREFIX } from './open-data-works-votes.ts';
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

/** The `data/sources.yaml` id of the minutes bodies' source: the governments' own sites. */
export const MINUTES_SOURCE_ID = 'minutes-sites';

/** The `data/sources.yaml` id of the Open Data Works local governing-body meetings pack. */
export const ODW_SOURCE_ID = 'open-data-works-minutes-index';

/** The body key prefix of a minutes body (12a 1.3). */
export const MINUTES_BODY_PREFIX = 'legistar:minutes-';

export { ODW_BODY_PREFIX };

/**
 * The `data/sources.yaml` id of a local body's source; throws for a source with none. A Socrata
 * set of `socrata-vote-sets.yaml` is the register entry whose URL is the set's SoQL endpoint.
 */
export function localDatasetId(
  entry: BodyEntry,
  sources: SourcesFile = [],
  voteSets: SocrataVoteSetsFile | null = null,
): string {
  const client = entry.legistar_client ?? '';
  switch (entry.source) {
    case 'legistar':
      return 'legistar';
    case 'civicclerk':
      return 'civicclerk-votes';
    case 'chicago-elms':
      return 'chicago-elms';
    case 'montgomery-md-votes':
      return 'montgomery-md-votes';
    case 'minutes':
      return MINUTES_SOURCE_ID;
    case 'socrata': {
      const set = Object.hasOwn(SOCRATA_SETS, client) ? SOCRATA_SETS[client] : undefined;
      if (set !== undefined) return set.source;
      const listed = (voteSets ?? []).find((row) => voteSetClient(row) === client);
      const url = listed === undefined ? null : voteSetResourceUrl(listed);
      const source = url === null ? undefined : sources.find((row) => row.url === url);
      if (source === undefined) throw new AttributionSourceMissing(`socrata:${client}`);
      return source.id;
    }
    case 'voteview':
    case 'openstates':
    case 'none':
      throw new AttributionSourceMissing(entry.source);
  }
}

/**
 * The minutes bodies the scope outputs' `record_bodies` rows name, each once, by `sort` then key:
 * the bundle's body list takes them after the `bodies.yaml` entries.
 */
export function minutesBodyKeys(
  lists: readonly (readonly Pick<BRecordBody, 'source_key' | 'sort'>[])[],
): string[] {
  const sorts = new Map<string, number>();
  for (const list of lists) {
    for (const body of list) {
      if (body.source_key.startsWith(MINUTES_BODY_PREFIX) && !sorts.has(body.source_key)) {
        sorts.set(body.source_key, body.sort);
      }
    }
  }
  return [...sorts.entries()]
    .sort(([a, x], [b, y]) => x - y || byteOrder(a, b))
    .map(([key]) => key);
}

/**
 * The dynamic Open Data Works local bodies the scope outputs' `record_bodies` rows name, each
 * once, by `sort` then key: the bundle's body list takes them alongside `bodies.yaml` and minutes
 * bodies.
 */
export function odwBodyKeys(
  lists: readonly (readonly Pick<BRecordBody, 'source_key' | 'sort'>[])[],
): string[] {
  const sorts = new Map<string, number>();
  for (const list of lists) {
    for (const body of list) {
      if (body.source_key.startsWith(ODW_BODY_PREFIX) && !sorts.has(body.source_key)) {
        sorts.set(body.source_key, body.sort);
      }
    }
  }
  return [...sorts.entries()]
    .sort(([a, x], [b, y]) => x - y || byteOrder(a, b))
    .map(([key]) => key);
}

const PLAIN_HTTPS = /^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~/-]*)?$/;

/**
 * A dataset's `source_url`: the entry's `url` when it is a plain https URL, else the root of its
 * host; for CivicClerk the API host of the body's tenant.
 */
function datasetUrl(entry: BodyEntry, url: string): string {
  if (entry.source === 'civicclerk') {
    const tenant = CIVICCLERK_TENANTS[entry.legistar_client ?? ''];
    if (tenant !== undefined) return `https://${civicclerkHost(tenant)}/`;
  }
  return PLAIN_HTTPS.test(url) ? url : `https://${new URL(url).host}/`;
}

/** The newest finish time of `stage`'s outputs of `states`, or null when none has one. */
async function newestFinish(
  ctx: RunContext,
  stage: StageId,
  states: Iterable<string>,
): Promise<string | null> {
  let newest: string | null = null;
  for (const state of [...new Set(states)].sort(byteOrder)) {
    const meta = await readStageMeta(ctx.bucket, stage, state);
    if (meta !== null && (newest === null || meta.finished_at > newest)) newest = meta.finished_at;
  }
  return newest;
}

/**
 * The datasets and credits of the local bodies that carried a roll call in the final rows: one
 * dataset per source id (the first body of a source names its URL), edition and download date the
 * UTC date of the newest `s13-records-local` output of their states; one credit per body in
 * `sort` order, `<body name>: <the dataset's attribution>`. The minutes bodies that carried one
 * (their rows are in `record_bodies`, not in `bodies.yaml`) add the `minutes-sites` dataset, dated
 * by the newest `s13-records-minutes` output of their states, and one credit naming the
 * governments' own hosts. None when no local body carried one.
 */
export async function localDatasets(
  ctx: RunContext,
  bodies: readonly RecordsBodyEntry[],
  rows: Pick<FinalRows, 'roll_calls'> & Partial<Pick<FinalRows, 'record_bodies'>>,
  sources: SourcesFile,
  voteSets: SocrataVoteSetsFile | null = null,
): Promise<{ datasets: KindManifest['datasets']; credits: string[] }> {
  const carriedKeys = new Set(rows.roll_calls.map((row) => row.body_key));
  const carried = bodies
    .filter((body) => body.tier === 'local' && carriedKeys.has(body.key))
    .sort((a, b) => a.sort - b.sort || byteOrder(a.key, b.key));
  const minutes = (rows.record_bodies ?? [])
    .filter((body) => body.source_key.startsWith(MINUTES_BODY_PREFIX))
    .filter((body) => carriedKeys.has(body.source_key));
  const odwBodies = (rows.record_bodies ?? [])
    .filter((body) => body.source_key.startsWith(ODW_BODY_PREFIX))
    .filter((body) => carriedKeys.has(body.source_key));
  const datasets: KindManifest['datasets'] = {};
  const credits: string[] = [];
  const byId = new Map(sources.map((entry) => [entry.id, entry]));
  const sourceOf = (id: string) => {
    const source = byId.get(id);
    if (source === undefined || source.forbidden || source.link_only === true) {
      throw new AttributionSourceMissing(id);
    }
    return source;
  };
  if (carried.length > 0) {
    const newest = await newestFinish(
      ctx,
      LOCAL_STAGE,
      carried.map((body) => body.state ?? body.scope),
    );
    for (const body of carried) {
      const id = localDatasetId(body, sources, voteSets);
      const source = sourceOf(id);
      credits.push(`${body.name}: ${source.attribution ?? source.publisher}`);
      if (newest === null || datasets[id] !== undefined) continue;
      const day = newest.slice(0, 10);
      datasets[id] = { edition: day, downloaded_on: day, source_url: datasetUrl(body, source.url) };
    }
  }
  if (odwBodies.length > 0) {
    const source = sourceOf(ODW_SOURCE_ID);
    const newest = await newestFinish(
      ctx,
      LOCAL_STAGE,
      odwBodies.map((body) => body.state ?? body.scope),
    );
    const day = newest !== null ? newest.slice(0, 10) : ctx.today;
    credits.push(`${source.attribution ?? ODW_ATTRIBUTION}, retrieved ${day}`);
    if (datasets[ODW_SOURCE_ID] === undefined) {
      datasets[ODW_SOURCE_ID] = {
        edition: day,
        downloaded_on: day,
        source_url: source.url,
      };
    }
  }
  if (minutes.length > 0) {
    sourceOf(MINUTES_SOURCE_ID);
    const hosts = [...new Set(minutes.flatMap((body) => body.official_hosts))].sort(byteOrder);
    credits.push(`Minutes published by each government on its own site: ${hosts.join(', ')}`);
    const newest = await newestFinish(
      ctx,
      MINUTES_STAGE,
      minutes.map((body) => body.state ?? body.scope),
    );
    const [first] = hosts;
    if (newest !== null && first !== undefined) {
      const day = newest.slice(0, 10);
      datasets[MINUTES_SOURCE_ID] = {
        edition: day,
        downloaded_on: day,
        source_url: `https://${first}/`,
      };
    }
  }
  return { datasets, credits };
}
