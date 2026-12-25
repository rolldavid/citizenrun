// West Virginia Secretary of State CFRS cash-on-hand reader.
// Lists filed reports via POST /api/Public-Service/AccessReport/getAllFiledReportDataListForPublic
// and fetches each newest report's base64 PDF via GET
// /api/Common-Service/Document/retrieveDocument/<documentBarCode>.
//
// Critical rule enforced here:
// - The newest West Virginia report covers an 18-day reporting period (e.g., October 1 to 18), NOT
//   the entire election cycle. Therefore this reader publishes CLOSING CASH ON HAND ONLY
//   (`raisedCents: null`, `spentCents: null`) and NEVER reports 18-day period raised/spent as
//   campaign totals! Period receipts and spending are parsed strictly to verify the arithmetic sum
//   check (`opening + periodIn - periodOut == closing` within $1) and then discarded.
import { PdfUnreadable, extractPdfText } from '../../crawlers/text-pdf.ts';
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { FinanceAdapter, FinanceBalance, FinanceEdition } from '../finance.ts';
import {
  byteOrder,
  datedCashBalance,
  ensureSummaryEdition,
  formatCandidateName,
  isTransferText,
  normaliseDistrictToken,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  readStoredSummaryBalances,
  resolveSummaryOffice,
  streamRequestBuffer,
  stringField,
  withholdNegative,
} from './common.ts';
import type { FinanceSummaryCounts, FinanceSummaryRow, StoredSummaryPayload } from './types.ts';
import { emptySummaryCounts } from './types.ts';
import { fetchAllVendorPages, sortSummaryRows } from './vendor-portal.ts';

export const SOURCE_IDS = ['wv-sos-cf'] as const;
export const WV_SUMMARY_SOURCE_ID = 'wv-sos-cf';
export const WV_SUMMARY_DATASET = 'wv-sos-cf-summary';
export const WV_HOME_PAGE = 'https://cfrs.wvsos.gov/public/home';

export const WV_FILED_REPORTS_URL =
  'https://cfrs.wvsos.gov/api/Public-Service/AccessReport/getAllFiledReportDataListForPublic';

export function wvDocumentUrl(documentBarCode: string): string {
  return `https://cfrs.wvsos.gov/api/Common-Service/Document/retrieveDocument/${encodeURIComponent(documentBarCode)}`;
}

export const WV_REPORT_PAGE_SIZE = 500;
export const WV_REPORT_MAX_PAGES = 40;

export const WV_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
  'Secretary of State': 'secretary-of-state',
  'Attorney General': 'attorney-general',
  'State Treasurer': 'state-treasurer',
  'State Auditor': 'statewide-executive-other',
  'Commissioner of Agriculture': 'statewide-executive-other',
  'Justice of the Supreme Court of Appeals': 'state-appellate-judge',
  'Judge of the Intermediate Court of Appeals': 'state-appellate-judge',
});

export type WvFiledReportRef = {
  readonly filerId: string;
  readonly documentBarCode: string;
  readonly filerName: string;
  readonly office: string;
  readonly district: string | null;
  readonly periodEndDate: string | null;
  readonly filedDate: string;
};

export type WvPdfCashReading = {
  readonly closingCents: number;
  readonly reportDate: string;
  readonly balancesWithinTolerance: boolean;
};

/**
 * Selects the newest filed report barcode per West Virginia candidate filer (by period end date,
 * then filed date, then barcode). Personal contact fields on list rows are never read.
 */
export function selectWvNewestReports(
  items: readonly Record<string, unknown>[],
  today: string,
  counts: FinanceSummaryCounts = emptySummaryCounts(),
): WvFiledReportRef[] {
  const byFiler = new Map<string, WvFiledReportRef>();

  for (const item of items) {
    counts.rowsRead += 1;
    const reportType = stringField(item, 'reportType') || stringField(item, 'reportName');
    if (reportType !== '' && isTransferText(reportType)) {
      counts.transfersDropped += 1;
      continue;
    }
    const filerId = stringField(item, 'entityId') || stringField(item, 'registrantId');
    const barCode = stringField(item, 'documentBarCode') || stringField(item, 'barCode');
    const office = stringField(item, 'office') || stringField(item, 'officeSought');
    if (filerId === '' || barCode === '' || office === '') {
      counts.incompleteSkipped += 1;
      continue;
    }
    const filerName = formatCandidateName(
      item['candidateFirstName'],
      item['candidateLastName'],
      item['candidateName'] ?? item['committeeName'],
    );
    if (filerName === null) {
      counts.personalDataRejected += 1;
      continue;
    }
    const periodEndDate = parseIsoDate(
      item['periodEndDate'] ?? item['reportingPeriodEndDate'] ?? item['endDate'],
      today,
    );
    const filedDate =
      parseIsoDate(item['filedDate'] ?? item['reportFiledDate'], today) ?? periodEndDate ?? '';
    const district = normaliseDistrictToken(
      typeof item['district'] === 'string' ? oneSpace(item['district']) : null,
    );

    const ref: WvFiledReportRef = {
      filerId,
      documentBarCode: barCode,
      filerName,
      office,
      district,
      periodEndDate,
      filedDate,
    };

    const existing = byFiler.get(filerId);
    if (existing === undefined) {
      byFiler.set(filerId, ref);
      continue;
    }
    counts.duplicatesRemoved += 1;
    const refOrder = `${ref.periodEndDate ?? ''}|${ref.filedDate}|${ref.documentBarCode}`;
    const existingOrder = `${existing.periodEndDate ?? ''}|${existing.filedDate}|${existing.documentBarCode}`;
    if (refOrder > existingOrder) {
      byFiler.set(filerId, ref);
    }
  }

  return [...byFiler.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));
}

