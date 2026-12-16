// What stage 13's ingest reads from earlier stages: the person keys of the newest published full
// bundle and the legislator ids that reach the Senate's and Voteview's member ids. No money row is
// read here (INV-77).
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import { BundleManifestSchema, BundlePointerSchema, SourceKeySchema } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import { readDelimited } from '../lib/csv.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { CONGRESS_DATASET, LEGISLATORS_FILE, loadLegislators } from '../sources/congress.ts';
import {
  CONGRESS_TERMS_DATASET,
  LEGISLATORS_HISTORICAL_FILE,
  parsePastCongress,
} from '../sources/congress-terms.ts';
import type { PastCongressMember } from '../sources/congress-terms.ts';
import { DatasetFileMissingError } from '../sources/dataset.ts';

const PersonRowSchema = z.looseObject({ source_key: SourceKeySchema });

/** A columns the legislator file must hold for the ingest, named when it is missing. */
export class LegislatorColumnError extends Error {
  override readonly name = 'LegislatorColumnError';
  readonly column: string;

  constructor(column: string) {
    super(`the legislators file has no ${column} column`);
    this.column = column;
  }
}

type Missing = 'pointer' | 'manifest' | 'people_file';

function missing(ctx: RunContext, reason: Missing): null {
  ctx.log.warn('records.people_index_missing', { reason });
  return null;
}

/** A manifest path resolved against its bundle folder; null when it leaves `bundles/`. */
function bundleKey(version: string, path: string): string | null {
  const key = posix.normalize(posix.join(`bundles/${version}`, path));
  return key.startsWith('bundles/') && !key.split('/').includes('..') ? key : null;
}

async function manifestOf(ctx: RunContext, manifestKey: string): Promise<BundleManifest | null> {
  try {
    return await ctx.bucket.getJson(manifestKey, BundleManifestSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}

/**
 * Every person key of the newest published `full` bundle: its pointer, its manifest and each
 * `people` file the manifest lists, checked against the manifest's hash. Null, with one
 * `records.people_index_missing` line, when the pointer, the manifest or a people file is absent
 * or invalid. The ingest only counts member keys with no person; it filters nothing.
 */
export async function loadPublishedPeopleKeys(
  ctx: RunContext,
): Promise<{ version: string; keys: ReadonlySet<string> } | null> {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) {
    return missing(ctx, 'pointer');
  }
  const manifest = await manifestOf(ctx, pointer.manifest);
  if (manifest === null) {
    return missing(ctx, 'manifest');
  }
  const entries = manifest.files.filter((file) => file.name === 'people');
  if (entries.length === 0) {
    return missing(ctx, 'people_file');
  }
  const keys = new Set<string>();
  for (const entry of entries) {
    const key = bundleKey(manifest.version, entry.path);
    const bytes = key === null ? null : await ctx.bucket.getBytes(key);
    if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
      return missing(ctx, 'people_file');
    }
    for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), PersonRowSchema)) {
      keys.add(row.source_key);
    }
  }
  return { version: manifest.version, keys };
}

const DATASET_EDITION = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/;

/** The newest stored edition of a dataset whose folder holds `file`; null when none does. */
async function newestEdition(
  ctx: RunContext,
  dataset: string,
  file: string,
): Promise<string | null> {
  const prefix = bucketKeys.datasetPrefix(dataset);
  const editions: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const rest = info.key.slice(prefix.length).split('/');
    const [edition = '', name = ''] = rest;
    if (rest.length === 2 && name === file && DATASET_EDITION.test(edition)) {
      editions.push(edition);
    }
  }
  editions.sort();
  return editions.at(-1) ?? null;
}

