// South Dakota Legislature JSON API roll-call parser (`sd-api`): reads keyless JSON from
// `https://sdlegislature.gov/api/Sessions`, `/api/Bills/Session/<sessionId>`,
// `/api/Bills/ActionLog/<billId>` (action metadata, floor vs committee venue, stated counts), and
// `/api/Votes/<voteId>` (per-member roll-call votes).
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const SD_API_PARSER_ID = 'sd-api';
export const SD_API_HOST = 'sdlegislature.gov';
export const SD_SESSIONS_URL = 'https://sdlegislature.gov/api/Sessions';

const SD_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'sdlegislature.gov',
  'mylrc.sdlegislature.gov',
]);

/** Official South Dakota session bill list URL. */
export function sdBillsUrl(sessionId: number): string {
  return `https://${SD_API_HOST}/api/Bills/Session/${String(sessionId)}`;
}

/** Official South Dakota bill action log URL. */
export function sdActionLogUrl(billId: number): string {
  return `https://${SD_API_HOST}/api/Bills/ActionLog/${String(billId)}`;
}

/** Official South Dakota roll-call vote detail URL. */
export function sdVoteUrl(voteId: number): string {
  return `https://${SD_API_HOST}/api/Votes/${String(voteId)}`;
}

type SdSessionRow = {
  readonly SessionId?: number | null;
  readonly Year?: string | null;
  readonly SpecialSession?: boolean | null;
};

type SdBillRow = {
  readonly BillId?: number | null;
  readonly BillType?: string | null;
  readonly BillNumber?: string | number | null;
  readonly Introduced?: string | null;
};

type SdActionRow = {
  readonly ActionId?: number | null;
  readonly StatusText?: string | null;
  readonly Description?: string | null;
  readonly ActionDate?: string | null;
  readonly Result?: string | null;
  readonly ActionCommittee?: {
    readonly Name?: string | null;
    readonly FullName?: string | null;
    readonly Body?: string | null;
    readonly FullBody?: boolean | null;
  } | null;
  readonly Vote?: {
    readonly VoteId?: number | null;
    readonly Yeas?: number | null;
    readonly Nays?: number | null;
    readonly Excused?: number | null;
    readonly Absent?: number | null;
    readonly Present?: number | null;
  } | null;
};

type SdVoteBillRef = {
  readonly BillId?: number | null;
  readonly BillType?: string | null;
  readonly BillNumber?: string | number | null;
};

type SdVoteRollCallRow = {
  readonly FirstName?: string | null;
  readonly LastName?: string | null;
  readonly FormattedUniqueName?: string | null;
  readonly Vote1?: string | null;
};

type SdVotePayload = {
  readonly VoteId?: number | null;
  readonly SessionId?: number | null;
  readonly Bill?: readonly SdVoteBillRef[] | null;
  readonly RollCalls?: readonly SdVoteRollCallRow[] | null;
};

export type SdActionVoteMeta = {
  readonly voteId: number;
  readonly date: string;
  readonly bodyKey: 'sd-house' | 'sd-senate';
  readonly venue: 'floor' | 'committee';
  readonly committeeName: string | null;
  readonly motionText: string;
  readonly result: 'pass' | 'fail' | null;
  readonly yeas: number;
  readonly nays: number;
  readonly excused: number;
  readonly absent: number;
  readonly present: number;
};

const ACTION_LOG_URL_RE = /^\/api\/Bills\/ActionLog\/(\d+)$/iu;
const VOTE_URL_RE = /^\/api\/Votes\/(\d+)$/iu;

function isOfficialSdUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && SD_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function parseSdDate(raw: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(raw.trim());
  if (match === null) return null;
  return isoDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

function mapSdVoteOption(
  raw: string,
): 'yes' | 'no' | 'excused' | 'absent' | 'not voting' | 'other' {
  const norm = squash(raw).toLowerCase();
  if (norm === 'yea' || norm === 'yes' || norm === 'aye') return 'yes';
  if (norm === 'nay' || norm === 'no') return 'no';
  if (norm === 'excused') return 'excused';
  if (norm === 'absent') return 'absent';
  if (norm === 'present' || norm === 'not voting') return 'not voting';
  return 'other';
}

/** Parses `/api/Sessions` JSON into a map of session year code (`2027`, `2026`, `2025s`) -> SessionId. */
export function parseSdSessions(body: string): Map<string, number> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('sd-api sessions document is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new OwnSiteFormatError('sd-api sessions payload is not an array');
  }
  const out = new Map<string, number>();
  for (const row of parsed as readonly SdSessionRow[]) {
    const year = squash(row.Year ?? '').toLowerCase();
    const id = row.SessionId;
    if (year !== '' && typeof id === 'number' && Number.isInteger(id)) {
      out.set(year, id);
    }
  }
  return out;
}

