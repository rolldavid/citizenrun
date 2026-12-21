// Virginia's roll calls from the Legislative Information System's data files (`va-lis`,
// DATA-records-daily, D-945). LIS publishes each session's files under one folder named by the
// session code (`20261` is the 2026 regular session): HISTORY.CSV holds every bill's actions, and a
// floor vote's action states its tally (`Passed Senate (21-Y 19-N 0-A)`) and names the vote id;
// VOTE.CSV holds one row per vote id, each member's code followed by the member's vote; Members.csv
// names each member code. A floor vote of the House has an all-digit id, one of the Senate `SV<n>`;
// the committee and subcommittee votes (`H14V2610034`, `S2V1869`) are counted and left out.
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { csvFields, measureId, sessionFor, squash, textLines, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const VA_LIS_PARSER_ID = 'va-lis';
export const VA_LIS_HOST = 'lis.blob.core.windows.net';

export type VaFile = 'VOTE.CSV' | 'HISTORY.CSV' | 'Members.csv';

/** A data file of a session (`20261`). */
export function vaFileUrl(session: string, file: VaFile): string {
  return `https://${VA_LIS_HOST}/lisfiles/${session}/${file}`;
}

const FILE_URL = /\/lisfiles\/(\d{5})\/(VOTE\.CSV|HISTORY\.CSV|Members\.csv)$/iu;

/** The session code and the file a URL names, or null. */
function fileOf(url: string): { session: string; file: string } | null {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const match = FILE_URL.exec(path);
  if (match === null) return null;
  return { session: match[1] ?? '', file: (match[2] ?? '').toUpperCase() };
}

/** The member codes of Members.csv (`H0386`) with their chamber letter and name. */
export function parseMembers(body: string): Map<string, { chamber: string; name: string }> {
  const lines = textLines(body);
  const header = csvFields(lines[0] ?? '').map((field) => field.trim());
  const house = header.indexOf('MBR_HOU');
  const code = header.indexOf('MBR_MBRNO');
  const name = header.indexOf('MBR_NAME');
  if (house < 0 || code < 0 || name < 0) throw new OwnSiteFormatError('not a Members.csv');
  const out = new Map<string, { chamber: string; name: string }>();
  for (const line of lines.slice(1)) {
    const fields = csvFields(line);
    const id = (fields[code] ?? '').trim();
    if (id !== '') {
      out.set(id, { chamber: (fields[house] ?? '').trim(), name: squash(fields[name] ?? '') });
    }
  }
  return out;
}

/** VOTE.CSV: each vote id with its members' codes and votes, in the file's order. */
export function parseVoteRows(body: string): Map<string, { code: string; vote: string }[]> {
  const out = new Map<string, { code: string; vote: string }[]>();
  textLines(body).forEach((line, index) => {
    const fields = csvFields(line).map((field) => field.trim());
    const id = fields[0] ?? '';
    // The file's first line is a single field (`10458X`), not a vote row.
    if (index === 0 && fields.length === 1) return;
    const votes: { code: string; vote: string }[] = [];
    for (let i = 1; i + 1 < fields.length; i += 2) {
      votes.push({ code: fields[i] ?? '', vote: fields[i + 1] ?? '' });
    }
    out.set(id, votes);
  });
  return out;
}

export type VaAction = {
  readonly billId: string;
  readonly date: string | null;
  readonly description: string;
  readonly refid: string;
};

/** HISTORY.CSV's rows. */
export function parseHistory(body: string): VaAction[] {
  const lines = textLines(body);
  const header = csvFields(lines[0] ?? '').map((field) => field.trim());
  const idx = ['Bill_id', 'History_date', 'History_description', 'History_refid'].map((name) =>
    header.indexOf(name),
  );
  if (idx.some((i) => i < 0)) throw new OwnSiteFormatError('not a HISTORY.CSV');
  const [bill = 0, date = 1, description = 2, refid = 3] = idx;
  return lines.slice(1).map((line) => {
    const fields = csvFields(line);
    return {
      billId: (fields[bill] ?? '').trim(),
      date: usDate(fields[date] ?? ''),
      description: squash(fields[description] ?? ''),
      refid: (fields[refid] ?? '').trim(),
    };
  });
}

/** A floor tally as the actions write it: `(64-Y 34-N 0-A)`. */
const FLOOR_TALLY = /\s*\((\d+)-Y (\d+)-N (\d+)-A\)/u;

/** A committee or subcommittee tally: `(15-Y 7-N)`. */
const ANY_TALLY = /\((\d+)-Y (\d+)-N(?: (\d+)-A)?\)/u;

const FLOOR_ID: Readonly<Record<string, RegExp>> = { H: /^\d+$/u, S: /^SV\d+$/u };
const BODY_KEYS: Readonly<Record<string, string>> = { H: 'va-house', S: 'va-senate' };

/** The vote letters: Y yea, N nay, A abstain, X did not vote. */
const OPTIONS: Readonly<Record<string, string>> = {
  Y: 'yes',
  N: 'no',
  A: 'abstain',
  X: 'not voting',
};

/** Fail when the action says the question failed, pass when it says it carried, else by the tally. */
function resultOf(motion: string, yes: number, no: number): 'pass' | 'fail' {
  if (/\b(fail(ed|s)?|defeated|rejected|not agreed|refused)\b/iu.test(motion)) return 'fail';
  if (/\b(passed|agreed|adopted|concurred|sustained|overridden|engrossed)\b/iu.test(motion)) {
    return 'pass';
  }
  return yes > no ? 'pass' : 'fail';
}

/**
 * Parses a session's HISTORY.CSV, VOTE.CSV and Members.csv to dump rows: each floor vote of a
 * known chamber and session dated on or after `ctx.from`, its stated tally beside the members the
 * vote row lists, and the linked member votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const byFile = new Map<string, NativeDocument & { session: string }>();
  for (const doc of documents) {
    const file = fileOf(doc.url);
    if (file !== null) byFile.set(file.file, { ...doc, session: file.session });
  }
  const voteDoc = byFile.get('VOTE.CSV');
  const historyDoc = byFile.get('HISTORY.CSV');
  const membersDoc = byFile.get('MEMBERS.CSV');
  if (voteDoc === undefined || historyDoc === undefined || membersDoc === undefined) {
    throw new OwnSiteFormatError('the session needs its VOTE.CSV, HISTORY.CSV and Members.csv');
  }
  const session = voteDoc.session;
  if (historyDoc.session !== session || membersDoc.session !== session) {
    throw new OwnSiteFormatError('the files are of different sessions');
  }
  const members = parseMembers(membersDoc.body);
  const votes = parseVoteRows(voteDoc.body);
  const year = session.slice(0, 4);
  const counts: Counts = {};
  const parsed: ParsedRollCall[] = [];
  for (const action of parseHistory(historyDoc.body)) {
    if (!ANY_TALLY.test(action.description)) continue;
    const tally = FLOOR_TALLY.exec(action.description);
    const chamber = action.description.slice(0, 1);
    const floor = FLOOR_ID[chamber];
    if (tally === null || floor === undefined || !floor.test(action.refid)) {
      bump(counts, 'committee_skipped');
      continue;
    }
    const row = votes.get(action.refid);
    if (row === undefined || row.length === 0) {
      bump(counts, 'vote_row_missing');
      continue;
    }
    if (action.date === null) throw new OwnSiteFormatError('a floor vote without its date');
    if (ctx.from !== undefined && action.date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    const bodyKey = BODY_KEYS[chamber] ?? '';
    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }
    const found = sessionFor(
      ctx.sessions,
      action.date,
      (s) => s.identifier.startsWith(year),
      session.endsWith('1') ? year : null,
    );
    if (found === null) {
      bump(counts, 'session_unknown');
      continue;
    }
    const listed: Record<string, number> = {};
    const memberVotes: { option: string; name: string }[] = [];
    for (const vote of row) {
      listed[vote.vote] = (listed[vote.vote] ?? 0) + 1;
      const member = members.get(vote.code);
      if (member === undefined) bump(counts, 'member_code_unknown');
      memberVotes.push({ option: OPTIONS[vote.vote] ?? 'other', name: member?.name ?? '' });
    }
    const stated = { Y: Number(tally[1]), N: Number(tally[2]), A: Number(tally[3]) };
    const motion = action.description.slice(1).replace(FLOOR_TALLY, '').trim();
    const bill = /^([A-Z]+)(\d+)$/u.exec(action.billId);
    parsed.push({
      key: `${VA_LIS_PARSER_ID}|${session}|${action.refid}`,
      bodyKey,
      sessionId: found.id,
      motionText: motion,
      motionClassification: '{}',
      startDate: action.date,
      result: resultOf(motion, stated.Y, stated.N),
      billIdentifier: bill === null ? null : measureId(bill[1] ?? '', bill[2] ?? ''),
      counts: [
        ['yes', stated.Y],
        ['no', stated.N],
        ['abstain', stated.A],
        ['not voting', listed['X'] ?? 0],
      ],
      votes: memberVotes,
      tallies: [
        { option: 'yes', stated: stated.Y, listed: listed['Y'] ?? 0 },
        { option: 'no', stated: stated.N, listed: listed['N'] ?? 0 },
        { option: 'abstain', stated: stated.A, listed: listed['A'] ?? 0 },
        ...Object.entries(listed)
          .filter(([word]) => OPTIONS[word] === undefined)
          .map(([, n]) => ({ option: 'unknown', stated: 0, listed: n })),
      ],
      sourceUrl: voteDoc.url,
      dedupeKey: null,
    });
  }
  return assembleRows(parsed, { ...ctx, url: voteDoc.url }, counts);
}
