// The House Clerk's lobbying disclosure files (PIPE-money-lobbying): the two list files, and every
// LD-203 half-year zip and every LD-2 quarter zip they list from HOUSE_LDA_FIRST_YEAR on (D-1024),
// each downloaded through the fetcher into `datasets/house-lda/<edition>/<file>` by a conditional
// request on the newest stored copy, and read entry by entry from the bucket. An individual
// lobbyist's LD-203 report is skipped as soon as its filer type is read; from an organisation's
// report only its registrant ids, its name and the PAC names it lists are returned, and from an
// LD-2 report only the registrant's ids, its name, the filing date and the issue area codes. No
// lobbyist's name, contact, address, contribution or expense item is read past these parsers (L-41).
import type { Readable } from 'node:stream';
import { HOUSE_LDA_MAX_BYTES, archiveHouseFile } from './house-lda-archive.ts';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { parseXml } from '../lib/xml.ts';
import { ZipStreamError, readZipSequential } from '../lib/zip-stream.ts';
import { editionOf } from '../money/bulk.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import { appendAll } from '../lib/arrays.ts';

/** The dataset id under `datasets/`. */
export const HOUSE_LDA_DATASET = 'house-lda';

export const HOUSE_LDA_HOST = 'disclosurespreview.house.gov';

/** The two list files, each in the folder its zips are served from. */
export const HOUSE_LDA_LISTS = {
  LD: `https://${HOUSE_LDA_HOST}/data/LD/LdSearchPastFilings.json`,
  LC: `https://${HOUSE_LDA_HOST}/data/LC/LcSearchPastFilings.json`,
} as const;

/** The first year whose LD-2 quarters and LD-203 half-years are read: a fixed floor (D-1024). */
export const HOUSE_LDA_FIRST_YEAR = 2018;

/** The largest file a download accepts (the LD-2 quarter zips are about 50 MB). */
export { HOUSE_LDA_MAX_BYTES };

export type HouseLdaListEntry = {
  list: 'LD' | 'LC';
  fileName: string;
  url: string;
  year: number;
  period: string;
};

export type Ld203OrgReport = {
  filingId: string;
  houseRegId: string | null;
  senateRegId: string | null;
  organisationName: string;
  pacNames: string[];
  year: number;
  period: string;
};

/** In `registrants`: the newest report's ids, name and date, and the union of the quarter's codes. */
export type Ld2Registrant = {
  houseRegId: string | null;
  senateRegId: string | null;
  registrantName: string;
  filingDate: string; // YYYY-MM-DDTHH:MM:SS, as signed
  issueCodes: string[];
};

/** One zip that was read: its list entry and the edition of the stored copy read. */
export type HouseLdaZipRead = { entry: HouseLdaListEntry; edition: string };

export type HouseLdaRead = {
  /**
   * Every half-year from HOUSE_LDA_FIRST_YEAR that was read: `entry` and `edition` are the newest
   * half's, `halves` lists each half read, oldest first, and `reports` holds every half's
   * organisation reports, each with its own year and period. Null when the newest half was not read.
   */
  ld203: {
    entry: HouseLdaListEntry;
    edition: string;
    halves: HouseLdaZipRead[];
    reports: Ld203OrgReport[];
    lobbyistReportsSkipped: number;
    otherSkipped: number;
  } | null;
  /**
   * `entry`, `edition` and `registrants` are the newest quarter's, whose issue codes the registrant
   * fields take (12a DATA-funding-lda-registrants); `quarters` holds every quarter from
   * HOUSE_LDA_FIRST_YEAR that was read, oldest first, the newest among them. Registrants are keyed
   * `house:<House registrant id>` or `senate:<Senate registrant id>` (`ld2JoinKey`). Null when the
   * newest quarter was not read.
   */
  ld2: {
    entry: HouseLdaListEntry;
    edition: string;
    registrants: Map<string, Ld2Registrant>;
    quarters: (HouseLdaZipRead & { registrants: Map<string, Ld2Registrant> })[];
  } | null;
  /** For the manifest's datasets block: the newest copy read. */
  dataset: { edition: string; downloadedOn: string; sourceUrl: string } | null;
  faults: string[];
};

