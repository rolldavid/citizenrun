// Official California Legislative Counsel bulk law ZIP reader and quote grounder.
// The interactive portal at `leginfo.legislature.ca.gov` serves an anti-bot challenge, while
// `https://downloads.leginfo.legislature.ca.gov/pubinfo_<YYYY>.zip` publishes the complete
// California Constitution and all 29 statutory codes in tab-separated tables (`LAW_SECTION_TBL.dat`
// and `CODES_TBL.dat`, with inline CAML XML or `.lob` entry payloads). This module downloads and
// caches the session archive once per run using ETag/Last-Modified conditional requests and disk
// caching, streams `LAW_SECTION_TBL.dat` to resolve requested code sections and constitutional
// articles, and grounds quotes while leaving citizen-facing `source_url` links unchanged.
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Hex64Schema, IsoInstantSchema, SafeUrlSchema } from '@citizenrun/shared';
import yauzl from 'yauzl';
import type { Entry } from 'yauzl';
import { z } from 'zod';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { storeText } from '../crawlers/text-store.ts';
import { isQuoteGrounded, textKeys, tightKey } from '../extract/grounding.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import {
  californiaSessionZipUrl,
  californiaSessionZipYear,
  resolveCanonicalBulkRoute,
} from '../lib/fetch/bulk-routes.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry, toTempFile } from '../lib/zip.ts';
import type { CitedNode } from './cited.ts';
import type { GroundedMark, PreviousMarks, QuoteReason } from './ground.ts';

/** Size cap for California Leginfo's biennial full session archive (`pubinfo_<YYYY>.zip`). */
export const CA_PUBINFO_ZIP_MAX_BYTES = 2_000_000_000;

/** Size cap for an individual `.lob` XML section payload inside `pubinfo_<YYYY>.zip`. */
const LOB_ENTRY_MAX_BYTES = 10_000_000;

const CA_LEGINFO_HOSTS: ReadonlySet<string> = new Set([
  'leginfo.legislature.ca.gov',
  'www.leginfo.legislature.ca.gov',
]);

const CA_ARCHIVE_HOST = 'downloads.leginfo.legislature.ca.gov';
const CA_ARCHIVE_PATH_RE = /^\/pubinfo_\d{4}\.zip$/i;
const MAX_CITATION_RANGE_EXPANSION = 50;

/** California Constitution (`CONS`) plus all 29 California statutory codes. */
export const CALIFORNIA_LAW_CODES: ReadonlySet<string> = new Set([
  'BPC',
  'CCP',
  'CIV',
  'COM',
  'CONS',
  'CORP',
  'EDC',
  'ELEC',
  'EVID',
  'FAC',
  'FAM',
  'FGC',
  'FIN',
  'GOV',
  'HNC',
  'HSC',
  'INS',
  'LAB',
  'MVC',
  'PCC',
  'PEN',
  'PRC',
  'PROB',
  'PUC',
  'RTC',
  'SHC',
  'UIC',
  'VEH',
  'WAT',
  'WIC',
]);

export type CaliforniaCodeRef = {
  readonly lawCode: string;
  readonly sectionNum: string;
  readonly article: string | null;
};

export type CaliforniaGroundItem = {
  readonly path: string;
  readonly node: CitedNode;
};

export type CaliforniaLawSectionRow = {
  readonly id: string;
  readonly lawCode: string;
  readonly rawSectionNum: string;
  readonly sectionNum: string;
  readonly effectiveDate: string | null;
  readonly versionId: string | null;
  readonly article: string | null;
  readonly history: string | null;
  readonly contentXml: string;
  readonly activeFlag: string | null;
};

export type CaliforniaLawSectionMatch = {
  readonly row: CaliforniaLawSectionRow;
  readonly text: string;
};

const CaPubinfoCacheMetaSchema = z.strictObject({
  url: SafeUrlSchema,
  cache_key: z.string().min(1).max(500),
  etag: z.string().nullable(),
  last_modified: z.string().nullable(),
  sha256: Hex64Schema,
  bytes: z.int().min(1),
  fetched_at: IsoInstantSchema,
});
type CaPubinfoCacheMeta = z.infer<typeof CaPubinfoCacheMetaSchema>;

