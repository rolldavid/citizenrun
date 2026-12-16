// State ethics final orders, first batch (PIPE-records-documents, D-942 O-M): the published final
// orders and decisions of the Texas Ethics Commission, the Florida Commission on Ethics, the Georgia
// State Ethics Commission, the Illinois Executive Ethics Commission, the Minnesota Campaign Finance
// and Public Disclosure Board and the Connecticut Office of State Ethics, each read from the
// publisher's own public listing as `state_final_order` documents. A matter that has no published
// final disposition is never listed (D-942). None of these states publishes its statements of
// economic interest as a public listing, so this file holds order readers only.
//
// Allow-listed reading (D-084): each reader reads the order's link, its id, its date, its published
// disposition and the respondent's name, and nothing else. A complainant, an allegation, an agency,
// a statute, a penalty and a narrative are never read past the parser; the respondent's name is kept
// in memory for the reviewed-alias match (M4) and never logged or stored here. A document's text is
// read only when the caller asks for it (the documents stage asks only for linked names) and a
// scanned PDF is skipped and counted. Every request is a call on the run's fetcher (D-331).
import { load } from 'cheerio';
import { extractPdfText, PdfUnreadable } from '../crawlers/text-pdf.ts';
import { storeText } from '../crawlers/text-store.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  TITLE_MAX,
  hostedUrl,
  listingDate,
  readPage,
  request,
  stopOf,
  urlPathId,
} from './house-ethics.ts';
import type { ListingCheck, RequestOptions, SeenDocument } from './house-ethics.ts';
import {
  DISPOSITION_MAX,
  cellText,
  documentText,
  emptyStateCounts,
  oneLine,
} from './states/ny-ethics.ts';
import type {
  StateEthicsCounts,
  StateEthicsDocument,
  StateEthicsRead,
} from './states/ny-ethics.ts';

// ---- Shapes ------------------------------------------------------------------------------------

export const BATCH1_STATES = ['TX', 'FL', 'GA', 'IL', 'MN', 'CT'] as const;
export type Batch1State = (typeof BATCH1_STATES)[number];

export type Batch1Publisher =
  | 'tx-ethics-orders'
  | 'fl-ethics-orders'
  | 'ga-ethics-orders'
  | 'il-ethics-decisions'
  | 'mn-ethics-enforcement'
  | 'ct-ethics-enforcement';

/** The outside sources this module reads, each registered in data/sources.yaml (D-331). */
export const SOURCE_IDS = [
  'tx-ethics-orders',
  'fl-ethics-orders',
  'ga-ethics-orders',
  'il-ethics-decisions',
  'mn-ethics-enforcement',
  'ct-ethics-enforcement',
] as const;

/** A state final order as StateEthicsDocument is, under this batch's publishers. */
export type Batch1Document = Omit<StateEthicsDocument, 'publisher'> & {
  publisher: Batch1Publisher;
};

export type Batch1Read = Omit<StateEthicsRead, 'documents'> & { documents: Batch1Document[] };

export type Batch1ReadOptions = {
  readonly prior?: readonly ListingCheck[];
  /** Documents read on an earlier run, by document URL: their text is read from the text cache. */
  readonly known?: ReadonlyMap<string, SeenDocument>;
  /** Whether a final document's text is read; all are read when absent. */
  readonly readText?: (document: Batch1Document) => boolean;
};

export type Batch1Reader = {
  readonly id: Batch1Publisher;
  readonly state: Batch1State;
  /** The publisher's official hosts: every listing and document URL is on one of them. */
  readonly hosts: readonly string[];
  readonly read: (ctx: RunContext, opts?: Batch1ReadOptions) => Promise<Batch1Read>;
};

/** A source id's own document id when it fits the person-document key, else the URL path's hash. */
export function documentIdOf(candidate: string | null, url: string): string {
  return candidate !== null && /^[A-Za-z0-9._-]{1,120}$/u.test(candidate)
    ? candidate
    : urlPathId(url);
}

/** `M/D/YYYY` or `MM/DD/YYYY` as an ISO date; null when it is not a calendar date. */
export function usDate(text: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(text.trim());
  if (match === null) {
    return null;
  }
  const year = Number(match[3]);
  const month = Number(match[1]) - 1;
  const day = Number(match[2]);
  const at = new Date(Date.UTC(year, month, day));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month || at.getUTCDate() !== day) {
    return null;
  }
  return at.toISOString().slice(0, 10);
}

const SUFFIX = /^(?:Jr|Sr|II|III|IV|V)\.?$/iu;

/** The office words a listing may print before a respondent's name. */
const OFFICE_PREFIX =
  /^(?:(?:Former|Fmr\.?)\s+)?(?:Sen\.|Rep\.|Senator|Representative|State\s+Senator|State\s+Representative|Governor|Lt\.\s*Governor|Lieutenant\s+Governor|Attorney\s+General|Secretary\s+of\s+State|State\s+Auditor|Mayor|Commissioner|Council\s*member|Judge|Justice)\s+/iu;

/**
 * A respondent's name as given names then family name, in memory only: a quoted nickname and a
 * parenthesis dropped, an office word before the name dropped, and the name ended at its first
 * comma (a suffix after that comma kept). `lastFirst` reads `Family, Given` as Illinois prints it.
 */
