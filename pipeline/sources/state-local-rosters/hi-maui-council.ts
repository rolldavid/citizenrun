// County of Maui, Hawaii County Council sitting members from the official Maui County Council
// Councilmembers directory (`mauicounty.us/councilmembers/`). Under § 3-1 of the Charter of the
// County of Maui, nine Councilmembers are elected countywide (one from each residency area) for
// two-year terms.
//
// Reads only the councilmember list links inside `#content` (name and role, such as Council Chair,
// Vice-Chair, or Councilmember); "In Memoriam", vacant, interim, or non-member entries are
// excluded, and no contact fields are parsed or retained.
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

export const SOURCE_IDS = ['hi-maui-council'] as const;

export const HI_MAUI_COUNCIL_URL = 'https://mauicounty.us/councilmembers/';
export const HI_MAUI_COUNCIL_MIN = 7;

export const HI_MAUI_COUNCIL: DirectorySource = {
  key: 'hi-maui-council',
  state: 'HI',
  name: 'County of Maui County Council Members',
  publisher: 'Maui County Council',
  url: HI_MAUI_COUNCIL_URL,
  hosts: ['mauicounty.us'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'termYears', 'officePage'],
  notes:
    'Single-page official directory of sitting Maui County Council members published at mauicounty.us/councilmembers/. Captures Chair and Vice-Chair roles, excludes In Memoriam and vacant entries, and never parses or retains contact details.',
};

const MAUI_UNIT: DirectoryUnit = {
  state: 'HI',
  name: 'Maui County',
  kind: 'county',
  county: 'Maui',
};

const MAX_BYTES = 1_500_000;
const MEMBER_LABEL_RE = /^(.+?),\s*(Council\s+Chair|Chair|Vice[- ]Chair|Council\s*member)$/iu;
const BLOCKED_ENTRY_RE =
  /\b(?:in\s+memoriam|vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|deceased)\b/iu;

/** Canonical ASCII Maui County Council residency seat labels matching `data/templates/hi/counties.yaml`. */
const MAUI_RESIDENCY_SEATS: Readonly<Record<string, string>> = Object.freeze({
  lanai: 'Lanai Residency Seat',
  molokai: 'Molokai Residency Seat',
  eastmaui: 'East Maui Residency Seat',
  westmaui: 'West Maui Residency Seat',
  makawaohaikupaia: 'Makawao-Haiku-Paia Residency Seat',
  upcountry: 'Upcountry Residency Seat',
  southmaui: 'South Maui Residency Seat',
  kahului: 'Kahului Residency Seat',
  wailukuwaiheewaikapu: 'Wailuku-Waihee-Waikapu Residency Seat',
});

const MAUI_RESIDENCY_SEAT_SET: ReadonlySet<string> = new Set(Object.values(MAUI_RESIDENCY_SEATS));

const IsoDateSchema = z.iso.date();

function normalizeResidencyKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/\bresidency\s+(?:seat|area)\b/giu, '')
    .replace(/[^a-z]/giu, '')
    .toLowerCase();
}

/**
 * Normalizes a Maui residency area name (with or without Hawaiian diacritics) to its canonical
 * template seat label, or returns null when unrecognized.
 */
export function canonicalMauiResidencySeat(raw: string): string | null {
  const trimmed = words(raw);
  if (trimmed === '') return null;
  if (MAUI_RESIDENCY_SEAT_SET.has(trimmed)) return trimmed;
  return MAUI_RESIDENCY_SEATS[normalizeResidencyKey(trimmed)] ?? null;
}

/**
 * Extracts the Maui County Council residency seat label from a councilmember's official
 * `mauicounty.us` profile page. Drops all contact details and staff listings.
 */