/**
 * Normalizes a California statutory or constitutional section identifier so URL query values and
 * `LAW_SECTION_TBL.dat` values match cleanly:
 * - `"201."` / `"201"` -> `"201"`
 * - `"SEC. 2."` / `"SECTION 2."` -> `"2"`
 * - `"27000.1."` -> `"27000.1"`
 */
export function normalizeCaliforniaSectionNum(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:section|sec\.?|§+)\s*/iu, '')
    .replace(/\.+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toUpperCase();
}

/**
 * Normalizes a California Constitution article identifier (`"V"`, `"ARTICLE V"`, `"XIII A"`,
 * `"XIIIA"` -> `"V"`, `"XIIIA"`).
 */
export function normalizeCaliforniaArticle(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:article|art\.?)\s*/iu, '')
    .replace(/\.+$/u, '')
    .replace(/\s+/gu, '')
    .toUpperCase();
}

/**
 * Parses a California Leginfo section URL:
 * `https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=25000`
 * or `...?lawCode=CONS&sectionNum=SEC.%202.&article=V`.
 *
 * Returns `null` for non-section URLs, non-HTTPS URLs, or other hosts.
 */
export function parseCaliforniaCodeUrl(rawUrl: string): CaliforniaCodeRef | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !CA_LEGINFO_HOSTS.has(url.hostname.toLowerCase())) {
    return null;
  }
  if (url.pathname.toLowerCase() !== '/faces/codes_displaysection.xhtml') {
    return null;
  }
  const rawCode = url.searchParams.get('lawCode')?.trim().toUpperCase() ?? '';
  if (!CALIFORNIA_LAW_CODES.has(rawCode)) {
    return null;
  }
  const rawSection = url.searchParams.get('sectionNum') ?? '';
  const sectionNum = normalizeCaliforniaSectionNum(rawSection);
  if (sectionNum === '') {
    return null;
  }
  const rawArticle = url.searchParams.get('article');
  const normalizedArticle = rawArticle === null ? '' : normalizeCaliforniaArticle(rawArticle);
  return {
    lawCode: rawCode,
    sectionNum,
    article: normalizedArticle === '' ? null : normalizedArticle,
  };
}

/** True when `rawUrl` points directly at a California Leginfo `pubinfo_<YYYY>.zip` archive. */
export function isCaliforniaArchiveUrl(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.hostname.toLowerCase() === CA_ARCHIVE_HOST &&
    CA_ARCHIVE_PATH_RE.test(url.pathname)
  );
}

/**
 * Extracts California code section references from a citation string such as `GOV 6508, 6503.5`,
 * `WAT 34700, 34705, 34708, 35003`, or `HSC 13835 to 13848`.
 */
export function parseCaliforniaCitations(citation: string): readonly CaliforniaCodeRef[] {
  const seen = new Set<string>();
  const refs: CaliforniaCodeRef[] = [];
  const pushRef = (lawCode: string, rawSection: string): void => {
    const sectionNum = normalizeCaliforniaSectionNum(rawSection);
    if (sectionNum === '') return;
    const key = refKey(lawCode, sectionNum, null);
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ lawCode, sectionNum, article: null });
  };
  const groupPattern =
    /\b([A-Z]{2,4})\s+(?:§+\s*)?(\d+(?:\.\d+)?[A-Z]?(?:\s*(?:,|;|and|to|-|–)\s*\d+(?:\.\d+)?[A-Z]?)*)/giu;
  for (const match of citation.matchAll(groupPattern)) {
    const code = match[1]?.toUpperCase() ?? '';
    const tail = match[2] ?? '';
    if (!CALIFORNIA_LAW_CODES.has(code) || tail === '') continue;
    const rangePattern = /(\d+)\s*(?:to|-|–)\s*(\d+)/giu;
    for (const rangeMatch of tail.matchAll(rangePattern)) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        end >= start &&
        end - start <= MAX_CITATION_RANGE_EXPANSION
      ) {
        for (let n = start; n <= end; n += 1) {
          pushRef(code, String(n));
        }
      }
    }
    for (const numMatch of tail.matchAll(/\b(\d+(?:\.\d+)?[A-Z]?)\b/giu)) {
      const num = numMatch[1];
      if (num !== undefined) pushRef(code, num);
    }
  }
  return refs;
}

