// The House Clerk's yearly financial disclosure index (D-942 O-M): `<YYYY>FD.zip` for every year
// from HOUSE_FD_FIRST_YEAR to the current one, each downloaded through the fetcher into
// `datasets/house-fd/<edition>/` with a conditional request on the newest stored copy, and its XML
// index read into typed facts with the link to the filed document. The filed PDFs are linked, never
// fetched, and nothing of a filing's contents is read. The filer's name parts are kept in memory for
// matching only and are never logged; the honorific prefix is read past and dropped.
import type { Readable } from 'node:stream';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { parseXml } from '../lib/xml.ts';
import { ZipStreamError, readZipSequential } from '../lib/zip-stream.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema, readEditionRecord } from './dataset.ts';
import type { EditionRecord } from './dataset.ts';
import { appendAll } from '../lib/arrays.ts';

export const SOURCE_IDS = ['house-fd'] as const;

export const HOUSE_FD_ID = 'house-fd';

/** The dataset id under `datasets/`. */
export const HOUSE_FD_DATASET = 'house-fd';

export const HOUSE_FD_HOST = 'disclosures-clerk.house.gov';

/** The first year of the index read; every year from it to the current one is read (D-1016). */
export const HOUSE_FD_FIRST_YEAR = 2018;

/** The largest yearly zip the download accepts. */
export const HOUSE_FD_MAX_BYTES = 50_000_000;

const ORIGIN = `https://${HOUSE_FD_HOST}`;

/** One filing of the index: its facts and the link to the filed document, nothing of its contents. */
export type HouseFdFiling = {
  docId: string; // digits, as the index gives it
  year: number; // the index's year
  filingType: string; // the index's code, as filed
  filedOn: string | null; // YYYY-MM-DD
  stateDistrict: string | null; // e.g. 'CA12'; 'CA00' or 'ATL' forms kept as filed
  lastName: string;
  firstName: string;
  suffix: string | null; // memory only until matched; never logged
  documentUrl: string; // the filing's PDF on the Clerk's host
};

export type HouseFdRead = {
  filings: HouseFdFiling[];
  /** The edition each year was read from. A year that could not be read has no entry. */
  editions: Record<number, string>;
  /** True when any year's index was downloaded as a new edition in this run. */
  changed: boolean;
  /** Rule codes with the year or document id they concern; never a name. */
  faults: string[];
};

/** An index whose elements are not the ones the reader knows. Carries no value of the file. */
export class HouseFdIndexChangedError extends Error {
  override readonly name = 'HouseFdIndexChangedError';
  readonly code = 'house_fd_index_changed';
  readonly detail: string;

  constructor(detail: string) {
    super(`house_fd_index_changed: ${detail}`);
    this.detail = detail;
  }
}

/** The element names of one `Member` row, in the index's order. */
const MEMBER_FIELDS = [
  'Prefix',
  'Last',
  'First',
  'Suffix',
  'FilingType',
  'StateDst',
  'Year',
  'FilingDate',
  'DocID',
] as const;
const MEMBER_FIELD_SET: ReadonlySet<string> = new Set(MEMBER_FIELDS);

const DOC_ID = /^\d{1,12}$/;
const FILING_TYPE = /^[A-Z]{1,2}$/;
const ROW_YEAR = /^\d{4}$/;
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const MAX_NAME = 200;
const MAX_STATE_DISTRICT = 20;
const BOM = '﻿';
const HTML = /^text\/html\b/i;

/** `<YYYY>FD.zip`, the yearly file's name. */
export function houseFdZipFile(year: number): string {
  return `${String(year)}FD.zip`;
}

/** The yearly zip's URL (the `url_template` of the source's entry). */
export function houseFdZipUrl(year: number): string {
  return `${ORIGIN}/public_disc/financial-pdfs/${houseFdZipFile(year)}`;
}

/** Every year from HOUSE_FD_FIRST_YEAR to the current year of `today` (YYYY-MM-DD), oldest first. */
export function houseFdYears(today: string): number[] {
  const current = Number(today.slice(0, 4));
  if (!Number.isInteger(current) || current < 2000) {
    throw new RangeError('houseFdYears needs a YYYY-MM-DD date');
  }
  const years: number[] = [];
  for (let year = HOUSE_FD_FIRST_YEAR; year <= current; year += 1) {
    years.push(year);
  }
  return years;
}

/**
 * The filed document on the Clerk's host: a periodic transaction report under the
 * transaction-report path, every other filing under the financial-disclosure path.
 */
