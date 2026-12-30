// State disclosure and ethics readers (PIPE-records-documents, D-942 O-M) for New Hampshire, North
// Dakota, Arkansas, the District of Columbia and Vermont: each body's published final dispositions as
// `state_final_order` documents (their text read), and Vermont's financial disclosure statements as
// statement links (never fetched). A matter's interim papers (a notice, a scheduling order, a
// preliminary report) are never listed (D-942). Respondents' and filers' names are kept in memory for
// matching and never logged or stored here; nothing of a statement's contents, an allegation, a
// penalty or an address is read past the parser.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { storeText } from '../crawlers/text-store.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  isLink,
  matchStateStatement,
  normalizeDistrictToken,
  statementNameAgrees,
} from '../records/documents-match.ts';
import type {
  AliasEntry,
  KnownPerson,
  MatchResult,
  NicknameIndex,
  StatementHolder,
  StatementSeat,
} from '../records/documents-match.ts';
import {
  isScEthicsWaitingRoomOrChallenge,
  normalizeScEthicsFilerName,
  parseScEthicsFilingDate,
} from './state-local-rosters/sc-ethics-local.ts';
import { failureOf } from './state-local-rosters/types.ts';
import {
  BODY_SEARCH_CHARS,
  TITLE_MAX,
  hostedUrl,
  namesIn,
  readPage,
  storedText,
  urlPathId,
  walkListings,
} from './house-ethics.ts';
import type {
  ListingCheck,
  ListingEntry,
  ListingSpec,
  ParsedListing,
  RequestOptions,
  SeenDocument,
} from './house-ethics.ts';
import {
  DISPOSITION_MAX,
  STATEMENT_KIND,
  cellText,
  documentText,
  emptyStateCounts,
  nyName,
  oneLine,
} from './states/ny-ethics.ts';
import type {
  StateEthicsCounts,
  StateEthicsDocument,
  StateEthicsPublisher,
  StateEthicsRead,
  StateReadOptions,
  StateReaderRow,
  StateStatementLink,
  StateStatementOptions,
  StateStatementsRead,
} from './states/ny-ethics.ts';

// ---- Shared ------------------------------------------------------------------------------------

/** What a read that stops returns: no document, so the publisher shows every document or none. */
function nothing(
  listings: ListingCheck[],
  counts: StateEthicsCounts,
  fault: string,
  changed = false,
): StateEthicsRead {
  return { documents: [], listings, seen: [], changed, counts, faults: [fault] };
}

function finished(
  documents: StateEthicsDocument[],
  listings: ListingCheck[],
  seen: SeenDocument[],
  changed: boolean,
  counts: StateEthicsCounts,
): StateEthicsRead {
  return {
    documents,
    listings,
    seen,
    changed,
    counts,
    faults: counts.unreadable > 0 ? ['documents_unreadable'] : [],
  };
}

/** `MM/DD/YYYY` as an ISO date; null when it is not a calendar date. */
export function usDate(text: string): string | null {
  const match = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/u.exec(text);
  if (match === null) {
    return null;
  }
  const [month, day, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const at = new Date(Date.UTC(year, month - 1, day));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) {
    return null;
  }
  return at.toISOString().slice(0, 10);
}

/** The date part of an ISO date-time as a page prints it (`2026-12-03T00:00:00-05:00`). */
export function isoDay(text: string | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec((text ?? '').trim());
  if (match === null) {
    return null;
  }
  const day = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  const at = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day ? null : day;
}

/**
 * Lists a final document and, unless the change test runs or the caller declines it, reads its text
 * (a scan or an unreadable document is skipped and counted). `stop` ends the publisher's read.
 */
async function listWithText(
  ctx: RunContext,
  listed: StateEthicsDocument,
  opts: StateReadOptions,
  request: RequestOptions,
  out: { documents: StateEthicsDocument[]; seen: SeenDocument[]; counts: StateEthicsCounts },
): Promise<{ stop: 'refused' | 'deferred' } | null> {
  if (opts.changeTest === true || (opts.readText !== undefined && !opts.readText(listed))) {
    out.counts.textNotRead += 1;
    out.documents.push(listed);
    return null;
  }
  const text = await documentText(
    ctx,
    listed.documentUrl,
    { known: opts.known?.get(listed.documentUrl), request },
    out.counts,
  );
  if ('stop' in text) {
    return text;
  }
  if ('skip' in text) {
    return null;
  }
  out.seen.push({
    entryUrl: listed.sourceUrl,
    documentUrl: listed.documentUrl,
    textSha256: text.sha,
  });
  out.documents.push({ ...listed, textSha256: text.sha });
  return null;
}

// ---- New Hampshire -----------------------------------------------------------------------------

export const NH_HOSTS: readonly string[] = ['gc.nh.gov'];
export const NH_COMPLAINTS_URL = 'https://gc.nh.gov/ethics/complaints/';

/**
 * The Legislative Ethics Committee's documents that close a complaint, by the name the listing gives
 * them after the complaint number. A dismissal after initial review is a disposition (R2).
 */
export const NH_FINAL =
  /^(?:Informal\s+Resolution|Letters?\s+of\s+(?:Admonishment|Caution|Reproval|Reprimand|Censure)|Decision\s+(?:Following|after|on)\s+Initial\s+Review|Special\s+Report|Final\s+(?:Decision|Order|Report)|(?:Order\s+of\s+)?Dismissal)\b/iu;

/** A paper of a complaint that is not its disposition: skipped and counted as open. */
export const NH_INTERIM =
  /^(?:Report\s+of\s+Preliminary\s+Investigation|Preliminary\s+Investigation|Notice\b|Statement\s+of\s+Charges)/iu;

/**
 * The respondent as the Committee's documents print them: `In the Matter of Representative <Name>`,
 * `In re <Name>`, `Respondent: <Name>`. A name of two to four capitalised words; the complainant and
 * other members a document mentions are not read.
 */
export const NH_RESPONDENT =
  /\b(In\s+(?:the\s+)?Matter\s+of|In\s+re|Respondent)[:,]?\s+(?:(?:State\s+|Former\s+)?(?:Representative|Rep\.|Senator|Sen\.)\s+)?([A-Z][\p{L}.'’-]+(?:\s+[A-Z][\p{L}.'’-]+){1,3})/u;

export type NhListedDocument = {
  caseKey: string;
  title: string;
  /** The document's name after the complaint number, as the listing prints it. */
  disposition: string;
  url: string | null;
};

/** The complaints listing: each link `Complaint <year>-<n> - <document>` to a PDF; null when there is none. */
export function parseNhComplaints(html: string, pageUrl: string): NhListedDocument[] | null {
  const $ = load(html);
  const out: NhListedDocument[] = [];
  $('main a[href]').each((_, a) => {
    const printed = oneLine($(a).text());
    const match = /^(?:Complaint\s+)?(\d{4}-\d{1,3})\s*-\s*(.+)$/iu.exec(printed);
    const href = $(a).attr('href') ?? '';
    if (match === null || !/\.pdf$/iu.test(href.trim())) {
      return;
    }
    out.push({
      caseKey: match[1] ?? '',
      title: printed.slice(0, TITLE_MAX),
      disposition: oneLine(match[2] ?? ''),
      url: hostedUrl(href, pageUrl, NH_HOSTS),
    });
  });
  return out.length === 0 ? null : out;
}

/** The respondents a document's opening names (its first BODY_SEARCH_CHARS characters), each read within its line. */
export function nhRespondents(text: string): string[] {
  const names: string[] = [];
  for (const line of text.slice(0, BODY_SEARCH_CHARS).split(/[\r\n\f]+/u)) {
    for (const name of namesIn(line, NH_RESPONDENT)) {
      if (!names.includes(name)) {
        names.push(name);
      }
    }
  }
  return names;
}

