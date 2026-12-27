// The CISA .gov domain registry (`current-full.csv` of cisagov/dotgov-data), read for website
// discovery (D-320): the domain, its type, its organization, city and state. The security contact
// column is never read into a value.
import { createHash } from 'node:crypto';
import { IsoDateSchema } from '@citizenrun/shared';
import { addDays } from '@citizenrun/rules';
import { parse } from 'csv-parse/sync';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema, readEditionRecord } from './dataset.ts';
import type { EditionRecord } from './dataset.ts';

export const SOURCE_IDS = ['dotgov-domains'] as const;

export const DOTGOV_DATASET = 'dotgov-domains';
export const DOTGOV_FILE = 'current-full.csv';
export const DOTGOV_URL =
  'https://raw.githubusercontent.com/cisagov/dotgov-data/main/current-full.csv';
/** An edition at most this many days old is read without a request. */
export const DOTGOV_FRESH_DAYS = 30;
const DOTGOV_MAX_BYTES = 50_000_000;

/** The file's header, as data/sources.yaml records it; any other header fails the read. */
export const DOTGOV_HEADER = [
  'Domain name',
  'Domain type',
  'Organization name',
  'Suborganization name',
  'City',
  'State',
  'Security contact email',
] as const;

/** The domain types of local governments; federal, state, tribal and interstate rows are not read. */
export const DOTGOV_LOCAL_TYPES: ReadonlySet<string> = new Set([
  'City',
  'County',
  'School District',
  'Special District',
  'Independent Intercity',
]);

const CANONICAL_LOCAL_TYPES: Readonly<Record<string, string>> = {
  city: 'City',
  county: 'County',
  'school district': 'School District',
  'special district': 'Special District',
  'independent intercity': 'Independent Intercity',
};

export type DotgovRow = {
  readonly domain: string;
  readonly domainType: string;
  readonly organization: string;
  readonly city: string | null;
  readonly state: string;
};

/** A registry file whose header is not the recorded one, or that is not CSV. */
export class DotgovFormatError extends Error {
  override readonly name = 'DotgovFormatError';
}

const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+gov$/;
const STATE = /^[A-Z]{2}$/;

// The columns read, by their place in the recorded header; the contact column is not among them.
const AT_DOMAIN = DOTGOV_HEADER.indexOf('Domain name');
const AT_TYPE = DOTGOV_HEADER.indexOf('Domain type');
const AT_ORGANIZATION = DOTGOV_HEADER.indexOf('Organization name');
const AT_CITY = DOTGOV_HEADER.indexOf('City');
const AT_STATE = DOTGOV_HEADER.indexOf('State');

/**
 * The local government rows of the registry file: a row of one of the five local domain types
 * with a `.gov` domain, an organization and a two-letter state. The header must be the recorded
 * one, column for column.
 */
export function readDotgov(bytes: Uint8Array, wholeUnitsOnly = false): DotgovRow[] {
  let records: string[][];
  try {
    records = parse(Buffer.from(bytes).toString('utf8'), {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
    });
  } catch {
    throw new DotgovFormatError('the registry file is not CSV');
  }
  const [header, ...data] = records;
  if (
    header?.length !== DOTGOV_HEADER.length ||
    header.some((column, index) => column.trim() !== DOTGOV_HEADER[index])
  ) {
    throw new DotgovFormatError('the registry header is not the recorded one');
  }
  const rows: DotgovRow[] = [];
  for (const record of data) {
    const cell = (index: number): string => (record[index] ?? '').replace(/\s+/g, ' ').trim();
    if (
      wholeUnitsOnly &&
      (record.length !== DOTGOV_HEADER.length ||
        cell(DOTGOV_HEADER.indexOf('Suborganization name')) !== '')
    )
      continue;
    const domain = cell(AT_DOMAIN).toLowerCase();
    // The current directory spells district and intercity labels in sentence case.
    // Keep the canonical labels for joins and reject unknown government types.
    const domainType = CANONICAL_LOCAL_TYPES[cell(AT_TYPE).toLowerCase()] ?? '';
    const organization = cell(AT_ORGANIZATION);
    const state = cell(AT_STATE).toUpperCase();
    if (
      !DOTGOV_LOCAL_TYPES.has(domainType) ||
      !DOMAIN.test(domain) ||
      organization === '' ||
      !STATE.test(state)
    ) {
      continue;
    }
    const city = cell(AT_CITY);
    rows.push({ domain, domainType, organization, city: city === '' ? null : city, state });
  }
  return rows;
}

