// North Dakota Secretary of State filed Campaign Financial Statement reader.
// Reads the public filed-report list (`AccessReport/getAllFiledReportDataListForPublic`) and
// fetches each candidate's newest statement PDF (`Common-Service/Document/getFileMetadata/<barCode>`)
// strictly in memory to extract page-1 overview totals (Total Receipts, Total Expenditures,
// Starting Balance, Ending Balance).
//
// Rules enforced:
// - Keeps only `reportFormType === 'Campaign Financial Statement'`.
// - For each `orgID` (per calendar year), picks the newest `endDate`, then the highest
//   `reportVersionID` (amended replaces original), then newest `filedDate`.
// - Joins `orgID` to the candidate list (`entityId`, `candidateName`, `office`, `district`),
//   covering statewide offices, legislature (House & Senate), and district judges.
// - Legislators (and judges) file no cash balance: leaves `openingCashCents` and
//   `closingCashCents` as `null` — NEVER `0`.
// - Spending is requested only on the Year-End statement: holds a zero (or blank) for spending
//   on April / September interim statements as `null` (`spentHeldForInterim: true`).
// - Amounts run from 1 January of the statement year (`${year}-01-01`).
// - Never persists raw PDFs or contact PII.
import { looksPersonal } from '@citizenrun/shared';
import { PdfUnreadable, extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import { checkFiledReportBalance, validateFiledReports } from '../../money/state/filed-reports.ts';
import type { HeldFiledReport, StateFiledReport } from '../../money/state/types.ts';
import {
  byteOrder,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  streamRequestBuffer,
  stringField,
} from '../finance/common.ts';
import { ND_CANDIDATES_URL, ND_FILE_HOST, ND_HOME_PAGE, parseNdPage } from './nd-sos.ts';

export const ND_FILED_REPORTS_URL =
  'https://cfrs.sos.nd.gov/api/Public-Service/AccessReport/getAllFiledReportDataListForPublic';
export const ND_FILED_REPORTS_PAGE_SIZE = 100;
export const ND_FILED_REPORTS_MAX_PAGES = 50;
export const ND_CAMPAIGN_FINANCIAL_STATEMENT = 'Campaign Financial Statement';

/** Document metadata endpoint for a filed statement's `documentBarCode`. */
export function ndDocumentMetadataUrl(documentBarCode: string): string {
  return `https://cfrs.sos.nd.gov/api/Common-Service/Document/getFileMetadata/${encodeURIComponent(documentBarCode)}`;
}

const ND_NO_CASH_OFFICES: ReadonlySet<string> = new Set([
  'state representative',
  'state senator',
  'district judge',
]);

export type NdCandidateDirectoryEntry = {
  readonly entityId: string;
  readonly candidateName: string;
  readonly office: string;
  readonly district: string | null;
};

export type NdFiledStatementRef = {
  readonly orgId: string;
  readonly reportId: string;
  readonly reportVersionId: number;
  readonly reportFormType: string;
  readonly reportName: string;
  readonly endDate: string;
  readonly filedDate: string | null;
  readonly documentBarCode: string;
  readonly year: number;
  readonly isYearEnd: boolean;
};

export type NdStatementTotals = {
  readonly orgId: string;
  readonly candidateName: string | null;
  readonly office: string | null;
  readonly district: string | null;
  readonly reportId: string;
  readonly reportName: string;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly filedDate: string;
  readonly raisedCents: number;
  /** Null when held on an April/September interim statement where $0 spending is not asked. */
  readonly spentCents: number | null;
  readonly spentHeldForInterim: boolean;
  /** Always null for legislators and judges (who file no balance); never coerced to 0. */
  readonly openingCashCents: number | null;
  /** Always null for legislators and judges (who file no balance); never coerced to 0. */
  readonly closingCashCents: number | null;
  readonly sourceUrl: string;
};

export type NdStatementPdfOutcome =
  | {
      readonly kind: 'statement';
      readonly statement: NdStatementTotals;
      readonly filedReport: StateFiledReport | null;
    }
  | { readonly kind: 'held'; readonly held: HeldFiledReport }
  | { readonly kind: 'unreadable' };

function parseVersionNumber(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw === 'string') {
    const match = /\d+/u.exec(raw);
    if (match !== null) return Number.parseInt(match[0], 10);
  }
  return 0;
}

/** True when a statement's name or period end date identifies a Year-End statement. */
export function isNdYearEndStatement(reportName: string, endDate: string): boolean {
  if (/year[\s-]*end/iu.test(reportName)) {
    return true;
  }
  const month = endDate.slice(5, 7);
  return month === '12';
}

