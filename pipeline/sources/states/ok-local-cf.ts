// Oklahoma Ethics Commission local campaign finance summary reader (`OK-LOCAL`).
// Reads the official public JSON list endpoint at `https://localcampaignfilings.ok.gov/api/public-filings`,
// which publishes reviewed local candidate filing summaries across Oklahoma counties, municipalities
// (including Oklahoma City and Tulsa), and school districts.
//
// Rules enforced:
// - Strictly summary-level totals only (`totalContributions`, `totalExpenditures`, `endingBalance`).
// - Reads only an explicit allowlist of non-personal fields; never fetches individual schedules,
//   uploads, or session detail records containing contact fields (`filerEmail`, etc.).
// - Any filer/committee name failing `looksPersonal` is rejected.
// - Negative totals are withheld (ending balance as null; negative expenditure rows skipped).
// - Dates are capped at `today`; invalid calendar dates are dropped.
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

export const SOURCE_IDS = ['ok-local-cf'] as const;
export const OK_LOCAL_SOURCE_ID = 'ok-local-cf';
export const OK_LOCAL_BASE_URL = 'https://localcampaignfilings.ok.gov';
export const OK_LOCAL_PUBLIC_FILINGS_URL = `${OK_LOCAL_BASE_URL}/api/public-filings`;
export const OK_LOCAL_SEARCH_URL = `${OK_LOCAL_BASE_URL}/search`;

export type OkLocalFilerSummary = {
  readonly sessionId: string;
  readonly filerId: string;
  readonly filerName: string;
  readonly committeeName: string;
  readonly officeSought: string | null;
  readonly jurisdiction: string | null;
  readonly district: string | null;
  readonly electionYear: number;
  readonly reportDate: string;
  readonly raisedCents: number;
  readonly spentCents: number;
  readonly closingCashCents: number | null;
};

export type OkLocalParseResult = {
  readonly summaries: readonly OkLocalFilerSummary[];
  readonly reports: readonly StateFiledReport[];
  readonly rowsRead: number;
  readonly personalDataRejected: number;
  readonly incompleteSkipped: number;
  readonly duplicatesDropped: number;
};

const YEAR_IN_TEXT_RE = /\b(20\d{2})\b/u;
const DISTRICT_RE = /\b(?:ward|district|dist\.?|seat|office)\s*#?\s*(\d{1,3})\b/iu;

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normaliseKeyPart(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-|-$/gu, '');
}

function extractDistrict(officeSought: string | null): string | null {
  if (officeSought === null) return null;
  const match = DISTRICT_RE.exec(officeSought);
  return match?.[1] ?? null;
}

function extractElectionYear(
  committeeName: string,
  reportingPeriod: string | null,
  reportDate: string,
  todayYear: number,
): number {
  const fromCommittee = YEAR_IN_TEXT_RE.exec(committeeName)?.[1];
  const fromPeriod = reportingPeriod !== null ? YEAR_IN_TEXT_RE.exec(reportingPeriod)?.[1] : null;
  const raw = fromCommittee ?? fromPeriod ?? reportDate.slice(0, 4);
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 2018 || parsed > todayYear) {
    return Number.parseInt(reportDate.slice(0, 4), 10);
  }
  return parsed;
}

/**
 * Parses the JSON response of `GET https://localcampaignfilings.ok.gov/api/public-filings` into
 * deduplicated local filer summaries and validated `StateFiledReport` rows with zero donor PII.
 */
