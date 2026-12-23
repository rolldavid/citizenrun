// Montgomery County, Maryland sitting elected Board of Education members from the official
// Montgomery County Public Schools Board of Education Members page
// (`https://www.montgomeryschoolsmd.org/boe/members/`).
//
// Under Md. Code, Educ. § 3-901, the Montgomery County Board of Education consists of seven
// elected county resident members (five representing Districts 1-5 and two At-Large) serving
// four-year terms, plus one Student Member of the Board (SMOB) elected by secondary students.
// This adapter retains strictly the seven voter-elected adult members and excludes the Student
// Member; no emails or phone numbers are parsed or retained.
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

export const SOURCE_IDS = ['md-montgomery-school-board'] as const;

export const MD_MONTGOMERY_SCHOOL_BOARD_URL = 'https://www.montgomeryschoolsmd.org/boe/members/';

export const MD_MONTGOMERY_SCHOOL_BOARD: DirectorySource = {
  key: 'md-montgomery-school-board',
  state: 'MD',
  name: 'Montgomery County Public Schools Board of Education Members Directory',
  publisher: 'Montgomery County Public Schools',
  url: MD_MONTGOMERY_SCHOOL_BOARD_URL,
  hosts: ['www.montgomeryschoolsmd.org'],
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
    'Official Montgomery County Public Schools directory of all seven voter-elected Board of Education members (Districts 1-5 and two At-Large seats). Strictly excludes the Student Member of the Board; no personal contact details are parsed.',
};

const MCPS_UNIT: DirectoryUnit = {
  state: 'MD',
  name: 'Montgomery County Public Schools',
  kind: 'school_district',
  county: 'Montgomery',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const HONORIFIC_RE = /^(?:Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Hon\.?)\s+/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|interim|acting|tbd|pending|unknown|none|open|student)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses Montgomery County Board of Education member cards into `DirectoryRow` entries. */
export function parseMdMontgomerySchoolBoardHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('p.text-center').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenNames = new Set<string>();

  for (const p of cards) {
    const link = $(p).find('a[href*="/boe/members/#"]').first();
    if (link.length === 0) continue;

    const href = (link.attr('href') ?? '').toLowerCase();
    // Exclude the Student Member of the Board (SMOB).
    if (href.includes('#smob') || href.includes('student')) continue;

    const pHtml = $(p).html() ?? '';
    const lines = pHtml
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<span>${part}</span>`).text()))
      .filter(Boolean);
    if (lines.length < 2) continue;

    const rawName = words(link.text());
    const joined = lines.join(' | ');
    if (/\bStudent\s+Member\b/iu.test(joined)) continue;

    let seat: string | null = null;
    for (const line of lines) {
      if (/^At[-\s]Large$/iu.test(line)) {
        seat = 'At-Large';
        break;
      }
      const dm = /^District\s+([1-5])$/iu.exec(line);
      if (dm?.[1]) {
        seat = `District ${dm[1]}`;
        break;
      }
    }
    if (seat === null) continue;

    const stripped = words(rawName.replace(HONORIFIC_RE, ''));
    if (stripped === '' || BLOCKED_NAME.test(stripped)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const holder = holderName(stripped);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(stripped, holder)
    ) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);

    const role = lines.some((l) => /^Vice\s+President$/iu.test(l))
      ? 'Vice President'
      : lines.some((l) => /^President$/iu.test(l))
        ? 'President'
        : null;

    rows.push(
      directoryRow({
        directory: MD_MONTGOMERY_SCHOOL_BOARD.key,
        unit: MCPS_UNIT,
        officeTitle: 'Board of Education',
        bodyName: 'Montgomery County Board of Education',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `Montgomery County Board of Education (${seat}) — ${holder.full}${role ? ` (${role})` : ''}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads the Montgomery County Board of Education members page through the fetcher. */
export async function readMdMontgomerySchoolBoard(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MD_MONTGOMERY_SCHOOL_BOARD.key;
  const file = await fetchBody(ctx, MD_MONTGOMERY_SCHOOL_BOARD_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MD',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMdMontgomerySchoolBoardHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 5 || parsed.rows.length > 7) {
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