export type DotgovEdition = {
  readonly edition: string;
  readonly key: string;
  readonly sourceUrl: string;
};

type StoredEdition = DotgovEdition & { readonly record: EditionRecord };

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The editions under datasets/dotgov-domains/ whose record lists the file and whose file is stored,
 * the newest first. A record that cannot be read fails, unless `skipUnreadable` passes over it.
 */
async function* storedEditions(
  ctx: RunContext,
  skipUnreadable = false,
): AsyncGenerator<StoredEdition> {
  const prefix = `datasets/${DOTGOV_DATASET}/`;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(prefix)) {
    const edition = info.key.slice(prefix.length).split('/')[0];
    if (edition !== undefined && IsoDateSchema.safeParse(edition).success) editions.add(edition);
  }
  for (const edition of [...editions].sort(byteOrder).reverse()) {
    let record: EditionRecord | null;
    try {
      record = await readEditionRecord(ctx, DOTGOV_DATASET, edition);
    } catch (error) {
      if (!skipUnreadable || !(error instanceof BucketJsonError)) throw error;
      ctx.log.warn('bodies.dotgov_unreadable', { edition });
      continue;
    }
    if (record?.files.some((file) => file.name === DOTGOV_FILE) !== true) continue;
    const key = bucketKeys.dataset(DOTGOV_DATASET, edition, DOTGOV_FILE);
    if ((await ctx.bucket.head(key)) !== null) {
      yield { edition, key, sourceUrl: record.source_url, record };
    }
  }
}

async function newestEdition(ctx: RunContext): Promise<StoredEdition | null> {
  for await (const stored of storedEditions(ctx)) return stored;
  return null;
}

/**
 * Body discovery is a reader of the monthly base job's verified directory. Never
 * start a competing download, use a stale result, or substitute a guessed host. `freshDays` is the
 * age at which a reader takes the directory as stale. An edition that is not intact or cannot be read
 * is passed over for the newest one before it that is, within the same age.
 */
export async function storedUnitDomains(ctx: RunContext, freshDays = DOTGOV_FRESH_DAYS) {
  for await (const stored of storedEditions(ctx, true)) {
    const rows = await readIntact(ctx, stored, freshDays);
    if (rows !== null) return { edition: stored.edition, rows };
  }
  return null;
}

async function readIntact(
  ctx: RunContext,
  { record, edition, key }: StoredEdition,
  freshDays: number,
): Promise<DotgovRow[] | null> {
  const [file] = record.files;
  const day = record.confirmed_on ?? record.downloaded_on;
  if (
    !file ||
    file.name !== DOTGOV_FILE ||
    file.url !== DOTGOV_URL ||
    record.files.length !== 1 ||
    record.dataset !== DOTGOV_DATASET ||
    record.source_url !== DOTGOV_URL ||
    record.seeded ||
    record.edition !== edition ||
    record.downloaded_on !== edition ||
    day < edition ||
    day > ctx.today ||
    addDays(day, freshDays) < ctx.today ||
    file.bytes < 1 ||
    file.bytes > DOTGOV_MAX_BYTES
  )
    return null;
  const bytes = await ctx.bucket.getBytes(key);
  if (
    !bytes ||
    bytes.byteLength !== file.bytes ||
    createHash('sha256').update(bytes).digest('hex') !== file.sha256
  )
    return null;
  try {
    const rows = readDotgov(bytes, true);
    if (rows.length > 0) return rows;
  } catch (error) {
    if (!(error instanceof DotgovFormatError)) throw error;
  }
  ctx.log.warn('bodies.dotgov_unreadable', { edition });
  return null;
}

const HTML = /^text\/html\b/i;

function asEdition(stored: StoredEdition | null): DotgovEdition | null {
  return stored === null
    ? null
    : { edition: stored.edition, key: stored.key, sourceUrl: stored.sourceUrl };
}

