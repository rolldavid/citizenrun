// ICE's list of 287(g) participating agencies (PIPE-records-executive, source `ice-287g`). The
// program page links a workbook of every agency with a signed memorandum of agreement: one row per
// agreement, with the agency's state, name, type, county, support type, signing date and a link to
// the agreement. The workbook's name may change with a publication, so its link is found on the
// page at every run, never written here. Public domain (17 U.S.C. 105); it names agencies, no
// person. A refusal from the host returns nothing (D-331 rule 5; the host is then an
// OI-local-fetches item).
import { Readable } from 'node:stream';
import { load } from 'cheerio';
import { XMLParser } from 'fast-xml-parser';
import { PIPELINE_STATES } from '../lib/states.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { readXlsxSheets } from '../lib/xlsx.ts';
import type { XlsxValue } from '../lib/xlsx.ts';
import { listZip, openZipEntry, toTempFile } from '../lib/zip.ts';

/** The 287(g) program page; it answers from `https://www.ice.gov/287g` after a redirect. */
export const ICE_287G_PAGE = 'https://www.ice.gov/identify-and-arrest/287g';
/** The base a relative link on the page resolves against. */
const PAGE_BASE = 'https://www.ice.gov/287g';

/** The largest program page and workbook read. */
const PAGE_MAX_BYTES = 5_000_000;
const FILE_MAX_BYTES = 20_000_000;
/** The largest workbook part read as text for its links. */
const PART_MAX_BYTES = 50_000_000;

/** A workbook that is not the participating agencies list as published. */
export class IceAgencyFileError extends Error {
  override readonly name = 'IceAgencyFileError';
}

/** One row of the participating agencies workbook: one agreement, every value as written. */
export type IceAgency = {
  /** The state as the list writes it (`ALABAMA`), trimmed. */
  readonly state: string;
  /** The agency's name as written, trimmed. */
  readonly agency: string;
  /** The TYPE column as written, trimmed (`County`, `Municipality`, `State Agency`). */
  readonly agencyType: string;
  /** The SUPPORT TYPE column as written, trimmed (`Task Force Model`). */
  readonly supportType: string;
  /** The SIGNED date as YYYY-MM-DD; null when the cell is empty or not a date. */
  readonly signed: string | null;
  /** The target of the MOA cell's link, as written; null when the cell has none. */
  readonly agreementUrl: string | null;
};

/** The three agreements of 287(g) (T-executive_actions `agreement_model`). */
export type IceSupportModel = 'jail_enforcement' | 'task_force' | 'warrant_service_officer';

const SUPPORT_MODELS: ReadonlyMap<string, IceSupportModel> = new Map([
  ['jail enforcement model', 'jail_enforcement'],
  ['task force model', 'task_force'],
  ['warrant service officer', 'warrant_service_officer'],
]);

