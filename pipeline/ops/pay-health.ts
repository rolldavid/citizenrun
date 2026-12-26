// Pay register health and matched-unit drift detector.
// Evaluates pay registers on matched unique Census units (not raw rows read), unmapped upstream
// office titles, unit-join failures, and edition freshness. Privacy-safe: emits only register ids,
// state codes, drift categories, and aggregate counts.
import type { RegisterEdition } from '../pay/register.ts';
import type { PayRegisterRow } from '../pay/schema.ts';

export type PayRegisterDriftClass =
  | 'silent_zero_units'
  | 'matched_unit_drop'
  | 'unmatched_unit_spike'
  | 'unmapped_position_drift'
  | 'stale_edition';

export type PayDriftSeverity = 'critical' | 'high' | 'medium';

export type PayRegisterObservation = {
  readonly register: string;
  readonly state: string;
  readonly observedOn: string;
  readonly matchedUnits: number;
  readonly previousMatchedUnits: number | null;
  readonly unmatchedUnits: number;
  readonly ambiguousUnits: number;
  readonly unmappedPositions: number;
  readonly failed: boolean;
  readonly preservedPrevious: boolean;
  readonly editionDownloadedOn: string | null;
  readonly ownerSaved?: boolean;
};

export type PayHealthThresholds = {
  /** Relative drop in matched units vs prior run to trigger `matched_unit_drop` (default 1/3). */
  readonly matchedUnitDropRatio?: number;
  /** Minimum baseline matched units before a relative drop triggers (default 3). */
  readonly minBaselineUnits?: number;
  /** Maximum days since edition download before `stale_edition` / zero-unit alarm (default 400). */
  readonly maxEditionAgeDays?: number;
  /** Minimum unmatched unit records to trigger `unmatched_unit_spike` (default 5). */
  readonly minUnmatchedUnits?: number;
  /** Minimum unmatched share of total unit match attempts to trigger (default 0.25). */
  readonly maxUnmatchedUnitRatio?: number;
  /** Minimum unmapped position records to trigger `unmapped_position_drift` (default 3). */
  readonly minUnmappedPositions?: number;
};

export type PayRegisterAlarm = {
  readonly register: string;
  readonly state: string;
  readonly driftClass: PayRegisterDriftClass;
  readonly severity: PayDriftSeverity;
  readonly matchedUnits: number;
  readonly previousMatchedUnits: number | null;
  readonly dropRatio: number | null;
  readonly evidence: Readonly<Record<string, string | number>>;
};

export type PayHealthReport = {
  readonly alarms: readonly PayRegisterAlarm[];
  readonly totalRegisters: number;
  readonly healthyRegisters: number;
  readonly affectedRegisters: number;
  readonly byDriftClass: Readonly<Record<PayRegisterDriftClass, number>>;
};

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/u;

const SEVERITY_ORDER: Readonly<Record<PayDriftSeverity, number>> = {
  critical: 0,
  high: 1,
  medium: 2,
};

