// Florida's floor roll calls from the vote records the Senate's site publishes for both chambers
// (`fl-votes`, DATA-records-daily, D-945). A bill's page (`/Session/Bill/2025/180`) lists its
// floor votes under "Vote History - Floor", each linking a PDF vote record (`SenateVote_*.PDF`,
// `HouseVote_*.PDF`). The record states the chamber, the sequence number, the date, the session,
// the bill, the motion and the tally (`Yeas - 106  Nays - 0  Not Voting - 13`), then each member
// as `<code> <name>-<district>`: Y yea, N nay, EX excused, AV abstain, and no code for a member
// who did not vote. Not Voting counts every member without Y or N. The parser reads a record as
// the tab-separated item lines of `pdfItemLines`.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const FL_VOTES_PARSER_ID = 'fl-votes';
export const FL_VOTES_HOST = 'www.flsenate.gov';

/** A bill's page in a session year. */
export function billPageUrl(year: number, bill: number): string {
  return `https://${FL_VOTES_HOST}/Session/Bill/${String(year)}/${String(bill)}`;
}

export type FlFloorVote = {
  readonly url: string;
  readonly chamber: 'House' | 'Senate';
};

/** The floor vote records a bill's page links, in the page's order. */
export function parseFloorVoteLinks(body: string): FlFloorVote[] {
  const $ = load(body);
  const out: FlFloorVote[] = [];
  const heading = $('h4#Votes').first();
  heading
    .nextAll('table')
    .first()
    .find('a[href*="/Vote/"]')
    .each((_, el) => {
      const href = $(el).attr('href') ?? '';
      const chamber = /\/(House|Senate)Vote_[^/]+\.PDF$/iu.exec(href)?.[1];
      if (chamber !== 'House' && chamber !== 'Senate') return;
      out.push({ url: new URL(href, `https://${FL_VOTES_HOST}/`).href, chamber });
    });
  return out;
}

const CHAMBERS: Readonly<Record<string, string>> = {
  'The Florida Senate': 'fl-senate',
  'The Florida House of Representatives': 'fl-house',
};

const OPTIONS: Readonly<Record<string, string>> = {
  Y: 'yes',
  N: 'no',
  EX: 'excused',
  AV: 'abstain',
};

const TALLY = /^Yeas - (\d+)\tNays - (\d+)\tNot Voting - (\d+)$/u;
const MEMBER = /^(.+)-(\d{1,3})$/u;
const MEASURE = /\b(SB|HB|SJR|HJR|SCR|HCR|SR|HR|SM|HM)\s+(\d+)\b/u;

/** A member's name as the record writes it, without the district and a presiding officer's title. */
function memberName(text: string): string {
  return squash(text).replace(/^(President|Speaker)\s+/u, '');
}

/**
 * Parses vote records (each as `pdfItemLines` text) to dump rows: each floor vote of a known
 * chamber and session dated on or after `ctx.from`, its stated tally beside the members' codes,
 * and the linked member votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsed: ParsedRollCall[] = [];
  for (const doc of documents) {
    const lines = doc.body.split('\n').map((line) => line.trim());
    const head = lines.find((line) => line.startsWith('Sequence:'))?.split('\t') ?? [];
    const sequence = head[1] ?? '';
    const bodyKey = CHAMBERS[head[2] ?? ''];
    const date = head[3] === 'Date:' ? usDate(head[4] ?? '') : null;
    const sessionName = lines.find((line) => line.startsWith('Session Day:'))?.split('\t')[2] ?? '';
    const t = lines.findIndex((line) => TALLY.test(line));
    const tally = TALLY.exec(lines[t] ?? '');
    if (
      !/^\d+$/u.test(sequence) ||
      bodyKey === undefined ||
      date === null ||
      tally === null ||
      t < 2
    ) {
      throw new OwnSiteFormatError('a vote record without its chamber, sequence, date or tally');
    }
    const motion = squash(lines[t - 1] ?? '');
    const billLine = lines[t - 2] ?? '';
    const measure = billLine.startsWith('Calendar Page') ? null : MEASURE.exec(billLine);
    const listed: Record<string, number> = {};
    const votes: { option: string; name: string }[] = [];
    for (const line of lines.slice(t + 1)) {
      if (line === '' || line.startsWith('Presiding - ') || line.startsWith('Y=Yea')) continue;
      const tokens = line.split('\t');
      for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i] ?? '';
        let code = '';
        let member = token;
        if (OPTIONS[token] !== undefined) {
          code = token;
          member = tokens[i + 1] ?? '';
          i += 1;
        }
        const match = MEMBER.exec(member);
        if (match === null) {
          throw new OwnSiteFormatError('a member entry without its district');
        }
        const option = OPTIONS[code] ?? 'not voting';
        listed[option] = (listed[option] ?? 0) + 1;
        votes.push({ option, name: memberName(match[1] ?? '') });
      }
    }
    const year = date.slice(0, 4);
    if (ctx.from !== undefined && date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }
    const session = sessionFor(
      ctx.sessions,
      date,
      (s) => s.identifier.startsWith(year),
      /\bRegular Session$/u.test(sessionName) ? year : null,
    );
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }
    const stated = { yes: Number(tally[1]), no: Number(tally[2]), other: Number(tally[3]) };
    const notVoting =
      (listed['excused'] ?? 0) + (listed['abstain'] ?? 0) + (listed['not voting'] ?? 0);
    parsed.push({
      key: `${FL_VOTES_PARSER_ID}|${year}|${bodyKey}|${sequence}`,
      bodyKey,
      sessionId: session.id,
      motionText: motion,
      motionClassification: '{}',
      startDate: date,
      result: stated.yes > stated.no ? 'pass' : 'fail',
      billIdentifier: measure === null ? null : measureId(measure[1] ?? '', measure[2] ?? ''),
      counts: [
        ['yes', stated.yes],
        ['no', stated.no],
        ['not voting', stated.other],
      ],
      votes,
      tallies: [
        { option: 'yes', stated: stated.yes, listed: listed['yes'] ?? 0 },
        { option: 'no', stated: stated.no, listed: listed['no'] ?? 0 },
        { option: 'not voting', stated: stated.other, listed: notVoting },
      ],
      sourceUrl: doc.url,
      dedupeKey: null,
    });
  }
  return assembleRows(parsed, { ...ctx, url: documents[0]?.url ?? '' }, counts);
}