export function houseFdDocumentUrl(year: number, docId: string, filingType: string): string {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new RangeError('a filing year has four digits');
  }
  if (!DOC_ID.test(docId)) {
    throw new RangeError('a document id is digits');
  }
  const folder = filingType === 'P' ? 'ptr-pdfs' : 'financial-pdfs';
  return `${ORIGIN}/public_disc/${folder}/${String(year)}/${docId}.pdf`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `M/D/YYYY` as `YYYY-MM-DD`; null for an empty value; throws for anything else. */
function isoDate(value: string): string | null {
  if (value === '') {
    return null;
  }
  const match = US_DATE.exec(value);
  if (match === null) {
    throw new HouseFdIndexChangedError('FilingDate is not M/D/YYYY');
  }
  const [, month = '', day = '', year = ''] = match;
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso) {
    throw new HouseFdIndexChangedError('FilingDate is not a calendar date');
  }
  return iso;
}

function nameText(value: string, element: string): string {
  if (value.length > MAX_NAME) {
    throw new HouseFdIndexChangedError(`${element} is longer than a name`);
  }
  return value;
}

function filingOf(row: unknown, year: number): HouseFdFiling {
  if (!isRecord(row)) {
    throw new HouseFdIndexChangedError('a Member is not an element of fields');
  }
  for (const key of Object.keys(row)) {
    if (!MEMBER_FIELD_SET.has(key)) {
      throw new HouseFdIndexChangedError('a Member has an element the reader does not know');
    }
  }
  const text: Partial<Record<(typeof MEMBER_FIELDS)[number], string>> = {};
  for (const field of MEMBER_FIELDS) {
    const value = row[field];
    if (typeof value !== 'string') {
      throw new HouseFdIndexChangedError(`a Member has no ${field} text`);
    }
    text[field] = value.trim();
  }
  const docId = text.DocID ?? '';
  const filingType = text.FilingType ?? '';
  if (!DOC_ID.test(docId)) {
    throw new HouseFdIndexChangedError('DocID is not digits');
  }
  if (!FILING_TYPE.test(filingType)) {
    throw new HouseFdIndexChangedError('FilingType is not a code');
  }
  if (!ROW_YEAR.test(text.Year ?? '')) {
    throw new HouseFdIndexChangedError('Year is not a year');
  }
  const stateDistrict = text.StateDst ?? '';
  if (stateDistrict.length > MAX_STATE_DISTRICT) {
    throw new HouseFdIndexChangedError('StateDst is longer than a district');
  }
  const suffix = nameText(text.Suffix ?? '', 'Suffix');
  return {
    docId,
    year,
    filingType,
    filedOn: isoDate(text.FilingDate ?? ''),
    stateDistrict: stateDistrict === '' ? null : stateDistrict,
    lastName: nameText(text.Last ?? '', 'Last'),
    firstName: nameText(text.First ?? '', 'First'),
    suffix: suffix === '' ? null : suffix,
    documentUrl: houseFdDocumentUrl(year, docId, filingType),
  };
}

function sameFiling(a: HouseFdFiling, b: HouseFdFiling): boolean {
  return (
    a.docId === b.docId &&
    a.year === b.year &&
    a.filingType === b.filingType &&
    a.filedOn === b.filedOn &&
    a.stateDistrict === b.stateDistrict &&
    a.lastName === b.lastName &&
    a.firstName === b.firstName &&
    a.suffix === b.suffix
  );
}

/**
 * The filings of one year's XML index, in the index's order, a row listed twice with the same
 * facts kept once. Throws HouseFdIndexChangedError when the root, a row or a value is not the
 * layout the source's `fields` name.
 */
export function parseHouseFdIndex(xml: string, year: number): HouseFdFiling[] {
  const doc = parseXml(xml.startsWith(BOM) ? xml.slice(BOM.length) : xml);
  if (!isRecord(doc)) {
    throw new HouseFdIndexChangedError('the index is not an XML document');
  }
  for (const key of Object.keys(doc)) {
    if (key !== '?xml' && key !== 'FinancialDisclosure') {
      throw new HouseFdIndexChangedError('the index has a root the reader does not know');
    }
  }
  const root = doc['FinancialDisclosure'];
  if (root === undefined) {
    throw new HouseFdIndexChangedError('the index has no FinancialDisclosure root');
  }
  if (root === '') {
    return [];
  }
  if (!isRecord(root)) {
    throw new HouseFdIndexChangedError('FinancialDisclosure is not an element of rows');
  }
  for (const key of Object.keys(root)) {
    if (key !== 'Member') {
      throw new HouseFdIndexChangedError(
        'FinancialDisclosure has an element the reader does not know',
      );
    }
  }
  const members = root['Member'];
  const rows: unknown[] = members === undefined ? [] : Array.isArray(members) ? members : [members];
  const filings: HouseFdFiling[] = [];
  for (const row of rows) {
    const filing = filingOf(row, year);
    if (!filings.some((seen) => sameFiling(seen, filing))) {
      filings.push(filing);
    }
  }
  return filings;
}

