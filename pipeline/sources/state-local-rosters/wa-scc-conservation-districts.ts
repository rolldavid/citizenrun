// Official Washington Conservation Districts directory and board meeting schedules from the
// Washington State Conservation Commission (`www.scc.wa.gov/find-your-conservation-district`).
//
// Reads all 45 Washington Conservation Districts, their governing body name (`Board of
// Supervisors`), official state profile page (`bodyPage`), and regular board meeting schedule
// (`meetingSchedule`). Any street address or phone number inside a meeting note is stripped so
// every output row passes `cleanRows` with zero contact PII (D-084).
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wa-scc-conservation-districts'] as const;

export const WA_SCC_DISTRICTS_URL = 'https://www.scc.wa.gov/find-your-conservation-district';

export const WA_SCC_CONSERVATION_DISTRICTS: DirectorySource = {
  key: 'wa-scc-conservation-districts',
  state: 'WA',
  name: 'Washington State Conservation Commission Conservation Districts Directory',
  publisher: 'Washington State Conservation Commission',
  url: WA_SCC_DISTRICTS_URL,
  hosts: ['www.scc.wa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['bodyName', 'meetingSchedule', 'bodyPage'],
  notes:
    'Single-page Washington State Conservation Commission directory covering all 45 Washington Conservation Districts with board meeting schedules and official profile links.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const DISTRICT_NAME_RE = /Conservation\s+District$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Strips any embedded street address, city/state location, phone, email, or PO box clause. */
function cleanMeetingSchedule(raw: string): string | null {
  const cleaned = words(
    raw
      .replace(/\b\d{3}[-.)\s]+\d{3}[-.\s]+\d{4}\b/gu, '')
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, '')
      .replace(/\bAll meetings take place at\s+[^.]+\.?/giu, '')
      .replace(/\bat\s+\d{2,6}\s+[^.;]+/giu, '')
      .replace(/,\s*\d{2,6}\s+[^.;]+/gu, '')
      .replace(/,\s*[A-Za-z .'-]+,\s*WA(?:\s+\d{5}(?:-\d{4})?)?\.?/gu, '')
      .replace(/\s+/gu, ' '),
  ).replace(/[,;:\s]+$/u, '');
  if (cleaned === '') return null;
  if (looksPersonal(cleaned)) {
    const safeSentences = cleaned
      .split(/(?<=[.!?])\s+/u)
      .filter((s) => s !== '' && !looksPersonal(s));
    const joined = words(safeSentences.join(' '));
    return joined === '' || looksPersonal(joined) ? null : joined;
  }
  return cleaned;
}

/**
 * Parses the Washington SCC Find Your Conservation District HTML page into `DirectoryRow` entries.
 * Returns null if no district cards are found or `readOn` is invalid.
 */
export function parseWaSccDistrictsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const items = $('.w-dyn-item').toArray();
  if (items.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const itemEl of items) {
    const item = $(itemEl);
    const link = item.find('a.cd-link').first();
    const rawName = words(link.text());
    const rawHref = words(link.attr('href') ?? '');
    if (rawName === '' || !DISTRICT_NAME_RE.test(rawName)) continue;

    let bodyPage: string | null = null;
    if (rawHref !== '') {
      try {
        bodyPage = officialUrl(new URL(rawHref, source.sourceUrl).href);
      } catch {
        bodyPage = null;
      }
    }

    const rawMeeting = words(item.find('.cd-meeting-details').first().text());
    const meetingSchedule = rawMeeting === '' ? null : cleanMeetingSchedule(rawMeeting);

    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: WA_SCC_CONSERVATION_DISTRICTS.key,
        unit: { state: 'WA', name: rawName, kind: 'special_district', county: null },
        bodyName: 'Board of Supervisors',
        meetingSchedule,
        bodyPage,
        sourceUrl: source.sourceUrl,
        quote: words(`${rawName}${meetingSchedule ? ` | ${meetingSchedule}` : ''}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Washington SCC Conservation Districts page through the fetcher. */
export async function readWaSccConservationDistricts(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_SCC_CONSERVATION_DISTRICTS.key;
  const file = await fetchBody(ctx, WA_SCC_DISTRICTS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWaSccDistrictsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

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
