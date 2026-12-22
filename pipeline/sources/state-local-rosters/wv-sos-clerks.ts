// West Virginia sitting elected county clerks from the West Virginia Secretary of State's
// County Clerk Directory (`sos.wv.gov/west-virginia-county-clerk-directory`). Under West Virginia
// Constitution Article IX, Section 11, each of West Virginia's 55 counties elects a Clerk of the
// County Commission (County Clerk) for a six-year term.
//
// Reads only the `County` and `Clerk` columns of the published directory table; street addresses,
// PO boxes, phone numbers, fax numbers, and email addresses are never parsed or retained.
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

export const SOURCE_IDS = ['wv-sos-county-clerks'] as const;

export const WV_CLERKS_URL = 'https://sos.wv.gov/west-virginia-county-clerk-directory';
export const WV_COUNTY_COUNT = 55;

export const WV_SOS_CLERKS: DirectorySource = {
  key: 'wv-sos-county-clerks',
  state: 'WV',
  name: 'West Virginia County Clerk Directory',
  publisher: 'West Virginia Secretary of State',
  url: WV_CLERKS_URL,
  hosts: ['sos.wv.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.wv.gov/policies/legal-notices',
    sentence:
      'The state legal notices state no limit on reading or reuse of public officer listings.',
    readOn: '2026-12-21',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official directory of all 55 elected West Virginia county clerks published by the Secretary of State. Address, phone, fax and email columns are dropped at parse.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|clerk|county)\b/iu;

const NON_ELECTED_CLERK_ANNOTATION = /,\s*(?:elections?\s+clerk|deputy\s+clerk|interim|acting)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a West Virginia SOS County Clerk row to its canonical template title (`<County> Clerk`). */
export function wvSosClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'County Clerk') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Clerk`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the West Virginia Secretary of State County Clerk Directory HTML into `DirectoryRow`
 * entries. Returns null if the expected `County` / `Clerk` table is missing, malformed, has
 * duplicate counties, or does not match `expectedCount`.
 */
export function parseWvCountyClerksHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = WV_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  let targetTable: ReturnType<typeof $> | null = null;
  let countyCol = -1;
  let clerkCol = -1;

  for (const tableEl of $('table').toArray()) {
    const table = $(tableEl);
    const headerRow = table.find('tr').first();
    const headers = headerRow
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    const cIdx = headers.indexOf('county');
    const nIdx = headers.indexOf('clerk');
    if (cIdx >= 0 && nIdx >= 0) {
      targetTable = table;
      countyCol = cIdx;
      clerkCol = nIdx;
      break;
    }
  }

  if (targetTable === null) return null;

  const dataRows = targetTable.find('tr').toArray().slice(1);
  if (expectedCount !== null && dataRows.length !== expectedCount) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const tr of dataRows) {
    const cells = $(tr).find('td, th').toArray();
    const rawCounty = words($(cells[countyCol]).text()).replace(/\s+County$/iu, '');
    const rawClerk = words($(cells[clerkCol]).text());
    if (rawCounty === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(rawCounty)) {
      unread.push(`invalid_county:${rawCounty}`);
      continue;
    }
    const countyName = `${rawCounty} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    if (NON_ELECTED_CLERK_ANNOTATION.test(rawClerk)) {
      // Directory occasionally lists a county's appointed Elections Clerk instead of the
      // elected County Clerk; exclude cleanly rather than misassigning the elected seat.
      continue;
    }
    if (rawClerk === '' || BLOCKED_NAME.test(rawClerk)) {
      unread.push(`${countyName} | ${rawClerk}`);
      continue;
    }
    const holder = holderName(rawClerk);
    if (holder === null || hasUnsafeComma(rawClerk, holder)) {
      unread.push(`${countyName} | ${rawClerk}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: WV_SOS_CLERKS.key,
        unit: { state: 'WV', name: countyName, kind: 'county', county: null },
        officeTitle: 'County Clerk',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | County Clerk | ${rawClerk}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the West Virginia Secretary of State County Clerk Directory through the fetcher. */
export async function readWvCountyClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WV_SOS_CLERKS.key;
  const file = await fetchBody(ctx, WV_CLERKS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WV',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWvCountyClerksHtml(html, {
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
