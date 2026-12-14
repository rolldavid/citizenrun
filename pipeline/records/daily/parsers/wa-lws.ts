// Washington's roll calls from the Legislature's own Legislative Web Services (`wa-lws`,
// DATA-records-daily, D-945): the legislation service's status changes for a day name the bills
// that moved, and its roll-call method gives each bill's roll calls with every member's vote. The
// rows mirror what the monthly dump holds for the same roll calls: the motion with its
// sequence number, the result as yeas over every other vote, the options yes, no and other, and
// the roll-call method's URL as the source.
import { bump } from '../../openstates-build.ts';
import type { Counts } from '../../openstates-build.ts';
import { parseXml } from '../../../lib/xml.ts';
import { OwnSiteFormatError, assembleRows } from './common.ts';
import type { OwnSiteContext, OwnSiteResult, OwnSiteSession, ParsedRollCall } from './common.ts';

export const WA_LWS_PARSER_ID = 'wa-lws';
export const WA_LWS_HOST = 'wslwebservices.leg.wa.gov';

/** The biennium of a year, as the service writes it: 2025 and 2026 are `2025-26`. */
export function waBiennium(year: number): string {
  const first = year % 2 === 1 ? year : year - 1;
  return `${String(first)}-${String(first + 1).slice(2)}`;
}

/**
 * A bill's roll calls. The path's case and the order of the parameters are those of the URL the
 * dump records as each Washington vote event's source, so the two rows carry one source.
 */
export function rollCallsUrl(biennium: string, billNumber: number): string {
  return `https://${WA_LWS_HOST}/legislationservice.asmx/GetRollCalls?billNumber=${String(billNumber)}&biennium=${biennium}`;
}

/** The status changes of the legislation of a biennium from one day to another, both included. */
export function statusChangesUrl(biennium: string, from: string, to: string): string {
  return `https://${WA_LWS_HOST}/LegislationService.asmx/GetLegislativeStatusChangesByDateRange?biennium=${biennium}&beginDate=${from}&endDate=${to}`;
}