function words(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

/** The agreement model of a SUPPORT TYPE as written; null for any other wording. */
export function supportModel(supportType: string): IceSupportModel | null {
  return SUPPORT_MODELS.get(words(supportType).toLowerCase()) ?? null;
}

/** The postal code of a state the list names (`NORTH CAROLINA`); null for a territory or any other name. */
export function iceStateCode(state: string): string | null {
  const wanted = words(state).toUpperCase();
  return PIPELINE_STATES.find((s) => s.name.toUpperCase() === wanted)?.code ?? null;
}

/**
 * The participating agencies workbook the program page links: the first link, in page order, to an
 * `.xlsx` file whose text or address names the participating agencies, resolved against the page
 * and kept only when it is https. A link inside an HTML comment is not a link. Null when the page
 * has none.
 */
export function findAgencyFileUrl(html: string, base: string = PAGE_BASE): string | null {
  const $ = load(html);
  const found: string[] = [];
  $('a[href]').each((_, element) => {
    const href = $(element).attr('href') ?? '';
    let url: URL;
    try {
      url = new URL(href.trim(), base);
    } catch {
      return;
    }
    if (url.protocol !== 'https:' || !/\.xlsx$/iu.test(url.pathname)) return;
    const named = /participating/iu.test($(element).text()) || /participating/iu.test(url.pathname);
    if (named) found.push(url.toString());
  });
  return found[0] ?? null;
}

const HEADER = {
  state: 'STATE',
  agency: 'LAW ENFORCEMENT AGENCY',
  agencyType: 'TYPE',
  supportType: 'SUPPORT TYPE',
  signed: 'SIGNED',
} as const;
const AGREEMENT_HEADER = 'MOA';
/** The header row is one of the first rows of the sheet. */
const HEADER_SEARCH_ROWS = 10;

type Columns = { readonly [K in keyof typeof HEADER]: number } & {
  readonly agreement: number | null;
};

function cellText(value: XlsxValue | undefined): string {
  if (value === null || value === undefined) return '';
  return words(String(value));
}

function headerColumns(values: readonly XlsxValue[]): Columns | null {
  const names = values.map((value) => cellText(value).toUpperCase());
  const at = (name: string): number => names.indexOf(name);
  const columns = {
    state: at(HEADER.state),
    agency: at(HEADER.agency),
    agencyType: at(HEADER.agencyType),
    supportType: at(HEADER.supportType),
    signed: at(HEADER.signed),
  };
  if (Object.values(columns).some((index) => index < 0)) return null;
  const agreement = at(AGREEMENT_HEADER);
  return { ...columns, agreement: agreement < 0 ? null : agreement };
}

const DAY_MS = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;

function calendarDate(year: number, month: number, day: number): string | null {
  const at = new Date(Date.UTC(year, month - 1, day));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) {
    return null;
  }
  return at.toISOString().slice(0, 10);
}

/** A SIGNED cell: an Excel date serial (the file's date system), an ISO date or `M/D/YYYY`. */
function signedDate(value: XlsxValue | undefined, date1904: boolean): string | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 1 || value > 2_958_465) return null;
    const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    return new Date(base + Math.floor(value) * DAY_MS).toISOString().slice(0, 10);
  }
  const text = cellText(value);
  const iso = ISO_DATE.exec(text);
  if (iso !== null) return calendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const us = US_DATE.exec(text);
  if (us !== null) return calendarDate(Number(us[3]), Number(us[1]), Number(us[2]));
  return null;
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

function asList(value: unknown): readonly unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function attr(node: unknown, name: string): string | null {
  if (typeof node !== 'object' || node === null) return null;
  const value = (node as Record<string, unknown>)[`@_${name}`];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
}

function child(node: unknown, name: string): unknown {
  if (typeof node !== 'object' || node === null) return undefined;
  return (node as Record<string, unknown>)[name];
}

async function entryText(
  path: string,
  names: ReadonlySet<string>,
  name: string,
): Promise<string | null> {
  if (!names.has(name)) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of await openZipEntry(path, name)) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.byteLength;
    if (size > PART_MAX_BYTES) throw new IceAgencyFileError(`the part ${name} is too large`);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** A relationship target as a zip entry name, relative to the folder of the part that holds it. */
function partName(folder: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = folder === '' ? [] : folder.split('/');
  for (const step of target.split('/')) {
    if (step === '..') parts.pop();
    else if (step !== '.' && step !== '') parts.push(step);
  }
  return parts.join('/');
}

/** The relationships of one part: id to target and whether it points outside the package. */
function relationships(text: string | null): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  if (text === null) return out;
  const root = child(xml.parse(text), 'Relationships');
  for (const rel of asList(child(root, 'Relationship'))) {
    const id = attr(rel, 'Id');
    const target = attr(rel, 'Target');
    if (id !== null && target !== null) out.set(id, target);
  }
  return out;
}

const HYPERLINK = /<hyperlink\b[^>]*>/gu;
const CELL_REF = /^([A-Z]{1,3})(\d+)(?::([A-Z]{1,3})(\d+))?$/u;

function columnLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    out = String.fromCharCode(65 + rest) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

type SheetFacts = {
  /** The first sheet's name, as the workbook part gives it. */
  readonly sheet: string;
  readonly date1904: boolean;
  /** Each linked cell (`G12`) and its link's target, as written. */
  readonly links: ReadonlyMap<string, string>;
};

