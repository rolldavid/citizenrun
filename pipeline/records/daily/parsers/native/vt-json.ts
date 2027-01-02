// Vermont General Assembly JSON roll-call parser (`vt-json`): reads keyless JSON endpoints from
// `https://legislature.vermont.gov/` (`bill/loadBillsIntroduced/<biennium>`, bill status pages
// `bill/status/<biennium>/<bill>` to discover numeric bill IDs with non-zero roll calls,
// `bill/loadBillRollCalls/<biennium>/<billId>` for roll-call summaries with stated Yeas/Nays, and
// `bill/loadBillRollCallDetails/<biennium>/<voteHeaderId>` for per-member votes).
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const VT_JSON_PARSER_ID = 'vt-json';
export const VT_JSON_HOST = 'legislature.vermont.gov';

const VT_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'legislature.vermont.gov',
  'www.legislature.vermont.gov',
]);

/** Official Vermont introduced bills JSON URL for a biennium end year (e.g., `2026`, `2028`). */
export function vtBillsIntroducedUrl(bienniumEndYear: number): string {
  return `https://${VT_JSON_HOST}/bill/loadBillsIntroduced/${String(bienniumEndYear)}`;
}

/** Official Vermont bill status HTML URL (e.g., `H.2`, `S.12`). */
export function vtBillStatusUrl(bienniumEndYear: number, billNumber: string): string {
  return `https://${VT_JSON_HOST}/bill/status/${String(bienniumEndYear)}/${encodeURIComponent(billNumber)}`;
}

/** Official Vermont bill roll-call summaries JSON URL for a numeric bill ID. */
export function vtBillRollCallsUrl(bienniumEndYear: number, billId: string | number): string {
  return `https://${VT_JSON_HOST}/bill/loadBillRollCalls/${String(bienniumEndYear)}/${String(billId)}`;
}

/** Official Vermont individual roll-call member votes JSON URL for a `VoteHeaderID`. */
export function vtRollCallDetailsUrl(
  bienniumEndYear: number,
  voteHeaderId: string | number,
): string {
  return `https://${VT_JSON_HOST}/bill/loadBillRollCallDetails/${String(bienniumEndYear)}/${String(voteHeaderId)}`;
}

type VtBillRow = {
  readonly BillNumber?: string | null;
  readonly ActNo?: string | null;
};

type VtRollCallSummaryRow = {
  readonly ChamberCode?: string | null;
  readonly Chamber?: string | null;
  readonly FullStatus1?: string | null;
  readonly FullStatus?: string | null;
  readonly SessionMeetingDate?: string | null;
  readonly StatusDate?: string | null;
  readonly VoteHeaderID?: string | number | null;
  readonly Biennium?: string | number | null;
  readonly Sequence?: string | number | null;
};

type VtRollCallDetailRow = {
  readonly PersonID?: string | number | null;
  readonly MemberName?: string | null;
  readonly MemberVote?: string | null;
};

const STATUS_URL_RE = /^\/bill\/status\/(\d{4})\/([^/]+)\/?$/iu;
const ROLL_CALLS_URL_RE = /^\/bill\/loadBillRollCalls\/(\d{4})\/(\d+)\/?$/iu;
const DETAILS_URL_RE = /^\/bill\/loadBillRollCallDetails\/(\d{4})\/(\d+)\/?$/iu;
const STATED_YEAS_NAYS_RE = /Yeas\s*=\s*(\d+)\s*,\s*Nays\s*=\s*(\d+)/iu;
const ROLL_CALL_TAB_RE = /Roll Call Votes\s*\((\d+)\)/iu;
const ROLL_CALL_AJAX_RE = /bill\/loadBillRollCalls\/(\d{4})\/(\d+)/iu;

function isOfficialVtUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && VT_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function normalizeVtBill(raw: string): string | null {
  const clean = squash(raw).toUpperCase().replace(/\./gu, ' ');
  const match = /^([A-Z]+)\s*0*(\d+)$/u.exec(clean);
  return match === null ? null : measureId(match[1] ?? '', match[2] ?? '');
}

function voteOptionFromVt(raw: string | null | undefined): string {
  const lower = squash(raw ?? '').toLowerCase();
  if (lower === 'yea' || lower === 'yes') return 'yes';
  if (lower === 'nay' || lower === 'no') return 'no';
  if (lower === 'absent') return 'absent';
  if (lower === 'excused') return 'excused';
  if (lower === 'abstain') return 'abstain';
  return 'not voting';
}