const NH_REQUEST: RequestOptions = { class: 'crawl', state: 'NH' };

/**
 * Every listed disposition, each read for its text: the listing names no one, so the respondent is
 * read from the document itself and the text is read whatever `readText` says (the change test reads
 * none). A scanned document has no text to name anyone and is skipped and counted.
 */
export async function readNhComplaints(
  ctx: RunContext,
  opts: StateReadOptions = {},
): Promise<StateEthicsRead> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const counts = emptyStateCounts();
  const listings: ListingCheck[] = [];
  const page = await readPage(ctx, NH_COMPLAINTS_URL, prior.get(NH_COMPLAINTS_URL), {
    ...NH_REQUEST,
    format: 'html',
  });
  if (page.kind === 'refused' || page.kind === 'deferred') {
    return nothing(listings, counts, page.kind);
  }
  if (page.kind === 'failed') {
    return nothing(listings, counts, 'listing_failed:nh-ethics-complaints');
  }
  listings.push(page.check);
  const listed = parseNhComplaints(page.body, NH_COMPLAINTS_URL);
  if (listed === null) {
    return nothing(listings, counts, 'layout_changed:nh-ethics-complaints', page.changed);
  }
  const out = { documents: [] as StateEthicsDocument[], seen: [] as SeenDocument[], counts };
  const done = new Set<string>();
  for (const doc of listed) {
    counts.rows += 1;
    if (NH_INTERIM.test(doc.disposition)) {
      counts.open += 1;
      continue;
    }
    if (!NH_FINAL.test(doc.disposition)) {
      counts.unknownStatus += 1;
      continue;
    }
    if (doc.url === null) {
      counts.offHost += 1;
      continue;
    }
    if (done.has(doc.url)) {
      continue;
    }
    done.add(doc.url);
    const base: StateEthicsDocument = {
      publisher: 'nh-ethics-complaints',
      documentId: urlPathId(doc.url),
      kind: 'state_final_order',
      title: doc.title,
      publishedOn: null,
      documentUrl: doc.url,
      sourceUrl: NH_COMPLAINTS_URL,
      textSha256: null,
      disposition: doc.disposition.slice(0, DISPOSITION_MAX),
      namedPersons: [],
    };
    if (opts.changeTest === true) {
      counts.textNotRead += 1;
      out.documents.push(base);
      continue;
    }
    const text = await documentText(
      ctx,
      doc.url,
      { known: opts.known?.get(doc.url), request: NH_REQUEST },
      counts,
    );
    if ('stop' in text) {
      return nothing(listings, counts, text.stop, page.changed);
    }
    if ('skip' in text) {
      continue;
    }
    const body = (await storedText(ctx, text.sha)) ?? '';
    out.seen.push({ entryUrl: NH_COMPLAINTS_URL, documentUrl: doc.url, textSha256: text.sha });
    out.documents.push({ ...base, textSha256: text.sha, namedPersons: nhRespondents(body) });
  }
  return finished(out.documents, listings, out.seen, page.changed, counts);
}

// ---- North Dakota ------------------------------------------------------------------------------

export const ND_HOSTS: readonly string[] = ['www.ethicscommission.nd.gov'];
export const ND_RESOLUTIONS_URL = 'https://www.ethicscommission.nd.gov/complaint-resolution';

/** The heading of the page's section that lists the publicly resolved complaint matters. */
const ND_SECTION = /^Public\s+Resolution\s+of\s+Complaints$/iu;

/** A matter page's link to the paper that resolved it, as the page names it. */
export const ND_DISPOSITION =
  /\b(?:Order|Settlement\s+Agreement|Stipulation|Consent\s+Agreement|Dismissal)\b/iu;

/** The words before a respondent's name in `In the Matter of: ...`. */
const ND_PREFIX =
  /^(?:Former|Fmr\.?|State|Representative|Rep\.|Senator|Sen\.|Mr\.|Ms\.|Mrs\.|Dr\.|Commissioner|Judge|Mayor)\s+/iu;

export type NdListedMatter = { title: string; name: string | null; url: string | null };

/** The respondent of a matter title; null for a body (`the ... Association`). */
export function ndName(title: string): string | null {
  let name = oneLine(title).replace(/^In\s+the\s+Matter\s+of\s*:?\s*/iu, '');
  if (/^the\s/iu.test(name) || name === '') {
    return null;
  }
  for (let prefix = ND_PREFIX.exec(name); prefix !== null; prefix = ND_PREFIX.exec(name)) {
    name = name.slice(prefix[0].length);
  }
  return name === '' ? null : name;
}

/** The section "Public Resolution of Complaints": each `In the Matter of: ...` link; null when the section is gone. */
export function parseNdResolutions(html: string, pageUrl: string): NdListedMatter[] | null {
  const $ = load(html);
  const heading = $('h2, h3, h4')
    .toArray()
    .find((element) => ND_SECTION.test(oneLine($(element).text())));
  if (heading === undefined) {
    return null;
  }
  const section = $(heading).closest('.ndit_base_layouts, .layout, section');
  const scope = section.length > 0 ? section : $(heading).parent();
  const matters: NdListedMatter[] = [];
  scope.find('a[href]').each((_, a) => {
    const title = oneLine($(a).text());
    if (!/^In\s+the\s+Matter\s+of\b/iu.test(title)) {
      return;
    }
    matters.push({
      title: title.slice(0, TITLE_MAX),
      name: ndName(title),
      url: hostedUrl($(a).attr('href'), pageUrl, ND_HOSTS),
    });
  });
  return matters;
}

/** A matter page's publication date and the name of the paper that resolved it, as printed. */
export function parseNdMatter(html: string): {
  publishedOn: string | null;
  disposition: string | null;
} {
  const $ = load(html);
  $('nav, header, footer, aside').remove();
  const scope = $('main').length > 0 ? $('main') : $('body');
  const publishedOn = isoDay(scope.find('time[datetime]').first().attr('datetime'));
  const link = scope
    .find('a[href]')
    .toArray()
    .map((a) => oneLine($(a).text()))
    .find((text) => ND_DISPOSITION.test(text));
  return {
    publishedOn,
    disposition: link === undefined ? null : link.slice(0, DISPOSITION_MAX),
  };
}

const ND_REQUEST: RequestOptions = { class: 'crawl', state: 'ND' };

/**
 * Each publicly resolved matter's page, the Commission's own account of the resolution, read as the
 * document (its text stored for the quote). A matter naming a body and no person lists no name.
 */
