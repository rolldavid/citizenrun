// Judicial documents for PIPE-records-documents (D-942 O-M): the index of judges' financial
// disclosure reports that CourtListener (Free Law Project) publishes in its bulk files, read as
// links only, never fetched or parsed (a report's amounts, holdings, family members' names and
// addenda are dropped at parse); and the published final orders of two state judicial conduct
// commissions, Texas's public sanctions and California's public discipline decisions, as
// `state_final_order` documents whose text is read so the documents stage can ground a quote. A
// judge's court, county and office printed beside the name are never read past the parser
// (D-084); names stay in memory and are never logged or stored here. Only published final orders
// are listed: pending cases and open complaints are never read (D-942).
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../lib/runner.ts';
import { COURTLISTENER_BULK_ORIGIN, systemBunzip2 } from './courtlistener.ts';
import type { Bunzip2 } from './courtlistener.ts';
import { DatasetUnavailableError, openDatasetFile, requireDatasetFile } from './dataset.ts';
import { TITLE_MAX, hostedUrl, readPage, request, stopOf, urlPathId } from './house-ethics.ts';
import type { ListingCheck, RequestOptions, SeenDocument } from './house-ethics.ts';
import {
  DISPOSITION_MAX,
  cellText,
  documentText,
  emptyStateCounts,
  nyName,
  oneLine,
} from './states/ny-ethics.ts';
import type {
  StateEthicsDocument,
  StateEthicsPublisher,
  StateEthicsRead,
  StateEthicsReader,
  StateReadOptions,
  StateReaderRow,
} from './states/ny-ethics.ts';

export const SOURCE_IDS = ['courtlistener-fd', 'tx-scjc-sanctions', 'ca-cjp-decisions'] as const;

// ---- CourtListener financial disclosures -------------------------------------------------------

/** The source id, which is also the dataset id the bulk file is stored under. */
export const CL_FD_SOURCE = 'courtlistener-fd';
/** The bulk table of the disclosure reports (its sibling tables of contents are never read). */
export const CL_FD_TABLE = 'financial-disclosures';
/** The file name an edition is stored under, `datasets/courtlistener-fd/<date>/<file>`. */
export const CL_FD_FILE = 'financial-disclosures.csv.bz2';
/** Where CourtListener serves the reports' PDFs; a row's document link is on this host. */
export const CL_STORAGE_ORIGIN = 'https://storage.courtlistener.com';
export const CL_FD_HOSTS: readonly string[] = [
  new URL(COURTLISTENER_BULK_ORIGIN).hostname,
  new URL(CL_STORAGE_ORIGIN).hostname,
];

/** The bucket listing of the table's editions. */
export function clFdListingUrl(): string {
  return `${COURTLISTENER_BULK_ORIGIN}/?list-type=2&prefix=bulk-data/${CL_FD_TABLE}-`;
}

/** One edition's file. */
export function clFdFileUrl(date: string): string {
  return `${COURTLISTENER_BULK_ORIGIN}/bulk-data/${CL_FD_TABLE}-${date}.csv.bz2`;
}

const LISTED_KEY = /<Key>([^<]+)<\/Key>/g;
const OWN_KEY = new RegExp(`^bulk-data/${CL_FD_TABLE}-(\\d{4}-\\d{2}-\\d{2})\\.csv\\.bz2$`);

/**
 * The editions (`YYYY-MM-DD`) the listing names for the disclosure table, oldest first; the
 * sibling tables that share its prefix (`financial-disclosures-gifts-<date>` and the like) are not
 * editions of it.
 */
export function listedFdDates(xml: string): readonly string[] {
  const dates = new Set<string>();
  for (const found of xml.matchAll(LISTED_KEY)) {
    const date = OWN_KEY.exec(found[1] ?? '')?.[1];
    if (date !== undefined) dates.add(date);
  }
  return [...dates].sort();
}

/** The columns read; every other column (the addendum text, thumbnails, hashes) is dropped at parse. */
export const CL_FD_COLUMNS = [
  'id',
  'year',
  'filepath',
  'report_type',
  'is_amended',
  'person_id',
] as const;