/**
 * Where the parsers find what they read, as recorded in the `house-lda` entry of
 * `data/sources.yaml`. A list entry holds only a display name and a file name: the year and the
 * period are read from the file name `<yyyy>_<period>_XML.zip`, and the zip is served from its
 * list's folder. A filing's id is its zip entry's name `<filing id>.xml`; no element holds it.
 * Element paths start at the document's root element.
 */
export type HouseLdaFormat = {
  list: { fileName: string; name: string };
  /** The LD-203 period names as the LC list's file names write them. */
  periods: { midYear: string; yearEnd: string };
  ld203: {
    filerType: string;
    houseRegId: string;
    senateRegId: string;
    organisationName: string;
    pacName: string;
  };
  ld2: {
    houseId: string;
    senateId: string;
    registrantName: string;
    filingDate: string;
    issueCode: string;
  };
};

export const HOUSE_LDA_FORMAT: HouseLdaFormat | null = {
  list: { fileName: 'file', name: 'name' },
  periods: { midYear: 'MidYear', yearEnd: 'YearEnd' },
  ld203: {
    filerType: 'CONTRIBUTIONDISCLOSURE/filerType',
    houseRegId: 'CONTRIBUTIONDISCLOSURE/houseRegID',
    senateRegId: 'CONTRIBUTIONDISCLOSURE/senateRegID',
    organisationName: 'CONTRIBUTIONDISCLOSURE/organizationName',
    pacName: 'CONTRIBUTIONDISCLOSURE/pacs/pac/name',
  },
  ld2: {
    houseId: 'LOBBYINGDISCLOSURE2/houseID',
    senateId: 'LOBBYINGDISCLOSURE2/senateID',
    registrantName: 'LOBBYINGDISCLOSURE2/organizationName',
    filingDate: 'LOBBYINGDISCLOSURE2/signedDate',
    issueCode: 'LOBBYINGDISCLOSURE2/alis/ali_info/issueAreaCode',
  },
};

/** A list whose entries are not the shape the reader knows. Carries no value of the file. */
export class HouseLdaListChangedError extends Error {
  override readonly name = 'HouseLdaListChangedError';
  readonly code = 'house_lda_list_changed';
  readonly list: 'LD' | 'LC';

  constructor(list: 'LD' | 'LC') {
    super(`house_lda_list_changed:${list}`);
    this.list = list;
  }
}

const LIST_FILE = /^([0-9]{4})_([A-Za-z0-9]+)_XML\.zip$/;
const QUARTER_FILE = /^([0-9]{4})_([1-4])(?:st|nd|rd|th)Quarter_XML\.zip$/;
const REGISTRANT_ID = /^[0-9]{1,12}$/;
/** An LD-2 House id: the House registrant id followed by a four-digit client id. */
const LD2_HOUSE_ID = /^([0-9]{1,8})([0-9]{4})$/;
const ISSUE_CODE = /^[A-Z]{3}$/;
/** `M/D/YYYY h:mm:ss AM`, as the LD-2 `signedDate` writes it. */
const SIGNED_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) ([AP]M)$/;

/** The folder URL of a list: the list file's own folder. */
function listFolder(list: 'LD' | 'LC'): string {
  const url = HOUSE_LDA_LISTS[list];
  return url.slice(0, url.lastIndexOf('/') + 1);
}