export async function readNdResolutions(
  ctx: RunContext,
  opts: StateReadOptions = {},
): Promise<StateEthicsRead> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const counts = emptyStateCounts();
  const listings: ListingCheck[] = [];
  const page = await readPage(ctx, ND_RESOLUTIONS_URL, prior.get(ND_RESOLUTIONS_URL), {
    ...ND_REQUEST,
    format: 'html',
  });
  if (page.kind === 'refused' || page.kind === 'deferred') {
    return nothing(listings, counts, page.kind);
  }
  if (page.kind === 'failed') {
    return nothing(listings, counts, 'listing_failed:nd-ethics-resolutions');
  }
  listings.push(page.check);
  const changed = page.changed;
  const matters = parseNdResolutions(page.body, ND_RESOLUTIONS_URL);
  if (matters === null) {
    return nothing(listings, counts, 'layout_changed:nd-ethics-resolutions', changed);
  }
  const documents: StateEthicsDocument[] = [];
  const seen: SeenDocument[] = [];
  const done = new Set<string>();
  for (const matter of matters) {
    counts.rows += 1;
    if (matter.url === null) {
      counts.offHost += 1;
      continue;
    }
    if (done.has(matter.url)) {
      continue;
    }
    done.add(matter.url);
    const listed: StateEthicsDocument = {
      publisher: 'nd-ethics-resolutions',
      documentId: urlPathId(matter.url),
      kind: 'state_final_order',
      title: matter.title,
      publishedOn: null,
      documentUrl: matter.url,
      sourceUrl: ND_RESOLUTIONS_URL,
      textSha256: null,
      disposition: null,
      namedPersons: matter.name === null ? [] : [matter.name],
    };
    if (opts.changeTest === true || (opts.readText !== undefined && !opts.readText(listed))) {
      counts.textNotRead += 1;
      documents.push(listed);
      continue;
    }
    const item = await readPage(ctx, matter.url, prior.get(matter.url), {
      ...ND_REQUEST,
      format: 'html',
    });
    if (item.kind === 'refused' || item.kind === 'deferred') {
      return nothing(listings, counts, item.kind, changed);
    }
    if (item.kind === 'failed') {
      counts.unreadable += 1;
      continue;
    }
    listings.push(item.check);
    const text = extractHtmlText(item.body);
    if (text === '') {
      counts.unreadable += 1;
      continue;
    }
    const sha = await storeText(ctx.bucket, text);
    if (item.changed) {
      counts.fetched += 1;
    } else {
      counts.reused += 1;
    }
    const facts = parseNdMatter(item.body);
    seen.push({ entryUrl: ND_RESOLUTIONS_URL, documentUrl: matter.url, textSha256: sha });
    documents.push({ ...listed, ...facts, textSha256: sha });
  }
  return finished(documents, listings, seen, changed, counts);
}

// ---- Arkansas ----------------------------------------------------------------------------------

export const AR_HOSTS: readonly string[] = ['www.arkansasethics.com'];
export const AR_DECISIONS_URL = 'https://www.arkansasethics.com/2413-2/';

/** A link on the Commission's host; its `http` links are read as `https`, as the fetcher would. */
export function arUrl(href: string | undefined, pageUrl: string): string | null {
  const upgraded = href?.trim().replace(/^http:\/\/(www\.arkansasethics\.com)\//iu, 'https://$1/');
  return hostedUrl(upgraded, pageUrl, AR_HOSTS);
}

export type ArListedDecision = {
  caseNumber: string;
  orderedOn: string | null;
  name: string; // memory only
  url: string | null;
};

/**
 * The "Decisions in Contested Matters" table: Contested Matter # (a link to the order), Date Ordered
 * and Respondent. Null when no table has those headings.
 */
export function parseArDecisions(
  html: string,
  pageUrl: string,
): { decisions: ArListedDecision[]; noDocument: number } | null {
  const $ = load(html);
  for (const table of $('table').toArray()) {
    const rows = $(table).find('tr').toArray();
    const headAt = rows.findIndex((tr) => {
      const texts = $(tr)
        .find('td, th')
        .toArray()
        .map((cell) => oneLine($(cell).text()));
      return texts.some((t) => t.startsWith('Contested Matter')) && texts.includes('Respondent');
    });
    const head = rows[headAt];
    if (head === undefined) {
      continue;
    }
    const headings = $(head)
      .find('td, th')
      .toArray()
      .map((cell) => oneLine($(cell).text()));
    const caseAt = headings.findIndex((h) => h.startsWith('Contested Matter'));
    const dateAt = headings.findIndex((h) => h.startsWith('Date Ordered'));
    const nameAt = headings.indexOf('Respondent');
    const out = { decisions: [] as ArListedDecision[], noDocument: 0 };
    for (const tr of rows.slice(headAt + 1)) {
      const cells = $(tr).find('td');
      const printed = cellText(cells.eq(nameAt));
      const name = oneLine(printed.split(',')[0] ?? '');
      const caseNumber = cellText(cells.eq(caseAt));
      if (name === '' || caseNumber === '') {
        continue;
      }
      const link = cells
        .eq(caseAt)
        .find('a[href]')
        .toArray()
        .find((a) => oneLine($(a).text()) !== '');
      if (link === undefined) {
        out.noDocument += 1;
        continue;
      }
      out.decisions.push({
        caseNumber,
        orderedOn: dateAt < 0 ? null : usDate(cellText(cells.eq(dateAt))),
        name,
        url: arUrl($(link).attr('href'), pageUrl),
      });
    }
    return out;
  }
  return null;
}

const AR_REQUEST: RequestOptions = { class: 'crawl', state: 'AR' };

/** Every published decision in a contested matter, each order read for its text. */
export async function readArDecisions(
  ctx: RunContext,
  opts: StateReadOptions = {},
): Promise<StateEthicsRead> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const counts = emptyStateCounts();
  const listings: ListingCheck[] = [];
  const page = await readPage(ctx, AR_DECISIONS_URL, prior.get(AR_DECISIONS_URL), {
    ...AR_REQUEST,
    format: 'html',
  });
  if (page.kind === 'refused' || page.kind === 'deferred') {
    return nothing(listings, counts, page.kind);
  }
  if (page.kind === 'failed') {
    return nothing(listings, counts, 'listing_failed:ar-ethics-decisions');
  }
  listings.push(page.check);
  const parsed = parseArDecisions(page.body, AR_DECISIONS_URL);
  if (parsed === null || parsed.decisions.length === 0) {
    return nothing(listings, counts, 'layout_changed:ar-ethics-decisions', page.changed);
  }
  counts.rows += parsed.decisions.length + parsed.noDocument;
  counts.noDocument += parsed.noDocument;
  const out = { documents: [] as StateEthicsDocument[], seen: [] as SeenDocument[], counts };
  const done = new Set<string>();
  for (const decision of parsed.decisions) {
    if (decision.url === null) {
      counts.offHost += 1;
      continue;
    }
    if (done.has(decision.url)) {
      continue;
    }
    done.add(decision.url);
    const stop = await listWithText(
      ctx,
      {
        publisher: 'ar-ethics-decisions',
        documentId: urlPathId(decision.url),
        kind: 'state_final_order',
        title: decision.caseNumber.slice(0, TITLE_MAX),
        publishedOn: decision.orderedOn,
        documentUrl: decision.url,
        sourceUrl: AR_DECISIONS_URL,
        textSha256: null,
        disposition: null,
        namedPersons: [decision.name],
      },
      opts,
      AR_REQUEST,
      out,
    );
    if (stop !== null) {
      return nothing(listings, counts, stop.stop, page.changed);
    }
  }
  return finished(out.documents, listings, out.seen, page.changed, counts);
}

// ---- District of Columbia ----------------------------------------------------------------------

export const DC_HOSTS: readonly string[] = ['bega.dc.gov'];
export const DC_ORDERS_URL = 'https://bega.dc.gov/publications?type=1421';
export const DC_DISPOSITIONS_URL = 'https://bega.dc.gov/publications?type=1461';

/**
 * The publication titles of the Orders listing that are a matter's disposition. A notice, a
 * scheduling order or an order on a motion is not, and is skipped as open; every publication of the
 * negotiated dispositions listing is one.
 */
export const DC_FINAL =
  /\b(?:Final\s+Decision\s*(?:&|and)\s*Order|Final\s+Decision|Final\s+Order|Dismissal\s+Order|Order\s+of\s+Dismissal|Ministerial\s+Fine\s+Order|Negotiated\s+Disposition|Consent\s+Order)\b/iu;

