// West Virginia Ethics Commission (PIPE-records-documents, D-942 O-M): the complaint matters' final
// decisions and conciliation agreements as `state_final_order` documents (their text read), from the
// final decisions page and the conciliation agreements page, and the financial disclosure statement
// listing as statement links (never fetched). A matter with only a statement of charges, a probable
// cause order or a notice of hearing is open and never listed (D-942). The respondent's and the
// filer's names are kept in memory for matching and never logged or stored here; the respondent's
// title and body, the filer's county and office are never read past the parser.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { TITLE_MAX, hostedUrl, readPage } from '../house-ethics.ts';
import type {
  ListingCheck,
  ListingEntry,
  ParsedListing,
  RequestOptions,
  SeenDocument,
} from '../house-ethics.ts';
import {
  DISPOSITION_MAX,
  STATEMENT_KIND,
  cellText,
  documentText,
  emptyStateCounts,
  oneLine,
  readStatementListing,
} from './ny-ethics.ts';
import type {
  StateEthicsDocument,
  StateEthicsRead,
  StateReadOptions,
  StateReaders,
  StateStatementLink,
  StateStatementOptions,
  StateStatementsRead,
} from './ny-ethics.ts';

export const WV_HOSTS: readonly string[] = ['ethics.wv.gov'];
export const WV_DECISIONS_URL =
  'https://ethics.wv.gov/complaints/final-decisions-statements-charges-and-notices-hearings';
export const WV_AGREEMENTS_URL = 'https://ethics.wv.gov/complaints/conciliation-agreements';
export const WV_STATEMENTS_URL = 'https://ethics.wv.gov/financial-disclosure-search';

/** The title the conciliation agreements page gives every document it lists. */
export const WV_AGREEMENT_TITLE = 'Conciliation Agreement';

/**
 * A document that is a matter's published disposition, by the link text the decisions page prints.
 * A statement of charges, a probable cause order, a notice or an order continuing a hearing is not;
 * nor is a petition to enforce a final order, which follows the disposition.
 */
