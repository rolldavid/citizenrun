// Daily post-term-start unproved-seat alarm. Flags elected seats whose new term started more than
// 30 days ago (configurable) without fresh post-start evidence, while ignoring seats still inside
// the grace window or covered by a planned source stop date. Outputs contain aggregate counts and
// office keys only — never personal names or contact details.
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';

export const DEFAULT_UNPROVED_THRESHOLD_DAYS = 30;

export const MonitoredSeatSchema = z.strictObject({
  officeKey: z.string().min(1),
  state: z.string().regex(/^[A-Z]{2}$/u),
  officeType: z.string().min(1),
  /** Number of seats on this office or board whose term started on `termStart`. */
  seatCount: z.int().positive(),
  /** Number of those seats currently linked to a holder (0 .. seatCount). */
  linkedSeats: z.int().nonnegative(),
  /** Number of those seats with fresh proof dated on or after `termStart`. */
  provedSeats: z.int().nonnegative(),
  /** Date the current term began (`YYYY-MM-DD`). */
  termStart: IsoDateSchema,
  /** Most recent source proof date observed for this office, if any. */
  latestProofDate: IsoDateSchema.nullable(),
  /** Confirmed post-start vacancy notice date, if all unlinked seats are proven vacant. */
  vacancyProofDate: IsoDateSchema.nullable().optional(),
  /** True when the primary reader is paused on a planned handover stop date. */
  plannedReaderStop: z.boolean().optional(),
});

export type MonitoredSeat = z.infer<typeof MonitoredSeatSchema>;

export type UnprovedReason = 'no_proof_recorded' | 'stale_pre_start_proof' | 'unproved_empty_seats';

export const UnprovedSeatAlarmSchema = z.strictObject({
  officeKey: z.string().min(1),
  state: z.string().regex(/^[A-Z]{2}$/u),
  officeType: z.string().min(1),
  termStart: IsoDateSchema,
  daysSinceStart: z.int().positive(),
  seatCount: z.int().positive(),
  unprovedSeats: z.int().positive(),
  latestProofDate: IsoDateSchema.nullable(),
  reason: z.enum(['no_proof_recorded', 'stale_pre_start_proof', 'unproved_empty_seats']),
});

export type UnprovedSeatAlarm = z.infer<typeof UnprovedSeatAlarmSchema>;

export const UnprovedGroupCountSchema = z.strictObject({
  key: z.string().min(1),
  monitoredSeats: z.int().nonnegative(),
  provedSeats: z.int().nonnegative(),
  inGraceWindowSeats: z.int().nonnegative(),
  plannedStopSeats: z.int().nonnegative(),
  unprovedSeats: z.int().nonnegative(),
  alarmOffices: z.int().nonnegative(),
});

export type UnprovedGroupCount = z.infer<typeof UnprovedGroupCountSchema>;

export const UnprovedSeatReportSchema = z.strictObject({
  day: IsoDateSchema,
  thresholdDays: z.int().nonnegative(),
  totals: z.strictObject({
    monitoredOffices: z.int().nonnegative(),
    monitoredSeats: z.int().nonnegative(),
    provedSeats: z.int().nonnegative(),
    inGraceWindowSeats: z.int().nonnegative(),
    plannedStopSeats: z.int().nonnegative(),
    unprovedSeats: z.int().nonnegative(),
    alarmOffices: z.int().nonnegative(),
    unknownTermStartOffices: z.int().nonnegative().optional(),
    unknownTermStartSeats: z.int().nonnegative().optional(),
  }),
  byState: z.array(UnprovedGroupCountSchema),
  byOfficeType: z.array(UnprovedGroupCountSchema),
  alarms: z.array(UnprovedSeatAlarmSchema),
});

export type UnprovedSeatReport = z.infer<typeof UnprovedSeatReportSchema>;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function parseUtcDay(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1);
}

/** Whole calendar days elapsed from `fromDay` to `toDay` (negative if `toDay < fromDay`). */
export function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((parseUtcDay(toDay) - parseUtcDay(fromDay)) / 86_400_000);
}

