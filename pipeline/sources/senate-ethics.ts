// Senate ethics documents (PIPE-records-documents, D-942 O-M): the Select Committee on Ethics'
// public letters to Members. Each letter naming a Senator gives one `public_letter` with the
// listing's own title and date; the document is the letter the post links (a PDF), else the post
// itself. A refusal from the host returns nothing with the fault `refused` (D-331 rule 5; the host
// is then an OI-local-fetches item). Names are kept in memory only.
import { load } from 'cheerio';
import type { RunContext } from '../lib/runner.ts';
import {
  collectDocuments,
  hostedUrl,
  listingDate,
  listingTitle,
  readDocument,
  walkListings,
} from './house-ethics.ts';
import type {
  EntryResolver,
  EthicsRead,
  EthicsReadOptions,
  ListingCheck,
  ListingEntry,
  ListingSpec,
  ParsedListing,
  RequestOptions,
} from './house-ethics.ts';

export type {
  EthicsDocument,
  EthicsKind,
  EthicsPublisher,
  EthicsRead,
  EthicsReadOptions,
  ListingCheck,
  SeenDocument,
} from './house-ethics.ts';

export const SENATE_ETHICS_HOSTS: readonly string[] = ['www.ethics.senate.gov'];

/** A Senator as a title prints one: the House rule's form for the Senate. */
export const SENATOR_PATTERN =
  /\b(Senator|Sen\.)\s+([A-Z][\p{L}.'-]+(?:\s+[A-Z][\p{L}.'-]+){0,3})/u;

/** The Divi blog listing: `article` posts with an `.entry-title` link and a `.published` date. */
export function parseLettersListing(html: string, pageUrl: string): ParsedListing {
  const $ = load(html);
  const entries: ListingEntry[] = [];
  $('article').each((_, element) => {
    const link = $(element).find('.entry-title a').first();
    const url = hostedUrl(link.attr('href'), pageUrl, SENATE_ETHICS_HOSTS);
    const title = listingTitle(link.text());
    if (url === null || title === '') {
      return;
    }
    entries.push({ title, url, date: listingDate($(element).find('.published').first().text()) });
  });
  const href = $('link[rel="next"]').attr('href') ?? $('a[rel="next"]').first().attr('href');
  return { entries, next: hostedUrl(href, pageUrl, SENATE_ETHICS_HOSTS) };
}

export const SENATE_ETHICS_LISTINGS: readonly ListingSpec[] = [
  {
    id: 'letters-to-members',
    url: 'https://www.ethics.senate.gov/category/letters-to-members/',
    kind: 'public_letter',
    parse: parseLettersListing,
  },
];

/** The first PDF the post's own content links on the committee's host; null when it links none. */
export function letterPdfUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  for (const element of $('.et_pb_post_content a[href], .entry-content a[href]').toArray()) {
    const url = hostedUrl($(element).attr('href'), pageUrl, SENATE_ETHICS_HOSTS);
    if (url !== null && new URL(url).pathname.toLowerCase().endsWith('.pdf')) {
      return url;
    }
  }
  return null;
}

const CRAWL: RequestOptions = { class: 'crawl' };

/** The letter's post, then the PDF it links; a post that links none is the document itself. */
const resolveLetter: EntryResolver = async (ctx, entry) => {
  const post = await readDocument(ctx, entry.url, CRAWL);
  if (post.kind !== 'text' || post.html === null) {
    return { documentUrl: entry.url, read: post };
  }
  const pdf = letterPdfUrl(post.html, post.finalUrl);
  if (pdf === null) {
    return { documentUrl: entry.url, read: post };
  }
  return { documentUrl: pdf, read: await readDocument(ctx, pdf, CRAWL) };
};

/** Every public letter naming a Senator. */
export async function readSenateEthics(
  ctx: RunContext,
  opts: EthicsReadOptions = {},
): Promise<EthicsRead> {
  const walk = await walkListings(ctx, SENATE_ETHICS_LISTINGS, {
    ...CRAWL,
    ...(opts.prior === undefined ? {} : { prior: opts.prior }),
    ...(opts.maxPages === undefined ? {} : { maxPages: opts.maxPages }),
  });
  return collectDocuments(ctx, walk, {
    publisher: 'senate-ethics',
    pattern: SENATOR_PATTERN,
    kindOf: () => 'public_letter',
    resolve: resolveLetter,
    ...(opts.known === undefined ? {} : { known: opts.known }),
  });
}

/** The daily change test (D-945): the letters listing's first page against the prior check. */
export async function checkSenateEthics(
  ctx: RunContext,
  prior: readonly ListingCheck[],
): Promise<{ changed: boolean; listings: ListingCheck[]; faults: string[] }> {
  const walk = await walkListings(ctx, SENATE_ETHICS_LISTINGS, {
    ...CRAWL,
    prior,
    firstPageOnly: true,
  });
  const faults = walk.stop === null ? walk.faults : [walk.stop, ...walk.faults];
  return { changed: walk.changed, listings: walk.checks, faults };
}