/** One report of the index: its ids, year, type and link, and the filer's name its file is named by. */
export type ClDisclosure = {
  readonly id: string;
  readonly personId: string;
  readonly year: number | null;
  /** CourtListener's report type code as filed: -1 unknown, 0 nomination, 1 initial, 2 annual, 3 final. */
  readonly reportType: string;
  readonly amended: boolean;
  readonly documentUrl: string;
  /** The filer's name as the report's file is named (`harry-sandlin-mattice-jr`), memory only. */
  readonly filedName: string | null;
};

/** The table's header lacks a column the reader needs. */
export class ClFdFormatError extends Error {
  override readonly name = 'ClFdFormatError';
  readonly missing: readonly string[];

  constructor(missing: readonly string[]) {
    super(`${CL_FD_TABLE}: missing columns ${missing.join(', ')}`);
    this.missing = missing;
  }
}

/** The PDF of a stored path, each path segment encoded. */
export function clDocumentUrl(filepath: string): string {
  return `${CL_STORAGE_ORIGIN}/${filepath.split('/').map(encodeURIComponent).join('/')}`;
}

/** The filer's name a report's file carries: `<slug>-disclosure.<year>...pdf` gives the slug's words. */
export function clFiledName(filepath: string): string | null {
  const file = filepath.slice(filepath.lastIndexOf('/') + 1);
  const slug = /^([a-z0-9]+(?:-[a-z0-9]+)*)-disclosure\b/iu.exec(file)?.[1];
  return slug === undefined ? null : slug.split('-').join(' ');
}

type ClFdCounts = Record<string, number>;