/** True when `rawUrl` is a California Leginfo code/constitution section URL or bulk archive URL. */
export function isCaliforniaCodeUrl(rawUrl: string): boolean {
  return parseCaliforniaCodeUrl(rawUrl) !== null || isCaliforniaArchiveUrl(rawUrl);
}

/**
 * Candidate official California Leginfo session ZIP URLs for `now`: tries the current biennial
 * odd-year session first (`pubinfo_<YYYY>.zip`), then falls back to the preceding session year
 * (`YYYY - 2`) if the new session archive has not been published yet.
 */
export function californiaCodeZipCandidateUrls(
  now: Date,
): readonly { readonly year: number; readonly url: string }[] {
  const sessionYear = californiaSessionZipYear(now.getUTCFullYear());
  const years = [sessionYear, sessionYear - 2];
  return years.map((year) => {
    const routed = resolveCanonicalBulkRoute('https://leginfo.legislature.ca.gov/', { year });
    const url =
      routed.matched && routed.routeId === 'ca-leginfo-bulk'
        ? routed.canonicalUrl
        : californiaSessionZipUrl(year);
    return { year, url };
  });
}

function unquoteDatField(field: string): string | null {
  if (field === 'NULL') return null;
  const match = /^`([\s\S]*)`$/u.exec(field);
  return match === null ? field : (match[1] ?? '');
}

/** Splits one tab-separated `.dat` row, unwrapping backtick-quoted values and `NULL`. */
export function parsePubinfoDatRow(line: string): (string | null)[] {
  return line.split('\t').map(unquoteDatField);
}

/** Parses `CODES_TBL.dat` (`code`, `title`) into an uppercase code -> title map. */
export function parseCodesTable(body: string): ReadonlyMap<string, string> {
  const codes = new Map<string, string>();
  for (const rawLine of body.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line === '') continue;
    const cols = parsePubinfoDatRow(line);
    const code = cols[0]?.trim().toUpperCase() ?? '';
    const title = cols[1]?.trim() ?? '';
    if (code !== '' && title !== '') {
      codes.set(code, title);
    }
  }
  return codes;
}

/**
 * Parses one row of California Leginfo's `LAW_SECTION_TBL.dat` (18 columns: id, law_code,
 * section_num, op_statues, op_chapter, op_section, effective_date, law_section_version_id,
 * division, title, part, chapter, article, history, content_xml, active_flg, trans_uid,
 * trans_update).
 */
export function parseLawSectionRow(line: string): CaliforniaLawSectionRow | null {
  const trimmed = line.replace(/\r$/u, '');
  if (trimmed === '') return null;
  const cols = parsePubinfoDatRow(trimmed);
  if (cols.length < 16) return null;
  const id = cols[0]?.trim() ?? '';
  const lawCode = cols[1]?.trim().toUpperCase() ?? '';
  const rawSectionNum = cols[2]?.trim() ?? '';
  const sectionNum = normalizeCaliforniaSectionNum(rawSectionNum);
  const contentXml = cols[14]?.trim() ?? '';
  if (id === '' || lawCode === '' || sectionNum === '' || contentXml === '') {
    return null;
  }
  const rawArticle = cols[12];
  const article =
    rawArticle === null || rawArticle === undefined || rawArticle.trim() === ''
      ? null
      : normalizeCaliforniaArticle(rawArticle);
  return {
    id,
    lawCode,
    rawSectionNum,
    sectionNum,
    effectiveDate: cols[6] ?? null,
    versionId: cols[7] ?? null,
    article,
    history: cols[13] ?? null,
    contentXml,
    activeFlag: cols[15]?.trim().toUpperCase() ?? null,
  };
}