/** True when an office does not file cash balances on North Dakota Campaign Financial Statements. */
export function ndOfficeFilesNoCash(office: string | null): boolean {
  if (office === null) return false;
  const norm = oneSpace(office).toLowerCase();
  if (ND_NO_CASH_OFFICES.has(norm)) return true;
  return (
    norm.includes('representative') || norm.includes('senator') || norm.includes('district judge')
  );
}

/** Parses candidate directory entries from `getPublicCandidatesCommitteeDataList`, keeping office + district. */
export function parseNdCandidateDirectory(
  items: readonly Record<string, unknown>[],
): Map<string, NdCandidateDirectoryEntry> {
  const byId = new Map<string, NdCandidateDirectoryEntry>();
  for (const item of items) {
    const entityId =
      stringField(item, 'entityId') || stringField(item, 'orgID') || stringField(item, 'orgId');
    const candidateName = stringField(item, 'candidateName') || stringField(item, 'name');
    const office = stringField(item, 'office');
    if (entityId === '' || candidateName === '' || office === '') continue;
    if (looksPersonal(candidateName)) continue;
    const rawDistrict = stringField(item, 'district');
    const district = rawDistrict !== '' && !looksPersonal(rawDistrict) ? rawDistrict : null;
    if (!byId.has(entityId)) {
      byId.set(entityId, { entityId, candidateName, office, district });
    }
  }
  return byId;
}

/**
 * Filters filed reports to `reportFormType === 'Campaign Financial Statement'` and selects, for
 * each `(orgID, year)`, the statement with the newest `endDate`, then the highest numeric
 * `reportVersionID` (amended replaces original), then newest `filedDate`.
 */
export function selectNdLatestStatements(
  items: readonly Record<string, unknown>[],
  today: string,
): {
  readonly statements: readonly NdFiledStatementRef[];
  readonly newestFiledDate: string | null;
} {
  const bestByOrgYear = new Map<string, NdFiledStatementRef>();
  let newestFiledDate: string | null = null;

  for (const item of items) {
    const formType = stringField(item, 'reportFormType') || stringField(item, 'formType');
    if (formType.toLowerCase() !== ND_CAMPAIGN_FINANCIAL_STATEMENT.toLowerCase()) {
      continue;
    }
    const orgId =
      stringField(item, 'orgID') || stringField(item, 'orgId') || stringField(item, 'entityId');
    const endDate = parseIsoDate(
      item['endDate'] ?? item['periodEndDate'] ?? item['reportEndDate'],
      today,
    );
    const barCode =
      stringField(item, 'documentBarCode') ||
      stringField(item, 'documentBarcode') ||
      stringField(item, 'barCode');
    if (orgId === '' || endDate === null || barCode === '') {
      continue;
    }
    const filedDate = parseIsoDate(item['filedDate'] ?? item['dateFiled'], today);
    if (filedDate !== null && (newestFiledDate === null || filedDate > newestFiledDate)) {
      newestFiledDate = filedDate;
    }
    const reportVersionId = parseVersionNumber(
      item['reportVersionID'] ?? item['reportVersionId'] ?? item['versionId'],
    );
    const reportId =
      stringField(item, 'reportID') ||
      stringField(item, 'reportId') ||
      `${orgId}:${endDate}:${String(reportVersionId)}`;
    const reportName =
      stringField(item, 'reportName') || stringField(item, 'reportPeriod') || formType;
    const year = Number.parseInt(endDate.slice(0, 4), 10);
    const candidate: NdFiledStatementRef = {
      orgId,
      reportId,
      reportVersionId,
      reportFormType: formType,
      reportName,
      endDate,
      filedDate,
      documentBarCode: barCode,
      year,
      isYearEnd: isNdYearEndStatement(reportName, endDate),
    };

    const key = `${orgId}|${String(year)}`;
    const existing = bestByOrgYear.get(key);
    if (existing === undefined) {
      bestByOrgYear.set(key, candidate);
      continue;
    }
    const cmp =
      byteOrder(candidate.endDate, existing.endDate) ||
      candidate.reportVersionId - existing.reportVersionId ||
      byteOrder(candidate.filedDate ?? '', existing.filedDate ?? '') ||
      byteOrder(candidate.reportId, existing.reportId);
    if (cmp > 0) {
      bestByOrgYear.set(key, candidate);
    }
  }

  return {
    statements: [...bestByOrgYear.values()].sort(
      (a, b) => byteOrder(a.orgId, b.orgId) || a.year - b.year,
    ),
    newestFiledDate,
  };
}

const AMOUNT_TOKEN_RE = /(\(?-?\s*\$?\s*-?\d{1,3}(?:,\d{3})*(?:\.\d{2})?\)?)/u;