export function parseHiMauiMemberResidencyHtml(html: string): string | null {
  const $ = load(html);
  $('script, style, noscript').remove();
  const root = $('#content').first();
  const container = root.length > 0 ? root : $('main, .entry-content, body').first();
  const text = container
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/[ \t]+/gu, ' ');

  const areaHeading = /Residency\s+Area\s*:\s*\n?\s*([^\n\r]+)/iu.exec(text);
  if (areaHeading?.[1] !== undefined) {
    const resolved = canonicalMauiResidencySeat(areaHeading[1]);
    if (resolved !== null) return resolved;
  }

  const proseSeat = /seat\s+for\s+the\s+([^\n\r.]+?)\s+residency\s+area/iu.exec(text);
  if (proseSeat?.[1] !== undefined) {
    const resolved = canonicalMauiResidencySeat(proseSeat[1]);
    if (resolved !== null) return resolved;
  }

  return null;
}

/**
 * Exact office-title resolver for `s09-local` (`exactTitles`), mapping each Maui County Council
 * residency seat label to its single-seat office title (`Maui County Council Member, <Area> Residency Seat`).
 */
export function hiMauiCouncilTitle(
  unitName: string,
  _role: string,
  seat: string | null,
): string | null {
  if (seat === null) return null;
  const canonical = canonicalMauiResidencySeat(seat);
  if (canonical === null) return null;
  return `${unitName} Council Member, ${canonical}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeRole(raw: string): string | null {
  if (/^Council\s+Chair$|^Chair$/iu.test(raw)) return 'Chair';
  if (/^Vice[- ]Chair$/iu.test(raw)) return 'Vice-Chair';
  return null;
}

/**
 * Parses the Maui County Council Councilmembers page into `DirectoryRow` entries.
 * Returns null if fewer than `minExpected` sitting councilmembers are found.
 */
export function parseHiMauiCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = HI_MAUI_COUNCIL_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const root = $('#content').first();
  const container = root.length > 0 ? root : $('main, .entry-content, body').first();
  const links = container.find('a[href]').toArray();
  if (links.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of links) {
    const a = $(el);
    const label = words(a.text());
    if (label === '') continue;

    if (BLOCKED_ENTRY_RE.test(label)) {
      unread.push(label);
      continue;
    }

    const match = MEMBER_LABEL_RE.exec(label);
    if (match === null) continue;

    const rawName = words(match[1] ?? '');
    const rawRole = words(match[2] ?? '');
    if (rawName === '' || BLOCKED_ENTRY_RE.test(rawName)) {
      unread.push(label);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(label);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const officePage = officialUrl(a.attr('href'));

    rows.push(
      directoryRow({
        directory: HI_MAUI_COUNCIL.key,
        unit: MAUI_UNIT,
        officeTitle: 'Councilmember',
        bodyName: 'Maui County Council',
        holder,
        role: normalizeRole(rawRole),
        selection: 'elected',
        termYears: 2,
        officePage,
        sourceUrl: source.sourceUrl,
        quote: label,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) =>
    byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  return { rows, unread };
}

/** Reads the Maui County Council Councilmembers page and each member's residency area through the fetcher. */
export async function readHiMauiCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = HI_MAUI_COUNCIL.key;
  const file = await fetchBody(ctx, HI_MAUI_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'HI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseHiMauiCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  let pages = 1;
  const enriched: DirectoryRow[] = [];
  const seenSeats = new Set<string>();
  for (const row of parsed.rows) {
    let seat = row.seat;
    let quote = row.quote;
    if (seat === null && row.officePage !== null) {
      const profile = await fetchBody(ctx, row.officePage, {
        class: 'adapter',
        maxBytes: MAX_BYTES,
        state: 'HI',
      });
      if (profile.kind === 'ok') {
        pages += 1;
        const memberHtml = new TextDecoder('utf-8').decode(profile.bytes);
        const residency = parseHiMauiMemberResidencyHtml(memberHtml);
        if (residency !== null && !seenSeats.has(residency)) {
          seenSeats.add(residency);
          seat = residency;
          quote = `${row.quote} | ${residency}`;
        }
      }
    }
    enriched.push(seat === row.seat ? row : { ...row, seat, quote });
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
