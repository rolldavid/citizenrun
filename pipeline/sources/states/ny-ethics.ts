// New York Commission on Ethics and Lobbying in Government (PIPE-records-documents, D-942 O-M): the
// enforcement actions listing, each action with a published final disposition read from its page as
// `state_final_order` documents (the settlement agreement, decision or order, its text read), and the
// listing of elected officials' financial disclosure statements as statement links (never fetched).
// An action whose status is not a final disposition is never listed (D-942). The respondent's and the
// filer's names are kept in memory for matching and never logged or stored here; no settlement
// amount, penalty, agency or allegation is read past the parser. This file also holds the shapes the
// other state readers share.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { StatementSeat } from '../../records/documents-match.ts';
import {
  TITLE_MAX,
  hasStoredText,
  hostedUrl,
  readDocument,
  readPage,
  urlPathId,
  walkListings,
} from '../house-ethics.ts';
import type {
  EthicsDocument,
  ListingCheck,
  ListingEntry,
  ListingSpec,
  ParsedListing,
  RequestOptions,
  SeenDocument,
} from '../house-ethics.ts';

export type { ListingCheck, SeenDocument } from '../house-ethics.ts';

// ---- Shapes the state readers share ------------------------------------------------------------

export type StateEthicsPublisher =
  | 'ny-ethics-enforcement'
  | 'wv-ethics-decisions'
  | 'sc-ethics-orders'
  | 'ok-ethics-settlements'
  | 'nv-ethics-opinions'
  | 'nh-ethics-complaints'
  | 'nd-ethics-resolutions'
  | 'ar-ethics-decisions'
  | 'dc-ethics-orders'
  | 'tx-scjc-sanctions'
  | 'ca-cjp-decisions'
  | 'tx-ethics-orders'
  | 'fl-ethics-orders'
  | 'ga-ethics-orders'
  | 'il-ethics-decisions'
  | 'mn-ethics-enforcement'
  | 'ct-ethics-enforcement';
export type StateStatementPublisher =
  | 'ny-ethics-fds'
  | 'wv-ethics-fds'
  | 'ky-klec-fds'
  | 'vt-ethics-fds'
  | 'nd-sos-soi'
  | 'sc-ethics-sei'
  | 'nj-dca-fds'
  | 'nj-doe-school-ethics'
  | 'ca-fppc-form700'
  | 'fl-ethics-sei'
  | 'oh-ethics-fds'
  | 'pa-ethics-sfi'
  | 'ma-ethics-sfi'
  | 'nj-elec-pfds'
  | 'va-coia-sei';

/** A state's published final disposition about a named person, as EthicsDocument is for Congress. */
export type StateEthicsDocument = Omit<EthicsDocument, 'publisher'> & {
  publisher: StateEthicsPublisher;
};

/** A financial disclosure statement as a link with the listing's facts (never fetched, D-942). */
export type StateStatementLink = {
  publisher: StateStatementPublisher;
  kind: 'statement_of_economic_interest';
  documentId: string; // the source's own id of the statement
  filerName: string; // memory only
  seats?: readonly StatementSeat[]; // structured seat/office descriptors (memory only)
  title: string; // the statement as the listing names it, verbatim
  year: number | null;
  filedOn: string | null;
  documentUrl: string;
  sourceUrl: string; // the listing page the link was read from
};

export type StateEthicsCounts = {
  /** Listing rows read. */
  rows: number;
  /** Rows whose matter is still open (no published final disposition): skipped. */
  open: number;
  /** Rows with a status the reader does not know: skipped. */
  unknownStatus: number;
  /** Final rows with no disposition document. */
  noDocument: number;
  /** Links to a host other than the publisher's own: skipped. */
  offHost: number;
  fetched: number;
  reused: number;
  scanned: number;
  unreadable: number;
  /** Documents listed without their text, at the caller's choice. */
  textNotRead: number;
};

export type StateEthicsRead = {
  documents: StateEthicsDocument[];
  listings: ListingCheck[];
  seen: SeenDocument[];
  changed: boolean;
  counts: StateEthicsCounts;
  /** `refused`, `deferred`, `listing_failed:<id>`, `layout_changed:<id>`, `documents_unreadable`. */
  faults: string[];
};

export type StateStatementsRead = {
  statements: StateStatementLink[];
  listings: ListingCheck[];
  changed: boolean;
  counts: { pages: number; statements: number; statementsSkipped: number };
  faults: string[];
};

