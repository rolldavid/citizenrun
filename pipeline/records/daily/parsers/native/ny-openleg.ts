// New York Senate floor roll calls from the Senate's Open Legislation API (`ny-openleg`,
// DATA-records-daily, D-945). This parser accepts key-free document URLs and makes no requests.
// A bill's answer
// (`/api/3/bills/{session}/{printNo}`) lists its votes under `result.votes.items`, each with its
// amendment version, type (FLOOR or COMMITTEE), date and `memberVotes.items`: a map from a vote
// code (AYE, AYEWR aye with reservations, NAY, ABS absent, EXC excused, ABD abstained) to the
// members who voted so and that group's `size`. The bill updates list (`/api/3/bills/updates/
// {from}/{to}?filter=vote`) names the bills whose votes changed. Only floor votes with an explicit
// Senate disposition for the same bill, amendment and day are eligible.
import { isDeepStrictEqual } from 'node:util';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const NY_OPENLEG_PARSER_ID = 'ny-openleg';
export const NY_OPENLEG_HOST = 'legislation.nysenate.gov';

/** The key-free URL identifying the bill in the supplied document. */
export function billApiUrl(session: number, basePrintNo: string): string {
  return `https://${NY_OPENLEG_HOST}/api/3/bills/${String(session)}/${encodeURIComponent(basePrintNo)}`;
}

/** The bills whose votes changed between two instants (`2026-03-01T00:00:00`), without the key. */
export function voteUpdatesUrl(from: string, to: string): string {
  return `https://${NY_OPENLEG_HOST}/api/3/bills/updates/${from}/${to}?filter=vote&limit=1000`;
}

/** The bill's public page on the Senate's site, the source a roll call links to. */
export function billPageUrl(session: number, basePrintNo: string): string {
  return `https://www.nysenate.gov/legislation/bills/${String(session)}/${encodeURIComponent(basePrintNo)}`;
}

