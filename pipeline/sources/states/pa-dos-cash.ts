// Pennsylvania Department of State yearly campaign finance archive closing-cash verifier.
// Computes closing cash for each report from the yearly archive's four tables joined on
// `CampaignfinanceID`:
//
//   Closing = BEGINNING
//           + MONETARY (unitemized small monetary gifts without a row in contrib — NEVER all receipts!)
//           + monetary rows of contrib (Schedule I Parts A, B, C, D; excluding Schedule II in-kind)
//           + receipt rows (RCPAMT)
//           - expense rows (EXPAMT)
//
// Rules enforced:
// - Takes the last amended report of each `(FILERID, EYEAR, CYCLE)`.
// - Verifies each report's computed closing balance against the next chronological report's
//   `BEGINNING` balance to the cent.
// - Publishes raised, spent, and computed closing cash with the note `"added up from the report
//   rows"` ONLY for a committee/filer whose last computed sum agrees with the next report's
//   opening balance; otherwise emits ONLY the dated opening balance (`opening_balance_only`).
// - Streams yearly zips strictly in memory; never reads or retains personal contact addresses.
import type { Readable } from 'node:stream';
import type { RunContext } from '../../lib/runner.ts';
import type { StateFiledReport } from '../../money/state/types.ts';
import { byteOrder } from '../finance/common.ts';
import {
  PA_DATE_PAIRS,
  PA_ZIP_MAX_BYTES,
  cleanAmount,
  columnsOf,
  memberFile,
  paContribMember,
  paExpenseMember,
  paFilerMember,
  paZipUrl,
  parsePaDate,
  parsePaReport,
  readPaCsv,
  readPaZip,
  reportSlot,
} from './pa-dos.ts';
import type { Columns, CsvCounts, PaReport } from './pa-dos.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';

export const PA_COMPUTED_METHOD_NOTE = 'added up from the report rows';

/** Schedule I monetary sections that enter cash receipts (Schedule II IIF/IIG are in-kind and excluded). */
export const PA_MONETARY_CONTRIB_SECTIONS: ReadonlySet<string> = new Set(['IA', 'IB', 'IC', 'ID']);

/** The other-receipts member of one year's Pennsylvania archive zip. */
export function paReceiptMember(year: number): string {
  return `receipt_${String(year)}.txt`;
}

export type PaFilerRowWithSmallGifts = PaReport & {
  /** Small unitemized monetary gifts from `MONETARY` column (NEVER total receipts!). */
  readonly smallMonetaryCents: number;
  readonly inKindSummaryCents: number;
};

export type PaReportCashComputation = {
  readonly reportId: string;
  readonly filerId: string;
  readonly filerType: string | null;
  readonly name: string | null;
  readonly office: string | null;
  readonly district: string | null;
  readonly year: number;
  readonly cycle: string;
  readonly submitted: string | null;
  readonly openingCents: number;
  readonly smallMonetaryCents: number;
  readonly itemizedMonetaryCents: number;
  readonly otherReceiptsCents: number;
  readonly raisedCents: number;
  readonly spentCents: number;
  readonly computedClosingCents: number;
  readonly verifiedAgainstNextOpening: boolean | null;
  readonly nextReportOpeningCents: number | null;
};

export type PaCommitteeCashSummary =
  | {
      readonly status: 'verified_computed';
      readonly filerId: string;
      readonly filerType: string | null;
      readonly name: string | null;
      readonly office: string | null;
      readonly district: string | null;
      readonly reportId: string;
      readonly reportDate: string;
      readonly openingCashCents: number;
      readonly raisedCents: number;
      readonly spentCents: number;
      readonly closingCashCents: number;
      readonly methodNote: typeof PA_COMPUTED_METHOD_NOTE;
      readonly pairsChecked: number;
      readonly pairsAgreed: number;
      readonly allPairsAgreed: boolean;
      readonly report: StateFiledReport;
    }
  | {
      readonly status: 'opening_balance_only';
      readonly filerId: string;
      readonly filerType: string | null;
      readonly name: string | null;
      readonly office: string | null;
      readonly district: string | null;
      readonly reportId: string;
      readonly reportDate: string | null;
      readonly openingCashCents: number;
      readonly raisedCents: null;
      readonly spentCents: null;
      readonly closingCashCents: null;
      readonly pairsChecked: number;
      readonly pairsAgreed: number;
    };