type StoredCopy = {
  readonly edition: string;
  readonly key: string;
  readonly record: EditionRecord;
  readonly listed: EditionRecord['files'][number];
};

/** The edition folders under `datasets/house-fd/`, newest first. */
async function storedEditions(ctx: RunContext): Promise<string[]> {
  const prefix = bucketKeys.datasetPrefix(HOUSE_FD_DATASET);
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(prefix)) {
    const edition = info.key.slice(prefix.length).split('/')[0];
    if (edition !== undefined && edition !== '') {
      editions.add(edition);
    }
  }
  return [...editions].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

/** The newest edition whose record lists `file` and holds it, or null. */
async function newestStored(
  ctx: RunContext,
  editions: readonly string[],
  file: string,
): Promise<StoredCopy | null> {
  for (const edition of editions) {
    const record = await readEditionRecord(ctx, HOUSE_FD_DATASET, edition);
    const listed = record?.files.find((entry) => entry.name === file);
    if (record === null || listed === undefined) {
      continue;
    }
    const key = bucketKeys.dataset(HOUSE_FD_DATASET, edition, file);
    if ((await ctx.bucket.head(key)) !== null) {
      return { edition, key, record, listed };
    }
  }
  return null;
}

async function writeRecord(ctx: RunContext, record: EditionRecord): Promise<void> {
  await ctx.bucket.putJson(
    bucketKeys.dataset(HOUSE_FD_DATASET, record.edition, EDITION_RECORD_FILE),
    record,
    EditionRecordSchema,
  );
  // Read back so the run's record cache, which `datasetEntry` reads, holds the new record.
  await readEditionRecord(ctx, HOUSE_FD_DATASET, record.edition);
}

/** A revalidation is a fetch: the record keeps the day the copy was confirmed (D-968). */
async function confirm(ctx: RunContext, stored: StoredCopy): Promise<void> {
  const record = stored.record;
  if ((record.confirmed_on ?? record.downloaded_on) < ctx.today) {
    await writeRecord(ctx, { ...record, confirmed_on: ctx.today });
  }
}

type YearCopy =
  | { readonly key: string; readonly edition: string; readonly isNew: boolean }
  | { readonly failed: string };

/**
 * One year's zip: a conditional download on the newest stored copy into
 * `datasets/house-fd/<today>/<YYYY>FD.zip`. A 304, or a body that hashes to the stored copy,
 * reads the stored copy; anything else but a zip is `failed`, and the stored copy stays as it was.
 */
async function ensureYear(
  ctx: RunContext,
  year: number,
  stored: StoredCopy | null,
): Promise<YearCopy> {
  const file = houseFdZipFile(year);
  const url = houseFdZipUrl(year);
  const partKey = bucketKeys.dataset(HOUSE_FD_DATASET, ctx.today, `${file}.part-${ctx.runId}`);
  let result;
  try {
    result = await ctx.fetcher.download(
      {
        url,
        class: 'dataset',
        maxBytes: HOUSE_FD_MAX_BYTES,
        ...(stored === null
          ? {}
          : {
              conditional: { etag: stored.listed.etag, lastModified: stored.listed.last_modified },
            }),
      },
      partKey,
    );
  } catch (error) {
    await ctx.bucket.delete([partKey]);
    throw error;
  }
  switch (result.kind) {
    case 'not_modified':
      await ctx.bucket.delete([partKey]);
      if (stored === null) {
        return { failed: 'not_modified_without_file' };
      }
      await confirm(ctx, stored);
      return { key: stored.key, edition: stored.edition, isNew: false };
    case 'ok': {
      if (HTML.test(result.contentType ?? '')) {
        // A page where the zip was expected is a gate or an error page, never parsed (D-331 rule 2).
        await ctx.bucket.delete([partKey]);
        return { failed: 'needs_seed' };
      }
      if (stored !== null && stored.listed.sha256 === result.sha256) {
        await ctx.bucket.delete([partKey]);
        await confirm(ctx, stored);
        return { key: stored.key, edition: stored.edition, isNew: false };
      }
      const part = await ctx.bucket.getStream(partKey);
      if (part === null) {
        return { failed: 'part_missing' };
      }
      const key = bucketKeys.dataset(HOUSE_FD_DATASET, ctx.today, file);
      const written = await ctx.bucket.putStream(
        key,
        part.body,
        result.contentType ?? 'application/zip',
      );
      await ctx.bucket.delete([partKey]);
      const today = await readEditionRecord(ctx, HOUSE_FD_DATASET, ctx.today);
      const files = (today?.files ?? []).filter((entry) => entry.name !== file);
      files.push({
        name: file,
        url,
        sha256: written.sha256,
        bytes: written.bytes,
        etag: result.etag,
        last_modified: result.lastModified,
      });
      files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      await writeRecord(ctx, {
        dataset: HOUSE_FD_DATASET,
        edition: ctx.today,
        downloaded_on: ctx.today,
        source_url: today?.source_url ?? url,
        seeded: today?.seeded ?? false,
        files,
      });
      return { key, edition: ctx.today, isNew: true };
    }
    case 'disallowed':
      await ctx.bucket.delete([partKey]);
      return { failed: result.reason };
    case 'challenge':
      await ctx.bucket.delete([partKey]);
      return { failed: 'challenge' };
    case 'error':
      await ctx.bucket.delete([partKey]);
      return { failed: result.reason };
  }
}

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