type Node = Record<string, unknown>;

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const node = (value: unknown): Node => (isNode(value) ? value : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

function parseJson(body: string): Node {
  let doc: unknown;
  try {
    doc = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('not a JSON answer');
  }
  if (!isNode(doc) || doc['success'] !== true || !isNode(doc['result'])) {
    throw new OwnSiteFormatError('an answer without its result');
  }
  return doc;
}

/** The bills an updates answer names, each once, in its order. */
export function parseVoteUpdates(body: string): { session: number; basePrintNo: string }[] {
  const doc = parseJson(body);
  const seen = new Set<string>();
  const out: { session: number; basePrintNo: string }[] = [];
  for (const item of list(node(doc['result'])['items'])) {
    const id = node(node(item)['id']);
    const session = id['session'];
    const basePrintNo = str(id['basePrintNo']);
    if (typeof session !== 'number' || !/^[A-Z]\d+$/u.test(basePrintNo)) continue;
    const key = `${String(session)}|${basePrintNo}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ session, basePrintNo });
  }
  return out;
}

/** The vote codes to the option each is written as. */
const OPTIONS: Readonly<Record<string, string>> = {
  AYE: 'yes',
  AYEWR: 'yes',
  NAY: 'no',
  ABS: 'absent',
  EXC: 'excused',
  ABD: 'abstain',
};

const COUNTED = ['yes', 'no', 'absent', 'excused', 'abstain'] as const;

/** The action's billId identifies the amendment. The bill's current printNo can be newer. */
function disposition(result: Node, date: string, version: string) {
  let match: { text: string; outcome: 'pass' | 'fail'; action: Node } | null = null;
  for (const item of list(node(result['actions'])['items'])) {
    const action = node(item);
    if (action['date'] !== date) continue;
    const text = squash(str(action['text']));
    if (!/\b(PASSED|DEFEATED|LOST|FAILED|ADOPTED|REJECTED|RECONSIDERED|RESCINDED)\b/iu.test(text))
      continue;
    const bill = node(action['billId']);
    if (
      bill['basePrintNo'] !== result['basePrintNo'] ||
      bill['session'] !== result['session'] ||
      typeof bill['version'] !== 'string'
    ) {
      return null;
    }
    if (bill['version'] !== version) continue;
    // The API has no action id on a vote. Competing floor outcomes cannot be assigned by order.
    if (
      action['chamber'] !== 'SENATE' ||
      (bill['printNo'] !== undefined && bill['printNo'] !== str(result['basePrintNo']) + version) ||
      (match !== null && !isDeepStrictEqual(action, match.action))
    ) {
      return null;
    }
    if (/^(PASSED SENATE|ADOPTED BY SENATE)$/u.test(text)) {
      match = { text, outcome: 'pass', action };
    } else if (/^(DEFEATED|FAILED|LOST) IN SENATE$/u.test(text)) {
      match = { text, outcome: 'fail', action };
    } else return null;
  }
  return match;
}

/**
 * Parses bill answers to dump rows: each floor vote dated on or after `ctx.from` of a session it
 * can place, every code group's stated size beside the members it lists, and the linked votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsed: ParsedRollCall[] = [];
  // Never choose a winner between two different snapshots of the same bill in one read.
  const answers = new Map<string, Node | null>();
  for (const doc of documents) {
    const result = node(parseJson(doc.body)['result']);
    const earlier = answers.get(doc.url);
    answers.set(
      doc.url,
      earlier === undefined || isDeepStrictEqual(earlier, result) ? result : null,
    );
  }
  for (const [url, result] of answers) {
    if (result === null) {
      bump(counts, 'bill_conflict');
      continue;
    }
    const basePrintNo = str(result['basePrintNo']);
    const sessionYear = result['session'];
    const printNo = /^([A-Z])(\d+)$/u.exec(basePrintNo);
    if (printNo === null || typeof sessionYear !== 'number' || !Number.isSafeInteger(sessionYear)) {
      throw new OwnSiteFormatError('a bill answer without its print number and session');
    }
    if (url !== billApiUrl(sessionYear, basePrintNo)) {
      throw new OwnSiteFormatError('a bill answer inconsistent with its request');
    }
    const floors = new Map<string, Node | null>();
    for (const vote of list(node(result['votes'])['items'])) {
      const v = node(vote);
      if (str(v['voteType']) !== 'FLOOR') {
        bump(counts, 'committee_skipped');
        continue;
      }
      const date = str(v['voteDate']);
      const [year, month, day] = date.split('-').map(Number);
      if (isoDay(year ?? 0, month ?? 0, day ?? 0) !== date) {
        throw new OwnSiteFormatError('a floor vote without a calendar date');
      }
      const version = v['version'];
      if (typeof version !== 'string' || !/^[A-Z]?$/u.test(version)) {
        throw new OwnSiteFormatError('a floor vote without its amendment version');
      }
      if (v['billId'] !== undefined) {
        const id = node(v['billId']);
        if (
          id['basePrintNo'] !== basePrintNo ||
          id['session'] !== sessionYear ||
          id['version'] !== version ||
          (id['printNo'] !== undefined && id['printNo'] !== basePrintNo + version)
        ) {
          throw new OwnSiteFormatError('a floor vote inconsistent with its bill or version');
        }
      }
      const key = `${version}|${date}`;
      const earlier = floors.get(key);
      floors.set(key, earlier === undefined || isDeepStrictEqual(earlier, v) ? v : null);
    }
    for (const v of floors.values()) {
      if (v === null) {
        bump(counts, 'floor_ambiguous');
        continue;
      }
      const version = str(v['version']);
      const date = str(v['voteDate']);
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }
      const senate = ctx.chambers['ny-senate'];
      if (
        !senate ||
        (v['chamber'] !== undefined && v['chamber'] !== 'SENATE') ||
        v['committee'] != null
      ) {
        bump(counts, 'chamber_unknown');
        continue;
      }
      const years = `${String(sessionYear)}-${String(sessionYear + 1)}`;
      const session = sessionFor(
        ctx.sessions,
        date,
        (s) =>
          (s.identifier === years || s.identifier === String(sessionYear)) &&
          (date.startsWith(`${String(sessionYear)}-`) ||
            date.startsWith(`${String(sessionYear + 1)}-`)),
        null,
      );
      if (session === null) {
        bump(counts, 'session_unknown');
        continue;
      }
      const action = disposition(result, date, version);
      if (action === null) {
        bump(counts, 'outcome_unknown');
        continue;
      }
      const stated: Record<string, number> = {};
      const listed: Record<string, number> = {};
      const votes: { option: string; name: string }[] = [];
      // assembleRows keeps a single vote per linked person. Never let source order settle a conflict.
      const members = new Set<number | string>();
      for (const [code, group] of Object.entries(node(node(v['memberVotes'])['items']))) {
        const option = Object.hasOwn(OPTIONS, code) ? (OPTIONS[code] ?? 'other') : 'other';
        const g = node(group);
        const size = g['size'];
        if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) {
          throw new OwnSiteFormatError('a vote group without its size');
        }
        stated[option] = (stated[option] ?? 0) + size;
        for (const member of list(g['items'])) {
          const m = node(member);
          if (
            (m['sessionYear'] !== undefined && m['sessionYear'] !== sessionYear) ||
            (m['chamber'] !== undefined && m['chamber'] !== 'SENATE')
          ) {
            throw new OwnSiteFormatError('a member outside the Senate session');
          }
          const name = squash(str(m['fullName']) || str(m['shortName']));
          const memberId = m['memberId'];
          const match = ctx.names.resolve(senate, name, date);
          if (
            (typeof memberId === 'number' && members.has(memberId)) ||
            ('personId' in match && members.has(match.personId))
          ) {
            throw new OwnSiteFormatError('a member listed twice on one floor vote');
          }
          if (typeof memberId === 'number') members.add(memberId);
          if ('personId' in match) members.add(match.personId);
          listed[option] = (listed[option] ?? 0) + 1;
          votes.push({ option, name });
        }
      }
      if (votes.length === 0) {
        bump(counts, 'member_votes_missing');
        continue;
      }
      parsed.push({
        key: `${NY_OPENLEG_PARSER_ID}|${String(sessionYear)}|${basePrintNo}|${version}|${date}|1`,
        bodyKey: 'ny-senate',
        sessionId: session.id,
        motionText: action.text,
        motionClassification: '{}',
        startDate: date,
        result: action.outcome,
        billIdentifier: measureId(printNo[1] ?? '', printNo[2] ?? ''),
        counts: COUNTED.map((option) => [option, stated[option] ?? 0] as const),
        votes,
        tallies: [...COUNTED, 'other'].flatMap((option) =>
          stated[option] === undefined && listed[option] === undefined
            ? []
            : [{ option, stated: stated[option] ?? 0, listed: listed[option] ?? 0 }],
        ),
        sourceUrl: billPageUrl(sessionYear, basePrintNo),
        dedupeKey: null,
      });
    }
  }
  return assembleRows(parsed, { ...ctx, url: documents[0]?.url ?? '' }, counts);
}