export function parseOkLocalPublicFilings(json: unknown, today: string): OkLocalParseResult {
  const root = asObject(json);
  const rawSessions = Array.isArray(json)
    ? json
    : root !== null && Array.isArray(root['sessions'])
      ? root['sessions']
      : null;

  if (rawSessions === null) {
    return {
      summaries: [],
      reports: [],
      rowsRead: 0,
      personalDataRejected: 0,
      incompleteSkipped: 0,
      duplicatesDropped: 0,
    };
  }

  const todayYear = Number.parseInt(today.slice(0, 4), 10);
  let rowsRead = 0;
  let personalDataRejected = 0;
  let incompleteSkipped = 0;
  let duplicatesDropped = 0;

  const latestByFiler = new Map<string, OkLocalFilerSummary>();

  for (const item of rawSessions) {
    rowsRead += 1;
    const obj = asObject(item);
    if (obj === null) {
      incompleteSkipped += 1;
      continue;
    }

    const sessionId = stringField(obj, 'id');
    const rawFilerName = oneSpace(stringField(obj, 'filerName'));
    const rawCommitteeName = oneSpace(stringField(obj, 'committeeName'));
    const rawOffice = oneSpace(stringField(obj, 'officeSought'));
    const rawCounty = oneSpace(stringField(obj, 'county'));
    const rawPeriod = oneSpace(stringField(obj, 'reportingPeriod'));

    if (sessionId === '' || (rawFilerName === '' && rawCommitteeName === '')) {
      incompleteSkipped += 1;
      continue;
    }

    const displayName = rawFilerName !== '' ? rawFilerName : rawCommitteeName;
    const committeeName = rawCommitteeName !== '' ? rawCommitteeName : displayName;
    if (
      looksPersonal(displayName) ||
      looksPersonal(committeeName) ||
      (rawOffice !== '' && looksPersonal(rawOffice)) ||
      (rawCounty !== '' && looksPersonal(rawCounty))
    ) {
      personalDataRejected += 1;
      continue;
    }

    const reportDate =
      parseIsoDate(obj['reviewedAt'], today) ?? parseIsoDate(obj['updatedAt'], today);
    if (reportDate === null) {
      incompleteSkipped += 1;
      continue;
    }

    const rawRaised = parseMoneyCents(obj['totalContributions']);
    const rawSpent = parseMoneyCents(obj['totalExpenditures']);
    const rawEnding = parseMoneyCents(obj['endingBalance']);

    if (rawRaised === null && rawSpent === null && rawEnding === null) {
      incompleteSkipped += 1;
      continue;
    }
    if ((rawRaised !== null && rawRaised < 0) || (rawSpent !== null && rawSpent < 0)) {
      incompleteSkipped += 1;
      continue;
    }

    const raisedCents = rawRaised ?? 0;
    const spentCents = rawSpent ?? 0;
    const closingCashCents = withholdNegative(rawEnding);
    const electionYear = extractElectionYear(
      committeeName,
      rawPeriod === '' ? null : rawPeriod,
      reportDate,
      todayYear,
    );

    const filerSlug =
      normaliseKeyPart(`${committeeName}-${rawCounty || rawOffice}`) || normaliseKeyPart(sessionId);
    const filerId = `ok-local:${filerSlug.slice(0, 48)}`;

    const summary: OkLocalFilerSummary = {
      sessionId,
      filerId,
      filerName: displayName,
      committeeName,
      officeSought: rawOffice === '' ? null : rawOffice,
      jurisdiction: rawCounty === '' ? null : rawCounty,
      district: extractDistrict(rawOffice === '' ? null : rawOffice),
      electionYear,
      reportDate,
      raisedCents,
      spentCents,
      closingCashCents,
    };

    const existing = latestByFiler.get(filerId);
    if (existing !== undefined) {
      duplicatesDropped += 1;
      if (
        summary.reportDate < existing.reportDate ||
        (summary.reportDate === existing.reportDate &&
          byteOrder(summary.sessionId, existing.sessionId) <= 0)
      ) {
        continue;
      }
    }
    latestByFiler.set(filerId, summary);
  }

  const summaries = [...latestByFiler.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));
  const rawReports: StateFiledReport[] = [];
  for (const s of summaries) {
    const periodFrom = `${String(s.electionYear - 1)}-01-01`;
    const periodTo = s.reportDate >= periodFrom ? s.reportDate : periodFrom;
    rawReports.push({
      filerId: s.filerId,
      reportId: s.sessionId,
      periodFrom,
      periodTo,
      reportDate: s.reportDate,
      openingCashCents: null,
      raisedCents: s.raisedCents,
      spentCents: s.spentCents,
      closingCashCents: s.closingCashCents,
      loansIncludedInRaised: null,
      carryForwardIncludedInRaised: null,
      sourceUrl: OK_LOCAL_SEARCH_URL,
    });
  }

  const { valid } = validateFiledReports(rawReports);
  return {
    summaries,
    reports: valid,
    rowsRead,
    personalDataRejected,
    incompleteSkipped,
    duplicatesDropped,
  };
}

/**
 * Fetches and parses the live Oklahoma local campaign filings JSON list with zero individual donor
 * PII and returns validated summary filed reports.
 */
export async function readOkLocalFiledReports(
  ctx: RunContext,
  opts: { readonly electionYears?: readonly number[] } = {},
): Promise<OkLocalParseResult | null> {
  const bytes = await streamRequestBuffer(ctx.fetcher, {
    url: OK_LOCAL_PUBLIC_FILINGS_URL,
    class: 'api',
    method: 'GET',
    state: 'OK',
    headers: { accept: 'application/json' },
  });
  if (bytes === null) {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return null;
  }
  const parsed = parseOkLocalPublicFilings(json, ctx.today);
  if (opts.electionYears === undefined || opts.electionYears.length === 0) {
    return parsed;
  }
  const allowed = new Set<number>();
  for (const year of opts.electionYears) {
    allowed.add(year);
    allowed.add(year - 1);
  }
  const summaries = parsed.summaries.filter((s) => allowed.has(s.electionYear));
  const keptIds = new Set(summaries.map((s) => s.filerId));
  const reports = parsed.reports.filter((r) => keptIds.has(r.filerId));
  return { ...parsed, summaries, reports };
}