/** The words that end the respondent's name in a publication title. */
const DC_NAME_END =
  /\s+(?:Final|Negotiated|Notice|Memorandum|Order|Amended|Scheduling|Ministerial|Dismissal|Decision|Consent|Redacted|Disposition|Motion|Opinion)\b/iu;

/** The respondent of a publication title (`26-0004-F In re <Name> Final Decision & Order`). */
export function dcName(title: string): string {
  const name = oneLine(title)
    .replace(/^#?\s*\d{2}-\d{3,4}-[A-Z]{1,2}\b\s*/u, '')
    .replace(/^In\s+re:?\s+/iu, '');
  const end = DC_NAME_END.exec(name);
  return oneLine(end === null ? name : name.slice(0, end.index));
}

export type DcListedPublication = {
  title: string;
  name: string; // memory only
  publishedOn: string | null;
  attachments: (string | null)[];
};

/** One page of a publications listing: each row's date, title and attached files; the summary is never read. */
export function parseDcPublications(
  html: string,
  pageUrl: string,
): ParsedListing & { publications: DcListedPublication[] } {
  const $ = load(html);
  const entries: ListingEntry[] = [];
  const publications: DcListedPublication[] = [];
  $('.view-content > .views-row').each((_, row) => {
    const link = $(row).find('.views-field-title-1 a').first();
    const title = oneLine(link.text()).slice(0, TITLE_MAX);
    if (title === '') {
      return;
    }
    const date = $(row).find('.date-display-single').first();
    const publishedOn = isoDay(date.attr('content')) ?? usDate(oneLine(date.text()));
    const attachments = $(row)
      .find('.views-field-field-attachment a[href]')
      .toArray()
      .map((a) => $(a).attr('href') ?? '')
      .filter((href) => /\/files\//u.test(href))
      .map((href) => hostedUrl(href, pageUrl, DC_HOSTS));
    publications.push({ title, name: dcName(title), publishedOn, attachments });
    entries.push({
      title,
      url: hostedUrl(link.attr('href'), pageUrl, DC_HOSTS) ?? pageUrl,
      date: publishedOn,
    });
  });
  const next = hostedUrl($('.pager-next a').first().attr('href'), pageUrl, DC_HOSTS);
  return { entries, next, publications };
}

const DC_REQUEST: RequestOptions = { class: 'crawl', state: 'DC' };

/**
 * Both listings, every page (the change test reads each first page: both are newest first), and
 * each final publication's attached files read for their text. A refusal, a deferral or a listing
 * that fails returns nothing: every document of the publisher, or none.
 */
export async function readDcOrders(
  ctx: RunContext,
  opts: StateReadOptions = {},
): Promise<StateEthicsRead> {
  const counts = emptyStateCounts();
  const byPage = new Map<string, { publications: DcListedPublication[]; final: boolean }>();
  const spec = (id: string, url: string, final: boolean): ListingSpec => ({
    id,
    url,
    kind: 'state_final_order',
    parse: (html, pageUrl) => {
      const parsed = parseDcPublications(html, pageUrl);
      byPage.set(pageUrl, { publications: parsed.publications, final });
      return parsed;
    },
  });
  const walk = await walkListings(
    ctx,
    [
      spec('dc-ethics-orders', DC_ORDERS_URL, false),
      spec('dc-ethics-dispositions', DC_DISPOSITIONS_URL, true),
    ],
    {
      ...DC_REQUEST,
      ...(opts.prior === undefined ? {} : { prior: opts.prior }),
      firstPageOnly: opts.changeTest === true,
    },
  );
  if (walk.stop !== null) {
    return nothing(walk.checks, counts, walk.stop, walk.changed);
  }
  const fault = walk.faults[0];
  if (fault !== undefined) {
    return nothing(walk.checks, counts, fault, walk.changed);
  }
  const out = { documents: [] as StateEthicsDocument[], seen: [] as SeenDocument[], counts };
  const done = new Set<string>();
  for (const [pageUrl, page] of byPage) {
    for (const publication of page.publications) {
      counts.rows += 1;
      const disposition = DC_FINAL.exec(publication.title)?.[0] ?? null;
      if (!page.final && disposition === null) {
        counts.open += 1;
        continue;
      }
      if (publication.attachments.length === 0) {
        counts.noDocument += 1;
        continue;
      }
      for (const url of publication.attachments) {
        if (url === null) {
          counts.offHost += 1;
          continue;
        }
        if (done.has(url)) {
          continue;
        }
        done.add(url);
        const stop = await listWithText(
          ctx,
          {
            publisher: 'dc-ethics-orders',
            documentId: urlPathId(url),
            kind: 'state_final_order',
            title: publication.title,
            publishedOn: publication.publishedOn,
            documentUrl: url,
            sourceUrl: pageUrl,
            textSha256: null,
            disposition:
              disposition === null ? null : oneLine(disposition).slice(0, DISPOSITION_MAX),
            namedPersons: publication.name === '' ? [] : [publication.name],
          },
          opts,
          DC_REQUEST,
          out,
        );
        if (stop !== null) {
          return nothing(walk.checks, counts, stop.stop, walk.changed);
        }
      }
    }
  }
  return finished(out.documents, walk.checks, out.seen, walk.changed, counts);
}

// ---- Vermont -----------------------------------------------------------------------------------

export const VT_HOSTS: readonly string[] = ['ethicscommission.vermont.gov'];
export const VT_DISCLOSURES_URL = 'https://ethicscommission.vermont.gov/financial-disclosure';

/** The year pages the change test reads: the newest two (the year being filed and the one before). */
export const VT_CHANGE_TEST_PAGES = 2;

/** The year pages the Financial Disclosures menu links, newest first; null when the menu is gone. */
export function parseVtYearPages(html: string, pageUrl: string): string[] | null {
  const $ = load(html);
  const pages: string[] = [];
  for (const a of $('li > a[href]').toArray()) {
    if (hostedUrl($(a).attr('href'), pageUrl, VT_HOSTS) !== VT_DISCLOSURES_URL) {
      continue;
    }
    $(a)
      .parent()
      .find('ul a[href]')
      .each((_, link) => {
        const url = hostedUrl($(link).attr('href'), pageUrl, VT_HOSTS);
        if (url !== null && url !== VT_DISCLOSURES_URL && !pages.includes(url)) {
          pages.push(url);
        }
      });
  }
  return pages.length === 0 ? null : pages;
}

/** 40 hex characters of the SHA-256 of a statement's page path and filer: the id of a statement the page does not link on its own. */
export function vtStatementId(pageUrl: string, name: string): string {
  return createHash('sha256')
    .update(`${new URL(pageUrl).pathname}\n${name}`, 'utf8')
    .digest('hex')
    .slice(0, 40);
}

const VT_LINK = /^(.+?)\s+((?:19|20)\d{2})\s+(?:Disclosure|FDS)\b/iu;

/**
 * One year page. The pages from 2024 print each filer's statement on the page itself, under a
 * heading with the filer's name: only the heading is read, and the statement is linked by the page.
 * The earlier pages link each statement's PDF as `<Last>, <First> <year> Disclosure`. Null when the
 * page has no title.
 */
export function parseVtStatements(
  html: string,
  pageUrl: string,
): { statements: Omit<StateStatementLink, 'sourceUrl'>[]; skipped: number } | null {
  const $ = load(html);
  const heading = oneLine($('h1').first().text());
  if (heading === '') {
    return null;
  }
  const pageYear = /\b((?:19|20)\d{2})\b/u.exec(heading)?.[1];
  const statements: Omit<StateStatementLink, 'sourceUrl'>[] = [];
  let skipped = 0;
  $('.usa-accordion__button').each((_, button) => {
    const name = oneLine($(button).text());
    if (name === '' || pageYear === undefined) {
      skipped += 1;
      return;
    }
    statements.push({
      publisher: 'vt-ethics-fds',
      kind: STATEMENT_KIND,
      documentId: vtStatementId(pageUrl, name),
      filerName: name,
      title: heading.slice(0, TITLE_MAX),
      year: Number(pageYear),
      filedOn: null,
      documentUrl: pageUrl,
    });
  });
  $('.field--name-body a[href]').each((_, a) => {
    const url = hostedUrl($(a).attr('href'), pageUrl, VT_HOSTS);
    if (url === null || !/\.pdf$/iu.test(new URL(url).pathname)) {
      return;
    }
    const printed = oneLine($(a).text());
    const match = VT_LINK.exec(printed);
    const name = match === null ? '' : nyName(match[1] ?? '');
    if (match === null || name === '') {
      skipped += 1;
      return;
    }
    statements.push({
      publisher: 'vt-ethics-fds',
      kind: STATEMENT_KIND,
      documentId: urlPathId(url),
      filerName: name,
      title: printed.slice(0, TITLE_MAX),
      year: Number(match[2]),
      filedOn: null,
      documentUrl: url,
    });
  });
  return { statements, skipped };
}

const VT_REQUEST: RequestOptions = { class: 'crawl', state: 'VT' };

/**
 * Vermont's statements: the Financial Disclosures page for its menu of year pages, then each year
 * page (the change test reads the newest VT_CHANGE_TEST_PAGES). No statement is fetched.
 */
export async function readVtStatements(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const counts = { pages: 0, statements: 0, statementsSkipped: 0 };
  const listings: ListingCheck[] = [];
  const faults: string[] = [];
  const none = (fault: string, changed: boolean): StateStatementsRead => ({
    statements: [],
    listings,
    changed,
    counts,
    faults: [fault, ...faults],
  });
  const hub = await readPage(ctx, VT_DISCLOSURES_URL, prior.get(VT_DISCLOSURES_URL), {
    ...VT_REQUEST,
    format: 'html',
  });
  if (hub.kind === 'refused' || hub.kind === 'deferred') {
    return none(hub.kind, false);
  }
  if (hub.kind === 'failed') {
    return none('listing_failed:vt-ethics-fds', false);
  }
  listings.push(hub.check);
  counts.pages += 1;
  let changed = hub.changed;
  const years = parseVtYearPages(hub.body, VT_DISCLOSURES_URL);
  if (years === null) {
    return none('layout_changed:vt-ethics-fds', changed);
  }
  const statements: StateStatementLink[] = [];
  const ids = new Set<string>();
  for (const url of opts.changeTest === true ? years.slice(0, VT_CHANGE_TEST_PAGES) : years) {
    const page = await readPage(ctx, url, prior.get(url), { ...VT_REQUEST, format: 'html' });
    if (page.kind === 'refused' || page.kind === 'deferred') {
      return none(page.kind, changed);
    }
    if (page.kind === 'failed') {
      faults.push('listing_failed:vt-ethics-fds');
      continue;
    }
    listings.push(page.check);
    counts.pages += 1;
    changed ||= page.changed;
    const parsed = parseVtStatements(page.body, url);
    if (parsed === null) {
      faults.push('layout_changed:vt-ethics-fds');
      continue;
    }
    counts.statementsSkipped += parsed.skipped;
    for (const statement of parsed.statements) {
      if (ids.has(statement.documentId)) {
        continue;
      }
      ids.add(statement.documentId);
      statements.push({ ...statement, sourceUrl: url });
    }
  }
  counts.statements = statements.length;
  return { statements, listings, changed, counts, faults: [...new Set(faults)] };
}

// ---- North Dakota Statements of Interests (soi.sos.nd.gov) -------------------------------------

export const ND_SOI_HOSTS: readonly string[] = ['soi.sos.nd.gov'];
export const ND_SOI_GRID_URL = 'https://soi.sos.nd.gov/api/Public/Report/getReportGrid';
export const ND_SOI_TITLE = 'Statement of Interests';
export const ND_SOI_PAGE_SIZE = 2000;

const ND_SOI_MAX_BYTES = 20_000_000;

/**
 * Exact four-key request body required by `soi.sos.nd.gov/api/Public/Report/getReportGrid`.
 * Sending any extra property causes the endpoint to return HTTP 400.
 */
export function buildNdSoiGridBody(
  pageNumber = 1,
  pageSize = ND_SOI_PAGE_SIZE,
): {
  readonly pageNumber: number;
  readonly pageSize: number;
  readonly sortColumn: '';
  readonly sortOrder: '';
} {
  return {
    pageNumber,
    pageSize,
    sortColumn: '',
    sortOrder: '',
  };
}

export type NdSoiRegisterRow = {
  readonly filerId: string;
  readonly filerName: string;
  readonly office: string;
  readonly officeTypeId: string;
  readonly filingYear: number;
  readonly filedOn: string | null;
  readonly reportStatus: string | null;
  readonly s3ReportFilePath: string | null;
};

const ND_SOI_OFFICE_MAP: readonly (readonly [RegExp, string])[] = [
  [/\b(?:state\s+)?representative\b|\bhouse\s+of\s+representatives\b/iu, 'state-house'],
  [/\b(?:state\s+)?senator\b|\bstate\s+senate\b/iu, 'state-senate'],
  [/^governor$/iu, 'governor'],
  [/^lieutenant\s+governor$/iu, 'statewide-executive-other'],
  [/^secretary\s+of\s+state$/iu, 'secretary-of-state'],
  [/^attorney\s+general$/iu, 'attorney-general'],
  [/^state\s+auditor$/iu, 'state-auditor'],
  [/^state\s+treasurer$/iu, 'state-treasurer'],
  [
    /^(?:agriculture\s+commissioner|commissioner\s+of\s+agriculture|insurance\s+commissioner|public\s+service\s+commissioner|superintendent\s+of\s+public\s+instruction|tax\s+commissioner)$/iu,
    'statewide-executive-other',
  ],
  [/\bsupreme\s+court\b/iu, 'state-appellate-judge'],
  [/\bdistrict\s+(?:court\s+)?judge\b/iu, 'trial-judge'],
];

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function jsonText(value: unknown): string {
  if (typeof value === 'string') return oneLine(value);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function ndSoiDate(value: unknown): string | null {
  const raw = jsonText(value);
  if (raw === '') return null;
  const iso = isoDay(raw);
  if (iso !== null) return iso;
  return usDate(raw);
}

/** Maps a North Dakota SOI `office` label to a canonical `officeTypeId` (null for non-elected/unknown). */
export function ndSoiOfficeTypeId(office: string): string | null {
  const cleaned = oneLine(office);
  if (cleaned === '') return null;
  for (const [pattern, officeTypeId] of ND_SOI_OFFICE_MAP) {
    if (pattern.test(cleaned)) return officeTypeId;
  }
  return null;
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Parses the JSON response of `soi.sos.nd.gov/api/Public/Report/getReportGrid` into register rows
 * and `StateStatementLink` entries. Never retains `address` or contact/personal data; stores
 * structured office metadata with `allowDistrictlessOfficeMatch: true` so downstream linking
 * attaches ONLY when full name and office agree uniquely with one current officeholder.
 */
export function parseNdStatementGrid(
  payload: unknown,
  sourceUrl: string = ND_SOI_GRID_URL,
): {
  readonly totalRecords: number;
  readonly registerRows: NdSoiRegisterRow[];
  readonly statements: StateStatementLink[];
  readonly skipped: number;
} | null {
  if (!isJsonRecord(payload) || !Array.isArray(payload.data)) {
    return null;
  }
  const totalRecords =
    typeof payload.totalRecords === 'number' && Number.isFinite(payload.totalRecords)
      ? payload.totalRecords
      : payload.data.length;

  const registerRows: NdSoiRegisterRow[] = [];
  const statements: StateStatementLink[] = [];
  const seenIds = new Set<string>();
  let skipped = 0;

  for (const item of payload.data) {
    if (!isJsonRecord(item)) {
      skipped += 1;
      continue;
    }
    const filerId = jsonText(item.filerID ?? item.filerId ?? item.id);
    const joinedName = oneLine(
      `${jsonText(item.firstName ?? item.filerFirstName)} ${jsonText(item.middleName ?? '')} ${jsonText(item.lastName ?? item.filerLastName)}`,
    );
    const rawName = jsonText(item.filerName ?? item.name ?? item.fullName) || joinedName;
    const filerName = normalizeScEthicsFilerName(rawName);
    const office = jsonText(item.office ?? item.officeName ?? item.officeTitle);
    const officeTypeId = ndSoiOfficeTypeId(office);
    const yearNum = Number(item.filingYear ?? item.year ?? 0);
    const filedOn = ndSoiDate(item.filedDate ?? item.dateFiled ?? item.submittedDate);
    const reportStatus = jsonText(item.reportStatus ?? item.status) || null;
    const s3ReportFilePath = jsonText(item.s3ReportFilePath) || null;

    if (
      filerId === '' ||
      filerName === '' ||
      officeTypeId === null ||
      !Number.isInteger(yearNum) ||
      yearNum < 1990 ||
      yearNum > 2100 ||
      looksPersonal(filerName)
    ) {
      skipped += 1;
      continue;
    }
    if (
      reportStatus !== null &&
      /\b(?:draft|withdrawn|deleted|void|rejected)\b/iu.test(reportStatus)
    ) {
      skipped += 1;
      continue;
    }

    const row: NdSoiRegisterRow = {
      filerId,
      filerName,
      office,
      officeTypeId,
      filingYear: yearNum,
      filedOn,
      reportStatus,
      s3ReportFilePath,
    };
    registerRows.push(row);

    const key = `${filerId}|${String(yearNum)}|${officeTypeId}|${filedOn ?? ''}|${s3ReportFilePath ?? ''}`;
    const documentId = sha256Hex(`nd-sos-soi\n${key}`).slice(0, 40);
    if (seenIds.has(documentId)) continue;
    seenIds.add(documentId);

    const seat: StatementSeat = {
      state: 'ND',
      officeTypeId,
      officeTitle: office,
      district: null,
      allowDistrictlessOfficeMatch: true,
    };
    const documentUrl = `https://soi.sos.nd.gov/public/report?filerId=${encodeURIComponent(filerId)}&year=${String(yearNum)}`;
    statements.push({
      publisher: 'nd-sos-soi',
      kind: STATEMENT_KIND,
      documentId,
      filerName,
      seats: [seat],
      title: `${office} ${ND_SOI_TITLE}`.slice(0, TITLE_MAX),
      year: yearNum,
      filedOn,
      documentUrl,
      sourceUrl,
    });
  }

  return { totalRecords, registerRows, statements, skipped };
}

/**
 * Matches a North Dakota Statement of Interests link strictly against current officeholders.
 * Because the ND register includes candidates and omits districts, a row links ONLY when both the
 * filer's full name and office agree uniquely with ONE current officeholder (never attaching a
 * candidate who is not a current officeholder).
 */
export function matchNdStatementToHolder(
  statement: Pick<StateStatementLink, 'filerName' | 'year' | 'seats'>,
  opts: {
    readonly aliases: readonly AliasEntry[];
    readonly holders: readonly StatementHolder[];
    readonly nicknames: NicknameIndex;
    readonly proposalPool?: readonly KnownPerson[];
  },
): MatchResult {
  return matchStateStatement(statement, {
    aliases: opts.aliases,
    holders: opts.holders,
    nicknames: opts.nicknames,
    proposalPool: opts.proposalPool ?? [],
  });
}

type StreamJsonOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly raw: string; readonly json: unknown }
  | { readonly kind: 'refused' }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'failed' };

async function streamApiJson(
  ctx: RunContext,
  opts: {
    readonly url: string;
    readonly state: string;
    readonly maxBytes: number;
    readonly postBody?: unknown;
    readonly checkWaitingRoom?: boolean;
  },
): Promise<StreamJsonOutcome> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: opts.url,
      class: 'api',
      state: opts.state,
      transientStream: true,
      maxBytes: opts.maxBytes,
      ...(opts.postBody !== undefined
        ? {
            method: 'POST' as const,
            headers: { 'Content-Type': 'application/json' },
            body: new TextEncoder().encode(JSON.stringify(opts.postBody)),
          }
        : {}),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > opts.maxBytes) {
          return 'abort';
        }
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    if (
      result.kind === 'error' &&
      (result.status === 403 || result.status === 429 || result.status === 503)
    ) {
      return { kind: 'refused' };
    }
    const fail = failureOf(opts.url, result);
    if (fail.kind === 'refused') return { kind: 'refused' };
    if (fail.kind === 'deferred') return { kind: 'deferred' };
    return { kind: 'failed' };
  }
  if (result.status === 403 || result.status === 429 || result.status === 503) {
    return { kind: 'refused' };
  }
  if (result.aborted || result.status !== 200) {
    return { kind: 'failed' };
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (opts.checkWaitingRoom === true && isScEthicsWaitingRoomOrChallenge(raw)) {
    return { kind: 'refused' };
  }
  try {
    return { kind: 'ok', url: result.finalUrl, raw, json: JSON.parse(raw) as unknown };
  } catch {
    return { kind: 'failed' };
  }
}

