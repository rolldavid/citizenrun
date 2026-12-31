// Yuma County Education Service Agency (Arizona) school governing board members
// (`az-yuma-school-boards`), reading `https://yumaesa.org/board-members.html` (nine Yuma County
// school districts, 45 seats with printed term expiration dates).
//
// Guards:
// - Drops any member whose printed term end is beyond the reader's one-year floor
//   (`isTermEndBeyondReaderFloor`), keeping printed `termEnd` dates (including 2026-12-31) on
//   emitted rows so stage 9 decides past-term holds and Jan-1 turnover.
// - Strips all email addresses, phone numbers, and street addresses in memory.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['az-yuma-school-boards'] as const;

export const AZ_YUMA_SCHOOL_BOARDS_URL = 'https://yumaesa.org/board-members.html';

export const AZ_YUMA_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AZ',
  name: 'Yuma County ESA School Governing Board Members Directory',
  publisher: 'Yuma County School Superintendent / Education Service Agency',
  url: AZ_YUMA_SCHOOL_BOARDS_URL,
  hosts: ['yumaesa.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Reads governing board members and term ends for nine Yuma County school districts from yumaesa.org/board-members.html. Drops expired terms (including Dec 31, 2026 expirations starting Jan 1, 2027) and strips all contact fields in memory.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const DISTRICT_HEADING_RE =
  /^([A-Za-z0-9 .'-]+?(?:Elementary|Unified|Union High|High|School)\s+(?:School\s+)?District(?:\s*(?:#|No\.?)\s*\d+)?)\b/iu;

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function parseTermEnd(raw: string): string | null {
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(raw);
  if (iso?.[1] !== undefined) return iso[1];
  const mdy = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(raw);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    return `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }
  const monthDayYear =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      raw,
    );
  if (
    monthDayYear?.[1] !== undefined &&
    monthDayYear[2] !== undefined &&
    monthDayYear[3] !== undefined
  ) {
    const month = MONTHS[monthDayYear[1].toLowerCase()];
    if (month !== undefined) {
      return `${monthDayYear[3]}-${month}-${monthDayYear[2].padStart(2, '0')}`;
    }
  }
  // Arizona school board terms end December 31 of the printed year (A.R.S. § 15-427).
  const yearOnly = /\b(20[2-3]\d)\b/u.exec(raw);
  if (yearOnly?.[1] !== undefined) return `${yearOnly[1]}-12-31`;
  return null;
}

function stripContactAndRole(raw: string): { readonly name: string; readonly role: string | null } {
  const cleaned = words(
    raw
      .replace(/\S+@\S+/gu, '')
      .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\b(?:term\s+ends?|expires?)\s*:?.*$/iu, ''),
  );
  const roleMatch =
    /\b(Board\s+President|President|Vice\s+President|Clerk|Member|Secretary)\b/iu.exec(cleaned);
  const role = roleMatch?.[1] ? words(roleMatch[1]) : null;
  const name = words(
    cleaned
      .replace(
        /[-–—,|]\s*(?:Board\s+President|President|Vice\s+President|Clerk|Member|Secretary)\b.*$/iu,
        '',
      )
      .replace(
        /^(?:Board\s+President|President|Vice\s+President|Clerk|Member|Secretary)\s*[-–—,:]\s*/iu,
        '',
      )
      .replace(/\(\s*(?:20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}).*?\)/gu, '')
      .replace(/\b(?:20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|20[2-3]\d)\b/gu, '')
      .replace(/[-–—,|:\s]+$/u, ''),
  );
  return { name, role };
}

/** Parses `yumaesa.org/board-members.html` into current `DirectoryRow` records. */
export function parseAzYumaSchoolBoardsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly skippedExpired: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let skippedExpired = 0;
  let currentDistrict = '';

  const pushMember = (rawName: string, rawTerm: string, rawRole = ''): void => {
    if (currentDistrict === '') return;
    if (/\b(?:vacant|open|tbd|superintendent|secretary\s+to)\b/iu.test(`${rawName} ${rawRole}`)) {
      return;
    }
    const termEnd = parseTermEnd(rawTerm || rawName);
    if (isTermEndBeyondReaderFloor(termEnd, source.readOn)) {
      skippedExpired += 1;
      return;
    }
    const { name, role } = stripContactAndRole(rawName);
    const holder = holderName(name);
    if (holder === null) {
      if (name !== '') unread.push(`${currentDistrict} | ${name}`);
      return;
    }
    const key = `${currentDistrict.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: AZ_YUMA_SCHOOL_BOARDS.key,
        unit: {
          state: 'AZ',
          name: currentDistrict,
          kind: 'school_district',
          county: 'Yuma County',
        },
        officeTitle: 'Governing Board Member',
        bodyName: 'Governing Board',
        holder,
        role: rawRole !== '' ? words(rawRole) : role,
        termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${currentDistrict} | ${holder.full}${termEnd !== null ? ` | Term ends ${termEnd}` : ''}`,
        readOn: source.readOn,
      }),
    );
  };

  $('h1, h2, h3, h4, h5, strong, b, tr, li, p').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'tr') {
      const cells = $(el)
        .find('th, td')
        .toArray()
        .map((c) => words($(c).text()));
      if (cells.length === 0) return;
      const joined = cells.join(' ');
      const heading = DISTRICT_HEADING_RE.exec(cells[0] ?? '');
      if (heading?.[1] !== undefined && cells.length <= 2 && !/\d{4}/u.test(cells[1] ?? '')) {
        currentDistrict = words(heading[1]);
        return;
      }
      if (/^(?:name|member|board\s+member|office|term)\b/iu.test(cells[0] ?? '')) return;
      if (cells.length >= 2) {
        const termCell = cells.find((c) => /20\d{2}/u.test(c)) ?? joined;
        const roleCell =
          cells.find((c, i) => i > 0 && /\b(?:president|clerk|member)\b/iu.test(c)) ?? '';
        pushMember(cells[0] ?? '', termCell, roleCell);
      }
      return;
    }

    const text = words($(el).text());
    if (text === '') return;
    const heading = DISTRICT_HEADING_RE.exec(text);
    if (heading?.[1] !== undefined && text.length <= 120) {
      currentDistrict = words(heading[1]);
      return;
    }
    if ((tag === 'li' || tag === 'p') && currentDistrict !== '') {
      if (
        /\b(?:superintendent|address|phone|fax|website|meeting)\b/iu.test(text) &&
        !/20\d{2}/u.test(text)
      ) {
        return;
      }
      pushMember(text, text);
    }
  });

  if (rows.length === 0 && skippedExpired === 0) return null;
  return { rows, skippedExpired, unread };
}

/** Reads `yumaesa.org/board-members.html` through the fetcher. */
export async function readAzYumaSchoolBoards(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_YUMA_SCHOOL_BOARDS.key;
  const file = await fetchBody(ctx, AZ_YUMA_SCHOOL_BOARDS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AZ',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseAzYumaSchoolBoardsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || (parsed.rows.length === 0 && parsed.skippedExpired === 0)) {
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