function centsOf(raw: string): number | null {
  if (raw.trim() === '') return null;
  try {
    return parseCents(cleanAmount(raw));
  } catch (error) {
    if (error instanceof AmountFormatError) return null;
    throw error;
  }
}

function cell(record: readonly string[], idx: number): string {
  return idx < 0 ? '' : (record[idx] ?? '').trim();
}

function idOrder(a: string, b: string): number {
  return a.length - b.length || byteOrder(a, b);
}

function filedAfter(a: PaFilerRowWithSmallGifts, b: PaFilerRowWithSmallGifts): boolean {
  const as = a.submitted ?? '';
  const bs = b.submitted ?? '';
  if (as !== bs) return as > bs;
  if (a.reportId === b.reportId) {
    if (a.amended !== b.amended) return a.amended === true;
    return true;
  }
  return idOrder(a.reportId, b.reportId) > 0;
}

function chronologicalOrder(a: PaFilerRowWithSmallGifts, b: PaFilerRowWithSmallGifts): number {
  if (a.year !== b.year) return a.year - b.year;
  const ac = Number.parseInt(a.cycle, 10);
  const bc = Number.parseInt(b.cycle, 10);
  if (Number.isInteger(ac) && Number.isInteger(bc) && ac !== bc) return ac - bc;
  const as = a.submitted ?? '';
  const bs = b.submitted ?? '';
  if (as !== bs) return byteOrder(as, bs);
  return idOrder(a.reportId, b.reportId);
}

function resolveRecordReportId(record: readonly string[], cols: Columns, filerCol: string): string {
  const idIdx = cols.at('CampaignFinanceID');
  if (idIdx >= 0) {
    return cell(record, idIdx);
  }
  const filerId = cell(record, cols.at(filerCol));
  const year = cell(record, cols.at('EYEAR'));
  const cycle = cell(record, cols.at('CYCLE'));
  return filerId !== '' && year !== '' && cycle !== '' ? `${filerId}-${year}-${cycle}` : '';
}

/** Parses one `filer_YYYY.txt` row including `MONETARY` (small gifts) and `INKIND`. */
export function parsePaFilerCashRow(
  record: readonly string[],
  cols: Columns,
): PaFilerRowWithSmallGifts | null {
  const parsed = parsePaReport(record, cols);
  if (parsed.kind !== 'report') return null;
  const smallMonetaryCents = centsOf(cell(record, cols.at('MONETARY'))) ?? 0;
  const inKindSummaryCents = centsOf(cell(record, cols.at('INKIND'))) ?? 0;
  return {
    ...parsed.report,
    smallMonetaryCents,
    inKindSummaryCents,
  };
}

/** Sums monetary Schedule I contribution amounts per `CampaignFinanceID` (excluding Schedule II in-kind). */
export function sumPaMonetaryContribs(
  records: readonly (readonly string[])[],
  cols: Columns,
): { readonly byReportId: Map<string, number>; readonly maxDateByReportId: Map<string, string> } {
  const byReportId = new Map<string, number>();
  const maxDateByReportId = new Map<string, string>();
  const iSection = cols.at('Section');
  const pairs = PA_DATE_PAIRS.map(([dCol, aCol]) => [cols.at(dCol), cols.at(aCol)] as const);
  for (const record of records) {
    const section = cell(record, iSection).toUpperCase();
    if (!PA_MONETARY_CONTRIB_SECTIONS.has(section)) continue;
    const reportId = resolveRecordReportId(record, cols, 'FilerID');
    if (reportId === '') continue;
    for (const [dIdx, aIdx] of pairs) {
      const amount = centsOf(cell(record, aIdx));
      if (amount !== null && amount !== 0) {
        byReportId.set(reportId, (byReportId.get(reportId) ?? 0) + amount);
      }
      const d = parsePaDate(cell(record, dIdx));
      if (d !== null) {
        const prev = maxDateByReportId.get(reportId);
        if (prev === undefined || d > prev) maxDateByReportId.set(reportId, d);
      }
    }
  }
  return { byReportId, maxDateByReportId };
}

