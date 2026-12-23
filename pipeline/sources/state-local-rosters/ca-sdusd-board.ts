// Sitting elected members of the San Diego Unified School District Board of Education
// (Sub-Districts A–E) from the official SDUSD Board of Education page
// (`www.sandiegounified.org/about/board_of_education`).
//
// Reads only list items matching `District [A-E] - <Name> [- <Role>]`, strictly excluding
// Student Board Members.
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

export const SOURCE_IDS = ['ca-sdusd-board'] as const;

export const CA_SDUSD_BOARD_URL = 'https://www.sandiegounified.org/about/board_of_education';
export const CA_SDUSD_SEAT_COUNT = 5;

export const CA_SDUSD_BOARD: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'San Diego Unified School District Board of Education Directory',
  publisher: 'San Diego Unified School District',
  url: CA_SDUSD_BOARD_URL,
  hosts: ['www.sandiegounified.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official San Diego Unified School District Board of Education roster covering Sub-Districts A–E. Excludes Student Board Members.',
};

const MAX_BYTES = 500_000;
const MEMBER_RE = /^District\s+([A-E])\s*[-–—]\s*(.+)$/iu;
const ROLE_SPLIT_RE =
  /\s+[-–—]\s+(Board\s+President|Board\s+Vice\s+President|President|Vice\s+President)$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|student)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the San Diego Unified School District Board of Education HTML into sitting
 * `DirectoryRow` entries.
 */
export function parseCaSdusdBoardHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const items = $('li').toArray();
  if (items.length === 0) return null;

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of items) {
    const line = words($(el).text());
    const match = MEMBER_RE.exec(line);
    if (match === null) continue;

    const seat = `District ${(match[1] ?? '').toUpperCase()}`;
    if (seenSeats.has(seat)) continue;
    seenSeats.add(seat);

    let rest = words(match[2] ?? '');
    let role: string | null = null;
    const roleMatch = ROLE_SPLIT_RE.exec(rest);
    if (roleMatch !== null) {
      role = words(roleMatch[1] ?? '');
      rest = words(rest.slice(0, roleMatch.index));
    }

    if (rest === '' || BLOCKED_NAME.test(rest)) {
      unread.push(`${seat} | ${line}`);
      continue;
    }

    const holder = holderName(rest);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rest, holder)
    ) {
      unread.push(`${seat} | ${line}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: CA_SDUSD_BOARD.key,
        unit: {
          state: 'CA',
          name: 'San Diego Unified School District',
          kind: 'school_district',
          county: 'San Diego',
        },
        officeTitle: 'Board Member',
        bodyName: 'Board of Education',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`San Diego Unified Board of Education | ${line}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > CA_SDUSD_SEAT_COUNT) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Reads San Diego Unified School District Board of Education sitting members through the fetcher. */
export async function readCaSdusdBoard(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SDUSD_BOARD.key;
  const file = await fetchBody(ctx, CA_SDUSD_BOARD_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaSdusdBoardHtml(html, {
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
