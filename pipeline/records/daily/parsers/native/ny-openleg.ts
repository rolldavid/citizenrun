// New York Senate floor roll calls from the Senate's Open Legislation API (`ny-openleg`,
// DATA-records-daily, D-945). The API answers only with a key, sent as the `key` query parameter;
// without one every request is refused (401), so the reader that calls it stays off until a key is
// configured, and this parser reads the answers it would hand over. A bill's answer
// (`/api/3/bills/{session}/{printNo}`) lists its votes under `result.votes.items`, each with its
// amendment version, type (FLOOR or COMMITTEE), date and `memberVotes.items`: a map from a vote
// code (AYE, AYEWR aye with reservations, NAY, ABS absent, EXC excused, ABD abstained) to the
// members who voted so and that group's `size`. The bill updates list (`/api/3/bills/updates/
// {from}/{to}?filter=vote`) names the bills whose votes changed. The floor votes are the Senate's;
// committee votes are counted and left out.
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const NY_OPENLEG_PARSER_ID = 'ny-openleg';
export const NY_OPENLEG_HOST = 'legislation.nysenate.gov';

/** A bill's answer, without the key (the reader adds it and never logs or stores it). */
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

/** The Senate action of the vote's day that records its outcome, if the answer lists one. */
function actionOf(result: Node, date: string): string | null {
  for (const action of list(node(result['actions'])['items'])) {
    const a = node(action);
    if (str(a['date']) !== date || str(a['chamber']) !== 'SENATE') continue;
    const text = squash(str(a['text']));
    if (/\b(PASSED|DEFEATED|LOST|FAILED|ADOPTED)\b/u.test(text)) return text;
  }
  return null;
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
  for (const doc of documents) {
    const result = node(parseJson(doc.body)['result']);
    const basePrintNo = str(result['basePrintNo']);
    const sessionYear = result['session'];
    const printNo = /^([A-Z])(\d+)$/u.exec(basePrintNo);
    if (printNo === null || typeof sessionYear !== 'number') {
      throw new OwnSiteFormatError('a bill answer without its print number and session');
    }
    const perDay = new Map<string, number>();
    for (const vote of list(node(result['votes'])['items'])) {
      const v = node(vote);
      if (str(v['voteType']) !== 'FLOOR') {
        bump(counts, 'committee_skipped');
        continue;
      }
      const date = str(v['voteDate']).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
        throw new OwnSiteFormatError('a floor vote without its date');
      }
      const version = str(v['version']);
      const ordinal = (perDay.get(`${version}|${date}`) ?? 0) + 1;
      perDay.set(`${version}|${date}`, ordinal);
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }
      if (ctx.chambers['ny-senate'] === undefined) {
        bump(counts, 'chamber_unknown');
        continue;
      }
      const years = `${String(sessionYear)}-${String(sessionYear + 1)}`;
      const session = sessionFor(
        ctx.sessions,
        date,
        (s) => s.identifier.startsWith(String(sessionYear)),
        years,
      );
      if (session === null) {
        bump(counts, 'session_unknown');
        continue;
      }
      const stated: Record<string, number> = {};
      const listed: Record<string, number> = {};
      const votes: { option: string; name: string }[] = [];
      for (const [code, group] of Object.entries(node(node(v['memberVotes'])['items']))) {
        const option = OPTIONS[code] ?? 'other';
        const g = node(group);
        const size = g['size'];
        if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) {
          throw new OwnSiteFormatError('a vote group without its size');
        }
        stated[option] = (stated[option] ?? 0) + size;
        for (const member of list(g['items'])) {
          const m = node(member);
          const name = squash(str(m['fullName']) || str(m['shortName']));
          listed[option] = (listed[option] ?? 0) + 1;
          votes.push({ option, name });
        }
      }
      const action = actionOf(result, date);
      const yes = stated['yes'] ?? 0;
      const no = stated['no'] ?? 0;
      let outcome: 'pass' | 'fail' = yes > no ? 'pass' : 'fail';
      if (action !== null && /\b(DEFEATED|LOST|FAILED)\b/u.test(action)) outcome = 'fail';
      else if (action !== null) outcome = 'pass';
      parsed.push({
        key: `${NY_OPENLEG_PARSER_ID}|${String(sessionYear)}|${basePrintNo}|${version}|${date}|${String(ordinal)}`,
        bodyKey: 'ny-senate',
        sessionId: session.id,
        motionText: action ?? 'Floor vote',
        motionClassification: '{}',
        startDate: date,
        result: outcome,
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
