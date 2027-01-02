// Wyoming Legislature OData & LSO bill-reference roll-call parser (`wy-odata`): lists recently
// active session bills from `https://api.wyoleg.gov/v1/odata/BillInformations` and parses each
// bill's `rollCalls` records (floor and committee votes with stated tallies and member surname
// lists, preserving disambiguating initials such as `Brown, G` and `Larson, JT`), emitting
// canonical official bill URLs on `wyoleg.gov`.
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const WY_ODATA_PARSER_ID = 'wy-odata';
export const WY_ODATA_HOST = 'api.wyoleg.gov';

const WY_READ_HOSTS: ReadonlySet<string> = new Set([
  'api.wyoleg.gov',
  'web.wyoleg.gov',
  'wyoleg.gov',
  'lso.wyoleg.gov',
]);

/** Official Wyoming OData bill listing URL for a legislative year. */
export function wyBillInformationsUrl(year: number): string {
  return `https://${WY_ODATA_HOST}/v1/odata/BillInformations?$filter=Year%20eq%20${String(year)}`;
}

/** Official Wyoming LSO bill detail JSON URL carrying `rollCalls` for one bill. */
export function wyBillDetailUrl(year: number, billNum: string): string {
  const clean = billNum
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/gu, '');
  return `https://web.wyoleg.gov/LsoService/api/BillInformation/${String(year)}/${clean}?specialSessionValue=null`;
}

/** Official Wyoming Legislature bill page URL (matching `official_hosts` in `bodies.yaml`). */
export function wyOfficialBillUrl(year: number, billNum: string): string {
  const clean = billNum
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/gu, '');
  return `https://wyoleg.gov/Legislation/${String(year)}/${clean}`;
}

type WyBillInfoRow = {
  readonly year?: number | null;
  readonly billNum?: string | null;
  readonly lastActionDate?: string | null;
};

type WyRollCallDto = {
  readonly year?: number | null;
  readonly voteID?: number | string | null;
  readonly chamber?: string | null;
  readonly voteDate?: string | null;
  readonly yesVotesCount?: number | null;
  readonly yesVotes?: string | null;
  readonly noVotesCount?: number | null;
  readonly noVotes?: string | null;
  readonly absentVotesCount?: number | null;
  readonly absentVotes?: string | null;
  readonly conflictVotesCount?: number | null;
  readonly conflictVotes?: string | null;
  readonly excusedVotesCount?: number | null;
  readonly excusedVotes?: string | null;
  readonly voteType?: string | null;
  readonly billNumber?: string | null;
  readonly action?: string | null;
};

type WyBillDetailPayload = {
  readonly year?: number | null;
  readonly bill?: string | null;
  readonly rollCalls?: readonly WyRollCallDto[] | null;
};

function isAllowedWyReadUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && WY_READ_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function parseWyDate(raw: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(raw.trim());
  if (match === null) return null;
  return isoDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

function normalizeWyBill(raw: string): string | null {
  const clean = squash(raw).toUpperCase();
  const match = /^([A-Z]+)\s*0*(\d+)$/u.exec(clean);
  return match === null ? null : measureId(match[1] ?? '', match[2] ?? '');
}

/**
 * Splits a Wyoming comma-separated voter list while keeping disambiguating 1–2 letter initials
 * attached to the preceding surname (`"Brown, G, Brown, L, Larson, JT, Webb"` ->
 * `["Brown, G", "Brown, L", "Larson, JT", "Webb"]`).
 */
export function parseWyVoterList(raw: string | null | undefined): string[] {
  if (raw === null || raw === undefined) return [];
  const trimmed = squash(raw);
  if (trimmed === '') return [];
  const parts = trimmed
    .split(',')
    .map((part) => squash(part))
    .filter((part) => part !== '');
  const out: string[] = [];
  for (const part of parts) {
    if (/^[A-Za-z]{1,2}\.?$/u.test(part) && out.length > 0) {
      const prev = out[out.length - 1] ?? '';
      out[out.length - 1] = `${prev}, ${part.replace(/\.$/u, '')}`;
    } else {
      out.push(part);
    }
  }
  return out;
}

/** Parses OData `BillInformations` JSON, filtering to bills active on or after `fromDate` (newest first). */
export function parseWyBillList(
  body: string,
  fromDate?: string,
): { readonly year: number; readonly billNum: string; readonly lastActionDate: string }[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('wy-odata bill listing is not valid JSON');
  }
  const rows = Array.isArray(parsed)
    ? (parsed as readonly WyBillInfoRow[])
    : typeof parsed === 'object' &&
        parsed !== null &&
        Array.isArray((parsed as { value?: unknown }).value)
      ? (parsed as { value: readonly WyBillInfoRow[] }).value
      : null;
  if (rows === null) {
    throw new OwnSiteFormatError('wy-odata bill listing missing value array');
  }
  const out: {
    readonly year: number;
    readonly billNum: string;
    readonly lastActionDate: string;
  }[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const year = row.year;
    const billNum = squash(row.billNum ?? '').toUpperCase();
    const date = parseWyDate(row.lastActionDate ?? '');
    if (typeof year !== 'number' || !Number.isInteger(year) || billNum === '' || date === null) {
      continue;
    }
    if (fromDate !== undefined && date < fromDate) continue;
    const key = `${String(year)}|${billNum}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ year, billNum, lastActionDate: date });
  }
  out.sort((a, b) =>
    a.lastActionDate === b.lastActionDate
      ? a.billNum < b.billNum
        ? -1
        : a.billNum > b.billNum
          ? 1
          : 0
      : a.lastActionDate > b.lastActionDate
        ? -1
        : 1,
  );
  return out;
}

function committeeFromWyAction(action: string): string | null {
  const colonIdx = action.indexOf(':');
  if (colonIdx <= 0) return null;
  const prefix = squash(action.slice(0, colonIdx));
  return prefix === '' ? null : prefix;
}

function mapWyResult(action: string, yes: number, no: number): 'pass' | 'fail' {
  const norm = action.toLowerCase();
  if (/\b(?:failed|defeated|do\s+not\s+pass|died|rejected)\b/u.test(norm)) return 'fail';
  if (/\b(?:passed|do\s+pass|adopted|concurred|introduced)\b/iu.test(norm)) return 'pass';
  return yes > no ? 'pass' : 'fail';
}

/**
 * Parses Wyoming bill detail JSON documents containing `rollCalls` into Open States dump-shaped
 * rows, verifying stated vote counts against parsed member lists and emitting official `wyoleg.gov`
 * bill source URLs.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isAllowedWyReadUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(doc.body);
    } catch {
      throw new OwnSiteFormatError('wy-odata document is not valid JSON');
    }

    const billRecords: WyBillDetailPayload[] = [];
    if (Array.isArray(payload)) {
      for (const item of payload) {
        if (typeof item === 'object' && item !== null) {
          billRecords.push(item as WyBillDetailPayload);
        }
      }
    } else if (typeof payload === 'object' && payload !== null) {
      const obj = payload as Record<string, unknown>;
      if (Array.isArray(obj['value'])) {
        for (const item of obj['value']) {
          if (typeof item === 'object' && item !== null) {
            billRecords.push(item as WyBillDetailPayload);
          }
        }
      } else {
        billRecords.push(obj);
      }
    } else {
      throw new OwnSiteFormatError('wy-odata payload is not a JSON object or array');
    }

    for (const bill of billRecords) {
      const rollCalls: readonly WyRollCallDto[] = Array.isArray(bill.rollCalls)
        ? (bill.rollCalls as readonly WyRollCallDto[])
        : [];
      for (let idx = 0; idx < rollCalls.length; idx += 1) {
        const rc = rollCalls[idx];
        if (rc === undefined) continue;
        const date = parseWyDate(rc.voteDate ?? '');
        if (date === null) {
          bump(counts, 'rows_bad_date');
          continue;
        }
        if (ctx.from !== undefined && date < ctx.from) {
          bump(counts, 'before_from');
          continue;
        }
        const chamberRaw = squash(rc.chamber ?? '').toUpperCase();
        const bodyKey =
          chamberRaw === 'H' || chamberRaw === 'HOUSE'
            ? 'wy-house'
            : chamberRaw === 'S' || chamberRaw === 'SENATE'
              ? 'wy-senate'
              : null;
        if (bodyKey === null || ctx.chambers[bodyKey] === undefined) {
          bump(counts, 'chamber_unknown');
          continue;
        }
        const yearNum =
          typeof rc.year === 'number' && Number.isInteger(rc.year)
            ? rc.year
            : typeof bill.year === 'number' && Number.isInteger(bill.year)
              ? bill.year
              : Number(date.slice(0, 4));
        const yearStr = String(yearNum);
        const session = sessionFor(ctx.sessions, date, () => true, yearStr);
        if (session === null) {
          bump(counts, 'session_unknown');
          continue;
        }

        const rawBillNum = squash(rc.billNumber ?? bill.bill ?? '').toUpperCase();
        const billIdentifier = normalizeWyBill(rawBillNum);
        const yesList = parseWyVoterList(rc.yesVotes);
        const noList = parseWyVoterList(rc.noVotes);
        const excusedList = parseWyVoterList(rc.excusedVotes);
        const absentList = parseWyVoterList(rc.absentVotes);
        const conflictList = parseWyVoterList(rc.conflictVotes);

        const statedYes = typeof rc.yesVotesCount === 'number' ? rc.yesVotesCount : yesList.length;
        const statedNo = typeof rc.noVotesCount === 'number' ? rc.noVotesCount : noList.length;
        const statedExcused =
          typeof rc.excusedVotesCount === 'number' ? rc.excusedVotesCount : excusedList.length;
        const statedAbsent =
          typeof rc.absentVotesCount === 'number' ? rc.absentVotesCount : absentList.length;
        const statedConflict =
          typeof rc.conflictVotesCount === 'number' ? rc.conflictVotesCount : conflictList.length;

        const votes: { readonly option: string; readonly name: string }[] = [];
        for (const name of yesList) votes.push({ option: 'yes', name });
        for (const name of noList) votes.push({ option: 'no', name });
        for (const name of excusedList) votes.push({ option: 'excused', name });
        for (const name of absentList) votes.push({ option: 'absent', name });
        for (const name of conflictList) votes.push({ option: 'abstain', name });

        const venue: 'floor' | 'committee' =
          squash(rc.voteType ?? '').toUpperCase() === 'C' ? 'committee' : 'floor';
        const action = squash(rc.action ?? '') || 'Roll Call Vote';
        const committeeName = venue === 'committee' ? committeeFromWyAction(action) : null;
        const motionClassification =
          venue === 'committee'
            ? '{committee-passage}'
            : /\b(?:3rd\s+reading|third\s+reading|passed|passage|concur|adopted)\b/iu.test(action)
              ? '{passage}'
              : '{}';

        const countPairs: [string, number][] = [
          ['yes', statedYes],
          ['no', statedNo],
        ];
        if (statedExcused > 0) countPairs.push(['excused', statedExcused]);
        if (statedAbsent > 0) countPairs.push(['absent', statedAbsent]);
        if (statedConflict > 0) countPairs.push(['abstain', statedConflict]);

        const tallies: { option: string; stated: number; listed: number }[] = [
          { option: 'yes', stated: statedYes, listed: yesList.length },
          { option: 'no', stated: statedNo, listed: noList.length },
        ];
        if (statedExcused > 0 || excusedList.length > 0) {
          tallies.push({ option: 'excused', stated: statedExcused, listed: excusedList.length });
        }
        if (statedAbsent > 0 || absentList.length > 0) {
          tallies.push({ option: 'absent', stated: statedAbsent, listed: absentList.length });
        }
        if (statedConflict > 0 || conflictList.length > 0) {
          tallies.push({ option: 'abstain', stated: statedConflict, listed: conflictList.length });
        }

        const sourceUrl =
          rawBillNum !== ''
            ? wyOfficialBillUrl(yearNum, rawBillNum)
            : wyBillInformationsUrl(yearNum);
        const voteId = String(rc.voteID ?? idx);

        parsedCalls.push({
          key: `${WY_ODATA_PARSER_ID}|${yearStr}|${bodyKey}|${rawBillNum || 'NO-BILL'}|${voteId}`,
          bodyKey,
          sessionId: session.id,
          motionText: action,
          motionClassification,
          startDate: date,
          result: mapWyResult(action, statedYes, statedNo),
          billIdentifier,
          counts: countPairs,
          votes,
          tallies,
          sourceUrl,
          dedupeKey: null,
          venue,
          ...(venue === 'committee' ? { committeeName } : {}),
        });
      }
    }
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? wyBillInformationsUrl(2027) },
    counts,
  );
}
