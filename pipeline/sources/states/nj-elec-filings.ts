// New Jersey Election Law Enforcement Commission (ELEC) entity filing summary and PDF report
// reader across all twelve office codes (`0,_,1,2,3,4,5,6,8,G,9,B`) and election years
// (`2025`, `2026`, `2027`).
//
// Rules enforced:
// - Streams per-(office, year) CSV downloads from `VWEntityFiling/DownlodDataCSV` in memory;
//   never writes raw files or contact PII to disk or bucket.
// - Excludes 72/24 hour notices (`72/24`, `72HR`, `24HR`, `48HR`).
// - Keeps only the highest amendment number per `(entity, election, form, period)`.
// - Treats A-1 and A-2 sworn filings as `declared_under` no-report marks.
// - NEVER sums `RECEIVED_AMT` across CSV rows (money carried over from an earlier election is
//   counted again there). Instead opens the newest R-1 (or RQ) PDF via `GetEntityFilingData`
//   (`DOCID`) and `SearchCandidateReports?handler=DownloadReport`, reading cumulative Total
//   Receipts, cumulative Total Expenditures, and Closing Balance, and verifying four-figure
//   balance arithmetic.
import type { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import { looksPersonal } from '@citizenrun/shared';
import { PdfUnreadable, extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import { checkFiledReportBalance, validateFiledReports } from '../../money/state/filed-reports.ts';
import { validateNoReportMark } from '../../money/state/scope.ts';
import type {
  HeldFiledReport,
  HeldNoReportMark,
  StateFiledReport,
  StateNoReportRegisterMark,
} from '../../money/state/types.ts';
import {
  byteOrder,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  streamRequestBuffer,
} from '../finance/common.ts';

const NJ_BASE = 'https://www.njelecefilesearch.com';
export const NJ_FILING_CSV_URL = `${NJ_BASE}/api/VWEntityFiling/DownlodDataCSV`;
export const NJ_ENTITY_FILING_DATA_URL = `${NJ_BASE}/api/VWEntityFiling/GetEntityFilingData`;
export const NJ_DOWNLOAD_REPORT_BASE = `${NJ_BASE}/SearchCandidateReports?handler=DownloadReport`;
export const NJ_FILING_FILE_HOST = 'njelecefilestorage1.blob.core.windows.net';

/** All twelve NJ ELEC office codes covering statewide, legislative, county, municipal, and school offices. */
export const NJ_ALL_OFFICE_CODES = [
  '0',
  '_',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '8',
  'G',
  '9',
  'B',
] as const;

export const NJ_DEFAULT_FILING_YEARS = [2025, 2026, 2027] as const;

/** Builds the PDF download URL for a specific ELEC report `DOCID`. */
export function njReportDownloadUrl(docId: string): string {
  return `${NJ_DOWNLOAD_REPORT_BASE}&docId=${encodeURIComponent(docId)}`;
}

export type NjEntityFilingRow = {
  readonly entityId: string;
  readonly entityName: string;
  readonly office: string;
  readonly place: string | null;
  readonly electionYear: number;
  readonly electionType: string;
  readonly form: string;
  readonly period: string;
  readonly amendmentNumber: number;
  readonly dateReceived: string;
  readonly receivedCents: number | null;
  readonly expendedCents: number | null;
  readonly docId: string | null;
};

export type NjParsedFilingsCsv = {
  /** Deduplicated filings (highest amendment per entity + election + form + period), excluding 72/24 notices. */
  readonly filings: readonly NjEntityFilingRow[];
  /** Newest R-1 or RQ filing per candidacy (entity + election + office + place), never summing CSV receipts. */
  readonly newestReports: readonly NjEntityFilingRow[];
  /** Validated A-1 / A-2 under-the-limit sworn declarations. */
  readonly underLimitMarks: readonly StateNoReportRegisterMark[];
  readonly heldMarks: readonly HeldNoReportMark[];
  readonly newestDateReceived: string | null;
  readonly dropped: Record<string, number>;
};

export type NjPdfSummary = {
  readonly openingCents: number | null;
  readonly periodReceiptsCents: number | null;
  readonly periodExpendedCents: number | null;
  readonly cumulativeReceiptsCents: number;
  readonly cumulativeExpendedCents: number;
  readonly closingCents: number;
  readonly periodFrom: string | null;
  readonly periodTo: string | null;
  readonly filedDate: string | null;
};

export type NjPdfParseOutcome =
  | { readonly kind: 'report'; readonly report: StateFiledReport; readonly summary: NjPdfSummary }
  | { readonly kind: 'held'; readonly held: HeldFiledReport; readonly summary: NjPdfSummary }
  | { readonly kind: 'unreadable' };

const NOTICE_72_24_RE =
  /\b(?:72\s*\/?\s*24|24\s*\/?\s*72|72\s*-?\s*H(?:OU)?R|24\s*-?\s*H(?:OU)?R|48\s*-?\s*H(?:OU)?R|C-?1\s*(?:72|24))\b/iu;
const UNDER_LIMIT_FORM_RE = /^A-?[12](?:\b|$)/iu;
const REPORT_FORM_RE = /^(?:R-?1|RQ)(?:\b|$)/iu;

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

function makeColLookup(header: readonly string[]): (aliases: readonly string[]) => number {
  const index = new Map<string, number>();
  header.forEach((raw, i) => {
    const key = raw
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/gu, '');
    if (key !== '' && !index.has(key)) {
      index.set(key, i);
    }
  });
  return (aliases) => {
    for (const alias of aliases) {
      const normalized = alias.toUpperCase().replace(/[^A-Z0-9]+/gu, '');
      const idx = index.get(normalized);
      if (idx !== undefined) return idx;
    }
    return -1;
  };
}

function cellOf(record: readonly string[], idx: number): string {
  return idx < 0 ? '' : oneSpace(record[idx] ?? '');
}

function parseAmendmentNumber(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === '' || /^orig/iu.test(trimmed)) return 0;
  const match = /\d+/u.exec(trimmed);
  return match === null ? 0 : Number.parseInt(match[0], 10);
}

