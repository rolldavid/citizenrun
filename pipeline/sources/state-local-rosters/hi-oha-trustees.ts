// Office of Hawaiian Affairs (OHA) Board of Trustees sitting members from the official board
// directory (`https://www.oha.org/about/leadership/board-of-trustees/`). Under Haw. Const. art.
// XII, § 5 and HRS §§ 13D-4 to 13D-5, nine trustees are elected statewide to four-year terms: five
// island-residency seats (Hawaii, Kauai, Maui, Molokai, Oahu) and four staggered at-large seats
// (three elected in midterm cycles, one in presidential cycles).
//
// Reads only trustee names, officer roles (`Chair`, `Vice-Chair`), island/at-large seat labels,
// and for at-large trustees the election-year parity from their official `oha.org` biography page.
// Zero contact details are parsed or retained.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['hi-oha'] as const;

export const HI_OHA_TRUSTEES_URL = 'https://www.oha.org/about/leadership/board-of-trustees/';
export const HI_OHA_SEAT_COUNT = 9;

export const HI_OHA_TRUSTEES: DirectorySource = {
  key: 'hi-oha',
  state: 'HI',
  name: 'Office of Hawaiian Affairs Board of Trustees',
  publisher: 'Office of Hawaiian Affairs',
  url: HI_OHA_TRUSTEES_URL,
  hosts: ['www.oha.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'selection',
    'termYears',
    'officePage',
  ],
  notes:
    'Official roster of the nine elected Office of Hawaiian Affairs Trustees (five island-residency seats and four staggered at-large seats) with Chair and Vice-Chair roles. Zero contact data retained.',
};

const STATE_HI_UNIT: DirectoryUnit = {
  state: 'HI',
  name: 'Hawaii',
  kind: null,
  county: null,
};

export const OHA_AT_LARGE_MIDTERM_SEAT = 'At-Large (Midterm Cycle)';
export const OHA_AT_LARGE_PRESIDENTIAL_SEAT = 'At-Large (Presidential Cycle)';

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();
const BLOCKED_NAME_RE =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|deceased)\b/iu;

const ISLAND_SEAT_TITLES: Readonly<Record<string, string>> = Object.freeze({
  'Hawaii Resident': 'Office of Hawaiian Affairs Trustee, Hawaii Resident',
  'Kauai Resident': 'Office of Hawaiian Affairs Trustee, Kauai Resident',
  'Maui Resident': 'Office of Hawaiian Affairs Trustee, Maui Resident',
  'Molokai Resident': 'Office of Hawaiian Affairs Trustee, Molokai Resident',
  'Oahu Resident': 'Office of Hawaiian Affairs Trustee, Oahu Resident',
});

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function stripDiacritics(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[ʻ‘’'`]/gu, '');
}

function classifyOhaSeat(seatText: string): string | null {
  const norm = stripDiacritics(words(seatText)).toLowerCase();
  if (/\bat[-\s]*large\b/u.test(norm)) return 'At-Large';
  if (/\bhawaii\b/u.test(norm)) return 'Hawaii Resident';
  if (/\bkauai\b/u.test(norm)) return 'Kauai Resident';
  if (/\bmolokai\b/u.test(norm)) return 'Molokai Resident';
  if (/\bmaui\b/u.test(norm)) return 'Maui Resident';
  if (/\boahu\b/u.test(norm)) return 'Oahu Resident';
  return null;
}

/**
 * Exact office-title resolver for `s09-local` (`exactTitles`), mapping OHA island-residency seats
 * to their single-seat statewide offices in `data/templates/hi/statewide.yaml`.
 */
export function hiOhaTrusteeTitle(
  _unitName: string,
  _role: string,
  seat: string | null,
): string | null {
  if (seat === null) return null;
  return ISLAND_SEAT_TITLES[seat] ?? null;
}

/**
 * Extracts the election-cycle parity (`At-Large (Midterm Cycle)` vs `At-Large (Presidential Cycle)`)
 * from an OHA At-Large trustee's official biography page on `oha.org`. Drops all contact details.
 */
export function parseOhaAtLargeCycleHtml(html: string): string | null {
  const $ = load(html);
  $('script, style, noscript, header, footer, nav').remove();
  const text = words($('main, #content, article, .entry-content, body').first().text());

  const patterns = [
    /\b(?:re-?elected|elected)\s+(?:as\s+)?(?:an?\s+)?(?:OHA\s+)?Trustee(?:[-\s]+at[-\s]+Large)?\s+in\s+(20\d{2})\b/giu,
    /\b(?:re-?elected|elected)\s+in\s+(20\d{2})\s+as\s+(?:an?\s+)?(?:OHA\s+)?Trustee[-\s]+at[-\s]+Large\b/giu,
  ];
  const years: number[] = [];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const year = Number(match[1]);
      if (Number.isSafeInteger(year) && year >= 2000 && year <= 2098 && year % 2 === 0) {
        years.push(year);
      }
    }
  }
  if (years.length === 0) return null;
  const latest = Math.max(...years);
  return latest % 4 === 0 ? OHA_AT_LARGE_PRESIDENTIAL_SEAT : OHA_AT_LARGE_MIDTERM_SEAT;
}

