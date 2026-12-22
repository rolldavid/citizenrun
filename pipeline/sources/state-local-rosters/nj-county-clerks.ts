// New Jersey Division of Elections: County Election Officials directory on nj.gov.
// One HTML accordion page lists every New Jersey county's constitutionally elected County Clerk
// (five-year term under N.J. Const. art. VII, § II, ¶ 2) alongside appointed Superintendent of
// Elections and Board of Elections offices. Reads exclusively the County Clerk column for each
// county's sitting elected clerk name and official County Clerk website, strictly excluding
// Acting/Interim/Vacant clerks, appointed election offices, and all address/phone/fax/hours lines.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const NJ_COUNTY_CLERKS_URL =
  'https://www.nj.gov/state/elections/vote-county-election-officials.shtml';

export const NJ_DOS_COUNTY_CLERKS: DirectorySource = {
  key: 'nj-dos-county-clerks',
  state: 'NJ',
  name: 'New Jersey Division of Elections County Clerks Directory',
  publisher: 'New Jersey Division of Elections',
  url: NJ_COUNTY_CLERKS_URL,
  hosts: ['www.nj.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nj.gov/nj/legal.shtml',
    sentence:
      'The State of New Jersey has made the content of these pages available to the public and anyone may view, copy or distribute State information found here without obligation to the State, unless otherwise stated on particular material or information to which a restriction on free use may apply.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection', 'officePage'],
  notes:
    'Single-page official directory of all 21 New Jersey counties; reads only sitting elected County Clerks and their official office websites while excluding Acting/Interim/Vacant clerks, appointed election boards and all contact fields.',
};

const PAGE_MAX_BYTES = 2_000_000;
const COUNTY_HEADING = /^([A-Z][A-Za-z ]+)\s+County$/u;

const NON_INCUMBENT =
  /\b(?:acting|interim|vacant|vacancy|pending|unfilled|tbd|open|unknown|none|former|resigned|deceased|elect|deputy|assistant|county\s+clerk|office)\b/iu;

const EXCLUDED_HOSTS = new Set([
  'nj.gov',
  'www.nj.gov',
  'facebook.com',
  'www.facebook.com',
  'twitter.com',
  'www.twitter.com',
  'x.com',
  'www.x.com',
]);

/** Maps an NJ County Clerk row to the exact template title in `data/templates/nj/counties.yaml`. */
export function njCountyClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'County Clerk') return null;
  const county = words(unitName);
  return COUNTY_HEADING.test(county) ? `${county} Clerk` : null;
}

function safeOfficePage(rawHref: string): string | null {
  const trimmed = words(rawHref);
  if (trimmed === '') return null;
  const normalized = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  const url = officialUrl(normalized);
  if (url === null) return null;
  try {
    return EXCLUDED_HOSTS.has(new URL(url).hostname.toLowerCase()) ? null : url;
  } catch {
    return null;
  }
}

/**
 * Extracts text lines inside a County Clerk `<p>` block by splitting on `<br>` and block tags,
 * returning only the line immediately following the `County Clerk` heading.
 */
function extractClerkNameLine(colHtml: string): string {
  const withoutScripts = colHtml.replace(/<script[\s\S]*?<\/script>/giu, '');
  const tokenized = withoutScripts
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/?(?:p|div|strong|b)[^>]*>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ');
  const lines = tokenized
    .split('\n')
    .map((line) => words(line))
    .filter((line) => line !== '');
  const headingIndex = lines.findIndex((line) => /^County\s+Clerk$/iu.test(line));
  if (headingIndex < 0) return '';
  const next = lines[headingIndex + 1] ?? '';
  // Guard against missing clerk name where Address/Office Hours/Website immediately follows.
  if (/^(?:Address|Office\s+Hours|Website|Phone|Fax)\s*:/iu.test(next)) return '';
  return next;
}

/** Parses the NJ Division of Elections County Election Officials page for sitting County Clerks. */
export function parseNjCountyClerks(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: DirectoryRow[]; readonly unread: string[] } | null {
  const $ = load(html);
  const cards = $('#accordion .card, .card');
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let countyCards = 0;

  cards.each((_, el) => {
    const card = $(el);
    const countyLabel = words(card.find('.card-header a, .card-link').first().text());
    if (!COUNTY_HEADING.test(countyLabel)) return;
    countyCards++;

    const clerkCol = card
      .find('.col-sm-4, .col-md-4, [class*="col-"]')
      .filter((__, col) =>
        $(col)
          .find('strong, b')
          .toArray()
          .some((heading) => /^County\s+Clerk$/iu.test(words($(heading).text()))),
      )
      .first();
    if (clerkCol.length === 0) return;

    const rawName = extractClerkNameLine(clerkCol.html() ?? '');
    if (rawName === '' || NON_INCUMBENT.test(rawName)) return;

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${countyLabel} | County Clerk | ${rawName}`);
      return;
    }

    const dedupeKey = countyLabel.toLowerCase();
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const rawHref = clerkCol.find('a[href]').first().attr('href') ?? '';
    const officePage = safeOfficePage(rawHref);

    rows.push(
      directoryRow({
        directory: NJ_DOS_COUNTY_CLERKS.key,
        unit: { state: 'NJ', name: countyLabel, kind: 'county', county: null },
        officeTitle: 'County Clerk',
        holder,
        selection: 'elected',
        officePage,
        sourceUrl: source.sourceUrl,
        quote: `${countyLabel} | County Clerk | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  });

  if (countyCards === 0) return null;
  return { rows, unread };
}

/** Reads the New Jersey Division of Elections County Clerks directory through the fetcher. */
export async function readNjCountyClerks(ctx: RunContext): Promise<DirectoryRead> {
  const key = NJ_DOS_COUNTY_CLERKS.key;
  const page = await fetchBody(ctx, NJ_COUNTY_CLERKS_URL, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'NJ',
  });
  if (page.kind !== 'ok') return readFailure(key, page);

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseNjCountyClerks(html, { sourceUrl: page.finalUrl, readOn: ctx.today });
  if (parsed === null) return { kind: 'format', directory: key, url: page.finalUrl };
  if (parsed.rows.length === 0) return { kind: 'not_found', directory: key, url: page.finalUrl };

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
