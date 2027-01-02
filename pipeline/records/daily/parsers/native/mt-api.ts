// Montana Legislature REST API roll-call parser (`mt-api`): reads keyless JSON from
// `https://api.legmt.gov/` (`legislators/v1/sessions`, `legislators/v1/legislators/findBySessionId`,
// `bills/v1/bills/search`, and `bills/v1/votes/findByBillId`) for House and Senate floor roll calls
// with per-member votes. `api.legmt.gov/robots.txt` declares `Crawl-delay: 10`, honored via
// `MT_CRAWL_DELAY_MS` and conservative per-run vote filtering.
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { NameResolveHint, OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const MT_API_PARSER_ID = 'mt-api';
export const MT_API_HOST = 'api.legmt.gov';

/** Official `robots.txt` crawl delay on `api.legmt.gov` (`Crawl-delay: 10`). */
export const MT_CRAWL_DELAY_MS = 10_000;

const MT_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'api.legmt.gov',
  'bearbeta.legmt.gov',
  'votes.legmt.gov',
  'bills.legmt.gov',
  'legmt.gov',
  'www.legmt.gov',
]);

/** Official Montana sessions catalog URL. */
export const MT_SESSIONS_URL = `https://${MT_API_HOST}/legislators/v1/sessions`;

/** Official Montana legislators directory URL for a numeric `sessionId`. */
export function mtLegislatorsUrl(sessionId: number): string {
  return `https://${MT_API_HOST}/legislators/v1/legislators/findBySessionId?sessionId=${String(sessionId)}`;
}

/** Official Montana paginated bill search URL (`POST` with `{ sessionIds: [sessionId] }`). */
export function mtBillsSearchUrl(limit = 100, offset = 0): string {
  return `https://${MT_API_HOST}/bills/v1/bills/search?limit=${String(limit)}&offset=${String(offset)}`;
}

/** Official Montana bill votes URL for a numeric `billId`. */
export function mtBillVotesUrl(billId: number): string {
  return `https://${MT_API_HOST}/bills/v1/votes/findByBillId?billId=${String(billId)}`;
}

type MtSessionRow = {
  readonly id?: number | null;
  readonly ordinals?: string | null;
  readonly startDate?: string | null;
  readonly type?: string | null;
  readonly active?: boolean | null;
};

type MtLegislatorRow = {
  readonly id?: number | null;
  readonly firstName?: string | null;
  readonly lastName?: string | null;
  readonly displayName?: string | null;
  readonly chamber?: string | null;
  readonly politicalParty?: { readonly code?: string | null; readonly name?: string | null } | null;
  readonly district?: { readonly number?: number | string | null } | null;
};

type MtBillSearchPage = {
  readonly content?: readonly MtBillSummary[] | null;
  readonly last?: boolean | null;
  readonly totalPages?: number | null;
};

type MtBillSummary = {
  readonly id?: number | null;
  readonly billNumber?: number | string | null;
  readonly billType?: { readonly code?: string | null } | null;
  readonly draft?: {
    readonly billStatuses?:
      | readonly {
          readonly timeStamp?: string | null;
          readonly vote?: { readonly id?: number | null; readonly dateTime?: string | null } | null;
        }[]
      | null;
  } | null;
};

type MtLegislatorVoteRow = {
  readonly legislatorId?: number | null;
  readonly voteType?: string | null;
};

type MtVoteRow = {
  readonly id?: number | null;
  readonly sessionId?: number | null;
  readonly dateTime?: string | null;
  readonly motion?: string | null;
  readonly voteMotion?: string | null;
  readonly systemId?: {
    readonly chamber?: string | null;
    readonly sequence?: number | null;
  } | null;
  readonly bill?: {
    readonly id?: number | null;
    readonly billNumber?: number | string | null;
    readonly billType?: { readonly code?: string | null } | null;
  } | null;
  readonly billStatus?: {
    readonly result?: string | null;
    readonly timeStamp?: string | null;
    readonly standingCommitteeId?: number | null;
    readonly billStatusCode?: {
      readonly chamber?: string | null;
      readonly name?: string | null;
    } | null;
  } | null;
  readonly legislatorVotes?: readonly MtLegislatorVoteRow[] | null;
};

