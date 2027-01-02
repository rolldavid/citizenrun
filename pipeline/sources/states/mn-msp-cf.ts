// City of Minneapolis official campaign finance disclosure summary reader (`MN-MSP`).
// Queries the public keyless JSON API of the official City of Minneapolis filing portal
// (`https://minneapolis.maplight.com/`, designated by `https://vote.minneapolismn.gov/candidates/campaign-finance/`):
// 1. `GET /api/LookUp/getElectionCycleList`
// 2. `GET /api/contact/GetCandidatesByElectionCycle?electionCycleId=<id>`
// 3. `GET /api/Committee/getContributionsTotalByCommittee?filerId=<id>&electionCycleId=<id>`
// 4. `GET /api/Committee/getExpendituresTotalByCommittee?filerId=<id>&electionCycleId=<id>`
// 5. `GET /api/committee/GetCashOnHand?filerId=<id>`
//
// Privacy and accuracy rules enforced:
// - Strictly summary-level totals ONLY: never calls any contribution transaction or donor endpoint.
// - Reads only allowlisted candidate metadata (`filerId`, `committeeId`, `fullName`, `officeSought`,
//   `district`); discards any address/contact keys immediately and rejects values failing `looksPersonal`.
// - Normalises Unicode narrow no-break spaces (U+202F) in MapLight `effectiveDate` timestamps.
// - Withholds negative totals/cash (never clamping to 0) and holds undated cash as null.
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { validateFiledReports } from '../../money/state/filed-reports.ts';
import type { StateFiledReport } from '../../money/state/types.ts';
import {
  byteOrder,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  streamRequestBuffer,
  stringField,
  withholdNegative,
} from '../finance/common.ts';

export const SOURCE_IDS = ['mn-msp-cf'] as const;
export const MN_MSP_SOURCE_ID = 'mn-msp-cf';
export const MN_MSP_PORTAL_URL = 'https://minneapolis.maplight.com/';
export const MN_MSP_API_BASE = 'https://api.minneapolis.maplight.com/api';

export const MN_MSP_ELECTION_CYCLES_URL = `${MN_MSP_API_BASE}/LookUp/getElectionCycleList`;

export function mnMspCandidatesUrl(electionCycleId: number): string {
  return `${MN_MSP_API_BASE}/contact/GetCandidatesByElectionCycle?electionCycleId=${String(electionCycleId)}`;
}

export function mnMspContributionsTotalUrl(filerId: number, electionCycleId: number): string {
  return `${MN_MSP_API_BASE}/Committee/getContributionsTotalByCommittee?filerId=${String(filerId)}&electionCycleId=${String(electionCycleId)}`;
}

export function mnMspExpendituresTotalUrl(filerId: number, electionCycleId: number): string {
  return `${MN_MSP_API_BASE}/Committee/getExpendituresTotalByCommittee?filerId=${String(filerId)}&electionCycleId=${String(electionCycleId)}`;
}

export function mnMspCashOnHandUrl(filerId: number): string {
  return `${MN_MSP_API_BASE}/committee/GetCashOnHand?filerId=${String(filerId)}`;
}

export type MnMspElectionCycle = {
  readonly electionCycleId: number;
  readonly name: string;
  readonly electionYear: number;
  readonly startDate: string;
  readonly endDate: string;
};

export type MnMspCandidate = {
  readonly filerId: number;
  readonly committeeId: number | null;
  readonly fullName: string;
  readonly officeSought: string | null;
  readonly district: string | null;
  readonly electionCycleId: number;
  readonly electionYear: number;
};

export type MnMspReadResult = {
  readonly cycles: readonly MnMspElectionCycle[];
  readonly candidates: readonly MnMspCandidate[];
  readonly reports: readonly StateFiledReport[];
  readonly personalDataRejected: number;
};

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function intField(obj: Record<string, unknown>, key: string): number | null {
  const val = obj[key];
  if (typeof val === 'number' && Number.isInteger(val) && val > 0) return val;
  if (typeof val === 'string' && /^\d+$/u.test(val.trim())) {
    const parsed = Number.parseInt(val.trim(), 10);
    return parsed > 0 ? parsed : null;
  }
  return null;
}

