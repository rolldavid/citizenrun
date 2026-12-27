// Virginia's roll calls from the Legislative Information System's data files (`va-lis`). LIS
// publishes each session's files under one folder named by the session code (`20261` is the 2026
// regular session): HISTORY.CSV holds every bill's actions with tallies and vote ids; VOTE.CSV
// holds one row per vote id, each member's code followed by the member's vote; Members.csv names
// each member code; Committees.csv names each standing committee code. Floor vote ids are digits
// in the House and `SV<n>` in the Senate; committee (`H14V2610034`, `S2V1869`) and subcommittee
// (`H14003V2610048`) votes are classified distinctly under their standing committee name (using
// the parent committee from Committees.csv for subcommittees).
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { csvFields, measureId, sessionFor, squash, textLines, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const VA_LIS_PARSER_ID = 'va-lis';
export const VA_LIS_HOST = 'lis.blob.core.windows.net';

export type VaFile = 'VOTE.CSV' | 'HISTORY.CSV' | 'Members.csv' | 'Committees.csv';

/** A data file of a session (`20261`). */
export function vaFileUrl(session: string, file: VaFile): string {
  return `https://${VA_LIS_HOST}/lisfiles/${session}/${file}`;
}

const FILE_URL = /\/lisfiles\/(\d{5})\/(VOTE\.CSV|HISTORY\.CSV|Members\.csv|Committees\.csv)$/iu;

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

/** Normalises a standing committee code (`S2` -> `S02`, `H14` -> `H14`). */
function normaliseCommitteeCode(code: string): string {
  const match = /^([HS])(\d{1,2})$/u.exec(code.trim().toUpperCase());
  if (match === null) return code.trim().toUpperCase();
  return `${match[1] ?? ''}${(match[2] ?? '').padStart(2, '0')}`;
}

export type VaCommittee = {
  readonly chamber: string;
  readonly name: string;
};

/** The standing committees of Committees.csv (`H14`, `S02`) with their chamber letter and name. */
export function parseCommittees(body: string): Map<string, VaCommittee> {
  const lines = textLines(body);
  const header = csvFields(lines[0] ?? '').map((field) => field.trim());
  const chamber = header.indexOf('CHAMBER');
  const name = header.indexOf('COM_NAME');
  const code = header.indexOf('COM_COMNO');
  if (chamber < 0 || name < 0 || code < 0) throw new OwnSiteFormatError('not a Committees.csv');
  const out = new Map<string, VaCommittee>();
  for (const line of lines.slice(1)) {
    const fields = csvFields(line);
    const rawId = (fields[code] ?? '').trim();
    if (rawId !== '') {
      out.set(normaliseCommitteeCode(rawId), {
        chamber: (fields[chamber] ?? '').trim(),
        name: squash(fields[name] ?? ''),
      });
    }
  }
  return out;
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

/** A floor, committee or subcommittee tally: `(15-Y 7-N)` or `(64-Y 34-N 0-A)`. */
const ANY_TALLY = /\s*\((\d+)-Y (\d+)-N(?: (\d+)-A)?\)/u;

const FLOOR_ID: Readonly<Record<string, RegExp>> = { H: /^\d+$/u, S: /^SV\d+$/u };
const COMMITTEE_ID = /^([HS])(\d{1,2})V\d+$/u;
const SUBCOMMITTEE_ID = /^([HS])(\d{1,2})(\d{3})V\d+$/u;
const COMMITTEE_ACTION =
  /\b(?:Subcommittee|Reported from|Rereferred from|Passed by indefinitely in|Continued to next session in|Tabled in|Stricken (?:at request of Patron|from docket) (?:in|by)|Failed to report|Incorporated by|Left in)\b/iu;
const FLOOR_ACTION =
  /\b(?:Passed (?:House|Senate)|Defeated by (?:House|Senate)|Agreed to by (?:House|Senate)|(?:House|Senate) concurred|(?:House|Senate) insisted|Conference report|Constitutional reading dispensed|Read third time|Amendment #\d+ (?:agreed|rejected))\b/iu;

const BODY_KEYS: Readonly<Record<string, string>> = { H: 'va-house', S: 'va-senate' };

/** The vote letters: Y yea, N nay, A abstain, X did not vote. */
const OPTIONS: Readonly<Record<string, string>> = {
  Y: 'yes',
  N: 'no',
  A: 'abstain',
  X: 'not voting',
};

export type VaVoteClassification =
  | {
      readonly venue: 'floor';
      readonly chamber: 'H' | 'S';
      readonly committeeCode: null;
      readonly isSubcommittee: false;
    }
  | {
      readonly venue: 'committee';
      readonly chamber: 'H' | 'S';
      /** Standing committee code (`H14`, `S02`); for subcommittees, the parent committee code. */
      readonly committeeCode: string | null;
      readonly isSubcommittee: boolean;
    };

/**
 * Classifies a HISTORY.CSV action as a floor, committee or subcommittee vote, or null when it is
 * not a vote action. Floor ids are digits in the House and `SV<n>` in the Senate; standing
 * committee ids are `H<nn>V<n>` / `S<n|nn>V<n>`; subcommittee ids are `H<nn><mmm>V<n>` (mapped to
 * the parent committee code `H<nn>`). Actions with an empty or bill-number refid are classified
 * from their description and tally so floor votes are never mislabelled as committee votes or vice
 * versa.
 */
export function classifyVoteAction(action: VaAction): VaVoteClassification | null {
  const chamber = action.description.slice(0, 1);
  if (chamber !== 'H' && chamber !== 'S') return null;

  const floor = FLOOR_ID[chamber];
  if (floor !== undefined && floor.test(action.refid)) {
    return { venue: 'floor', chamber, committeeCode: null, isSubcommittee: false };
  }

  const com = COMMITTEE_ID.exec(action.refid);
  if (com !== null && com[1] === chamber) {
    return {
      venue: 'committee',
      chamber,
      committeeCode: normaliseCommitteeCode(`${com[1]}${com[2] ?? ''}`),
      isSubcommittee: false,
    };
  }

  const sub = SUBCOMMITTEE_ID.exec(action.refid);
  if (sub !== null && sub[1] === chamber) {
    return {
      venue: 'committee',
      chamber,
      committeeCode: normaliseCommitteeCode(`${sub[1]}${sub[2] ?? ''}`),
      isSubcommittee: true,
    };
  }

  // Fallback for tallied actions carrying an empty refid or a target bill number as refid.
  if (!ANY_TALLY.test(action.description)) return null;
  if (COMMITTEE_ACTION.test(action.description)) {
    return {
      venue: 'committee',
      chamber,
      committeeCode: null,
      isSubcommittee: /\bSubcommittee\b/iu.test(action.description),
    };
  }
  if (FLOOR_TALLY.test(action.description) || FLOOR_ACTION.test(action.description)) {
    return { venue: 'floor', chamber, committeeCode: null, isSubcommittee: false };
  }
  return null;
}

/** Fail when the action says the question failed, pass when it says it carried, else by the tally. */
function resultOf(motion: string, yes: number, no: number): 'pass' | 'fail' {
  if (/\b(fail(ed|s)?|defeated|rejected|not agreed|refused)\b/iu.test(motion)) return 'fail';
  if (
    /\b(passed(?!\s+by\b)|agreed|adopted|concurred|sustained|overridden|engrossed)\b/iu.test(motion)
  ) {
    return 'pass';
  }
  return yes > no ? 'pass' : 'fail';
}

/**
 * Parses a session's HISTORY.CSV, VOTE.CSV, Members.csv and optional Committees.csv to dump rows:
 * each floor, committee and subcommittee vote of a known chamber and session dated on or after
 * `ctx.from`, its stated tally beside the members the vote row lists, and the linked member votes.
 * Committee and subcommittee roll calls carry `motion_classification: '{committee-passage}'` and
 * prefix their motion with the standing committee name (the parent committee for subcommittees).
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
  const committeesDoc = byFile.get('COMMITTEES.CSV');
  if (voteDoc === undefined || historyDoc === undefined || membersDoc === undefined) {
    throw new OwnSiteFormatError('the session needs its VOTE.CSV, HISTORY.CSV and Members.csv');
  }
  const session = voteDoc.session;
  if (
    historyDoc.session !== session ||
    membersDoc.session !== session ||
    (committeesDoc !== undefined && committeesDoc.session !== session)
  ) {
    throw new OwnSiteFormatError('the files are of different sessions');
  }
  const members = parseMembers(membersDoc.body);
  const votes = parseVoteRows(voteDoc.body);
  const committees =
    committeesDoc === undefined
      ? new Map<string, VaCommittee>()
      : parseCommittees(committeesDoc.body);
  const actions = parseHistory(historyDoc.body);

  // Track (billId, refid) pairs that already have a tallied action so companion untallied lines
  // (e.g. a referral line sharing the reporting vote's refid) are not emitted twice.
  const talliedPairs = new Set<string>();
  for (const action of actions) {
    if (action.refid !== '' && ANY_TALLY.test(action.description)) {
      talliedPairs.add(`${action.billId}|${action.refid}`);
    }
  }

  const year = session.slice(0, 4);
  const counts: Counts = {};
  const parsed: ParsedRollCall[] = [];
  for (const action of actions) {
    const tally = ANY_TALLY.exec(action.description);
    const row = action.refid === '' ? undefined : votes.get(action.refid);
    const hasRow = row !== undefined && row.length > 0;
    if (tally === null) {
      if (!hasRow || talliedPairs.has(`${action.billId}|${action.refid}`)) continue;
      if (!row.some((v) => v.vote === 'Y' || v.vote === 'N' || v.vote === 'A')) {
        bump(counts, 'voice_vote_skipped');
        continue;
      }
    }

    const kind = classifyVoteAction(action);
    if (kind === null) continue;

    if (!hasRow) {
      bump(counts, 'vote_row_missing');
      bump(
        counts,
        kind.venue === 'floor' ? 'floor_vote_row_missing' : 'committee_vote_row_missing',
      );
      continue;
    }
    if (action.date === null) throw new OwnSiteFormatError('a vote without its date');
    if (ctx.from !== undefined && action.date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    const bodyKey = BODY_KEYS[kind.chamber] ?? '';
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

    let committeeName: string | null = null;
    if (kind.venue === 'committee') {
      const resolved = kind.committeeCode === null ? undefined : committees.get(kind.committeeCode);
      committeeName = resolved?.name ?? null;
      if (committeeName === null) bump(counts, 'committee_name_missing');
    }

    const rawMotion = action.description.slice(1).replace(ANY_TALLY, '').trim();
    const motionText = committeeName !== null ? `${committeeName}: ${rawMotion}` : rawMotion;
    const bill = /^([A-Z]+)(\d+)$/u.exec(action.billId);

    const unknownTallies = Object.entries(listed)
      .filter(([word]) => OPTIONS[word] === undefined)
      .map(([, n]) => ({ option: 'unknown', stated: 0, listed: n }));

    let yesCount: number;
    let noCount: number;
    let abstainCount: number;
    let tallies: ParsedRollCall['tallies'];
    if (tally !== null) {
      const statedY = Number(tally[1]);
      const statedN = Number(tally[2]);
      const statedA = tally[3] !== undefined ? Number(tally[3]) : null;
      yesCount = statedY;
      noCount = statedN;
      abstainCount = statedA ?? listed['A'] ?? 0;
      tallies = [
        { option: 'yes', stated: statedY, listed: listed['Y'] ?? 0 },
        { option: 'no', stated: statedN, listed: listed['N'] ?? 0 },
        { option: 'abstain', stated: statedA ?? 0, listed: listed['A'] ?? 0 },
        ...unknownTallies,
      ];
    } else {
      yesCount = listed['Y'] ?? 0;
      noCount = listed['N'] ?? 0;
      abstainCount = listed['A'] ?? 0;
      tallies = unknownTallies;
    }

    bump(
      counts,
      kind.venue === 'floor'
        ? 'floor_roll_calls'
        : kind.isSubcommittee
          ? 'subcommittee_roll_calls'
          : 'committee_roll_calls',
    );

    parsed.push({
      key: `${VA_LIS_PARSER_ID}|${session}|${action.billId}|${action.refid}`,
      bodyKey,
      sessionId: found.id,
      motionText,
      motionClassification: kind.venue === 'committee' ? '{committee-passage}' : '{}',
      startDate: action.date,
      result: resultOf(rawMotion, yesCount, noCount),
      billIdentifier: bill === null ? null : measureId(bill[1] ?? '', bill[2] ?? ''),
      counts: [
        ['yes', yesCount],
        ['no', noCount],
        ['abstain', abstainCount],
        ['not voting', listed['X'] ?? 0],
      ],
      votes: memberVotes,
      tallies,
      sourceUrl: voteDoc.url,
      dedupeKey: null,
      venue: kind.venue,
      ...(kind.venue === 'committee' ? { committeeName } : {}),
    });
  }
  return assembleRows(parsed, { ...ctx, url: voteDoc.url }, counts);
}