function bump(counts: ClFdCounts, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

/**
 * The disclosure table: PostgreSQL's COPY form (double quotes, a backslash escape, a header row).
 * A row without an id, a person or a stored PDF path is counted and left out.
 */
export function parseFinancialDisclosures(text: string | Buffer): {
  disclosures: ClDisclosure[];
  counts: ClFdCounts;
} {
  const wanted = new Set<string>(CL_FD_COLUMNS);
  const rows: Record<string, string>[] = parseCsv(text, {
    escape: '\\',
    skip_empty_lines: true,
    columns: (header: string[]) => {
      const missing = [...wanted].filter((name) => !header.includes(name));
      if (missing.length > 0) throw new ClFdFormatError(missing);
      return header.map((name) => (wanted.has(name) ? name : false));
    },
  });
  const counts: ClFdCounts = { rows: rows.length };
  const disclosures: ClDisclosure[] = [];
  for (const row of rows) {
    const id = (row['id'] ?? '').trim();
    const personId = (row['person_id'] ?? '').trim();
    const filepath = (row['filepath'] ?? '').trim();
    if (!/^\d+$/.test(id) || !/^\d+$/.test(personId)) {
      bump(counts, 'no_id');
      continue;
    }
    if (filepath === '' || filepath.startsWith('/') || filepath.includes('..')) {
      bump(counts, 'no_document');
      continue;
    }
    const year = Number((row['year'] ?? '').trim());
    disclosures.push({
      id,
      personId,
      year: Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : null,
      reportType: (row['report_type'] ?? '').trim(),
      amended: (row['is_amended'] ?? '').trim() === 't',
      documentUrl: clDocumentUrl(filepath),
      filedName: clFiledName(filepath),
    });
  }
  return { disclosures, counts };
}

export type ClFdKind =
  'annual_report' | 'candidate_report' | 'new_member_report' | 'termination_report' | 'amendment';

/**
 * CourtListener's report types, each with the name CourtListener gives it and its kind, one to one:
 * a nomination report is the report a nominee files, an initial report the one a judge files on
 * taking office, a final report the one filed on leaving it. An unknown report type has no kind: it
 * is counted and writes no row.
 */
export const CL_FD_TYPES: Readonly<Record<string, { title: string; kind: ClFdKind | null }>> =
  Object.freeze({
    '-1': { title: 'Unknown Report', kind: null },
    '0': { title: 'Nomination Report', kind: 'candidate_report' },
    '1': { title: 'Initial Report', kind: 'new_member_report' },
    '2': { title: 'Annual Report', kind: 'annual_report' },
    '3': { title: 'Final Report', kind: 'termination_report' },
  });

/**
 * A report's kind and title: an amended report of a known type is an `amendment` under its type's
 * name; null for an unknown type or a code the table does not list.
 */
export function clFdKind(disclosure: Pick<ClDisclosure, 'reportType' | 'amended'>): {
  kind: ClFdKind;
  title: string;
} | null {
  const entry = CL_FD_TYPES[disclosure.reportType];
  if (entry === undefined || entry.kind === null) return null;
  return { kind: disclosure.amended ? 'amendment' : entry.kind, title: entry.title };
}

export type ClFdRead = {
  /** The edition read; null when the listing gave none. */
  edition: string | null;
  disclosures: ClDisclosure[];
  /** The edition's file as a listing check: present only when the listing (and, on a full read, the file) answered. */
  listings: ListingCheck[];
  changed: boolean;
  counts: ClFdCounts;
  /** `refused`, `deferred`, `listing_failed:courtlistener-fd`, `layout_changed:courtlistener-fd`, `dataset_unavailable:<reason>`. */
  faults: string[];
};

export type ClFdReadOptions = {
  readonly prior?: readonly ListingCheck[];
  /** The daily change test: only the listing is read. */
  readonly changeTest?: boolean;
  readonly bunzip2?: Bunzip2;
};

async function readStored(ctx: RunContext, key: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of await openDatasetFile(ctx, key)) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

/**
 * The newest edition of the disclosure index: the bucket listing (a `dataset` request), then, unless
 * this is the change test, the edition's file through the dataset store. The edition is changed when
 * the prior checks hold no check of its file. A file that cannot be had or read leaves no listing
 * check, so the next run tries again.
 */
export async function readCourtListenerFd(
  ctx: RunContext,
  opts: ClFdReadOptions = {},
): Promise<ClFdRead> {
  const counts: ClFdCounts = {};
  const nothing = (fault: string, edition: string | null = null): ClFdRead => ({
    edition,
    disclosures: [],
    listings: [],
    changed: false,
    counts,
    faults: [fault],
  });
  const listed = await request(ctx, { url: clFdListingUrl(), class: 'dataset' });
  const stop = stopOf(listed);
  if (stop !== null) return nothing(stop);
  if (listed.kind !== 'ok') return nothing(`listing_failed:${CL_FD_SOURCE}`);
  const bytes = await ctx.bucket.getBytes(listed.cacheKey);
  if (bytes === null) return nothing(`listing_failed:${CL_FD_SOURCE}`);
  const edition = listedFdDates(Buffer.from(bytes).toString('utf8')).at(-1);
  if (edition === undefined) return nothing(`layout_changed:${CL_FD_SOURCE}`);
  const url = clFdFileUrl(edition);
  const check: ListingCheck = {
    url,
    etag: null,
    lastModified: null,
    textSha256: createHash('sha256').update(url, 'utf8').digest('hex'),
    rawKey: null,
    checkedAt: ctx.now.toISOString(),
  };
  const changed = !(opts.prior ?? []).some((prior) => prior.url === url);
  if (opts.changeTest === true) {
    return { edition, disclosures: [], listings: [check], changed, counts, faults: [] };
  }
  let packed: Buffer;
  try {
    const key = await requireDatasetFile(ctx, {
      dataset: CL_FD_SOURCE,
      edition,
      url,
      file: CL_FD_FILE,
    });
    packed = await readStored(ctx, key);
  } catch (error) {
    if (error instanceof DatasetUnavailableError) {
      return nothing(`dataset_unavailable:${error.reason}`, edition);
    }
    throw error;
  }
  let parsed: ReturnType<typeof parseFinancialDisclosures>;
  try {
    parsed = parseFinancialDisclosures(await (opts.bunzip2 ?? systemBunzip2)(packed));
  } catch (error) {
    if (error instanceof ClFdFormatError) return nothing(`layout_changed:${CL_FD_SOURCE}`, edition);
    throw error;
  }
  return {
    edition,
    disclosures: parsed.disclosures,
    listings: [check],
    changed,
    counts: parsed.counts,
    faults: [],
  };
}

// ---- State judicial conduct orders: shared ----------------------------------------------------

/** One final order a listing shows, with the judge it is about. */
export type ListedOrder = {
  names: string[]; // memory only
  title: string;
  url: string | null; // null when the link is not on the publisher's host
  disposition: string;
  publishedOn: string | null;
  /** The listing page it was read from. */
  sourceUrl: string;
};

/** What a listing parser found: the final orders, and the rows it read without a document or a known form. */
export type ParsedOrders = {
  orders: ListedOrder[];
  rows: number;
  noDocument: number;
  unknownStatus: number;
};

/** A quoted nickname inside a printed name (`Francisco "Frank" Gutierrez`). */
const NICKNAME = /\s*["“][^"”]*["”]/gu;
/** A judge's honorific before the name. */
const HONORIFIC = /^(?:The\s+)?(?:Hon(?:orable)?\.?|Judge|Justice)\s+/iu;

/** A judge's name as given names then family name, the honorific and a quoted nickname dropped. */
export function judgeName(printed: string): string {
  const bare = oneLine(oneLine(printed).replace(HONORIFIC, '').replace(NICKNAME, ' '));
  return nyName(bare);
}

/**
 * Reads the listed orders' texts (a scan or an unreadable document is skipped and counted). Two
 * rows that link the same document are one document naming both. A refusal or a deferral returns
 * nothing: every order of the publisher, or none.
 */
async function collectOrders(
  ctx: RunContext,
  spec: { readonly id: StateEthicsPublisher; readonly request: RequestOptions },
  parsed: ParsedOrders,
  listings: ListingCheck[],
  changed: boolean,
  opts: StateReadOptions,
): Promise<StateEthicsRead> {
  const counts = emptyStateCounts();
  counts.rows = parsed.rows;
  counts.noDocument = parsed.noDocument;
  counts.unknownStatus = parsed.unknownStatus;
  const nothing = (fault: string): StateEthicsRead => ({
    documents: [],
    listings,
    seen: [],
    changed,
    counts,
    faults: [fault],
  });
  const byUrl = new Map<string, ListedOrder>();
  for (const listed of parsed.orders) {
    if (listed.url === null) {
      counts.offHost += 1;
      continue;
    }
    const known = byUrl.get(listed.url);
    if (known === undefined) {
      byUrl.set(listed.url, { ...listed, names: [...listed.names] });
      continue;
    }
    for (const name of listed.names) {
      if (!known.names.includes(name)) known.names.push(name);
    }
  }
  const documents: StateEthicsDocument[] = [];
  const seen: SeenDocument[] = [];
  for (const [url, listed] of byUrl) {
    const document: StateEthicsDocument = {
      publisher: spec.id,
      documentId: urlPathId(url),
      kind: 'state_final_order',
      title: listed.title.slice(0, TITLE_MAX),
      publishedOn: listed.publishedOn,
      documentUrl: url,
      sourceUrl: listed.sourceUrl,
      textSha256: null,
      disposition: listed.disposition.slice(0, DISPOSITION_MAX),
      namedPersons: listed.names,
    };
    if (opts.readText !== undefined && !opts.readText(document)) {
      counts.textNotRead += 1;
      documents.push(document);
      continue;
    }
    const text = await documentText(
      ctx,
      url,
      { known: opts.known?.get(url), request: spec.request },
      counts,
    );
    if ('stop' in text) return nothing(text.stop);
    if ('skip' in text) continue;
    seen.push({ entryUrl: listed.sourceUrl, documentUrl: url, textSha256: text.sha });
    documents.push({ ...document, textSha256: text.sha });
  }
  return {
    documents,
    listings,
    seen,
    changed,
    counts,
    faults: counts.unreadable > 0 ? ['documents_unreadable'] : [],
  };
}

// ---- Texas: State Commission on Judicial Conduct, public sanctions ------------------------------

export const TX_SCJC_HOSTS: readonly string[] = ['www.scjc.texas.gov'];
export const TX_SANCTIONS_URL = 'https://www.scjc.texas.gov/discipline/public-sanctions/';
/** The first fiscal year read (D-1016: from 2018). */
export const TX_FIRST_FISCAL_YEAR = 2018;

const TX_YEAR_PATH = /^\/discipline\/public-sanctions\/fy(\d{4})\/$/u;

/** The fiscal year pages the public sanctions page links, from TX_FIRST_FISCAL_YEAR, newest first. */
export function parseTxYearPages(
  html: string,
  pageUrl: string,
): { url: string; fiscalYear: number }[] {
  const $ = load(html);
  const pages = new Map<string, number>();
  for (const a of $('a[href]').toArray()) {
    const url = hostedUrl($(a).attr('href'), pageUrl, TX_SCJC_HOSTS);
    if (url === null) continue;
    const year = Number(TX_YEAR_PATH.exec(new URL(url).pathname)?.[1] ?? NaN);
    if (Number.isInteger(year) && year >= TX_FIRST_FISCAL_YEAR) pages.set(url, year);
  }
  return [...pages.entries()]
    .map(([url, fiscalYear]) => ({ url, fiscalYear }))
    .sort((a, b) => b.fiscalYear - a.fiscalYear);
}

/**
 * A date as the sanctions tables print it (`08/25/26` or `10/03/2018`), as ISO. A two-digit year is
 * read in the century that puts it in the page's fiscal year or the one before (a fiscal year starts
 * on September 1). Null when it is no real date.
 */
export function txDate(text: string, fiscalYear: number): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/u.exec(oneLine(text));
  if (match === null) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  let year = Number(match[3]);
  if ((match[3] ?? '').length === 2) {
    year += 2000;
    if (year > fiscalYear + 1) year -= 100;
  }
  const at = new Date(Date.UTC(year, month - 1, day));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) {
    return null;
  }
  return at.toISOString().slice(0, 10);
}

