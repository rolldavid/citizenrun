// Shared Civix CFIS local campaign finance summary reader for municipal portals:
// - City of Albuquerque (`NM-ABQ`): https://campaignfinance.cabq.gov
// - City of Aurora (`CO-AUR`): https://campaignfinance.auroragov.org
//
// Queries two official public keyless JSON endpoints common to Civix CFIS deployments:
// 1. `POST /api/Search/SiteReportInformation` (paginated list of filed reports carrying
//    `ReportId`, `MemberId`, `FilerName`, `FilerType`, `Office`, `Jurisdiction`, `District`,
//    `StartofPeriod`, `EndOfPeriod`, `FiledDate`, `Amended`, `ElectionYear`).
// 2. `GET /api/Organization/GetCandidateSummaryInformation?memberId=<id>&year=0` (aggregate
//    `TotalContributions`, `TotalInkindContributions`, `TotalExpenditures`,
//    `TotalInkindExpenditures`, `TotalCashonHand`, `TotalDebtBalance`).
//
// Privacy and accuracy rules enforced:
// - NEVER queries `/api/Organization/GetCandidatesInformation` (which exposes candidate street
//   addresses and phone numbers) and NEVER queries transaction/donor endpoints.
// - Reads strictly allowlisted non-personal fields; rejects any string failing `looksPersonal`.
// - Keeps only candidate/candidate-committee filings; deduplicates to the latest filed period per
//   candidate member and validates every emitted `StateFiledReport`.
// - Negative cash balances are withheld as null (never clamped to 0).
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
  validElectionCycleYear,
  withholdNegative,
} from '../finance/common.ts';

export const SOURCE_IDS = ['nm-abq-cf', 'co-aur-cf'] as const;

export type CivixPortalScope = 'NM-ABQ' | 'CO-AUR';

export type CivixPortalConfig = {
  readonly scope: CivixPortalScope;
  readonly state: 'NM' | 'CO';
  readonly sourceId: 'nm-abq-cf' | 'co-aur-cf';
  readonly baseUrl: string;
  readonly defaultJurisdiction: string;
};

export const CIVIX_CFIS_PORTALS: Readonly<Record<CivixPortalScope, CivixPortalConfig>> =
  Object.freeze({
    'NM-ABQ': {
      scope: 'NM-ABQ',
      state: 'NM',
      sourceId: 'nm-abq-cf',
      baseUrl: 'https://campaignfinance.cabq.gov',
      defaultJurisdiction: 'Albuquerque city',
    },
    'CO-AUR': {
      scope: 'CO-AUR',
      state: 'CO',
      sourceId: 'co-aur-cf',
      baseUrl: 'https://campaignfinance.auroragov.org',
      defaultJurisdiction: 'Aurora city',
    },
  });

export const CIVIX_SITE_REPORT_PATH = '/api/Search/SiteReportInformation';
export const CIVIX_SUMMARY_PATH = '/api/Organization/GetCandidateSummaryInformation';
export const CIVIX_DEFAULT_PAGE_SIZE = 100;
export const CIVIX_MAX_PAGES = 25;

export function civixSiteReportsUrl(scope: CivixPortalScope): string {
  return `${CIVIX_CFIS_PORTALS[scope].baseUrl}${CIVIX_SITE_REPORT_PATH}`;
}

export function civixCandidateSummaryUrl(
  scope: CivixPortalScope,
  memberId: string,
  year = 0,
): string {
  return (
    `${CIVIX_CFIS_PORTALS[scope].baseUrl}${CIVIX_SUMMARY_PATH}` +
    `?memberId=${encodeURIComponent(memberId)}&year=${String(year)}`
  );
}

export type CivixSiteReportEntry = {
  readonly memberId: string;
  readonly reportId: string;
  readonly filerName: string;
  readonly filerType: string;
  readonly office: string | null;
  readonly district: string | null;
  readonly jurisdiction: string;
  readonly electionYear: number | null;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly filedDate: string;
  readonly isAmendment: boolean;
  readonly totalRows: number | null;
};

export type CivixCandidateSummary = {
  readonly raisedCents: number;
  readonly spentCents: number;
  readonly closingCashCents: number | null;
  readonly debtsCents: number | null;
};

export type CivixLocalReadResult = {
  readonly scope: CivixPortalScope;
  readonly filers: readonly CivixSiteReportEntry[];
  readonly reports: readonly StateFiledReport[];
  readonly rowsRead: number;
  readonly personalDataRejected: number;
};

const CANDIDATE_FILER_TYPE_RE = /\bcandidate\b/iu;
const DISTRICT_NUM_RE = /\b(?:district|dist\.?|ward)\s*#?\s*(\d{1,3})\b/iu;

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normaliseDistrict(raw: string): string | null {
  const cleaned = oneSpace(raw);
  if (cleaned === '') return null;
  const num = DISTRICT_NUM_RE.exec(cleaned)?.[1];
  if (num !== undefined) return num;
  if (/^\d{1,3}$/u.test(cleaned)) return cleaned;
  return cleaned;
}