/**
 * Reads North Dakota's Statement of Interests register (`soi.sos.nd.gov`) via JSON POST strictly
 * in memory. Never fetches short-lived CloudFront PDF links here and never retains addresses.
 */
export async function readNdStatements(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const counts = { pages: 0, statements: 0, statementsSkipped: 0 };
  const listings: ListingCheck[] = [];
  const now = ctx.now.toISOString();
  const empty = (fault: string, changed = false): StateStatementsRead => ({
    statements: [],
    listings,
    changed,
    counts,
    faults: [fault],
  });

  const statements: StateStatementLink[] = [];
  const seenIds = new Set<string>();
  const fingerprints: string[] = [];
  let pageNumber = 1;
  let totalRecords = 0;
  let totalRead = 0;

  for (;;) {
    const res = await streamApiJson(ctx, {
      url: ND_SOI_GRID_URL,
      state: 'ND',
      maxBytes: ND_SOI_MAX_BYTES,
      postBody: buildNdSoiGridBody(pageNumber, ND_SOI_PAGE_SIZE),
    });
    if (res.kind === 'refused' || res.kind === 'deferred') {
      return empty(res.kind);
    }
    if (res.kind === 'failed') {
      return empty('listing_failed:nd-sos-soi');
    }
    counts.pages += 1;
    const parsed = parseNdStatementGrid(res.json, ND_SOI_GRID_URL);
    if (parsed === null) {
      return empty('layout_changed:nd-sos-soi', true);
    }
    totalRecords = parsed.totalRecords;
    totalRead += parsed.registerRows.length + parsed.skipped;
    counts.statementsSkipped += parsed.skipped;
    fingerprints.push(
      `p${String(pageNumber)}|${String(parsed.totalRecords)}|${sha256Hex(res.raw)}`,
    );
    for (const stmt of parsed.statements) {
      if (seenIds.has(stmt.documentId)) continue;
      seenIds.add(stmt.documentId);
      statements.push(stmt);
    }
    if (
      opts.changeTest === true ||
      totalRead >= totalRecords ||
      parsed.registerRows.length + parsed.skipped === 0
    ) {
      break;
    }
    pageNumber += 1;
    if (pageNumber > 20) break;
  }

  const textSha256 = sha256Hex(fingerprints.join('\n'));
  const changed = prior.get(ND_SOI_GRID_URL)?.textSha256 !== textSha256;
  listings.push({
    url: ND_SOI_GRID_URL,
    etag: null,
    lastModified: null,
    textSha256,
    rawKey: null,
    checkedAt: now,
  });
  counts.statements = statements.length;
  return { statements, listings, changed, counts, faults: [] };
}