/** True when a filing's form or period is a 72-hour or 24-hour late contribution/expenditure notice. */
export function isNjLateNotice(form: string, period: string): boolean {
  return NOTICE_72_24_RE.test(form) || NOTICE_72_24_RE.test(period);
}

/** True when a filing is an A-1 or A-2 sworn statement promising to stay under the reporting threshold. */
export function isNjUnderLimitForm(form: string): boolean {
  return UNDER_LIMIT_FORM_RE.test(form.trim());
}

/** True when a filing is a full R-1 or quarterly RQ financial report. */
export function isNjReportForm(form: string): boolean {
  return REPORT_FORM_RE.test(form.trim());
}

function entityKeyOf(
  row: Pick<NjEntityFilingRow, 'entityId' | 'entityName' | 'office' | 'place'>,
): string {
  return [
    row.entityId !== '' ? row.entityId.toUpperCase() : row.entityName.toUpperCase(),
    row.office.toUpperCase(),
    (row.place ?? '').toUpperCase(),
  ].join('|');
}

function candidacyKeyOf(
  row: Pick<
    NjEntityFilingRow,
    'entityId' | 'entityName' | 'office' | 'place' | 'electionYear' | 'electionType'
  >,
): string {
  return `${entityKeyOf(row)}|${String(row.electionYear)}|${row.electionType.toUpperCase()}`;
}

function formSlotKey(row: NjEntityFilingRow): string {
  return [
    candidacyKeyOf(row),
    row.form.toUpperCase().replace(/\s+/gu, ''),
    row.period.toUpperCase(),
  ].join('\u0000');
}

function newerAmendment(a: NjEntityFilingRow, b: NjEntityFilingRow): boolean {
  if (a.amendmentNumber !== b.amendmentNumber) {
    return a.amendmentNumber > b.amendmentNumber;
  }
  if (a.dateReceived !== b.dateReceived) {
    return a.dateReceived > b.dateReceived;
  }
  return byteOrder(a.docId ?? '', b.docId ?? '') > 0;
}

function newerReport(a: NjEntityFilingRow, b: NjEntityFilingRow): boolean {
  if (a.dateReceived !== b.dateReceived) {
    return a.dateReceived > b.dateReceived;
  }
  if (a.amendmentNumber !== b.amendmentNumber) {
    return a.amendmentNumber > b.amendmentNumber;
  }
  const formRank = (f: string): number => (/^R-?1/iu.test(f) ? 2 : /^RQ/iu.test(f) ? 1 : 0);
  if (formRank(a.form) !== formRank(b.form)) {
    return formRank(a.form) > formRank(b.form);
  }
  return byteOrder(a.docId ?? a.period, b.docId ?? b.period) > 0;
}

