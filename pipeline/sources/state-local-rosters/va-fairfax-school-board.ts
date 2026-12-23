// Fairfax County, Virginia sitting elected School Board members from the official Fairfax County
// Public Schools website (`https://www.fcps.edu/school-board/school-board-members`).
//
// Under Va. Code § 22.1-57.3, Fairfax County voters elect 12 School Board members to four-year
// terms: one member from each of the county's nine magisterial districts (Braddock, Dranesville,
// Franconia, Hunter Mill, Mason, Mount Vernon, Providence, Springfield, Sully) and three At-Large
// members. Strictly excludes the non-voting Student Representative selected by the Student
// Advisory Council; no contact fields are parsed or retained.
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

export const SOURCE_IDS = ['va-fairfax-school-board'] as const;

export const VA_FAIRFAX_SCHOOL_BOARD_URL = 'https://www.fcps.edu/school-board/school-board-members';

export const VA_FAIRFAX_SCHOOL_BOARD: DirectorySource = {
  key: 'va-fairfax-school-board',
  state: 'VA',
  name: 'Fairfax County Public Schools School Board Members Directory',
  publisher: 'Fairfax County Public Schools',
  url: VA_FAIRFAX_SCHOOL_BOARD_URL,
  hosts: ['www.fcps.edu'],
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
    'Official Fairfax County Public Schools directory of all 12 sitting elected School Board members (9 magisterial districts and 3 at-large seats). Strictly excludes the non-voting Student Representative; no emails or phone numbers are parsed.',
};

const FAIRFAX_SCHOOL_UNIT: DirectoryUnit = {
  state: 'VA',
  name: 'Fairfax County Public Schools',
  kind: 'school_district',
  county: 'Fairfax',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const DISTRICTS: ReadonlySet<string> = new Set([
  'braddock',
  'dranesville',
  'franconia',
  'hunter mill',
  'mason',
  'mount vernon',
  'providence',
  'springfield',
  'sully',
]);

const HONORIFIC_RE = /^(?:Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Hon\.?)\s+/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|interim|acting|tbd|pending|unknown|none|open|student)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses Fairfax County Public Schools School Board member teaser cards into `DirectoryRow` entries. */
export function parseVaFairfaxSchoolBoardHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('article.c-staff-teaser').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenNames = new Set<string>();

  for (const card of cards) {
    const rawName = words($(card).find('.c-staff-teaser__title').first().text());
    const rawTitle = words($(card).find('.c-staff-teaser__staff-title').first().text());
    if (rawName === '' || rawTitle === '') continue;
    // Exclude the non-voting Student Representative.
    if (/\bStudent\s+Representative\b/iu.test(rawTitle)) continue;

    let seat: string | null = null;
    if (/\bAt[-\s]Large\b/iu.test(rawTitle)) {
      seat = 'At-Large';
    } else {
      const distMatch = /^([A-Za-z\s]+?)\s+District\b/iu.exec(rawTitle);
      const distName = distMatch?.[1] ? words(distMatch[1]) : '';
      if (DISTRICTS.has(distName.toLowerCase())) {
        seat = `${distName} District`;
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

    const role = /\bVice\s+Chair\b/iu.test(rawTitle)
      ? 'Vice Chair'
      : /\bChair\b/iu.test(rawTitle)
        ? 'Chair'
        : null;

    rows.push(
      directoryRow({
        directory: VA_FAIRFAX_SCHOOL_BOARD.key,
        unit: FAIRFAX_SCHOOL_UNIT,
        officeTitle: 'School Board Member',
        bodyName: 'Fairfax County School Board',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `Fairfax County School Board (${seat}) — ${holder.full}${role ? ` (${role})` : ''}`,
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

/** Reads the Fairfax County Public Schools School Board page through the fetcher. */
export async function readVaFairfaxSchoolBoard(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VA_FAIRFAX_SCHOOL_BOARD.key;
  const file = await fetchBody(ctx, VA_FAIRFAX_SCHOOL_BOARD_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'VA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseVaFairfaxSchoolBoardHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 9 || parsed.rows.length > 12) {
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
