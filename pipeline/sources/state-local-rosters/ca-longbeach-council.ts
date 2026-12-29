// Long Beach sitting elected city officials from the City of Long Beach's official Officials
// directory (`https://www.longbeach.gov/officials/`).
//
// Under the Long Beach City Charter, voters elect a Mayor, 9 district City Council Members
// (Districts 1–9), a City Attorney, a City Auditor, and a City Prosecutor to four-year terms.
// Reads only each official card's name and office/district heading; appointed officials (City
// Manager, City Clerk), phone numbers, and email links are ignored at parse.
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
  isExplicitVacancyText,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-longbeach-council'] as const;

export const CA_LONGBEACH_OFFICIALS_URL = 'https://www.longbeach.gov/officials/';
export const CA_LONGBEACH_ELECTED_COUNT = 13;

export const CA_LONGBEACH_OFFICIALS: DirectorySource = {
  key: 'ca-longbeach-council',
  state: 'CA',
  name: 'City of Long Beach Elected Officials Directory',
  publisher: 'City of Long Beach',
  url: CA_LONGBEACH_OFFICIALS_URL,
  hosts: ['www.longbeach.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.longbeach.gov/privacy/',
    sentence:
      'City of Long Beach public records and privacy policy states no restriction on automated reading or reuse of published official rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Long Beach city officials directory covering all 13 sitting elected city officials (Mayor, 9 district Council Members, City Attorney, City Auditor, City Prosecutor); omits appointed City Manager and City Clerk and drops all contact links.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Ms|Mrs|Hon)\.?\s+)+/iu;
const DISTRICT_RE = /^([1-9])(?:st|nd|rd|th)\s+District$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|mayor)\b/iu;

const CITYWIDE_OFFICES = new Map<string, string>([
  ['Mayor', 'Mayor of Long Beach'],
  ['City Attorney', 'Long Beach City Attorney'],
  ['City Auditor', 'Long Beach City Auditor'],
  ['City Prosecutor', 'Long Beach City Prosecutor'],
]);

/** Maps Long Beach citywide elected roles to canonical California municipal template titles. */
export function caLongBeachOfficeTitle(unitName: string, role: string): string | null {
  if (unitName !== 'Long Beach' && unitName !== 'Long Beach city') return null;
  return CITYWIDE_OFFICES.get(role) ?? null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Long Beach Officials page HTML into `DirectoryRow` entries for all 13
 * elected city officials. Returns null if cards are missing, duplicated, or count differs from
 * `expectedCount`.
 */
export function parseLongBeachOfficialsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = CA_LONGBEACH_ELECTED_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const titles = $('.official-details .official-title').toArray();
  if (titles.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of titles) {
    const rawName = words($(el).find('h3').first().text());
    const rawRole = words($(el).find('h4').first().text());
    if (rawName === '' || rawRole === '') continue;

    if (/^(?:City Manager|City Clerk)$/iu.test(rawRole)) continue;

    let officeTitle: string;
    let bodyName: string | null = null;
    let seat: string | null = null;

    const distMatch = DISTRICT_RE.exec(rawRole);
    if (distMatch !== null) {
      officeTitle = 'City Council Member';
      bodyName = 'City Council';
      seat = `District ${distMatch[1] ?? ''}`;
    } else if (CITYWIDE_OFFICES.has(rawRole)) {
      officeTitle = rawRole;
    } else {
      unread.push(`${rawRole} | ${rawName}`);
      continue;
    }

    const dedupeKey = `${officeTitle}|${seat ?? ''}`.toLowerCase();
    if (seen.has(dedupeKey)) return null;
    seen.add(dedupeKey);

    const cleanedName = rawName.replace(HONORIFIC_RE, '').trim();
    if (isExplicitVacancyText(cleanedName)) {
      rows.push(
        directoryRow({
          directory: CA_LONGBEACH_OFFICIALS.key,
          unit: { state: 'CA', name: 'Long Beach', kind: 'city', county: null },
          officeTitle,
          bodyName,
          seat,
          holder: null,
          vacant: true,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${rawRole} | ${rawName}`,
          readOn: source.readOn,
        }),
      );
      continue;
    }
    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unread.push(`${rawRole} | ${rawName}`);
      continue;
    }
    const holder = holderName(cleanedName);
    if (holder === null || hasUnsafeComma(cleanedName, holder)) {
      unread.push(`${rawRole} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: CA_LONGBEACH_OFFICIALS.key,
        unit: { state: 'CA', name: 'Long Beach', kind: 'city', county: null },
        officeTitle,
        bodyName,
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${rawRole} | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && rows.length !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.seat ?? ''}`.toLowerCase(),
      `${b.officeTitle ?? ''}|${b.seat ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Reads the City of Long Beach Officials directory through the fetcher. */
export async function readLongBeachOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_LONGBEACH_OFFICIALS.key;
  const file = await fetchBody(ctx, CA_LONGBEACH_OFFICIALS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseLongBeachOfficialsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