function extractNdOverviewAmount(text: string, patterns: readonly RegExp[]): number | null {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match !== null) {
      const token = AMOUNT_TOKEN_RE.exec(match[1] ?? '');
      if (token !== null) {
        const cents = parseMoneyCents(token[1]);
        if (cents !== null) return cents;
      }
    }
  }
  return null;
}

/**
 * Parses page 1 of a North Dakota Campaign Financial Statement PDF text layer strictly in memory.
 * - Reads `Total Receipts`, `Total Expenditures`, `Starting Balance`, `Ending Balance`.
 * - Amounts run from 1 January (`${year}-01-01`).
 * - Leaves cash (`openingCashCents`, `closingCashCents`) as `null` whenever absent or for
 *   legislators / judges — NEVER converts missing balance to `0`.
 * - Holds `$0` spending on April / September (non-Year-End) statements as `null`.
 */
export function parseNdStatementPdfText(
  text: string,
  meta: {
    readonly ref: NdFiledStatementRef;
    readonly candidate?: NdCandidateDirectoryEntry | null;
    readonly sourceUrl?: string;
  },
): NdStatementPdfOutcome {
  // Overview figures always stand on page 1; isolate up to the first form feed if present.
  const pageOne = text.split('\f')[0] ?? text;
  if (pageOne.trim() === '') {
    return { kind: 'unreadable' };
  }

  const raisedCents = extractNdOverviewAmount(pageOne, [
    /total\s+(?:monetary\s+)?receipts[^\n\r0-9$-]*([^\n\r]{1,40})/iu,
    /total\s+contributions(?:\s+received)?[^\n\r0-9$-]*([^\n\r]{1,40})/iu,
  ]);
  if (raisedCents === null || raisedCents < 0) {
    return { kind: 'unreadable' };
  }

  const rawSpentCents = extractNdOverviewAmount(pageOne, [
    /total\s+expenditures[^\n\r0-9$-]*([^\n\r]{1,40})/iu,
    /total\s+disbursements[^\n\r0-9$-]*([^\n\r]{1,40})/iu,
  ]);

  // Spending is asked only in the year-end statement: hold a zero or blank on April/September statements.
  const spentHeldForInterim =
    !meta.ref.isYearEnd && (rawSpentCents === null || rawSpentCents === 0);
  const spentCents = spentHeldForInterim ? null : rawSpentCents;

  const office = meta.candidate?.office ?? null;
  const noCashOffice = ndOfficeFilesNoCash(office);

  const rawOpening = noCashOffice
    ? null
    : extractNdOverviewAmount(pageOne, [
        /(?:starting|beginning)\s+balance[^\n\r0-9$-]*([^\n\r]{1,40})/iu,
      ]);
  const rawClosing = noCashOffice
    ? null
    : extractNdOverviewAmount(pageOne, [
        /(?:ending|closing)\s+balance[^\n\r0-9$-]*([^\n\r]{1,40})/iu,
      ]);

  const periodFrom = `${String(meta.ref.year)}-01-01`;
  const periodTo = meta.ref.endDate;
  const filedDate = meta.ref.filedDate ?? periodTo;
  const sourceUrl = meta.sourceUrl ?? ND_HOME_PAGE;

  // When a statewide statement prints opening, raised, spent, and closing, verify four-figure balance.
  let filedReport: StateFiledReport | null = null;
  if (spentCents !== null) {
    const candidateReport: StateFiledReport = {
      filerId: meta.ref.orgId,
      reportId: meta.ref.reportId,
      isAmendment: meta.ref.reportVersionId > 1,
      reportName: meta.ref.reportName,
      periodFrom,
      periodTo,
      reportDate: filedDate,
      openingCashCents: rawOpening,
      raisedCents,
      spentCents,
      closingCashCents: rawClosing,
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: false,
      sourceUrl,
    };
    const verdict = checkFiledReportBalance(candidateReport);
    if (!verdict.ok) {
      return { kind: 'held', held: verdict.held };
    }
    filedReport = candidateReport;
  }

  return {
    kind: 'statement',
    statement: {
      orgId: meta.ref.orgId,
      candidateName: meta.candidate?.candidateName ?? null,
      office,
      district: meta.candidate?.district ?? null,
      reportId: meta.ref.reportId,
      reportName: meta.ref.reportName,
      periodFrom,
      periodTo,
      filedDate,
      raisedCents,
      spentCents,
      spentHeldForInterim,
      openingCashCents: rawOpening,
      closingCashCents: rawClosing,
      sourceUrl,
    },
    filedReport,
  };
}