/**
 * One fiscal year's table: the columns found by their headings (Judge, Date Issued, Case Number(s),
 * Action); the Court column is never read. Each linked action is a final order: its link text is the
 * disposition, the case numbers cell the title. A row without a link has no document. Null when the
 * page holds no such table (a changed layout).
 */
export function parseTxSanctions(
  html: string,
  pageUrl: string,
  fiscalYear: number,
): ParsedOrders | null {
  const $ = load(html);
  for (const table of $('table').toArray()) {
    const rows = $(table).find('tr').toArray();
    const textsOf = (row: (typeof rows)[number]) =>
      $(row)
        .children('th, td')
        .toArray()
        .map((cell) => cellText($(cell)).toLowerCase());
    const at = rows.findIndex((row) => {
      const texts = textsOf(row);
      return texts.includes('judge') && texts.includes('action');
    });
    const headerRow = rows[at];
    if (headerRow === undefined) continue;
    const headings = textsOf(headerRow);
    const judge = headings.indexOf('judge');
    const date = headings.findIndex((text) => text.startsWith('date'));
    const cases = headings.findIndex((text) => text.startsWith('case number'));
    const action = headings.indexOf('action');
    const out: ParsedOrders = { orders: [], rows: 0, noDocument: 0, unknownStatus: 0 };
    for (const row of rows.slice(at + 1)) {
      const cells = $(row).children('th, td').toArray();
      if (cells.length === 0) continue;
      const cell = (index: number) => (index < 0 ? undefined : cells[index]);
      const judgeCell = cell(judge);
      const name = judgeCell === undefined ? '' : judgeName(cellText($(judgeCell)));
      if (name === '') continue;
      out.rows += 1;
      const actionCell = cell(action);
      const links = actionCell === undefined ? [] : $(actionCell).find('a[href]').toArray();
      const dateCell = cell(date);
      const casesCell = cell(cases);
      const caseText = casesCell === undefined ? '' : cellText($(casesCell));
      let linked = false;
      for (const a of links) {
        const disposition = oneLine($(a).text());
        if (disposition === '') continue;
        linked = true;
        out.orders.push({
          names: [name],
          title: caseText === '' ? disposition : caseText,
          url: hostedUrl($(a).attr('href'), pageUrl, TX_SCJC_HOSTS),
          disposition,
          publishedOn: dateCell === undefined ? null : txDate(cellText($(dateCell)), fiscalYear),
          sourceUrl: pageUrl,
        });
      }
      if (!linked) out.noDocument += 1;
    }
    return out;
  }
  return null;
}