/** Extracts introduced bill numbers (enacted acts first, then remaining bills) from `loadBillsIntroduced`. */
export function parseVtBillsIntroduced(body: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('vt-json introduced bills payload is not valid JSON');
  }
  const data = (parsed as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) {
    throw new OwnSiteFormatError('vt-json introduced bills payload missing data array');
  }
  const enacted: string[] = [];
  const other: string[] = [];
  const seen = new Set<string>();
  for (const row of data as readonly VtBillRow[]) {
    const bn = squash(row.BillNumber ?? '');
    if (bn === '' || seen.has(bn)) continue;
    seen.add(bn);
    if (squash(row.ActNo ?? '') !== '') enacted.push(bn);
    else other.push(bn);
  }
  return [...enacted, ...other];
}

export type VtBillStatusInfo = {
  readonly billNumber: string;
  readonly biennium: number;
  readonly billId: string;
  readonly rollCallCount: number;
};

/** Extracts the numeric bill ID and roll-call count from a Vermont bill status HTML page. */
export function parseVtBillStatus(html: string, pageUrl: string): VtBillStatusInfo | null {
  const urlMatch = STATUS_URL_RE.exec(new URL(pageUrl).pathname);
  const ajaxMatch = ROLL_CALL_AJAX_RE.exec(html);
  if (ajaxMatch === null) return null;
  const countMatch = ROLL_CALL_TAB_RE.exec(html);
  const rollCallCount = countMatch !== null ? Number(countMatch[1]) : 0;
  const billNumber = urlMatch?.[2] !== undefined ? decodeURIComponent(urlMatch[2]) : '';
  return {
    billNumber,
    biennium: Number(ajaxMatch[1]),
    billId: ajaxMatch[2] ?? '',
    rollCallCount,
  };
}

export type VtSummaryVoteRef = {
  readonly voteHeaderId: string;
  readonly date: string | null;
};

/** Extracts `VoteHeaderID`s dated on or after `from` from a `loadBillRollCalls` JSON response. */
export function parseVtRollCallSummaries(body: string, from?: string): VtSummaryVoteRef[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('vt-json roll calls payload is not valid JSON');
  }
  const data = (parsed as { data?: unknown } | null)?.data;
  if (data === '' || data === null || data === undefined) return [];
  if (!Array.isArray(data)) {
    throw new OwnSiteFormatError('vt-json roll calls payload data is not an array');
  }
  const out: VtSummaryVoteRef[] = [];
  const seen = new Set<string>();
  for (const row of data as readonly VtRollCallSummaryRow[]) {
    const id = squash(String(row.VoteHeaderID ?? ''));
    if (!/^\d+$/u.test(id) || seen.has(id)) continue;
    const date = usDate(squash(row.SessionMeetingDate ?? row.StatusDate ?? ''));
    if (from !== undefined && date !== null && date < from) continue;
    seen.add(id);
    out.push({ voteHeaderId: id, date });
  }
  return out;
}