/** Every entry of a list file; throws HouseLdaListChangedError on any other shape. */
export function parseLdList(
  json: unknown,
  list: 'LD' | 'LC',
  format: HouseLdaFormat,
): HouseLdaListEntry[] {
  const entrySchema = z.strictObject({
    [format.list.fileName]: z.string().regex(LIST_FILE),
    [format.list.name]: z.string().max(500),
  });
  const parsed = z.array(entrySchema).min(1).max(5000).safeParse(json);
  if (!parsed.success) {
    throw new HouseLdaListChangedError(list);
  }
  const folder = listFolder(list);
  return parsed.data.map((raw) => {
    const fileName = raw[format.list.fileName] as string;
    const match = LIST_FILE.exec(fileName) as RegExpExecArray;
    return {
      list,
      fileName,
      url: `${folder}${fileName}`,
      year: Number(match[1]),
      period: match[2] as string,
    };
  });
}

/** The LC entry of the greatest year and, within it, the later half. */
export function latestLd203(
  entries: readonly HouseLdaListEntry[],
  format: HouseLdaFormat,
): HouseLdaListEntry | null {
  const halves = [format.periods.midYear, format.periods.yearEnd];
  let best: HouseLdaListEntry | null = null;
  for (const entry of entries) {
    const half = halves.indexOf(entry.period);
    if (entry.list !== 'LC' || half < 0) {
      continue;
    }
    if (
      best === null ||
      entry.year > best.year ||
      (entry.year === best.year && half > halves.indexOf(best.period))
    ) {
      best = entry;
    }
  }
  return best;
}

/** The LD entry of the greatest year and quarter; a registrations zip is never chosen. */
export function latestLd2Quarter(entries: readonly HouseLdaListEntry[]): HouseLdaListEntry | null {
  let best: { entry: HouseLdaListEntry; rank: number } | null = null;
  for (const entry of entries) {
    const match = entry.list === 'LD' ? QUARTER_FILE.exec(entry.fileName) : null;
    if (match === null) {
      continue;
    }
    const rank = Number(match[1]) * 10 + Number(match[2]);
    if (best === null || rank > best.rank) {
      best = { entry, rank };
    }
  }
  return best?.entry ?? null;
}

/** The LC half-year entries from `firstYear` on, oldest first; a file listed twice counts once. */
export function ld203Halves(
  entries: readonly HouseLdaListEntry[],
  format: HouseLdaFormat,
  firstYear: number = HOUSE_LDA_FIRST_YEAR,
): HouseLdaListEntry[] {
  const halves = [format.periods.midYear, format.periods.yearEnd];
  const byFile = new Map<string, HouseLdaListEntry>();
  for (const entry of entries) {
    if (entry.list === 'LC' && halves.includes(entry.period) && entry.year >= firstYear) {
      byFile.set(entry.fileName, entry);
    }
  }
  return [...byFile.values()].sort(
    (a, b) => a.year - b.year || halves.indexOf(a.period) - halves.indexOf(b.period),
  );
}

/**
 * The LD quarter entries from `firstYear` on, oldest first; a registrations zip, or a half-year
 * zip of the years before quarterly filing, is never chosen, and a file listed twice counts once.
 */
export function ld2Quarters(
  entries: readonly HouseLdaListEntry[],
  firstYear: number = HOUSE_LDA_FIRST_YEAR,
): HouseLdaListEntry[] {
  const byFile = new Map<string, { entry: HouseLdaListEntry; rank: number }>();
  for (const entry of entries) {
    const match = entry.list === 'LD' ? QUARTER_FILE.exec(entry.fileName) : null;
    if (match === null || Number(match[1]) < firstYear) {
      continue;
    }
    byFile.set(entry.fileName, { entry, rank: Number(match[1]) * 10 + Number(match[2]) });
  }
  return [...byFile.values()].sort((a, b) => a.rank - b.rank).map((found) => found.entry);
}

