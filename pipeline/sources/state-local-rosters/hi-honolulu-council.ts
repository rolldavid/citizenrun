// Honolulu, Hawaii sitting elected City Councilmembers from the official Honolulu City Council
// website (`https://www.honolulucitycouncil.org/`). Under the Revised Charter of the City and
// County of Honolulu, voters elect nine City Councilmembers from single-member Districts I–IX
// (normalized to `District 1` through `District 9`) to four-year staggered terms.
//
// Reads only the nine district link groups (district numeral, optional leadership role such as
// `Chair`, `Vice Chair`, or `Floor Leader`, and member name); zero contact details are retained.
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

export const SOURCE_IDS = ['hi-honolulu-council'] as const;

export const HI_HONOLULU_COUNCIL_URL = 'https://www.honolulucitycouncil.org/';
export const HI_HONOLULU_SEAT_COUNT = 9;

export const HI_HONOLULU_COUNCIL: DirectorySource = {
  key: 'hi-honolulu-council',
  state: 'HI',
  name: 'Honolulu City Council Members Directory',
  publisher: 'Honolulu City Council',
  url: HI_HONOLULU_COUNCIL_URL,
  hosts: ['www.honolulucitycouncil.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.honolulucitycouncil.org/privacy-policy',
    sentence:
      'The Honolulu City Council Privacy Policy covers only site analytics and cookies and places no restriction on reading or reusing published councilmember rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Honolulu City Council directory listing all 9 sitting elected Councilmembers (Districts I-IX, covering the City and County of Honolulu) and leadership roles. Zero contact data retained.',
};

const MAX_BYTES = 1_500_000;
const ROMAN_TO_ARABIC: Readonly<Record<string, string>> = Object.freeze({
  I: '1',
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
  VI: '6',
  VII: '7',
  VIII: '8',
  IX: '9',
});
const ARABIC_TO_ROMAN: Readonly<Record<string, string>> = Object.freeze({
  '1': 'I',
  '2': 'II',
  '3': 'III',
  '4': 'IV',
  '5': 'V',
  '6': 'VI',
  '7': 'VII',
  '8': 'VIII',
  '9': 'IX',
});
const DISTRICT_SEAT_RE = /^District\s+(VIII|VII|III|IV|IX|VI|II|I|V|[1-9])$/iu;

/**
 * Exact office-title resolver for `s09-local` (`exactTitles`), mapping Honolulu City Council
 * district seat labels (`District 1`–`District 9` or `District I`–`District IX`) to the canonical
 * template title `Honolulu City Council Member, District <Roman>`.
 */
export function hiHonoluluCouncilTitle(
  _unitName: string,
  _role: string,
  seat: string | null,
): string | null {
  if (seat === null) return null;
  const match = DISTRICT_SEAT_RE.exec(words(seat));
  if (match?.[1] === undefined) return null;
  const token = match[1].toUpperCase();
  const roman = ARABIC_TO_ROMAN[token] ?? (ROMAN_TO_ARABIC[token] !== undefined ? token : null);
  return roman === null ? null : `Honolulu City Council Member, District ${roman}`;
}
const DISTRICT_LABEL_RE =
  /^District\s+(VIII|VII|III|IV|IX|VI|II|I|V)(?:\s*(Vice\s+Chair|Floor\s+Leader|Chair))?$/iu;
const ROLE_ONLY_RE = /^(Vice\s+Chair|Floor\s+Leader|Chair)$/iu;
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|honolulu)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Honolulu City Council homepage HTML into `DirectoryRow` entries for Districts 1–9.
 */
export function parseHonoluluCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = HI_HONOLULU_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const byHref = new Map<string, string[]>();
  $('a[href*="/district"]').each((_, el) => {
    const href = words($(el).attr('href') ?? '').toLowerCase();
    const text = words($(el).text());
    if (href === '' || text === '') return;
    const list = byHref.get(href) ?? [];
    if (!list.includes(text)) list.push(text);
    byHref.set(href, list);
  });

  if (byHref.size === 0) return null;

  const seenDistricts = new Set<string>();
  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const tokens of byHref.values()) {
    let distNum: string | null = null;
    let role: string | null = null;
    let rawName: string | null = null;

    for (const token of tokens) {
      const distMatch = DISTRICT_LABEL_RE.exec(token);
      if (distMatch?.[1] !== undefined) {
        distNum = ROMAN_TO_ARABIC[distMatch[1].toUpperCase()] ?? null;
        if (distMatch[2] !== undefined) role = words(distMatch[2]);
        continue;
      }
      const roleMatch = ROLE_ONLY_RE.exec(token);
      if (roleMatch?.[1] !== undefined) {
        role = words(roleMatch[1]);
        continue;
      }
      if (rawName === null) rawName = token;
    }

    if (distNum === null || rawName === null) continue;
    if (seenDistricts.has(distNum)) return null;
    seenDistricts.add(distNum);

    const seat = `District ${distNum}`;
    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const nameKeyLower = holder.full.toLowerCase();
    if (seenNames.has(nameKeyLower)) return null;
    seenNames.add(nameKeyLower);

    const quote = role !== null ? `${holder.full} | ${seat} | ${role}` : `${holder.full} | ${seat}`;
    rows.push(
      directoryRow({
        directory: HI_HONOLULU_COUNCIL.key,
        unit: { state: 'HI', name: 'Honolulu', kind: 'city', county: 'Honolulu' },
        officeTitle: 'City Councilmember',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && seenDistricts.size !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Honolulu City Council directory. */
export async function readHonoluluCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = HI_HONOLULU_COUNCIL.key;
  const file = await fetchBody(ctx, HI_HONOLULU_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'HI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseHonoluluCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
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
