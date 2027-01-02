// California FPPC Form 460 summary & cash-on-hand reader shared by San Francisco and Oakland.
//
// - San Francisco (`data.sf.gov/resource/9ggq-m8hp.json`, joined to candidate names in `4c8t-ngau`
//   on `filer_nid`): one row per filed Form 460 (`form_type='FPPC460'`, `filer_type='Candidate or
//   Officeholder'`). Reads `line_5_col_b` (YTD raised, including in-kind), `line_11_col_b` (YTD
//   spent), `line_16_col_a` (ending cash, cash only), and checks `line_12 + line_13 + line_14 -
//   line_15 === line_16`. Keeps newest `filing_date` (`FiledAmendment` replaces `FiledOriginal`)
//   per `(filer_nid, start_date, end_date)`, then newest `end_date`.
// - Oakland (`data.oaklandca.gov/resource/rsxe-vvuw.json`): one row per line item of Form 460
//   (`form_type='F460'`, `committee_type='CTL'`, excluding `RCP` and `BMC`). Key `(filer_id,
//   from_date, thru_date)` keeps highest numeric `report_num` (amendments replace earlier). Pivots
//   lines 5 (`amount_b`), 11 (`amount_b`), and 12–16 (`amount_a`) into the shared Form 460
//   validator & summary builder. Because Oakland leaves office fields empty on all rows, supports
//   an explicit manual committee-name-to-holder map.
//
// Rules enforced:
// - Column B starts new each 1 January: every summary explicitly names `calendarYear`.
// - Never selects or retains city, ZIP code, street address, phone, or email.
// - Holds any form whose cash check (`12 + 13 + 14 - 15 === 16`) fails.
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import type { HeldFiledReport, StateFiledReport } from '../../money/state/types.ts';
import {
  byteOrder,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  streamRequestBuffer,
} from '../finance/common.ts';
import { SF_CANDIDATE_FILER_TYPE, SF_FILERS, SF_SUMMARY, sfLocalOfficeOf } from './ca-sfethics.ts';

export const SF_F460_SUMMARY_URL = SF_SUMMARY;
export const SF_F460_FILERS_URL = SF_FILERS;
export const SF_F460_DEFAULT_SINCE = '2025-01-01';

export const OAKLAND_F460_SUMMARY_URL = 'https://data.oaklandca.gov/resource/rsxe-vvuw.json';
export const OAKLAND_F460_DEFAULT_SINCE = '2024-07-01';
export const OAKLAND_CANDIDATE_COMMITTEE_TYPE = 'CTL';

/** Non-PII Form 460 summary columns selected from San Francisco's `9ggq-m8hp` (no city or zip). */
export const SF_F460_SELECT = [
  'filing_id_number',
  'filing_date',
  'filing_type',
  'start_date',
  'end_date',
  'filer_nid',
  'filer_name',
  'filer_type',
  'form_type',
  'line_5_col_b',
  'line_11_col_b',
  'line_12_col_a',
  'line_13_col_a',
  'line_14_col_a',
  'line_15_col_a',
  'line_16_col_a',
] as const;

/** Non-PII Form 460 line columns selected from Oakland's `rsxe-vvuw` (no city or zip). */
export const OAKLAND_F460_SELECT = [
  'filer_id',
  'filer_naml',
  'committee_type',
  'form_type',
  'report_num',
  'from_date',
  'thru_date',
  'rpt_date',
  'line_item',
  'amount_a',
  'amount_b',
] as const;

export type F460RawForm = {
  readonly scope: 'CA-SF' | 'CA-OAK';
  readonly filerId: string;
  readonly filerName: string;
  readonly candidateName: string | null;
  readonly officeTypeId: string | null;
  readonly jurisdictionName: string | null;
  readonly district: string | null;
  readonly reportId: string;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly filingDate: string;
  readonly isAmendment: boolean;
  /** Calendar-year-to-date receipts (Form 460 line 5 col B, includes in-kind). */
  readonly line5ColBCents: number;
  /** Calendar-year-to-date expenditures (Form 460 line 11 col B). */
  readonly line11ColBCents: number;
  /** Beginning cash balance (Form 460 line 12 col A). */
  readonly line12ColACents: number;
  /** Cash receipts this period (Form 460 line 13 col A). */
  readonly line13ColACents: number;
  /** Miscellaneous cash increases (Form 460 line 14 col A). */
  readonly line14ColACents: number;
  /** Cash payments this period (Form 460 line 15 col A). */
  readonly line15ColACents: number;
  /** Ending cash balance (Form 460 line 16 col A, cash only). */
  readonly line16ColACents: number;
  readonly sourceUrl: string;
};

