// Sitting elected members of the Oregon Metro Council (Council President elected region-wide and
// 6 District Councilors for Districts 1–6) from the official Metro Council directory
// (`www.oregonmetro.gov/about-metro/metro-council`).
//
// Reads only `.card__title` links matching `Metro Council President <Name>` or
// `Metro Councilor <Name> - District N`; no contact details are parsed or retained.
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

export const SOURCE_IDS = ['or-metro-council'] as const;

export const OR_METRO_COUNCIL_URL = 'https://www.oregonmetro.gov/about-metro/metro-council';
export const OR_METRO_SEAT_COUNT = 7;

export const OR_METRO_COUNCIL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OR',
  name: 'Oregon Metro Council Directory',
  publisher: 'Metro (Oregon Regional Government)',
  url: OR_METRO_COUNCIL_URL,
  hosts: ['www.oregonmetro.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Oregon Metro Council directory covering the region-wide Council President and Councilors for Districts 1–6.',
};

const MAX_BYTES = 500_000;
const PRESIDENT_RE = /^Metro\s+Council\s+President\s+(.+)$/iu;
const COUNCILOR_RE = /^Metro\s+Councilor\s+(.+?)\s*[-–—]\s*District\s+([1-6])$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Oregon Metro Council HTML into sitting `DirectoryRow` entries.
 */
export function parseOrMetroCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const titles = $('h3.card__title').toArray();
  if (titles.length === 0) return null;

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of titles) {
    const label = words($(el).text());
    if (label === '') continue;

    const presMatch = PRESIDENT_RE.exec(label);
    const counMatch = presMatch === null ? COUNCILOR_RE.exec(label) : null;
    if (presMatch === null && counMatch === null) continue;

    const isPresident = presMatch !== null;
    const seat = isPresident ? 'President' : `District ${counMatch?.[2] ?? ''}`;
    if (seenSeats.has(seat)) return null;
    seenSeats.add(seat);

    const rawName = words(isPresident ? (presMatch[1] ?? '') : (counMatch?.[1] ?? ''));
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${label}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${seat} | ${label}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: OR_METRO_COUNCIL.key,
        unit: { state: 'OR', name: 'Metro', kind: 'special_district', county: null },
        officeTitle: isPresident ? 'Council President' : 'Councilor',
        bodyName: 'Metro Council',
        seat: isPresident ? null : seat,
        holder,
        role: isPresident ? 'Council President' : null,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`Oregon Metro Council | ${label}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > OR_METRO_SEAT_COUNT) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Reads Oregon Metro Council sitting members through the fetcher. */
export async function readOrMetroCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OR_METRO_COUNCIL.key;
  const file = await fetchBody(ctx, OR_METRO_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OR',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseOrMetroCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 4) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