/** Parses `/api/Bills/Session/<id>` JSON into bill IDs and normalized bill identifiers. */
export function parseSdBills(
  body: string,
): { readonly billId: number; readonly identifier: string | null }[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('sd-api bills document is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new OwnSiteFormatError('sd-api bills payload is not an array');
  }
  const out: { readonly billId: number; readonly identifier: string | null }[] = [];
  for (const row of parsed as readonly SdBillRow[]) {
    if (typeof row.BillId !== 'number' || !Number.isInteger(row.BillId)) continue;
    const identifier =
      row.BillType !== undefined &&
      row.BillType !== null &&
      row.BillNumber !== undefined &&
      row.BillNumber !== null
        ? measureId(row.BillType, row.BillNumber)
        : null;
    out.push({ billId: row.BillId, identifier });
  }
  return out;
}

/** Extracts vote-bearing action metadata from one `/api/Bills/ActionLog/<billId>` JSON document. */
export function parseSdActionLogVotes(body: string, fromDate?: string): SdActionVoteMeta[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('sd-api action log document is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new OwnSiteFormatError('sd-api action log payload is not an array');
  }
  const out: SdActionVoteMeta[] = [];
  for (const row of parsed as readonly SdActionRow[]) {
    const vote = row.Vote;
    if (vote === null || vote === undefined || typeof vote.VoteId !== 'number') continue;
    const date = parseSdDate(row.ActionDate ?? '');
    if (date === null) continue;
    if (fromDate !== undefined && date < fromDate) continue;
    const bodyCode = squash(row.ActionCommittee?.Body ?? '').toUpperCase();
    const bodyKey: 'sd-house' | 'sd-senate' | null =
      bodyCode === 'H' ? 'sd-house' : bodyCode === 'S' ? 'sd-senate' : null;
    if (bodyKey === null) continue;
    const fullBody = row.ActionCommittee?.FullBody === true;
    const committeeName = fullBody
      ? null
      : squash(row.ActionCommittee?.FullName ?? row.ActionCommittee?.Name ?? '') || null;
    const rawMotion = squash(row.StatusText ?? row.Description ?? '') || 'Roll Call Vote';
    const motionText = committeeName !== null ? `${committeeName}: ${rawMotion}` : rawMotion;
    const resultCode = squash(row.Result ?? '').toUpperCase();
    const result: 'pass' | 'fail' | null =
      resultCode === 'P' ? 'pass' : resultCode === 'F' ? 'fail' : null;
    out.push({
      voteId: vote.VoteId,
      date,
      bodyKey,
      venue: fullBody ? 'floor' : 'committee',
      committeeName,
      motionText,
      result,
      yeas: typeof vote.Yeas === 'number' ? vote.Yeas : 0,
      nays: typeof vote.Nays === 'number' ? vote.Nays : 0,
      excused: typeof vote.Excused === 'number' ? vote.Excused : 0,
      absent: typeof vote.Absent === 'number' ? vote.Absent : 0,
      present: typeof vote.Present === 'number' ? vote.Present : 0,
    });
  }
  return out;
}