export type F460CandidateSummary = {
  readonly scope: 'CA-SF' | 'CA-OAK';
  readonly filerId: string;
  readonly filerName: string;
  readonly candidateName: string | null;
  readonly officeTypeId: string | null;
  readonly jurisdictionName: string | null;
  readonly district: string | null;
  /** Named calendar year for Column B year-to-date raised and spent (resets every 1 January). */
  readonly calendarYear: number;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly filingDate: string;
  readonly reportId: string;
  /** Calendar-year-to-date raised (`line_5_col_b`; includes in-kind). */
  readonly raisedYtdCents: number;
  /** Calendar-year-to-date spent (`line_11_col_b`). */
  readonly spentYtdCents: number;
  /** Ending cash balance (`line_16_col_a`; strictly cash, excludes in-kind). */
  readonly cashOnHandCents: number;
  readonly inKindIncludedInRaised: true;
  readonly inKindIncludedInCash: false;
  readonly report: StateFiledReport;
  readonly awaitingManualOfficeMatch: boolean;
};

export type F460ParseResult = {
  /** Newest valid Form 460 summary per filer (newest `periodTo`). */
  readonly latestByFiler: readonly F460CandidateSummary[];
  /** Every valid non-superseded Form 460 period summary. */
  readonly allValid: readonly F460CandidateSummary[];
  readonly held: readonly HeldFiledReport[];
  readonly superseded: number;
  readonly dropped: Record<string, number>;
  readonly newestFilingDate: string | null;
};