type MtMemberMeta = {
  readonly name: string;
  readonly hint: NameResolveHint;
};

const LEGISLATORS_PATH_RE = /^\/legislators\/v1\/legislators\/findBySessionId$/u;
const VOTES_PATH_RE = /^\/bills\/v1\/votes\/findByBillId$/u;

function isOfficialMtUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && MT_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function parseMtDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(raw.trim());
  if (match === null) return null;
  return isoDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

function partyCodeFromMt(
  party: { readonly code?: string | null; readonly name?: string | null } | null | undefined,
): string | null {
  if (party === null || party === undefined) return null;
  const code = squash(party.code ?? '').toUpperCase();
  if (code === 'R' || code === 'D') return code;
  const lower = squash(party.name ?? '').toLowerCase();
  if (lower.includes('republican')) return 'R';
  if (lower.includes('democrat')) return 'D';
  return null;
}

function voteOptionFromMt(raw: string | null | undefined): string {
  const upper = squash(raw ?? '').toUpperCase();
  if (upper === 'YES' || upper === 'YES_EXCUSED' || upper === 'AYE' || upper === 'YEA') {
    return 'yes';
  }
  if (upper === 'NO' || upper === 'NO_EXCUSED' || upper === 'NAY') {
    return 'no';
  }
  if (upper === 'EXCUSED') return 'excused';
  if (upper === 'ABSENT') return 'absent';
  if (upper === 'ABSTAIN') return 'abstain';
  return 'not voting';
}

/**
 * Maps Montana session identifiers (e.g., `2025`, `2027`, `20271`) to numeric API `sessionId`s
 * from `/legislators/v1/sessions`.
 */
export function parseMtSessions(body: string): Map<string, number> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('mt-api sessions document is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new OwnSiteFormatError('mt-api sessions payload is not an array');
  }
  const out = new Map<string, number>();
  for (const row of parsed as readonly MtSessionRow[]) {
    const id = row.id;
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) continue;
    const ord = squash(row.ordinals ?? '');
    if (ord !== '') out.set(ord.toLowerCase(), id);
    const yearMatch = /^(\d{4})/u.exec(ord !== '' ? ord : (row.startDate ?? ''));
    const type = squash(row.type ?? '').toUpperCase();
    if (yearMatch?.[1] !== undefined && (type === '' || type === 'REGULAR')) {
      out.set(yearMatch[1], id);
    }
  }
  return out;
}

/**
 * Parses `/legislators/v1/legislators/findBySessionId` into a `legislatorId -> member` map,
 * discarding email addresses, phone numbers, and office details.
 */
export function parseMtLegislators(body: string): Map<number, MtMemberMeta> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('mt-api legislators document is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new OwnSiteFormatError('mt-api legislators payload is not an array');
  }
  const out = new Map<number, MtMemberMeta>();
  for (const row of parsed as readonly MtLegislatorRow[]) {
    const id = row.id;
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) continue;
    const combined = squash(`${row.firstName ?? ''} ${row.lastName ?? ''}`);
    const display = squash(row.displayName ?? '');
    const name = combined !== '' ? combined : display;
    if (name === '') continue;
    const dist =
      row.district?.number !== null &&
      row.district?.number !== undefined &&
      String(row.district.number).trim() !== ''
        ? String(row.district.number).trim()
        : null;
    const party = partyCodeFromMt(row.politicalParty);
    out.set(id, {
      name,
      hint: {
        ...(dist === null ? {} : { district: dist }),
        ...(party === null ? {} : { party }),
      },
    });
  }
  return out;
}

export type MtBillVoteCandidate = {
  readonly billId: number;
  readonly identifier: string | null;
  readonly latestVoteDate: string | null;
};