/**
 * Parses South Dakota `/api/Bills/ActionLog/<billId>` and `/api/Votes/<voteId>` JSON documents
 * into Open States dump-shaped rows. Only emits roll calls on South Dakota's official host.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const actionByVoteId = new Map<number, SdActionVoteMeta>();
  const voteDocs: NativeDocument[] = [];

  for (const doc of documents) {
    if (!isOfficialSdUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const pathname = new URL(doc.url).pathname;
    if (ACTION_LOG_URL_RE.test(pathname)) {
      for (const meta of parseSdActionLogVotes(doc.body)) {
        actionByVoteId.set(meta.voteId, meta);
      }
      continue;
    }
    if (VOTE_URL_RE.test(pathname)) {
      voteDocs.push(doc);
    }
  }

  const parsedCalls: ParsedRollCall[] = [];
  for (const doc of voteDocs) {
    let payload: unknown;
    try {
      payload = JSON.parse(doc.body);
    } catch {
      throw new OwnSiteFormatError('sd-api vote document is not valid JSON');
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw new OwnSiteFormatError('sd-api vote payload is not an object');
    }
    const vote = payload as SdVotePayload;
    if (typeof vote.VoteId !== 'number' || !Array.isArray(vote.RollCalls)) {
      throw new OwnSiteFormatError('sd-api vote payload missing VoteId or RollCalls');
    }
    const meta = actionByVoteId.get(vote.VoteId);
    if (meta === undefined) {
      bump(counts, 'action_meta_missing');
      continue;
    }
    if (ctx.from !== undefined && meta.date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    if (ctx.chambers[meta.bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }
    const year = meta.date.slice(0, 4);
    const session = sessionFor(ctx.sessions, meta.date, () => true, year);
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    const billList: readonly SdVoteBillRef[] = Array.isArray(vote.Bill)
      ? (vote.Bill as readonly SdVoteBillRef[])
      : [];
    const billEntry = billList[0];
    const billIdentifier =
      billEntry?.BillType !== undefined &&
      billEntry.BillType !== null &&
      billEntry.BillNumber !== undefined &&
      billEntry.BillNumber !== null
        ? measureId(billEntry.BillType, billEntry.BillNumber)
        : null;

    const votes: { readonly option: string; readonly name: string }[] = [];
    let listedYes = 0;
    let listedNo = 0;
    let listedExcused = 0;
    let listedAbsent = 0;
    let listedNotVoting = 0;
    const rollCallRows = vote.RollCalls as readonly SdVoteRollCallRow[];
    for (const rc of rollCallRows) {
      const full = squash(`${rc.FirstName ?? ''} ${rc.LastName ?? ''}`);
      const name = full !== '' ? full : squash(rc.FormattedUniqueName ?? '');
      if (name === '') continue;
      const option = mapSdVoteOption(rc.Vote1 ?? '');
      votes.push({ option, name });
      if (option === 'yes') listedYes += 1;
      else if (option === 'no') listedNo += 1;
      else if (option === 'excused') listedExcused += 1;
      else if (option === 'absent') listedAbsent += 1;
      else if (option === 'not voting') listedNotVoting += 1;
    }

    const countPairs: [string, number][] = [
      ['yes', meta.yeas],
      ['no', meta.nays],
    ];
    if (meta.excused > 0) countPairs.push(['excused', meta.excused]);
    if (meta.absent > 0) countPairs.push(['absent', meta.absent]);
    if (meta.present > 0) countPairs.push(['not voting', meta.present]);

    const tallies: { option: string; stated: number; listed: number }[] = [
      { option: 'yes', stated: meta.yeas, listed: listedYes },
      { option: 'no', stated: meta.nays, listed: listedNo },
    ];
    if (meta.excused > 0 || listedExcused > 0) {
      tallies.push({ option: 'excused', stated: meta.excused, listed: listedExcused });
    }
    if (meta.absent > 0 || listedAbsent > 0) {
      tallies.push({ option: 'absent', stated: meta.absent, listed: listedAbsent });
    }
    if (meta.present > 0 || listedNotVoting > 0) {
      tallies.push({ option: 'not voting', stated: meta.present, listed: listedNotVoting });
    }

    const motionClassification =
      meta.venue === 'committee'
        ? '{committee-passage}'
        : /\b(?:pass|do\s+pass|adopt|concur|override)\b/iu.test(meta.motionText)
          ? '{passage}'
          : '{}';

    parsedCalls.push({
      key: `${SD_API_PARSER_ID}|${String(vote.SessionId ?? year)}|${meta.bodyKey}|${String(vote.VoteId)}`,
      bodyKey: meta.bodyKey,
      sessionId: session.id,
      motionText: meta.motionText,
      motionClassification,
      startDate: meta.date,
      result: meta.result ?? (meta.yeas > meta.nays ? 'pass' : 'fail'),
      billIdentifier,
      counts: countPairs,
      votes,
      tallies,
      sourceUrl: doc.url,
      dedupeKey: null,
      venue: meta.venue,
      ...(meta.venue === 'committee' ? { committeeName: meta.committeeName } : {}),
    });
  }

  return assembleRows(parsedCalls, { ...ctx, url: documents[0]?.url ?? SD_SESSIONS_URL }, counts);
}