// ---- South Carolina Legislative Statements of Economic Interests (ethicsfiling.sc.gov) ---------

export const SC_SEI_HOSTS: readonly string[] = ['ethicsfiling.sc.gov'];
export const SC_SEI_POSITIONS_URL =
  'https://ethicsfiling.sc.gov/api/Ethics/Get/Public/All/Offices/Positions';
export const SC_SEI_REPORTS_URL =
  'https://ethicsfiling.sc.gov/api/Ethics/Get/Public/Search/For/Sei/Reports';
export const SC_SEI_TITLE = 'Statement of Economic Interests';

const SC_SEI_MAX_BYTES = 15_000_000;

export type ScSeiLegislativePosition = {
  readonly chamber: 'senate' | 'house';
  readonly positionSearch: string;
  readonly positionInfo: Readonly<Record<string, unknown>>;
};

/**
 * Strictly allowlisted projection of a South Carolina legislative SEI report row.
 * Home addresses, family/spouse details, and personal financial details are never read or stored.
 */
export type ScSeiReportRecord = {
  readonly reportId: string;
  readonly seiFilerId: string;
  readonly filerName: string;
  readonly officeName: string;
  readonly officeType: string;
  readonly chamber: 'senate' | 'house';
  readonly district: string;
  readonly year: number;
  readonly filedOn: string | null;
};