/** Decodes the base64 PDF payload returned by `retrieveDocument/<documentBarCode>`. */
export function decodeWvDocumentPdf(responseText: string): Uint8Array | null {
  let raw: unknown;
  try {
    raw = JSON.parse(responseText);
  } catch {
    return null;
  }
  let base64: string | null = null;
  if (typeof raw === 'string') {
    base64 = raw;
  } else if (typeof raw === 'object' && raw !== null) {
    const obj = raw as Record<string, unknown>;
    const data =
      typeof obj['responseData'] === 'object' && obj['responseData'] !== null
        ? (obj['responseData'] as Record<string, unknown>)
        : obj;
    const candidate = data['document'] ?? data['fileContent'] ?? data['pdfBase64'] ?? data['data'];
    if (typeof candidate === 'string') {
      base64 = candidate;
    }
  }
  if (base64 === null || base64.trim() === '') {
    return null;
  }
  const cleaned = base64.replace(/^data:application\/pdf;base64,/iu, '').trim();
  const buf = Buffer.from(cleaned, 'base64');
  // Valid PDFs begin with `%PDF-`.
  if (buf.length < 5 || buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    return null;
  }
  return new Uint8Array(buf);
}

const AMOUNT_CAPTURE = /(\(?-?\s*\$?\s*-?\d{1,3}(?:,\d{3})*(?:\.\d{2})?\)?)/u;

function extractAmount(text: string, patterns: readonly RegExp[]): number | null {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match !== null) {
      const num = AMOUNT_CAPTURE.exec(match[1] ?? '');
      if (num !== null) {
        const parsed = parseMoneyCents(num[1]);
        if (parsed !== null) {
          return parsed;
        }
      }
    }
  }
  return null;
}

/**
 * Extracts closing cash on hand and period end date from West Virginia CFRS PDF text, validating
 * arithmetic balance (`opening + periodIn - periodOut == closing` within $1) when period lines are
 * present. Period raised and spent are NEVER returned because the report covers an 18-day period,
 * not campaign totals.
 */
export function parseWvPdfCashText(
  text: string,
  today: string,
  fallbackPeriodEnd: string | null = null,
): WvPdfCashReading | null {
  if (text.trim() === '') {
    return null;
  }
  const dateMatch =
    /(?:reporting\s+period.*?through|period\s+ending|ending\s+date|to)\s*[:-]?\s*(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}|[A-Za-z]+\s+\d{1,2},?\s+\d{4})/iu.exec(
      text,
    );
  const reportDate =
    (dateMatch === null ? null : parseIsoDate(dateMatch[1], today)) ??
    (fallbackPeriodEnd === null ? null : parseIsoDate(fallbackPeriodEnd, today));
  if (reportDate === null) {
    return null;
  }

  const openingCents = extractAmount(text, [
    /(?:beginning\s+balance|cash\s+balance\s+at\s+beginning\s+of\s+period|opening\s+balance)\s*[:-]?\s*([^\n]{1,40})/iu,
  ]);
  const periodInCents = extractAmount(text, [
    /(?:total\s+contributions(?:\s+received)?|total\s+receipts(?:\s+this\s+period)?)\s*[:-]?\s*([^\n]{1,40})/iu,
  ]);
  const periodOutCents = extractAmount(text, [
    /(?:total\s+expenditures(?:\s+this\s+period)?|total\s+disbursements)\s*[:-]?\s*([^\n]{1,40})/iu,
  ]);
  const closingCents = extractAmount(text, [
    /(?:ending\s+balance|ending\s+cash\s+(?:balance|on\s+hand)|closing\s+cash\s+(?:balance|on\s+hand)|cash\s+balance\s+at\s+end\s+of\s+period)\s*[:-]?\s*([^\n]{1,40})/iu,
  ]);
  if (closingCents === null) {
    return null;
  }

  const balancesWithinTolerance =
    openingCents === null ||
    periodInCents === null ||
    periodOutCents === null ||
    Math.abs(openingCents + periodInCents - periodOutCents - closingCents) <= 100;

  return { closingCents, reportDate, balancesWithinTolerance };
}