/**
 * The first sheet's name, the workbook's date system and the targets of the first sheet's cell
 * links. The streaming reader leaves links out, so they are read from the sheet's own parts: its
 * `<hyperlink>` elements and its relationships.
 */
async function sheetFacts(bytes: Uint8Array): Promise<SheetFacts> {
  const file = await toTempFile(Readable.from([Buffer.from(bytes)]), '.xlsx');
  try {
    const names = new Set((await listZip(file.path)).map((entry) => entry.name));
    const workbookText = await entryText(file.path, names, 'xl/workbook.xml');
    if (workbookText === null) throw new IceAgencyFileError('the workbook part is absent');
    const workbook = child(xml.parse(workbookText), 'workbook');
    const flag = attr(child(workbook, 'workbookPr'), 'date1904');
    const date1904 = flag === '1' || flag === 'true';
    const first = asList(child(child(workbook, 'sheets'), 'sheet'))[0];
    const sheet = attr(first, 'name');
    const relId = attr(first, 'r:id');
    if (sheet === null || relId === null) throw new IceAgencyFileError('the workbook has no sheet');
    const workbookRels = relationships(
      await entryText(file.path, names, 'xl/_rels/workbook.xml.rels'),
    );
    const target = workbookRels.get(relId);
    if (target === undefined) throw new IceAgencyFileError('the first sheet has no part');
    const sheetPart = partName('xl', target);
    const slash = sheetPart.lastIndexOf('/');
    const folder = slash < 0 ? '' : sheetPart.slice(0, slash);
    const base = slash < 0 ? sheetPart : sheetPart.slice(slash + 1);
    const sheetText = await entryText(file.path, names, sheetPart);
    if (sheetText === null) throw new IceAgencyFileError('the first sheet is absent');
    const sheetRels = relationships(
      await entryText(file.path, names, `${folder === '' ? '' : `${folder}/`}_rels/${base}.rels`),
    );
    const links = new Map<string, string>();
    for (const tag of sheetText.match(HYPERLINK) ?? []) {
      const ref = /\bref="([^"]*)"/u.exec(tag)?.[1];
      const id = /\s[A-Za-z0-9_]+:id="([^"]*)"/u.exec(tag)?.[1];
      const linkTarget = id === undefined ? undefined : sheetRels.get(id);
      const cells = ref === undefined ? null : CELL_REF.exec(ref);
      if (linkTarget === undefined || cells === null) continue;
      const [, fromCol = '', fromRow = '', toCol, toRow] = cells;
      // A link over a range of one column applies to each of its cells.
      const last = toCol === undefined || toCol === fromCol ? Number(toRow ?? fromRow) : null;
      if (last === null) continue;
      for (let row = Number(fromRow); row <= last; row += 1) {
        if (!links.has(`${fromCol}${String(row)}`))
          links.set(`${fromCol}${String(row)}`, linkTarget);
      }
    }
    return { sheet, date1904, links };
  } finally {
    await file.remove();
  }
}

/**
 * Every agreement row of the participating agencies workbook, in file order. The header row is
 * found by its names (STATE, LAW ENFORCEMENT AGENCY, TYPE, SUPPORT TYPE, SIGNED and, when present,
 * MOA); a row with no agency name is left out. Values are kept as written, with runs of white
 * space made one space. Throws IceAgencyFileError when the workbook has no such header.
 */
export async function parseAgencies(bytes: Uint8Array): Promise<IceAgency[]> {
  const facts = await sheetFacts(bytes);
  const rows: IceAgency[] = [];
  let columns: Columns | null = null;
  for await (const row of readXlsxSheets(Readable.from([Buffer.from(bytes)]), {
    sheets: [facts.sheet],
  })) {
    if (columns === null) {
      if (row.rowNumber > HEADER_SEARCH_ROWS) break;
      columns = headerColumns(row.values);
      continue;
    }
    const agency = cellText(row.values[columns.agency]);
    if (agency === '') continue;
    const link =
      columns.agreement === null
        ? undefined
        : facts.links.get(`${columnLetters(columns.agreement)}${String(row.rowNumber)}`);
    rows.push({
      state: cellText(row.values[columns.state]),
      agency,
      agencyType: cellText(row.values[columns.agencyType]),
      supportType: cellText(row.values[columns.supportType]),
      signed: signedDate(row.values[columns.signed], facts.date1904),
      agreementUrl: link === undefined ? null : link.trim(),
    });
  }
  if (columns === null) {
    throw new IceAgencyFileError('the workbook has no participating agencies header');
  }
  return rows;
}