export type StateReadOptions = {
  readonly prior?: readonly ListingCheck[];
  /** Documents read on an earlier run, by document URL: their text is read from the text cache. */
  readonly known?: ReadonlyMap<string, SeenDocument>;
  /** Whether a final document's text is read; all are read when absent. */
  readonly readText?: (document: StateEthicsDocument) => boolean;
  /** The daily change test: only the pages that show a new document are read, and no document's text. */
  readonly changeTest?: boolean;
};

export type StateStatementOptions = {
  readonly prior?: readonly ListingCheck[];
  /** The daily change test: only the pages that show a new statement are read. */
  readonly changeTest?: boolean;
};

export type StateEthicsReader = {
  readonly id: StateEthicsPublisher;
  readonly read: (ctx: RunContext, opts: StateReadOptions) => Promise<StateEthicsRead>;
};

export type StateStatementReader = {
  readonly id: StateStatementPublisher;
  readonly read: (ctx: RunContext, opts: StateStatementOptions) => Promise<StateStatementsRead>;
};

/**
 * One state's readers, each under the source id its change-test state is kept by: its final orders,
 * and its statements where the state publishes a listing of them.
 */
export type StateReaders = {
  readonly ethics: StateEthicsReader;
  readonly statements?: StateStatementReader;
};

/** A row of the state reader table: a state may publish only final orders, or only statements. */
export type StateReaderRow = {
  readonly ethics?: StateEthicsReader;
  readonly statements?: StateStatementReader;
  /** Additional statement readers when a state publishes more than one disclosure index. */
  readonly extraStatements?: readonly StateStatementReader[];
  /** The state's judicial conduct commission's final orders, each read as an ethics reader is. */
  readonly judicial?: readonly StateEthicsReader[];
};

export function emptyStateCounts(): StateEthicsCounts {
  return {
    rows: 0,
    open: 0,
    unknownStatus: 0,
    noDocument: 0,
    offHost: 0,
    fetched: 0,
    reused: 0,
    scanned: 0,
    unreadable: 0,
    textNotRead: 0,
  };
}