/**
 * Parses raw NJ ELEC `VWEntityFiling/DownlodDataCSV` records into deduplicated filings, newest
 * R-1/RQ reports per candidacy, and A-1/A-2 under-limit marks. Never sums CSV receipts across
 * reports and drops all personal contact text.
 */
export function parseNjEntityFilingRecords(
  header: readonly string[],
  records: readonly (readonly string[])[],
  today: string,
): NjParsedFilingsCsv {
  const dropped: Record<string, number> = {};
  const col = makeColLookup(header);

  const iEntityId = col(['ENTITY_S', 'ENTITY_ID', 'ENTITYID', 'FILER_ID']);
  const iName = col(['ENTITY_NAME', 'ENTITYNAME', 'CANDIDATE_NAME', 'CANDIDATENAME', 'NAME']);
  const iOffice = col(['OFFICE', 'OFFICE_DESC', 'OFFICEDESC', 'OFFICE_SOUGHT']);
  const iPlace = col(['LOCATION', 'PLACE', 'JURISDICTION', 'MUNICIPALITY', 'COUNTY']);
  const iYear = col(['ELECTION_YEAR', 'ELECTIONYEAR', 'YEAR']);
  const iElecType = col(['ELECTION_TYPE', 'ELECTIONTYPE', 'ELECTION']);
  const iForm = col(['FORM', 'FORM_TYPE', 'FORMTYPE', 'REPORT_TYPE', 'FILING_TYPE']);
  const iPeriod = col(['PERIOD', 'FILING_PERIOD', 'REPORT_PERIOD', 'REPORT_NAME', 'FILINGPERIOD']);
  const iAmend = col(['AMENDMENT_NUMBER', 'AMENDMENTNO', 'AMENDMENT', 'AMEND_NO', 'AMEND_NUM']);
  const iDate = col(['DATE_RECEIVED', 'DATERECEIVED', 'FILED_DATE', 'FILEDDATE', 'DATE_FILED']);
  const iReceived = col(['RECEIVED_AMT', 'RECEIVEDAMT', 'TOTAL_RECEIPTS']);
  const iExpended = col(['EXPENDED_AMT', 'EXPENDEDAMT', 'TOTAL_EXPENDITURES']);
  const iDocId = col(['DOCID', 'DOC_ID', 'DOCUMENT_ID']);

  const bySlot = new Map<string, NjEntityFilingRow>();
  let newestDateReceived: string | null = null;

  for (const record of records) {
    const entityName = cellOf(record, iName);
    const office = cellOf(record, iOffice);
    const form = cellOf(record, iForm);
    const period = cellOf(record, iPeriod);
    const yearRaw = cellOf(record, iYear);
    const dateReceived = parseIsoDate(cellOf(record, iDate), today);

    if (entityName === '' || office === '' || form === '' || !/^\d{4}$/u.test(yearRaw)) {
      bump(dropped, 'row_incomplete');
      continue;
    }
    if (looksPersonal(entityName)) {
      bump(dropped, 'personal_data_rejected');
      continue;
    }
    if (isNjLateNotice(form, period)) {
      bump(dropped, 'late_notice_72_24');
      continue;
    }
    if (dateReceived === null) {
      bump(dropped, 'date_invalid');
      continue;
    }
    if (newestDateReceived === null || dateReceived > newestDateReceived) {
      newestDateReceived = dateReceived;
    }

    const placeRaw = cellOf(record, iPlace);
    const place = placeRaw === '' || looksPersonal(placeRaw) ? null : placeRaw;
    const entityId = cellOf(record, iEntityId);
    const docIdRaw = cellOf(record, iDocId);
    const row: NjEntityFilingRow = {
      entityId: entityId !== '' ? entityId : `${entityName.toUpperCase()}|${office.toUpperCase()}`,
      entityName,
      office,
      place,
      electionYear: Number.parseInt(yearRaw, 10),
      electionType: cellOf(record, iElecType) || 'GENERAL',
      form,
      period,
      amendmentNumber: parseAmendmentNumber(cellOf(record, iAmend)),
      dateReceived,
      receivedCents: parseMoneyCents(cellOf(record, iReceived)),
      expendedCents: parseMoneyCents(cellOf(record, iExpended)),
      docId: docIdRaw !== '' && /^[A-Za-z0-9_-]{1,40}$/u.test(docIdRaw) ? docIdRaw : null,
    };

    const slot = formSlotKey(row);
    const existing = bySlot.get(slot);
    if (existing === undefined) {
      bySlot.set(slot, row);
    } else {
      bump(dropped, 'superseded_amendment');
      if (newerAmendment(row, existing)) {
        bySlot.set(slot, row);
      }
    }
  }

  const filings = [...bySlot.values()].sort(
    (a, b) =>
      byteOrder(candidacyKeyOf(a), candidacyKeyOf(b)) ||
      byteOrder(a.dateReceived, b.dateReceived) ||
      byteOrder(a.form, b.form),
  );

  // Track candidacies with an R-1 or RQ report, keeping only the newest R-1/RQ (never summing CSV receipts).
  const newestByCandidacy = new Map<string, NjEntityFilingRow>();
  const underLimitCandidates = new Map<string, NjEntityFilingRow>();

  for (const row of filings) {
    const key = candidacyKeyOf(row);
    if (isNjReportForm(row.form)) {
      const prev = newestByCandidacy.get(key);
      if (prev === undefined || newerReport(row, prev)) {
        newestByCandidacy.set(key, row);
      }
      continue;
    }
    if (isNjUnderLimitForm(row.form)) {
      const prev = underLimitCandidates.get(key);
      if (prev === undefined || newerReport(row, prev)) {
        underLimitCandidates.set(key, row);
      }
    }
  }

  // Emit A-1 / A-2 under-limit marks ONLY for candidacies that have no R-1/RQ report.
  const underLimitMarks: StateNoReportRegisterMark[] = [];
  const heldMarks: HeldNoReportMark[] = [];
  for (const [key, row] of underLimitCandidates) {
    if (newestByCandidacy.has(key)) {
      continue;
    }
    const mark: StateNoReportRegisterMark = {
      state: 'NJ',
      kind: 'nj_elec_under_limit',
      filerId: row.entityId,
      candidateName: row.entityName,
      officeText: row.place === null ? row.office : `${row.office} (${row.place})`,
      district: row.place,
      cycle: row.electionYear,
      reason: 'declared_under',
      thresholdCents: null,
      sourceUrl:
        row.docId !== null ? njReportDownloadUrl(row.docId) : `${NJ_BASE}/SearchCandidateReports`,
      markDate: row.dateReceived,
      printedMark: row.form,
      precedence: 'person_register',
    };
    const verdict = validateNoReportMark(mark);
    if (verdict.ok) {
      underLimitMarks.push(verdict.mark);
    } else {
      heldMarks.push(verdict.held);
    }
  }

  return {
    filings,
    newestReports: [...newestByCandidacy.values()].sort((a, b) =>
      byteOrder(candidacyKeyOf(a), candidacyKeyOf(b)),
    ),
    underLimitMarks,
    heldMarks,
    newestDateReceived,
    dropped,
  };
}

