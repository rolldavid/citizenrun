// New Mexico sitting County Clerks and official county websites from the New Mexico Secretary of
// State's County Clerk Information directory
// (`https://www.sos.nm.gov/voting-and-elections/county-clerk-information/`).
//
// Only the county name, sitting clerk name, party designation, and validated official county
// website are read; street addresses, post office boxes, phone numbers, fax numbers, and email
// addresses are ignored at parse and every output row passes `cleanRows`.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const NM_CLERKS_URL =
  'https://www.sos.nm.gov/voting-and-elections/county-clerk-information/';

export const NM_COUNTY_CLERKS: DirectorySource = {
  key: 'nm-sos-county-clerks',
  state: 'NM',
  name: 'New Mexico Secretary of State County Clerk Information',
  publisher: 'New Mexico Secretary of State',
  url: NM_CLERKS_URL,
  hosts: ['www.sos.nm.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.nm.gov/disclaimer/',
    sentence:
      'The Secretary of State Disclaimer places no restriction on automated access, copying, or reuse.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'party', 'unitSite', 'officePage'],
  notes:
    'Single-page directory of all 33 New Mexico sitting County Clerks with party affiliations and official county clerk websites; addresses, phone numbers, faxes, and emails are dropped at parse.',
};

const MAX_PAGE_BYTES = 2_000_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'wikipedia.org',
  'google.com',
  'bit.ly',
  'tinyurl.com',
  'sos.nm.gov',
  'newmexico.gov',
]);

const NON_INCUMBENT_WORDS =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deputy|chief\s+deputy|office|none|n\/a)\b/iu;

function hostMatchesBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function normalizeCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (!/^[\p{L}][\p{L}.' -]{1,35}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

/** Canonical New Mexico county clerk title for exact placement against NM county templates. */
export function newMexicoClerkTitle(unitName: string, role: string): string | null {
  if (!/^[\p{Lu}][\p{L}.' -]{1,35} County$/u.test(unitName)) return null;
  if (role !== 'County Clerk') return null;
  return `${unitName} Clerk`;
}

/**
 * Validates an official New Mexico county website or clerk page URL, returning both the specific
 * office page and the county root origin when appropriate.
 */
export function officialNmCountyLinks(raw: string | null | undefined): {
  readonly unitSite: string | null;
  readonly officePage: string | null;
} {
  const url = officialUrl(raw);
  if (url === null) return { unitSite: null, officePage: null };
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return { unitSite: null, officePage: null };

  const root = `${parsed.origin}/`;
  // Dedicated single-purpose elections/clerk domains stay on officePage only, not county unitSite.
  const dedicatedOfficeHost =
    /(?:elections?|clerk)\./iu.test(host) ||
    /(?:elections|clerk)\.(?:com|net|org|gov|us)$/iu.test(host);
  return {
    unitSite: dedicatedOfficeHost ? null : root,
    officePage: url,
  };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses the New Mexico Secretary of State County Clerk Information HTML page. */
export function parseNewMexicoClerks(html: string, readOn: string): DirectoryRead {
  const $ = load(html);
  const headings = $('h3').toArray();
  if (headings.length === 0) {
    return { kind: 'format', directory: NM_COUNTY_CLERKS.key, url: NM_CLERKS_URL };
  }

  const seenCounties = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  for (const h3 of headings) {
    const countyName = normalizeCountyName($(h3).text());
    if (countyName === null) continue;

    // Collect sibling elements until the next heading or horizontal rule.
    const next = $(h3).next();
    if (next.length === 0 || next.is('h3, hr')) continue;
    const rawBlockHtml = next.html() ?? '';
    if (!/\bclerk\s*:/iu.test(next.text())) continue;

    // Split on <br> so only the "Clerk:" line is read (never street addresses, phones, or emails).
    const lines = rawBlockHtml
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<div>${part}</div>`)('div').text()))
      .filter((line) => line.length > 0);

    const clerkLine = lines.find((line) => /^clerk\s*:/iu.test(line));
    if (clerkLine === undefined) {
      unread += 1;
      continue;
    }

    const afterLabel = words(clerkLine.replace(/^clerk\s*:/iu, ''));
    const partyMatch = /\s*\(([DRILU])\)\s*$/iu.exec(afterLabel);
    const party = partyMatch?.[1]?.toUpperCase() ?? null;
    const rawName = words(partyMatch ? afterLabel.slice(0, partyMatch.index) : afterLabel);

    if (rawName === '' || NON_INCUMBENT_WORDS.test(rawName)) {
      unread += 1;
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(holder.full, holder)
    ) {
      unread += 1;
      continue;
    }

    if (seenCounties.has(countyName)) {
      unread += 1;
      continue;
    }
    seenCounties.add(countyName);

    // Extract the non-mailto Website link if present.
    const hrefs = next
      .find('a[href]')
      .toArray()
      .map((a) => $(a).attr('href')?.trim() ?? '')
      .filter((href) => href !== '' && !/^mailto:/iu.test(href) && !/^tel:/iu.test(href));
    const links = officialNmCountyLinks(hrefs[0]);

    const partyTag = party === null ? '' : ` (${party})`;
    rawRows.push(
      directoryRow({
        directory: NM_COUNTY_CLERKS.key,
        unit: { state: 'NM', name: countyName, kind: 'county', county: null },
        officeTitle: 'County Clerk',
        holder,
        party,
        selection: 'elected',
        unitSite: links.unitSite,
        officePage: links.officePage,
        sourceUrl: NM_CLERKS_URL,
        quote: `${countyName} — Clerk: ${holder.full}${partyTag}`,
        readOn,
      }),
    );
  }

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: NM_COUNTY_CLERKS.key, url: NM_CLERKS_URL };
  }

  return {
    kind: 'ok',
    directory: NM_COUNTY_CLERKS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the New Mexico Secretary of State County Clerk Information page through the fetcher. */
export async function readNewMexicoCountyClerks(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, NM_CLERKS_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'NM',
  });
  if (res.kind !== 'ok') return readFailure(NM_COUNTY_CLERKS.key, res);
  const html = Buffer.from(res.bytes).toString('utf8');
  return parseNewMexicoClerks(html, ctx.today);
}