/** Text on one line: every run of white space (a non-breaking or zero-width space included) is one space. */
export function oneLine(text: string): string {
  return text
    .replace(/[\u{200B}-\u{200D}\u{FEFF}]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .normalize('NFC');
}

/** A cell's text with its line breaks read as spaces. */
export function cellText($cell: ReturnType<ReturnType<typeof load>>): string {
  const clone = $cell.clone();
  clone.find('br').replaceWith(' ');
  return oneLine(clone.text());
}

export const STATEMENT_KIND = 'statement_of_economic_interest' as const;
export const STATEMENT_MAX_PAGES = 600;
export const DISPOSITION_MAX = 200;

/** Reads one document's text, or reuses a known one; `stop` ends the publisher's read. */
export async function documentText(
  ctx: RunContext,
  documentUrl: string,
  opts: { readonly known: SeenDocument | undefined; readonly request: RequestOptions },
  counts: StateEthicsCounts,
): Promise<{ sha: string } | { skip: true } | { stop: 'refused' | 'deferred' }> {
  if (opts.known !== undefined && (await hasStoredText(ctx, opts.known.textSha256))) {
    counts.reused += 1;
    return { sha: opts.known.textSha256 };
  }
  const read = await readDocument(ctx, documentUrl, opts.request);
  if (read.kind === 'refused' || read.kind === 'deferred') {
    return { stop: read.kind };
  }
  if (read.kind === 'scan') {
    counts.scanned += 1;
    return { skip: true };
  }
  if (read.kind === 'unreadable') {
    counts.unreadable += 1;
    return { skip: true };
  }
  counts.fetched += 1;
  return { sha: read.textSha256 };
}

// ---- New York ----------------------------------------------------------------------------------

export const NY_HOSTS: readonly string[] = ['ethics.ny.gov'];
export const NY_ENFORCEMENT_URL = 'https://ethics.ny.gov/enforcement-actions';
export const NY_STATEMENTS_URL =
  'https://ethics.ny.gov/financial-disclosure-statements-elected-officials';

/**
 * The statuses of the enforcement actions listing that are a published final disposition, as the
 * listing spells them (white space read as one space). A Substantial Basis Investigation Report is a
 * referral that awaits a decision and is skipped as open; a status this list does not know is
 * skipped.
 */
export const NY_FINAL_STATUSES: ReadonlySet<string> = new Set([
  'Civil Assessment',
  'Closed',
  'Decision',
  'Decision and Civil Assessment',
  'Decision and Order',
  'FDS Filed',
  "Legislative Ethics Commission's Disposition and Notice of Civil Assessment",
  'Settled',
]);

/** The statuses of a matter not yet decided: skipped and counted as open. */
export const NY_OPEN_STATUSES: ReadonlySet<string> = new Set([
  'Substantial Basis Investigation Report',
]);

/** An action page's attachments that are not the disposition itself: exhibits and their index. */
const NY_EXHIBIT = /^Tab\s+[A-Z0-9]+\b|\bIndex\s+to\s+Cited\s+Documents\b|^Exhibit\b/iu;

/** The office words a listing prints before a name. */
const NY_NAME_PREFIX =
  /^(?:(?:Former|Fmr\.?)\s+)?(?:Assembly\s*(?:member|man|woman)|State\s+Senator|Senator|Lieutenant\s+Governor|Governor|Attorney\s+General|Comptroller)\s+/iu;

const NAME_SUFFIX = /^(Jr|Sr|II|III|IV|V)\.?$/iu;

/** A name as the listings print it, as given names then family name: `Last, Jr., First M.` reads `First M. Last Jr.`. */
export function nyName(printed: string): string {
  let name = oneLine(printed)
    .replace(/\s*\bFDS\s*\(\d{4}\)\s*$/u, '')
    .replace(/^\d{4}\s+/u, '');
  name = name.replace(NY_NAME_PREFIX, '');
  if (!name.includes(',')) {
    return name;
  }
  const parts = name
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  const [family, ...rest] = parts;
  const suffixes = rest.filter((part) => NAME_SUFFIX.test(part));
  const given = rest.filter((part) => !NAME_SUFFIX.test(part));
  return oneLine([...given, family ?? '', ...suffixes].join(' '));
}

/** A listing row of the enforcement actions table, with the columns read and nothing else. */
export type NyActionRow = {
  name: string; // memory only
  itemUrl: string | null; // null when the link is not on the Commission's host
  status: string;
  postedOn: string | null;
};

function isoDate(text: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text.trim());
  if (match === null) {
    return null;
  }
  const at = new Date(`${text.trim()}T00:00:00.000Z`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

/**
 * The enforcement actions table: Name (a link to the action's page), Status and Date Posted. The
 * agency, the allegation, the report and the settlement amount columns are never read. Null when the
 * page holds no table with those headings (a changed layout).
 */
export function parseNyActions(html: string, pageUrl: string): NyActionRow[] | null {
  const $ = load(html);
  for (const table of $('table').toArray()) {
    const headings = $(table)
      .find('thead th')
      .toArray()
      .map((th) => oneLine($(th).text()));
    const nameAt = headings.indexOf('Name');
    const statusAt = headings.indexOf('Status');
    const postedAt = headings.indexOf('Date Posted');
    if (nameAt < 0 || statusAt < 0 || postedAt < 0) {
      continue;
    }
    const rows: NyActionRow[] = [];
    $(table)
      .find('tbody tr')
      .each((_, tr) => {
        const cells = $(tr).find('td');
        const link = cells.eq(nameAt).find('a').first();
        const name = oneLine(link.text() || cells.eq(nameAt).text());
        if (name === '') {
          return;
        }
        rows.push({
          name,
          itemUrl: hostedUrl(link.attr('href'), pageUrl, NY_HOSTS),
          status: cellText(cells.eq(statusAt)),
          postedOn: isoDate(oneLine(cells.eq(postedAt).text())),
        });
      });
    return rows;
  }
  return null;
}

/** An action page's attached documents, as the page lists them: title and link. */
export function parseNyActionPage(
  html: string,
  pageUrl: string,
): { documents: { title: string; url: string | null }[] } {
  const $ = load(html);
  const documents: { title: string; url: string | null }[] = [];
  const seen = new Set<string>();
  $('h3.doc-title a, .doc-title a').each((_, a) => {
    const title = oneLine($(a).text()).slice(0, TITLE_MAX);
    const href = $(a).attr('href');
    const key = `${title}\u0000${href ?? ''}`;
    if (title === '' || NY_EXHIBIT.test(title) || seen.has(key)) {
      return;
    }
    seen.add(key);
    documents.push({ title, url: hostedUrl(href, pageUrl, NY_HOSTS) });
  });
  return { documents };
}

const CRAWL: RequestOptions = { class: 'crawl', state: 'NY' };

/**
 * The actions with a published final disposition, each attached disposition document read for its
 * text (a scan or an unreadable document is skipped and counted). A refusal or a deferral returns
 * nothing: every document of the publisher, or none.
 */
export async function readNyEnforcement(
  ctx: RunContext,
  opts: StateReadOptions = {},
): Promise<StateEthicsRead> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const counts = emptyStateCounts();
  const listings: ListingCheck[] = [];
  const nothing = (fault: string, changed = false): StateEthicsRead => ({
    documents: [],
    listings,
    seen: [],
    changed,
    counts,
    faults: [fault],
  });
  const page = await readPage(ctx, NY_ENFORCEMENT_URL, prior.get(NY_ENFORCEMENT_URL), {
    ...CRAWL,
    format: 'html',
  });
  if (page.kind === 'refused' || page.kind === 'deferred') {
    return nothing(page.kind);
  }
  if (page.kind === 'failed') {
    return nothing('listing_failed:ny-ethics-enforcement');
  }
  listings.push(page.check);
  const changed = page.changed;
  const rows = parseNyActions(page.body, NY_ENFORCEMENT_URL);
  if (rows === null || rows.length === 0) {
    return nothing('layout_changed:ny-ethics-enforcement', changed);
  }
  const documents: StateEthicsDocument[] = [];
  const seen: SeenDocument[] = [];
  const done = new Set<string>();
  for (const row of rows) {
    counts.rows += 1;
    if (NY_OPEN_STATUSES.has(row.status)) {
      counts.open += 1;
      continue;
    }
    if (!NY_FINAL_STATUSES.has(row.status)) {
      counts.unknownStatus += 1;
      continue;
    }
    if (row.itemUrl === null) {
      counts.offHost += 1;
      continue;
    }
    const base = {
      publisher: 'ny-ethics-enforcement' as const,
      kind: 'state_final_order' as const,
      publishedOn: row.postedOn,
      sourceUrl: row.itemUrl,
      disposition: row.status.slice(0, DISPOSITION_MAX),
      namedPersons: [nyName(row.name)],
    };
    const probe: StateEthicsDocument = {
      ...base,
      documentId: urlPathId(row.itemUrl),
      title: row.status.slice(0, TITLE_MAX),
      documentUrl: row.itemUrl,
      textSha256: null,
    };
    if (opts.readText !== undefined && !opts.readText(probe)) {
      counts.textNotRead += 1;
      documents.push(probe);
      continue;
    }
    const item = await readPage(ctx, row.itemUrl, prior.get(row.itemUrl), {
      ...CRAWL,
      format: 'html',
    });
    if (item.kind === 'refused' || item.kind === 'deferred') {
      return nothing(item.kind, changed);
    }
    if (item.kind === 'failed') {
      counts.unreadable += 1;
      continue;
    }
    listings.push(item.check);
    const attached = parseNyActionPage(item.body, row.itemUrl).documents;
    for (const attachment of attached) {
      if (attachment.url === null) {
        counts.offHost += 1;
        continue;
      }
      if (done.has(attachment.url)) {
        continue;
      }
      done.add(attachment.url);
      const text = await documentText(
        ctx,
        attachment.url,
        { known: opts.known?.get(attachment.url), request: CRAWL },
        counts,
      );
      if ('stop' in text) {
        return nothing(text.stop, changed);
      }
      if ('skip' in text) {
        continue;
      }
      seen.push({ entryUrl: row.itemUrl, documentUrl: attachment.url, textSha256: text.sha });
      documents.push({
        ...base,
        documentId: urlPathId(attachment.url),
        title: attachment.title,
        documentUrl: attachment.url,
        textSha256: text.sha,
      });
    }
    if (attached.length === 0) {
      counts.noDocument += 1;
    }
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

/** One page of the statements listing: each item's id, link, name, year and title. */
export function parseNyStatements(
  html: string,
  pageUrl: string,
): ParsedListing & { statements: Omit<StateStatementLink, 'sourceUrl'>[]; skipped: number } {
  const $ = load(html);
  const statements: Omit<StateStatementLink, 'sourceUrl'>[] = [];
  const entries: ListingEntry[] = [];
  let skipped = 0;
  $('.views-row').each((_, row) => {
    const article = $(row).find('article').first();
    const link = $(row).find('.webny-teaser-title a').first();
    const url = hostedUrl(link.attr('href'), pageUrl, NY_HOSTS);
    const id = article.attr('data-history-node-id') ?? '';
    const printed = oneLine(link.text());
    const title = oneLine($(row).find('.description').first().text()).slice(0, TITLE_MAX);
    if (url === null || !/^\d{1,20}$/u.test(id) || printed === '' || title === '') {
      skipped += 1;
      return;
    }
    const terms = oneLine($(row).find('.webny-teaser-filter-terms').first().text());
    const yearText = /\b(19|20)\d{2}\b/u.exec(terms)?.[0] ?? /\b(19|20)\d{2}\b/u.exec(title)?.[0];
    entries.push({ title, url, date: null });
    statements.push({
      publisher: 'ny-ethics-fds',
      kind: STATEMENT_KIND,
      documentId: id,
      filerName: nyName(printed),
      title,
      year: yearText === undefined ? null : Number(yearText),
      filedOn: null,
      documentUrl: url,
    });
  });
  const next = $('a[rel="next"]').first().attr('href') ?? $('link[rel="next"]').attr('href');
  return { entries, next: hostedUrl(next, pageUrl, NY_HOSTS), statements, skipped };
}

/**
 * Walks a statements listing through its `next` links; each page's statements carry that page as
 * their source. The change test reads only `changeTestPages` pages.
 */
export async function readStatementListing(
  ctx: RunContext,
  spec: {
    readonly id: StateStatementPublisher;
    readonly url: string;
    readonly request: RequestOptions;
    readonly parse: (
      html: string,
      pageUrl: string,
    ) => ParsedListing & { statements: Omit<StateStatementLink, 'sourceUrl'>[]; skipped: number };
    readonly changeTestPages: number | null;
  },
  opts: StateStatementOptions,
): Promise<StateStatementsRead> {
  const counts = { pages: 0, statements: 0, statementsSkipped: 0 };
  const byPage = new Map<string, Omit<StateStatementLink, 'sourceUrl'>[]>();
  const listing: ListingSpec = {
    id: spec.id,
    url: spec.url,
    kind: 'state_final_order',
    parse: (html, pageUrl) => {
      const parsed = spec.parse(html, pageUrl);
      byPage.set(pageUrl, parsed.statements);
      counts.statementsSkipped += parsed.skipped;
      return parsed;
    },
  };
  const limit = opts.changeTest === true ? spec.changeTestPages : null;
  const limited = limit !== null;
  const walk = await walkListings(ctx, [listing], {
    ...spec.request,
    ...(opts.prior === undefined ? {} : { prior: opts.prior }),
    maxPages: limit ?? STATEMENT_MAX_PAGES,
  });
  counts.pages = walk.checks.length;
  if (walk.stop !== null) {
    return {
      statements: [],
      listings: walk.checks,
      changed: walk.changed,
      counts,
      faults: [walk.stop, ...walk.faults],
    };
  }
  const statements: StateStatementLink[] = [];
  const ids = new Set<string>();
  for (const [pageUrl, found] of byPage) {
    for (const statement of found) {
      if (ids.has(statement.documentId)) {
        continue;
      }
      ids.add(statement.documentId);
      statements.push({ ...statement, sourceUrl: pageUrl });
    }
  }
  counts.statements = statements.length;
  return {
    statements,
    listings: walk.checks,
    changed: walk.changed,
    counts,
    faults: limited ? walk.faults.filter((f) => !f.startsWith('page_limit:')) : walk.faults,
  };
}

/** The statements listing of New York's elected officials, newest filing year first. */
export function readNyStatements(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  return readStatementListing(
    ctx,
    {
      id: 'ny-ethics-fds',
      url: NY_STATEMENTS_URL,
      request: CRAWL,
      parse: parseNyStatements,
      // The listing is ordered by filing year, newest first: a new statement shows on page 1.
      changeTestPages: 1,
    },
    opts,
  );
}

/** New York's readers, registered in the documents stage's state reader table. */
export const NY_READERS = {
  ethics: { id: 'ny-ethics-enforcement', read: readNyEnforcement },
  statements: { id: 'ny-ethics-fds', read: readNyStatements },
} satisfies StateReaders;