type Node = Record<string, unknown>;

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function list(value: unknown): unknown[] {
  if (value === undefined || value === null || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

function text(parent: Node, name: string): string {
  const value = parent[name];
  if (typeof value === 'string') return value.trim();
  if (isNode(value) && typeof value['#text'] === 'string') return value['#text'].trim();
  return '';
}

function root(body: string, name: string): Node {
  let doc: unknown;
  try {
    doc = parseXml(body);
  } catch {
    throw new OwnSiteFormatError(`not ${name} XML`);
  }
  if (!isNode(doc) || !(name in doc)) {
    throw new OwnSiteFormatError(`no ${name} element`);
  }
  const top = doc[name];
  return isNode(top) ? top : {};
}

/** The base types of Washington's measures, as the dump's identifiers write them. */
const BASE_TYPES = 'HB|SB|HJM|SJM|HJR|SJR|HCR|SCR|HR|SR|HI|SI|SGA';
const BILL_ID = new RegExp(`^([0-9ES]*?)(${BASE_TYPES})\\s+(\\d+)$`, 'u');

/**
 * The service's bill id (`ESHB 1155`, `2SSB 5001`, `E3SHB 1960`) split into the substitute and
 * engrossed prefix, the base type and the number; the dump's identifier is `<type> <number>`.
 */
export function waBill(billId: string): { identifier: string; number: number } | null {
  const match = BILL_ID.exec(billId.trim().replace(/\s+/gu, ' '));
  if (match === null) return null;
  const number = Number(match[3]);
  if (!Number.isSafeInteger(number) || number <= 0) return null;
  return { identifier: `${match[2] ?? ''} ${String(number)}`, number };
}

export type WaStatusChange = {
  readonly billId: string;
  readonly billNumber: number | null;
  readonly actionDate: string;
  /** The history line records a recorded vote (`yeas, <n>`). */
  readonly tally: boolean;
};

/** The service's `ArrayOfLegislativeStatus`: one entry per status change. */
export function parseStatusChanges(body: string): WaStatusChange[] {
  const top = root(body, 'ArrayOfLegislativeStatus');
  const out: WaStatusChange[] = [];
  for (const item of list(top['LegislativeStatus'])) {
    if (!isNode(item)) continue;
    const billId = text(item, 'BillId');
    out.push({
      billId,
      billNumber: waBill(billId)?.number ?? null,
      actionDate: text(item, 'ActionDate').slice(0, 10),
      tally: /\byeas,\s*\d+/iu.test(text(item, 'HistoryLine')),
    });
  }
  return out;
}

/** The bill numbers whose status changes record a vote, each once, in ascending order. */
export function billsWithVotes(changes: readonly WaStatusChange[]): number[] {
  const numbers = new Set<number>();
  for (const change of changes) {
    if (change.tally && change.billNumber !== null) numbers.add(change.billNumber);
  }
  return [...numbers].sort((a, b) => a - b);
}

const CHAMBERS: Readonly<Record<string, string>> = { House: 'wa-house', Senate: 'wa-senate' };

/** `2025-26` to `2025-2026`. */
function fullBiennium(biennium: string): string | null {
  const match = /^(\d{4})-(\d{2})$/u.exec(biennium);
  if (match === null) return null;
  const first = Number(match[1]);
  return `${String(first)}-${String(first + 1)}`;
}

/**
 * The dump's session of a roll call: the one session whose dates hold the vote date, else the
 * biennium's regular session (identifier `<yyyy>-<yyyy>`), else none.
 */
function sessionOf(
  sessions: readonly OwnSiteSession[],
  biennium: string,
  date: string,
): OwnSiteSession | null {
  const full = fullBiennium(biennium);
  if (full === null) return null;
  const first = full.slice(0, 4);
  const holding = sessions.filter(
    (s) =>
      s.identifier.startsWith(first) &&
      (s.start === null || s.start.slice(0, 10) <= date) &&
      (s.end === null || date <= s.end.slice(0, 10)),
  );
  if (holding.length === 1) return holding[0] ?? null;
  return sessions.find((s) => s.identifier === full) ?? null;
}

function count(parent: Node, name: string): number {
  const group = parent[name];
  const value = isNode(group) ? text(group, 'Count') : '';
  if (!/^\d+$/u.test(value)) throw new OwnSiteFormatError(`${name} has no count`);
  return Number(value);
}

/** The service's vote words, as the page counts them. */
const WORDS = ['Yea', 'Nay', 'Absent', 'Excused'] as const;
const GROUPS: Readonly<Record<(typeof WORDS)[number], string>> = {
  Yea: 'YeaVotes',
  Nay: 'NayVotes',
  Absent: 'AbsentVotes',
  Excused: 'ExcusedVotes',
};

/** The dump's option for a vote word: `Yea` yes, `Nay` no, anything else other. */
function option(word: string): string {
  if (word === 'Yea') return 'yes';
  if (word === 'Nay') return 'no';
  return 'other';
}

/**
 * Parses an `ArrayOfRollCall` (the roll-call method's answer for one bill) to dump rows: each
 * roll call of a known chamber and session dated on or after `ctx.from`, its counts and the
 * linked member votes.
 */
export function parseRollCalls(body: string, ctx: OwnSiteContext): OwnSiteResult {
  const top = root(body, 'ArrayOfRollCall');
  const counts: Counts = {};
  const parsed: ParsedRollCall[] = [];
  for (const item of list(top['RollCall'])) {
    if (!isNode(item)) continue;
    const biennium = text(item, 'Biennium');
    const billId = text(item, 'BillId');
    const bill = waBill(billId);
    const sequence = text(item, 'SequenceNumber');
    const voteDate = text(item, 'VoteDate').slice(0, 10);
    const motion = text(item, 'Motion').replace(/\s+/gu, ' ');
    if (
      bill === null ||
      !/^\d+$/u.test(sequence) ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(voteDate) ||
      motion === ''
    ) {
      throw new OwnSiteFormatError('a roll call without its bill, sequence, date or motion');
    }
    if (ctx.from !== undefined && voteDate < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    const bodyKey = CHAMBERS[text(item, 'Agency')];
    if (bodyKey === undefined || ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }
    const session = sessionOf(ctx.sessions, biennium, voteDate);
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }
    const stated = {
      Yea: count(item, GROUPS.Yea),
      Nay: count(item, GROUPS.Nay),
      Absent: count(item, GROUPS.Absent),
      Excused: count(item, GROUPS.Excused),
    };
    const votesNode = item['Votes'];
    const votes: { option: string; name: string }[] = [];
    const listed: Record<string, number> = {};
    for (const vote of list(isNode(votesNode) ? votesNode['Vote'] : undefined)) {
      if (!isNode(vote)) continue;
      const word = text(vote, 'VOte');
      listed[word] = (listed[word] ?? 0) + 1;
      votes.push({ option: option(word), name: text(vote, 'Name') });
    }
    const yes = stated.Yea;
    const no = stated.Nay;
    const other = stated.Absent + stated.Excused;
    parsed.push({
      key: `${WA_LWS_PARSER_ID}|${biennium}|${text(item, 'Agency')}|${String(bill.number)}|${sequence}`,
      bodyKey,
      sessionId: session.id,
      motionText: `${motion} (#${sequence})`,
      motionClassification: '{}',
      startDate: voteDate,
      result: yes > no + other ? 'pass' : 'fail',
      billIdentifier: bill.identifier,
      counts: [
        ['yes', yes],
        ['no', no],
        ['other', other],
      ],
      votes,
      tallies: [
        ...WORDS.map((word) => ({
          option: word.toLowerCase(),
          stated: stated[word],
          listed: listed[word] ?? 0,
        })),
        ...Object.entries(listed)
          .filter(([word]) => !(WORDS as readonly string[]).includes(word))
          .map(([, n]) => ({ option: 'unknown', stated: 0, listed: n })),
      ],
      sourceUrl: rollCallsUrl(biennium, bill.number),
      dedupeKey: null,
    });
  }
  return assembleRows(parsed, ctx, counts);
}