/** The `<YYYY>FD.xml` entry of a stored zip as text, or null when the zip has none. */
async function indexXml(ctx: RunContext, key: string, year: number): Promise<string | null> {
  const found = await ctx.bucket.getStream(key);
  if (found === null) {
    return null;
  }
  const wanted = `${String(year)}fd.xml`;
  let xml: string | null = null;
  try {
    await readZipSequential(found.body, async (name, open) => {
      const base = name.slice(name.lastIndexOf('/') + 1).toLowerCase();
      if (base !== wanted) {
        return 'skip';
      }
      xml = (await readAll(open())).toString('utf8');
      return 'stop';
    });
  } finally {
    found.body.destroy();
  }
  return xml;
}

/**
 * Reads each year's index (PIPE-fetch, `dataset` class, conditional on the newest stored copy) and
 * returns its filings. A year whose request fails is read from its stored copy when there is one
 * (`house_fd_stale`), and otherwise left out (`house_fd_year_failed`); a year whose index cannot be
 * read is left out with its rule code. A document id listed with different facts is left out
 * everywhere (`house_fd_doc_conflict`), since the row it belongs to is not known.
 */
export async function readHouseFd(ctx: RunContext, years: readonly number[]): Promise<HouseFdRead> {
  const editions: Record<number, string> = {};
  const faults: string[] = [];
  const read: HouseFdFiling[] = [];
  let changed = false;
  const stored = await storedEditions(ctx);
  for (const year of [...new Set(years)].sort((a, b) => a - b)) {
    const tag = String(year);
    const previous = await newestStored(ctx, stored, houseFdZipFile(year));
    const copy = await ensureYear(ctx, year, previous);
    let key: string;
    let edition: string;
    if ('failed' in copy) {
      if (previous === null) {
        faults.push(`house_fd_year_failed:${tag}:${copy.failed}`);
        ctx.log.warn('house_fd.year', { year, outcome: 'failed', reason: copy.failed });
        continue;
      }
      faults.push(`house_fd_stale:${tag}:${copy.failed}`);
      ctx.log.warn('house_fd.year', {
        year,
        edition: previous.edition,
        outcome: 'kept',
        reason: copy.failed,
      });
      key = previous.key;
      edition = previous.edition;
    } else {
      key = copy.key;
      edition = copy.edition;
      changed ||= copy.isNew;
      ctx.log.info('house_fd.year', {
        year,
        edition,
        outcome: copy.isNew ? 'downloaded' : 'unchanged',
      });
    }
    let xml: string | null;
    try {
      xml = await indexXml(ctx, key, year);
    } catch (error) {
      if (error instanceof ZipStreamError) {
        faults.push(`house_fd_zip_unreadable:${tag}:${error.code}`);
        continue;
      }
      throw error;
    }
    if (xml === null) {
      faults.push(`house_fd_index_missing:${tag}`);
      continue;
    }
    try {
      appendAll(read, parseHouseFdIndex(xml, year));
    } catch (error) {
      if (error instanceof HouseFdIndexChangedError) {
        faults.push(`house_fd_index_changed:${tag}`);
        ctx.log.warn('house_fd.index_changed', { year, detail: error.detail });
        continue;
      }
      throw error;
    }
    editions[year] = edition;
  }
  const byDoc = new Map<string, HouseFdFiling[]>();
  for (const filing of read) {
    const list = byDoc.get(filing.docId);
    if (list === undefined) {
      byDoc.set(filing.docId, [filing]);
    } else {
      list.push(filing);
    }
  }
  const filings: HouseFdFiling[] = [];
  for (const [docId, list] of byDoc) {
    if (list.length > 1) {
      faults.push(`house_fd_doc_conflict:${docId}`);
      continue;
    }
    const only = list[0];
    if (only !== undefined) {
      filings.push(only);
    }
  }
  ctx.log.info('house_fd.read', {
    years: years.length,
    filings: filings.length,
    faults: faults.length,
    changed,
  });
  return { filings, editions, changed, faults };
}
