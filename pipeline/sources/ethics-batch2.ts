// State ethics orders and disclosure statements, second batch (PIPE-records-documents, D-942 O-M):
// South Carolina's resolved complaints, Oklahoma's settlement agreements and Nevada's final opinions
// and panel dismissals as `state_final_order` documents (their text read, each quote grounded by the
// documents stage), and Kentucky's legislators' and members-elect's financial disclosure statements
// as statement links (never fetched). A matter the publisher lists without a final disposition (a
// Nevada referral or deferral) is never listed (D-942). The respondent's and the filer's names are
// kept in memory for matching and never logged or stored here; a respondent's office, title, body,
// committee or county is never read past the parser (D-084).
import { load } from 'cheerio';
import type { RunContext } from '../lib/runner.ts';
import { TITLE_MAX, hostedUrl, readPage, urlPathId } from './house-ethics.ts';
import type {
  ListingCheck,
  ListingEntry,
  ParsedListing,
  RequestOptions,
  SeenDocument,
} from './house-ethics.ts';
import { readScLegislativeStatements } from './ethics-batch3.ts';
import {
  DISPOSITION_MAX,
  STATEMENT_KIND,
  cellText,
  documentText,
  emptyStateCounts,
  nyName,
  oneLine,
  readStatementListing,
} from './states/ny-ethics.ts';
import type {
  StateEthicsDocument,
  StateEthicsPublisher,
  StateEthicsRead,
  StateReadOptions,
  StateReaders,
  StateStatementLink,
  StateStatementOptions,
  StateStatementsRead,
} from './states/ny-ethics.ts';

// ---- Shared ------------------------------------------------------------------------------------

/** One document a listing page shows, with the names it is about. */
export type ListedOrder = {
  names: string[]; // memory only
  title: string;
  url: string | null; // null when the link is not on the publisher's host
  disposition: string;
  publishedOn: string | null;
};

/** What a listing parser found: the final documents, and the rows it read, skipped as open or without a document. */
export type ParsedOrders = {
  documents: ListedOrder[];
  rows: number;
  open: number;
  unknownStatus: number;
  noDocument: number;
};

type OrdersSpec = {
  readonly id: StateEthicsPublisher;
  readonly url: string;
  readonly request: RequestOptions;
  readonly parse: (html: string, pageUrl: string) => ParsedOrders | null;
};

/** The suffixes a printed name may carry after a comma. */
const SUFFIX = /^(?:Jr|Sr|II|III|IV|V)\.?$/iu;