/** What one read of the list came to. */
export type IceRead =
  | {
      readonly kind: 'ok';
      /** The page as it answered (after its redirect): every row's source link. */
      readonly pageUrl: string;
      readonly fileUrl: string;
      readonly agencies: readonly IceAgency[];
      /** The workbook's validators, for the next run's conditional request. */
      readonly file: {
        readonly etag: string | null;
        readonly lastModified: string | null;
        readonly sha256: string;
      };
    }
  /** The workbook has not changed since the validators given. */
  | { readonly kind: 'not_modified'; readonly pageUrl: string; readonly fileUrl: string }
  /** The page links no participating agencies workbook. */
  | { readonly kind: 'no_file_link'; readonly pageUrl: string }
  /** The host refused the fetcher (a challenge or a 403): an OI-local-fetches item. */
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  /** The host's count for the day is spent; tried again on the next run. */
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

type Failure = Extract<IceRead, { kind: 'refused' | 'deferred' | 'fetch_error' }>;

function failureOf(url: string, result: Exclude<FetchResult, { kind: 'ok' }>): Failure {
  if (result.kind === 'disallowed') {
    if (result.reason === 'daily_cap') return { kind: 'deferred' };
    if (result.reason === 'blocked_host') return { kind: 'refused', url, status: null };
    return { kind: 'fetch_error', url };
  }
  if (result.kind === 'challenge') return { kind: 'refused', url, status: result.status };
  if (result.kind === 'error' && result.status === 403) {
    return { kind: 'refused', url, status: 403 };
  }
  return { kind: 'fetch_error', url };
}

/**
 * Reads the program page, finds the workbook's link on it and reads the workbook, through the
 * fetcher (robots.txt read and recorded, the host's pace and daily count, the project's user
 * agent). With `conditional`, the workbook is asked for only if it changed since those validators.
 * Throws IceAgencyFileError when the workbook is not the list as published.
 */
export async function readIceAgencies(
  ctx: RunContext,
  opts: {
    readonly conditional?: { readonly etag: string | null; readonly lastModified: string | null };
  } = {},
): Promise<IceRead> {
  const page = await ctx.fetcher.fetch({
    url: ICE_287G_PAGE,
    class: 'dataset',
    maxBytes: PAGE_MAX_BYTES,
  });
  if (page.kind === 'not_modified') return { kind: 'fetch_error', url: ICE_287G_PAGE };
  if (page.kind !== 'ok') return failureOf(ICE_287G_PAGE, page);
  const html = await ctx.bucket.getBytes(page.cacheKey);
  if (html === null) return { kind: 'fetch_error', url: ICE_287G_PAGE };
  const fileUrl = findAgencyFileUrl(Buffer.from(html).toString('utf8'), page.finalUrl);
  if (fileUrl === null) return { kind: 'no_file_link', pageUrl: page.finalUrl };
  const file = await ctx.fetcher.fetch({
    url: fileUrl,
    class: 'dataset',
    maxBytes: FILE_MAX_BYTES,
    ...(opts.conditional === undefined ? {} : { conditional: opts.conditional }),
  });
  if (file.kind === 'not_modified')
    return { kind: 'not_modified', pageUrl: page.finalUrl, fileUrl };
  if (file.kind !== 'ok') return failureOf(fileUrl, file);
  const bytes = await ctx.bucket.getBytes(file.cacheKey);
  if (bytes === null) return { kind: 'fetch_error', url: fileUrl };
  return {
    kind: 'ok',
    pageUrl: page.finalUrl,
    fileUrl,
    agencies: await parseAgencies(bytes),
    file: { etag: file.etag, lastModified: file.lastModified, sha256: file.sha256 },
  };
}