/**
 * Extracts bills with recorded votes on or after `from` (or matching `wantedBills`) from one page
 * of `POST /bills/v1/bills/search`.
 */
export function parseMtBillSearchPage(
  body: string,
  from: string,
  wantedBills?: ReadonlySet<string>,
): { readonly candidates: MtBillVoteCandidate[]; readonly isLast: boolean } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('mt-api bills search response is not valid JSON');
  }
  let rows: readonly MtBillSummary[];
  let isLast = true;
  if (Array.isArray(parsed)) {
    rows = parsed as readonly MtBillSummary[];
  } else if (typeof parsed === 'object' && parsed !== null) {
    const page = parsed as MtBillSearchPage;
    if (!Array.isArray(page.content)) {
      throw new OwnSiteFormatError('mt-api bills search page missing content array');
    }
    rows = page.content;
    isLast = page.last === true;
  } else {
    throw new OwnSiteFormatError('mt-api bills search payload is not an object or array');
  }

  const candidates: MtBillVoteCandidate[] = [];
  const seen = new Set<number>();
  for (const bill of rows) {
    const billId = bill.id;
    if (typeof billId !== 'number' || !Number.isInteger(billId) || billId <= 0) continue;
    if (seen.has(billId)) continue;
    const identifier =
      bill.billType?.code !== null &&
      bill.billType?.code !== undefined &&
      bill.billNumber !== null &&
      bill.billNumber !== undefined
        ? measureId(bill.billType.code, bill.billNumber)
        : null;
    let latestVoteDate: string | null = null;
    for (const status of bill.draft?.billStatuses ?? []) {
      if (status.vote === null || status.vote === undefined) continue;
      const d = parseMtDate(status.vote.dateTime ?? status.timeStamp);
      if (d !== null && (latestVoteDate === null || d > latestVoteDate)) {
        latestVoteDate = d;
      }
    }
    const matchesWanted =
      identifier !== null && wantedBills !== undefined && wantedBills.has(identifier);
    if ((latestVoteDate !== null && latestVoteDate >= from) || matchesWanted) {
      seen.add(billId);
      candidates.push({ billId, identifier, latestVoteDate });
    }
  }
  return { candidates, isLast };
}

