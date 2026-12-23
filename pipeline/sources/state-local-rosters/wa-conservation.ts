// Washington Conservation Districts directory and board meeting schedules from the Washington
// State Conservation Commission (`https://www.scc.wa.gov/conservation-district-map`).
//
// Covers all 45 Washington Conservation Districts in a single HTTP request. Extracts each
// district's official name, SCC profile URL (`officePage`), and regular board meeting schedule,
// stripping any embedded street addresses, PO boxes, phones, or emails so zero contact details
// are retained.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wa-conservation-districts'] as const;

export const WA_CONSERVATION_URL = 'https://www.scc.wa.gov/conservation-district-map';
export const WA_CONSERVATION_COUNT = 45;

export const WA_CONSERVATION_DISTRICTS: DirectorySource = {
  key: 'wa-conservation-districts',
  state: 'WA',
  name: 'Washington State Conservation Commission District Directory',
  publisher: 'Washington State Conservation Commission',
  url: WA_CONSERVATION_URL,
  hosts: ['www.scc.wa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.scc.wa.gov/privacy-policy',
    sentence:
      'Because the content on this site is considered public information (except secure services), it may be copied, downloaded, or distributed.',
    readOn: '2026-12-22',
  },
  fields: ['bodyName', 'meetingSchedule', 'officePage'],
  notes:
    'Single-page Washington State Conservation Commission directory covering all 45 Washington Conservation Districts with board meeting schedules and SCC profile pages. Street addresses and contact strings are stripped at parse.',
};

const MAX_PAGE_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Removes embedded street addresses or location clauses from a Washington Conservation District
 * meeting notice so only the meeting cadence/time remains and no contact details are retained.
 */
export function sanitizeWaMeetingSchedule(raw: string): string | null {
  let text = words(raw);
  if (text === '') return null;
  if (looksPersonal(text)) {
    const trimmed = words(
      text
        .replace(
          /\s+(?:located\s+)?at\s+(?:the\s+)?(?:district|usda|county|city|public|community|fire|post|grange|library|courthouse|service|conservation|\d{1,6}\s+[A-Za-z])[\s\S]*$/iu,
          '',
        )
        .replace(/,\s*\d{1,6}\s+[\s\S]*$/iu, '')
        .replace(/[,;\s]+$/u, ''),
    );
    text = trimmed;
  }
  if (text === '' || looksPersonal(text)) return null;
  // Require at least a day/week/month/time word so empty location stubs are not emitted.
  if (
    !/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|month|week|a\.?m\.?|p\.?m\.?|noon|quarter|bi-?monthly|annual)\b/iu.test(
      text,
    )
  ) {
    return null;
  }
  return text.length > 220 ? text.slice(0, 220).trim() : text;
}

/**
 * Parses the Washington State Conservation Commission directory HTML into `DirectoryRow` entries
 * for all Washington Conservation Districts.
 */
export function parseWaConservationHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = WA_CONSERVATION_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const items = $('#directory .collection-item').toArray();
  if (items.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of items) {
    const link = $(el).find('a.cd-link').first();
    const name = words(link.text());
    const href = words(link.attr('href') ?? '');
    if (name === '' || !/Conservation\s+District$/iu.test(name)) {
      unread.push(`invalid_district:${name}`);
      continue;
    }
    const key = name.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    let officePage: string | null = null;
    if (href !== '' && URL.canParse(href, source.sourceUrl)) {
      officePage = officialUrl(new URL(href, source.sourceUrl).href);
    }

    const rawMeeting = words($(el).find('p.cd-meeting-details').first().text());
    const meetingSchedule = sanitizeWaMeetingSchedule(rawMeeting);
    if (meetingSchedule === null && officePage === null) {
      unread.push(`empty:${name}`);
      continue;
    }

    const quote =
      meetingSchedule !== null ? `${name} | ${meetingSchedule}` : `${name} | ${officePage ?? ''}`;
    rows.push(
      directoryRow({
        directory: WA_CONSERVATION_DISTRICTS.key,
        unit: { state: 'WA', name, kind: 'special_district', county: null },
        bodyName: 'Board of Supervisors',
        meetingSchedule,
        officePage,
        sourceUrl: source.sourceUrl,
        quote,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && rows.length !== expectedCount) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Fetches and parses the Washington State Conservation Commission District Directory page. */
export async function readWaConservationDistricts(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_CONSERVATION_DISTRICTS.key;
  const file = await fetchBody(ctx, WA_CONSERVATION_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'WA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWaConservationHtml(html, {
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