/** Extracts the downloadable PDF URL from `getFileMetadata/<documentBarCode>` JSON. */
export function parseNdDocumentFileUrl(json: unknown): string | null {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return null;
  }
  const obj = json as Record<string, unknown>;
  const data =
    typeof obj['responseData'] === 'object' && obj['responseData'] !== null
      ? (obj['responseData'] as Record<string, unknown>)
      : obj;
  const raw = data['fileUrl'] ?? data['url'] ?? data['documentUrl'] ?? data['filePath'];
  if (typeof raw !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'https:' ||
    (parsed.hostname !== ND_FILE_HOST && parsed.hostname !== 'cfrs.sos.nd.gov')
  ) {
    return null;
  }
  return parsed.toString();
}

async function postNdGridPages(
  ctx: RunContext,
  url: string,
  pageSize: number,
  maxPages: number,
): Promise<Record<string, unknown>[] | null> {
  const all: Record<string, unknown>[] = [];
  for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
    const bytes = await streamRequestBuffer(ctx.fetcher, {
      url,
      class: 'api',
      state: 'ND',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', accept: 'application/json' },
      body: new TextEncoder().encode(JSON.stringify({ pageNumber, pageSize })),
    });
    if (bytes === null) {
      return pageNumber === 1 ? null : all;
    }
    const parsed = parseNdPage(bytes.toString('utf8'));
    if (parsed === null) {
      return pageNumber === 1 ? null : all;
    }
    all.push(...parsed.items);
    if (parsed.items.length === 0 || all.length >= parsed.total) {
      break;
    }
  }
  return all;
}

/**
 * Reads North Dakota's filed Campaign Financial Statements, joins them to the candidate
 * directory on `orgID === entityId`, extracts page-1 PDF overview totals strictly in memory,
 * and returns balanced statements + held reports.
 */
export async function readNdFiledStatements(
  ctx: RunContext,
  opts: { readonly maxPages?: number } = {},
): Promise<{
  readonly statements: readonly NdStatementTotals[];
  readonly reports: readonly StateFiledReport[];
  readonly held: readonly HeldFiledReport[];
  readonly newestFiledDate: string | null;
}> {
  const maxPages = opts.maxPages ?? ND_FILED_REPORTS_MAX_PAGES;
  const [candItems, reportItems] = await Promise.all([
    postNdGridPages(ctx, ND_CANDIDATES_URL, 1000, 20),
    postNdGridPages(ctx, ND_FILED_REPORTS_URL, ND_FILED_REPORTS_PAGE_SIZE, maxPages),
  ]);
  if (candItems === null || reportItems === null) {
    return { statements: [], reports: [], held: [], newestFiledDate: null };
  }

  const directory = parseNdCandidateDirectory(candItems);
  const { statements: refs, newestFiledDate } = selectNdLatestStatements(reportItems, ctx.today);

  const statements: NdStatementTotals[] = [];
  const rawReports: StateFiledReport[] = [];
  const preHeld: HeldFiledReport[] = [];

  for (const ref of refs) {
    const candidate = directory.get(ref.orgId) ?? null;
    if (candidate === null) continue;

    const metaUrl = ndDocumentMetadataUrl(ref.documentBarCode);
    const metaBytes = await streamRequestBuffer(ctx.fetcher, {
      url: metaUrl,
      class: 'api',
      state: 'ND',
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    if (metaBytes === null) continue;
    let pdfUrl: string | null = null;
    try {
      pdfUrl = parseNdDocumentFileUrl(JSON.parse(metaBytes.toString('utf8')) as unknown);
    } catch {
      pdfUrl = null;
    }
    if (pdfUrl === null) continue;

    const pdfBytes = await streamRequestBuffer(ctx.fetcher, {
      url: pdfUrl,
      class: 'dataset',
      state: 'ND',
      method: 'GET',
    });
    if (pdfBytes === null) continue;

    let pdfText: string;
    try {
      const extracted = await extractPdfText(pdfBytes, pdfUrl);
      if (!extracted.hasTextLayer) continue;
      pdfText = extracted.text;
    } catch (error) {
      if (error instanceof PdfUnreadable) continue;
      throw error;
    }

    const parsed = parseNdStatementPdfText(pdfText, {
      ref,
      candidate,
      sourceUrl: ND_HOME_PAGE,
    });
    if (parsed.kind === 'statement') {
      statements.push(parsed.statement);
      if (parsed.filedReport !== null) {
        rawReports.push(parsed.filedReport);
      }
    } else if (parsed.kind === 'held') {
      preHeld.push(parsed.held);
    }
  }

  const validated = validateFiledReports(rawReports);
  return {
    statements,
    reports: validated.valid,
    held: [...preHeld, ...validated.held],
    newestFiledDate,
  };
}