/** The text values at a slash path from the document's root; arrays are followed at every step. */
export function valuesAt(doc: unknown, path: string): string[] {
  let nodes: unknown[] = [doc];
  for (const part of path.split('/')) {
    const next: unknown[] = [];
    for (const node of nodes) {
      if (typeof node !== 'object' || node === null || Array.isArray(node)) {
        continue;
      }
      const child = (node as Record<string, unknown>)[part];
      if (Array.isArray(child)) {
        appendAll(next, child as unknown[]);
      } else if (child !== undefined) {
        next.push(child);
      }
    }
    nodes = next;
  }
  const out: string[] = [];
  for (const node of nodes) {
    if (typeof node === 'string') {
      out.push(node.trim());
    } else if (typeof node === 'object' && node !== null && '#text' in node) {
      const text = (node as Record<string, unknown>)['#text'];
      if (typeof text === 'string') {
        out.push(text.trim());
      }
    }
  }
  return out;
}

function firstValue(doc: unknown, path: string): string | null {
  const value = valuesAt(doc, path)[0];
  return value === undefined || value === '' ? null : value;
}

function registrantId(value: string | null): string | null {
  return value !== null && REGISTRANT_ID.test(value) ? value : null;
}

/** The Senate registrant id: the part before the hyphen of an LD-2 Senate id (`48691` of `48691-137`). */
function senateRegistrantId(value: string | null): string | null {
  return registrantId(value === null ? null : (value.split('-')[0] ?? null));
}

function rootOf(path: string): string {
  return path.split('/')[0] ?? '';
}

function leafOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The filer type read straight from the text, before the document is parsed, so an individual
 * lobbyist's report is left before any other element of it is read.
 */
function filerTypeOf(xml: string, format: HouseLdaFormat): string | null {
  const leaf = escapeRegExp(leafOf(format.ld203.filerType));
  const match = new RegExp(`<${leaf}>\\s*([^<]*?)\\s*</${leaf}>`).exec(xml);
  return match === null ? null : (match[1] ?? null);
}

/**
 * One LD-203 report. `lobbyist` for an individual lobbyist's report (filer type L) and `other` for
 * any filer type but O or a report without an organisation name. The filing id is the zip entry's
 * name and the year and period are the zip's, from its list entry.
 */
export function parseLd203Xml(
  xml: string,
  format: HouseLdaFormat,
  from: { filingId: string; year: number; period: string },
): Ld203OrgReport | 'lobbyist' | 'other' {
  const filerType = filerTypeOf(xml, format);
  if (filerType === 'L') {
    return 'lobbyist';
  }
  if (filerType !== 'O') {
    return 'other';
  }
  const doc = parseXml(xml);
  if (typeof doc !== 'object' || doc === null || !(rootOf(format.ld203.filerType) in doc)) {
    return 'other';
  }
  if (firstValue(doc, format.ld203.filerType) !== 'O') {
    return 'other';
  }
  const organisationName = firstValue(doc, format.ld203.organisationName);
  if (organisationName === null) {
    return 'other';
  }
  const pacNames: string[] = [];
  for (const name of valuesAt(doc, format.ld203.pacName)) {
    if (name !== '' && !pacNames.includes(name)) {
      pacNames.push(name);
    }
  }
  return {
    filingId: from.filingId,
    houseRegId: registrantId(firstValue(doc, format.ld203.houseRegId)),
    senateRegId: senateRegistrantId(firstValue(doc, format.ld203.senateRegId)),
    organisationName,
    pacNames,
    year: from.year,
    period: from.period,
  };
}