function addGroup(
  map: Map<
    string,
    {
      monitoredSeats: number;
      provedSeats: number;
      inGraceWindowSeats: number;
      plannedStopSeats: number;
      unprovedSeats: number;
      alarmOffices: number;
    }
  >,
  key: string,
  delta: {
    monitoredSeats: number;
    provedSeats: number;
    inGraceWindowSeats: number;
    plannedStopSeats: number;
    unprovedSeats: number;
    alarmOffices: number;
  },
): void {
  const curr = map.get(key) ?? {
    monitoredSeats: 0,
    provedSeats: 0,
    inGraceWindowSeats: 0,
    plannedStopSeats: 0,
    unprovedSeats: 0,
    alarmOffices: 0,
  };
  curr.monitoredSeats += delta.monitoredSeats;
  curr.provedSeats += delta.provedSeats;
  curr.inGraceWindowSeats += delta.inGraceWindowSeats;
  curr.plannedStopSeats += delta.plannedStopSeats;
  curr.unprovedSeats += delta.unprovedSeats;
  curr.alarmOffices += delta.alarmOffices;
  map.set(key, curr);
}

function toSortedGroups(
  map: Map<
    string,
    {
      monitoredSeats: number;
      provedSeats: number;
      inGraceWindowSeats: number;
      plannedStopSeats: number;
      unprovedSeats: number;
      alarmOffices: number;
    }
  >,
): UnprovedGroupCount[] {
  return [...map.entries()]
    .map(([key, counts]) => ({ key, ...counts }))
    .sort((a, b) => b.unprovedSeats - a.unprovedSeats || byteOrder(a.key, b.key));
}

/**
 * Evaluates all monitored seats against `day` and flags offices whose term started more than
 * `thresholdDays` ago without fresh post-start proof.
 */
export function evaluateUnprovedSeats(
  seats: readonly MonitoredSeat[],
  day: string,
  options: {
    readonly thresholdDays?: number;
    readonly unknownTermStartOffices?: number;
    readonly unknownTermStartSeats?: number;
  } = {},
): UnprovedSeatReport {
  IsoDateSchema.parse(day);
  const thresholdDays = options.thresholdDays ?? DEFAULT_UNPROVED_THRESHOLD_DAYS;
  if (!Number.isInteger(thresholdDays) || thresholdDays < 0) {
    throw new RangeError('thresholdDays must be a non-negative integer');
  }

  let monitoredSeats = 0;
  let totalProved = 0;
  let totalGrace = 0;
  let totalPlannedStop = 0;
  let totalUnproved = 0;

  const byState = new Map<
    string,
    {
      monitoredSeats: number;
      provedSeats: number;
      inGraceWindowSeats: number;
      plannedStopSeats: number;
      unprovedSeats: number;
      alarmOffices: number;
    }
  >();
  const byOfficeType = new Map<
    string,
    {
      monitoredSeats: number;
      provedSeats: number;
      inGraceWindowSeats: number;
      plannedStopSeats: number;
      unprovedSeats: number;
      alarmOffices: number;
    }
  >();
  const alarms: UnprovedSeatAlarm[] = [];

  for (const raw of seats) {
    const entry = MonitoredSeatSchema.parse(raw);
    const daysSinceStart = daysBetween(entry.termStart, day);
    if (daysSinceStart < 0) continue; // Future term start; not yet active.

    monitoredSeats += entry.seatCount;
    const vacancyProved =
      entry.vacancyProofDate !== undefined &&
      entry.vacancyProofDate !== null &&
      entry.vacancyProofDate >= entry.termStart;

    const effectiveProved = Math.min(
      entry.seatCount,
      vacancyProved
        ? Math.max(entry.provedSeats, entry.seatCount - entry.linkedSeats) +
            Math.min(entry.provedSeats, entry.linkedSeats)
        : entry.provedSeats,
    );
    const remaining = Math.max(0, entry.seatCount - effectiveProved);

    if (remaining === 0) {
      totalProved += entry.seatCount;
      const delta = {
        monitoredSeats: entry.seatCount,
        provedSeats: entry.seatCount,
        inGraceWindowSeats: 0,
        plannedStopSeats: 0,
        unprovedSeats: 0,
        alarmOffices: 0,
      };
      addGroup(byState, entry.state, delta);
      addGroup(byOfficeType, entry.officeType, delta);
      continue;
    }

    if (daysSinceStart <= thresholdDays) {
      totalProved += effectiveProved;
      totalGrace += remaining;
      const delta = {
        monitoredSeats: entry.seatCount,
        provedSeats: effectiveProved,
        inGraceWindowSeats: remaining,
        plannedStopSeats: 0,
        unprovedSeats: 0,
        alarmOffices: 0,
      };
      addGroup(byState, entry.state, delta);
      addGroup(byOfficeType, entry.officeType, delta);
      continue;
    }

    if (entry.plannedReaderStop === true) {
      totalProved += effectiveProved;
      totalPlannedStop += remaining;
      const delta = {
        monitoredSeats: entry.seatCount,
        provedSeats: effectiveProved,
        inGraceWindowSeats: 0,
        plannedStopSeats: remaining,
        unprovedSeats: 0,
        alarmOffices: 0,
      };
      addGroup(byState, entry.state, delta);
      addGroup(byOfficeType, entry.officeType, delta);
      continue;
    }

    const reason: UnprovedReason =
      entry.linkedSeats === 0
        ? 'unproved_empty_seats'
        : entry.latestProofDate === null
          ? 'no_proof_recorded'
          : entry.latestProofDate < entry.termStart
            ? 'stale_pre_start_proof'
            : 'unproved_empty_seats';

    totalProved += effectiveProved;
    totalUnproved += remaining;
    const delta = {
      monitoredSeats: entry.seatCount,
      provedSeats: effectiveProved,
      inGraceWindowSeats: 0,
      plannedStopSeats: 0,
      unprovedSeats: remaining,
      alarmOffices: 1,
    };
    addGroup(byState, entry.state, delta);
    addGroup(byOfficeType, entry.officeType, delta);

    alarms.push({
      officeKey: entry.officeKey,
      state: entry.state,
      officeType: entry.officeType,
      termStart: entry.termStart,
      daysSinceStart,
      seatCount: entry.seatCount,
      unprovedSeats: remaining,
      latestProofDate: entry.latestProofDate,
      reason,
    });
  }

  alarms.sort(
    (a, b) =>
      b.unprovedSeats - a.unprovedSeats ||
      b.daysSinceStart - a.daysSinceStart ||
      byteOrder(a.officeKey, b.officeKey),
  );

  return UnprovedSeatReportSchema.parse({
    day,
    thresholdDays,
    totals: {
      monitoredOffices: seats.filter((s) => daysBetween(s.termStart, day) >= 0).length,
      monitoredSeats,
      provedSeats: totalProved,
      inGraceWindowSeats: totalGrace,
      plannedStopSeats: totalPlannedStop,
      unprovedSeats: totalUnproved,
      alarmOffices: alarms.length,
      ...(options.unknownTermStartOffices !== undefined
        ? { unknownTermStartOffices: options.unknownTermStartOffices }
        : {}),
      ...(options.unknownTermStartSeats !== undefined
        ? { unknownTermStartSeats: options.unknownTermStartSeats }
        : {}),
    },
    byState: toSortedGroups(byState),
    byOfficeType: toSortedGroups(byOfficeType),
    alarms,
  });
}

