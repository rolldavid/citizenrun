// City of Portland sitting elected Mayor and 12 District City Councilors (4 geographic districts,
// 3 councilors per district under Portland City Charter § 2-102) from the official City of
// Portland pages (`www.portland.gov/council` and `www.portland.gov/mayor`).
//
// Reads only district numbers and sitting official names; street addresses, phone numbers, and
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

export const SOURCE_IDS = ['or-portland-council'] as const;

export const OR_PORTLAND_COUNCIL_URL = 'https://www.portland.gov/council';
export const OR_PORTLAND_MAYOR_URL = 'https://www.portland.gov/mayor';
export const PORTLAND_DISTRICT_COUNT = 4;

export const OR_PORTLAND_COUNCIL: DirectorySource = {
  key: 'or-portland-council',
  state: 'OR',
  name: 'City of Portland Mayor and City Council',
  publisher: 'City of Portland',
  url: OR_PORTLAND_COUNCIL_URL,
  hosts: ['www.portland.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.portland.gov/help/about/privacy',
    sentence:
      'The City of Portland privacy policy states no restriction on automated reading or reuse of public elected official listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termYears', 'selection', 'bodyPage'],
  notes:
    'Official City of Portland pages listing the sitting Mayor and all 12 City Councilors across Districts 1 through 4 (3 councilors per district). Contact data is never retained.',
};

const MAX_BYTES = 1_500_000;

const COUNCILOR_HREF_PATTERN = /^\/council\/districts\/([1-4])\/([a-z0-9-]+)\/?$/iu;
const MAYOR_HEADING_PATTERN = /\bMayor\s+([A-Z][\p{L}'’.-]+(?:\s+[A-Z][\p{L}'’.-]+){1,4})\b/u;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|district|council|councilor|mayor|city|learn|about|contact|map)\b/iu;

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Portland City Council page HTML into sitting District Councilor `DirectoryRow`
 * entries. Returns null if fewer than `expectedMin` valid councilors are found.
 */
export function parsePortlandCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedMin = 8,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('a[href*="/council/districts/"]').toArray()) {
    const href = $(el).attr('href') ?? '';
    const hrefPath = href.replace(/^https?:\/\/[^/]+/iu, '');
    const match = COUNCILOR_HREF_PATTERN.exec(hrefPath);
    if (match === null) continue;

    const districtNum = Number.parseInt(match[1] ?? '', 10);
    if (
      !Number.isInteger(districtNum) ||
      districtNum < 1 ||
      districtNum > PORTLAND_DISTRICT_COUNT
    ) {
      continue;
    }

    const rawName = words($(el).text());
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      if (rawName !== '') unread.push(`District ${String(districtNum)} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`District ${String(districtNum)} | ${rawName}`);
      continue;
    }

    const key = `${String(districtNum)}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const seat = `District ${String(districtNum)}`;
    rows.push(
      directoryRow({
        directory: OR_PORTLAND_COUNCIL.key,
        unit: { state: 'OR', name: 'Portland', kind: 'city', county: null },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat,
        holder,
        termYears: 4,
        selection: 'elected',
        bodyPage: source.sourceUrl,
        sourceUrl: source.sourceUrl,
        quote: `Portland City Council | ${seat} | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < expectedMin) return null;

  rows.sort((a, b) => {
    const bySeat = byteOrder(a.seat ?? '', b.seat ?? '');
    return bySeat !== 0
      ? bySeat
      : byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase());
  });
  return { rows, unread: withoutContact(unread) };
}

/** Parses the Portland Mayor page HTML for the sitting Mayor's name. */
export function parsePortlandMayorHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRow | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  $('script, style, nav, header, footer').remove();
  const candidates = $('h1, h2, h3, title')
    .toArray()
    .map((el) => words($(el).text()));

  for (const text of candidates) {
    const match = MAYOR_HEADING_PATTERN.exec(text);
    if (match === null) continue;
    const rawName = words(match[1] ?? '');
    if (rawName === '' || BLOCKED_NAME.test(rawName)) continue;
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) continue;
    return directoryRow({
      directory: OR_PORTLAND_COUNCIL.key,
      unit: { state: 'OR', name: 'Portland', kind: 'city', county: null },
      officeTitle: 'Mayor',
      holder,
      termYears: 4,
      selection: 'elected',
      sourceUrl: source.sourceUrl,
      quote: `Portland | Mayor | ${rawName}`,
      readOn: source.readOn,
    });
  }
  return null;
}

/** Reads the Portland Mayor and City Council pages through the fetcher. */
export async function readPortlandCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OR_PORTLAND_COUNCIL.key;
  const councilFile = await fetchBody(ctx, OR_PORTLAND_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OR',
  });
  if (councilFile.kind !== 'ok') return readFailure(directory, councilFile);

  const councilHtml = new TextDecoder('utf-8').decode(councilFile.bytes);
  const parsed = parsePortlandCouncilHtml(councilHtml, {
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

  const mayorFile = await fetchBody(ctx, OR_PORTLAND_MAYOR_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OR',
  });
  if (mayorFile.kind === 'ok') {
    documents += 1;
    const mayorHtml = new TextDecoder('utf-8').decode(mayorFile.bytes);
    const mayorRow = parsePortlandMayorHtml(mayorHtml, {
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