function scLegislativeChamberOf(text: string): 'senate' | 'house' | null {
  const upper = oneLine(text).toUpperCase();
  if (/\b(?:SC\s+|SOUTH\s+CAROLINA\s+|STATE\s+)?SENATE\b|\bSTATE\s+SENATOR\b/u.test(upper)) {
    return 'senate';
  }
  if (
    /\b(?:SC\s+|SOUTH\s+CAROLINA\s+|STATE\s+)?HOUSE(?:\s+OF\s+REPRESENTATIVES)?\b|\bSTATE\s+REPRESENTATIVE\b/u.test(
      upper,
    )
  ) {
    return 'house';
  }
  return null;
}

/** Selects South Carolina Senate and House positions from `/All/Offices/Positions`. */
export function selectScLegislativePositions(
  payload: unknown,
): readonly ScSeiLegislativePosition[] | null {
  const list = Array.isArray(payload)
    ? payload
    : isJsonRecord(payload) && Array.isArray(payload.result)
      ? payload.result
      : isJsonRecord(payload) && Array.isArray(payload.data)
        ? payload.data
        : null;
  if (list === null) return null;

  const out: ScSeiLegislativePosition[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!isJsonRecord(item)) continue;
    const label = jsonText(
      item.officeName ?? item.positionName ?? item.name ?? item.label ?? item.position ?? '',
    );
    const entity = jsonText(item.governmentEntity ?? item.entityName ?? '');
    const chamber = scLegislativeChamberOf(`${label} ${entity}`);
    if (chamber === null) continue;
    const positionSearch = label !== '' ? label : chamber === 'senate' ? 'Senate' : 'House';
    const key = `${chamber}|${positionSearch.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ chamber, positionSearch, positionInfo: item });
  }
  return out;
}

/** Builds the POST JSON body for one SC legislative SEI position query. */
export function buildScSeiReportSearchBody(
  position: ScSeiLegislativePosition,
  reportYear: number,
): Readonly<Record<string, unknown>> {
  return {
    filerName: '',
    positionInfo: position.positionInfo,
    positionSearch: position.positionSearch,
    reportYear,
  };
}

/**
 * Parses `/api/Ethics/Get/Public/Search/For/Sei/Reports` JSON `result[]` into zero-PII
 * legislative SEI records and `StateStatementLink` entries.
 * Note: SC legislative SEI rows commonly carry `officeType === 'Candidate'` for sitting
 * legislators; joining relies strictly on `seiFilerId` + holder district + full name.
 */
export function parseScSeiReports(
  payload: unknown,
  opts: {
    readonly defaultYear: number;
    readonly sourceUrl?: string;
    readonly today?: string;
  },
): {
  readonly records: ScSeiReportRecord[];
  readonly statements: StateStatementLink[];
  readonly skipped: number;
} | null {
  const list = Array.isArray(payload)
    ? payload
    : isJsonRecord(payload) && Array.isArray(payload.result)
      ? payload.result
      : isJsonRecord(payload) && Array.isArray(payload.data)
        ? payload.data
        : null;
  if (list === null) return null;

  const sourceUrl = opts.sourceUrl ?? SC_SEI_REPORTS_URL;
  const records: ScSeiReportRecord[] = [];
  const statements: StateStatementLink[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  for (const item of list) {
    if (!isJsonRecord(item)) {
      skipped += 1;
      continue;
    }
    const reportId = jsonText(item.reportId ?? item.seiReportId ?? item.id);
    const seiFilerId = jsonText(item.seiFilerId ?? item.filerId);
    const joinedName = oneLine(
      `${jsonText(item.firstName ?? item.filerFirstName)} ${jsonText(item.middleName ?? '')} ${jsonText(item.lastName ?? item.filerLastName)}`,
    );
    const rawName = jsonText(item.filerName ?? item.name ?? item.fullName) || joinedName;
    const filerName = normalizeScEthicsFilerName(rawName);
    const officeName = jsonText(item.officeName ?? item.office ?? item.positionName);
    const officeType =
      jsonText(item.officeType ?? item.filerType ?? item.positionType) || 'Candidate';
    const chamber = scLegislativeChamberOf(officeName);
    const district = normalizeDistrictToken(officeName);
    const yearVal = Number(item.reportYear ?? item.year ?? opts.defaultYear);
    const filedOn = parseScEthicsFilingDate(
      item.filedDate ?? item.filingDate ?? item.dateFiled ?? item.submittedDate,
    );

    if (
      !/^\d{1,15}$/u.test(reportId) ||
      !/^\d{1,15}$/u.test(seiFilerId) ||
      filerName === '' ||
      chamber === null ||
      district === null ||
      !Number.isInteger(yearVal) ||
      yearVal < 1990 ||
      yearVal > 2100 ||
      looksPersonal(filerName)
    ) {
      skipped += 1;
      continue;
    }
    if (
      filedOn !== null &&
      opts.today !== undefined &&
      IsoDateSchema.safeParse(opts.today).success &&
      filedOn > opts.today
    ) {
      skipped += 1;
      continue;
    }

    const record: ScSeiReportRecord = {
      reportId,
      seiFilerId,
      filerName,
      officeName,
      officeType,
      chamber,
      district,
      year: yearVal,
      filedOn,
    };
    records.push(record);

    const documentId = `sei-${seiFilerId}-${reportId}`;
    if (seen.has(documentId)) continue;
    seen.add(documentId);

    const officeTypeId = chamber === 'senate' ? 'state-senate' : 'state-house';
    const seat: StatementSeat = {
      state: 'SC',
      officeTypeId,
      officeTitle: officeName,
      district,
    };
    statements.push({
      publisher: 'sc-ethics-sei',
      kind: STATEMENT_KIND,
      documentId,
      filerName,
      seats: [seat],
      title: `${officeName} ${SC_SEI_TITLE}`.slice(0, TITLE_MAX),
      year: yearVal,
      filedOn,
      documentUrl: `https://ethicsfiling.sc.gov/#/public/sei-reports/${reportId}`,
      sourceUrl,
    });
  }

  return { records, statements, skipped };
}