/**
 * Parses MapLight `effectiveDate` strings such as `"12/31/2025 6:00:00\u202FAM"` or ISO timestamps
 * into `YYYY-MM-DD`, rejecting future dates after `today`.
 */
export function parseMnMspEffectiveDate(value: unknown, today: string): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\u00A0\u202F]/gu, ' ').trim();
  if (cleaned === '') return null;
  return parseIsoDate(cleaned, today);
}

/** Parses `GET /api/LookUp/getElectionCycleList` into election cycles capped at `today`. */
export function parseMnMspCycles(json: unknown, today: string): MnMspElectionCycle[] {
  if (!Array.isArray(json)) return [];
  const todayYear = Number.parseInt(today.slice(0, 4), 10);
  const byId = new Map<number, MnMspElectionCycle>();

  for (const item of json) {
    const obj = asObject(item);
    if (obj === null) continue;
    const electionCycleId = intField(obj, 'electionCycleId');
    const name = oneSpace(stringField(obj, 'name'));
    if (electionCycleId === null || name === '') continue;

    const rawStart = parseIsoDate(obj['startDate'], today);
    const rawEnd = parseIsoDate(obj['endDate']);
    const rawElectionDate = parseIsoDate(obj['electionDate']);
    const yearMatch = /\b(20\d{2})\b/u.exec(name)?.[1];
    const electionYear = Number.parseInt(
      yearMatch ?? rawElectionDate?.slice(0, 4) ?? rawEnd?.slice(0, 4) ?? '',
      10,
    );
    if (!Number.isInteger(electionYear) || electionYear < 2018 || electionYear > todayYear) {
      continue;
    }

    const startDate = rawStart ?? `${String(electionYear)}-01-01`;
    const candidateEnd = rawEnd ?? `${String(electionYear)}-12-31`;
    const endDate = candidateEnd > today ? today : candidateEnd;
    if (startDate > endDate) continue;

    byId.set(electionCycleId, {
      electionCycleId,
      name,
      electionYear,
      startDate,
      endDate,
    });
  }

  return [...byId.values()].sort(
    (a, b) => b.electionYear - a.electionYear || a.electionCycleId - b.electionCycleId,
  );
}

/**
 * Parses `GET /api/contact/GetCandidatesByElectionCycle?electionCycleId=<id>` reading ONLY
 * allowlisted non-personal candidate fields (`filerId`, `committeeId`, `fullName`, `officeSought`,
 * `district`). Drops any contact/address fields immediately.
 */
export function parseMnMspCandidates(
  json: unknown,
  cycle: MnMspElectionCycle,
): { readonly candidates: MnMspCandidate[]; readonly personalDataRejected: number } {
  if (!Array.isArray(json)) return { candidates: [], personalDataRejected: 0 };
  const byFiler = new Map<number, MnMspCandidate>();
  let personalDataRejected = 0;

  for (const item of json) {
    const obj = asObject(item);
    if (obj === null) continue;
    const filerId = intField(obj, 'filerId');
    const fullName = oneSpace(stringField(obj, 'fullName'));
    if (filerId === null || fullName === '') continue;
    const officeSought = oneSpace(stringField(obj, 'officeSought')) || null;
    const district = oneSpace(stringField(obj, 'district')) || null;
    if (looksPersonal(fullName) || (officeSought !== null && looksPersonal(officeSought))) {
      personalDataRejected += 1;
      continue;
    }
    if (!byFiler.has(filerId)) {
      byFiler.set(filerId, {
        filerId,
        committeeId: intField(obj, 'committeeId'),
        fullName,
        officeSought,
        district,
        electionCycleId: cycle.electionCycleId,
        electionYear: cycle.electionYear,
      });
    }
  }

  return {
    candidates: [...byFiler.values()].sort((a, b) => a.filerId - b.filerId),
    personalDataRejected,
  };
}