/** A quoted nickname inside a printed name (`Charles "Phillip" Wheeler`). */
const NICKNAME = /\s*["“][^"”]*["”]/gu;

/**
 * Reads one listing page and each listed final document's text (a scan or an unreadable document
 * is skipped and counted). Two listing rows that link the same document are one document naming
 * both. A refusal or a deferral returns nothing: every document of the publisher, or none.
 */
async function readOrders(
  ctx: RunContext,
  spec: OrdersSpec,
  opts: StateReadOptions,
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
  const page = await readPage(ctx, spec.url, prior.get(spec.url), {
    ...spec.request,
    format: 'html',
  });
  if (page.kind === 'refused' || page.kind === 'deferred') {
    return nothing(page.kind);
  }
  if (page.kind === 'failed') {
    return nothing(`listing_failed:${spec.id}`);
  }
  listings.push(page.check);
  const changed = page.changed;
  const parsed = spec.parse(page.body, spec.url);
  if (parsed === null || parsed.rows === 0) {
    return nothing(`layout_changed:${spec.id}`, changed);
  }
  counts.rows += parsed.rows;
  counts.open += parsed.open;
  counts.unknownStatus += parsed.unknownStatus;
  counts.noDocument += parsed.noDocument;
  const byUrl = new Map<string, ListedOrder>();
  for (const listed of parsed.documents) {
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
    const listedDocument: StateEthicsDocument = {
      publisher: spec.id,
      documentId: urlPathId(url),
      kind: 'state_final_order',
      title: listed.title.slice(0, TITLE_MAX),
      publishedOn: listed.publishedOn,
      documentUrl: url,
      sourceUrl: spec.url,
      textSha256: null,
      disposition: listed.disposition.slice(0, DISPOSITION_MAX),
      namedPersons: listed.names,
    };
    if (opts.readText !== undefined && !opts.readText(listedDocument)) {
      counts.textNotRead += 1;
      documents.push(listedDocument);
      continue;
    }
    const text = await documentText(
      ctx,
      url,
      { known: opts.known?.get(url), request: spec.request },
      counts,
    );
    if ('stop' in text) {
      return nothing(text.stop, changed);
    }
    if ('skip' in text) {
      continue;
    }
    seen.push({ entryUrl: spec.url, documentUrl: url, textSha256: text.sha });
    documents.push({ ...listedDocument, textSha256: text.sha });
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

/** A name read as given names then family name, its quoted nickname dropped. */
function givenFirst(printed: string): string {
  return nyName(oneLine(printed).replace(NICKNAME, ' '));
}

// ---- South Carolina ----------------------------------------------------------------------------

export const SC_HOSTS: readonly string[] = ['ethics.sc.gov'];
export const SC_RESOLVED_URL = 'https://ethics.sc.gov/complaints/complaints-resolved-archive';

/** The heading the State Ethics Commission lists every respondent's matters under. */
export const SC_DISPOSITION = 'Complaints Resolved';

/**
 * The resolved complaints archive: one table cell holding, per respondent, a paragraph with the
 * name in bold (`LAST, FIRST M.`) and a paragraph of case numbers, each linked to the case's public
 * documents for cases filed from 2020. A respondent printed without a comma is an organisation (a
 * party, a committee, a company) and is not read. A case printed without a link has no published
 * document and is counted. Null when the page holds no such respondents (a changed layout).
 */
export function parseScResolved(html: string, pageUrl: string): ParsedOrders | null {
  const $ = load(html);
  const out: ParsedOrders = { documents: [], rows: 0, open: 0, unknownStatus: 0, noDocument: 0 };
  let name: string | null = null;
  let linked = false;
  const close = (): void => {
    if (name !== null && !linked) out.noDocument += 1;
  };
  for (const p of $('table td p').toArray()) {
    const para = $(p);
    const links = para.find('a[href]').toArray();
    if (para.find('strong').length > 0 && links.length === 0) {
      close();
      const printed = cellText(para);
      name = printed.includes(',') ? givenFirst(printed) : null;
      linked = false;
      if (name !== null && name !== '') out.rows += 1;
      else name = null;
      continue;
    }
    if (name === null) {
      continue;
    }
    for (const a of links) {
      const title = oneLine($(a).text());
      if (title === '') continue;
      linked = true;
      out.documents.push({
        names: [name],
        title,
        url: hostedUrl($(a).attr('href'), pageUrl, SC_HOSTS),
        disposition: SC_DISPOSITION,
        publishedOn: null,
      });
    }
  }
  close();
  return out.rows === 0 ? null : out;
}

const SC_CRAWL: RequestOptions = { class: 'crawl', state: 'SC' };

/** South Carolina's resolved complaints with a linked public document. */
export function readScOrders(
  ctx: RunContext,
  opts: StateReadOptions = {},
): Promise<StateEthicsRead> {
  return readOrders(
    ctx,
    { id: 'sc-ethics-orders', url: SC_RESOLVED_URL, request: SC_CRAWL, parse: parseScResolved },
    opts,
  );
}

// ---- Oklahoma ----------------------------------------------------------------------------------

export const OK_HOSTS: readonly string[] = ['oklahoma.gov'];
export const OK_ENFORCEMENT_URL = 'https://oklahoma.gov/ethics/resources/enforcement.html';

/** The section of the enforcement page that lists settlement agreements, by year. */
export const OK_SETTLEMENTS_HEADING = 'Settlement Agreements';
/** The title and disposition of every document the settlement agreements section lists. */
export const OK_SETTLEMENT_TITLE = 'Settlement Agreement';

/** The caption's respondents follow `In re` or `In the Matter of`. */
const OK_CAPTION = /\bIn\s+(?:re\b\.?|the\s+Matt?er\s+of\b)\s*(.+)$/iu;

/** A part of a caption that names an organisation, a committee or a role, never a person. */
const OK_NOT_PERSON =
  /\b(?:PAC|LLC|Inc|Association|Committee|Commission|Party|Friends|Corporation|Company|Council|Coalition|Club|Foundation|Fund|Union|Action|Citizens|Conservatives|Oklahoma|Oklahomans|House|Senate|Senatorial|Campaign|Political|Republican|Democratic|County|City|District|State|Board|Department|University|School|Schools|Treasurer|Chair|Candidate|Individually|Former|Elect|Again)\b/iu;

/** A word of a person's name: a capitalised word, an initial or a suffix. */
const NAME_TOKEN = /^(?:[A-Z][A-Za-z'’-]*[a-z][A-Za-z'’-]*|[A-Z]\.?|(?:Jr|Sr|II|III|IV|V)\.?)$/u;

/**
 * The people a settlement caption names, as given names then family name: the caption after `In re`
 * or `In the Matter of`, cut at commas, semicolons, `and`, `&` and ` - `, each part kept only when it
 * is two to five name words and names no organisation, committee or role (D-084: the roles are
 * never kept).
 */
export function okNames(caption: string): string[] {
  const match = OK_CAPTION.exec(oneLine(caption));
  if (match === null) {
    return [];
  }
  const names: string[] = [];
  for (const raw of (match[1] ?? '').split(/,|;|\s+-\s+|\s&\s|\band\b/u)) {
    const part = oneLine(raw.replace(NICKNAME, ' ').replace(/^[.\s]+/u, ''));
    const tokens = part.split(' ').filter((token) => token !== '');
    const last = tokens.at(-1) ?? '';
    // A sentence's full stop after the family name is not part of it; an initial's or a suffix's is.
    if (last.length > 2 && last.endsWith('.') && !SUFFIX.test(last)) {
      tokens[tokens.length - 1] = last.slice(0, -1);
    }
    const words = tokens.filter((token) => !SUFFIX.test(token));
    if (
      words.length < 2 ||
      tokens.length > 5 ||
      /\d/u.test(part) ||
      OK_NOT_PERSON.test(part) ||
      !tokens.every((token) => NAME_TOKEN.test(token))
    ) {
      continue;
    }
    const name = tokens.join(' ');
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * The enforcement page's settlement agreements: every link of the accordion that follows the
 * `Settlement Agreements` heading, until the next heading. The public notices and statements above
 * it name no person in the listing and announce matters at any stage, so they are not read. A
 * caption that names no person is counted without a document. Null when the section is missing.
 */
export function parseOkSettlements(html: string, pageUrl: string): ParsedOrders | null {
  const $ = load(html);
  const out: ParsedOrders = { documents: [], rows: 0, open: 0, unknownStatus: 0, noDocument: 0 };
  let inSection = false;
  let found = false;
  for (const element of $('h2, .cmp-accordion__panel a[href]').toArray()) {
    const node = $(element);
    if (element.tagName === 'h2') {
      inSection = oneLine(node.text()) === OK_SETTLEMENTS_HEADING;
      found ||= inSection;
      continue;
    }
    if (!inSection) continue;
    const caption = oneLine(node.text());
    if (caption === '') continue;
    out.rows += 1;
    const names = okNames(caption);
    if (names.length === 0) {
      out.noDocument += 1;
      continue;
    }
    out.documents.push({
      names,
      title: OK_SETTLEMENT_TITLE,
      url: hostedUrl(node.attr('href'), pageUrl, OK_HOSTS),
      disposition: OK_SETTLEMENT_TITLE,
      publishedOn: null,
    });
  }
  return found ? out : null;
}

const OK_CRAWL: RequestOptions = { class: 'crawl', state: 'OK' };

/** Oklahoma's settlement agreements, every year the page lists. */
export function readOkOrders(
  ctx: RunContext,
  opts: StateReadOptions = {},
): Promise<StateEthicsRead> {
  return readOrders(
    ctx,
    {
      id: 'ok-ethics-settlements',
      url: OK_ENFORCEMENT_URL,
      request: OK_CRAWL,
      parse: parseOkSettlements,
    },
    opts,
  );
}

// ---- Nevada ------------------------------------------------------------------------------------

export const NV_HOSTS: readonly string[] = ['www.ethics.nv.gov'];
export const NV_OPINIONS_URL = 'https://www.ethics.nv.gov/opinions/';

/** The accordion of complaint cases on the opinions page (its advisory opinions are not read). */
export const NV_COMPLAINTS_HEADING = 'Recent Ethics Complaint Cases';

/** The sections whose documents are a complaint's published final disposition. */
export const NV_FINAL_SECTION =
  /^(?:Commission\s+Final\s+Opinions?|Panel\s+Determinations?\s*-\s*Dismissals?)$/iu;
/** The sections whose matters are not yet decided: a referral for an opinion, or a deferral. */
export const NV_OPEN_SECTION = /^Panel\s+Determinations?\s*-\s*(?:Referral|Deferral)\b/iu;

/** A complaint caption: `In re <name>, Comm'n Op. No. ... (<office>)`. */
const NV_CAPTION = /^In\s+re\s+([^,]+),/iu;

/** A caption's respondent, or null when it names none (`Public Officer`, `Public Employee`). */
export function nvName(caption: string): string | null {
  const name = oneLine(NV_CAPTION.exec(oneLine(caption))?.[1] ?? '').replace(NICKNAME, ' ');
  const clean = oneLine(name);
  return clean === '' || /^Public\s+(?:Officer|Employee)$/iu.test(clean) ? null : clean;
}

/** A caption without its closing parenthesis, which names the respondent's office (D-084). */
export function nvTitle(caption: string): string {
  return oneLine(oneLine(caption).replace(/\s*\([^()]*\)\s*$/u, ''));
}

/**
 * The complaint cases accordion: per section, its title and its linked documents. A final
 * section's documents are listed with the section's title as their disposition; an open section's
 * are counted as open; a section the reader does not know is counted. Null when the accordion is
 * missing (a changed layout).
 */
export function parseNvOpinions(html: string, pageUrl: string): ParsedOrders | null {
  const $ = load(html);
  const block = $('.accordion-block')
    .toArray()
    .find((element) => oneLine($(element).find('h2').first().text()) === NV_COMPLAINTS_HEADING);
  if (block === undefined) {
    return null;
  }
  const out: ParsedOrders = { documents: [], rows: 0, open: 0, unknownStatus: 0, noDocument: 0 };
  for (const item of $(block).find('[data-accordion-trigger]').toArray()) {
    const section = oneLine($(item).find('.title-subsection').first().text());
    const content = $(item).parent().find('[data-accordion-content]').first();
    for (const a of content.find('a[href]').toArray()) {
      const caption = oneLine($(a).text());
      if (caption === '') continue;
      out.rows += 1;
      if (NV_OPEN_SECTION.test(section)) {
        out.open += 1;
        continue;
      }
      if (!NV_FINAL_SECTION.test(section)) {
        out.unknownStatus += 1;
        continue;
      }
      const name = nvName(caption);
      if (name === null) {
        out.noDocument += 1;
        continue;
      }
      out.documents.push({
        names: [name],
        title: nvTitle(caption),
        url: hostedUrl($(a).attr('href'), pageUrl, NV_HOSTS),
        disposition: section,
        publishedOn: null,
      });
    }
  }
  return out;
}

const NV_CRAWL: RequestOptions = { class: 'crawl', state: 'NV' };

/** Nevada's recent complaint cases with a published final opinion or a panel dismissal. */
export function readNvOrders(
  ctx: RunContext,
  opts: StateReadOptions = {},
): Promise<StateEthicsRead> {
  return readOrders(
    ctx,
    { id: 'nv-ethics-opinions', url: NV_OPINIONS_URL, request: NV_CRAWL, parse: parseNvOpinions },
    opts,
  );
}

// ---- Kentucky ----------------------------------------------------------------------------------

export const KY_HOSTS: readonly string[] = ['klec.ky.gov'];
export const KY_STATEMENTS_URL =
  'https://klec.ky.gov/Reports/Pages/Legislators-and-Candidates.aspx';

/** The title of every statement the page lists (it calls them Financial Disclosure Statements). */
export const KY_STATEMENT_TITLE = 'Financial Disclosure Statement';

/** The statements' folders: the current Members' and the candidates' and members-elect's. */
const KY_STATEMENT_PATH = /^\/Reports\/(?:Disclosure|Candidates)\/[^/]+\.pdf$/iu;

/** A filer's name as the page prints it, as given names then family name, its nickname dropped. */
export function kyName(printed: string): string {
  return givenFirst(printed);
}

/**
 * The page's statement links: each Senator's and Representative's current statement and each
 * candidate's or member-elect's, with the filer's name as the link prints it. The statements cover
 * the prior calendar year with no year printed per row, so the year is not known. The PDFs are
 * never requested (D-942).
 */
export function parseKyStatements(
  html: string,
  pageUrl: string,
): ParsedListing & { statements: Omit<StateStatementLink, 'sourceUrl'>[]; skipped: number } {
  const $ = load(html);
  const statements: Omit<StateStatementLink, 'sourceUrl'>[] = [];
  const entries: ListingEntry[] = [];
  let skipped = 0;
  for (const a of $('a[href]').toArray()) {
    const url = hostedUrl($(a).attr('href'), pageUrl, KY_HOSTS);
    if (url === null || !KY_STATEMENT_PATH.test(new URL(url).pathname)) {
      continue;
    }
    const name = kyName($(a).text());
    if (name === '') {
      skipped += 1;
      continue;
    }
    entries.push({ title: KY_STATEMENT_TITLE, url, date: null });
    statements.push({
      publisher: 'ky-klec-fds',
      kind: STATEMENT_KIND,
      documentId: urlPathId(url),
      filerName: name,
      title: KY_STATEMENT_TITLE,
      year: null,
      filedOn: null,
      documentUrl: url,
    });
  }
  return { entries, next: null, statements, skipped };
}

const KY_CRAWL: RequestOptions = { class: 'crawl', state: 'KY' };

/** Kentucky's statement listing: one page. */
export function readKyStatements(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  return readStatementListing(
    ctx,
    {
      id: 'ky-klec-fds',
      url: KY_STATEMENTS_URL,
      request: KY_CRAWL,
      parse: parseKyStatements,
      changeTestPages: 1,
    },
    opts,
  );
}

// ---- The reader table's rows -------------------------------------------------------------------

/** South Carolina: resolved ethics orders and legislative Statements of Economic Interests. */
export const SC_READERS: StateReaders = {
  ethics: { id: 'sc-ethics-orders', read: readScOrders },
  statements: { id: 'sc-ethics-sei', read: readScLegislativeStatements },
};

/** Oklahoma: orders only (its statements are in a filing application). */
export const OK_READERS: Partial<StateReaders> = {
  ethics: { id: 'ok-ethics-settlements', read: readOkOrders },
};

/** Nevada: orders only (the Secretary of State's statements host refuses automated reads). */
export const NV_READERS: Partial<StateReaders> = {
  ethics: { id: 'nv-ethics-opinions', read: readNvOrders },
};

/** Kentucky: statements only (legislative ethics determinations are not published as a list). */
export const KY_READERS: Partial<StateReaders> = {
  statements: { id: 'ky-klec-fds', read: readKyStatements },
};