/** Sums other monetary receipts (`RCPAMT`) per `CampaignFinanceID` from `receipt_YYYY.txt`. */
export function sumPaOtherReceipts(
  records: readonly (readonly string[])[],
  cols: Columns,
): { readonly byReportId: Map<string, number>; readonly maxDateByReportId: Map<string, string> } {
  const byReportId = new Map<string, number>();
  const maxDateByReportId = new Map<string, string>();
  const iAmt =
    cols.at('RCPAMT') >= 0
      ? cols.at('RCPAMT')
      : cols.at('RECEIPTAMT') >= 0
        ? cols.at('RECEIPTAMT')
        : cols.at('AMOUNT');
  const iDate = cols.at('RCPDATE') >= 0 ? cols.at('RCPDATE') : cols.at('RECEIPTDATE');
  for (const record of records) {
    const reportId = resolveRecordReportId(record, cols, 'FILERID');
    if (reportId === '') continue;
    const amount = centsOf(cell(record, iAmt));
    if (amount !== null && amount !== 0) {
      byReportId.set(reportId, (byReportId.get(reportId) ?? 0) + amount);
    }
    const d = parsePaDate(cell(record, iDate));
    if (d !== null) {
      const prev = maxDateByReportId.get(reportId);
      if (prev === undefined || d > prev) maxDateByReportId.set(reportId, d);
    }
  }
  return { byReportId, maxDateByReportId };
}

/** Sums expenditure amounts (`EXPAMT`) per `CampaignFinanceID` from `expense_YYYY.txt`. */
export function sumPaExpenses(
  records: readonly (readonly string[])[],
  cols: Columns,
): { readonly byReportId: Map<string, number>; readonly maxDateByReportId: Map<string, string> } {
  const byReportId = new Map<string, number>();
  const maxDateByReportId = new Map<string, string>();
  const iAmt = cols.at('EXPAMT');
  const iDate = cols.at('EXPDATE');
  for (const record of records) {
    const reportId = resolveRecordReportId(record, cols, 'FILERID');
    if (reportId === '') continue;
    const amount = centsOf(cell(record, iAmt));
    if (amount !== null && amount !== 0) {
      byReportId.set(reportId, (byReportId.get(reportId) ?? 0) + amount);
    }
    const d = parsePaDate(cell(record, iDate));
    if (d !== null) {
      const prev = maxDateByReportId.get(reportId);
      if (prev === undefined || d > prev) maxDateByReportId.set(reportId, d);
    }
  }
  return { byReportId, maxDateByReportId };
}

/**
 * Computes Pennsylvania closing balances from the four joined archive tables and checks every
 * report's computed closing balance against the next chronological report's `BEGINNING` balance.
 *
 * - Keeps the last amended report of each `(FILERID, EYEAR, CYCLE)`.
 * - Computes `Closing = BEGINNING + MONETARY (small gifts) + monetary contrib + receipt - EXPAMT`.
 * - Publishes raised, spent, and cash ONLY when a committee's last verified computed closing
 *   agrees with the next report's opening balance; otherwise publishes ONLY the dated opening
 *   balance (`opening_balance_only`).
 */
