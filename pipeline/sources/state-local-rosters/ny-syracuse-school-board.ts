// Syracuse City School District Board of Education roster reader
// (`https://www.syracusecityschools.com/boe`): reads the seven sitting commissioners and their
// printed start and end dates (`Term: MM/DD/YY - MM/DD/YY`), excluding Student Board
// Representatives, the Superintendent, and contact modals (addresses, phones, emails).
// Streams the HTML response strictly in memory (`transientStream: true`) so contact strings inside
// lightbox modals are never written to raw storage.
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

export const SOURCE_IDS = ['ny-syracuse-school-board'] as const;

export const NY_SYRACUSE_SCHOOL_BOARD_URL = 'https://www.syracusecityschools.com/boe';
export const NY_SYRACUSE_SCHOOL_BOARD_MIN_ROWS = 5;

export const NY_SYRACUSE_SCHOOL_BOARD: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NY',
  name: 'Syracuse City School District Board of Education Commissioners',
  publisher: 'Syracuse City School District',
  url: NY_SYRACUSE_SCHOOL_BOARD_URL,
  hosts: ['www.syracusecityschools.com', 'syracusecityschools.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termStart', 'termEnd', 'selection'],
  notes:
    'Official Syracuse City School District Board of Education commissioners page with printed term start and end dates. Streams in memory and reads only card headings and term lines, skipping Student Board Representatives and contact modals.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const ROLE_PREFIX_RE = /^(Vice\s+President|President|Commissioner)\s+(.+)$/iu;
const TERM_RANGE_RE =
  /^Term:\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s*[-–—]\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/iu;
const NON_MEMBER_RE = /\b(?:student|superintendent|clerk|secretary|vacant|vacancy|tbd)\b/iu;

function expandYear(raw: string): number {
  const n = Number(raw);
  if (raw.length === 4) return n;
  return n >= 70 ? 1900 + n : 2000 + n;
}

function toIsoDate(month: string, day: string, year: string): string | null {
  const y = expandYear(year);
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const check = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}

function normalizeRole(raw: string): string {
  const lower = words(raw).toLowerCase();
  if (lower === 'president') return 'President';
  if (lower === 'vice president') return 'Vice President';
  return 'Commissioner';
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Syracuse City School District Board of Education HTML page into canonical
 * `DirectoryRow` entries with exact printed `termStart` and `termEnd` dates.
 */
export function parseNySyracuseSchoolBoardHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const cards = $('.ss-im-icon-wrapper').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of cards) {
    const card = $(el);
    // Read only the outer button heading and term line; never inspect lightbox contact modals.
    const button = card.find('button').first();
    const titleRaw = words(
      (button.length > 0 ? button : card).find('.ss-icon-title').first().text(),
    );
    const termRaw = words((button.length > 0 ? button : card).find('.ss-icon-text').first().text());
    if (titleRaw === '') continue;

    if (NON_MEMBER_RE.test(titleRaw)) continue;
    const roleMatch = ROLE_PREFIX_RE.exec(titleRaw);
    if (roleMatch === null || roleMatch[1] === undefined || roleMatch[2] === undefined) {
      continue;
    }

    const role = normalizeRole(roleMatch[1]);
    const nameText = words(roleMatch[2]);
    if (NON_MEMBER_RE.test(nameText)) {
      unread.push(titleRaw);
      continue;
    }

    const holder = holderName(nameText);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(nameText, holder)
    ) {
      unread.push(titleRaw);
      continue;
    }

    const dedupeKey = holder.full.toLowerCase();
    if (seen.has(dedupeKey)) continue;

    let termStart: string | null = null;
    let termEnd: string | null = null;
    if (termRaw !== '') {
      const termMatch = TERM_RANGE_RE.exec(termRaw);
      if (termMatch === null) {
        unread.push(`${titleRaw} | ${termRaw}`);
        continue;
      }
      termStart = toIsoDate(termMatch[1] ?? '', termMatch[2] ?? '', termMatch[3] ?? '');
      termEnd = toIsoDate(termMatch[4] ?? '', termMatch[5] ?? '', termMatch[6] ?? '');
      if (termStart === null || termEnd === null || termEnd < termStart) {
        unread.push(`${titleRaw} | ${termRaw}`);
        continue;
      }
    }

    seen.add(dedupeKey);
    rows.push(
      directoryRow({
        directory: NY_SYRACUSE_SCHOOL_BOARD.key,
        unit: {
          state: 'NY',
          name: 'Syracuse City School District',
          kind: 'school_district',
          county: 'Onondaga County',
        },
        officeTitle: 'Syracuse City School District Board of Education',
        bodyName: 'Board of Education',
        holder,
        role,
        termStart,
        termEnd,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${titleRaw}${termRaw !== '' ? ` | ${termRaw}` : ''}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder.full, b.holder.full));
  return { rows, unread };
}

/** Fetches and parses the Syracuse City School District Board of Education roster. */
export async function readNySyracuseSchoolBoard(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NY_SYRACUSE_SCHOOL_BOARD.key;
  const file = await fetchBody(ctx, NY_SYRACUSE_SCHOOL_BOARD_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NY',
    transientStream: true,
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNySyracuseSchoolBoardHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  if (cleaned.rows.length < NY_SYRACUSE_SCHOOL_BOARD_MIN_ROWS) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