/**
 * Parses one page of `POST /api/Search/SiteReportInformation` into candidate filing records.
 * Keeps only candidate/candidate-committee rows and drops any record whose name/office looks personal.
 */
export function parseCivixSiteReports(
  json: unknown,
  scope: CivixPortalScope,
  today: string,
): {
  readonly entries: CivixSiteReportEntry[];
  readonly totalRows: number | null;
  readonly rowsRead: number;
  readonly personalDataRejected: number;
} {
  if (!Array.isArray(json)) {
    return { entries: [], totalRows: null, rowsRead: 0, personalDataRejected: 0 };
  }
  const portal = CIVIX_CFIS_PORTALS[scope];
  let rowsRead = 0;
  let personalDataRejected = 0;
  let totalRows: number | null = null;
  const entries: CivixSiteReportEntry[] = [];

  for (const item of json) {
    rowsRead += 1;
    const obj = asObject(item);
    if (obj === null) continue;
    if (typeof obj['TotalRows'] === 'number' && Number.isInteger(obj['TotalRows'])) {
      totalRows = obj['TotalRows'];
    }
    const filerType = oneSpace(stringField(obj, 'FilerType'));
    if (filerType !== '' && !CANDIDATE_FILER_TYPE_RE.test(filerType)) {
      continue;
    }
    const memberId = stringField(obj, 'MemberId') || stringField(obj, 'MemberID');
    const reportId = stringField(obj, 'ReportId') || stringField(obj, 'ReportID');
    const filerName = oneSpace(stringField(obj, 'FilerName'));
    if (memberId === '' || reportId === '' || filerName === '') {
      continue;
    }
    const office = oneSpace(stringField(obj, 'Office') || stringField(obj, 'OfficeName')) || null;
    const rawDistrict = stringField(obj, 'District');
    const jurisdiction = oneSpace(stringField(obj, 'Jurisdiction')) || portal.defaultJurisdiction;
    if (
      looksPersonal(filerName) ||
      (office !== null && looksPersonal(office)) ||
      looksPersonal(jurisdiction)
    ) {
      personalDataRejected += 1;
      continue;
    }

    const filedDate = parseIsoDate(obj['FiledDate'], today);
    const periodTo = parseIsoDate(obj['EndOfPeriod'] ?? obj['FilingEndDate'], today) ?? filedDate;
    const rawStart = parseIsoDate(obj['StartofPeriod'] ?? obj['FilingStartDate'], today);
    if (periodTo === null) {
      continue;
    }
    const periodFrom = rawStart !== null && rawStart <= periodTo ? rawStart : periodTo;
    const reportDate = filedDate ?? periodTo;
    const amendedText = stringField(obj, 'Amended').toLowerCase();
    const isAmendment = amendedText === 'amended' || amendedText === '1' || amendedText === 'true';
    const electionYear =
      validElectionCycleYear(obj['ElectionYear'], today) ??
      Number.parseInt(periodTo.slice(0, 4), 10);

    entries.push({
      memberId,
      reportId,
      filerName,
      filerType,
      office,
      district: normaliseDistrict(rawDistrict),
      jurisdiction,
      electionYear: Number.isInteger(electionYear) ? electionYear : null,
      periodFrom,
      periodTo,
      filedDate: reportDate,
      isAmendment,
      totalRows,
    });
  }

  return { entries, totalRows, rowsRead, personalDataRejected };
}

/**
 * Parses `GET /api/Organization/GetCandidateSummaryInformation?memberId=<id>&year=0`.
 * Combines monetary and in-kind contributions into `raisedCents` and monetary + in-kind
 * expenditures into `spentCents`, and withholds negative cash/debt balances as null.
 */
export function parseCivixCandidateSummary(json: unknown): CivixCandidateSummary | null {
  const row = Array.isArray(json) ? asObject(json[0]) : asObject(json);
  if (row === null) return null;

  const monetaryContrib = parseMoneyCents(row['TotalContributions']) ?? 0;
  const inKindContrib = parseMoneyCents(row['TotalInkindContributions']) ?? 0;
  const monetaryExpend = parseMoneyCents(row['TotalExpenditures']) ?? 0;
  const inKindExpend = parseMoneyCents(row['TotalInkindExpenditures']) ?? 0;
  const rawCash = parseMoneyCents(row['TotalCashonHand']);
  const rawDebt = parseMoneyCents(row['TotalDebtBalance']);

  const raisedCents = monetaryContrib + inKindContrib;
  const spentCents = monetaryExpend + inKindExpend;
  if (raisedCents < 0 || spentCents < 0) {
    return null;
  }

  return {
    raisedCents,
    spentCents,
    closingCashCents: withholdNegative(rawCash),
    debtsCents: withholdNegative(rawDebt),
  };
}