export function computePaCommitteeCashSummaries(input: {
  readonly filerRows: readonly PaFilerRowWithSmallGifts[];
  readonly monetaryContribsByReportId: ReadonlyMap<string, number>;
  readonly otherReceiptsByReportId: ReadonlyMap<string, number>;
  readonly expensesByReportId: ReadonlyMap<string, number>;
  readonly maxDateByReportId?: ReadonlyMap<string, string>;
  readonly sourceUrl?: string;
}): {
  readonly summaries: readonly PaCommitteeCashSummary[];
  readonly reportComputations: readonly PaReportCashComputation[];
  readonly verifiedCommittees: number;
  readonly openingOnlyCommittees: number;
  readonly totalPairsChecked: number;
  readonly totalPairsAgreed: number;
} {
  // 1. Keep last amended report per (FILERID, EYEAR, CYCLE).
  const latestBySlot = new Map<string, PaFilerRowWithSmallGifts>();
  for (const row of input.filerRows) {
    // Only candidate committees ('2') and personal candidate filers ('1') with an office.
    if (row.filerType !== '1' && row.filerType !== '2') continue;
    const slot = reportSlot(row);
    const existing = latestBySlot.get(slot);
    if (existing === undefined || filedAfter(row, existing)) {
      latestBySlot.set(slot, row);
    }
  }

  // 2. Group deduplicated reports by FILERID and order chronologically.
  const byFiler = new Map<string, PaFilerRowWithSmallGifts[]>();
  for (const row of latestBySlot.values()) {
    const list = byFiler.get(row.filerId) ?? [];
    list.push(row);
    byFiler.set(row.filerId, list);
  }

  const summaries: PaCommitteeCashSummary[] = [];
  const reportComputations: PaReportCashComputation[] = [];
  let verifiedCommittees = 0;
  let openingOnlyCommittees = 0;
  let totalPairsChecked = 0;
  let totalPairsAgreed = 0;

  for (const [filerId, list] of [...byFiler.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    const ordered = [...list].sort(chronologicalOrder);
    // Keep only filers that name an office on at least one active report.
    const latestWithOffice = [...ordered].reverse().find((r) => r.office !== null);
    if (latestWithOffice === undefined) continue;

    const computed: PaReportCashComputation[] = [];
    for (const rep of ordered) {
      if (rep.opening === null) continue;
      const itemizedMonetaryCents = input.monetaryContribsByReportId.get(rep.reportId) ?? 0;
      const otherReceiptsCents = input.otherReceiptsByReportId.get(rep.reportId) ?? 0;
      const spentCents = input.expensesByReportId.get(rep.reportId) ?? 0;
      const raisedCents = rep.smallMonetaryCents + itemizedMonetaryCents + otherReceiptsCents;
      const computedClosingCents = rep.opening + raisedCents - spentCents;
      computed.push({
        reportId: rep.reportId,
        filerId: rep.filerId,
        filerType: rep.filerType ?? null,
        name: rep.name,
        office: rep.office,
        district: rep.district,
        year: rep.year,
        cycle: rep.cycle,
        submitted: rep.submitted,
        openingCents: rep.opening,
        smallMonetaryCents: rep.smallMonetaryCents,
        itemizedMonetaryCents,
        otherReceiptsCents,
        raisedCents,
        spentCents,
        computedClosingCents,
        verifiedAgainstNextOpening: null,
        nextReportOpeningCents: null,
      });
    }

    if (computed.length === 0) continue;

    // 3. Verify every consecutive pair: computed[i].computedClosingCents === computed[i+1].openingCents.
    let pairsChecked = 0;
    let pairsAgreed = 0;
    let lastPairAgreed = false;
    const finalized: PaReportCashComputation[] = [];
    for (let idx = 0; idx < computed.length; idx += 1) {
      const c = computed[idx];
      if (c === undefined) continue;
      const next = computed[idx + 1];
      if (next === undefined) {
        finalized.push(c);
        continue;
      }
      pairsChecked += 1;
      totalPairsChecked += 1;
      const agreed = c.computedClosingCents === next.openingCents;
      if (agreed) {
        pairsAgreed += 1;
        totalPairsAgreed += 1;
      }
      if (idx === computed.length - 2) {
        lastPairAgreed = agreed;
      }
      finalized.push({
        ...c,
        verifiedAgainstNextOpening: agreed,
        nextReportOpeningCents: next.openingCents,
      });
    }
    reportComputations.push(...finalized);

    const newest = finalized[finalized.length - 1];
    if (newest === undefined) continue;

    const newestDate = newest.submitted ?? input.maxDateByReportId?.get(newest.reportId) ?? null;

    // Publish raised, spent, and cash ONLY when the last verified sum agrees with the next opening
    // (and we have a valid report date and non-negative spending).
    if (pairsChecked > 0 && lastPairAgreed && newestDate !== null && newest.spentCents >= 0) {
      verifiedCommittees += 1;
      const earliest = finalized[0] ?? newest;
      const totalRaised = finalized.reduce((sum, r) => sum + r.raisedCents, 0);
      const totalSpent = finalized.reduce((sum, r) => sum + r.spentCents, 0);
      const periodFrom = `${String(earliest.year)}-01-01`;
      const sourceUrl = input.sourceUrl ?? paZipUrl(newest.year);
      const stateReport: StateFiledReport = {
        filerId,
        reportId: newest.reportId,
        reportName: `Cycle ${newest.cycle} (${PA_COMPUTED_METHOD_NOTE})`,
        periodFrom: periodFrom <= newestDate ? periodFrom : newestDate,
        periodTo: newestDate,
        reportDate: newestDate,
        openingCashCents: earliest.openingCents,
        raisedCents: totalRaised,
        spentCents: totalSpent,
        closingCashCents: newest.computedClosingCents,
        loansIncludedInRaised: true,
        carryForwardIncludedInRaised: false,
        sourceUrl,
      };
      summaries.push({
        status: 'verified_computed',
        filerId,
        filerType: latestWithOffice.filerType ?? null,
        name: latestWithOffice.name,
        office: latestWithOffice.office,
        district: latestWithOffice.district,
        reportId: newest.reportId,
        reportDate: newestDate,
        openingCashCents: earliest.openingCents,
        raisedCents: totalRaised,
        spentCents: totalSpent,
        closingCashCents: newest.computedClosingCents,
        methodNote: PA_COMPUTED_METHOD_NOTE,
        pairsChecked,
        pairsAgreed,
        allPairsAgreed: pairsChecked === pairsAgreed,
        report: stateReport,
      });
    } else {
      openingOnlyCommittees += 1;
      summaries.push({
        status: 'opening_balance_only',
        filerId,
        filerType: latestWithOffice.filerType ?? null,
        name: latestWithOffice.name,
        office: latestWithOffice.office,
        district: latestWithOffice.district,
        reportId: newest.reportId,
        reportDate: newestDate,
        openingCashCents: newest.openingCents,
        raisedCents: null,
        spentCents: null,
        closingCashCents: null,
        pairsChecked,
        pairsAgreed,
      });
    }
  }

  return {
    summaries,
    reportComputations,
    verifiedCommittees,
    openingOnlyCommittees,
    totalPairsChecked,
    totalPairsAgreed,
  };
}

function mergeAdd(target: Map<string, number>, source: ReadonlyMap<string, number>): void {
  for (const [k, v] of source) {
    target.set(k, (target.get(k) ?? 0) + v);
  }
}

function mergeMaxDate(target: Map<string, string>, source: ReadonlyMap<string, string>): void {
  for (const [k, v] of source) {
    const prev = target.get(k);
    if (prev === undefined || v > prev) target.set(k, v);
  }
}

/**
 * Streams one or more yearly Pennsylvania campaign finance zip archives strictly in memory,
 * reading `filer`, `contrib`, `receipt`, and `expense` members in a single pass per year and
 * returning pairwise-verified closing cash summaries.
 */
export async function readPaComputedCashArchive(
  ctx: RunContext,
  opts: { readonly years: readonly number[] },
): Promise<ReturnType<typeof computePaCommitteeCashSummaries>> {
  const filerRows: PaFilerRowWithSmallGifts[] = [];
  const monetaryContribsByReportId = new Map<string, number>();
  const otherReceiptsByReportId = new Map<string, number>();
  const expensesByReportId = new Map<string, number>();
  const maxDateByReportId = new Map<string, string>();

  for (const year of [...opts.years].sort((a, b) => a - b)) {
    const wantedMembers = new Set([
      paFilerMember(year),
      paContribMember(year),
      paReceiptMember(year),
      paExpenseMember(year),
    ]);
    await ctx.fetcher.stream(
      { url: paZipUrl(year), class: 'dataset', maxBytes: PA_ZIP_MAX_BYTES },
      async (body, meta) => {
        if (meta.status < 200 || meta.status > 299) return 'abort';
        const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
        const read = new Set<string>();
        await readPaZip(body, async (name, open: () => Readable) => {
          const base = memberFile(name);
          if (!wantedMembers.has(base)) return 'skip';
          if (base === paFilerMember(year)) {
            let cols: Columns | null = null;
            await readPaCsv(
              open(),
              counts,
              (header) => {
                cols = columnsOf(header, ['FILERID', 'EYEAR', 'CYCLE', 'BEGINNING']);
                return cols.missing;
              },
              (record) => {
                if (cols === null) return;
                const parsed = parsePaFilerCashRow(record, cols);
                if (parsed !== null) filerRows.push(parsed);
              },
            );
          } else if (base === paContribMember(year)) {
            const box: { cols: Columns | null } = { cols: null };
            const records: string[][] = [];
            await readPaCsv(
              open(),
              counts,
              (header) => {
                box.cols = columnsOf(header, ['Section', 'CONTAMT1']);
                return box.cols.missing;
              },
              (record) => {
                records.push([...record]);
              },
            );
            if (box.cols !== null) {
              const summed = sumPaMonetaryContribs(records, box.cols);
              mergeAdd(monetaryContribsByReportId, summed.byReportId);
              mergeMaxDate(maxDateByReportId, summed.maxDateByReportId);
            }
          } else if (base === paReceiptMember(year)) {
            const box: { cols: Columns | null } = { cols: null };
            const records: string[][] = [];
            await readPaCsv(
              open(),
              counts,
              (header) => {
                box.cols = columnsOf(header, ['FILERID']);
                return box.cols.missing;
              },
              (record) => {
                records.push([...record]);
              },
            );
            if (box.cols !== null) {
              const summed = sumPaOtherReceipts(records, box.cols);
              mergeAdd(otherReceiptsByReportId, summed.byReportId);
              mergeMaxDate(maxDateByReportId, summed.maxDateByReportId);
            }
          } else if (base === paExpenseMember(year)) {
            const box: { cols: Columns | null } = { cols: null };
            const records: string[][] = [];
            await readPaCsv(
              open(),
              counts,
              (header) => {
                box.cols = columnsOf(header, ['EXPAMT']);
                return box.cols.missing;
              },
              (record) => {
                records.push([...record]);
              },
            );
            if (box.cols !== null) {
              const summed = sumPaExpenses(records, box.cols);
              mergeAdd(expensesByReportId, summed.byReportId);
              mergeMaxDate(maxDateByReportId, summed.maxDateByReportId);
            }
          }
          read.add(base);
          return read.size === wantedMembers.size ? 'stop' : 'consume';
        });
        return 'done';
      },
    );
  }

  return computePaCommitteeCashSummaries({
    filerRows,
    monetaryContribsByReportId,
    otherReceiptsByReportId,
    expensesByReportId,
    maxDateByReportId,
  });
}