export const WV_DISPOSITION =
  /^(?:(?:Commission's\s+)?(?:Amendment\s+to\s+)?Final\s+Decision\s+and\s+Order|Conciliation\s+Agreement|Order\s+Approving\s+Conciliation\s+Agreement|Stipulations?)\b/iu;

/** The respondent's name: the cell's text before its first comma, a quoted nickname dropped. */
export function wvName(printed: string): string {
  const name = oneLine(printed).split(',')[0] ?? '';
  return oneLine(name.replace(/\s*["“][^"”]*["”]/gu, ' '));
}

/** The first `<year>-<number>` of a case cell or link: the matter the document belongs to. */
export function wvCaseKey(text: string): string | null {
  const match = /\b(\d{4})-0*(\d+)\b/u.exec(text);
  return match === null ? null : `${match[1] ?? ''}-${match[2] ?? ''}`;
}

/** The Commission's media id of a document link (`/media/<id>/download`). */
export function wvMediaId(url: string): string | null {
  return /\/media\/(\d{1,20})\//u.exec(new URL(url).pathname + '/')?.[1] ?? null;
}

/** One matter's disposition documents as a listing page shows them. */
export type WvListedDocument = {
  caseKey: string | null;
  name: string; // memory only
  title: string;
  url: string | null;
};

/** The final decisions page: per matter, its respondent and each disposition document. */
export function parseWvDecisions(
  html: string,
  pageUrl: string,
): { documents: WvListedDocument[]; open: number; noDocument: number; rows: number } | null {
  const $ = load(html);
  for (const table of $('table').toArray()) {
    const headings = $(table)
      .find('thead th')
      .toArray()
      .map((th) => oneLine($(th).text()));
    const caseAt = headings.findIndex((h) => h.startsWith('Case'));
    const nameAt = headings.indexOf('Respondent');
    const docsAt = headings.findIndex((h) => h.startsWith('Documents'));
    if (caseAt < 0 || nameAt < 0 || docsAt < 0) {
      continue;
    }
    const out = { documents: [] as WvListedDocument[], open: 0, noDocument: 0, rows: 0 };
    $(table)
      .find('tbody tr')
      .each((_, tr) => {
        const cells = $(tr).find('td');
        const name = wvName(cellText(cells.eq(nameAt)));
        if (name === '') {
          return;
        }
        out.rows += 1;
        const caseKey = wvCaseKey(cellText(cells.eq(caseAt)));
        const links = cells.eq(docsAt).find('a').toArray();
        const final = links.filter((a) => WV_DISPOSITION.test(oneLine($(a).text())));
        if (links.length === 0) {
          out.noDocument += 1;
          return;
        }
        if (final.length === 0) {
          out.open += 1;
          return;
        }
        for (const a of final) {
          out.documents.push({
            caseKey,
            name,
            title: oneLine($(a).text()).slice(0, TITLE_MAX),
            url: hostedUrl($(a).attr('href'), pageUrl, WV_HOSTS),
          });
        }
      });
    return out;
  }
  return null;
}

/** The leading case numbers of a conciliation agreement's link text (`VCRB 2025-31 and 124`). */
const CASE_PREFIX = /^(?:\s*(?:VCRB|CIC|CA)\b|\s*(?:and|&)(?=\s)|\s*\d{4}-\d+\b|\s*\d+\b|\s*,)+/iu;

/** The conciliation agreements page: every agreement since 2008, by year, as `VCRB <case> <respondent>, <title>`. */
export function parseWvAgreements(html: string, pageUrl: string): WvListedDocument[] | null {
  const $ = load(html);
  const links = $('.field--name-body a[href*="/media/"]').toArray();
  if (links.length === 0) {
    return null;
  }
  return links.flatMap((a) => {
    const printed = oneLine($(a).text());
    const name = wvName(printed.replace(CASE_PREFIX, ''));
    if (name === '') {
      return [];
    }
    return [
      {
        caseKey: wvCaseKey(printed),
        name,
        title: WV_AGREEMENT_TITLE,
        url: hostedUrl($(a).attr('href'), pageUrl, WV_HOSTS),
      },
    ];
  });
}

const CRAWL: RequestOptions = { class: 'crawl', state: 'WV' };

/**
 * Both listing pages' disposition documents, each read for its text (a scan or an unreadable
 * document is skipped and counted); an agreement the decisions page already lists for its matter is
 * read once. A refusal or a deferral returns nothing: every document of the publisher, or none.
 */
export async function readWvDecisions(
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
  let changed = false;
  const listed: { doc: WvListedDocument; sourceUrl: string }[] = [];
  for (const url of [WV_DECISIONS_URL, WV_AGREEMENTS_URL]) {
    const page = await readPage(ctx, url, prior.get(url), { ...CRAWL, format: 'html' });
    if (page.kind === 'refused' || page.kind === 'deferred') {
      return nothing(page.kind, changed);
    }
    if (page.kind === 'failed') {
      return nothing('listing_failed:wv-ethics-decisions', changed);
    }
    listings.push(page.check);
    changed ||= page.changed;
    if (url === WV_DECISIONS_URL) {
      const parsed = parseWvDecisions(page.body, url);
      if (parsed === null || parsed.rows === 0) {
        return nothing('layout_changed:wv-ethics-decisions', changed);
      }
      counts.rows += parsed.rows;
      counts.open += parsed.open;
      counts.noDocument += parsed.noDocument;
      listed.push(...parsed.documents.map((doc) => ({ doc, sourceUrl: url })));
    } else {
      const parsed = parseWvAgreements(page.body, url);
      if (parsed === null) {
        return nothing('layout_changed:wv-ethics-agreements', changed);
      }
      counts.rows += parsed.length;
      const decided = new Set(
        listed.map((entry) => entry.doc.caseKey).filter((key) => key !== null),
      );
      listed.push(
        ...parsed
          .filter((doc) => doc.caseKey === null || !decided.has(doc.caseKey))
          .map((doc) => ({ doc, sourceUrl: url })),
      );
    }
  }
  const documents: StateEthicsDocument[] = [];
  const seen: SeenDocument[] = [];
  const done = new Set<string>();
  for (const { doc, sourceUrl } of listed) {
    if (doc.url === null) {
      counts.offHost += 1;
      continue;
    }
    const id = wvMediaId(doc.url);
    if (id === null) {
      counts.noDocument += 1;
      continue;
    }
    if (done.has(doc.url)) {
      continue;
    }
    done.add(doc.url);
    const listedDocument: StateEthicsDocument = {
      publisher: 'wv-ethics-decisions',
      documentId: id,
      kind: 'state_final_order',
      title: doc.title,
      publishedOn: null,
      documentUrl: doc.url,
      sourceUrl,
      textSha256: null,
      disposition: doc.title.slice(0, DISPOSITION_MAX),
      namedPersons: [doc.name],
    };
    if (opts.readText !== undefined && !opts.readText(listedDocument)) {
      counts.textNotRead += 1;
      documents.push(listedDocument);
      continue;
    }
    const text = await documentText(
      ctx,
      doc.url,
      { known: opts.known?.get(doc.url), request: CRAWL },
      counts,
    );
    if ('stop' in text) {
      return nothing(text.stop, changed);
    }
    if ('skip' in text) {
      continue;
    }
    seen.push({ entryUrl: sourceUrl, documentUrl: doc.url, textSha256: text.sha });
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

/** One page of the statement listing: the name, year and statement link of each row; the county and office are not read. */
export function parseWvStatements(
  html: string,
  pageUrl: string,
): ParsedListing & { statements: Omit<StateStatementLink, 'sourceUrl'>[]; skipped: number } {
  const $ = load(html);
  const statements: Omit<StateStatementLink, 'sourceUrl'>[] = [];
  const entries: ListingEntry[] = [];
  let skipped = 0;
  $('.FDSearchResults').each((_, element) => {
    const clone = $(element).clone();
    clone.find('br').replaceWith('\n');
    const lines = clone
      .text()
      .split('\n')
      .map((line) => oneLine(line));
    const labelled = (label: string): string =>
      lines
        .find((line) => line.startsWith(`${label}:`))
        ?.slice(label.length + 1)
        .trim() ?? '';
    const name = labelled('Name');
    const yearText = labelled('Year');
    const link = $(element).find('a[href*="/media/"]').first();
    const url = hostedUrl(link.attr('href'), pageUrl, WV_HOSTS);
    const id = url === null ? null : wvMediaId(url);
    const title = oneLine(link.text())
      .replace(/^Download\s+/iu, '')
      .slice(0, TITLE_MAX);
    if (name === '' || url === null || id === null || title === '') {
      skipped += 1;
      return;
    }
    entries.push({ title, url, date: null });
    statements.push({
      publisher: 'wv-ethics-fds',
      kind: STATEMENT_KIND,
      documentId: id,
      filerName: name,
      title,
      year: /^\d{4}$/u.test(yearText) ? Number(yearText) : null,
      filedOn: null,
      documentUrl: url,
    });
  });
  const next = $('a[rel="next"]').first().attr('href') ?? $('link[rel="next"]').attr('href');
  return { entries, next: hostedUrl(next, pageUrl, WV_HOSTS), statements, skipped };
}

/** West Virginia's statement listing; it is ordered by name, so the change test reads every page. */
export function readWvStatements(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  return readStatementListing(
    ctx,
    {
      id: 'wv-ethics-fds',
      url: WV_STATEMENTS_URL,
      request: CRAWL,
      parse: parseWvStatements,
      changeTestPages: null,
    },
    opts,
  );
}

/** West Virginia's readers, registered in the documents stage's state reader table. */
export const WV_READERS: StateReaders = {
  ethics: { id: 'wv-ethics-decisions', read: readWvDecisions },
  statements: { id: 'wv-ethics-fds', read: readWvStatements },
};