function dayDiff(fromDay: string, toDay: string): number | null {
  if (!ISO_DAY.test(fromDay) || !ISO_DAY.test(toDay)) return null;
  const fromMs = Date.parse(`${fromDay}T00:00:00.000Z`);
  const toMs = Date.parse(`${toDay}T00:00:00.000Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
  return Math.floor((toMs - fromMs) / DAY_MS);
}

function roundMetric(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** Counts distinct matched jurisdiction keys per register in a set of `PayRegisterRow`s. */
export function countMatchedUnitsByRegister(
  rows: readonly Pick<PayRegisterRow, 'register' | 'jurisdiction_key'>[],
): Map<string, number> {
  const unitsByRegister = new Map<string, Set<string>>();
  for (const row of rows) {
    let set = unitsByRegister.get(row.register);
    if (set === undefined) {
      set = new Set<string>();
      unitsByRegister.set(row.register, set);
    }
    set.add(row.jurisdiction_key);
  }
  const counts = new Map<string, number>();
  for (const [register, set] of unitsByRegister) {
    counts.set(register, set.size);
  }
  return counts;
}

/**
 * Returns true when a live register read returned zero rows despite previously producing rows,
 * so the pay stage preserves the last known good rows with their original checked date.
 */
export function shouldPreservePreviousPayRows(
  currentRowCount: number,
  previousRowCount: number,
): boolean {
  return currentRowCount === 0 && previousRowCount > 0;
}

/**
 * Builds per-register health observations from a pay stage run's current rows, prior rows,
 * stage counters, and stored edition metadata.
 */
export function payObservationsFromStageRun(input: {
  readonly state: string;
  readonly observedOn: string;
  readonly registerIds: readonly string[];
  readonly currentRows: readonly PayRegisterRow[];
  readonly previousRows: readonly PayRegisterRow[];
  readonly counts: Readonly<Record<string, number>>;
  readonly datasets: Readonly<Record<string, RegisterEdition>>;
  readonly ownerSavedRegisters?: ReadonlySet<string>;
}): PayRegisterObservation[] {
  const currentUnits = countMatchedUnitsByRegister(input.currentRows);
  const previousUnits = countMatchedUnitsByRegister(input.previousRows);
  const previousRowByReg = new Map<string, PayRegisterRow>();
  for (const row of input.previousRows) {
    if (!previousRowByReg.has(row.register)) {
      previousRowByReg.set(row.register, row);
    }
  }
  const currentRowByReg = new Map<string, PayRegisterRow>();
  for (const row of input.currentRows) {
    if (!currentRowByReg.has(row.register)) {
      currentRowByReg.set(row.register, row);
    }
  }

  return [...new Set(input.registerIds)].sort().map((register) => {
    const preservedPrevious = (input.counts[`register_preserved_on_zero:${register}`] ?? 0) > 0;
    const matchedUnits = preservedPrevious ? 0 : (currentUnits.get(register) ?? 0);
    const prevMatched = previousUnits.has(register) ? (previousUnits.get(register) ?? 0) : null;
    const editionDownloadedOn =
      input.datasets[register]?.downloaded_on ??
      currentRowByReg.get(register)?.checked_at.slice(0, 10) ??
      previousRowByReg.get(register)?.checked_at.slice(0, 10) ??
      null;

    return {
      register,
      state: input.state,
      observedOn: input.observedOn,
      matchedUnits,
      previousMatchedUnits: prevMatched,
      unmatchedUnits: input.counts[`units_unmatched:${register}`] ?? 0,
      ambiguousUnits: input.counts[`units_ambiguous:${register}`] ?? 0,
      unmappedPositions: input.counts[`positions_unmapped:${register}`] ?? 0,
      failed: (input.counts[`register_failed:${register}`] ?? 0) > 0,
      preservedPrevious,
      editionDownloadedOn,
      ownerSaved: input.ownerSavedRegisters?.has(register) ?? false,
    };
  });
}

/**
 * Evaluates pay register health observations and returns prioritized alarms for silent zero-unit
 * reads, sharp drops in matched units, unit-join failures, unmapped title drift, and stale editions.
 */
export function evaluatePayRegisterHealth(
  observations: readonly PayRegisterObservation[],
  thresholds: PayHealthThresholds = {},
): PayHealthReport {
  const dropRatioThreshold = Math.min(1, Math.max(0.01, thresholds.matchedUnitDropRatio ?? 1 / 3));
  const minBaselineUnits = Math.max(1, Math.floor(thresholds.minBaselineUnits ?? 3));
  const maxEditionAgeDays = Math.max(1, Math.floor(thresholds.maxEditionAgeDays ?? 400));
  const minUnmatchedUnits = Math.max(1, Math.floor(thresholds.minUnmatchedUnits ?? 5));
  const maxUnmatchedUnitRatio = Math.min(
    1,
    Math.max(0.01, thresholds.maxUnmatchedUnitRatio ?? 0.25),
  );
  const minUnmappedPositions = Math.max(1, Math.floor(thresholds.minUnmappedPositions ?? 3));

  const alarms: PayRegisterAlarm[] = [];
  const affected = new Set<string>();

  for (const obs of observations) {
    const id = `${obs.state}|${obs.register}`;
    const ageDays =
      obs.editionDownloadedOn !== null ? dayDiff(obs.editionDownloadedOn, obs.observedOn) : null;

    const pushAlarm = (
      driftClass: PayRegisterDriftClass,
      severity: PayDriftSeverity,
      dropRatio: number | null,
      evidence: Record<string, string | number>,
    ) => {
      affected.add(id);
      alarms.push({
        register: obs.register,
        state: obs.state,
        driftClass,
        severity,
        matchedUnits: obs.matchedUnits,
        previousMatchedUnits: obs.previousMatchedUnits,
        dropRatio: dropRatio === null ? null : roundMetric(dropRatio),
        evidence,
      });
    };

    // 1. Silent zero matched units (either collapsed from prior baseline, or failed/empty with no fresh edition).
    const collapsedToZero =
      obs.matchedUnits === 0 &&
      (obs.preservedPrevious ||
        (obs.previousMatchedUnits !== null && obs.previousMatchedUnits > 0));
    const emptyWithoutFreshEdition =
      obs.matchedUnits === 0 &&
      (obs.failed ||
        obs.editionDownloadedOn === null ||
        (ageDays !== null && ageDays > maxEditionAgeDays));

    if (collapsedToZero || emptyWithoutFreshEdition) {
      const evidence: Record<string, string | number> = {
        matchedUnits: obs.matchedUnits,
        failed: obs.failed ? 1 : 0,
        preservedPrevious: obs.preservedPrevious ? 1 : 0,
      };
      if (obs.previousMatchedUnits !== null) {
        evidence['previousMatchedUnits'] = obs.previousMatchedUnits;
      }
      if (ageDays !== null) evidence['editionAgeDays'] = ageDays;
      pushAlarm(
        'silent_zero_units',
        collapsedToZero ? 'critical' : 'high',
        obs.previousMatchedUnits && obs.previousMatchedUnits > 0 ? 1 : null,
        evidence,
      );
    } else if (
      // 2. Sharp drop in matched units (>1/3 by default, or configurable strict >5% threshold).
      obs.previousMatchedUnits !== null &&
      obs.previousMatchedUnits >= minBaselineUnits &&
      obs.matchedUnits < obs.previousMatchedUnits
    ) {
      const lost = obs.previousMatchedUnits - obs.matchedUnits;
      const ratio = lost / obs.previousMatchedUnits;
      if (ratio >= dropRatioThreshold) {
        pushAlarm('matched_unit_drop', ratio >= 0.5 ? 'critical' : 'high', ratio, {
          previousMatchedUnits: obs.previousMatchedUnits,
          matchedUnits: obs.matchedUnits,
          lostUnits: lost,
          dropRatio: roundMetric(ratio),
        });
      }
    }

    // 3. Unit-join failure spike (counts matched units vs unmatched+ambiguous records).
    const failedJoins = obs.unmatchedUnits + obs.ambiguousUnits;
    const totalJoinDenom = obs.matchedUnits + failedJoins;
    if (failedJoins >= minUnmatchedUnits && totalJoinDenom > 0) {
      const unmatchedRatio = failedJoins / totalJoinDenom;
      if (unmatchedRatio >= maxUnmatchedUnitRatio) {
        pushAlarm(
          'unmatched_unit_spike',
          unmatchedRatio >= 0.5 ? 'critical' : 'high',
          unmatchedRatio,
          {
            matchedUnits: obs.matchedUnits,
            unmatchedUnits: obs.unmatchedUnits,
            ambiguousUnits: obs.ambiguousUnits,
            unmatchedRatio: roundMetric(unmatchedRatio),
          },
        );
      }
    }

    // 4. Unmapped upstream office-title drift.
    if (obs.unmappedPositions >= minUnmappedPositions) {
      pushAlarm('unmapped_position_drift', obs.matchedUnits === 0 ? 'high' : 'medium', null, {
        unmappedPositions: obs.unmappedPositions,
        matchedUnits: obs.matchedUnits,
      });
    }

    // 5. Stale edition (>400 days old while still producing rows).
    if (obs.matchedUnits > 0 && ageDays !== null && ageDays > maxEditionAgeDays) {
      pushAlarm('stale_edition', ageDays > maxEditionAgeDays * 2 ? 'high' : 'medium', null, {
        editionAgeDays: ageDays,
        maxEditionAgeDays,
        ownerSaved: obs.ownerSaved ? 1 : 0,
      });
    }
  }

  alarms.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (b.dropRatio ?? -1) - (a.dropRatio ?? -1) ||
      a.state.localeCompare(b.state) ||
      a.register.localeCompare(b.register) ||
      a.driftClass.localeCompare(b.driftClass),
  );

  const byDriftClass: Record<PayRegisterDriftClass, number> = {
    silent_zero_units: 0,
    matched_unit_drop: 0,
    unmatched_unit_spike: 0,
    unmapped_position_drift: 0,
    stale_edition: 0,
  };
  for (const alarm of alarms) {
    byDriftClass[alarm.driftClass] += 1;
  }

  return {
    alarms,
    totalRegisters: observations.length,
    healthyRegisters: observations.length - affected.size,
    affectedRegisters: affected.size,
    byDriftClass,
  };
}

/** Formats a compact single-line summary for stage check details. */
export function formatPayHealthDetail(report: PayHealthReport, maxChars = 2000): string {
  const parts = [
    `registers=${String(report.totalRegisters)}`,
    `healthy=${String(report.healthyRegisters)}`,
    `alarms=${String(report.alarms.length)}`,
  ];
  for (const alarm of report.alarms) {
    parts.push(`${alarm.register}:${alarm.driftClass}(${alarm.severity})`);
  }
  return parts.join(' ').slice(0, maxChars);
}