export type OaklandCommitteeMatch = {
  readonly candidateName: string;
  readonly officeTypeId: string;
  readonly jurisdictionName: string;
  readonly district: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(row: Record<string, unknown>, key: string): string {
  const val = row[key];
  if (typeof val === 'string') return oneSpace(val);
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return '';
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

/**
 * Shared FPPC Form 460 cash-summary validator used by both San Francisco and Oakland.
 * Checks `line_12 + line_13 + line_14 - line_15 === line_16` (exact cents) and rejects negative
 * YTD spent or invalid periods. Explicitly names `calendarYear` for Column B figures.
 */
export function validateF460CashSummary(
  form: F460RawForm,
):
  | { readonly ok: true; readonly summary: F460CandidateSummary }
  | { readonly ok: false; readonly held: HeldFiledReport } {
  const calendarYear = Number.parseInt(form.periodTo.slice(0, 4), 10);
  const expectedClosing =
    form.line12ColACents + form.line13ColACents + form.line14ColACents - form.line15ColACents;

  const baseReport: StateFiledReport = {
    filerId: form.filerId,
    reportId: form.reportId,
    isAmendment: form.isAmendment,
    reportName: `Form 460 (${String(calendarYear)} YTD)`,
    periodFrom: form.periodFrom,
    periodTo: form.periodTo,
    reportDate: form.filingDate,
    openingCashCents: form.line12ColACents,
    raisedCents: form.line5ColBCents,
    spentCents: form.line11ColBCents,
    closingCashCents: form.line16ColACents,
    loansIncludedInRaised: true,
    carryForwardIncludedInRaised: false,
    sourceUrl: form.sourceUrl,
  };

  if (form.periodFrom > form.periodTo) {
    return {
      ok: false,
      held: {
        report: baseReport,
        reason: 'invalid_period',
        expectedClosingCents: expectedClosing,
        actualClosingCents: form.line16ColACents,
        diffCents: form.line16ColACents - expectedClosing,
      },
    };
  }
  if (form.line11ColBCents < 0) {
    return {
      ok: false,
      held: {
        report: baseReport,
        reason: 'negative_spent',
        expectedClosingCents: expectedClosing,
        actualClosingCents: form.line16ColACents,
        diffCents: form.line16ColACents - expectedClosing,
      },
    };
  }
  if (expectedClosing !== form.line16ColACents) {
    return {
      ok: false,
      held: {
        report: baseReport,
        reason: 'imbalanced_four_figures',
        expectedClosingCents: expectedClosing,
        actualClosingCents: form.line16ColACents,
        diffCents: form.line16ColACents - expectedClosing,
      },
    };
  }

  return {
    ok: true,
    summary: {
      scope: form.scope,
      filerId: form.filerId,
      filerName: form.filerName,
      candidateName: form.candidateName,
      officeTypeId: form.officeTypeId,
      jurisdictionName: form.jurisdictionName,
      district: form.district,
      calendarYear,
      periodFrom: form.periodFrom,
      periodTo: form.periodTo,
      filingDate: form.filingDate,
      reportId: form.reportId,
      raisedYtdCents: form.line5ColBCents,
      spentYtdCents: form.line11ColBCents,
      cashOnHandCents: form.line16ColACents,
      inKindIncludedInRaised: true,
      inKindIncludedInCash: false,
      report: baseReport,
      awaitingManualOfficeMatch: form.officeTypeId === null,
    },
  };
}

function finalizeF460Forms(
  forms: readonly F460RawForm[],
  superseded: number,
  dropped: Record<string, number>,
): F460ParseResult {
  const allValid: F460CandidateSummary[] = [];
  const held: HeldFiledReport[] = [];
  let newestFilingDate: string | null = null;

  for (const form of forms) {
    if (newestFilingDate === null || form.filingDate > newestFilingDate) {
      newestFilingDate = form.filingDate;
    }
    const verdict = validateF460CashSummary(form);
    if (verdict.ok) {
      allValid.push(verdict.summary);
    } else {
      held.push(verdict.held);
    }
  }

  // Pick newest period end date per filer (tie-breaking on filingDate, then reportId).
  const latestMap = new Map<string, F460CandidateSummary>();
  for (const summary of allValid) {
    const existing = latestMap.get(summary.filerId);
    if (existing === undefined) {
      latestMap.set(summary.filerId, summary);
      continue;
    }
    const cmp =
      byteOrder(summary.periodTo, existing.periodTo) ||
      byteOrder(summary.filingDate, existing.filingDate) ||
      byteOrder(summary.reportId, existing.reportId);
    if (cmp > 0) {
      latestMap.set(summary.filerId, summary);
    }
  }

  allValid.sort(
    (a, b) =>
      byteOrder(a.filerId, b.filerId) ||
      byteOrder(a.periodTo, b.periodTo) ||
      byteOrder(a.reportId, b.reportId),
  );
  const latestByFiler = [...latestMap.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));

  return {
    latestByFiler,
    allValid,
    held,
    superseded,
    dropped,
    newestFilingDate,
  };
}

// ---------------------------------------------------------------------------------------------
// San Francisco (`9ggq-m8hp` + `4c8t-ngau`)

/**
 * Parses San Francisco Form 460 summary rows (`9ggq-m8hp`) joined to `4c8t-ngau` candidate names
 * on `filer_nid`. Keeps `FiledAmendment` over `FiledOriginal` / newest `filing_date` per
 * `(filer_nid, start_date, end_date)`, checks `12 + 13 + 14 - 15 === 16`, names `calendarYear`,
 * and drops city/zip/contact PII.
 */
export function parseSfF460SummaryRows(input: {
  readonly summaryRows: readonly unknown[];
  readonly filerRows?: readonly unknown[];
  readonly sinceDate?: string;
  readonly today: string;
}): F460ParseResult {
  const sinceDate = input.sinceDate ?? SF_F460_DEFAULT_SINCE;
  const dropped: Record<string, number> = {};

  const candidateByNid = new Map<string, { candidateName: string; filerName: string }>();
  for (const raw of input.filerRows ?? []) {
    const row = asRecord(raw);
    if (row === null) continue;
    const nid = str(row, 'filer_nid');
    const candidateName = str(row, 'candidate_name');
    const filerName = str(row, 'filer_name');
    if (nid === '' || candidateName === '' || looksPersonal(candidateName)) continue;
    candidateByNid.set(nid, { candidateName, filerName });
  }

  type SfCandidateForm = F460RawForm & { readonly filingType: string };
  const bySlot = new Map<string, SfCandidateForm>();
  let superseded = 0;

  for (const raw of input.summaryRows) {
    const row = asRecord(raw);
    if (row === null) {
      bump(dropped, 'row_invalid');
      continue;
    }
    const formType = str(row, 'form_type').toUpperCase();
    if (formType !== 'FPPC460') {
      bump(dropped, 'form_not_460');
      continue;
    }
    const filerType = str(row, 'filer_type');
    if (filerType !== SF_CANDIDATE_FILER_TYPE) {
      bump(dropped, 'filer_not_candidate');
      continue;
    }
    const filerId = str(row, 'filer_nid');
    const reportId = str(row, 'filing_id_number');
    const periodFrom = parseIsoDate(str(row, 'start_date'), input.today);
    const periodTo = parseIsoDate(str(row, 'end_date'), input.today);
    const filingDate = parseIsoDate(str(row, 'filing_date'), input.today);
    if (
      filerId === '' ||
      reportId === '' ||
      periodFrom === null ||
      periodTo === null ||
      filingDate === null
    ) {
      bump(dropped, 'row_incomplete');
      continue;
    }
    if (periodTo < sinceDate) {
      bump(dropped, 'before_since_date');
      continue;
    }

    const line5 = parseMoneyCents(row['line_5_col_b']);
    const line11 = parseMoneyCents(row['line_11_col_b']);
    const line12 = parseMoneyCents(row['line_12_col_a']);
    const line13 = parseMoneyCents(row['line_13_col_a']);
    const line14 = parseMoneyCents(row['line_14_col_a']);
    const line15 = parseMoneyCents(row['line_15_col_a']);
    const line16 = parseMoneyCents(row['line_16_col_a']);
    if (
      line5 === null ||
      line11 === null ||
      line12 === null ||
      line13 === null ||
      line14 === null ||
      line15 === null ||
      line16 === null
    ) {
      bump(dropped, 'amounts_missing');
      continue;
    }

    const directory = candidateByNid.get(filerId);
    const filerName = str(row, 'filer_name') || directory?.filerName || '';
    if (filerName === '' || looksPersonal(filerName)) {
      bump(dropped, 'personal_data_rejected');
      continue;
    }
    const office = sfLocalOfficeOf(filerName);
    const filingType = str(row, 'filing_type');
    const isAmendment = /amend/iu.test(filingType);

    const form: SfCandidateForm = {
      scope: 'CA-SF',
      filerId,
      filerName,
      candidateName: directory?.candidateName ?? null,
      officeTypeId: office?.officeTypeId ?? null,
      jurisdictionName: office?.jurisdictionName ?? null,
      district: office?.district ?? null,
      reportId,
      periodFrom,
      periodTo,
      filingDate,
      isAmendment,
      filingType,
      line5ColBCents: line5,
      line11ColBCents: line11,
      line12ColACents: line12,
      line13ColACents: line13,
      line14ColACents: line14,
      line15ColACents: line15,
      line16ColACents: line16,
      sourceUrl: SF_F460_SUMMARY_URL,
    };

    const slot = `${filerId}\u0000${periodFrom}\u0000${periodTo}`;
    const existing = bySlot.get(slot);
    if (existing === undefined) {
      bySlot.set(slot, form);
    } else {
      superseded += 1;
      const newer =
        form.filingDate !== existing.filingDate
          ? form.filingDate > existing.filingDate
          : form.isAmendment !== existing.isAmendment
            ? form.isAmendment
            : form.reportId.length !== existing.reportId.length
              ? form.reportId.length > existing.reportId.length
              : byteOrder(form.reportId, existing.reportId) > 0;
      if (newer) {
        bySlot.set(slot, form);
      }
    }
  }

  return finalizeF460Forms([...bySlot.values()], superseded, dropped);
}

// ---------------------------------------------------------------------------------------------
// Oakland (`rsxe-vvuw`, reusing San Francisco's Form 460 validator & summary builder)

/** Normalizes an Oakland committee name for deterministic manual-match lookup. */
export function oaklandCommitteeKey(name: string): string {
  return oneSpace(name).toUpperCase();
}

/**
 * Parses Oakland Form 460 line-item rows (`rsxe-vvuw`) by pivoting lines 5, 11, and 12–16 per
 * `(filer_id, from_date, thru_date, report_num)`, keeping only `committee_type === 'CTL'`
 * (excluding `RCP` and `BMC`) and keeping the highest numeric `report_num` per period. Reuses
 * San Francisco's shared Form 460 cash validator and summary builder.
 */
export function parseOaklandF460Rows(input: {
  readonly rows: readonly unknown[];
  readonly committeeMatches?: ReadonlyMap<string, OaklandCommitteeMatch>;
  readonly sinceDate?: string;
  readonly today: string;
}): F460ParseResult {
  const sinceDate = input.sinceDate ?? OAKLAND_F460_DEFAULT_SINCE;
  const dropped: Record<string, number> = {};

  type LineBucket = {
    readonly filerId: string;
    readonly filerName: string;
    readonly fromDate: string;
    readonly thruDate: string;
    readonly filingDate: string;
    readonly reportNum: number;
    readonly linesA: Map<string, number>;
    readonly linesB: Map<string, number>;
  };

  // Group line rows by (filer_id, from_date, thru_date, report_num).
  const byReport = new Map<string, LineBucket>();
  for (const raw of input.rows) {
    const row = asRecord(raw);
    if (row === null) {
      bump(dropped, 'row_invalid');
      continue;
    }
    const formType = str(row, 'form_type').toUpperCase();
    if (formType !== 'F460' && formType !== 'FPPC460') {
      bump(dropped, 'form_not_460');
      continue;
    }
    const committeeType = str(row, 'committee_type').toUpperCase();
    if (committeeType !== OAKLAND_CANDIDATE_COMMITTEE_TYPE) {
      bump(
        dropped,
        committeeType === ''
          ? 'committee_type_missing'
          : `committee_type_${committeeType.toLowerCase()}`,
      );
      continue;
    }
    const filerId = str(row, 'filer_id');
    const filerName = str(row, 'filer_naml') || str(row, 'filer_name');
    const fromDate = parseIsoDate(str(row, 'from_date'), input.today);
    const thruDate = parseIsoDate(str(row, 'thru_date'), input.today);
    const rptDate = parseIsoDate(str(row, 'rpt_date'), input.today) ?? thruDate;
    const reportNumRaw = str(row, 'report_num');
    const reportNum = /^\d+$/u.test(reportNumRaw) ? Number.parseInt(reportNumRaw, 10) : 0;
    const lineItem = str(row, 'line_item').replace(/^0+(?=\d)/u, '');

    if (
      filerId === '' ||
      filerName === '' ||
      fromDate === null ||
      thruDate === null ||
      rptDate === null ||
      lineItem === ''
    ) {
      bump(dropped, 'row_incomplete');
      continue;
    }
    if (looksPersonal(filerName)) {
      bump(dropped, 'personal_data_rejected');
      continue;
    }
    if (thruDate < sinceDate) {
      bump(dropped, 'before_since_date');
      continue;
    }

    const reportKey = `${filerId}\u0000${fromDate}\u0000${thruDate}\u0000${String(reportNum)}`;
    let bucket = byReport.get(reportKey);
    if (bucket === undefined) {
      bucket = {
        filerId,
        filerName,
        fromDate,
        thruDate,
        filingDate: rptDate,
        reportNum,
        linesA: new Map(),
        linesB: new Map(),
      };
      byReport.set(reportKey, bucket);
    }
    const amountA = parseMoneyCents(row['amount_a']);
    const amountB = parseMoneyCents(row['amount_b']);
    if (amountA !== null) bucket.linesA.set(lineItem, amountA);
    if (amountB !== null) bucket.linesB.set(lineItem, amountB);
  }

  // Per (filer_id, from_date, thru_date), keep ONLY the highest report_num (amendments replace).
  const byPeriod = new Map<string, LineBucket>();
  let superseded = 0;
  for (const bucket of byReport.values()) {
    const periodKey = `${bucket.filerId}\u0000${bucket.fromDate}\u0000${bucket.thruDate}`;
    const existing = byPeriod.get(periodKey);
    if (existing === undefined) {
      byPeriod.set(periodKey, bucket);
    } else {
      superseded += 1;
      if (
        bucket.reportNum > existing.reportNum ||
        (bucket.reportNum === existing.reportNum && bucket.filingDate > existing.filingDate)
      ) {
        byPeriod.set(periodKey, bucket);
      }
    }
  }

  const forms: F460RawForm[] = [];
  for (const bucket of byPeriod.values()) {
    const line5 = bucket.linesB.get('5');
    const line11 = bucket.linesB.get('11');
    const line12 = bucket.linesA.get('12');
    const line13 = bucket.linesA.get('13');
    const line14 = bucket.linesA.get('14') ?? 0;
    const line15 = bucket.linesA.get('15');
    const line16 = bucket.linesA.get('16');
    if (
      line5 === undefined ||
      line11 === undefined ||
      line12 === undefined ||
      line13 === undefined ||
      line15 === undefined ||
      line16 === undefined
    ) {
      bump(dropped, 'amounts_missing');
      continue;
    }

    const match =
      input.committeeMatches?.get(oaklandCommitteeKey(bucket.filerName)) ??
      input.committeeMatches?.get(bucket.filerId) ??
      null;

    forms.push({
      scope: 'CA-OAK',
      filerId: bucket.filerId,
      filerName: bucket.filerName,
      candidateName: match?.candidateName ?? null,
      officeTypeId: match?.officeTypeId ?? null,
      jurisdictionName: match?.jurisdictionName ?? null,
      district: match?.district ?? null,
      reportId: `${bucket.filerId}:${bucket.fromDate}:${bucket.thruDate}:r${String(bucket.reportNum)}`,
      periodFrom: bucket.fromDate,
      periodTo: bucket.thruDate,
      filingDate: bucket.filingDate,
      isAmendment: bucket.reportNum > 0,
      line5ColBCents: line5,
      line11ColBCents: line11,
      line12ColACents: line12,
      line13ColACents: line13,
      line14ColACents: line14,
      line15ColACents: line15,
      line16ColACents: line16,
      sourceUrl: OAKLAND_F460_SUMMARY_URL,
    });
  }

  return finalizeF460Forms(forms, superseded, dropped);
}

async function fetchSocrataAll(
  ctx: RunContext,
  baseUrl: string,
  params: Readonly<Record<string, string>>,
  pageSize = 50_000,
): Promise<unknown[] | null> {
  const out: unknown[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const query = new URLSearchParams({
      ...params,
      $limit: String(pageSize),
      $offset: String(offset),
    }).toString();
    const bytes = await streamRequestBuffer(ctx.fetcher, {
      url: `${baseUrl}?${query}`,
      class: 'api',
      method: 'GET',
      state: 'CA',
      headers: { accept: 'application/json' },
    });
    if (bytes === null) {
      return offset === 0 ? null : out;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      return offset === 0 ? null : out;
    }
    if (!Array.isArray(parsed)) {
      return offset === 0 ? null : out;
    }
    const items: readonly unknown[] = parsed;
    for (const item of items) {
      out.push(item);
    }
    if (items.length < pageSize) break;
  }
  return out;
}

/** Fetches and parses San Francisco Form 460 cash & YTD summaries (`9ggq-m8hp` + `4c8t-ngau`). */
export async function readSfF460Summaries(
  ctx: RunContext,
  opts: { readonly sinceDate?: string } = {},
): Promise<F460ParseResult | null> {
  const sinceDate = opts.sinceDate ?? SF_F460_DEFAULT_SINCE;
  const [summaryRows, filerRows] = await Promise.all([
    fetchSocrataAll(ctx, SF_F460_SUMMARY_URL, {
      $select: SF_F460_SELECT.join(','),
      $where: `end_date>='${sinceDate}T00:00:00.000' AND form_type='FPPC460' AND filer_type='${SF_CANDIDATE_FILER_TYPE}'`,
      $order: 'filer_nid,end_date,filing_date,filing_id_number',
    }),
    fetchSocrataAll(ctx, SF_F460_FILERS_URL, {
      $select: 'filer_nid,filer_name,candidate_name',
      $where: `filer_type='${SF_CANDIDATE_FILER_TYPE}'`,
      $order: 'filer_nid',
    }),
  ]);
  if (summaryRows === null) return null;
  return parseSfF460SummaryRows({
    summaryRows,
    filerRows: filerRows ?? [],
    sinceDate,
    today: ctx.today,
  });
}

/** Fetches and parses Oakland Form 460 cash & YTD summaries (`rsxe-vvuw`). */
export async function readOaklandF460Summaries(
  ctx: RunContext,
  opts: {
    readonly sinceDate?: string;
    readonly committeeMatches?: ReadonlyMap<string, OaklandCommitteeMatch>;
  } = {},
): Promise<F460ParseResult | null> {
  const sinceDate = opts.sinceDate ?? OAKLAND_F460_DEFAULT_SINCE;
  const rows = await fetchSocrataAll(ctx, OAKLAND_F460_SUMMARY_URL, {
    $select: OAKLAND_F460_SELECT.join(','),
    $where: `form_type='F460' AND thru_date>='${sinceDate}T00:00:00.000' AND committee_type='${OAKLAND_CANDIDATE_COMMITTEE_TYPE}'`,
    $order: 'filer_id,thru_date,report_num,line_item',
  });
  if (rows === null) return null;
  return parseOaklandF460Rows({
    rows,
    ...(opts.committeeMatches === undefined ? {} : { committeeMatches: opts.committeeMatches }),
    sinceDate,
    today: ctx.today,
  });
}