/** The text of the newest stored edition of the legislators file; downloads today's when none is stored. */
async function newestLegislatorsText(ctx: RunContext): Promise<string> {
  const newest = await newestEdition(ctx, CONGRESS_DATASET, LEGISLATORS_FILE);
  if (newest === null) {
    return (await loadLegislators(ctx)).text;
  }
  const key = bucketKeys.dataset(CONGRESS_DATASET, newest, LEGISLATORS_FILE);
  const bytes = await ctx.bucket.getBytes(key);
  if (bytes === null) {
    throw new DatasetFileMissingError(key);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

const BIOGUIDE = /^[A-Z]\d{6}$/;
const LIS = /^S\d{3}$/;
const ICPSR = /^[1-9]\d{0,7}$/;

export type LegislatorIds = {
  bioguideByLis: ReadonlyMap<string, string>;
  bioguideByIcpsr: ReadonlyMap<number, string>;
};

/**
 * The newest stored edition of `legislators-historical.yaml`, which the people stage downloads
 * (D-1024); null when none is stored. It is never downloaded here.
 */
async function newestPastLegislatorsText(ctx: RunContext): Promise<string | null> {
  const newest = await newestEdition(ctx, CONGRESS_TERMS_DATASET, LEGISLATORS_HISTORICAL_FILE);
  if (newest === null) return null;
  const bytes = await ctx.bucket.getBytes(
    bucketKeys.dataset(CONGRESS_TERMS_DATASET, newest, LEGISLATORS_HISTORICAL_FILE),
  );
  return bytes === null ? null : new TextDecoder('utf-8').decode(bytes);
}

/**
 * The Senate's `lis_member_id` and Voteview's `icpsr` to bioguide ids, from the newest edition of
 * the `congress-legislators` dataset. Its reader does not expose either column, so they are read
 * here; a file without `bioguide_id`, `lis_id` or `icpsr_id` fails naming the column. A row with an
 * empty or malformed id gives no entry for that id.
 *
 * The past members of `legislators-historical.yaml` whose terms reach 2017-01-03 add their LIS and
 * ICPSR ids, so a former senator's vote maps (D-1024); the current file wins where both name an id.
 * When no edition of that file is stored, or it does not parse, one
 * `records.past_legislators_missing` line is written and the current ids alone are returned.
 */
export async function loadLegislatorIds(ctx: RunContext): Promise<LegislatorIds> {
  const current = await parseLegislatorIds(await newestLegislatorsText(ctx));
  const pastText = await newestPastLegislatorsText(ctx);
  if (pastText === null) {
    ctx.log.warn('records.past_legislators_missing', { reason: 'no_edition' });
    return current;
  }
  const past = parsePastCongress(pastText);
  if (!past.ok) {
    ctx.log.warn('records.past_legislators_missing', { reason: 'unreadable' });
    return current;
  }
  return withPastIds(current, past.members);
}

/** The current ids with the past members' LIS and ICPSR ids added where the current file has none. */
export function withPastIds(
  current: LegislatorIds,
  past: readonly PastCongressMember[],
): LegislatorIds {
  const bioguideByLis = new Map<string, string>();
  const bioguideByIcpsr = new Map<number, string>();
  for (const member of past) {
    if (member.ids.lis !== null) bioguideByLis.set(member.ids.lis, member.bioguide);
    if (member.ids.icpsr !== null) bioguideByIcpsr.set(member.ids.icpsr, member.bioguide);
  }
  for (const [lis, bioguide] of current.bioguideByLis) bioguideByLis.set(lis, bioguide);
  for (const [icpsr, bioguide] of current.bioguideByIcpsr) bioguideByIcpsr.set(icpsr, bioguide);
  return { bioguideByLis, bioguideByIcpsr };
}

/** The two id maps of one legislators file's text (see loadLegislatorIds). */
export async function parseLegislatorIds(textValue: string): Promise<{
  bioguideByLis: ReadonlyMap<string, string>;
  bioguideByIcpsr: ReadonlyMap<number, string>;
}> {
  const bioguideByLis = new Map<string, string>();
  const bioguideByIcpsr = new Map<number, string>();
  let columns: { bioguide: number; lis: number; icpsr: number } | null = null;
  for await (const { record } of readDelimited(Readable.from([Buffer.from(textValue, 'utf8')]), {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (columns === null) {
      const header = record.map((name) => name.trim());
      const at = (name: string): number => {
        const position = header.indexOf(name);
        if (position < 0) throw new LegislatorColumnError(name);
        return position;
      };
      columns = { bioguide: at('bioguide_id'), lis: at('lis_id'), icpsr: at('icpsr_id') };
      continue;
    }
    const bioguide = (record[columns.bioguide] ?? '').trim();
    if (!BIOGUIDE.test(bioguide)) continue;
    const lis = (record[columns.lis] ?? '').trim();
    if (LIS.test(lis)) bioguideByLis.set(lis, bioguide);
    const icpsr = (record[columns.icpsr] ?? '').trim();
    if (ICPSR.test(icpsr)) bioguideByIcpsr.set(Number(icpsr), bioguide);
  }
  return { bioguideByLis, bioguideByIcpsr };
}