/** Formats the unproved-seat alarm summary as Markdown lines for the daily operations report. */
export function unprovedSeatLines(report: UnprovedSeatReport, maxStates = 15): string[] {
  const { totals } = report;
  const unknownOffices = totals.unknownTermStartOffices ?? 0;
  const unknownSeats = totals.unknownTermStartSeats ?? 0;
  if (totals.monitoredSeats === 0 && unknownOffices === 0) return [];
  const fmt = (n: number) => n.toLocaleString('en-US');
  const lines = [
    '',
    `### Post-term-start unproved seats (> ${String(report.thresholdDays)} days after start, as of ${report.day})`,
    '',
    `Monitored: ${fmt(totals.monitoredSeats)} seats across ${fmt(totals.monitoredOffices)} offices. Proved post-start: ${fmt(totals.provedSeats)}. In grace window: ${fmt(totals.inGraceWindowSeats)}. Planned reader pauses: ${fmt(totals.plannedStopSeats)}. **Unproved alarms: ${fmt(totals.unprovedSeats)} seats across ${fmt(totals.alarmOffices)} offices.**` +
      (unknownOffices > 0
        ? ` Counted apart without a known term start date: ${fmt(unknownSeats)} seats across ${fmt(unknownOffices)} offices (never guessed).`
        : ''),
  ];

  const flaggedStates = report.byState.filter((g) => g.unprovedSeats > 0).slice(0, maxStates);
  if (flaggedStates.length > 0) {
    lines.push(
      '',
      '| State | Unproved seats | Alarm offices | Proved post-start | Monitored |',
      '|---|---:|---:|---:|---:|',
      ...flaggedStates.map(
        (g) =>
          `| ${g.key} | ${fmt(g.unprovedSeats)} | ${fmt(g.alarmOffices)} | ${fmt(g.provedSeats)} | ${fmt(g.monitoredSeats)} |`,
      ),
    );
  }
  return lines;
}