/**
 * Joins a South Carolina legislative SEI report to a sitting legislator using `seiFilerId`
 * (when a verified `seiFilerId -> personKey` mapping exists) together with strict `(district, name)`
 * verification via `matchStateStatement`. Never links on `seiFilerId` alone if the holder's
 * district or name disagrees.
 */
export function matchScSeiStatementToHolder(
  record: ScSeiReportRecord,
  opts: {
    readonly aliases: readonly AliasEntry[];
    readonly holders: readonly StatementHolder[];
    readonly nicknames: NicknameIndex;
    readonly knownBySeiFilerId?: ReadonlyMap<string, string>;
    readonly proposalPool?: readonly KnownPerson[];
  },
): MatchResult {
  const officeTypeId = record.chamber === 'senate' ? 'state-senate' : 'state-house';
  const seat: StatementSeat = {
    state: 'SC',
    officeTypeId,
    officeTitle: record.officeName,
    district: record.district,
  };
  const mappedPersonKey = opts.knownBySeiFilerId?.get(record.seiFilerId) ?? null;
  if (mappedPersonKey !== null) {
    const matchingHolder = opts.holders.find(
      (holder) =>
        holder.person.personKey === mappedPersonKey &&
        holder.state === 'SC' &&
        holder.officeTypeId === officeTypeId &&
        holder.district === record.district &&
        statementNameAgrees(record.filerName, holder.person, opts.nicknames),
    );
    if (matchingHolder !== undefined) {
      return { personKey: matchingHolder.person.personKey, basis: 'state_district_name' };
    }
    return { miss: 'name_disagrees' };
  }
  const result = matchStateStatement(
    {
      filerName: record.filerName,
      year: record.year,
      seats: [seat],
    },
    {
      aliases: opts.aliases,
      holders: opts.holders,
      nicknames: opts.nicknames,
      proposalPool: opts.proposalPool ?? [],
    },
  );
  return isLink(result) ? result : result;
}

export type ScSeiStatementOptions = StateStatementOptions & {
  /** Report year to query (defaults to current calendar year from `ctx.today`). */
  readonly reportYear?: number;
  /** Optional explicit positions list (for targeted runs and unit tests). */
  readonly positions?: readonly ScSeiLegislativePosition[];
};

/**
 * Reads South Carolina legislative Statements of Economic Interests one position at a time from
 * `ethicsfiling.sc.gov/api`. Applies the strict waiting-room / 403 / 429 / 503 stop-for-the-day
 * guard and zero-PII rule.
 */
export async function readScLegislativeStatements(
  ctx: RunContext,
  opts: ScSeiStatementOptions = {},
): Promise<StateStatementsRead> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const counts = { pages: 0, statements: 0, statementsSkipped: 0 };
  const listings: ListingCheck[] = [];
  const now = ctx.now.toISOString();
  const reportYear = opts.reportYear ?? Number(ctx.today.slice(0, 4));
  const empty = (fault: string, changed = false): StateStatementsRead => ({
    statements: [],
    listings,
    changed,
    counts,
    faults: [fault],
  });

  let positions: readonly ScSeiLegislativePosition[];
  if (opts.positions !== undefined) {
    positions = opts.positions;
  } else {
    const catalog = await streamApiJson(ctx, {
      url: SC_SEI_POSITIONS_URL,
      state: 'SC',
      maxBytes: SC_SEI_MAX_BYTES,
      checkWaitingRoom: true,
    });
    if (catalog.kind === 'refused' || catalog.kind === 'deferred') {
      return empty(catalog.kind);
    }
    if (catalog.kind === 'failed') {
      return empty('listing_failed:sc-ethics-sei');
    }
    counts.pages += 1;
    const selected = selectScLegislativePositions(catalog.json);
    if (selected === null || selected.length === 0) {
      return empty('layout_changed:sc-ethics-sei', true);
    }
    positions = selected;
  }

  const toQuery = opts.changeTest === true ? positions.slice(0, 1) : positions;
  const statements: StateStatementLink[] = [];
  const seenIds = new Set<string>();
  const fingerprints: string[] = [];

  for (const position of toQuery) {
    const res = await streamApiJson(ctx, {
      url: SC_SEI_REPORTS_URL,
      state: 'SC',
      maxBytes: SC_SEI_MAX_BYTES,
      postBody: buildScSeiReportSearchBody(position, reportYear),
      checkWaitingRoom: true,
    });
    // Strict stop-for-the-day guard on any refusal, waiting room, or daily deferral.
    if (res.kind === 'refused' || res.kind === 'deferred') {
      return empty(res.kind);
    }
    if (res.kind === 'failed') {
      return empty('listing_failed:sc-ethics-sei');
    }
    counts.pages += 1;
    const parsed = parseScSeiReports(res.json, {
      defaultYear: reportYear,
      sourceUrl: SC_SEI_REPORTS_URL,
      today: ctx.today,
    });
    if (parsed === null) {
      return empty('layout_changed:sc-ethics-sei', true);
    }
    counts.statementsSkipped += parsed.skipped;
    fingerprints.push(`${position.positionSearch}|${String(reportYear)}|${sha256Hex(res.raw)}`);
    for (const stmt of parsed.statements) {
      if (seenIds.has(stmt.documentId)) continue;
      seenIds.add(stmt.documentId);
      statements.push(stmt);
    }
  }

  const textSha256 = sha256Hex(fingerprints.join('\n'));
  const changed = prior.get(SC_SEI_REPORTS_URL)?.textSha256 !== textSha256;
  listings.push({
    url: SC_SEI_REPORTS_URL,
    etag: null,
    lastModified: null,
    textSha256,
    rawKey: null,
    checkedAt: now,
  });
  counts.statements = statements.length;
  return { statements, listings, changed, counts, faults: [] };
}

// ---- The reader table rows ---------------------------------------------------------------------

const ethicsRow = (
  id: StateEthicsPublisher,
  read: (ctx: RunContext, opts: StateReadOptions) => Promise<StateEthicsRead>,
): StateReaderRow => ({ ethics: { id, read } });

/** New Hampshire: the Legislative Ethics Committee's complaint dispositions; statements are search-only. */
export const NH_READERS: StateReaderRow = ethicsRow('nh-ethics-complaints', readNhComplaints);
/** North Dakota: the Ethics Commission's public complaint resolutions and the Secretary of State's Statements of Interests. */
export const ND_READERS: StateReaderRow = {
  ethics: { id: 'nd-ethics-resolutions', read: readNdResolutions },
  statements: { id: 'nd-sos-soi', read: readNdStatements },
};
/** Arkansas: the Ethics Commission's decisions in contested matters; statements are search-only. */
export const AR_READERS: StateReaderRow = ethicsRow('ar-ethics-decisions', readArDecisions);
/** The District: the Board of Ethics and Government Accountability's orders and negotiated dispositions. */
export const DC_READERS: StateReaderRow = ethicsRow('dc-ethics-orders', readDcOrders);
/** Vermont: the State Ethics Commission's financial disclosure statements; it publishes no orders. */
export const VT_READERS: StateReaderRow = {
  statements: { id: 'vt-ethics-fds', read: readVtStatements },
};