const TX_CRAWL: RequestOptions = { class: 'crawl', state: 'TX' };
const TX_ID: StateEthicsPublisher = 'tx-scjc-sanctions';

/**
 * Texas's public sanctions: the public sanctions page, then each fiscal year page it links from
 * 2018. The change test reads the page and the newest fiscal year's page only, where a new sanction
 * appears.
 */
export async function readTxSanctions(
  ctx: RunContext,
  opts: StateReadOptions = {},
): Promise<StateEthicsRead> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const listings: ListingCheck[] = [];
  let changed = false;
  // A fault leaves no listing check, so the next run's change test reads the publisher again.
  const fail = (fault: string): StateEthicsRead => ({
    documents: [],
    listings: [],
    seen: [],
    changed: false,
    counts: emptyStateCounts(),
    faults: [fault],
  });
  const read = async (url: string) => {
    const page = await readPage(ctx, url, prior.get(url), { ...TX_CRAWL, format: 'html' });
    if (page.kind === 'page') {
      listings.push(page.check);
      changed ||= page.changed;
    }
    return page;
  };
  const index = await read(TX_SANCTIONS_URL);
  if (index.kind === 'refused' || index.kind === 'deferred') return fail(index.kind);
  if (index.kind === 'failed') return fail(`listing_failed:${TX_ID}`);
  const years = parseTxYearPages(index.body, TX_SANCTIONS_URL);
  if (years.length === 0) return fail(`layout_changed:${TX_ID}`);
  const parsed: ParsedOrders = { orders: [], rows: 0, noDocument: 0, unknownStatus: 0 };
  for (const { url, fiscalYear } of opts.changeTest === true ? years.slice(0, 1) : years) {
    const page = await read(url);
    if (page.kind === 'refused' || page.kind === 'deferred') return fail(page.kind);
    if (page.kind === 'failed') return fail(`listing_failed:${TX_ID}`);
    const year = parseTxSanctions(page.body, url, fiscalYear);
    if (year === null) return fail(`layout_changed:${TX_ID}`);
    parsed.orders.push(...year.orders);
    parsed.rows += year.rows;
    parsed.noDocument += year.noDocument;
  }
  if (opts.changeTest === true) {
    const counts = emptyStateCounts();
    counts.rows = parsed.rows;
    return { documents: [], listings, seen: [], changed, counts, faults: [] };
  }
  return collectOrders(ctx, { id: TX_ID, request: TX_CRAWL }, parsed, listings, changed, opts);
}