/** Streams a CSV body in memory and returns header + trimmed rows. */
export async function readNjFilingCsvStream(
  body: Readable,
): Promise<{ readonly header: string[]; readonly records: string[][] }> {
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    relax_quotes: true,
    relax_column_count: true,
    skip_records_with_error: true,
  });
  body.pipe(parser);
  let header: string[] = [];
  const records: string[][] = [];
  for await (const row of parser as AsyncIterable<string[]>) {
    if (header.length === 0) {
      header = row.map((c) => c.trim());
      continue;
    }
    records.push(row);
  }
  return { header, records };
}

/** Extracts `DOCID` for the newest R-1/RQ filing from a `GetEntityFilingData` JSON response. */
export function parseNjEntityFilingDocId(json: unknown, today: string): string | null {
  const list: Record<string, unknown>[] = [];
  if (Array.isArray(json)) {
    for (const item of json) {
      if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
        list.push(item as Record<string, unknown>);
      }
    }
  } else if (typeof json === 'object' && json !== null && !Array.isArray(json)) {
    const obj = json as Record<string, unknown>;
    const nested = obj['data'] ?? obj['items'] ?? obj['rows'] ?? obj['results'];
    if (Array.isArray(nested)) {
      for (const item of nested) {
        if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
          list.push(item as Record<string, unknown>);
        }
      }
    }
  }

  const asStr = (val: unknown): string =>
    typeof val === 'string'
      ? val
      : typeof val === 'number' && Number.isFinite(val)
        ? String(val)
        : '';

  let best: { docId: string; date: string; amend: number } | null = null;
  for (const item of list) {
    const form = oneSpace(
      asStr(item['FORM'] ?? item['form'] ?? item['FORM_TYPE'] ?? item['reportType']),
    );
    const period = oneSpace(asStr(item['PERIOD'] ?? item['period'] ?? item['FILING_PERIOD']));
    if (isNjLateNotice(form, period) || !isNjReportForm(form)) {
      continue;
    }
    const rawDoc = item['DOCID'] ?? item['docId'] ?? item['DOC_ID'] ?? item['documentId'];
    const docId = asStr(rawDoc).trim();
    if (docId === '' || !/^[A-Za-z0-9_-]{1,40}$/u.test(docId)) {
      continue;
    }
    const date =
      parseIsoDate(
        item['DATE_RECEIVED'] ?? item['dateReceived'] ?? item['FILED_DATE'] ?? '',
        today,
      ) ?? '';
    const amend = parseAmendmentNumber(
      asStr(item['AMENDMENT_NUMBER'] ?? item['amendmentNumber'] ?? item['AMENDMENT']),
    );
    if (
      best === null ||
      date > best.date ||
      (date === best.date && (amend > best.amend || (amend === best.amend && docId > best.docId)))
    ) {
      best = { docId, date, amend };
    }
  }
  return best?.docId ?? null;
}

