// Somerville, Massachusetts sitting elected City Councilors from the City of Somerville's
// official City Council page (`https://www.somervillema.gov/departments/city-council`). Under the
// Somerville City Charter, voters elect 11 City Councilors (4 At-Large and 7 Ward seats) to
// two-year terms.
//
// Reads only the Councilor name, leadership role (President / Vice President), and seat position
// from the council members table; street addresses, phones, and email addresses are ignored.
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

export const SOURCE_IDS = ['ma-somerville-council'] as const;

export const MA_SOMERVILLE_COUNCIL_URL = 'https://www.somervillema.gov/departments/city-council';
export const MA_SOMERVILLE_SEAT_COUNT = 11;

export const MA_SOMERVILLE_COUNCIL: DirectorySource = {
  key: 'ma-somerville-council',
  state: 'MA',
  name: 'City of Somerville City Council Directory',
  publisher: 'City of Somerville, Massachusetts',
  url: MA_SOMERVILLE_COUNCIL_URL,
  hosts: ['www.somervillema.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.somervillema.gov/disclaimer',
    sentence:
      'City of Somerville Website Disclaimer provides materials as-is to facilitate public access to information with no restriction on reading or reusing published council rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Somerville, MA City Council table listing all 11 sitting elected City Councilors (4 At-Large seats and Wards 1-7) and President/Vice President roles. Zero contact data retained.',
};

const MAX_BYTES = 1_500_000;
const WARD_WORDS: Readonly<Record<string, string>> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
};
const AT_LARGE_RE = /^City\s+Councilor\s+At[- ]Large$/iu;
const WARD_POS_RE = /^Ward\s+(One|Two|Three|Four|Five|Six|Seven|[1-7])\s+City\s+Councilor$/iu;
const NAME_ROLE_RE = /^(.+?),\s*(President|Vice\s+President)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|ward|somerville)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseSeat(position: string): string | null {
  if (AT_LARGE_RE.test(position)) return 'At-Large';
  const m = WARD_POS_RE.exec(position);
  if (m?.[1] === undefined) return null;
  const tok = m[1].toLowerCase();
  const num = WARD_WORDS[tok] ?? tok;
  return `Ward ${num}`;
}

/**
 * Parses the City of Somerville City Council HTML table into `DirectoryRow` entries for all 11
 * sitting Councilors (4 At-Large and Wards 1-7).
 */
export function parseMaSomervilleCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = MA_SOMERVILLE_SEAT_COUNT - 1,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const trs = $('table tr').toArray();
  if (trs.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenWards = new Set<string>();
  const seenAtLarge = new Set<string>();

  for (const tr of trs) {
    const cells = $(tr).find('td').toArray();
    if (cells.length < 2) continue;

    const nameCell = words($(cells[0]).text());
    const posCell = words($(cells[1]).text());
    if (nameCell === '' || posCell === '' || /^Councilor$/iu.test(nameCell)) continue;

    const seat = parseSeat(posCell);
    if (seat === null) continue;

    let rawName = nameCell;
    let role: string | null = null;
    const roleMatch = NAME_ROLE_RE.exec(nameCell);
    if (roleMatch !== null) {
      rawName = words(roleMatch[1] ?? '');
      role = words(roleMatch[2] ?? '');
    }

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat} | ${nameCell}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${nameCell}`);
      continue;
    }

    if (seat === 'At-Large') {
      const key = holder.full.toLowerCase();
      if (seenAtLarge.has(key)) continue;
      seenAtLarge.add(key);
    } else {
      if (seenWards.has(seat)) return null;
      seenWards.add(seat);
    }

    const quote = role !== null ? `${holder.full} | ${seat} | ${role}` : `${holder.full} | ${seat}`;
    rows.push(
      directoryRow({
        directory: MA_SOMERVILLE_COUNCIL.key,
        unit: { state: 'MA', name: 'Somerville', kind: 'city', county: 'Middlesex County' },
        officeTitle: 'City Councilor',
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

  if (rows.length < minExpected) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the City of Somerville City Council directory. */
export async function readMaSomervilleCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MA_SOMERVILLE_COUNCIL.key;
  const file = await fetchBody(ctx, MA_SOMERVILLE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMaSomervilleCouncilHtml(html, {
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
