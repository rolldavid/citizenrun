// Per-chamber freshness and lag report for state legislatures in session: emits `lastFloorDay`,
// `lastCallHeld`, `lastCallShown`, source-listed vs held roll-call counts, and morning lag alerts.
import { IsoDateSchema, IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import type { RunContext } from '../lib/runner.ts';
import { writeRecordsState } from './io.ts';
import { openstatesBodies } from './openstates.ts';
import type { ChamberRollCallGap } from './roll-call-gaps.ts';

/** Default lag alert threshold in calendar days. */
export const DEFAULT_LAG_ALERT_DAYS = 1;

/** Bucket key for the persisted morning chamber freshness report. */
export const CHAMBER_FRESHNESS_KEY = `${RECORDS_PREFIXES.state}chamber-freshness.json`;

export const ChamberFreshnessAlertReasonSchema = z.enum([
  'lag_exceeds_threshold',
  'held_behind_listed',
  'shown_behind_held',
  'floor_day_without_call',
  'numbered_roll_call_gap',
]);
export type ChamberFreshnessAlertReason = z.infer<typeof ChamberFreshnessAlertReasonSchema>;

export const ChamberFreshnessRowSchema = z.strictObject({
  chamber: z.string().min(1).max(80),
  state: StateCodeSchema,
  inSession: z.boolean(),
  lastFloorDay: IsoDateSchema.nullable(),
  lastCallHeld: IsoDateSchema.nullable(),
  lastCallShown: IsoDateSchema.nullable(),
  callsListed: z.int().min(0).nullable(),
  callsHeld: z.int().min(0),
  callsShown: z.int().min(0),
  lagDays: z.int().min(0).nullable(),
  missingNumbers: z.array(z.int().min(1)),
  alert: z.boolean(),
  alertReasons: z.array(ChamberFreshnessAlertReasonSchema),
});
export type ChamberFreshnessRow = z.infer<typeof ChamberFreshnessRowSchema>;

export const ChamberFreshnessReportSchema = z.strictObject({
  generatedAt: IsoInstantSchema,
  today: IsoDateSchema,
  alertLagDays: z.int().min(0),
  chambers: z.array(ChamberFreshnessRowSchema),
  alertCount: z.int().min(0),
  alarm: z.boolean(),
});
export type ChamberFreshnessReport = z.infer<typeof ChamberFreshnessReportSchema>;

/** Raw per-chamber metrics gathered from floor schedules, ingest storage, and published bundles. */
export type ChamberActivitySnapshot = {
  readonly chamber: string;
  readonly state: string;
  readonly inSession: boolean;
  /** Most recent floor day on the chamber's calendar or activity log; null if unknown. */
  readonly lastFloorDay: string | null;
  /** Date of the newest roll call held in ingest/daily storage; null if none held. */
  readonly lastCallHeld: string | null;
  /** Date of the newest roll call shown in the built/published records bundle; null if none shown. */
  readonly lastCallShown: string | null;
  /** Total roll calls listed by the source for the current session; null when source has no count. */
  readonly callsListed: number | null;
  /** Total roll calls held in pipeline storage for the current session. */
  readonly callsHeld: number;
  /** Total roll calls shown in the published output for the current session. */
  readonly callsShown: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function calendarDayDiff(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T00:00:00.000Z`);
  const toMs = Date.parse(`${toIso}T00:00:00.000Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.max(0, Math.floor((toMs - fromMs) / DAY_MS));
}

/** Max of two nullable ISO dates. */
function maxDate(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a >= b ? a : b;
}

export type BuildFreshnessReportInput = {
  readonly today: string;
  readonly generatedAt: string;
  readonly snapshots: readonly ChamberActivitySnapshot[];
  /** Optional numbered roll-call gap results keyed by chamber body key. */
  readonly gapsByChamber?: ReadonlyMap<string, ChamberRollCallGap>;
  /** Alert threshold in calendar days (default: 1 day). */
  readonly alertLagDays?: number;
  /** Include only chambers currently in session (default: true). */
  readonly onlyInSession?: boolean;
};

/**
 * Computes the per-chamber freshness and lag report for every chamber in session.
 * Raises an alert when:
 * - lag between `lastFloorDay` (or `lastCallHeld`) and `lastCallShown` meets or exceeds `alertLagDays`,
 * - a floor day passed with no call held on or after that day,
 * - `callsListed` exceeds `callsHeld`,
 * - `callsHeld` exceeds `callsShown`, or
 * - the numbered roll-call gap check found skipped numbers or silent floor days.
 */
export function buildChamberFreshnessReport(
  input: BuildFreshnessReportInput,
): ChamberFreshnessReport {
  const alertLagDays = input.alertLagDays ?? DEFAULT_LAG_ALERT_DAYS;
  const onlyInSession = input.onlyInSession ?? true;
  const filtered = onlyInSession
    ? input.snapshots.filter((snapshot) => snapshot.inSession)
    : [...input.snapshots];

  const chambers: ChamberFreshnessRow[] = filtered
    .slice()
    .sort((a, b) => a.state.localeCompare(b.state) || a.chamber.localeCompare(b.chamber))
    .map((snapshot) => {
      const gap = input.gapsByChamber?.get(snapshot.chamber);
      const alertReasons: ChamberFreshnessAlertReason[] = [];

      // Reference activity day: latest known floor day or held call day.
      const latestActivity = maxDate(snapshot.lastFloorDay, snapshot.lastCallHeld);
      let lagDays: number | null = null;
      if (latestActivity !== null && snapshot.lastCallShown !== null) {
        lagDays = calendarDayDiff(snapshot.lastCallShown, latestActivity);
      } else if (latestActivity !== null && snapshot.lastCallShown === null) {
        lagDays = calendarDayDiff(latestActivity, input.today);
        if (lagDays === 0 && latestActivity <= input.today) {
          lagDays = 1;
        }
      }

      if (lagDays !== null && lagDays >= alertLagDays) {
        alertReasons.push('lag_exceeds_threshold');
      }
      if (
        snapshot.lastFloorDay !== null &&
        snapshot.lastFloorDay < input.today &&
        (snapshot.lastCallHeld === null || snapshot.lastCallHeld < snapshot.lastFloorDay)
      ) {
        alertReasons.push('floor_day_without_call');
      }
      if (snapshot.callsListed !== null && snapshot.callsHeld < snapshot.callsListed) {
        alertReasons.push('held_behind_listed');
      }
      if (snapshot.callsShown < snapshot.callsHeld) {
        alertReasons.push('shown_behind_held');
      }
      const missingNumbers = gap?.missingNumbers ?? [];
      if (gap !== undefined && gap.alarm) {
        alertReasons.push('numbered_roll_call_gap');
      }

      return {
        chamber: snapshot.chamber,
        state: snapshot.state,
        inSession: snapshot.inSession,
        lastFloorDay: snapshot.lastFloorDay,
        lastCallHeld: snapshot.lastCallHeld,
        lastCallShown: snapshot.lastCallShown,
        callsListed: snapshot.callsListed,
        callsHeld: snapshot.callsHeld,
        callsShown: snapshot.callsShown,
        lagDays,
        missingNumbers: [...missingNumbers],
        alert: alertReasons.length > 0,
        alertReasons,
      };
    });

  const alertCount = chambers.filter((row) => row.alert).length;
  return {
    generatedAt: input.generatedAt,
    today: input.today,
    alertLagDays,
    chambers,
    alertCount,
    alarm: alertCount > 0,
  };
}

/** Builds per-chamber snapshots for all chambers of `inSessionStates` from held and shown roll calls. */
export function snapshotsFromRollCalls(input: {
  readonly bodies: readonly RecordsBodyEntry[];
  readonly inSessionStates: ReadonlySet<string>;
  readonly heldRollCalls: readonly { readonly body_key: string; readonly vote_date: string }[];
  readonly shownRollCalls: readonly { readonly body_key: string; readonly vote_date: string }[];
  readonly floorDaysByChamber?: ReadonlyMap<string, readonly string[]>;
  readonly listedCountsByChamber?: ReadonlyMap<string, number>;
}): ChamberActivitySnapshot[] {
  const heldByChamber = new Map<string, { count: number; lastDate: string | null }>();
  for (const row of input.heldRollCalls) {
    const entry = heldByChamber.get(row.body_key) ?? { count: 0, lastDate: null };
    entry.count += 1;
    entry.lastDate = maxDate(entry.lastDate, row.vote_date);
    heldByChamber.set(row.body_key, entry);
  }
  const shownByChamber = new Map<string, { count: number; lastDate: string | null }>();
  for (const row of input.shownRollCalls) {
    const entry = shownByChamber.get(row.body_key) ?? { count: 0, lastDate: null };
    entry.count += 1;
    entry.lastDate = maxDate(entry.lastDate, row.vote_date);
    shownByChamber.set(row.body_key, entry);
  }

  const out: ChamberActivitySnapshot[] = [];
  for (const [state, stateBodies] of openstatesBodies(input.bodies)) {
    const inSession = input.inSessionStates.has(state);
    for (const body of stateBodies) {
      const held = heldByChamber.get(body.key) ?? { count: 0, lastDate: null };
      const shown = shownByChamber.get(body.key) ?? { count: 0, lastDate: null };
      const floorDays = input.floorDaysByChamber?.get(body.key) ?? [];
      const sortedFloorDays = [...floorDays].sort();
      const lastFloorDay = sortedFloorDays.at(-1) ?? held.lastDate;
      out.push({
        chamber: body.key,
        state,
        inSession,
        lastFloorDay,
        lastCallHeld: held.lastDate,
        lastCallShown: shown.lastDate,
        callsListed: input.listedCountsByChamber?.get(body.key) ?? null,
        callsHeld: held.count,
        callsShown: shown.count,
      });
    }
  }
  return out;
}

/** Formats the morning per-chamber freshness table (one line per chamber in session). */
export function formatChamberFreshnessTable(report: ChamberFreshnessReport): string {
  const lines = [
    'chamber | lastFloorDay | lastCallHeld | lastCallShown | listed | held | shown | lag | status',
  ];
  for (const row of report.chambers) {
    const status = row.alert ? `ALERT(${row.alertReasons.join(',')})` : 'ok';
    lines.push(
      [
        row.chamber,
        row.lastFloorDay ?? '-',
        row.lastCallHeld ?? '-',
        row.lastCallShown ?? '-',
        row.callsListed === null ? '-' : String(row.callsListed),
        String(row.callsHeld),
        String(row.callsShown),
        row.lagDays === null ? '-' : `${String(row.lagDays)}d`,
        status,
      ].join(' | '),
    );
  }
  return lines.join('\n');
}

/** Writes the chamber freshness report to pipeline storage. */
export async function writeChamberFreshnessReport(
  ctx: RunContext,
  report: ChamberFreshnessReport,
): Promise<void> {
  await writeRecordsState(ctx, CHAMBER_FRESHNESS_KEY, [report], ChamberFreshnessReportSchema);
}