/** `M/D/YYYY h:mm:ss AM` as `YYYY-MM-DDTHH:MM:SS`; null for any other text. */
function isoSigned(text: string | null): string | null {
  const match = text === null ? null : SIGNED_DATE.exec(text);
  if (match === null) {
    return null;
  }
  const [, month = '', day = '', year = '', hour = '', minute = '', second = '', half = ''] = match;
  const h = Number(hour);
  if (h < 1 || h > 12 || Number(month) < 1 || Number(month) > 12 || Number(day) < 1) {
    return null;
  }
  const hh = (h % 12) + (half === 'PM' ? 12 : 0);
  const pad = (n: string | number): string => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}T${pad(hh)}:${minute}:${second}`;
}

/**
 * One LD-2 report: the registrant's House registrant id (the LD-2 House id without its four-digit
 * client part), its Senate registrant id (the part of the Senate id before the hyphen), its name as
 * it files, the filing date and the report's issue area codes. Null for any other document or a
 * report without a name or a readable date.
 */
export function parseLd2Xml(xml: string, format: HouseLdaFormat): Ld2Registrant | null {
  const doc = parseXml(xml);
  if (typeof doc !== 'object' || doc === null || !(rootOf(format.ld2.houseId) in doc)) {
    return null;
  }
  const registrantName = firstValue(doc, format.ld2.registrantName);
  const filingDate = isoSigned(firstValue(doc, format.ld2.filingDate));
  if (registrantName === null || filingDate === null) {
    return null;
  }
  const houseId = LD2_HOUSE_ID.exec(firstValue(doc, format.ld2.houseId) ?? '');
  const codes = new Set<string>();
  for (const code of valuesAt(doc, format.ld2.issueCode)) {
    const upper = code.toUpperCase();
    if (ISSUE_CODE.test(upper)) {
      codes.add(upper);
    }
  }
  return {
    houseRegId: houseId === null ? null : registrantId(houseId[1] ?? null),
    senateRegId: senateRegistrantId(firstValue(doc, format.ld2.senateId)),
    registrantName,
    filingDate,
    issueCodes: [...codes].sort(),
  };
}

/** The join key of a registrant's LD-2 reports: the House id when there is one, else the Senate id. */
export function ld2JoinKey(ids: {
  houseRegId: string | null;
  senateRegId: string | null;
}): string | null {
  if (ids.houseRegId !== null) {
    return `house:${ids.houseRegId}`;
  }
  return ids.senateRegId === null ? null : `senate:${ids.senateRegId}`;
}

/** Adds one LD-2 report to the registrants of its join key: the newest report's name and date, every code. */
export function addLd2Report(registrants: Map<string, Ld2Registrant>, report: Ld2Registrant): void {
  const key = ld2JoinKey(report);
  if (key === null) {
    return;
  }
  const known = registrants.get(key);
  if (known === undefined) {
    registrants.set(key, { ...report, issueCodes: [...report.issueCodes] });
    return;
  }
  const codes = [...new Set([...known.issueCodes, ...report.issueCodes])].sort();
  const newer =
    report.filingDate > known.filingDate ||
    (report.filingDate === known.filingDate && report.registrantName > known.registrantName);
  registrants.set(key, newer ? { ...report, issueCodes: codes } : { ...known, issueCodes: codes });
}

// --- downloads ---

const EDITION = /^[0-9]{8}T[0-9]{6}Z$/;
const HTML = /^text\/html\b/i;

/** The HTTP date of an edition `YYYYMMDDTHHMMSSZ`. */
function httpDateOf(edition: string): string {
  const iso = `${edition.slice(0, 4)}-${edition.slice(4, 6)}-${edition.slice(6, 8)}T${edition.slice(9, 11)}:${edition.slice(11, 13)}:${edition.slice(13, 15)}Z`;
  return new Date(iso).toUTCString();
}

type StoredCopy = { key: string; edition: string; lastModified: Date };

/** The newest stored copy of a file under `datasets/house-lda/`. */
async function newestStored(ctx: RunContext, file: string): Promise<StoredCopy | null> {
  let best: StoredCopy | null = null;
  for await (const object of ctx.bucket.list(bucketKeys.datasetPrefix(HOUSE_LDA_DATASET))) {
    const parts = object.key.split('/');
    const edition = parts[2] ?? '';
    if (parts.length !== 4 || parts[3] !== file || !EDITION.test(edition)) {
      continue;
    }
    if (best === null || edition > best.edition) {
      best = { key: object.key, edition, lastModified: object.lastModified };
    }
  }
  return best;
}

type Copy =
  { key: string; edition: string; downloadedOn: string; url: string } | { failed: string };

async function downloadedOnOf(ctx: RunContext, stored: StoredCopy): Promise<string> {
  const record = await ctx.bucket.getJson(
    bucketKeys.dataset(HOUSE_LDA_DATASET, stored.edition, EDITION_RECORD_FILE),
    EditionRecordSchema,
  );
  return record?.downloaded_on ?? stored.lastModified.toISOString().slice(0, 10);
}

/** Records the new copy in its edition's record, beside the other files of that edition. */
async function recordCopy(
  ctx: RunContext,
  where: { edition: string; file: string; url: string },
  written: { sha256: string; bytes: number },
  answer: { etag: string | null; lastModified: string | null },
): Promise<void> {
  const key = bucketKeys.dataset(HOUSE_LDA_DATASET, where.edition, EDITION_RECORD_FILE);
  const existing = await ctx.bucket.getJson(key, EditionRecordSchema);
  const files = (existing?.files ?? []).filter((entry) => entry.name !== where.file);
  files.push({
    name: where.file,
    url: where.url,
    sha256: written.sha256,
    bytes: written.bytes,
    etag: answer.etag,
    last_modified: answer.lastModified,
  });
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  await ctx.bucket.putJson(
    key,
    {
      dataset: HOUSE_LDA_DATASET,
      edition: where.edition,
      downloaded_on: ctx.today,
      source_url: existing?.source_url ?? where.url,
      seeded: false,
      files,
    },
    EditionRecordSchema,
  );
}

/**
 * One file into `datasets/house-lda/<edition>/<file>`, the edition being its `Last-Modified`:
 * `If-Modified-Since` the edition of the newest stored copy, and a 304 reads that copy. A page
 * where a file was expected, a refusal or an error is `failed` and the stored copies stay.
 */
async function ensureFile(ctx: RunContext, url: string): Promise<Copy> {
  const file = url.slice(url.lastIndexOf('/') + 1);
  const stored = await newestStored(ctx, file);
  const partKey = bucketKeys.dataset(HOUSE_LDA_DATASET, 'incoming', `${file}.part-${ctx.runId}`);
  let result;
  try {
    result = await ctx.fetcher.download(
      {
        url,
        class: 'dataset',
        maxBytes: HOUSE_LDA_MAX_BYTES,
        ...(stored === null
          ? {}
          : { conditional: { etag: null, lastModified: httpDateOf(stored.edition) } }),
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
      return {
        key: stored.key,
        edition: stored.edition,
        downloadedOn: await downloadedOnOf(ctx, stored),
        url,
      };
    case 'ok': {
      if (HTML.test(result.contentType ?? '')) {
        // A page where the file was expected is a gate or an error page, never parsed (D-331 rule 2).
        await ctx.bucket.delete([partKey]);
        return { failed: 'needs_seed' };
      }
      const edition = editionOf(result.lastModified, ctx.now);
      const key = bucketKeys.dataset(HOUSE_LDA_DATASET, edition, file);
      const written = await archiveHouseFile(ctx.bucket, partKey, key, result);
      await ctx.bucket.delete([partKey]);
      if ('failed' in written) {
        ctx.log.warn('house_lda.archive_failed', { category: written.failed, bytes: result.bytes });
        return written;
      }
      await recordCopy(ctx, { edition, file, url }, written, {
        etag: result.etag,
        lastModified: result.lastModified,
      });
      return { key, edition, downloadedOn: ctx.today, url };
    }
    case 'disallowed':
    case 'error':
      await ctx.bucket.delete([partKey]);
      return { failed: result.reason };
    case 'challenge':
      await ctx.bucket.delete([partKey]);
      return { failed: 'challenge' };
  }
}

async function readText(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Reads every `<filing id>.xml` entry of a stored zip, one at a time. */
async function eachXml(
  ctx: RunContext,
  key: string,
  onXml: (filingId: string, xml: string) => void,
): Promise<string | null> {
  const found = await ctx.bucket.getStream(key);
  if (found === null) {
    return 'file_missing';
  }
  try {
    await readZipSequential(found.body, async (name, open) => {
      const match = /^(?:.*\/)?([A-Za-z0-9-]{1,64})\.xml$/i.exec(name);
      if (match === null) {
        return 'skip';
      }
      onXml(match[1] as string, await readText(open()));
      return 'consume';
    });
  } catch (error) {
    found.body.destroy();
    if (error instanceof ZipStreamError) {
      return error.code;
    }
    throw error;
  }
  return null;
}

async function readList(
  ctx: RunContext,
  list: 'LD' | 'LC',
  format: HouseLdaFormat,
  faults: string[],
): Promise<HouseLdaListEntry[] | null> {
  const copy = await ensureFile(ctx, HOUSE_LDA_LISTS[list]);
  if ('failed' in copy) {
    faults.push(`house_lda_list_failed:${list}:${copy.failed}`);
    return null;
  }
  const bytes = await ctx.bucket.getBytes(copy.key);
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')) as unknown;
  } catch {
    faults.push(`house_lda_list_changed:${list}`);
    return null;
  }
  try {
    return parseLdList(json, list, format);
  } catch (error) {
    if (error instanceof HouseLdaListChangedError) {
      faults.push(`house_lda_list_changed:${list}`);
      return null;
    }
    throw error;
  }
}

type StoredZip = { key: string; edition: string; downloadedOn: string; url: string };

type ZipOf<T> = { entry: HouseLdaListEntry; copy: StoredZip; value: T };

/**
 * Downloads and reads the zips of one kind, the newest first: when the newest fails, nothing older
 * is read and null is returned; an older zip that fails is a fault and is left out. Each fault names
 * the zip's file. The zips read are returned oldest first.
 */
async function readZips<T>(
  ctx: RunContext,
  kind: 'ld203' | 'ld2',
  entries: readonly HouseLdaListEntry[],
  faults: string[],
  readOne: (entry: HouseLdaListEntry, key: string) => Promise<{ value: T } | { failed: string }>,
): Promise<ZipOf<T>[] | null> {
  const newest = entries[entries.length - 1];
  if (newest === undefined) {
    return null;
  }
  const older: ZipOf<T>[] = [];
  let latest: ZipOf<T> | null = null;
  for (const entry of [newest, ...entries.slice(0, -1)]) {
    const copy = await ensureFile(ctx, entry.url);
    let read: ZipOf<T> | null = null;
    if ('failed' in copy) {
      faults.push(`house_lda_zip_failed:${kind}:${entry.fileName}:${copy.failed}`);
    } else {
      const result = await readOne(entry, copy.key);
      if ('failed' in result) {
        faults.push(`house_lda_zip_unreadable:${kind}:${entry.fileName}:${result.failed}`);
      } else {
        read = { entry, copy, value: result.value };
      }
    }
    if (entry === newest) {
      if (read === null) {
        return null;
      }
      latest = read;
    } else if (read !== null) {
      older.push(read);
    }
  }
  return latest === null ? null : [...older, latest];
}

const byteOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Reads `house-lda`: the organisation reports of every LD-203 half-year and the registrants of
 * every LD-2 quarter from HOUSE_LDA_FIRST_YEAR on (D-1024). A list or a newest zip that fails
 * leaves its half null; an older zip that fails is a fault and the rest is read.
 */
export async function refreshHouseLda(
  ctx: RunContext,
  format: HouseLdaFormat | null = HOUSE_LDA_FORMAT,
): Promise<HouseLdaRead> {
  if (format === null) {
    return { ld203: null, ld2: null, dataset: null, faults: ['format_unrecorded'] };
  }
  const faults: string[] = [];
  const copies: StoredZip[] = [];
  const halfOrder = [format.periods.midYear, format.periods.yearEnd];

  let ld203: HouseLdaRead['ld203'] = null;
  const lc = await readList(ctx, 'LC', format, faults);
  const lcEntries = lc === null ? [] : ld203Halves(lc, format);
  if (lc !== null && lcEntries.length === 0) {
    faults.push('house_lda_no_zip:ld203');
  }
  const halves = await readZips(ctx, 'ld203', lcEntries, faults, async (entry, key) => {
    const reports: Ld203OrgReport[] = [];
    let lobbyist = 0;
    let other = 0;
    const failed = await eachXml(ctx, key, (filingId, xml) => {
      const read = parseLd203Xml(xml, format, { filingId, year: entry.year, period: entry.period });
      if (read === 'lobbyist') {
        lobbyist += 1;
      } else if (read === 'other') {
        other += 1;
      } else {
        reports.push(read);
      }
    });
    return failed === null ? { value: { reports, lobbyist, other } } : { failed };
  });
  const newestHalf = halves?.[halves.length - 1];
  if (halves !== null && newestHalf !== undefined) {
    const reports = halves.flatMap((half) => half.value.reports);
    reports.sort(
      (a, b) =>
        a.year - b.year ||
        halfOrder.indexOf(a.period) - halfOrder.indexOf(b.period) ||
        byteOrder(a.filingId, b.filingId),
    );
    ld203 = {
      entry: newestHalf.entry,
      edition: newestHalf.copy.edition,
      halves: halves.map((half) => ({ entry: half.entry, edition: half.copy.edition })),
      reports,
      lobbyistReportsSkipped: halves.reduce((sum, half) => sum + half.value.lobbyist, 0),
      otherSkipped: halves.reduce((sum, half) => sum + half.value.other, 0),
    };
    for (const half of halves) {
      copies.push(half.copy);
    }
    ctx.log.info('house_lda.ld203_read', {
      halves: halves.length,
      organisation_reports: reports.length,
      lobbyist_reports_skipped: ld203.lobbyistReportsSkipped,
      other_skipped: ld203.otherSkipped,
    });
  }

  let ld2: HouseLdaRead['ld2'] = null;
  const ld = await readList(ctx, 'LD', format, faults);
  const ldEntries = ld === null ? [] : ld2Quarters(ld);
  if (ld !== null && ldEntries.length === 0) {
    faults.push('house_lda_no_zip:ld2');
  }
  let skipped = 0;
  const quarters = await readZips(ctx, 'ld2', ldEntries, faults, async (_entry, key) => {
    const registrants = new Map<string, Ld2Registrant>();
    const failed = await eachXml(ctx, key, (_filingId, xml) => {
      const report = parseLd2Xml(xml, format);
      if (report === null) {
        skipped += 1;
      } else {
        addLd2Report(registrants, report);
      }
    });
    return failed === null
      ? { value: new Map([...registrants].sort(([a], [b]) => byteOrder(a, b))) }
      : { failed };
  });
  const newestQuarter = quarters?.[quarters.length - 1];
  if (quarters !== null && newestQuarter !== undefined) {
    ld2 = {
      entry: newestQuarter.entry,
      edition: newestQuarter.copy.edition,
      registrants: newestQuarter.value,
      quarters: quarters.map((quarter) => ({
        entry: quarter.entry,
        edition: quarter.copy.edition,
        registrants: quarter.value,
      })),
    };
    for (const quarter of quarters) {
      copies.push(quarter.copy);
    }
    ctx.log.info('house_lda.ld2_read', {
      registrants: newestQuarter.value.size,
      quarters: quarters.length,
      skipped,
    });
  }

  const newest = copies.reduce<StoredZip | null>(
    (best, copy) => (best === null || copy.edition > best.edition ? copy : best),
    null,
  );
  if (faults.length > 0) {
    ctx.log.warn('house_lda.faults', { faults });
  }
  return {
    ld203,
    ld2,
    dataset:
      newest === null
        ? null
        : { edition: newest.edition, downloadedOn: newest.downloadedOn, sourceUrl: newest.url },
    faults,
  };
}