/** Builds a validated summary `StateFiledReport` for one Minneapolis candidate cycle. */
export function buildMnMspFiledReport(input: {
  readonly candidate: MnMspCandidate;
  readonly cycle: MnMspElectionCycle;
  readonly contributionsJson: unknown;
  readonly expendituresJson: unknown;
  readonly cashJson: unknown;
  readonly today: string;
}): StateFiledReport | null {
  const contribObj = asObject(input.contributionsJson);
  const expendObj = asObject(input.expendituresJson);
  const cashObj = asObject(input.cashJson);

  const rawRaised = parseMoneyCents(contribObj?.['total']);
  const rawSpent = parseMoneyCents(expendObj?.['total']);
  const rawCash = parseMoneyCents(cashObj?.['cashOnHand']);
  const cashDate = parseMnMspEffectiveDate(cashObj?.['effectiveDate'], input.today);

  if (rawRaised === null && rawSpent === null && rawCash === null) {
    return null;
  }
  if ((rawRaised !== null && rawRaised < 0) || (rawSpent !== null && rawSpent < 0)) {
    return null;
  }

  const closingCashCents = cashDate === null ? null : withholdNegative(rawCash);
  const periodTo =
    cashDate !== null && cashDate >= input.cycle.startDate && cashDate <= input.today
      ? cashDate
      : input.cycle.endDate;

  return {
    filerId: `mn-msp:${String(input.candidate.filerId)}`,
    reportId: `mn-msp:${String(input.cycle.electionCycleId)}:${String(input.candidate.filerId)}`,
    periodFrom: input.cycle.startDate,
    periodTo,
    reportDate: cashDate ?? periodTo,
    openingCashCents: null,
    raisedCents: rawRaised ?? 0,
    spentCents: rawSpent ?? 0,
    closingCashCents,
    loansIncludedInRaised: null,
    carryForwardIncludedInRaised: null,
    sourceUrl: MN_MSP_PORTAL_URL,
  };
}

async function fetchJson(ctx: RunContext, url: string): Promise<unknown> {
  const bytes = await streamRequestBuffer(ctx.fetcher, {
    url,
    class: 'api',
    method: 'GET',
    state: 'MN',
    headers: { accept: 'application/json' },
  });
  if (bytes === null) return null;
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

/**
 * Reads Minneapolis candidate summaries across matching election cycles from the official City of
 * Minneapolis MapLight portal API with strictly summary-level totals and zero donor PII.
 */
export async function readMnMspFiledReports(
  ctx: RunContext,
  opts: { readonly electionYears?: readonly number[] } = {},
): Promise<MnMspReadResult | null> {
  const cyclesJson = await fetchJson(ctx, MN_MSP_ELECTION_CYCLES_URL);
  if (cyclesJson === null) return null;
  let cycles = parseMnMspCycles(cyclesJson, ctx.today);
  if (opts.electionYears !== undefined && opts.electionYears.length > 0) {
    const allowed = new Set<number>();
    for (const y of opts.electionYears) {
      allowed.add(y);
      allowed.add(y - 1);
    }
    cycles = cycles.filter((c) => allowed.has(c.electionYear));
  }

  const allCandidates: MnMspCandidate[] = [];
  const rawReports: StateFiledReport[] = [];
  let personalDataRejected = 0;

  for (const cycle of cycles) {
    const candJson = await fetchJson(ctx, mnMspCandidatesUrl(cycle.electionCycleId));
    if (candJson === null) continue;
    const parsed = parseMnMspCandidates(candJson, cycle);
    personalDataRejected += parsed.personalDataRejected;
    for (const candidate of parsed.candidates) {
      allCandidates.push(candidate);
      const [contributionsJson, expendituresJson, cashJson] = await Promise.all([
        fetchJson(ctx, mnMspContributionsTotalUrl(candidate.filerId, cycle.electionCycleId)),
        fetchJson(ctx, mnMspExpendituresTotalUrl(candidate.filerId, cycle.electionCycleId)),
        fetchJson(ctx, mnMspCashOnHandUrl(candidate.filerId)),
      ]);
      const report = buildMnMspFiledReport({
        candidate,
        cycle,
        contributionsJson,
        expendituresJson,
        cashJson,
        today: ctx.today,
      });
      if (report !== null) {
        rawReports.push(report);
      }
    }
  }

  const { valid } = validateFiledReports(rawReports);
  return {
    cycles,
    candidates: allCandidates.sort(
      (a, b) => b.electionYear - a.electionYear || byteOrder(String(a.filerId), String(b.filerId)),
    ),
    reports: valid,
    personalDataRejected,
  };
}
