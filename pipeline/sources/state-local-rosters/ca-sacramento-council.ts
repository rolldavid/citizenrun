// Sacramento sitting elected Mayor and City Council Members from the City of Sacramento's
// official Mayor and Council directory (`https://www.cityofsacramento.gov/mayor-council`).
//
// Under the Sacramento City Charter, voters elect a Mayor citywide and 8 district City Council
// Members (Districts 1–8) to four-year terms. Reads only the Mayor and District 1–8 link labels;
// zero contact data is parsed or retained.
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

export const SOURCE_IDS = ['ca-sacramento-council'] as const;

export const CA_SACRAMENTO_COUNCIL_URL = 'https://www.cityofsacramento.gov/mayor-council';
export const CA_SACRAMENTO_SEAT_COUNT = 9;

export const CA_SACRAMENTO_COUNCIL: DirectorySource = {
  key: 'ca-sacramento-council',
  state: 'CA',
  name: 'City of Sacramento Mayor and Council Directory',
  publisher: 'City of Sacramento',
  url: CA_SACRAMENTO_COUNCIL_URL,
  hosts: ['www.cityofsacramento.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.cityofsacramento.gov/city-government/web-policies',
    sentence:
      'City of Sacramento web policies cite the California Public Records Act with no restriction on automated reading or reuse of published council rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official City of Sacramento Mayor and Council directory listing the sitting Mayor and all 8 elected district Council Members (Districts 1–8); carries zero personal contact data.',
};

const MAX_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

const MAYOR_LABEL_RE = /^Mayor\s+(.+)$/iu;
const DISTRICT_LABEL_RE = /^District\s+([1-8])\s*[-–—]\s*(.+)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|events|calendar|home|page|mayor)\b/iu;

/** Maps Sacramento's Mayor row to its canonical California municipal template title. */
export function caSacramentoOfficeTitle(unitName: string, role: string): string | null {
  if ((unitName === 'Sacramento' || unitName === 'Sacramento city') && role === 'Mayor') {
    return 'Mayor of Sacramento';
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Sacramento Mayor and Council page HTML into `DirectoryRow` entries for the
 * Mayor and Districts 1–8.
 */
export function parseSacramentoCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = CA_SACRAMENTO_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('a[href]').toArray()) {
    const href = words($(el).attr('href') ?? '').toLowerCase();
    if (!href.includes('/mayor-council/')) continue;
    const label = words($(el).text());
    if (label === '') continue;

    const mayorMatch = MAYOR_LABEL_RE.exec(label);
    const distMatch = DISTRICT_LABEL_RE.exec(label);

    if (mayorMatch !== null && /\/mayor-council\/mayor(?:$|\/)/u.test(href)) {
      if (seenSeats.has('mayor')) continue;
      const rawName = words(mayorMatch[1] ?? '');
      if (isExplicitVacancyText(rawName)) {
        seenSeats.add('mayor');
        rows.push(
          directoryRow({
            directory: CA_SACRAMENTO_COUNCIL.key,
            unit: { state: 'CA', name: 'Sacramento', kind: 'city', county: null },
            officeTitle: 'Mayor',
            bodyName: null,
            seat: null,
            holder: null,
            vacant: true,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: label,
            readOn: source.readOn,
          }),
        );
        continue;
      }
      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
        unread.push(label);
        continue;
      }
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(label);
        continue;
      }
      seenSeats.add('mayor');
      rows.push(
        directoryRow({
          directory: CA_SACRAMENTO_COUNCIL.key,
          unit: { state: 'CA', name: 'Sacramento', kind: 'city', county: null },
          officeTitle: 'Mayor',
          bodyName: null,
          seat: null,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: label,
          readOn: source.readOn,
        }),
      );
      continue;
    }

    if (distMatch !== null && /\/mayor-council\/district-[1-8](?:$|\/)/u.test(href)) {
      const num = distMatch[1] ?? '';
      const seatKey = `district-${num}`;
      if (seenSeats.has(seatKey)) continue;
      const rawName = words(distMatch[2] ?? '');
      if (isExplicitVacancyText(rawName)) {
        seenSeats.add(seatKey);
        rows.push(
          directoryRow({
            directory: CA_SACRAMENTO_COUNCIL.key,
            unit: { state: 'CA', name: 'Sacramento', kind: 'city', county: null },
            officeTitle: 'City Council Member',
            bodyName: 'City Council',
            seat: `District ${num}`,
            holder: null,
            vacant: true,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: label,
            readOn: source.readOn,
          }),
        );
        continue;
      }
      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) continue;
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(label);
        continue;
      }
      seenSeats.add(seatKey);
      rows.push(
        directoryRow({
          directory: CA_SACRAMENTO_COUNCIL.key,
          unit: { state: 'CA', name: 'Sacramento', kind: 'city', county: null },
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          seat: `District ${num}`,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: label,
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

/** Reads the City of Sacramento Mayor and Council directory through the fetcher. */
export async function readSacramentoCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SACRAMENTO_COUNCIL.key;
  const file = await fetchBody(ctx, CA_SACRAMENTO_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseSacramentoCouncilHtml(html, {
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
