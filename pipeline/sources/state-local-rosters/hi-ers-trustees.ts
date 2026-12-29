// Employees' Retirement System of the State of Hawaii (ERS) member-elected Board of Trustees
// roster (`https://ers.ehawaii.gov/resources/board-of-trustees/ers-board-of-trustees`). Under
// HRS § 88-24(2), four of the eight trustees are elected by system members and retirees to
// six-year terms expiring on January 1.
//
// Reads ONLY the "Board Member Elected" table (excluding appointed and ex-officio trustees),
// strips honorific prefixes (`Dr.`, `Mr.`, `Ms.`, `Mrs.`), and records exact term start and end
// dates. Zero contact details are parsed or retained.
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
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['hi-ers'] as const;

export const HI_ERS_TRUSTEES_URL =
  'https://ers.ehawaii.gov/resources/board-of-trustees/ers-board-of-trustees';
export const HI_ERS_ELECTED_COUNT = 4;
export const HI_ERS_OFFICE_TITLE =
  'Member Trustee, Employees Retirement System of the State of Hawaii';

export const HI_ERS_TRUSTEES: DirectorySource = {
  key: 'hi-ers',
  state: 'HI',
  name: 'Employees Retirement System Board of Trustees',
  publisher: 'Employees Retirement System of the State of Hawaii',
  url: HI_ERS_TRUSTEES_URL,
  hosts: ['ers.ehawaii.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://portal.ehawaii.gov/page/terms-of-use/',
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection', 'termYears', 'termStart', 'termEnd'],
  notes:
    'Official ERS Board of Trustees table of the four member-elected trustees with exact term start and January 1 expiration dates. Excludes appointed and ex-officio trustees; zero contact data retained.',
};

const STATE_HI_UNIT: DirectoryUnit = {
  state: 'HI',
  name: 'Hawaii',
  kind: null,
  county: null,
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();
const HONORIFIC_RE = /^(?:Dr|Mr|Mrs|Ms|Miss|Hon|Rev|Prof)\.?\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|deceased)\b/iu;

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
});

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseMonthDayYear(raw: string): string | null {
  const cleaned = words(raw).replace(/\*+$/u, '').trim();
  const match = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/u.exec(cleaned);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return null;
  const month = MONTHS[match[1].toLowerCase()];
  if (month === undefined) return null;
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (!Number.isSafeInteger(day) || day < 1 || day > 31 || !Number.isSafeInteger(year)) return null;
  const iso = `${String(year)}-${month}-${String(day).padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

function stripHonorifics(raw: string): string {
  let out = words(raw)
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .trim();
  while (HONORIFIC_RE.test(out)) {
    out = out.replace(HONORIFIC_RE, '').trim();
  }
  return words(out);
}

/**
 * Parses the "Board Member Elected" table on the ERS Board of Trustees HTML page into
 * `DirectoryRow` entries for the four member-elected trustees.
 */
export function parseHiErsTrusteesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = HI_ERS_ELECTED_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const tables = $('table').toArray();
  if (tables.length === 0) return null;

  const electedTable = tables.find((table) => {
    const headerCells = $(table)
      .find('tr')
      .first()
      .find('th, td')
      .map((_, cell) => words($(cell).text()))
      .get();
    return headerCells.some(
      (cell) => /\bBoard\s+Member\s+Elected\b/iu.test(cell) && !/\bAppointed\b/iu.test(cell),
    );
  });
  if (electedTable === undefined) return null;

  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  $(electedTable)
    .find('tr')
    .slice(1)
    .each((_, tr) => {
      const cells = $(tr)
        .find('td')
        .map((__, td) => words($(td).text()))
        .get();
      if (cells.length < 3) return;
      const rawName = cells[0] ?? '';
      const rawStart = cells[1] ?? '';
      const rawEnd = cells[2] ?? '';
      if (rawName === '' || /^board\s+member/iu.test(rawName)) return;

      const cleanedName = stripHonorifics(rawName);
      if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
        unread.push(rawName);
        return;
      }

      const holder = holderName(cleanedName);
      if (holder === null || hasUnsafeComma(cleanedName, holder)) {
        unread.push(rawName);
        return;
      }

      const key = holder.full.toLowerCase();
      if (seenNames.has(key)) return;
      seenNames.add(key);

      const termStart = parseMonthDayYear(rawStart);
      const termEnd = parseMonthDayYear(rawEnd);

      rows.push(
        directoryRow({
          directory: HI_ERS_TRUSTEES.key,
          unit: STATE_HI_UNIT,
          officeTitle: HI_ERS_OFFICE_TITLE,
          bodyName: 'Employees Retirement System of the State of Hawaii Board of Trustees',
          holder,
          selection: 'elected',
          termYears: 6,
          termStart,
          termEnd,
          sourceUrl: source.sourceUrl,
          quote: `${holder.full} | ${rawStart} – ${rawEnd}`,
          readOn: source.readOn,
        }),
      );
    });

  if (expectedCount !== null && rows.length !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  return { rows, unread };
}

/** Fetches and parses the ERS member-elected Board of Trustees roster. */
export async function readHiErsTrustees(ctx: RunContext): Promise<DirectoryRead> {
  const directory = HI_ERS_TRUSTEES.key;
  const file = await fetchBody(ctx, HI_ERS_TRUSTEES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'HI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseHiErsTrusteesHtml(html, {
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