const MONEY_TOKEN_RE = /\(?-?\s*\$?\s*-?\d{1,3}(?:,\d{3})*(?:\.\d{2})?\)?/gu;

function extractLineMoneyValues(text: string, labelPattern: RegExp): number[] {
  const match = labelPattern.exec(text);
  if (match === null) return [];
  const tail = match[1] ?? '';
  const values: number[] = [];
  for (const token of tail.matchAll(MONEY_TOKEN_RE)) {
    const cents = parseMoneyCents(token[0]);
    if (cents !== null) {
      values.push(cents);
    }
  }
  return values;
}

/**
 * Parses a New Jersey ELEC R-1 / RQ PDF text layer strictly in memory. Reads Total Receipts and
 * Total Expenditures from the cumulative column (the second amount when both period and cumulative
 * columns appear on a line), plus Opening Balance and Closing Balance. Validates four-figure
 * arithmetic (`opening + received - expended === closing`) and holds imbalanced reports.
 */
export function parseNjReportPdfText(
  text: string,
  meta: {
    readonly filerId: string;
    readonly reportId: string;
    readonly reportDate: string;
    readonly sourceUrl: string;
    readonly today: string;
    readonly isAmendment?: boolean;
  },
): NjPdfParseOutcome {
  if (text.trim() === '') {
    return { kind: 'unreadable' };
  }

  const openingVals = extractLineMoneyValues(
    text,
    /(?:opening\s+balance|cash\s+on\s+hand\s+at\s+beginning(?:\s+of\s+period)?|balance\s+on\s+hand\s+at\s+beginning)[^\n\r0-9$-]*([^\n\r]{1,80})/iu,
  );
  const receiptVals = extractLineMoneyValues(
    text,
    /total\s+receipts[^\n\r0-9$-]*([^\n\r]{1,80})/iu,
  );
  const expendVals = extractLineMoneyValues(
    text,
    /total\s+expenditures[^\n\r0-9$-]*([^\n\r]{1,80})/iu,
  );
  const closingVals = extractLineMoneyValues(
    text,
    /(?:closing\s+balance|ending\s+(?:cash\s+)?balance|cash\s+on\s+hand\s+at\s+close(?:\s+of\s+period)?)[^\n\r0-9$-]*([^\n\r]{1,80})/iu,
  );

  if (receiptVals.length === 0 || expendVals.length === 0 || closingVals.length === 0) {
    return { kind: 'unreadable' };
  }

  const openingCents = openingVals[0] ?? null;
  // R-1 prints "This Period" then "Cumulative" on one line: take cumulative for cycle totals.
  const periodReceiptsCents = receiptVals.length >= 2 ? (receiptVals[0] ?? null) : null;
  const cumulativeReceiptsCents = receiptVals[receiptVals.length - 1] ?? 0;
  const periodExpendedCents = expendVals.length >= 2 ? (expendVals[0] ?? null) : null;
  const cumulativeExpendedCents = expendVals[expendVals.length - 1] ?? 0;
  const closingCents = closingVals[closingVals.length - 1] ?? 0;

  const periodMatch =
    /(?:reporting\s+period|period\s+covered|from)[:\s]+(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\s*(?:to|through|-|–)\s*(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/iu.exec(
      text,
    );
  const periodFrom =
    periodMatch?.[1] !== undefined ? parseIsoDate(periodMatch[1], meta.today) : null;
  const periodTo = periodMatch?.[2] !== undefined ? parseIsoDate(periodMatch[2], meta.today) : null;

  const effectivePeriodTo = periodTo ?? meta.reportDate;
  const effectivePeriodFrom =
    periodFrom !== null && periodFrom <= effectivePeriodTo ? periodFrom : effectivePeriodTo;

  const summary: NjPdfSummary = {
    openingCents,
    periodReceiptsCents,
    periodExpendedCents,
    cumulativeReceiptsCents,
    cumulativeExpendedCents,
    closingCents,
    periodFrom: effectivePeriodFrom,
    periodTo: effectivePeriodTo,
    filedDate: meta.reportDate,
  };

  // When both period and cumulative columns appear, verify the period cash equation:
  // opening + periodReceipts - periodExpended === closing. Otherwise verify cumulative equation.
  if (openingCents !== null && periodReceiptsCents !== null && periodExpendedCents !== null) {
    const periodExpected = openingCents + periodReceiptsCents - periodExpendedCents;
    if (periodExpected !== closingCents) {
      const heldReport: StateFiledReport = {
        filerId: meta.filerId,
        reportId: meta.reportId,
        ...(meta.isAmendment === undefined ? {} : { isAmendment: meta.isAmendment }),
        periodFrom: effectivePeriodFrom,
        periodTo: effectivePeriodTo,
        reportDate: meta.reportDate,
        openingCashCents: openingCents,
        raisedCents: cumulativeReceiptsCents,
        spentCents: cumulativeExpendedCents,
        closingCashCents: closingCents,
        loansIncludedInRaised: true,
        carryForwardIncludedInRaised: false,
        sourceUrl: meta.sourceUrl,
      };
      return {
        kind: 'held',
        summary,
        held: {
          report: heldReport,
          reason: 'imbalanced_four_figures',
          expectedClosingCents: periodExpected,
          actualClosingCents: closingCents,
          diffCents: closingCents - periodExpected,
        },
      };
    }
  }

  const report: StateFiledReport = {
    filerId: meta.filerId,
    reportId: meta.reportId,
    ...(meta.isAmendment === undefined ? {} : { isAmendment: meta.isAmendment }),
    periodFrom: effectivePeriodFrom,
    periodTo: effectivePeriodTo,
    reportDate: meta.reportDate,
    openingCashCents: periodReceiptsCents !== null ? null : openingCents,
    raisedCents: cumulativeReceiptsCents,
    spentCents: cumulativeExpendedCents,
    closingCashCents: closingCents,
    loansIncludedInRaised: true,
    carryForwardIncludedInRaised: false,
    sourceUrl: meta.sourceUrl,
  };

  const verdict = checkFiledReportBalance(report);
  if (!verdict.ok) {
    return { kind: 'held', held: verdict.held, summary };
  }
  return { kind: 'report', report, summary };
}

/**
 * Streams NJ ELEC `VWEntityFiling/DownlodDataCSV` downloads across all requested office codes
 * and election years, deduplicates highest amendments, captures A-1/A-2 under-limit marks, and
 * optionally downloads + parses the newest R-1/RQ PDFs for linked entities.
 */
export async function readNjElecFilings(
  ctx: RunContext,
  opts: {
    readonly years?: readonly number[];
    readonly officeCodes?: readonly string[];
    readonly fetchPdfsForEntityIds?: ReadonlySet<string>;
  } = {},
): Promise<{
  readonly filings: readonly NjEntityFilingRow[];
  readonly newestReports: readonly NjEntityFilingRow[];
  readonly reports: readonly StateFiledReport[];
  readonly held: readonly HeldFiledReport[];
  readonly underLimitMarks: readonly StateNoReportRegisterMark[];
  readonly heldMarks: readonly HeldNoReportMark[];
  readonly newestDateReceived: string | null;
  readonly dropped: Record<string, number>;
}> {
  const years = opts.years ?? NJ_DEFAULT_FILING_YEARS;
  const officeCodes = opts.officeCodes ?? NJ_ALL_OFFICE_CODES;
  const allHeader: string[] = [];
  const allRecords: string[][] = [];

  for (const year of years) {
    for (const officeCode of officeCodes) {
      const formBody = `NONPACOnly=true&OfficeCodes=${encodeURIComponent(officeCode)}&ElectionYears=${String(year)}`;
      const urlBytes = await streamRequestBuffer(ctx.fetcher, {
        url: NJ_FILING_CSV_URL,
        class: 'dataset',
        state: 'NJ',
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new TextEncoder().encode(formBody),
      });
      if (urlBytes === null) continue;
      let parsedUrl: unknown;
      try {
        parsedUrl = JSON.parse(urlBytes.toString('utf8'));
      } catch {
        continue;
      }
      if (typeof parsedUrl !== 'string') continue;
      let csvUrl: URL;
      try {
        csvUrl = new URL(parsedUrl);
      } catch {
        continue;
      }
      if (csvUrl.protocol !== 'https:' || csvUrl.hostname !== NJ_FILING_FILE_HOST) {
        continue;
      }
      await ctx.fetcher.stream(
        { url: csvUrl.toString(), class: 'dataset', state: 'NJ' },
        async (body) => {
          const parsed = await readNjFilingCsvStream(body);
          if (parsed.header.length > 0) {
            if (allHeader.length === 0) {
              allHeader.push(...parsed.header);
              allRecords.push(...parsed.records);
            } else {
              // Map rows by column name in case column order varies across downloads.
              const colIdx = new Map(parsed.header.map((h, i) => [h.toUpperCase(), i]));
              for (const rec of parsed.records) {
                allRecords.push(
                  allHeader.map((h) => {
                    const idx = colIdx.get(h.toUpperCase());
                    return idx === undefined ? '' : (rec[idx] ?? '');
                  }),
                );
              }
            }
          }
          return 'done';
        },
      );
    }
  }

  const parsedCsv =
    allHeader.length === 0
      ? {
          filings: [] as NjEntityFilingRow[],
          newestReports: [] as NjEntityFilingRow[],
          underLimitMarks: [] as StateNoReportRegisterMark[],
          heldMarks: [] as HeldNoReportMark[],
          newestDateReceived: null,
          dropped: {} as Record<string, number>,
        }
      : parseNjEntityFilingRecords(allHeader, allRecords, ctx.today);

  const rawReports: StateFiledReport[] = [];
  const preHeld: HeldFiledReport[] = [];

  for (const filing of parsedCsv.newestReports) {
    if (
      opts.fetchPdfsForEntityIds !== undefined &&
      !opts.fetchPdfsForEntityIds.has(filing.entityId)
    ) {
      continue;
    }
    let docId = filing.docId;
    if (docId === null) {
      const entityDataBytes = await streamRequestBuffer(ctx.fetcher, {
        url: NJ_ENTITY_FILING_DATA_URL,
        class: 'api',
        state: 'NJ',
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new TextEncoder().encode(
          `EntityID=${encodeURIComponent(filing.entityId)}&ElectionYear=${String(filing.electionYear)}`,
        ),
      });
      if (entityDataBytes !== null) {
        try {
          docId = parseNjEntityFilingDocId(
            JSON.parse(entityDataBytes.toString('utf8')) as unknown,
            ctx.today,
          );
        } catch {
          docId = null;
        }
      }
    }
    if (docId === null) continue;
    const pdfUrl = njReportDownloadUrl(docId);
    const pdfBytes = await streamRequestBuffer(ctx.fetcher, {
      url: pdfUrl,
      class: 'dataset',
      state: 'NJ',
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
    const outcome = parseNjReportPdfText(pdfText, {
      filerId: filing.entityId,
      reportId: docId,
      reportDate: filing.dateReceived,
      sourceUrl: pdfUrl,
      today: ctx.today,
      isAmendment: filing.amendmentNumber > 0,
    });
    if (outcome.kind === 'report') {
      rawReports.push(outcome.report);
    } else if (outcome.kind === 'held') {
      preHeld.push(outcome.held);
    }
  }

  const validated = validateFiledReports(rawReports);
  return {
    filings: parsedCsv.filings,
    newestReports: parsedCsv.newestReports,
    reports: validated.valid,
    held: [...preHeld, ...validated.held],
    underLimitMarks: parsedCsv.underLimitMarks,
    heldMarks: parsedCsv.heldMarks,
    newestDateReceived: parsedCsv.newestDateReceived,
    dropped: parsedCsv.dropped,
  };
}