/** Selects the newest filed report entry per candidate `memberId`. */
export function selectLatestCivixFilers(
  entries: readonly CivixSiteReportEntry[],
): CivixSiteReportEntry[] {
  const byMember = new Map<string, CivixSiteReportEntry>();
  for (const entry of entries) {
    const existing = byMember.get(entry.memberId);
    if (existing === undefined) {
      byMember.set(entry.memberId, entry);
      continue;
    }
    const cmp =
      byteOrder(entry.periodTo, existing.periodTo) ||
      byteOrder(entry.filedDate, existing.filedDate) ||
      Number(entry.isAmendment) - Number(existing.isAmendment) ||
      byteOrder(entry.reportId, existing.reportId);
    if (cmp > 0) {
      byMember.set(entry.memberId, entry);
    }
  }
  return [...byMember.values()].sort((a, b) => byteOrder(a.memberId, b.memberId));
}

async function fetchJson(
  ctx: RunContext,
  state: 'NM' | 'CO',
  url: string,
  postBody?: unknown,
): Promise<unknown> {
  const bytes = await streamRequestBuffer(ctx.fetcher, {
    url,
    class: 'api',
    method: postBody === undefined ? 'GET' : 'POST',
    state,
    headers:
      postBody === undefined
        ? { accept: 'application/json' }
        : { accept: 'application/json', 'content-type': 'application/json' },
    ...(postBody === undefined ? {} : { body: new TextEncoder().encode(JSON.stringify(postBody)) }),
  });
  if (bytes === null) return null;
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

/**
 * Reads candidate filing metadata and aggregate financial summaries for a Civix CFIS local portal
 * (`NM-ABQ` or `CO-AUR`) with zero contact or individual donor PII.
 */
export async function readCivixLocalFiledReports(
  ctx: RunContext,
  scope: CivixPortalScope,
  opts: {
    readonly electionYears?: readonly number[];
    readonly pageSize?: number;
    readonly maxPages?: number;
  } = {},
): Promise<CivixLocalReadResult | null> {
  const portal = CIVIX_CFIS_PORTALS[scope];
  const pageSize = opts.pageSize ?? CIVIX_DEFAULT_PAGE_SIZE;
  const maxPages = opts.maxPages ?? CIVIX_MAX_PAGES;
  const siteReportUrl = civixSiteReportsUrl(scope);

  const allEntries: CivixSiteReportEntry[] = [];
  let rowsRead = 0;
  let personalDataRejected = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const json = await fetchJson(ctx, portal.state, siteReportUrl, {
      PageNumber: page,
      PageSize: pageSize,
    });
    if (json === null) {
      if (page === 1) return null;
      break;
    }
    const parsed = parseCivixSiteReports(json, scope, ctx.today);
    rowsRead += parsed.rowsRead;
    personalDataRejected += parsed.personalDataRejected;
    allEntries.push(...parsed.entries);
    if (parsed.rowsRead < pageSize) {
      break;
    }
    if (parsed.totalRows !== null && page * pageSize >= parsed.totalRows) {
      break;
    }
  }

  let filers = selectLatestCivixFilers(allEntries);
  if (opts.electionYears !== undefined && opts.electionYears.length > 0) {
    const allowed = new Set<number>();
    for (const y of opts.electionYears) {
      allowed.add(y);
      allowed.add(y - 1);
    }
    filers = filers.filter((f) => f.electionYear === null || allowed.has(f.electionYear));
  }

  const rawReports: StateFiledReport[] = [];
  for (const filer of filers) {
    const summaryJson = await fetchJson(
      ctx,
      portal.state,
      civixCandidateSummaryUrl(scope, filer.memberId, 0),
    );
    const summary = parseCivixCandidateSummary(summaryJson);
    if (summary === null) continue;
    rawReports.push({
      filerId: filer.memberId,
      reportId: `${scope.toLowerCase()}:${filer.reportId}`,
      isAmendment: filer.isAmendment,
      periodFrom: filer.periodFrom,
      periodTo: filer.periodTo,
      reportDate: filer.filedDate,
      openingCashCents: null,
      raisedCents: summary.raisedCents,
      spentCents: summary.spentCents,
      closingCashCents: summary.closingCashCents,
      ...(summary.debtsCents === null ? {} : { debtsCents: summary.debtsCents }),
      loansIncludedInRaised: null,
      carryForwardIncludedInRaised: null,
      sourceUrl: `${portal.baseUrl}/`,
    });
  }

  const { valid } = validateFiledReports(rawReports);
  return {
    scope,
    filers,
    reports: valid,
    rowsRead,
    personalDataRejected,
  };
}

export function readNmAbqFiledReports(
  ctx: RunContext,
  opts: { readonly electionYears?: readonly number[] } = {},
): Promise<CivixLocalReadResult | null> {
  return readCivixLocalFiledReports(ctx, 'NM-ABQ', opts);
}

export function readCoAurFiledReports(
  ctx: RunContext,
  opts: { readonly electionYears?: readonly number[] } = {},
): Promise<CivixLocalReadResult | null> {
  return readCivixLocalFiledReports(ctx, 'CO-AUR', opts);
}
