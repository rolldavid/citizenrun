// Ohio sitting elected Clerks of the Court of Common Pleas and official clerk websites from
// the Ohio Clerk of Courts Association (OCCA) directory (`www.occaohio.com/ohio-county-clerks.html`).
// Under Ohio Revised Code § 2303.01, each of Ohio's 87 non-Cuyahoga counties elects a Clerk of the
// Court of Common Pleas for a four-year term; Cuyahoga County's Clerk is appointed under its
// county charter and is excluded from elected-clerk rows.
//
// Reads the index page to discover each county detail page, then extracts only the county name,
// clerk name, and validated official clerk website link from each 4KB county page; street
// addresses, phone numbers, and email addresses are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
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

export const SOURCE_IDS = ['oh-occa-clerks'] as const;

export const OH_OCCA_INDEX_URL = 'https://www.occaohio.com/ohio-county-clerks.html';
export const OH_OCCA_HOST = 'www.occaohio.com';

export const OH_OCCA_CLERKS: DirectorySource = {
  key: 'oh-occa-clerks',
  state: 'OH',
  name: 'Ohio Clerk of Courts Association Directory (Clerks of the Court of Common Pleas)',
  publisher: 'Ohio Clerk of Courts Association',
  url: OH_OCCA_INDEX_URL,
  hosts: [OH_OCCA_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.occaohio.com/privacy-policy.html',
    sentence:
      'The OCCA Privacy Policy covers visitor privacy with no restriction on automated reading or reuse of public clerk directory listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'officePage'],
  notes:
    'Official OCCA directory covering Ohio county Clerks of the Court of Common Pleas (excluding Cuyahoga County charter appointed clerk). robots.txt explicitly allows / for all user agents. Reads only county name, clerk name, and validated official clerk website; addresses, phones, and emails are dropped at parse.',
};

const MAX_BYTES = 500_000;
const MIN_COUNTIES = 70;

const CHARTER_APPOINTED_COUNTIES: ReadonlySet<string> = new Set(['cuyahoga county']);
const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'occaohio.com',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

const COUNTY_HEADING_RE = /^([A-Za-z][A-Za-z .'-]{1,40})\s+County\s+Ohio\s+Clerk\s+of\s+Courts$/iu;
const COUNTY_ITEM_RE = /^([A-Za-z][A-Za-z .'-]{1,40})\s+County\s+Clerk\s+of\s+Courts$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|clerk|court|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps an Ohio OCCA clerk row to its canonical Ohio county template title. */
export function ohOccaClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'Clerk of the Court of Common Pleas') return null;
  if (CHARTER_APPOINTED_COUNTIES.has(unitName.toLowerCase())) return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Clerk of the Court of Common Pleas`;
}

function validatedOfficeUrl(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Extracts the county detail page links from the OCCA index HTML (JSON-LD or anchor tags). */
export function parseOhOccaIndexHtml(
  html: string,
  indexUrl = OH_OCCA_INDEX_URL,
): readonly { readonly county: string; readonly url: string }[] {
  const $ = load(html);
  const byCounty = new Map<string, { county: string; url: string }>();

  const add = (rawName: string, rawHref: string) => {
    const cleaned = words(rawName);
    const match =
      COUNTY_ITEM_RE.exec(cleaned) ?? /^([A-Za-z][A-Za-z .'-]{1,40})\s+County$/iu.exec(cleaned);
    if (match === null) return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, indexUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== OH_OCCA_HOST) return;
    if (!/\/[a-z0-9-]+-county-ohio\.html$/iu.test(resolved.pathname)) return;
    const county = `${words(match[1] ?? '')} County`;
    const key = county.toLowerCase();
    if (!byCounty.has(key)) byCounty.set(key, { county, url: resolved.href });
  };

  for (const script of $('script[type="application/ld+json"]').toArray()) {
    try {
      const data = JSON.parse($(script).text()) as unknown;
      const nodes = Array.isArray(data) ? data : [data];
      for (const node of nodes) {
        if (typeof node !== 'object' || node === null) continue;
        const list = (node as { itemListElement?: unknown }).itemListElement;
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (typeof item !== 'object' || item === null) continue;
          const name = (item as { name?: unknown }).name;
          const url = (item as { url?: unknown }).url;
          if (typeof name === 'string' && typeof url === 'string') add(name, url);
        }
      }
    } catch {
      // Ignore unrelated JSON-LD blocks.
    }
  }

  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/county-ohio\.html$/iu.test(href)) continue;
    add($(el).text(), href);
  }

  return [...byCounty.values()].sort((a, b) =>
    byteOrder(a.county.toLowerCase(), b.county.toLowerCase()),
  );
}

/** Parses one OCCA county clerk detail page into a `DirectoryRow` or unread reason. */
export function parseOhOccaCountyPageHtml(
  html: string,
  expectedCounty: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly row: DirectoryRow | null; readonly unread: string | null } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { row: null, unread: null };
  const $ = load(html);
  const h1 = words($('h1').first().text());
  const headingMatch = COUNTY_HEADING_RE.exec(h1);
  const countyName =
    headingMatch !== null ? `${words(headingMatch[1] ?? '')} County` : expectedCounty;
  if (CHARTER_APPOINTED_COUNTIES.has(countyName.toLowerCase())) {
    return { row: null, unread: null };
  }

  // The clerk's name appears as the first prominent subtitle/paragraph immediately below the h1.
  let rawName = '';
  const candidates = [
    words($('h1').first().next('p, h2, div').text()),
    words($('.clerk-name, .subtitle, main h2').first().text()),
  ];
  for (const cand of candidates) {
    if (cand !== '' && !/^(?:office|phone|email|fax|address|back\b)/iu.test(cand)) {
      rawName = words(cand.replace(/&quot;/giu, '"').replace(/\s*"[^"]{1,25}"\s*/gu, ' '));
      break;
    }
  }
  if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
    return { row: null, unread: `${countyName} | ${rawName}` };
  }
  const holder = holderName(rawName);
  if (holder === null || hasUnsafeComma(rawName, holder)) {
    return { row: null, unread: `${countyName} | ${rawName}` };
  }

  let officePage: string | null = null;
  for (const el of $('a[href]').toArray()) {
    const text = words($(el).text());
    const href = $(el).attr('href') ?? '';
    if (href.startsWith('mailto:') || href.startsWith('tel:')) continue;
    if (/website|clerk/iu.test(text) && !/back to all/iu.test(text)) {
      const checked = validatedOfficeUrl(href);
      if (checked !== null) {
        officePage = checked;
        break;
      }
    }
  }

  return {
    row: directoryRow({
      directory: OH_OCCA_CLERKS.key,
      unit: { state: 'OH', name: countyName, kind: 'county', county: null },
      officeTitle: 'Clerk of the Court of Common Pleas',
      holder,
      selection: 'elected',
      officePage,
      sourceUrl: source.sourceUrl,
      quote: `${countyName} | Clerk of the Court of Common Pleas | ${rawName}`,
      readOn: source.readOn,
    }),
    unread: null,
  };
}

/** Reads the Ohio Clerk of Courts Association directory through the fetcher. */
export async function readOhOccaClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OH_OCCA_CLERKS.key;
  const indexFile = await fetchBody(ctx, OH_OCCA_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OH',
  });
  if (indexFile.kind !== 'ok') return readFailure(directory, indexFile);

  const indexHtml = new TextDecoder('utf-8').decode(indexFile.bytes);
  const targets = parseOhOccaIndexHtml(indexHtml, indexFile.finalUrl);
  if (targets.length < MIN_COUNTIES) {
    return { kind: 'format', directory, url: indexFile.finalUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  for (const target of targets) {
    if (CHARTER_APPOINTED_COUNTIES.has(target.county.toLowerCase())) continue;
    const page = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'OH',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    const parsed = parseOhOccaCountyPageHtml(html, target.county, {
      sourceUrl: page.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.row !== null) rows.push(parsed.row);
    else if (parsed.unread !== null) unread.push(parsed.unread);
  }

  if (rows.length === 0) {
    return { kind: 'format', directory, url: indexFile.finalUrl };
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  const clean = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