/**
 * Parses the Office of Hawaiian Affairs Board of Trustees HTML page into `DirectoryRow` entries
 * for all nine trustees.
 */
export function parseHiOhaTrusteesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = HI_OHA_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const cards = $('div.col-3').toArray();
  if (cards.length === 0) return null;

  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const card of cards) {
    const el = $(card);
    const fullText = words(el.text());
    if (!/\bTrustee\b/iu.test(fullText)) continue;

    const nameEl = el.find('strong').first();
    const rawName = words(nameEl.text()).replace(/(?<=\p{L})\u2018(?=\p{L})/gu, 'ʻ');
    if (rawName === '') continue;

    const anchor = el.find('a[href]').first();
    const officePage = officialUrl(anchor.attr('href'));

    // Extract text fragments after the name to capture optional Chair / Vice-Chair role and seat.
    const fragments = el
      .find('p')
      .first()
      .html()
      ?.split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<div>${part}</div>`).text()))
      .filter((part) => part !== '');

    const parts =
      fragments !== undefined && fragments.length >= 2
        ? fragments.slice(1)
        : [words(fullText.slice(rawName.length))];

    let role: string | null = null;
    let seatText: string | null = null;
    for (const part of parts) {
      if (/^(?:Board\s+)?Vice[-\s]*Chair(?:person)?$/iu.test(part)) {
        role = 'Vice-Chair';
      } else if (/^(?:Board\s+)?Chair(?:person)?$/iu.test(part)) {
        role = 'Chair';
      } else if (/\bTrustee\b/iu.test(part)) {
        seatText = part;
      }
    }

    if (seatText === null) {
      unread.push(fullText);
      continue;
    }

    const seat = classifyOhaSeat(seatText);
    if (seat === null || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${rawName} | ${seatText}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${rawName} | ${seatText}`);
      continue;
    }

    const nameKey = holder.full.toLowerCase();
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);

    const quote =
      role !== null ? `${holder.full} | ${role} | ${seatText}` : `${holder.full} | ${seatText}`;
    rows.push(
      directoryRow({
        directory: HI_OHA_TRUSTEES.key,
        unit: STATE_HI_UNIT,
        officeTitle: 'Office of Hawaiian Affairs Trustee',
        bodyName: 'Office of Hawaiian Affairs Board of Trustees',
        seat,
        holder,
        role,
        selection: 'elected',
        termYears: 4,
        officePage,
        sourceUrl: source.sourceUrl,
        quote,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && rows.length !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Office of Hawaiian Affairs Board of Trustees roster. */
export async function readHiOhaTrustees(ctx: RunContext): Promise<DirectoryRead> {
  const directory = HI_OHA_TRUSTEES.key;
  const file = await fetchBody(ctx, HI_OHA_TRUSTEES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'HI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseHiOhaTrusteesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  let pages = 1;
  const enriched: DirectoryRow[] = [];
  for (const row of parsed.rows) {
    if (row.seat === 'At-Large' && row.officePage !== null) {
      const bio = await fetchBody(ctx, row.officePage, {
        class: 'adapter',
        maxBytes: MAX_BYTES,
        state: 'HI',
      });
      if (bio.kind === 'ok') {
        pages += 1;
        const bioHtml = new TextDecoder('utf-8').decode(bio.bytes);
        const cycleSeat = parseOhaAtLargeCycleHtml(bioHtml);
        if (cycleSeat !== null) {
          enriched.push({ ...row, seat: cycleSeat });
          continue;
        }
      }
    }
    enriched.push(row);
  }

  const clean = cleanRows(enriched);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, pages, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
