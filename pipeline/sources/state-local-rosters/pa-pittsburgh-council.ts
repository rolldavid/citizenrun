// Pittsburgh sitting elected City Council Members from the City of Pittsburgh's official
// City Council Districts directory
// (`https://www.pittsburghpa.gov/City-Government/The-City-Council/Districts`).
//
// Under the Pittsburgh Home Rule Charter, voters elect 9 single-member district Council Members
// (Districts 1–9) to four-year terms. Reads only each member card's `<h2 class="list-item-title">`
// heading; telephone numbers, email addresses, and social media links are ignored at parse.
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

export const SOURCE_IDS = ['pa-pittsburgh-council'] as const;

export const PA_PITTSBURGH_COUNCIL_URL =
  'https://www.pittsburghpa.gov/City-Government/The-City-Council/Districts';
export const PA_PITTSBURGH_SEAT_COUNT = 9;

export const PA_PITTSBURGH_COUNCIL: DirectorySource = {
  key: 'pa-pittsburgh-council',
  state: 'PA',
  name: 'City of Pittsburgh City Council Districts Directory',
  publisher: 'City of Pittsburgh',
  url: PA_PITTSBURGH_COUNCIL_URL,
  hosts: ['www.pittsburghpa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.pittsburghpa.gov/Footer-Menu/Privacy-Policy',
    sentence:
      'City of Pittsburgh Privacy Policy addresses visitor privacy with no restriction on automated reading or reuse of published council rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official City of Pittsburgh City Council Districts directory covering all 9 sitting elected Council Members (Districts 1–9); phone numbers and email links are dropped at parse.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const MEMBER_HEADING_RE = /^(.+?),\s*District\s+([1-9])$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Pittsburgh City Council Districts HTML into `DirectoryRow` entries for
 * Districts 1–9. Returns null if headings are missing, duplicated, or count differs from
 * `expectedCount`.
 */
export function parsePittsburghCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = PA_PITTSBURGH_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const headings = $('h2.list-item-title').toArray();
  if (headings.length === 0) return null;

  const seenDistricts = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of headings) {
    const text = words($(el).text());
    const match = MEMBER_HEADING_RE.exec(text);
    if (match === null) continue;

    const rawName = words(match[1] ?? '');
    const distNum = match[2] ?? '';
    if (seenDistricts.has(distNum)) return null;
    seenDistricts.add(distNum);

    const seat = `District ${distNum}`;
    if (isExplicitVacancyText(rawName)) {
      rows.push(
        directoryRow({
          directory: PA_PITTSBURGH_COUNCIL.key,
          unit: { state: 'PA', name: 'Pittsburgh', kind: 'city', county: null },
          officeTitle: 'Council Member',
          bodyName: 'City Council',
          seat,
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
      unread.push(`${seat} | ${text}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${text}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: PA_PITTSBURGH_COUNCIL.key,
        unit: { state: 'PA', name: 'Pittsburgh', kind: 'city', county: null },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: text,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && rows.length !== expectedCount) return null;
  rows.sort((a, b) => byteOrder((a.seat ?? '').toLowerCase(), (b.seat ?? '').toLowerCase()));
  return { rows, unread };
}

/** Reads the City of Pittsburgh City Council Districts directory through the fetcher. */
export async function readPittsburghCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_PITTSBURGH_COUNCIL.key;
  const file = await fetchBody(ctx, PA_PITTSBURGH_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'PA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parsePittsburghCouncilHtml(html, {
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
