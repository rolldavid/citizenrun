// Miami sitting elected Mayor and City Commissioners from the City of Miami's official City
// Officials directory (`https://www.miami.gov/My-Government/City-Officials`).
//
// Under the Miami City Charter, voters elect a Mayor citywide and 5 single-member district City
// Commissioners (Districts 1–5) to four-year terms. Reads only the Mayor and District 1–5
// Commissioner link labels; appointed City Attorney and contact details are ignored at parse.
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

export const SOURCE_IDS = ['fl-miami-officials'] as const;

export const FL_MIAMI_OFFICIALS_URL = 'https://www.miami.gov/My-Government/City-Officials';
export const FL_MIAMI_ELECTED_COUNT = 6;

export const FL_MIAMI_OFFICIALS: DirectorySource = {
  key: 'fl-miami-officials',
  state: 'FL',
  name: 'City of Miami Elected City Officials Directory',
  publisher: 'City of Miami',
  url: FL_MIAMI_OFFICIALS_URL,
  hosts: ['www.miami.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official City of Miami directory listing all 6 sitting elected officials (Mayor and Districts 1–5 Commissioners); excludes appointed City Attorney and carries zero personal contact data.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const MAYOR_RE = /^Mayor\s+(.+)$/iu;
const COMMISSIONER_RE = /^District\s+([1-5])\s+Commissioner\s+(.+)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|commissioner|district|mayor|elected)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Miami City Officials HTML into `DirectoryRow` entries for the Mayor and
 * Districts 1–5 Commissioners.
 */
export function parseMiamiOfficialsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = FL_MIAMI_ELECTED_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('a, h2, h3, h4').toArray()) {
    const text = words($(el).text());
    if (text === '' || text.length > 90) continue;

    const mayorMatch = MAYOR_RE.exec(text);
    const commMatch = COMMISSIONER_RE.exec(text);

    if (mayorMatch !== null) {
      if (seenSeats.has('mayor')) continue;
      const rawName = words(mayorMatch[1] ?? '');
      if (isExplicitVacancyText(rawName)) {
        seenSeats.add('mayor');
        rows.push(
          directoryRow({
            directory: FL_MIAMI_OFFICIALS.key,
            unit: { state: 'FL', name: 'Miami', kind: 'city', county: null },
            officeTitle: 'Mayor',
            bodyName: null,
            seat: null,
            holder: null,
            vacant: true,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: text,
            readOn: source.readOn,
          }),
        );
        continue;
      }
      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) continue;
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(text);
        continue;
      }
      seenSeats.add('mayor');
      rows.push(
        directoryRow({
          directory: FL_MIAMI_OFFICIALS.key,
          unit: { state: 'FL', name: 'Miami', kind: 'city', county: null },
          officeTitle: 'Mayor',
          bodyName: null,
          seat: null,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: text,
          readOn: source.readOn,
        }),
      );
      continue;
    }

    if (commMatch !== null) {
      const distNum = commMatch[1] ?? '';
      const seatKey = `district-${distNum}`;
      if (seenSeats.has(seatKey)) continue;
      const rawName = words(commMatch[2] ?? '');
      if (isExplicitVacancyText(rawName)) {
        seenSeats.add(seatKey);
        rows.push(
          directoryRow({
            directory: FL_MIAMI_OFFICIALS.key,
            unit: { state: 'FL', name: 'Miami', kind: 'city', county: null },
            officeTitle: 'City Commissioner',
            bodyName: 'City Commission',
            seat: `District ${distNum}`,
            holder: null,
            vacant: true,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: text,
            readOn: source.readOn,
          }),
        );
        continue;
      }
      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
        unread.push(text);
        continue;
      }
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(text);
        continue;
      }
      seenSeats.add(seatKey);
      rows.push(
        directoryRow({
          directory: FL_MIAMI_OFFICIALS.key,
          unit: { state: 'FL', name: 'Miami', kind: 'city', county: null },
          officeTitle: 'City Commissioner',
          bodyName: 'City Commission',
          seat: `District ${distNum}`,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: text,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (expectedCount !== null && seenSeats.size !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.seat ?? ''}`.toLowerCase(),
      `${b.officeTitle ?? ''}|${b.seat ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Reads the City of Miami Elected City Officials directory through the fetcher. */
export async function readMiamiOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_MIAMI_OFFICIALS.key;
  const file = await fetchBody(ctx, FL_MIAMI_OFFICIALS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMiamiOfficialsHtml(html, {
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