/**
 * Parses Vermont bill status pages (optional, for bill identifier mapping), `loadBillRollCalls`,
 * and `loadBillRollCallDetails` documents into Open States dump-shaped rows with tally checks.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const billByKey = new Map<string, string>();
  const summaryDocs: {
    readonly doc: NativeDocument;
    readonly biennium: string;
    readonly billId: string;
  }[] = [];
  const detailByKey = new Map<
    string,
    { readonly doc: NativeDocument; readonly rows: readonly VtRollCallDetailRow[] }
  >();

  for (const doc of documents) {
    if (!isOfficialVtUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const pathname = new URL(doc.url).pathname;
    if (STATUS_URL_RE.test(pathname)) {
      const info = parseVtBillStatus(doc.body, doc.url);
      if (info !== null && info.billNumber !== '') {
        billByKey.set(`${String(info.biennium)}|${info.billId}`, info.billNumber);
      }
      continue;
    }
    const sumMatch = ROLL_CALLS_URL_RE.exec(pathname);
    if (sumMatch !== null) {
      summaryDocs.push({
        doc,
        biennium: sumMatch[1] ?? '',
        billId: sumMatch[2] ?? '',
      });
      continue;
    }
    const detMatch = DETAILS_URL_RE.exec(pathname);
    if (detMatch !== null) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(doc.body);
      } catch {
        throw new OwnSiteFormatError('vt-json roll call details payload is not valid JSON');
      }
      const data = (parsed as { data?: unknown } | null)?.data;
      if (!Array.isArray(data)) {
        throw new OwnSiteFormatError('vt-json roll call details payload missing data array');
      }
      detailByKey.set(`${detMatch[1] ?? ''}|${detMatch[2] ?? ''}`, {
        doc,
        rows: data as readonly VtRollCallDetailRow[],
      });
    }
  }

  const parsedCalls: ParsedRollCall[] = [];
  for (const { doc, biennium, billId } of summaryDocs) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(doc.body);
    } catch {
      throw new OwnSiteFormatError('vt-json roll calls payload is not valid JSON');
    }
    const data = (parsed as { data?: unknown } | null)?.data;
    if (data === '' || data === null || data === undefined) continue;
    if (!Array.isArray(data)) {
      throw new OwnSiteFormatError('vt-json roll calls payload data is not an array');
    }
    const rawBill = billByKey.get(`${biennium}|${billId}`);
    const billIdentifier = rawBill !== undefined ? normalizeVtBill(rawBill) : null;

    for (const row of data as readonly VtRollCallSummaryRow[]) {
      const voteHeaderId = squash(String(row.VoteHeaderID ?? ''));
      if (!/^\d+$/u.test(voteHeaderId)) continue;
      const detail = detailByKey.get(`${biennium}|${voteHeaderId}`);
      if (detail === undefined) continue;

      const date = usDate(squash(row.SessionMeetingDate ?? row.StatusDate ?? ''));
      if (date === null) {
        bump(counts, 'rows_bad_date');
        continue;
      }
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }

      const chamberCode = squash(row.ChamberCode ?? row.Chamber ?? '').toUpperCase();
      const bodyKey =
        chamberCode === 'H' || chamberCode.startsWith('HOUSE')
          ? 'vt-house'
          : chamberCode === 'S' || chamberCode.startsWith('SENATE')
            ? 'vt-senate'
            : null;
      if (bodyKey === null || ctx.chambers[bodyKey] === undefined) {
        bump(counts, 'chamber_unknown');
        continue;
      }

      const bienniumNum = Number(biennium);
      const preferredSession = Number.isInteger(bienniumNum)
        ? `${String(bienniumNum - 1)}-${String(bienniumNum)}`
        : null;
      const session = sessionFor(
        ctx.sessions,
        date,
        (s) => s.identifier.endsWith(biennium) || s.identifier === preferredSession,
        preferredSession,
      );
      if (session === null) {
        bump(counts, 'session_unknown');
        continue;
      }

      const votes: { readonly option: string; readonly name: string }[] = [];
      const optionCounts: Record<string, number> = {};
      for (const m of detail.rows) {
        const name = squash(m.MemberName ?? '');
        if (name === '') continue;
        const option = voteOptionFromVt(m.MemberVote);
        optionCounts[option] = (optionCounts[option] ?? 0) + 1;
        votes.push({ option, name });
      }
      const listedYes = optionCounts['yes'] ?? 0;
      const listedNo = optionCounts['no'] ?? 0;

      const fullStatus = squash(
        (row.FullStatus1 ?? row.FullStatus ?? '').replace(/<[^>]+>/gu, ' '),
      );
      const statedMatch = STATED_YEAS_NAYS_RE.exec(fullStatus);
      const statedYes = statedMatch !== null ? Number(statedMatch[1]) : listedYes;
      const statedNo = statedMatch !== null ? Number(statedMatch[2]) : listedNo;

      const result: 'pass' | 'fail' = /\b(?:failed|disagreed|rejected|defeated)\b/iu.test(
        fullStatus,
      )
        ? 'fail'
        : /\b(?:passed|adopted|agreed|concurred)\b/iu.test(fullStatus)
          ? 'pass'
          : statedYes > statedNo
            ? 'pass'
            : 'fail';

      const motionText = fullStatus !== '' ? fullStatus : 'Roll Call Vote';
      const countPairs: [string, number][] = [
        ['yes', statedYes],
        ['no', statedNo],
      ];
      const tallies: { option: string; stated: number; listed: number }[] = [
        { option: 'yes', stated: statedYes, listed: listedYes },
        { option: 'no', stated: statedNo, listed: listedNo },
      ];
      for (const opt of ['absent', 'excused', 'abstain', 'not voting'] as const) {
        const n = optionCounts[opt] ?? 0;
        if (n > 0) {
          countPairs.push([opt, n]);
          tallies.push({ option: opt, stated: n, listed: n });
        }
      }

      parsedCalls.push({
        key: `${VT_JSON_PARSER_ID}|${biennium}|${bodyKey}|${voteHeaderId}`,
        bodyKey,
        sessionId: session.id,
        motionText,
        motionClassification: /\b(?:pass|adopt|concur|override)\b/iu.test(motionText)
          ? '{passage}'
          : '{}',
        startDate: date,
        result,
        billIdentifier,
        counts: countPairs,
        votes,
        tallies,
        sourceUrl: detail.doc.url,
        dedupeKey: null,
        venue: 'floor',
      });
    }
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? vtBillsIntroducedUrl(2028) },
    counts,
  );
}
