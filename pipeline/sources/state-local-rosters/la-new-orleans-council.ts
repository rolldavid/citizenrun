// Sitting elected members of the New Orleans City Council (2 At-Large seats and Districts A–E)
// from the official New Orleans City Council directory (`council.nola.gov/councilmembers/`).
//
// Reads only the `h5.card-title` (seat) and `h4.card-title` (member name) inside each
// `.card-group-council .card`; email addresses, phone numbers, fax numbers, and City Hall room
// addresses in sibling elements are never parsed or retained.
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
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['la-new-orleans-council'] as const;

export const LA_NOLA_HOME_URL = 'https://council.nola.gov/';
export const LA_NOLA_COUNCIL_URL = 'https://council.nola.gov/councilmembers/';
export const LA_NOLA_DISTRICT_COUNT = 5;
export const LA_NOLA_AT_LARGE_COUNT = 2;

export const LA_NEW_ORLEANS_COUNCIL: DirectorySource = {
  key: 'la-new-orleans-council',
  state: 'LA',
  name: 'New Orleans City Council Members Directory',
  publisher: 'New Orleans City Council',
  url: LA_NOLA_COUNCIL_URL,
  hosts: ['council.nola.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: LA_NOLA_COUNCIL_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official New Orleans City Council directory listing all 5 district seats (Districts A–E) and 2 at-large seats. Reads only seat and name headings; email, phone, fax, and address blocks are never parsed.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office)\b/iu;

const DISTRICT_RE = /^District\s+([A-E])$/iu;
const AT_LARGE_RE = /^At[-\s]Large$/iu;

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the New Orleans City Council `councilmembers/` HTML page into sitting `DirectoryRow`
 * entries. Returns null if `.card-group-council .card` cards are missing or seat counts exceed
 * charter bounds.
 */
export function parseLaNewOrleansCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const cards = $('.card-group-council .card').toArray();
  if (cards.length === 0) return null;

  const seenDistricts = new Set<string>();
  const seenHolders = new Set<string>();
  let atLargeCount = 0;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const cardEl of cards) {
    const card = $(cardEl);
    const rawSeat = words(card.find('h5.card-title').first().text());
    const rawName = words(card.find('h4.card-title').first().text());
    if (rawSeat === '' && rawName === '') continue;

    let seat: string | null = null;
    const distMatch = DISTRICT_RE.exec(rawSeat);
    if (distMatch?.[1] !== undefined) {
      seat = `District ${distMatch[1].toUpperCase()}`;
      if (seenDistricts.has(seat)) return null;
      seenDistricts.add(seat);
    } else if (AT_LARGE_RE.test(rawSeat)) {
      seat = 'At Large';
      atLargeCount += 1;
      if (atLargeCount > LA_NOLA_AT_LARGE_COUNT) return null;
    } else {
      unread.push(`${rawSeat} | ${rawName}`);
      continue;
    }

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holderKey = holder.full.toLowerCase();
    if (seenHolders.has(holderKey)) return null;
    seenHolders.add(holderKey);

    rows.push(
      directoryRow({
        directory: LA_NEW_ORLEANS_COUNCIL.key,
        unit: { state: 'LA', name: 'New Orleans', kind: 'city', county: 'Orleans' },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`New Orleans City Council | ${seat} | ${rawName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || seenDistricts.size > LA_NOLA_DISTRICT_COUNT) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/**
 * Discovers the current councilmembers page link from the New Orleans City Council front page
 * menu when the default `/councilmembers/` URL moves or returns an error.
 */
export function discoverNewOrleansCouncilMembersUrl(
  html: string,
  baseUrl: string = LA_NOLA_HOME_URL,
): string | null {
  const $ = load(html);
  const scored: { readonly score: number; readonly url: string }[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '' || href.startsWith('#') || /^javascript:/iu.test(href)) return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return;
    if (resolved.hostname.toLowerCase() !== 'council.nola.gov') return;
    resolved.protocol = 'https:';
    resolved.hash = '';
    const pathname = resolved.pathname.toLowerCase();
    const text = words($(el).text()).toLowerCase();
    if (pathname.includes('/news/') || pathname.includes('/meetings/')) return;

    const pathMatch = /\/council[-_ ]?members?\/?$/u.test(pathname);
    const textMatch = /^council\s*members?$/u.test(text) || /\bcouncil\s*members?\b/u.test(text);
    if (!pathMatch && !textMatch) return;

    const url = resolved.toString();
    if (seen.has(url)) return;
    seen.add(url);

    let score = 0;
    if (pathMatch) score += 10;
    if (/^council\s*members?$/u.test(text)) score += 6;
    if ($(el).closest('nav, header, .navbar, .menu').length > 0) score += 4;
    scored.push({ score, url });
  });

  scored.sort((a, b) => b.score - a.score || byteOrder(a.url, b.url));
  return scored[0]?.url ?? null;
}

/** Reads New Orleans City Council sitting members through the fetcher, falling back to menu discovery from the front page. */
export async function readLaNewOrleansCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = LA_NEW_ORLEANS_COUNCIL.key;
  const parsePage = (
    bytes: Uint8Array,
    finalUrl: string,
    documents: number,
  ): DirectoryRead | null => {
    const html = new TextDecoder('utf-8').decode(bytes);
    const parsed = parseLaNewOrleansCouncilHtml(html, {
      sourceUrl: finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null || parsed.rows.length === 0) return null;
    const clean = cleanRows(parsed.rows);
    return {
      kind: 'ok',
      directory,
      rows: clean.rows,
      counts: countsOf(clean.rows, documents, clean.droppedContact, parsed.unread.length),
      refused: [],
      failed: [],
      unreadLines: [...parsed.unread],
    };
  };

  const primary = await fetchBody(ctx, LA_NOLA_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'LA',
  });
  if (primary.kind === 'ok') {
    const ok = parsePage(primary.bytes, primary.finalUrl, 1);
    if (ok !== null) return ok;
  } else if (primary.kind === 'deferred' || primary.kind === 'refused') {
    return readFailure(directory, primary);
  }

  const home = await fetchBody(ctx, LA_NOLA_HOME_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'LA',
  });
  if (home.kind !== 'ok') {
    return primary.kind === 'ok'
      ? { kind: 'format', directory, url: primary.finalUrl }
      : readFailure(directory, primary);
  }

  const discoveredUrl = discoverNewOrleansCouncilMembersUrl(
    new TextDecoder('utf-8').decode(home.bytes),
    home.finalUrl,
  );
  if (discoveredUrl === null || discoveredUrl === LA_NOLA_COUNCIL_URL) {
    return primary.kind === 'ok'
      ? { kind: 'format', directory, url: primary.finalUrl }
      : { kind: 'not_found', directory, url: LA_NOLA_COUNCIL_URL };
  }

  const fallback = await fetchBody(ctx, discoveredUrl, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'LA',
  });
  if (fallback.kind !== 'ok') return readFailure(directory, fallback);

  const ok = parsePage(fallback.bytes, fallback.finalUrl, 2);
  if (ok === null) return { kind: 'format', directory, url: fallback.finalUrl };
  return ok;
}