/**
 * The newest stored edition when it is at most 30 days old; otherwise a conditional download
 * through the fetcher's dataset class to `datasets/dotgov-domains/<today>/current-full.csv`. On a
 * 304 the newest edition is kept and its record notes the day it was confirmed; on a refusal, a
 * challenge, an error or an HTML page, the newest edition, else null.
 */
export async function ensureDotgovEdition(ctx: RunContext): Promise<DotgovEdition | null> {
  const newest = await newestEdition(ctx);
  if (newest !== null && addDays(newest.edition, DOTGOV_FRESH_DAYS) >= ctx.today) {
    ctx.log.info('dotgov.edition', { edition: newest.edition, outcome: 'fresh' });
    return asEdition(newest);
  }
  const listed = newest?.record.files.find((file) => file.name === DOTGOV_FILE) ?? null;
  const partKey = bucketKeys.dataset(DOTGOV_DATASET, ctx.today, `${DOTGOV_FILE}.part-${ctx.runId}`);
  let result;
  try {
    result = await ctx.fetcher.download(
      {
        url: DOTGOV_URL,
        class: 'dataset',
        maxBytes: DOTGOV_MAX_BYTES,
        ...(listed === null
          ? {}
          : { conditional: { etag: listed.etag, lastModified: listed.last_modified } }),
      },
      partKey,
    );
  } catch (error) {
    await ctx.bucket.delete([partKey]);
    throw error;
  }
  if (result.kind === 'not_modified' && newest !== null) {
    await ctx.bucket.delete([partKey]);
    const confirmed = newest.record.confirmed_on ?? newest.record.downloaded_on;
    if (confirmed < ctx.today) {
      await ctx.bucket.putJson(
        bucketKeys.dataset(DOTGOV_DATASET, newest.edition, EDITION_RECORD_FILE),
        { ...newest.record, confirmed_on: ctx.today },
        EditionRecordSchema,
      );
      await readEditionRecord(ctx, DOTGOV_DATASET, newest.edition);
    }
    ctx.log.info('dotgov.edition', { edition: newest.edition, outcome: 'confirmed' });
    return asEdition(newest);
  }
  if (result.kind !== 'ok' || HTML.test(result.contentType ?? '')) {
    await ctx.bucket.delete([partKey]);
    ctx.log.info('dotgov.edition', {
      edition: newest?.edition ?? null,
      outcome: 'kept',
      answer: result.kind === 'ok' ? 'page' : result.kind,
    });
    return asEdition(newest);
  }
  const part = await ctx.bucket.getStream(partKey);
  if (part === null) return asEdition(newest);
  const key = bucketKeys.dataset(DOTGOV_DATASET, ctx.today, DOTGOV_FILE);
  const written = await ctx.bucket.putStream(key, part.body, result.contentType ?? 'text/csv');
  await ctx.bucket.delete([partKey]);
  const record: EditionRecord = {
    dataset: DOTGOV_DATASET,
    edition: ctx.today,
    downloaded_on: ctx.today,
    source_url: DOTGOV_URL,
    seeded: false,
    files: [
      {
        name: DOTGOV_FILE,
        url: DOTGOV_URL,
        sha256: written.sha256,
        bytes: written.bytes,
        etag: result.etag,
        last_modified: result.lastModified,
      },
    ],
  };
  await ctx.bucket.putJson(
    bucketKeys.dataset(DOTGOV_DATASET, ctx.today, EDITION_RECORD_FILE),
    record,
    EditionRecordSchema,
  );
  await readEditionRecord(ctx, DOTGOV_DATASET, ctx.today);
  ctx.log.info('dotgov.edition', { edition: ctx.today, outcome: 'downloaded' });
  return { edition: ctx.today, key, sourceUrl: DOTGOV_URL };
}

/** The registry's local government rows of the newest edition, or null when there is none. */
export async function loadDotgov(
  ctx: RunContext,
): Promise<{ edition: DotgovEdition; rows: readonly DotgovRow[] } | null> {
  const edition = await ensureDotgovEdition(ctx);
  if (edition === null) return null;
  const bytes = await ctx.bucket.getBytes(edition.key);
  if (bytes === null) return null;
  return { edition, rows: readDotgov(bytes) };
}
