// City of Minneapolis sitting elected Mayor and 13 Ward City Council Members from the official
// City of Minneapolis pages (`www.minneapolismn.gov/government/city-council/members/` and
// `www.minneapolismn.gov/government/mayor/`).
//
// Reads only ward numbers and sitting official names; street addresses, phone numbers, and
// emails are never retained.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mn-minneapolis-council'] as const;

export const MN_MINNEAPOLIS_COUNCIL_URL =
  'https://www.minneapolismn.gov/government/city-council/members/';
export const MN_MINNEAPOLIS_MAYOR_URL = 'https://www.minneapolismn.gov/government/mayor/';
export const MINNEAPOLIS_WARD_COUNT = 13;

export const MN_MINNEAPOLIS_COUNCIL: DirectorySource = {
  key: 'mn-minneapolis-council',
  state: 'MN',
  name: 'City of Minneapolis Mayor and City Council',
  publisher: 'City of Minneapolis',
  url: MN_MINNEAPOLIS_COUNCIL_URL,
  hosts: ['www.minneapolismn.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.minneapolismn.gov/government/government-data/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection', 'bodyPage'],
  notes:
    'Official City of Minneapolis pages listing the sitting Mayor and all 13 Ward City Council Members. robots.txt is absent (404); no contact data is retained.',
};

const MAX_BYTES = 1_500_000;

const WARD_LINK_PATTERN = /^Ward\s+(\d{1,2})\s*[-–—]\s*(.+)$/u;
const EXACT_MAYOR_HEADING = /^Mayor\s+([A-Z][\p{L}'’.-]+(?:\s+[A-Z][\p{L}'’.-]+){1,3})$/u;
const INLINE_MAYOR_PATTERN =
  /\bMayor\s+([A-Z][\p{L}'’.-]+(?:\s+[A-Z]\.)?\s+[A-Z][\p{L}'’.-]+)\s+(?:is|was|serves|has)\b/u;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|ward|council|member|mayor|city)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a Minneapolis Mayor or Council Member row to its exact template office title. */
export function mnMinneapolisTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  if (unitName !== 'Minneapolis' && unitName !== 'Minneapolis city') return null;
  if (role === 'Mayor' && seat === null) return `${unitName} Mayor`;
  if (role === 'Council Member' && seat !== null && /^Ward (?:[1-9]|1[0-3])$/u.test(seat)) {
    return `${unitName} Council Member, ${seat}`;
  }
  return null;
}

/**
 * Parses the Minneapolis City Council Members HTML into sitting Ward Council Member rows.
 * Returns null if fewer than `expectedMin` valid wards are found.
 */
export function parseMinneapolisCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedMin = 10,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const byWard = new Map<number, DirectoryRow>();
  const unread: string[] = [];

  for (const el of $('main a[href], a[href*="/government/city-council/members/ward-"]').toArray()) {
    const href = $(el).attr('href') ?? '';
    if (!/\/government\/city-council\/members\/ward-\d+\/?$/iu.test(href)) continue;

    const text = words($(el).text());
    const match = WARD_LINK_PATTERN.exec(text);
    if (match === null) {
      unread.push(text);
      continue;
    }

    const wardNum = Number.parseInt(match[1] ?? '', 10);
    if (!Number.isInteger(wardNum) || wardNum < 1 || wardNum > MINNEAPOLIS_WARD_COUNT) {
      unread.push(text);
      continue;
    }
    if (byWard.has(wardNum)) continue;

    const rawName = words(match[2] ?? '');
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`Ward ${String(wardNum)} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`Ward ${String(wardNum)} | ${rawName}`);
      continue;
    }

    const seat = `Ward ${String(wardNum)}`;
    byWard.set(
      wardNum,
      directoryRow({
        directory: MN_MINNEAPOLIS_COUNCIL.key,
        unit: { state: 'MN', name: 'Minneapolis', kind: 'city', county: null },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        bodyPage: source.sourceUrl,
        sourceUrl: source.sourceUrl,
        quote: `Minneapolis City Council | ${seat} | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (byWard.size < expectedMin) return null;

  const rows = [...byWard.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
  return { rows, unread: withoutContact(unread) };
}

/** Parses the Minneapolis Mayor page HTML for the sitting Mayor's name. */
export function parseMinneapolisMayorHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRow | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  $('script, style, nav, header, footer').remove();
  const scope = $('main, article, body').first();
  const candidates = scope
    .find('h1, h2, h3, h4, p, a, span')
    .toArray()
    .map((el) => words($(el).text()));

  for (const pattern of [EXACT_MAYOR_HEADING, INLINE_MAYOR_PATTERN]) {
    for (const text of candidates) {
      const match = pattern.exec(text);
      if (match === null) continue;
      const rawName = words(match[1] ?? '');
      if (rawName === '' || BLOCKED_NAME.test(rawName)) continue;
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) continue;
      return directoryRow({
        directory: MN_MINNEAPOLIS_COUNCIL.key,
        unit: { state: 'MN', name: 'Minneapolis', kind: 'city', county: null },
        officeTitle: 'Mayor',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `Minneapolis | Mayor | ${rawName}`,
        readOn: source.readOn,
      });
    }
  }
  return null;
}

/** Reads the Minneapolis Mayor and City Council pages through the fetcher. */
export async function readMinneapolisCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MN_MINNEAPOLIS_COUNCIL.key;
  const councilFile = await fetchBody(ctx, MN_MINNEAPOLIS_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MN',
  });
  if (councilFile.kind !== 'ok') return readFailure(directory, councilFile);

  const councilHtml = new TextDecoder('utf-8').decode(councilFile.bytes);
  const parsed = parseMinneapolisCouncilHtml(councilHtml, {
    sourceUrl: councilFile.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: councilFile.finalUrl };
  }

  let documents = 1;
  const combined: DirectoryRow[] = [...parsed.rows];
  const refused: string[] = [];
  const failed: string[] = [];

  const mayorFile = await fetchBody(ctx, MN_MINNEAPOLIS_MAYOR_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MN',
  });
  if (mayorFile.kind === 'ok') {
    documents += 1;
    const mayorHtml = new TextDecoder('utf-8').decode(mayorFile.bytes);
    const mayorRow = parseMinneapolisMayorHtml(mayorHtml, {
      sourceUrl: mayorFile.finalUrl,
      readOn: ctx.today,
    });
    if (mayorRow !== null) combined.unshift(mayorRow);
  } else if (mayorFile.kind === 'refused') {
    refused.push(mayorFile.url);
  } else if (mayorFile.kind === 'fetch_error') {
    failed.push(mayorFile.url);
  }

  const clean = cleanRows(combined);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, parsed.unread.length),
    refused,
    failed,
    unreadLines: [...parsed.unread],
  };
}