function isLobReference(contentXml: string): boolean {
  const trimmed = contentXml.trim();
  return !trimmed.includes('<') && /\.lob$/iu.test(trimmed);
}

/**
 * Extracts normalized plain text from a California CAML XML section payload (`<caml:Content>...`)
 * or plain text, inserting block boundaries around XML paragraph/list elements so adjacent text
 * runs never merge without whitespace.
 */
export function extractCaliforniaLawText(
  rawContent: string,
  meta: { readonly sectionNum?: string | null; readonly history?: string | null } = {},
): string {
  const spaced = rawContent
    .replace(/<\?xml[\s\S]*?\?>/giu, ' ')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(
      /<\/(?:caml:)?(?:p|content|section|div|li|tr|td|th|heading|title|num|paragraph|subparagraph|clause|item|lawsection|history)>/giu,
      '\n',
    );
  const body = extractHtmlText(spaced);
  const parts: string[] = [];
  if (meta.sectionNum !== undefined && meta.sectionNum !== null && meta.sectionNum.trim() !== '') {
    parts.push(meta.sectionNum.trim());
  }
  if (body !== '') {
    parts.push(body);
  }
  if (meta.history !== undefined && meta.history !== null && meta.history.trim() !== '') {
    parts.push(meta.history.trim());
  }
  return parts.join('\n').trim();
}

function refKey(lawCode: string, sectionNum: string, article: string | null): string {
  return article === null ? `${lawCode}|${sectionNum}` : `${lawCode}|${sectionNum}|${article}`;
}