export function respondentName(
  printed: string,
  opts: { readonly lastFirst?: boolean } = {},
): string {
  const name = oneLine(printed)
    .replace(/\s*["“”][^"“”]*["“”]/gu, ' ')
    .replace(/\s*\([^)]*\)/gu, ' ')
    .replace(OFFICE_PREFIX, '');
  const parts = oneLine(name)
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  const [first, second] = parts;
  if (first === undefined) {
    return '';
  }
  if (second !== undefined && SUFFIX.test(second)) {
    return oneLine(`${first} ${second.replace(/\.$/u, '')}`);
  }
  if (opts.lastFirst === true && second !== undefined) {
    const suffixes = parts.slice(2).filter((part) => SUFFIX.test(part));
    return oneLine([second, first, ...suffixes.map((s) => s.replace(/\.$/u, ''))].join(' '));
  }
  const tokens = first.split(' ');
  const last = (tokens.pop() ?? '').replace(/_+$/u, '');
  // A stop after a word is dropped; an initial keeps its stop.
  const kept = last.endsWith('.') && !/^(?:\p{Lu}\.)+$/u.test(last) ? last.slice(0, -1) : last;
  return oneLine([...tokens, kept].join(' '));
}

/** One document a listing shows, before its text is read. */
type Listed = {
  documentId: string;
  title: string;
  url: string | null; // null when the link is not on the publisher's host
  sourceUrl: string;
  publishedOn: string | null;
  disposition: string | null;
  names: string[]; // memory only
  /** The text's hash when the listing itself is the document's text (Florida's quarterly listings). */
  textSha256?: string;
};

type Collect = {
  documents: Batch1Document[];
  seen: SeenDocument[];
  counts: StateEthicsCounts;
};

/**
 * Turns listed documents into documents: one per document id and URL (names merged), each read for
 * its text unless the caller declines it (`textNotRead`); a scan or an unreadable document is
 * skipped and counted. Returns the stop that ends the publisher's read, if any.
 */
async function collect(
  ctx: RunContext,
  publisher: Batch1Publisher,
  listed: readonly Listed[],
  opts: Batch1ReadOptions & { readonly request: RequestOptions; readonly gated?: boolean },
  out: Collect,
): Promise<'refused' | 'deferred' | null> {
  const merged = new Map<string, Listed>();
  for (const entry of listed) {
    if (entry.url === null) {
      out.counts.offHost += 1;
      continue;
    }
    const names = entry.names.filter((name) => name !== '');
    if (names.length === 0) {
      continue;
    }
    const key = `${entry.documentId}\u0000${entry.url}`;
    const before = merged.get(key);
    if (before === undefined) {
      merged.set(key, { ...entry, names });
    } else {
      before.names = [...new Set([...before.names, ...names])];
    }
  }
  const texts = new Map<string, string>();
  for (const entry of merged.values()) {
    const url = entry.url ?? '';
    const document: Batch1Document = {
      publisher,
      documentId: entry.documentId,
      kind: 'state_final_order',
      title: entry.title.slice(0, TITLE_MAX),
      publishedOn: entry.publishedOn,
      documentUrl: url,
      sourceUrl: entry.sourceUrl,
      textSha256: null,
      disposition: entry.disposition === null ? null : entry.disposition.slice(0, DISPOSITION_MAX),
      namedPersons: entry.names,
    };
    if (opts.gated !== true && opts.readText !== undefined && !opts.readText(document)) {
      out.counts.textNotRead += 1;
      out.documents.push(document);
      continue;
    }
    if (entry.textSha256 !== undefined) {
      out.documents.push({ ...document, textSha256: entry.textSha256 });
      continue;
    }
    let sha = texts.get(url);
    if (sha === undefined) {
      const text = await documentText(
        ctx,
        url,
        { known: opts.known?.get(url), request: opts.request },
        out.counts,
      );
      if ('stop' in text) {
        return text.stop;
      }
      if ('skip' in text) {
        continue;
      }
      sha = text.sha;
      texts.set(url, sha);
      out.seen.push({ entryUrl: entry.sourceUrl, documentUrl: url, textSha256: sha });
    }
    out.documents.push({ ...document, textSha256: sha });
  }
  return null;
}

/** A reader's state while it reads: the listings it checked, whether one changed, its counts. */
class Reading {
  readonly listings: ListingCheck[] = [];
  readonly out: Collect = { documents: [], seen: [], counts: emptyStateCounts() };
  changed = false;
  readonly prior: ReadonlyMap<string, ListingCheck>;
  readonly ctx: RunContext;
  readonly id: Batch1Publisher;
  readonly request: RequestOptions;
  readonly opts: Batch1ReadOptions;

  constructor(
    ctx: RunContext,
    id: Batch1Publisher,
    request: RequestOptions,
    opts: Batch1ReadOptions,
  ) {
    this.ctx = ctx;
    this.id = id;
    this.request = request;
    this.opts = opts;
    this.prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  }

  /** Every document of the publisher, or none: a refusal, a deferral or a failed listing. */
  nothing(fault: string): Batch1Read {
    return {
      documents: [],
      listings: this.listings,
      seen: [],
      changed: this.changed,
      counts: this.out.counts,
      faults: [fault],
    };
  }

  done(): Batch1Read {
    return {
      documents: this.out.documents,
      listings: this.listings,
      seen: this.out.seen,
      changed: this.changed,
      counts: this.out.counts,
      faults: this.out.counts.unreadable > 0 ? ['documents_unreadable'] : [],
    };
  }

  /** A listing page: its body, or the fault that ends the read. `counts` false: an item page, whose change is not the listing's. */
  async page(
    url: string,
    format: 'html' | 'json' = 'html',
    counts = true,
  ): Promise<{ body: string } | { fault: string }> {
    const page = await readPage(this.ctx, url, this.prior.get(url), { ...this.request, format });
    if (page.kind === 'refused' || page.kind === 'deferred') {
      return { fault: page.kind };
    }
    if (page.kind === 'failed') {
      return { fault: `listing_failed:${this.id}` };
    }
    this.listings.push(page.check);
    if (counts) {
      this.changed ||= page.changed;
    }
    return { body: page.body };
  }

  collect(listed: readonly Listed[], gated = false): Promise<'refused' | 'deferred' | null> {
    return collect(
      this.ctx,
      this.id,
      listed,
      { ...this.opts, request: this.request, gated },
      this.out,
    );
  }
}

// ---- Texas -------------------------------------------------------------------------------------

export const TX_HOSTS: readonly string[] = ['www.ethics.texas.gov', 'www.ethics.state.tx.us'];
/** The sworn complaint orders the Commission makes public, every row on one page. */
export const TX_ORDERS_URL =
  'https://www.ethics.texas.gov/enforcement/complaints/?sort=date_issued-DESC&per=all';

/**
 * The open orders table: Order # (the order's link), Respondent, Date Issued and Year Filed. An
 * order that dismisses a complaint or finds only a technical violation is confidential and never
 * listed. A date issued before the year the complaint was filed is not the order's date (null).
 */
export function parseTxOrders(
  html: string,
  pageUrl: string,
): { listed: Listed[]; rows: number; noDocument: number } | null {
  const $ = load(html);
  const table = $('table#complaints-table').first();
  const headings = table
    .find('thead th')
    .toArray()
    .map((th) => oneLine($(th).text()));
  const orderAt = headings.indexOf('Order #');
  const nameAt = headings.indexOf('Respondent');
  const issuedAt = headings.indexOf('Date Issued');
  const filedAt = headings.indexOf('Year Filed');
  if (orderAt < 0 || nameAt < 0 || issuedAt < 0 || filedAt < 0) {
    return null;
  }
  const out = { listed: [] as Listed[], rows: 0, noDocument: 0 };
  table.find('tbody tr').each((_, tr) => {
    const cells = $(tr).find('td');
    const name = respondentName(cellText(cells.eq(nameAt)));
    const order = oneLine(cells.eq(orderAt).text());
    if (name === '' || order === '') {
      return;
    }
    out.rows += 1;
    const link = cells.eq(orderAt).find('a').first();
    if (link.length === 0) {
      out.noDocument += 1;
      return;
    }
    const url = hostedUrl(link.attr('href'), pageUrl, TX_HOSTS);
    const issued = usDate(oneLine(cells.eq(issuedAt).text()));
    const filed = Number(oneLine(cells.eq(filedAt).text()));
    out.listed.push({
      documentId: documentIdOf(order, url ?? pageUrl),
      title: `Order ${order}`,
      url,
      sourceUrl: pageUrl,
      publishedOn:
        issued !== null && Number.isInteger(filed) && Number(issued.slice(0, 4)) < filed
          ? null
          : issued,
      disposition: null,
      names: [name],
    });
  });
  // An order number the table prints twice is no one document's id: those orders take their path's.
  const times = new Map<string, number>();
  for (const entry of out.listed) {
    times.set(entry.documentId, (times.get(entry.documentId) ?? 0) + 1);
  }
  for (const entry of out.listed) {
    if ((times.get(entry.documentId) ?? 0) > 1 && entry.url !== null) {
      entry.documentId = urlPathId(entry.url);
    }
  }
  return out;
}

const TX_REQUEST: RequestOptions = { class: 'crawl', state: 'TX' };

export async function readTxOrders(
  ctx: RunContext,
  opts: Batch1ReadOptions = {},
): Promise<Batch1Read> {
  const reading = new Reading(ctx, 'tx-ethics-orders', TX_REQUEST, opts);
  const page = await reading.page(TX_ORDERS_URL);
  if ('fault' in page) {
    return reading.nothing(page.fault);
  }
  const parsed = parseTxOrders(page.body, TX_ORDERS_URL);
  if (parsed === null || parsed.rows === 0) {
    return reading.nothing('layout_changed:tx-ethics-orders');
  }
  reading.out.counts.rows += parsed.rows;
  reading.out.counts.noDocument += parsed.noDocument;
  const stop = await reading.collect(parsed.listed);
  return stop === null ? reading.done() : reading.nothing(stop);
}

// ---- Florida -----------------------------------------------------------------------------------

export const FL_HOSTS: readonly string[] = ['ethics.state.fl.us'];
export const FL_ORDERS_URL = 'https://ethics.state.fl.us/Research/Orders.aspx';
/** The first year whose quarterly listings are read (D-1024). */
export const FL_FIRST_YEAR = 2018;
/** The heading of the quarterly listings on the orders page and on each listing. */
export const FL_LISTING_TITLE = 'Listing of Unpublished Final Orders';

/** A document of the orders table that is the matter's final order (not a recommended order, an opinion or a mandate). */
const FL_FINAL = /^Final\s+Order\b/iu;

export type FlQuarter = { title: string; url: string; year: number; key: string };

/** The orders page: its quarterly listings from FL_FIRST_YEAR, and the final orders of its table. */
export function parseFlOrders(
  html: string,
  pageUrl: string,
): { quarters: FlQuarter[]; listed: Listed[]; rows: number; open: number } | null {
  const $ = load(html);
  const quarters: FlQuarter[] = [];
  const seenQuarter = new Set<string>();
  $('a').each((_, a) => {
    const text = oneLine($(a).text());
    const match = /^(\d{4})\s*-\s*(First|Second|Third|Fourth)\s+Quarter$/iu.exec(text);
    const url = hostedUrl($(a).attr('href'), pageUrl, FL_HOSTS);
    if (match === null || url === null || seenQuarter.has(url)) {
      return;
    }
    const year = Number(match[1]);
    if (year < FL_FIRST_YEAR) {
      return;
    }
    seenQuarter.add(url);
    const key = `${String(year)}-${(match[2] ?? '').toLowerCase()}`;
    quarters.push({ title: `${FL_LISTING_TITLE}, ${text}`, url, year, key });
  });
  const out = { quarters, listed: [] as Listed[], rows: 0, open: 0 };
  let tables = 0;
  $('table.ordersTable').each((_, table) => {
    tables += 1;
    $(table)
      .find('tr')
      .each((__, tr) => {
        const cells = $(tr).find('td');
        if (cells.length < 3 || cells.eq(0).find('h3').length > 0) {
          return;
        }
        const name = respondentName(cellText(cells.eq(1)));
        if (name === '') {
          return;
        }
        out.rows += 1;
        const finals = cells
          .eq(2)
          .find('a')
          .toArray()
          .filter((a) => FL_FINAL.test(oneLine($(a).text())));
        if (finals.length === 0) {
          out.open += 1;
          return;
        }
        for (const a of finals) {
          const url = hostedUrl($(a).attr('href'), pageUrl, FL_HOSTS);
          out.listed.push({
            documentId: urlPathId(url ?? pageUrl),
            title: oneLine($(a).text()),
            url,
            sourceUrl: pageUrl,
            publishedOn: null,
            disposition: null,
            names: [name],
          });
        }
      });
  });
  return quarters.length === 0 && tables === 0 ? null : out;
}

/** A quarterly listing's row: the proceeding's code, the final order's number and the respondent. */
export type FlListingRow = { code: string; orderNo: string; name: string };

/** Where the law column (or the outcome some listings print in its place) begins after the respondent's name. */
const FL_LAW =
  /^(?:\d{2,3}\.\d[\d.()a-z,]*|Art(?:icle)?\.?|Sec(?:tion)?\.?|Ch(?:apter)?\.?|Fees?|Petition|Denied|Dismissed|Granted|Moot|Withdrawn|N\/A)$/iu;
const FL_ROW = /^(\*?[A-Z]{1,2}\*?|\*)\s+(.+?)\s+(\d{2}-\d{3})\s+(?=\p{Lu})(.+)$/u;
const FL_LEGEND = /(?:^|\s)(\*|[A-Z]{1,2})\s?[-–]\s?(?=\p{Lu})/gu;

/**
 * A quarterly listing's text: each row's code, final order number and respondent (the law column
 * is never read), and the listing's own legend of codes. A row's continuation lines are not rows.
 */
export function parseFlListing(text: string): {
  rows: FlListingRow[];
  legend: Map<string, string>;
} {
  const rows: FlListingRow[] = [];
  const legend = new Map<string, string>();
  for (const raw of text.split(/[\n\f]/u)) {
    const line = oneLine(raw);
    const row = FL_ROW.exec(line);
    if (row !== null) {
      const tokens = (row[4] ?? '').split(' ');
      const at = tokens.findIndex((token) => FL_LAW.test(token));
      const name = respondentName((at < 0 ? tokens : tokens.slice(0, at)).join(' '));
      if (name !== '') {
        rows.push({ code: row[1] ?? '', orderNo: row[3] ?? '', name });
        continue;
      }
    }
    if (/\d/u.test(line)) {
      continue;
    }
    const marks = [...line.matchAll(FL_LEGEND)];
    marks.forEach((mark, i) => {
      const start = mark.index + mark[0].length;
      const end = marks[i + 1]?.index ?? line.length;
      const meaning = oneLine(line.slice(start, end));
      if (meaning !== '' && mark[1] !== undefined) {
        legend.set(mark[1], meaning);
      }
    });
  }
  return { rows, legend };
}

/** The code's meaning in the listing's legend: the code itself, else its letters without the mark. */
function flDisposition(code: string, legend: ReadonlyMap<string, string>): string | null {
  return legend.get(code) ?? legend.get(code.replace(/\*/gu, '')) ?? null;
}

type PdfListing =
  | { kind: 'text'; text: string; sha: string; check: ListingCheck; changed: boolean }
  | { kind: 'scan' }
  | { kind: 'unreadable' }
  | { kind: 'refused' }
  | { kind: 'deferred' };

/** A PDF listing read with a conditional request when the prior check has validators and its body. */
async function readPdfListing(
  ctx: RunContext,
  url: string,
  prior: ListingCheck | undefined,
  opts: RequestOptions,
): Promise<PdfListing> {
  const base = {
    url,
    class: opts.class,
    ...(opts.state === undefined ? {} : { state: opts.state }),
  };
  const conditional =
    prior !== undefined &&
    prior.rawKey !== null &&
    (prior.etag !== null || prior.lastModified !== null)
      ? { etag: prior.etag, lastModified: prior.lastModified }
      : undefined;
  let result = await request(ctx, {
    ...base,
    ...(conditional === undefined ? {} : { conditional }),
  });
  let bytes: Uint8Array | null = null;
  let check: Omit<ListingCheck, 'textSha256'> | null = null;
  if (result.kind === 'not_modified' && prior !== undefined && prior.rawKey !== null) {
    bytes = await ctx.bucket.getBytes(prior.rawKey);
    check = { ...prior, checkedAt: ctx.now.toISOString() };
    if (bytes === null) {
      result = await request(ctx, base);
    }
  }
  if (bytes === null) {
    const stop = stopOf(result);
    if (stop !== null) {
      return { kind: stop };
    }
    if (result.kind !== 'ok') {
      return { kind: 'unreadable' };
    }
    bytes = await ctx.bucket.getBytes(result.cacheKey);
    check = {
      url,
      etag: result.etag,
      lastModified: result.lastModified,
      rawKey: result.cacheKey,
      checkedAt: ctx.now.toISOString(),
    };
  }
  if (bytes === null || check === null) {
    return { kind: 'unreadable' };
  }
  let text: string;
  try {
    const pdf = await extractPdfText(bytes);
    if (!pdf.hasTextLayer) {
      return { kind: 'scan' };
    }
    text = pdf.text;
  } catch (error) {
    if (error instanceof PdfUnreadable) {
      return { kind: 'unreadable' };
    }
    throw error;
  }
  const sha = await storeText(ctx.bucket, text);
  return {
    kind: 'text',
    text,
    sha,
    check: { ...check, textSha256: sha },
    changed: prior?.textSha256 !== sha,
  };
}

const FL_REQUEST: RequestOptions = { class: 'crawl', state: 'FL' };

/**
 * The orders table's final orders, and each quarterly listing of unpublished final orders from
 * FL_FIRST_YEAR read as a listing: each of its rows is the final order of one respondent, the
 * listing being the order's published record, its disposition the listing's legend for its code.
 */
export async function readFlOrders(
  ctx: RunContext,
  opts: Batch1ReadOptions = {},
): Promise<Batch1Read> {
  const reading = new Reading(ctx, 'fl-ethics-orders', FL_REQUEST, opts);
  const page = await reading.page(FL_ORDERS_URL);
  if ('fault' in page) {
    return reading.nothing(page.fault);
  }
  const parsed = parseFlOrders(page.body, FL_ORDERS_URL);
  if (parsed === null || (parsed.rows === 0 && parsed.quarters.length === 0)) {
    return reading.nothing('layout_changed:fl-ethics-orders');
  }
  const { counts } = reading.out;
  counts.rows += parsed.rows;
  counts.open += parsed.open;
  const listed: Listed[] = [...parsed.listed];
  for (const quarter of parsed.quarters) {
    const read = await readPdfListing(ctx, quarter.url, reading.prior.get(quarter.url), FL_REQUEST);
    if (read.kind === 'refused' || read.kind === 'deferred') {
      return reading.nothing(read.kind);
    }
    if (read.kind === 'scan') {
      counts.scanned += 1;
      continue;
    }
    if (read.kind === 'unreadable') {
      counts.unreadable += 1;
      continue;
    }
    reading.listings.push(read.check);
    reading.changed ||= read.changed;
    const { rows, legend } = parseFlListing(read.text);
    counts.rows += rows.length;
    for (const row of rows) {
      listed.push({
        // A final order number can repeat across two quarters' listings: the id is the quarter's and the number.
        documentId: `${quarter.key}-${row.orderNo}`,
        title: quarter.title,
        url: quarter.url,
        sourceUrl: FL_ORDERS_URL,
        publishedOn: null,
        disposition: flDisposition(row.code, legend),
        names: [row.name],
        textSha256: read.sha,
      });
    }
  }
  const stop = await reading.collect(listed);
  return stop === null ? reading.done() : reading.nothing(stop);
}

// ---- Georgia -----------------------------------------------------------------------------------

export const GA_HOSTS: readonly string[] = ['ethics.ga.gov'];
export const GA_ORDERS_URL = 'https://ethics.ga.gov/final-orders/';

/** A listed order's case number(s) and respondent: `26-0002-C Name`, `24-0024 & 24-0081-C Name`. */
const GA_ENTRY =
  /^(\d{2,4}[-.]\d{3,4}(?:-C)?(?:\s*(?:&|and|,)\s*\d{2,4}[-.]\d{3,4}(?:-C)?)*)\s+(.+)$/u;

/** The final orders page: each listed order PDF of the Commission with its case number and respondent. */
export function parseGaOrders(html: string, pageUrl: string): { listed: Listed[]; rows: number } {
  const $ = load(html);
  const out = { listed: [] as Listed[], rows: 0 };
  $('li a').each((_, a) => {
    const href = $(a).attr('href') ?? '';
    if (!/\.pdf$/iu.test(href.split('?')[0] ?? '')) {
      return;
    }
    const match = GA_ENTRY.exec(oneLine($(a).text()));
    if (match === null) {
      return;
    }
    const name = respondentName(match[2] ?? '');
    if (name === '') {
      return;
    }
    out.rows += 1;
    const url = hostedUrl(href, pageUrl, GA_HOSTS);
    out.listed.push({
      documentId: urlPathId(url ?? href),
      title: `Final Order ${oneLine(match[1] ?? '')}`,
      url,
      sourceUrl: pageUrl,
      publishedOn: null,
      disposition: null,
      names: [name],
    });
  });
  return out;
}

const GA_REQUEST: RequestOptions = { class: 'crawl', state: 'GA' };

export async function readGaOrders(
  ctx: RunContext,
  opts: Batch1ReadOptions = {},
): Promise<Batch1Read> {
  const reading = new Reading(ctx, 'ga-ethics-orders', GA_REQUEST, opts);
  const page = await reading.page(GA_ORDERS_URL);
  if ('fault' in page) {
    return reading.nothing(page.fault);
  }
  const parsed = parseGaOrders(page.body, GA_ORDERS_URL);
  if (parsed.rows === 0) {
    return reading.nothing('layout_changed:ga-ethics-orders');
  }
  reading.out.counts.rows += parsed.rows;
  const stop = await reading.collect(parsed.listed);
  return stop === null ? reading.done() : reading.nothing(stop);
}

// ---- Illinois ----------------------------------------------------------------------------------

export const IL_HOSTS: readonly string[] = ['eec.illinois.gov'];
export const IL_DECISIONS_URL = 'https://eec.illinois.gov/publications/disciplinary-decisions.html';

/** The page's table: the data its script loads (`data-asset-table-api`) and the column headings. */
export function parseIlPage(
  html: string,
  pageUrl: string,
): { dataUrl: string; headings: string[] } | null {
  const $ = load(html);
  const table = $('[data-asset-table-api]').first();
  const dataUrl = hostedUrl(table.attr('data-asset-table-api'), pageUrl, IL_HOSTS);
  const headings = (table.attr('data-column-headers') ?? '').split(',').map((h) => oneLine(h));
  return dataUrl === null ? null : { dataUrl, headings };
}

/**
 * The table's rows: Subject Name (the name and the decision's link), Case Number and Action Date.
 * The jurisdiction, fiscal year, nature of the violation and agency columns are never read.
 */
export function parseIlDecisions(
  json: string,
  headings: readonly string[],
  pageUrl: string,
): { listed: Listed[]; rows: number; noDocument: number } | null {
  const nameAt = headings.indexOf('Subject Name');
  const caseAt = headings.indexOf('Case Number');
  const dateAt = headings.indexOf('Action Date');
  if (nameAt < 0 || caseAt < 0 || dateAt < 0) {
    return null;
  }
  let data: unknown;
  try {
    data = (JSON.parse(json) as { data?: unknown }).data;
  } catch {
    return null;
  }
  if (!Array.isArray(data)) {
    return null;
  }
  const out = { listed: [] as Listed[], rows: 0, noDocument: 0 };
  for (const row of data as unknown[]) {
    if (!Array.isArray(row)) {
      continue;
    }
    const cell = row[nameAt] as unknown;
    const [printed, path] = Array.isArray(cell) ? (cell as unknown[]) : [cell, null];
    if (typeof printed !== 'string') {
      continue;
    }
    const names = printed
      .split(';')
      .map((part) => respondentName(part, { lastFirst: true }))
      .filter((name) => name !== '');
    if (names.length === 0) {
      continue;
    }
    out.rows += 1;
    if (typeof path !== 'string' || path.trim() === '') {
      out.noDocument += 1;
      continue;
    }
    const caseCell: unknown = row[caseAt];
    const dateCell: unknown = row[dateAt];
    const caseNo = typeof caseCell === 'string' ? oneLine(caseCell) : '';
    const url = hostedUrl(path, pageUrl, IL_HOSTS);
    out.listed.push({
      documentId: urlPathId(url ?? new URL(path, pageUrl).href),
      title: caseNo === '' ? 'Disciplinary Decision' : `Disciplinary Decision ${caseNo}`,
      url,
      sourceUrl: pageUrl,
      publishedOn: typeof dateCell === 'string' ? usDate(dateCell) : null,
      disposition: null,
      names,
    });
  }
  return out;
}

const IL_REQUEST: RequestOptions = { class: 'crawl', state: 'IL' };

export async function readIlDecisions(
  ctx: RunContext,
  opts: Batch1ReadOptions = {},
): Promise<Batch1Read> {
  const reading = new Reading(ctx, 'il-ethics-decisions', IL_REQUEST, opts);
  const page = await reading.page(IL_DECISIONS_URL);
  if ('fault' in page) {
    return reading.nothing(page.fault);
  }
  const table = parseIlPage(page.body, IL_DECISIONS_URL);
  if (table === null) {
    return reading.nothing('layout_changed:il-ethics-decisions');
  }
  const data = await reading.page(table.dataUrl, 'json');
  if ('fault' in data) {
    return reading.nothing(data.fault);
  }
  const parsed = parseIlDecisions(data.body, table.headings, IL_DECISIONS_URL);
  if (parsed === null || parsed.rows === 0) {
    return reading.nothing('layout_changed:il-ethics-decisions');
  }
  reading.out.counts.rows += parsed.rows;
  reading.out.counts.noDocument += parsed.noDocument;
  const stop = await reading.collect(parsed.listed);
  return stop === null ? reading.done() : reading.nothing(stop);
}

// ---- Minnesota ---------------------------------------------------------------------------------

export const MN_HOSTS: readonly string[] = ['cfb.mn.gov'];
export const MN_ACTIONS_URL =
  'https://cfb.mn.gov/citizen-resources/the-board/board-decisions/enforcement-actions/date/';

/** The Action Taken values that are a published final disposition, as the table spells them. */
export const MN_FINAL_ACTIONS: ReadonlySet<string> = new Set([
  'Agreements',
  'Audit report',
  'Dismissal',
  'Findings',
]);

/** A matter's document that is its disposition: an agreement, findings, an order, a dismissal, a decision or an audit report. */
const MN_DISPOSITION =
  /\b(?:Conciliation\s+Agreements?|Agreements?|Findings|Order|Dismissal|Decision|Stipulation|Audit\s+Report)\b/iu;
/** A matter's document that is not its disposition: the complaint, a response, a notice, an exhibit, the probable cause step. */
const MN_NOT_DISPOSITION =
  /^(?:Amended\s+)?Complaint\b|\bProbable\s+Cause\b|\bResponse\b|\bExhibit\b|\bNotice\b|\bLetter\b|\bSubpoena\b/iu;
/** The prima facie step, a disposition only of a matter dismissed there. */
const MN_PRIMA_FACIE = /\bPrima\s+Facie\b/iu;

/** A row of the enforcement actions table, with the allow-listed columns only. */
export type MnActionRow = {
  names: string[]; // memory only
  action: string;
  resolvedOn: string | null;
  indexUrl: string | null;
};

/**
 * The enforcement actions table, by its column classes: Resolution Date, Respondent(s), Action
 * Taken and the Document Index link. The complainant and subject columns are never read.
 */
export function parseMnActions(html: string, pageUrl: string): MnActionRow[] | null {
  const $ = load(html);
  if ($('th.col-Respondents').length === 0) {
    return null;
  }
  const rows: MnActionRow[] = [];
  $('tr').each((_, tr) => {
    const respondents = $(tr).children('td.col-Respondents');
    const link = $(tr).children('td.col-documents').find('a').first();
    if (respondents.length === 0 || link.length === 0) {
      return;
    }
    const names = cellText(respondents)
      .split(';')
      .map((part) => respondentName(part))
      .filter((name) => name !== '');
    if (names.length === 0) {
      return;
    }
    rows.push({
      names,
      action: cellText($(tr).children('td.col-ActionTaken')),
      resolvedOn: usDate(cellText($(tr).children('td.col-ResolutionDate'))),
      indexUrl: hostedUrl(link.attr('href'), pageUrl, MN_HOSTS),
    });
  });
  return rows;
}

/** A matter's document index: each document's name, link and date. */
export function parseMnIndex(
  html: string,
  pageUrl: string,
): { title: string; url: string | null; date: string | null }[] {
  const $ = load(html);
  const documents: { title: string; url: string | null; date: string | null }[] = [];
  $('.board-enforcement-documents td.col-DocumentName').each((_, td) => {
    const link = $(td).find('a').first();
    const title = oneLine(link.text());
    if (title === '') {
      return;
    }
    documents.push({
      title,
      url: hostedUrl(link.attr('href'), pageUrl, MN_HOSTS),
      date: usDate(cellText($(td).siblings('td.col-DocumentDate').first())),
    });
  });
  return documents;
}

/** True when a document of a matter closed by `action` is the matter's disposition. */
export function mnIsDisposition(title: string, action: string): boolean {
  if (MN_NOT_DISPOSITION.test(title)) {
    return false;
  }
  if (MN_PRIMA_FACIE.test(title)) {
    return action === 'Dismissal';
  }
  return MN_DISPOSITION.test(title);
}

function fileStem(url: string): string | null {
  const last = new URL(url).pathname.split('/').at(-1) ?? '';
  const stem = last.replace(/\.pdf$/iu, '');
  return stem === '' ? null : stem;
}

const MN_REQUEST: RequestOptions = { class: 'crawl', state: 'MN' };

/**
 * The matters with a published final disposition, each matter's document index read (only when the
 * caller wants a respondent's documents) and its disposition documents read for their text.
 */
export async function readMnEnforcement(
  ctx: RunContext,
  opts: Batch1ReadOptions = {},
): Promise<Batch1Read> {
  const reading = new Reading(ctx, 'mn-ethics-enforcement', MN_REQUEST, opts);
  const page = await reading.page(MN_ACTIONS_URL);
  if ('fault' in page) {
    return reading.nothing(page.fault);
  }
  const rows = parseMnActions(page.body, MN_ACTIONS_URL);
  if (rows === null || rows.length === 0) {
    return reading.nothing('layout_changed:mn-ethics-enforcement');
  }
  const { counts } = reading.out;
  for (const row of rows) {
    counts.rows += 1;
    if (row.action === '' || row.resolvedOn === null) {
      counts.open += 1;
      continue;
    }
    if (!MN_FINAL_ACTIONS.has(row.action)) {
      counts.unknownStatus += 1;
      continue;
    }
    if (row.indexUrl === null) {
      counts.offHost += 1;
      continue;
    }
    const probe: Batch1Document = {
      publisher: 'mn-ethics-enforcement',
      documentId: urlPathId(row.indexUrl),
      kind: 'state_final_order',
      title: row.action,
      publishedOn: row.resolvedOn,
      documentUrl: row.indexUrl,
      sourceUrl: row.indexUrl,
      textSha256: null,
      disposition: row.action,
      namedPersons: row.names,
    };
    if (opts.readText !== undefined && !opts.readText(probe)) {
      counts.textNotRead += 1;
      reading.out.documents.push(probe);
      continue;
    }
    const index = await reading.page(row.indexUrl, 'html', false);
    if ('fault' in index) {
      if (index.fault === 'refused' || index.fault === 'deferred') {
        return reading.nothing(index.fault);
      }
      counts.unreadable += 1;
      continue;
    }
    const finals = parseMnIndex(index.body, row.indexUrl).filter((doc) =>
      mnIsDisposition(doc.title, row.action),
    );
    if (finals.length === 0) {
      counts.noDocument += 1;
      continue;
    }
    const stop = await reading.collect(
      finals.map((doc) => ({
        documentId: documentIdOf(
          doc.url === null ? null : fileStem(doc.url),
          doc.url ?? row.indexUrl ?? '',
        ),
        title: doc.title,
        url: doc.url,
        sourceUrl: row.indexUrl ?? MN_ACTIONS_URL,
        publishedOn: doc.date ?? row.resolvedOn,
        disposition: row.action,
        names: row.names,
      })),
      true,
    );
    if (stop !== null) {
      return reading.nothing(stop);
    }
  }
  return reading.done();
}

// ---- Connecticut -------------------------------------------------------------------------------

export const CT_HOSTS: readonly string[] = ['portal.ct.gov'];
/** The Office's enforcement action pages from 2010 on (D-1024), newest first. */
export const CT_ACTIONS_URLS: readonly string[] = [
  'https://portal.ct.gov/ethics/enforcement-actions/enforcement-actions/enforcement-actions-2023---2033',
  'https://portal.ct.gov/ethics/enforcement-actions/enforcement-actions/enforcement-actions-2010-to-2021?archived=true',
];

const CT_DOCKET = /^Docket\s+(?:Nos?\.|Numbers?)\s/iu;
const CT_RESPONDENT = /In\s+the\s+Matter\s+of\s+(?:a\s+)?Complaints?\s+against\s+(.+)$/iu;

/**
 * The respondent of `In the Matter of a Complaint against <name>.`: the words up to the first
 * quotation, parenthesis or full stop that ends a word of two or more letters (an initial's stop is
 * kept); a suffix's stop ends the name and keeps the suffix.
 */
export function ctRespondent(paragraph: string): { name: string; rest: string } | null {
  const match = CT_RESPONDENT.exec(oneLine(paragraph));
  if (match === null) {
    return null;
  }
  const after = match[1] ?? '';
  const cut = after.search(/\s*[(“”"]/u);
  const head = cut < 0 ? after : after.slice(0, cut);
  const kept: string[] = [];
  for (const token of head.split(' ')) {
    if (token.endsWith('.')) {
      const core = token.slice(0, -1);
      if (/^\p{Lu}(?:\.\p{Lu})*$/u.test(core)) {
        kept.push(token);
        continue;
      }
      kept.push(core);
      break;
    }
    kept.push(token);
  }
  const name = respondentName(kept.join(' '));
  return name === '' ? null : { name, rest: after.slice(kept.join(' ').length) };
}

/** An enforcement page: each paragraph's docket link, its respondent and the date the paragraph gives. */
export function parseCtActions(html: string, pageUrl: string): { listed: Listed[]; rows: number } {
  const $ = load(html);
  const out = { listed: [] as Listed[], rows: 0 };
  $('.content p').each((_, p) => {
    const link = $(p)
      .find('a')
      .toArray()
      .find((a) => CT_DOCKET.test(oneLine($(a).text())));
    if (link === undefined) {
      return;
    }
    const respondent = ctRespondent(cellText($(p)));
    if (respondent === null) {
      return;
    }
    out.rows += 1;
    const url = hostedUrl($(link).attr('href'), pageUrl, CT_HOSTS);
    out.listed.push({
      documentId: urlPathId(url ?? pageUrl),
      title: oneLine($(link).text()),
      url,
      sourceUrl: pageUrl,
      publishedOn: listingDate(respondent.rest.slice(0, 200)),
      disposition: null,
      names: [respondent.name],
    });
  });
  return out;
}

const CT_REQUEST: RequestOptions = { class: 'crawl', state: 'CT' };

export async function readCtEnforcement(
  ctx: RunContext,
  opts: Batch1ReadOptions = {},
): Promise<Batch1Read> {
  const reading = new Reading(ctx, 'ct-ethics-enforcement', CT_REQUEST, opts);
  const listed: Listed[] = [];
  for (const url of CT_ACTIONS_URLS) {
    const page = await reading.page(url);
    if ('fault' in page) {
      return reading.nothing(page.fault);
    }
    const parsed = parseCtActions(page.body, url);
    if (parsed.rows === 0) {
      return reading.nothing('layout_changed:ct-ethics-enforcement');
    }
    reading.out.counts.rows += parsed.rows;
    listed.push(...parsed.listed);
  }
  const stop = await reading.collect(listed);
  return stop === null ? reading.done() : reading.nothing(stop);
}

// ---- The batch ---------------------------------------------------------------------------------

/** Each state's order reader, under the source id its change-test state is kept by. */
export const ETHICS_BATCH1_READERS: Readonly<Record<Batch1State, Batch1Reader>> = Object.freeze({
  TX: { id: 'tx-ethics-orders', state: 'TX', hosts: TX_HOSTS, read: readTxOrders },
  FL: { id: 'fl-ethics-orders', state: 'FL', hosts: FL_HOSTS, read: readFlOrders },
  GA: { id: 'ga-ethics-orders', state: 'GA', hosts: GA_HOSTS, read: readGaOrders },
  IL: { id: 'il-ethics-decisions', state: 'IL', hosts: IL_HOSTS, read: readIlDecisions },
  MN: { id: 'mn-ethics-enforcement', state: 'MN', hosts: MN_HOSTS, read: readMnEnforcement },
  CT: { id: 'ct-ethics-enforcement', state: 'CT', hosts: CT_HOSTS, read: readCtEnforcement },
});
