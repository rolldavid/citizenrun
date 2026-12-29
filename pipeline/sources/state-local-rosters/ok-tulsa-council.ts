// Tulsa sitting elected City Councilors from the Tulsa City Council's official Councilors page
// (`https://www.tulsacouncil.org/councilors`).
//
// Under the Tulsa City Charter, voters elect 9 district City Councilors (Districts 1–9) to
// two-year terms. Reads only the paired name and `District <1-9>` text blocks; zero contact
// data is parsed or retained.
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

export const SOURCE_IDS = ['ok-tulsa-councilors'] as const;

export const OK_TULSA_COUNCIL_URL = 'https://www.tulsacouncil.org/councilors';
export const OK_TULSA_SEAT_COUNT = 9;

export const OK_TULSA_COUNCIL: DirectorySource = {
  key: 'ok-tulsa-councilors',
  state: 'OK',
  name: 'Tulsa City Council — Councilors Directory',
  publisher: 'Tulsa City Council',
  url: OK_TULSA_COUNCIL_URL,
  hosts: ['www.tulsacouncil.org'],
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
    'Official Tulsa City Council directory listing all 9 sitting elected City Councilors (Districts 1–9); carries zero personal contact data.',
};

const MAX_BYTES = 3_500_000;
const IsoDateSchema = z.iso.date();

const DISTRICT_RE = /^District\s+([1-9])$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|learn\s+more)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Tulsa City Council Councilors HTML into `DirectoryRow` entries for Districts 1–9.
 * Pairs each `District <1-9>` paragraph with the immediately preceding name paragraph.
 */
export function parseTulsaCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = OK_TULSA_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const paragraphs = $('p')
    .toArray()
    .map((el) => words($(el).text()))
    .filter((text) => text !== '' && !/^Learn More$/iu.test(text));

  const seenDistricts = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (let i = 1; i < paragraphs.length; i += 1) {
    const line = paragraphs[i] ?? '';
    const match = DISTRICT_RE.exec(line);
    if (match === null) continue;
    const distNum = match[1] ?? '';
    if (seenDistricts.has(distNum)) continue;

    const rawName = paragraphs[i - 1] ?? '';
    const seat = `District ${distNum}`;
    if (isExplicitVacancyText(rawName)) {
      seenDistricts.add(distNum);
      rows.push(
        directoryRow({
          directory: OK_TULSA_COUNCIL.key,
          unit: { state: 'OK', name: 'Tulsa', kind: 'city', county: null },
          officeTitle: 'City Councilor',
          bodyName: 'City Council',
          seat,
          holder: null,
          vacant: true,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${rawName} | ${seat}`,
          readOn: source.readOn,
        }),
      );
      continue;
    }
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    seenDistricts.add(distNum);
    rows.push(
      directoryRow({
        directory: OK_TULSA_COUNCIL.key,
        unit: { state: 'OK', name: 'Tulsa', kind: 'city', county: null },
        officeTitle: 'City Councilor',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${rawName} | ${seat}`,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && rows.length !== expectedCount) return null;
  rows.sort((a, b) => byteOrder((a.seat ?? '').toLowerCase(), (b.seat ?? '').toLowerCase()));
  return { rows, unread };
}

/** Reads the Tulsa City Council Councilors directory through the fetcher. */
export async function readTulsaCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OK_TULSA_COUNCIL.key;
  const file = await fetchBody(ctx, OK_TULSA_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OK',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseTulsaCouncilHtml(html, {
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