async function readStreamCapped(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.byteLength;
    if (total > maxBytes) {
      stream.destroy();
      throw new Error(`zip entry exceeded ${String(maxBytes)} bytes`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function decodeZipEntryName(entry: Entry): string | null {
  const name = yauzl.getFileNameLowLevel(
    entry.generalPurposeBitFlag,
    entry.fileNameRaw,
    entry.extraFields,
    false,
  );
  if (name.includes('..') || name.startsWith('/') || yauzl.validateFileName(name) !== null) {
    return null;
  }
  return name;
}

/**
 * Reads a targeted subset of entries from a ZIP archive in a single sequential central-directory
 * walk, matching by exact path or case-insensitive basename so nested archive folders work.
 */
async function readSelectedZipEntries(
  zipPath: string,
  wantedBaseNames: ReadonlySet<string>,
): Promise<ReadonlyMap<string, Buffer>> {
  const found = new Map<string, Buffer>();
  if (wantedBaseNames.size === 0) return found;
  const zip = await yauzl.openPromise(zipPath, {
    lazyEntries: true,
    autoClose: true,
    decodeStrings: false,
  });
  return await new Promise((resolvePromise, reject) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      zip.close();
      resolvePromise(found);
    };
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      zip.close();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    zip.on('error', fail);
    zip.on('end', finish);
    zip.on('entry', (entry: Entry) => {
      const name = decodeZipEntryName(entry);
      const base = name === null ? '' : basename(name).toLowerCase();
      if (name === null || !wantedBaseNames.has(base) || found.has(base)) {
        zip.readEntry();
        return;
      }
      void zip
        .openReadStreamPromise(entry)
        .then((stream) => readStreamCapped(stream, LOB_ENTRY_MAX_BYTES))
        .then((buf) => {
          found.set(base, buf);
          if (found.size >= wantedBaseNames.size) {
            finish();
          } else {
            zip.readEntry();
          }
        })
        .catch(fail);
    });
    zip.readEntry();
  });
}

/**
 * Streams `LAW_SECTION_TBL.dat` (and `CODES_TBL.dat` if present) from `zipPath`, resolving only
 * the requested California code sections and constitutional articles. Supports both inline CAML
 * XML and external `.lob` entries inside the same archive.
 */
export async function lookupCaliforniaSectionsFromZip(
  zipPath: string,
  refs: readonly CaliforniaCodeRef[],
): Promise<ReadonlyMap<string, readonly CaliforniaLawSectionMatch[]>> {
  const results = new Map<string, CaliforniaLawSectionMatch[]>();
  if (refs.length === 0) return results;

  const entries = await listZip(zipPath);
  const lawSectionEntry = entries.find(
    (entry) => basename(entry.name).toLowerCase() === 'law_section_tbl.dat',
  );
  if (lawSectionEntry === undefined) {
    return results;
  }

  const codesEntry = entries.find(
    (entry) => basename(entry.name).toLowerCase() === 'codes_tbl.dat',
  );
  let knownCodes: ReadonlySet<string> = CALIFORNIA_LAW_CODES;
  if (codesEntry !== undefined) {
    const codesStream = await openZipEntry(zipPath, codesEntry.name);
    const codesText = (await readStreamCapped(codesStream, 1_000_000)).toString('utf8');
    const parsedCodes = parseCodesTable(codesText);
    if (parsedCodes.size > 0) {
      knownCodes = new Set([...CALIFORNIA_LAW_CODES, ...parsedCodes.keys()]);
    }
  }

  const wantedByCodeSection = new Map<string, Set<string | null>>();
  for (const ref of refs) {
    if (!knownCodes.has(ref.lawCode)) continue;
    const csKey = `${ref.lawCode}|${ref.sectionNum}`;
    const articles = wantedByCodeSection.get(csKey);
    if (articles === undefined) {
      wantedByCodeSection.set(csKey, new Set([ref.article]));
    } else {
      articles.add(ref.article);
    }
  }

  const matchedRows = new Map<string, CaliforniaLawSectionRow[]>();
  const neededLobs = new Set<string>();
  const stream = await openZipEntry(zipPath, lawSectionEntry.name);
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      const row = parseLawSectionRow(line);
      if (row === null) continue;
      const csKey = `${row.lawCode}|${row.sectionNum}`;
      const wantedArticles = wantedByCodeSection.get(csKey);
      if (wantedArticles === undefined) continue;

      const matchedKeys: string[] = [];
      if (wantedArticles.has(null)) {
        matchedKeys.push(refKey(row.lawCode, row.sectionNum, null));
      }
      if (row.article !== null && wantedArticles.has(row.article)) {
        matchedKeys.push(refKey(row.lawCode, row.sectionNum, row.article));
      }
      if (matchedKeys.length === 0) continue;

      if (isLobReference(row.contentXml)) {
        neededLobs.add(basename(row.contentXml).toLowerCase());
      }
      for (const key of matchedKeys) {
        const list = matchedRows.get(key);
        if (list === undefined) {
          matchedRows.set(key, [row]);
        } else {
          list.push(row);
        }
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  const lobPayloads = await readSelectedZipEntries(zipPath, neededLobs);
  for (const [key, rows] of matchedRows) {
    const active = rows.filter((row) => row.activeFlag === 'Y');
    const selected = active.length > 0 ? active : rows;
    const matches: CaliforniaLawSectionMatch[] = [];
    for (const row of selected) {
      let rawContent = row.contentXml;
      if (isLobReference(rawContent)) {
        const lob = lobPayloads.get(basename(rawContent).toLowerCase());
        if (lob === undefined) continue;
        rawContent = lob.toString('utf8');
      }
      const text = extractCaliforniaLawText(rawContent, {
        sectionNum: row.rawSectionNum,
        history: row.history,
      });
      if (text !== '') {
        matches.push({ row, text });
      }
    }
    if (matches.length > 0) {
      results.set(key, matches);
    }
  }

  return results;
}

/**
 * Grounds every California code/constitution item directly from a local `pubinfo_<YYYY>.zip`
 * file, persisting matched section texts in `opts.bucket` while preserving each item's original
 * citizen-facing `source_url`.
 */
export async function groundCaliforniaCodeItemsFromZip(
  zipPath: string,
  items: readonly CaliforniaGroundItem[],
  opts: {
    readonly checkedAt: string;
    readonly bucket: DataBucket;
    readonly rulePaths?: ReadonlySet<string>;
  },
): Promise<Record<string, GroundedMark>> {
  const marks: Record<string, GroundedMark> = {};
  if (items.length === 0) return marks;

  const parsedItems: {
    readonly item: CaliforniaGroundItem;
    readonly refs: readonly CaliforniaCodeRef[];
  }[] = [];
  const refs: CaliforniaCodeRef[] = [];
  for (const item of items) {
    const directRef = parseCaliforniaCodeUrl(item.node.source_url);
    const itemRefs =
      directRef !== null
        ? [directRef]
        : isCaliforniaArchiveUrl(item.node.source_url)
          ? parseCaliforniaCitations(item.node.citation)
          : [];
    if (itemRefs.length === 0) {
      marks[item.path] = {
        grounded: false,
        checked_at: opts.checkedAt,
        text_sha256: null,
        reason: 'not_found',
      };
      continue;
    }
    parsedItems.push({ item, refs: itemRefs });
    refs.push(...itemRefs);
  }

  const resolved = await lookupCaliforniaSectionsFromZip(zipPath, refs);
  const storedShas = new Map<string, Promise<string>>();
  const persist = (text: string): Promise<string> => {
    const existing = storedShas.get(text);
    if (existing !== undefined) return existing;
    const promise = storeText(opts.bucket, text);
    storedShas.set(text, promise);
    return promise;
  };

  for (const { item, refs: itemRefs } of parsedItems) {
    const matches: CaliforniaLawSectionMatch[] = [];
    for (const ref of itemRefs) {
      const found = resolved.get(refKey(ref.lawCode, ref.sectionNum, ref.article));
      if (found !== undefined) matches.push(...found);
    }
    if (matches.length === 0) {
      marks[item.path] = {
        grounded: false,
        checked_at: opts.checkedAt,
        text_sha256: null,
        reason: 'not_found',
      };
      continue;
    }

    const strict = opts.rulePaths?.has(item.path) === true;
    const firstMatch = matches[0];
    if (firstMatch === undefined) continue;
    const candidateTexts =
      matches.length === 1
        ? [firstMatch.text]
        : [...matches.map((m) => m.text), matches.map((m) => m.text).join('\n\n')];

    let matchedText: string | null = null;
    for (const candidate of candidateTexts) {
      const keys = textKeys(candidate);
      const ok = strict
        ? keys.tight.includes(tightKey(item.node.quote))
        : isQuoteGrounded(item.node.quote, keys);
      if (ok) {
        matchedText = candidate;
        break;
      }
    }

    if (matchedText !== null) {
      const sha = await persist(matchedText);
      marks[item.path] = {
        grounded: true,
        checked_at: opts.checkedAt,
        text_sha256: sha,
        reason: 'grounded',
      };
    } else {
      const fallbackText = candidateTexts[0] ?? '';
      const sha = fallbackText === '' ? null : await persist(fallbackText);
      marks[item.path] = {
        grounded: false,
        checked_at: opts.checkedAt,
        text_sha256: sha,
        reason: 'not_found',
      };
    }
  }

  return marks;
}

function refusalReason(result: Exclude<FetchResult, { kind: 'ok' }>): QuoteReason {
  switch (result.kind) {
    case 'disallowed':
      return result.reason === 'not_https' ? 'not_https' : 'refused';
    case 'challenge':
      return 'challenge';
    case 'error':
    case 'not_modified':
      return 'fetch_error';
  }
}

function isTransientOutage(result: FetchResult): boolean {
  return (
    result.kind === 'error' &&
    (((result.reason === 'network' || result.reason === 'timeout') && result.status === null) ||
      (result.reason === 'http_status' &&
        result.status !== null &&
        [500, 502, 503, 504].includes(result.status)))
  );
}

function isZipMediaType(contentType: string | null): boolean {
  const media = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    media === 'application/zip' ||
    media === 'application/x-zip-compressed' ||
    media === 'application/octet-stream' ||
    media === ''
  );
}

type RunCaZipEntry =
  | {
      readonly ok: true;
      readonly zipUrl: string;
      readonly cacheKey: string;
      readonly sha256: string;
      readonly bytes: number;
    }
  | {
      readonly ok: false;
      readonly reason: QuoteReason;
      readonly outage: boolean;
    };

const runCaZipCache = new WeakMap<RunContext, Promise<RunCaZipEntry>>();

function archiveBucketKey(year: number): string {
  return bucketKeys.dataset('ca-pubinfo', String(year), `pubinfo_${String(year)}.zip`);
}

function metaBucketKey(year: number): string {
  return bucketKeys.dataset('ca-pubinfo', String(year), 'meta.json');
}

async function resolveRunCaliforniaCodeZip(
  ctx: RunContext,
  state: string | null,
): Promise<RunCaZipEntry> {
  const candidates = californiaCodeZipCandidateUrls(ctx.now);
  let lastReason: QuoteReason = 'fetch_error';
  let lastOutage = false;

  for (const { year, url: zipUrl } of candidates) {
    const archiveKey = archiveBucketKey(year);
    const metaKey = metaBucketKey(year);
    const cachedMeta = await ctx.bucket.readIndexFile(metaKey, CaPubinfoCacheMetaSchema);
    const hasCachedArchive =
      cachedMeta !== null &&
      cachedMeta.url === zipUrl &&
      cachedMeta.cache_key === archiveKey &&
      (await ctx.bucket.head(archiveKey))?.size === cachedMeta.bytes;
    const conditional =
      hasCachedArchive && (cachedMeta.etag !== null || cachedMeta.last_modified !== null)
        ? { etag: cachedMeta.etag, lastModified: cachedMeta.last_modified }
        : undefined;

    let result: FetchResult;
    try {
      result = await ctx.fetcher.download(
        {
          url: zipUrl,
          class: 'dataset',
          method: 'GET',
          maxBytes: CA_PUBINFO_ZIP_MAX_BYTES,
          ...(conditional === undefined ? {} : { conditional }),
          ...(state === null ? {} : { state }),
        },
        archiveKey,
      );
    } catch (error) {
      if (!(error instanceof ForbiddenHostError)) throw error;
      return { ok: false, reason: 'refused', outage: false };
    }

    if (result.kind === 'not_modified' && hasCachedArchive) {
      return {
        ok: true,
        zipUrl,
        cacheKey: cachedMeta.cache_key,
        sha256: cachedMeta.sha256,
        bytes: cachedMeta.bytes,
      };
    }

    if (result.kind === 'ok') {
      if (!isZipMediaType(result.contentType)) {
        lastReason = 'unsupported_type';
        lastOutage = false;
        continue;
      }
      const meta: CaPubinfoCacheMeta = {
        url: zipUrl,
        cache_key: result.cacheKey,
        etag: result.etag,
        last_modified: result.lastModified,
        sha256: result.sha256,
        bytes: result.bytes,
        fetched_at: ctx.now.toISOString(),
      };
      await ctx.bucket.putJson(metaKey, meta, CaPubinfoCacheMetaSchema);
      return {
        ok: true,
        zipUrl,
        cacheKey: result.cacheKey,
        sha256: result.sha256,
        bytes: result.bytes,
      };
    }

    lastReason = refusalReason(result);
    lastOutage = isTransientOutage(result);
    if (result.kind === 'disallowed' || result.kind === 'challenge') {
      return { ok: false, reason: lastReason, outage: false };
    }
  }

  return { ok: false, reason: lastReason, outage: lastOutage };
}

async function ensureLocalZipFile(
  bucket: DataBucket,
  entry: Extract<RunCaZipEntry, { ok: true }>,
  cacheDir: string | undefined,
): Promise<{ readonly path: string; readonly cleanup: () => Promise<void> } | null> {
  if (cacheDir !== undefined) {
    await mkdir(cacheDir, { recursive: true });
    const cachedPath = join(cacheDir, `${entry.sha256}.zip`);
    try {
      const existing = await stat(cachedPath);
      if (existing.isFile() && existing.size === entry.bytes) {
        return { path: cachedPath, cleanup: () => Promise.resolve() };
      }
    } catch {
      // Cache miss; stream from bucket below.
    }
    const stream = await bucket.getStream(entry.cacheKey);
    if (stream === null) return null;
    const partPath = `${cachedPath}.${String(process.pid)}.${String(Date.now())}.part`;
    try {
      await pipeline(stream.body, createWriteStream(partPath));
      await rename(partPath, cachedPath);
      return { path: cachedPath, cleanup: () => Promise.resolve() };
    } catch (error) {
      await rm(partPath, { force: true });
      throw error;
    }
  }

  const stream = await bucket.getStream(entry.cacheKey);
  if (stream !== null) {
    const temp = await toTempFile(stream.body, '.zip');
    return { path: temp.path, cleanup: () => temp.remove() };
  }
  const bytes = await bucket.getBytes(entry.cacheKey);
  if (bytes === null) return null;
  const temp = await toTempFile(Readable.from([Buffer.from(bytes)]), '.zip');
  return { path: temp.path, cleanup: () => temp.remove() };
}

function defaultDiskCacheDir(): string {
  return join(tmpdir(), 'citizenrun-pipeline', 'ca-code-zip');
}

/**
 * Resolves and grounds California Leginfo code/constitution items using the single official
 * session archive (`downloads.leginfo.legislature.ca.gov/pubinfo_<YYYY>.zip`), caching the
 * archive in both the bucket (with ETag/Last-Modified validation) and local disk so all CA
 * quotes ground in at most one HTTP request per run.
 */
export async function groundCaliforniaCodeItems(
  ctx: RunContext,
  items: readonly CaliforniaGroundItem[],
  opts: {
    readonly state?: string | null;
    readonly previous?: PreviousMarks | null;
    readonly rulePaths?: ReadonlySet<string>;
    readonly outages?: Set<string>;
    readonly cacheDir?: string;
  } = {},
): Promise<Record<string, GroundedMark>> {
  const marks: Record<string, GroundedMark> = {};
  if (items.length === 0) return marks;

  const state = opts.state ?? 'CA';
  let entryPromise = runCaZipCache.get(ctx);
  if (entryPromise === undefined) {
    entryPromise = resolveRunCaliforniaCodeZip(ctx, state);
    runCaZipCache.set(ctx, entryPromise);
  }
  const fetched = await entryPromise;

  const fallbackCarry = (reason: QuoteReason, outage: boolean): Record<string, GroundedMark> => {
    for (const { path, node } of items) {
      if (outage && opts.rulePaths?.has(path)) {
        opts.outages?.add(path);
      }
      const earlier = opts.previous?.[path];
      marks[path] =
        earlier !== undefined &&
        earlier.grounded &&
        earlier.source_url === node.source_url &&
        earlier.quote === node.quote
          ? {
              grounded: true,
              checked_at: earlier.checked_at,
              text_sha256: earlier.text_sha256,
              reason: 'carried',
            }
          : { grounded: false, checked_at: null, text_sha256: null, reason };
    }
    return marks;
  };

  if (!fetched.ok) {
    return fallbackCarry(fetched.reason, fetched.outage);
  }

  const localZip = await ensureLocalZipFile(
    ctx.bucket,
    fetched,
    opts.cacheDir ?? defaultDiskCacheDir(),
  );
  if (localZip === null) {
    return fallbackCarry('fetch_error', false);
  }

  try {
    const zipEntries = await listZip(localZip.path);
    const hasLawTable = zipEntries.some(
      (entry) => basename(entry.name).toLowerCase() === 'law_section_tbl.dat',
    );
    if (!hasLawTable) {
      return fallbackCarry('fetch_error', false);
    }
    const resolvedMarks = await groundCaliforniaCodeItemsFromZip(localZip.path, items, {
      checkedAt: ctx.now.toISOString(),
      bucket: ctx.bucket,
      ...(opts.rulePaths === undefined ? {} : { rulePaths: opts.rulePaths }),
    });
    Object.assign(marks, resolvedMarks);
  } finally {
    await localZip.cleanup();
  }

  ctx.log.info('templates.ground', {
    host: 'downloads.leginfo.legislature.ca.gov',
    result: 'ok',
    quotes: items.length,
  });

  return marks;
}