// ---- California: Commission on Judicial Performance, public decisions ----------------------------

export const CA_CJP_HOSTS: readonly string[] = ['cjp.ca.gov'];
export const CA_DECISIONS_URL = 'https://cjp.ca.gov/decisions_by_judges/';

/** The page's heading; the decisions are listed in the text block it opens. */
export const CA_DECISIONS_HEADING = /^Decisions by Judge['’]s Name$/u;
/** The heading of the court cases about the Commission below the list, which are not read. */
const CA_OTHER_CASES = /Other Cases Relating to the Commission/u;

/** `<FAMILY>, <Given> – <court>, <disposition> (<year>)`; the court part may be missing. */
const CA_ENTRY = /^(.+?)\s*,\s*(.+?)\s+[–—-]\s+(.+?)\s*\((\d{4})\)$/u;

/**
 * The decisions by judge's name: one line per decision, the family name linked to the decision. The
 * disposition is the line's last comma-separated part before the year; the court before it is never
 * kept. The title is the disposition and its year as printed. A linked line of another form is
 * counted as unknown. Null when the heading's block is missing (a changed layout).
 */
export function parseCaDecisions(html: string, pageUrl: string): ParsedOrders | null {
  const $ = load(html);
  const block = $('h1')
    .toArray()
    .find((h1) => CA_DECISIONS_HEADING.test(oneLine($(h1).text())));
  if (block === undefined) return null;
  const container = $(block).parent();
  let body = container.html() ?? '';
  const other = CA_OTHER_CASES.exec(body);
  if (other !== null) body = body.slice(0, other.index);
  const out: ParsedOrders = { orders: [], rows: 0, noDocument: 0, unknownStatus: 0 };
  for (const fragment of body.split(/<br\s*\/?>|<\/p>/iu)) {
    const line = load(`<div>${fragment}</div>`);
    const links = line('a[href]')
      .toArray()
      .filter((a) => /\.pdf$/iu.test(new URL(line(a).attr('href') ?? '', pageUrl).pathname));
    if (links.length === 0) continue;
    out.rows += 1;
    const text = oneLine(line('div').first().text());
    const match = CA_ENTRY.exec(text);
    const family = oneLine(line(links[0]).text());
    if (match === null || family === '' || oneLine(match[1] ?? '') !== family) {
      out.unknownStatus += 1;
      continue;
    }
    const disposition = oneLine((match[3] ?? '').split(/,\s+/u).at(-1) ?? '');
    const name = judgeName(`${family}, ${match[2] ?? ''}`);
    if (disposition === '' || name === '') {
      out.unknownStatus += 1;
      continue;
    }
    for (const a of links) {
      out.orders.push({
        names: [name],
        title: `${disposition} (${match[4] ?? ''})`,
        url: hostedUrl(line(a).attr('href'), pageUrl, CA_CJP_HOSTS),
        disposition,
        publishedOn: null,
        sourceUrl: pageUrl,
      });
    }
  }
  return out.rows === 0 ? null : out;
}

const CA_CRAWL: RequestOptions = { class: 'crawl', state: 'CA' };
const CA_ID: StateEthicsPublisher = 'ca-cjp-decisions';

/** California's public decisions by judge's name: one page. */
export async function readCaDecisions(
  ctx: RunContext,
  opts: StateReadOptions = {},
): Promise<StateEthicsRead> {
  const prior = opts.prior?.find((check) => check.url === CA_DECISIONS_URL);
  const fail = (fault: string): StateEthicsRead => ({
    documents: [],
    listings: [],
    seen: [],
    changed: false,
    counts: emptyStateCounts(),
    faults: [fault],
  });
  const page = await readPage(ctx, CA_DECISIONS_URL, prior, { ...CA_CRAWL, format: 'html' });
  if (page.kind === 'refused' || page.kind === 'deferred') return fail(page.kind);
  if (page.kind === 'failed') return fail(`listing_failed:${CA_ID}`);
  const parsed = parseCaDecisions(page.body, CA_DECISIONS_URL);
  if (parsed === null) return fail(`layout_changed:${CA_ID}`);
  if (opts.changeTest === true) {
    const counts = emptyStateCounts();
    counts.rows = parsed.rows;
    return {
      documents: [],
      listings: [page.check],
      seen: [],
      changed: page.changed,
      counts,
      faults: [],
    };
  }
  return collectOrders(
    ctx,
    { id: CA_ID, request: CA_CRAWL },
    parsed,
    [page.check],
    page.changed,
    opts,
  );
}

// ---- The reader table's rows -------------------------------------------------------------------

export const TX_JUDICIAL_READER: StateEthicsReader = { id: TX_ID, read: readTxSanctions };
export const CA_JUDICIAL_READER: StateEthicsReader = { id: CA_ID, read: readCaDecisions };

/** Texas: the judicial conduct commission's public sanctions. */
export const TX_JUDICIAL_READERS: StateReaderRow = { judicial: [TX_JUDICIAL_READER] };
/** California: the judicial performance commission's public decisions. */
export const CA_JUDICIAL_READERS: StateReaderRow = { judicial: [CA_JUDICIAL_READER] };
