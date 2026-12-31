// Florida Seventeenth Judicial Circuit (Broward County) sitting Circuit Judges (58 groups)
// and County Court Judges (32 groups) from the Broward County Supervisor of Elections elected
// officials page (`https://browardvotes.gov/candidates/elected-officials`).
//
// Strips all personal/office phone numbers, emails, and street addresses in memory.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-17cir-judges'] as const;

export const FL_17CIR_JUDGES_URL = 'https://browardvotes.gov/candidates/elected-officials';

export const FL_17CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Seventeenth Judicial Circuit & Broward County Judges (Broward SOE)',
  publisher: 'Broward County Supervisor of Elections',
  url: FL_17CIR_JUDGES_URL,
  hosts: ['browardvotes.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://browardvotes.gov/privacy-policy',
    sentence: 'Public Broward County Supervisor of Elections elected officials roster.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Reads Seventeenth Judicial Circuit Judges (58 groups) and Broward County Court Judges (32 groups) from browardvotes.gov/candidates/elected-officials. Drops all phone numbers, emails, and street addresses in memory.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const CIRCUIT_GROUP_RE =
  /\bcircuit\s+(?:court\s+)?judge(?:,\s*17th\s+judicial\s+circuit)?\s*[-–—,:]?\s*(?:group|grp\.?)\s*#?\s*0*([1-9]\d?)\b/iu;
const COUNTY_GROUP_RE =
  /\bcounty\s+(?:court\s+)?judge\s*[-–—,:]?\s*(?:group|grp\.?)\s*#?\s*0*([1-9]\d?)\b/iu;
const TERM_END_RE = /\b(?:term\s+ends?|expires?)\s*:?\s*(20\d{2}(?:-\d{2}-\d{2})?)\b/iu;

function stripContactTail(raw: string): string {
  return words(
    raw
      .replace(/\S+@\S+/gu, '')
      .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(
        /\b\d{2,5}\s+(?:(?:S\.?E\.?|N\.?E\.?|S\.?W\.?|N\.?W\.?|E\.?|W\.?|N\.?|S\.?)\s+.*|[A-Za-z0-9.]+\s+(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Court|Ct\.?|Way|Place|Pl\.?|Suite|Ste\.?)\b.*)$/iu,
        '',
      ),
  );
}

/** Parses the Broward SOE elected officials HTML page for Circuit 17 and Broward County judges. */
export function parseFl17CirJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const pushJudge = (
    kind: 'circuit' | 'county',
    groupNum: number,
    rawName: string,
    termEnd: string | null,
  ): void => {
    if (kind === 'circuit' && (groupNum < 1 || groupNum > 58)) return;
    if (kind === 'county' && (groupNum < 1 || groupNum > 32)) return;
    const cleaned = stripContactTail(rawName);
    if (cleaned === '' || /\b(?:vacant|open|tbd)\b/iu.test(cleaned)) return;
    const holder = parseJudgeName(cleaned);
    if (holder === null) {
      unread.push(`${kind} Group ${String(groupNum)} | ${cleaned}`);
      return;
    }
    const officeTitle =
      kind === 'circuit'
        ? 'Circuit Judge, Judicial Circuit 17'
        : 'County Court Judge, Broward County';
    const seat = `Group ${String(groupNum)}`;
    const key = `${officeTitle}|${seat}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: FL_17CIR_JUDGES.key,
        unit:
          kind === 'circuit'
            ? { state: 'FL', name: 'Florida', kind: null, county: null }
            : { state: 'FL', name: 'Broward County', kind: 'county', county: null },
        officeTitle,
        seat,
        holder,
        role: kind === 'circuit' ? 'Circuit Judge' : 'County Court Judge',
        termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${seat} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  };

  // 1. Table rows (`Office | Name | ...`).
  $('tr').each((_, tr) => {
    const cells = $(tr)
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()));
    if (cells.length < 2) return;
    const first = cells[0] ?? '';
    const second = cells[1] ?? '';
    const rowText = cells.join(' | ');
    const termEnd = TERM_END_RE.exec(rowText)?.[1] ?? null;

    const cMatch = CIRCUIT_GROUP_RE.exec(first);
    if (cMatch?.[1] !== undefined) {
      pushJudge('circuit', Number(cMatch[1]), second, termEnd);
      return;
    }
    const coMatch = COUNTY_GROUP_RE.exec(first);
    if (coMatch?.[1] !== undefined) {
      pushJudge('county', Number(coMatch[1]), second, termEnd);
    }
  });

  // 2. Section / card blocks (`Circuit Judge Group 1` heading followed by official name).
  $('h2, h3, h4, dt, p, li, div').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'div' && $(el).children('h2, h3, h4, table, tr, div').length > 0) return;
    const text = words($(el).text());
    if (text === '') return;

    const parseInlineOrNext = (kind: 'circuit' | 'county', match: RegExpExecArray): void => {
      const groupNum = Number(match[1]);
      const rest = words(text.slice(match.index + match[0].length).replace(/^[-–—:|\s]+/u, ''));
      const termEnd = TERM_END_RE.exec(text)?.[1] ?? null;
      if (rest !== '') {
        pushJudge(kind, groupNum, rest.replace(TERM_END_RE, '').trim(), termEnd);
        return;
      }
      const nextText = words($(el).next().text());
      if (nextText !== '') {
        const nextTerm = TERM_END_RE.exec(nextText)?.[1] ?? termEnd;
        pushJudge(kind, groupNum, nextText.replace(TERM_END_RE, '').trim(), nextTerm);
      }
    };

    const cMatch = CIRCUIT_GROUP_RE.exec(text);
    if (cMatch !== null) {
      parseInlineOrNext('circuit', cMatch);
      return;
    }
    const coMatch = COUNTY_GROUP_RE.exec(text);
    if (coMatch !== null) {
      parseInlineOrNext('county', coMatch);
    }
  });

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads Broward County's elected officials page for Circuit 17 and Broward County judges. */
export async function readFl17CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_17CIR_JUDGES.key;
  const file = await fetchBody(ctx, FL_17CIR_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFl17CirJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 30 || parsed.rows.length > 90) {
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