/**
 * Builds a cash-only `FinanceSummaryRow` for West Virginia (`raisedCents: null`, `spentCents: null`
 * ALWAYS — 18-day period amounts are never published as campaign totals).
 */
export function buildWvCashOnlyRow(input: {
  readonly report: WvFiledReportRef;
  readonly reading: WvPdfCashReading;
  readonly counts?: FinanceSummaryCounts;
}): FinanceSummaryRow | null {
  const counts = input.counts ?? emptySummaryCounts();
  if (!input.reading.balancesWithinTolerance) {
    counts.unbalancedSkipped += 1;
    return null;
  }
  const cashOnHandCents = withholdNegative(input.reading.closingCents, () => {
    counts.negativeWithheld += 1;
  });
  if (cashOnHandCents === null) {
    return null;
  }
  counts.rowsEmitted += 1;
  return {
    state: 'WV',
    sourceId: WV_SUMMARY_SOURCE_ID,
    scope: 'state',
    filerId: input.report.filerId,
    filerName: input.report.filerName,
    officeText: `${input.report.office}|${input.report.district ?? ''}|`,
    district: input.report.district,
    jurisdictionText: null,
    electionYear: null,
    // West Virginia newest report covers an 18-day period: NEVER publish period raised/spent as totals.
    raisedCents: null,
    spentCents: null,
    cashOnHandCents,
    reportDate: input.reading.reportDate,
    sourceUrl: wvDocumentUrl(input.report.documentBarCode),
  };
}

export function resolveWvFinanceOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions?: readonly ContestJurisdiction[],
): string | null {
  return resolveSummaryOffice({
    state: 'WV',
    officeText,
    offices,
    ...(jurisdictions === undefined ? {} : { jurisdictions }),
    statewideMap: WV_STATEWIDE_MAP,
    houseLabels: ['House of Delegates'],
    senateLabels: ['State Senator'],
  });
}

async function fetchWvSummaryPayload(ctx: RunContext): Promise<StoredSummaryPayload | null> {
  const counts = emptySummaryCounts();
  const reportItems = await fetchAllVendorPages({
    fetcher: ctx.fetcher,
    url: WV_FILED_REPORTS_URL,
    state: 'WV',
    pageSize: WV_REPORT_PAGE_SIZE,
    maxPages: WV_REPORT_MAX_PAGES,
  });
  if (reportItems === null) {
    return null;
  }
  const reports = selectWvNewestReports(reportItems, ctx.today, counts);
  const summaries: FinanceSummaryRow[] = [];

  for (const report of reports) {
    const buf = await streamRequestBuffer(ctx.fetcher, {
      url: wvDocumentUrl(report.documentBarCode),
      class: 'api',
      method: 'GET',
      state: 'WV',
    });
    if (buf === null) {
      continue;
    }
    const pdfBytes = decodeWvDocumentPdf(buf.toString('utf8'));
    if (pdfBytes === null) {
      counts.scansSkipped += 1;
      continue;
    }
    let pdfText: string;
    try {
      const extracted = await extractPdfText(pdfBytes);
      if (!extracted.hasTextLayer) {
        counts.scansSkipped += 1;
        continue;
      }
      pdfText = extracted.text;
    } catch (error) {
      if (error instanceof PdfUnreadable) {
        counts.scansSkipped += 1;
        continue;
      }
      throw error;
    }
    const reading = parseWvPdfCashText(pdfText, ctx.today, report.periodEndDate);
    if (reading === null) {
      counts.incompleteSkipped += 1;
      continue;
    }
    const row = buildWvCashOnlyRow({ report, reading, counts });
    if (row !== null) {
      summaries.push(row);
    }
  }

  const sorted = sortSummaryRows(summaries);
  const balances: FinanceBalance[] = [];
  for (const row of sorted) {
    const balance = datedCashBalance(row, ctx.today);
    if (balance !== null) {
      balances.push(balance);
    }
  }
  ctx.log.info('wv_finance.summary', { ...counts, balances: balances.length });
  return {
    sourceId: WV_SUMMARY_SOURCE_ID,
    state: 'WV',
    fetchedOn: ctx.today,
    balances,
    summaries: sorted,
  };
}

export function ensureWvFinanceEdition(ctx: RunContext): Promise<FinanceEdition | null> {
  return ensureSummaryEdition({
    ctx,
    dataset: WV_SUMMARY_DATASET,
    sourceUrl: WV_FILED_REPORTS_URL,
    freshDays: 1,
    fetchPayload: () => fetchWvSummaryPayload(ctx),
  });
}

export function createWvSosFinance(): FinanceAdapter {
  return {
    id: WV_SUMMARY_SOURCE_ID,
    state: 'WV',
    async *balances(ctx) {
      const edition = await ensureWvFinanceEdition(ctx);
      yield* readStoredSummaryBalances(ctx, edition);
    },
    async *registrations() {},
  };
}

export const wvSosFinance: FinanceAdapter = createWvSosFinance();
