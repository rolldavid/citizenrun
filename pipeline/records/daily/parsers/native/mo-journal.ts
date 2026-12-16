// Missouri House roll calls from the House Journal (`mo-journal`, DATA-records-daily, D-945). The
// House publishes each day's journal as a PDF (`documents.house.mo.gov/billtracking/bills261/
// jrnpdf/jrn020.pdf`); a recorded vote is a sentence ending `by the following vote:` followed by
// its lists, each a stated count and the members under it: `AYES: 102`, `NOES: 045`,
// `PRESENT: 000`, `ABSENT WITH LEAVE: 011`, `VACANCIES: 005` (seats, not members). The parser reads
// the journal as the tab-separated item lines of `pdfItemLines`, so each member's name in the
// five-column lists is one item (`Smith 68`, `Walsh Moore`, `Mr. Speaker`). Page numbers and
// running heads between pages are left out.
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, namedMonthDate, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';
import { PAGE_BREAK } from './pdf-lines.ts';

export const MO_JOURNAL_PARSER_ID = 'mo-journal';
export const MO_JOURNAL_HOST = 'documents.house.mo.gov';

/** A day's journal: the session folder (`bills261`) and the journal number (20). */
export function houseJournalUrl(folder: string, day: number): string {
  return `https://${MO_JOURNAL_HOST}/billtracking/${folder}/jrnpdf/jrn${String(day).padStart(3, '0')}.pdf`;
}

const JOURNAL_PATH = /\/billtracking\/(bills\d{3})\/jrnpdf\/(jrn\d{3})\.pdf$/iu;

/** The session folder and journal of a journal URL, or null. */
export function journalOf(url: string): { folder: string; journal: string } | null {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const match = JOURNAL_PATH.exec(path);
  if (match === null) return null;
  return { folder: (match[1] ?? '').toLowerCase(), journal: (match[2] ?? '').toLowerCase() };
}

/** The list labels to the option each is written as; VACANCIES counts seats and lists no one. */
const LABELS: Readonly<Record<string, string>> = {
  AYES: 'yes',
  NOES: 'no',
  PRESENT: 'abstain',
  'ABSENT WITH LEAVE': 'excused',
};

const LABEL = /^(AYES|NOES|PRESENT|ABSENT WITH LEAVE|VACANCIES): (\d+)$/u;

/** A page number, or a running head (`656\tJournal of the House`, `Twentieth Day–Thursday, ...\t659`). */
function isPageFurniture(line: string): boolean {
  return (
    line === PAGE_BREAK ||
    line === '' ||
    /^\d+$/u.test(line) ||
    /^\d+\tJournal of the House$/u.test(line) ||
    /^[A-Z][a-z-]+ Day[–-][A-Za-z]+, [A-Za-z]+ \d{1,2}, \d{4}\t\d+$/u.test(line)
  );
}

const MEASURE = /\b(?:(?:HCS|SCS|SS|HS|CCS)\s+)*(HB|SB|HJR|SJR|HCR|SCR|HR|SR)s?\s+(\d+)\b/u;

/** The prose before a vote, at most this many lines back. */
const PROSE_LINES = 8;

/**
 * The motion of a vote whose `AYES` line is `lines[at]`: the sentence that ends `by the following
 * vote:` without those words, after the sentence before it when it opens `Which`.
 */
function motionBefore(lines: readonly string[], at: number): string {
  const prose: string[] = [];
  for (let i = at - 1; i >= 0 && prose.length < PROSE_LINES; i -= 1) {
    const line = lines[i] ?? '';
    if (isPageFurniture(line)) continue;
    if (LABEL.test(line)) break;
    prose.unshift(line.replace(/\t/gu, ' '));
  }
  const text = squash(prose.join(' ')).replace(/\s+,/gu, ',');
  const sentences = text.split(/(?<=[.!?:])\s+(?=[A-Z])/u);
  const last = (sentences.at(-1) ?? '').replace(/\s*by the following vote:$/u, '');
  if (/^Which\b/u.test(last) && sentences.length > 1) {
    return `${sentences.at(-2) ?? ''} ${last}`;
  }
  return last;
}