/**
 * Parses Montana legislators directory and per-bill vote JSON documents into Open States
 * dump-shaped rows, verifying tallies and rejecting non-official hosts.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const members = new Map<number, MtMemberMeta>();
  const voteDocs: NativeDocument[] = [];

  for (const doc of documents) {
    if (!isOfficialMtUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const pathname = new URL(doc.url).pathname;
    if (LEGISLATORS_PATH_RE.test(pathname)) {
      for (const [id, meta] of parseMtLegislators(doc.body)) members.set(id, meta);
      continue;
    }
    if (VOTES_PATH_RE.test(pathname)) {
      voteDocs.push(doc);
    }
  }

  const parsedCalls: ParsedRollCall[] = [];
  for (const doc of voteDocs) {
    let payload: unknown;
    try {
      payload = JSON.parse(doc.body);
    } catch {
      throw new OwnSiteFormatError('mt-api votes document is not valid JSON');
    }
    if (!Array.isArray(payload)) {
      throw new OwnSiteFormatError('mt-api votes payload is not an array');
    }
    for (let idx = 0; idx < payload.length; idx += 1) {
      const row = payload[idx] as MtVoteRow | undefined;
      if (row === undefined) continue;
      const legVotes: readonly MtLegislatorVoteRow[] = Array.isArray(row.legislatorVotes)
        ? (row.legislatorVotes as readonly MtLegislatorVoteRow[])
        : [];
      if (legVotes.length === 0) continue;

      const date = parseMtDate(row.dateTime ?? row.billStatus?.timeStamp);
      if (date === null) {
        bump(counts, 'rows_bad_date');
        continue;
      }
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }

      const chamberRaw = squash(
        row.systemId?.chamber ?? row.billStatus?.billStatusCode?.chamber ?? '',
      ).toUpperCase();
      const bodyKey =
        chamberRaw === 'HOUSE' ? 'mt-house' : chamberRaw === 'SENATE' ? 'mt-senate' : null;
      if (bodyKey === null || ctx.chambers[bodyKey] === undefined) {
        bump(counts, 'chamber_unknown');
        continue;
      }
      const year = date.slice(0, 4);
      const session = sessionFor(
        ctx.sessions,
        date,
        (s) => s.identifier === year || s.identifier.startsWith(year),
        year,
      );
      if (session === null) {
        bump(counts, 'session_unknown');
        continue;
      }

      const billIdentifier =
        row.bill?.billType?.code !== null &&
        row.bill?.billType?.code !== undefined &&
        row.bill.billNumber !== null &&
        row.bill.billNumber !== undefined
          ? measureId(row.bill.billType.code, row.bill.billNumber)
          : null;

      const votes: {
        readonly option: string;
        readonly name: string;
        readonly hint?: NameResolveHint;
      }[] = [];
      const optionCounts: Record<string, number> = {};
      for (const lv of legVotes) {
        if (typeof lv.legislatorId !== 'number') continue;
        const meta = members.get(lv.legislatorId);
        if (meta === undefined) {
          bump(counts, 'mt_unknown_legislator_id');
          continue;
        }
        const option = voteOptionFromMt(lv.voteType);
        optionCounts[option] = (optionCounts[option] ?? 0) + 1;
        votes.push({ option, name: meta.name, hint: meta.hint });
      }
      const yesCount = optionCounts['yes'] ?? 0;
      const noCount = optionCounts['no'] ?? 0;
      if (yesCount + noCount === 0) continue;

      const rawMotion = squash(row.motion ?? row.voteMotion ?? '');
      const statusName = squash(row.billStatus?.billStatusCode?.name ?? '');
      const motionText =
        rawMotion !== '' && statusName !== '' && !rawMotion.includes(statusName)
          ? `${statusName} - ${rawMotion}`
          : rawMotion || statusName || 'Roll Call Vote';

      const resultRaw = squash(row.billStatus?.result ?? '').toUpperCase();
      const result: 'pass' | 'fail' =
        resultRaw !== ''
          ? /FAIL|DEFEAT|REJECT|KILL|TABLE/u.test(resultRaw)
            ? 'fail'
            : 'pass'
          : yesCount > noCount
            ? 'pass'
            : 'fail';

      const countPairs: [string, number][] = [
        ['yes', yesCount],
        ['no', noCount],
      ];
      const tallies: { option: string; stated: number; listed: number }[] = [
        { option: 'yes', stated: yesCount, listed: yesCount },
        { option: 'no', stated: noCount, listed: noCount },
      ];
      for (const opt of ['excused', 'absent', 'abstain', 'not voting'] as const) {
        const n = optionCounts[opt] ?? 0;
        if (n > 0) {
          countPairs.push([opt, n]);
          tallies.push({ option: opt, stated: n, listed: n });
        }
      }

      const voteId = String(row.id ?? row.systemId?.sequence ?? idx);
      parsedCalls.push({
        key: `${MT_API_PARSER_ID}|${session.identifier}|${bodyKey}|${voteId}`,
        bodyKey,
        sessionId: session.id,
        motionText,
        motionClassification: /\b(?:pass|concur|adopt|override)\b/iu.test(motionText)
          ? '{passage}'
          : '{}',
        startDate: date,
        result,
        billIdentifier,
        counts: countPairs,
        votes,
        tallies,
        sourceUrl: doc.url,
        dedupeKey: null,
        venue:
          row.billStatus?.standingCommitteeId !== null &&
          row.billStatus?.standingCommitteeId !== undefined
            ? 'committee'
            : 'floor',
      });
    }
  }

  return assembleRows(parsedCalls, { ...ctx, url: documents[0]?.url ?? MT_SESSIONS_URL }, counts);
}
