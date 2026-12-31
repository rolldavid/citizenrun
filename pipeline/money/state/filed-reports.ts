// Filed campaign finance report reconciliation and cycle aggregation (DN-230, DN-232).
// Pure: no clock, bucket or network requests. Enforces amendment superseding, the four-figure
// cash identity (opening + raised - spent === closing), holding imbalanced reports, and quarter
// aggregation (summing raised and spent across a cycle's periods, never summing cash across
// periods: earliest period gives opening cash, latest period gives closing cash).
import { IsoDateSchema } from '@citizenrun/shared';
import { inStateWindow } from './rows.ts';
import type {
  HeldFiledReport,
  PersonCycleFigures,
  StateExpenditureTotal,
  StateFiledReport,
  StateWindow,
} from './types.ts';

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isRealIsoDate(value: string): boolean {
  if (!IsoDateSchema.safeParse(value).success) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** True when report `a` is a newer version of the same period than `b`. */
function newerVersion(a: StateFiledReport, b: StateFiledReport): boolean {
  if (a.reportDate !== b.reportDate) {
    return a.reportDate > b.reportDate;
  }
  const aAmend = a.isAmendment === true ? 1 : 0;
  const bAmend = b.isAmendment === true ? 1 : 0;
  if (aAmend !== bAmend) {
    return aAmend > bAmend;
  }
  return byteOrder(a.reportId, b.reportId) > 0;
}

/** Chronological ordering for periods within a filer's cycle. */
function periodOrder(a: StateFiledReport, b: StateFiledReport): number {
  return (
    byteOrder(a.periodFrom, b.periodFrom) ||
    byteOrder(a.periodTo, b.periodTo) ||
    byteOrder(a.reportDate, b.reportDate) ||
    byteOrder(a.reportId, b.reportId)
  );
}

/**
 * Removes any report superseded by an amendment:
 * 1. Reports explicitly marked with a non-empty `amendedByReportId`.
 * 2. Reports whose `reportId` is named as `amendsReportId` by another report of the same filer.
 * 3. Duplicate reports for the same `(filerId, periodFrom, periodTo)` where a newer version
 *    (later `reportDate`, marked `isAmendment`, or greater `reportId`) replaces the older one.
 */
export function dedupeAmendedFiledReports(reports: readonly StateFiledReport[]): {
  readonly kept: StateFiledReport[];
  readonly superseded: number;
} {
  const supersededIdsByFiler = new Map<string, Set<string>>();
  for (const report of reports) {
    const amends = report.amendsReportId?.trim() ?? '';
    if (amends !== '' && amends !== report.reportId) {
      let set = supersededIdsByFiler.get(report.filerId);
      if (set === undefined) {
        set = new Set();
        supersededIdsByFiler.set(report.filerId, set);
      }
      set.add(amends);
    }
  }

  let superseded = 0;
  const surviving: StateFiledReport[] = [];
  for (const report of reports) {
    const amendedBy = report.amendedByReportId?.trim() ?? '';
    if (amendedBy !== '' && amendedBy !== report.reportId) {
      superseded += 1;
      continue;
    }
    if (supersededIdsByFiler.get(report.filerId)?.has(report.reportId) === true) {
      superseded += 1;
      continue;
    }
    surviving.push(report);
  }

  // Deduplicate exact same filer + covered period, keeping only the newest non-superseded report.
  const byPeriod = new Map<string, StateFiledReport>();
  for (const report of surviving) {
    const key = `${report.filerId}\u0000${report.periodFrom}\u0000${report.periodTo}`;
    const existing = byPeriod.get(key);
    if (existing === undefined) {
      byPeriod.set(key, report);
      continue;
    }
    superseded += 1;
    if (newerVersion(report, existing)) {
      byPeriod.set(key, report);
    }
  }

  const kept = [...byPeriod.values()].sort(
    (a, b) => byteOrder(a.filerId, b.filerId) || periodOrder(a, b),
  );
  return { kept, superseded };
}

export type BalanceCheckOptions = {
  /**
   * Maximum allowed absolute discrepancy in cents between `opening + raised - spent` and `closing`.
   * Defaults to `0` (exact integer-cent balance; any imbalance is held).
   */
  readonly toleranceCents?: number;
  /**
   * When true, require all four figures (`openingCashCents` and `closingCashCents` non-null) and
   * hold reports missing opening or closing cash. Defaults to false (partial-summary forms such as
   * TX cover sheets without opening cash pass when remaining amounts are valid).
   */
  readonly requireAllFourFigures?: boolean;
};

export type BalanceCheckResult =
  | { readonly ok: true; readonly balanced: boolean }
  | { readonly ok: false; readonly held: HeldFiledReport };

/**
 * Checks a single filed report's period dates, amounts, and four-figure cash identity:
 * `openingCashCents + raisedCents - spentCents === closingCashCents`.
 * Any report whose four figures do not balance within `toleranceCents` (default 0) is held.
 */
export function checkFiledReportBalance(
  report: StateFiledReport,
  opts: BalanceCheckOptions = {},
): BalanceCheckResult {
  const tolerance = opts.toleranceCents ?? 0;
  if (
    !isRealIsoDate(report.periodFrom) ||
    !isRealIsoDate(report.periodTo) ||
    !isRealIsoDate(report.reportDate) ||
    report.periodFrom > report.periodTo
  ) {
    return {
      ok: false,
      held: {
        report,
        reason: 'invalid_period',
        expectedClosingCents: null,
        actualClosingCents: report.closingCashCents,
        diffCents: null,
      },
    };
  }
  if (
    !Number.isSafeInteger(report.raisedCents) ||
    !Number.isSafeInteger(report.spentCents) ||
    (report.openingCashCents !== null && !Number.isSafeInteger(report.openingCashCents)) ||
    (report.closingCashCents !== null && !Number.isSafeInteger(report.closingCashCents)) ||
    (report.debtsCents !== undefined &&
      report.debtsCents !== null &&
      (!Number.isSafeInteger(report.debtsCents) || report.debtsCents < 0))
  ) {
    return {
      ok: false,
      held: {
        report,
        reason: 'invalid_amounts',
        expectedClosingCents: null,
        actualClosingCents: report.closingCashCents,
        diffCents: null,
      },
    };
  }
  if (report.spentCents < 0) {
    return {
      ok: false,
      held: {
        report,
        reason: 'negative_spent',
        expectedClosingCents: null,
        actualClosingCents: report.closingCashCents,
        diffCents: null,
      },
    };
  }
  if (report.openingCashCents !== null && report.closingCashCents !== null) {
    const expected = report.openingCashCents + report.raisedCents - report.spentCents;
    const diff = report.closingCashCents - expected;
    if (Math.abs(diff) > tolerance) {
      return {
        ok: false,
        held: {
          report,
          reason: 'imbalanced_four_figures',
          expectedClosingCents: expected,
          actualClosingCents: report.closingCashCents,
          diffCents: diff,
        },
      };
    }
    return { ok: true, balanced: true };
  }
  if (opts.requireAllFourFigures === true) {
    return {
      ok: false,
      held: {
        report,
        reason: 'invalid_amounts',
        expectedClosingCents: null,
        actualClosingCents: report.closingCashCents,
        diffCents: null,
      },
    };
  }
  return { ok: true, balanced: false };
}

/**
 * Deduplicates superseded amended reports and validates every surviving report's four figures,
 * partitioning them into `valid` reports and `held` (quarantined) reports.
 */
export function validateFiledReports(
  reports: readonly StateFiledReport[],
  opts: BalanceCheckOptions = {},
): {
  readonly valid: StateFiledReport[];
  readonly held: HeldFiledReport[];
  readonly superseded: number;
} {
  const { kept, superseded } = dedupeAmendedFiledReports(reports);
  const valid: StateFiledReport[] = [];
  const held: HeldFiledReport[] = [];
  for (const report of kept) {
    const verdict = checkFiledReportBalance(report, opts);
    if (verdict.ok) {
      valid.push(report);
    } else {
      held.push(verdict.held);
    }
  }
  return { valid, held, superseded };
}

function mergeFlag(flags: readonly (boolean | null)[]): boolean | null {
  const nonNull = flags.filter((f): f is boolean => f !== null);
  if (nonNull.length === 0) return null;
  const first = nonNull[0];
  return nonNull.every((f) => f === first) ? (first ?? null) : null;
}

/**
 * Aggregates non-superseded, balanced filed reports for a person's linked filers in `window`:
 * - Raised (`raisedCents`) and spent (`spentCents`) are summed across all periods in the cycle.
 * - Cash is NEVER summed across periods of a filer: `openingCashCents` comes from the earliest
 *   period and `closingCashCents` (plus `debtsCents`) from the latest period.
 * - If ANY report of these filers in the window is held (e.g. four figures do not balance), the
 *   cycle's summary figures are withheld (`figures: null`) so broken totals never reach live pages.
 */
export function aggregateCycleFiledReports(
  filerIds: readonly string[],
  window: StateWindow,
  reports: readonly StateFiledReport[],
  opts: BalanceCheckOptions = {},
): {
  readonly figures: PersonCycleFigures | null;
  readonly held: readonly HeldFiledReport[];
  readonly superseded: number;
} {
  const wanted = new Set(filerIds);
  const scoped = reports.filter(
    (report) =>
      wanted.has(report.filerId) && inStateWindow(window, report.filerId, report.periodTo),
  );
  if (scoped.length === 0) {
    return { figures: null, held: [], superseded: 0 };
  }
  const { valid, held, superseded } = validateFiledReports(scoped, opts);
  if (held.length > 0 || valid.length === 0) {
    return { figures: null, held, superseded };
  }

  // Group by filer so cash is never summed across quarters of one filer.
  const byFiler = new Map<string, StateFiledReport[]>();
  for (const report of valid) {
    const list = byFiler.get(report.filerId) ?? [];
    list.push(report);
    byFiler.set(report.filerId, list);
  }

  let raisedTotal = 0;
  let spentTotal = 0;
  let openingTotal = 0;
  let hasAllOpening = true;
  let closingTotal = 0;
  let hasAllClosing = true;
  let debtsTotal = 0;
  let hasAnyDebts = false;
  let coveredFrom: string | null = null;
  let periodTo: string | null = null;
  let reportDate: string | null = null;
  const loanFlags: (boolean | null)[] = [];
  const carryFlags: (boolean | null)[] = [];
  const reportIds: string[] = [];

  for (const filerId of [...byFiler.keys()].sort(byteOrder)) {
    const list = (byFiler.get(filerId) ?? []).sort(periodOrder);
    if (list.length === 0) continue;
    const earliest = list[0];
    const latest = list[list.length - 1];
    if (earliest === undefined || latest === undefined) continue;

    for (const report of list) {
      raisedTotal += report.raisedCents;
      spentTotal += report.spentCents;
      loanFlags.push(report.loansIncludedInRaised);
      carryFlags.push(report.carryForwardIncludedInRaised);
      reportIds.push(report.reportId);
      if (coveredFrom === null || report.periodFrom < coveredFrom) {
        coveredFrom = report.periodFrom;
      }
      if (periodTo === null || report.periodTo > periodTo) {
        periodTo = report.periodTo;
      }
      if (reportDate === null || report.reportDate > reportDate) {
        reportDate = report.reportDate;
      }
    }

    if (earliest.openingCashCents === null) {
      hasAllOpening = false;
    } else {
      openingTotal += earliest.openingCashCents;
    }

    if (latest.closingCashCents === null) {
      hasAllClosing = false;
    } else {
      closingTotal += latest.closingCashCents;
    }

    if (latest.debtsCents !== undefined && latest.debtsCents !== null) {
      debtsTotal += latest.debtsCents;
      hasAnyDebts = true;
    }
  }

  return {
    figures: {
      openingCashCents: hasAllOpening ? openingTotal : null,
      raisedCents: raisedTotal >= 0 ? raisedTotal : null,
      spentCents: spentTotal >= 0 ? spentTotal : null,
      closingCashCents: hasAllClosing ? closingTotal : null,
      debtsCents: hasAnyDebts ? debtsTotal : null,
      coveredFrom,
      periodTo,
      reportDate,
      loansIncludedInRaised: mergeFlag(loanFlags),
      carryForwardIncludedInRaised: mergeFlag(carryFlags),
      reportIds: reportIds.sort(byteOrder),
      heldCount: 0,
    },
    held: [],
    superseded,
  };
}

/**
 * Fallback spent total from `StateExpenditureTotal` rows when an adapter emits `expenditureTotals`
 * without full four-figure `filedReports`. Deduplicates by report id (last yielded wins) and
 * returns null if any report total for the filer is unreadable or if the sum is negative.
 */
export function personSpentFromExpenditureTotals(
  filerIds: readonly string[],
  window: StateWindow,
  totals: readonly StateExpenditureTotal[],
): number | null {
  const wanted = new Set(filerIds);
  const byReport = new Map<string, StateExpenditureTotal>();
  for (const row of totals) {
    if (!wanted.has(row.filerId)) continue;
    if (!isRealIsoDate(row.periodTo) || !Number.isSafeInteger(row.totalCents)) {
      return null;
    }
    if (!inStateWindow(window, row.filerId, row.periodTo)) continue;
    byReport.delete(row.reportId);
    byReport.set(row.reportId, row);
  }
  if (byReport.size === 0) {
    return null;
  }
  let sum = 0;
  for (const row of byReport.values()) {
    sum += row.totalCents;
  }
  return sum >= 0 ? sum : null;
}