function resultOf(motion: string, yes: number, no: number): 'pass' | 'fail' {
  if (/\b(failed|defeated|not adopted|lost)\b/iu.test(motion)) return 'fail';
  if (/\b(passed|adopted|approved|truly agreed|overridden)\b/iu.test(motion)) return 'pass';
  return yes > no ? 'pass' : 'fail';
}

/**
 * Parses House Journals (each as `pdfItemLines` text) to dump rows: each recorded vote dated on
 * or after `ctx.from`, every stated count beside the members listed under it, and the linked
 * member votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsed: ParsedRollCall[] = [];
  for (const doc of documents) {
    const journal = journalOf(doc.url);
    if (journal === null) throw new OwnSiteFormatError('not a House Journal URL');
    const lines = doc.body.split('\n').map((line) => line.trim());
    if (!lines.slice(0, 5).some((line) => line === 'JOURNAL OF THE HOUSE')) {
      throw new OwnSiteFormatError('not a House Journal');
    }
    const date = lines
      .slice(0, 10)
      .map((line) => (/\bDAY,/u.test(line) ? namedMonthDate(line) : null))
      .find((day) => day !== null);
    if (date === undefined) throw new OwnSiteFormatError('a journal without its day');
    let ordinal = 0;
    for (let i = 0; i < lines.length; i += 1) {
      if (!/^AYES: \d+$/u.test(lines[i] ?? '')) continue;
      ordinal += 1;
      const stated: Record<string, number> = {};
      const listed: Record<string, number> = {};
      const votes: { option: string; name: string }[] = [];
      let option: string | null = null;
      let j = i;
      for (; j < lines.length; j += 1) {
        const line = lines[j] ?? '';
        if (isPageFurniture(line)) continue;
        const label = LABEL.exec(line);
        if (label !== null) {
          if (label[1] === 'VACANCIES') break;
          option = LABELS[label[1] ?? ''] ?? null;
          if (option !== null) stated[option] = Number(label[2]);
          continue;
        }
        if (option === null) break;
        for (const name of line.split('\t').map(squash)) {
          if (name === '') continue;
          listed[option] = (listed[option] ?? 0) + 1;
          votes.push({ option, name });
        }
      }
      if (lines[j] === undefined || !/^VACANCIES: \d+$/u.test(lines[j] ?? '')) {
        throw new OwnSiteFormatError('a vote whose lists do not end with its vacancies');
      }
      const motion = motionBefore(lines, i);
      i = j;
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }
      if (ctx.chambers['mo-house'] === undefined) {
        bump(counts, 'chamber_unknown');
        continue;
      }
      const year = date.slice(0, 4);
      const session = sessionFor(ctx.sessions, date, (s) => s.identifier.startsWith(year), year);
      if (session === null) {
        bump(counts, 'session_unknown');
        continue;
      }
      const measure = MEASURE.exec(motion);
      const options = Object.values(LABELS);
      parsed.push({
        key: `${MO_JOURNAL_PARSER_ID}|${journal.folder}|${journal.journal}|${String(ordinal)}`,
        bodyKey: 'mo-house',
        sessionId: session.id,
        motionText: motion,
        motionClassification: '{}',
        startDate: date,
        result: resultOf(motion, stated['yes'] ?? 0, stated['no'] ?? 0),
        billIdentifier: measure === null ? null : measureId(measure[1] ?? '', measure[2] ?? ''),
        counts: options.map((name) => [name, stated[name] ?? 0] as const),
        votes,
        tallies: options.map((name) => ({
          option: name,
          stated: stated[name] ?? 0,
          listed: listed[name] ?? 0,
        })),
        sourceUrl: doc.url,
        dedupeKey: null,
      });
    }
  }
  return assembleRows(parsed, { ...ctx, url: documents[0]?.url ?? '' }, counts);
}
