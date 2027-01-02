// Delaware General Assembly roll-call parser (`de-votes`): reads the keyless JSON POST endpoints
// (`https://legis.delaware.gov/json/RollCall/GetAllRollCallsByChamberId` for chamber roll-call
// listings and `/json/RollCall/GetRollCallVoteByRollCallId` for member-level vote records) with
// stated vs listed tally verification.
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const DE_VOTES_PARSER_ID = 'de-votes';
export const DE_VOTES_HOST = 'legis.delaware.gov';

const DE_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'legis.delaware.gov',
  'www.legis.delaware.gov',
]);

export const DE_ROLLCALL_LIST_URL = `https://${DE_VOTES_HOST}/json/RollCall/GetAllRollCallsByChamberId`;
export const DE_ROLLCALL_VOTE_URL = `https://${DE_VOTES_HOST}/json/RollCall/GetRollCallVoteByRollCallId`;

/** Delaware chamber ids: `1` = Senate, `2` = House. */
export type DeChamberId = 1 | 2;

export function deRollCallListBody(
  assemblyId: number,
  chamberId: DeChamberId,
  page = 1,
  pageSize = 100,
): string {
  const params = new URLSearchParams({
    sort: '',
    page: String(page),
    pageSize: String(pageSize),
    group: '',
    filter: '',
    assemblyId: String(assemblyId),
    chamberId: String(chamberId),
  });
  return params.toString();
}

export function deRollCallVoteUrl(rollCallId: number): string {
  return `${DE_ROLLCALL_VOTE_URL}?rollCallId=${String(rollCallId)}`;
}

export type DeListedRollCall = {
  readonly rollCallId: number;
  readonly date: string | null;
};

type RawDeListRow = {
  readonly RollCallId?: unknown;
  readonly TakenAtDateTime?: unknown;
};

type RawDeMemberVote = {
  readonly ShortName?: unknown;
  readonly LastName?: unknown;
  readonly SelectVoteTypeCode?: unknown;
};

type RawDeVoteModel = {
  readonly RollCallId?: unknown;
  readonly LegislationDisplayName?: unknown;
  readonly ChamberName?: unknown;
  readonly TakenAtDateTime?: unknown;
  readonly RollCallStatus?: unknown;
  readonly RollCallVoteType?: unknown;
  readonly YesVoteCount?: unknown;
  readonly NoVoteCount?: unknown;
  readonly NotVotingCount?: unknown;
  readonly ConflictVoteCount?: unknown;
  readonly AbsentVoteCount?: unknown;
  readonly AssemblyMemberVotes?: unknown;
};

const ASP_NET_DATE_RE = /\/Date\((-?\d+)\)\//u;
const SHORT_US_DATETIME_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/u;
const MEASURE_RE = /^([A-Z]+)\s*0*(\d+)\b/iu;

function isOfficialDeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && DE_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function parseDeDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const aspMatch = ASP_NET_DATE_RE.exec(raw);
  if (aspMatch?.[1] !== undefined) {
    const ms = Number(aspMatch[1]);
    if (!Number.isFinite(ms)) return null;
    // Delaware operates in America/New_York; shift -5h for consistent calendar day when timestamps are UTC.
    const d = new Date(ms - 5 * 3_600_000);
    return isoDay(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const shortMatch = SHORT_US_DATETIME_RE.exec(raw.trim());
  if (shortMatch !== null) {
    const yrRaw = Number(shortMatch[3]);
    const year = yrRaw < 100 ? 2000 + yrRaw : yrRaw;
    return isoDay(year, Number(shortMatch[1]), Number(shortMatch[2]));
  }
  const isoMatch = /^(\d{4}-\d{2}-\d{2})/u.exec(raw.trim());
  return isoMatch?.[1] ?? null;
}

/** Parses one page of `GetAllRollCallsByChamberId` JSON into roll-call IDs and total count. */
export function parseDeRollCallList(
  jsonText: string,
  from?: string,
): { readonly items: DeListedRollCall[]; readonly total: number; readonly rawCount: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new OwnSiteFormatError('de-votes list response is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new OwnSiteFormatError('de-votes list response is not an object');
  }
  const obj = parsed as { readonly Data?: unknown; readonly Total?: unknown };
  if (!Array.isArray(obj.Data)) {
    throw new OwnSiteFormatError('de-votes list response missing Data array');
  }
  const total = typeof obj.Total === 'number' ? obj.Total : obj.Data.length;
  const items: DeListedRollCall[] = [];
  for (const row of obj.Data as RawDeListRow[]) {
    const rollCallId = typeof row.RollCallId === 'number' ? row.RollCallId : Number(row.RollCallId);
    if (!Number.isSafeInteger(rollCallId) || rollCallId <= 0) continue;
    const date = parseDeDate(row.TakenAtDateTime);
    if (from !== undefined && date !== null && date < from) continue;
    items.push({ rollCallId, date });
  }
  return { items, total, rawCount: obj.Data.length };
}

function mapDeVoteCode(code: string): string | null {
  const u = code.trim().toUpperCase();
  if (u === 'Y' || u === 'YES') return 'yes';
  if (u === 'N' || u === 'NO') return 'no';
  if (u === 'A' || u === 'ABS' || u === 'ABSENT') return 'absent';
  if (u === 'NV' || u === 'NOT VOTING') return 'not voting';
  if (u === 'C' || u === 'CO' || u === 'CONFLICT') return 'abstain';
  return null;
}

function parseDeVoteDoc(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(doc.body);
  } catch {
    throw new OwnSiteFormatError('de-votes vote response is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new OwnSiteFormatError('de-votes vote response is not an object');
  }
  const wrap = parsed as { readonly Success?: unknown; readonly Model?: unknown };
  const model = (wrap.Model ?? parsed) as RawDeVoteModel;
  const rollCallId =
    typeof model.RollCallId === 'number' ? model.RollCallId : Number(model.RollCallId);
  if (!Number.isSafeInteger(rollCallId) || rollCallId <= 0) {
    throw new OwnSiteFormatError('de-votes vote model missing RollCallId');
  }

  const chamberRaw =
    typeof model.ChamberName === 'string' ? model.ChamberName.trim().toLowerCase() : '';
  const bodyKey =
    chamberRaw === 'house' ? 'de-house' : chamberRaw === 'senate' ? 'de-senate' : null;
  if (bodyKey === null) {
    throw new OwnSiteFormatError('de-votes vote model missing ChamberName');
  }
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }

  const date = parseDeDate(model.TakenAtDateTime);
  if (date === null) {
    bump(counts, 'rows_bad_date');
    return null;
  }
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }

  const session = sessionFor(ctx.sessions, date, () => true, null);
  if (session === null) {
    bump(counts, 'session_unknown');
    return null;
  }

  const legName =
    typeof model.LegislationDisplayName === 'string' ? squash(model.LegislationDisplayName) : '';
  const bm = MEASURE_RE.exec(legName);
  const billIdentifier = bm !== null ? measureId(bm[1] ?? '', bm[2] ?? '') : null;

  if (!Array.isArray(model.AssemblyMemberVotes)) {
    throw new OwnSiteFormatError('de-votes vote model missing AssemblyMemberVotes');
  }
  const votes: { readonly option: string; readonly name: string }[] = [];
  const listed: Record<string, number> = {};
  for (const mv of model.AssemblyMemberVotes as RawDeMemberVote[]) {
    const rawName =
      typeof mv.ShortName === 'string' && mv.ShortName.trim() !== ''
        ? mv.ShortName
        : typeof mv.LastName === 'string'
          ? mv.LastName
          : '';
    const name = squash(rawName);
    const opt =
      typeof mv.SelectVoteTypeCode === 'string' ? mapDeVoteCode(mv.SelectVoteTypeCode) : null;
    if (name === '' || opt === null) continue;
    votes.push({ option: opt, name });
    listed[opt] = (listed[opt] ?? 0) + 1;
  }

  const statedYes = Number(model.YesVoteCount ?? 0);
  const statedNo = Number(model.NoVoteCount ?? 0);
  const statedAbsent = Number(model.AbsentVoteCount ?? 0);
  const statedNv = Number(model.NotVotingCount ?? 0);
  const statedConflict = Number(model.ConflictVoteCount ?? 0);

  const countPairs: [string, number][] = [
    ['yes', statedYes],
    ['no', statedNo],
  ];
  const tallies: { option: string; stated: number; listed: number }[] = [
    { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
    { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
  ];
  for (const [opt, sVal] of [
    ['absent', statedAbsent],
    ['not voting', statedNv],
    ['abstain', statedConflict],
  ] as const) {
    const lVal = listed[opt] ?? 0;
    if (sVal > 0 || lVal > 0) {
      countPairs.push([opt, sVal]);
      tallies.push({ option: opt, stated: sVal, listed: lVal });
    }
  }

  const statusRaw = typeof model.RollCallStatus === 'string' ? squash(model.RollCallStatus) : '';
  const result: 'pass' | 'fail' = /\b(?:defeat|fail|reject|table)\b/iu.test(statusRaw)
    ? 'fail'
    : /\b(?:pass|adopt|confirm)\b/iu.test(statusRaw)
      ? 'pass'
      : statedYes > statedNo
        ? 'pass'
        : 'fail';

  const voteType =
    typeof model.RollCallVoteType === 'string' && model.RollCallVoteType.trim() !== ''
      ? ` (${model.RollCallVoteType.trim()})`
      : '';
  const motionText = `${legName || 'Roll Call'} - ${statusRaw || 'Vote'}${voteType}`;

  return {
    key: `${DE_VOTES_PARSER_ID}|${session.identifier}|${bodyKey}|${String(rollCallId)}`,
    bodyKey,
    sessionId: session.id,
    motionText,
    motionClassification: '{passage}',
    startDate: date,
    result,
    billIdentifier,
    counts: countPairs,
    votes,
    tallies,
    sourceUrl: doc.url,
    dedupeKey: null,
    venue: 'floor',
  };
}

/**
 * Parses Delaware `GetRollCallVoteByRollCallId` JSON documents into Open States dump-shaped rows
 * with stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialDeUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const parsed = parseDeVoteDoc(doc, ctx, counts);
    if (parsed !== null) parsedCalls.push(parsed);
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? DE_ROLLCALL_LIST_URL },
    counts,
  );
}
