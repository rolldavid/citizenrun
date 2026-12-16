// Texas House roll calls from the House Journal (`tx-journal`, DATA-records-daily, D-945). The
// Texas Legislative Council publishes each day's journal as one HTML document; a record vote is a
// paragraph that states its number and tally (`SB 503 was passed by (Record 211): 117 Yeas, 13
// Nays, 1 Present, not voting.`) followed by one paragraph per list (`Yeas — Alders; Allen; ...`,
// `Nays`, `Present, not voting`, `Absent, Excused`, `Absent`). A quorum call (`a quorum was
// announced present (Record 210)`) has no tally and is not a vote. Statements of vote that follow a
// record are members' explanations and change no vote.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, namedMonthDate, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const TX_JOURNAL_PARSER_ID = 'tx-journal';
export const TX_JOURNAL_HOST = 'journals.house.texas.gov';

/** A day's House Journal: legislature `89`, session `r` (regular) or `1` to `9`, day number. */
export function houseJournalUrl(legislature: number, session: string, day: number): string {
  const code = `${String(legislature)}${session.toUpperCase()}`;
  return `https://${TX_JOURNAL_HOST}/hjrnl/${code.toLowerCase()}/html/${code}DAY${String(day).padStart(2, '0')}FINAL.HTM`;
}

const JOURNAL_PATH = /\/hjrnl\/(\d{2,3})([r1-9])\/html\/[^/]+\.htm$/iu;

/** The legislature and the session code of a journal URL (`89`, `r`), or null. */
export function journalSession(url: string): { legislature: string; session: string } | null {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const match = JOURNAL_PATH.exec(path);
  if (match === null) return null;
  return { legislature: match[1] ?? '', session: (match[2] ?? '').toLowerCase() };
}

const RECORD =
  /^(.*?)\s+by \(Record (\d+)\):\s*(\d+) Yeas?, (\d+) Nays?, (\d+) Present, not voting\.?$/u;

/** The list paragraphs after a record, by their label, to the option each is written as. */
const LISTS: readonly (readonly [string, string])[] = [
  ['Yeas', 'yes'],
  ['Nays', 'no'],
  ['Present, not voting', 'abstain'],
  ['Absent, Excused, Committee Meeting', 'excused'],
  ['Absent, Excused', 'excused'],
  ['Absent', 'absent'],
];

function listOf(text: string): { option: string; names: string[] } | null {
  for (const [label, option] of LISTS) {
    const prefix = `${label} — `;
    if (!text.startsWith(prefix)) continue;
    const names = text
      .slice(prefix.length)
      .replace(/\.$/u, '')
      .split(';')
      .map((name) => squash(name.replace(/\(C\)$/u, '')))
      .filter((name) => name !== '');
    return { option, names };
  }
  return null;
}

const MEASURE = /^(?:C\.?S\.?\s*)?(HB|SB|HJR|SJR|HCR|SCR|HR|SR)\s+(\d+)\b/u;

function resultOf(motion: string, yes: number, no: number): 'pass' | 'fail' {
  if (/\b(failed|lost|not passed|refused|was not)\b/iu.test(motion)) return 'fail';
  if (/\b(passed|prevailed|adopted|carried|finally passed)\b/iu.test(motion)) return 'pass';
  return yes > no ? 'pass' : 'fail';
}

/**
 * Parses one day's House Journal to dump rows: each record vote dated on or after `ctx.from`, its
 * stated yeas, nays and present-not-voting beside the names its lists give, and the linked votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsed: ParsedRollCall[] = [];
  for (const doc of documents) {
    const code = journalSession(doc.url);
    if (code === null) throw new OwnSiteFormatError('not a House Journal URL');
    const $ = load(doc.body);
    const date = namedMonthDate(squash($('title').first().text()));
    if (date === null) throw new OwnSiteFormatError('a journal without its day');
    const paragraphs = $('div.textpara')
      .toArray()
      .map((el) => squash($(el).text()));
    for (let i = 0; i < paragraphs.length; i += 1) {
      const match = RECORD.exec(paragraphs[i] ?? '');
      if (match === null) continue;
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }
      if (ctx.chambers['tx-house'] === undefined) {
        bump(counts, 'chamber_unknown');
        continue;
      }
      const preferred =
        code.session === 'r' ? code.legislature : `${code.legislature}${code.session}`;
      const session = sessionFor(
        ctx.sessions,
        date,
        (s) => s.identifier.startsWith(code.legislature),
        preferred,
      );
      if (session === null) {
        bump(counts, 'session_unknown');
        continue;
      }
      const votes: { option: string; name: string }[] = [];
      const listed: Record<string, number> = {};
      let j = i + 1;
      for (; j < paragraphs.length; j += 1) {
        const list = listOf(paragraphs[j] ?? '');
        if (list === null) break;
        listed[list.option] = (listed[list.option] ?? 0) + list.names.length;
        for (const name of list.names) votes.push({ option: list.option, name });
      }
      const motion = match[1] ?? '';
      const stated = { yes: Number(match[3]), no: Number(match[4]), abstain: Number(match[5]) };
      const measure = MEASURE.exec(motion);
      parsed.push({
        key: `${TX_JOURNAL_PARSER_ID}|${code.legislature}${code.session}|house|${match[2] ?? ''}`,
        bodyKey: 'tx-house',
        sessionId: session.id,
        motionText: `${motion} (Record ${match[2] ?? ''})`,
        motionClassification: '{}',
        startDate: date,
        result: resultOf(motion, stated.yes, stated.no),
        billIdentifier: measure === null ? null : measureId(measure[1] ?? '', measure[2] ?? ''),
        counts: [
          ['yes', stated.yes],
          ['no', stated.no],
          ['abstain', stated.abstain],
          ['absent', listed['absent'] ?? 0],
          ['excused', listed['excused'] ?? 0],
        ],
        votes,
        tallies: (['yes', 'no', 'abstain'] as const).map((option) => ({
          option,
          stated: stated[option],
          listed: listed[option] ?? 0,
        })),
        sourceUrl: doc.url,
        dedupeKey: null,
      });
      i = j - 1;
    }
  }
  return assembleRows(parsed, { ...ctx, url: documents[0]?.url ?? '' }, counts);
}
