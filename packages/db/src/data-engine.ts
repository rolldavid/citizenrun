import type { EngineLookFile, EngineReport } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import type { Db, Tx } from './client.ts';
import { AppFlagMissingError } from './flags.ts';
import { dataEngineState } from './schema/data-ops.ts';
import { appFlags } from './schema/ops.ts';

// The switch of the data engine: the `data_engine_on` row of app_flags, set in the admin, and what
// the valve that carries it out last said. The worker brings the one to the `data` bucket and the
// other back from there.

const HOUR_MS = 3_600_000;
/** Alarms about work that did not run wait this long after the engine is on again. */
export const ENGINE_SETTLES_MS = 30 * HOUR_MS;
/** They wait for the catching up as well, but not for ever. */
export const ENGINE_CATCHES_UP_MS = 96 * HOUR_MS;

export type DataEngine = {
  readonly on: boolean;
  readonly changedAt: Date;
  /** The admin who set it; null while nobody has, or when that account is gone. */
  readonly changedBy: string | null;
  /** When the switch last reached the bucket; null when it never did. */
  readonly writtenAt: Date | null;
  /** When the valve last looked; null when it never did. */
  readonly lookedAt: Date | null;
  readonly problem: EngineLookFile['problem'];
  readonly report: EngineReport | null;
};

export async function readDataEngine(db: Db | Tx): Promise<DataEngine> {
  // index: app_flags_pkey, data_engine_state_pkey
  const [flag] = await db.select().from(appFlags).where(eq(appFlags.key, 'data_engine_on'));
  if (flag === undefined) {
    throw new AppFlagMissingError('data_engine_on');
  }
  const [state] = await db.select().from(dataEngineState);
  return {
    on: flag.enabled,
    changedAt: flag.updatedAt,
    changedBy: flag.updatedBy,
    writtenAt: state?.writtenAt ?? null,
    lookedAt: state?.lookedAt ?? null,
    problem: state?.problem ?? null,
    report: state?.report ?? null,
  };
}

/** Keeps what is given; the rest of the row stays. */
export async function saveDataEngineState(
  db: Db | Tx,
  known: Partial<Pick<DataEngine, 'writtenAt' | 'lookedAt' | 'problem' | 'report'>>,
): Promise<void> {
  if (Object.keys(known).length === 0) {
    return;
  }
  await db
    .insert(dataEngineState)
    .values({ id: 1, ...known })
    .onConflictDoUpdate({ target: dataEngineState.id, set: known });
}

/**
 * Whether a timer that fired at `fire` and left no run was missed. What the switch kept from running
 * was not: it is caught up. A switch nobody has set yet kept nothing from running.
 */
export function countsAsMissed(
  engine: Pick<DataEngine, 'on' | 'changedAt' | 'changedBy'>,
  fire: Date,
): boolean {
  if (engine.on && engine.changedBy === null) {
    return true;
  }
  return engine.on === fire.getTime() >= engine.changedAt.getTime();
}

/**
 * Whether work that did not run is no news: the engine is off, was turned on a short time ago, or
 * still catches up.
 */
export function engineQuiet(
  engine: Pick<DataEngine, 'on' | 'changedAt' | 'report'>,
  now: Date,
): boolean {
  if (!engine.on) {
    return true;
  }
  // Before the first change nobody turned it off, so there is nothing to wait for.
  const report = engine.report;
  if (report === null || report.switch_changed_at === null) {
    return false;
  }
  const since = now.getTime() - engine.changedAt.getTime();
  const wasOff = report.catch_up.total > 0 || report.state !== 'on';
  return (
    wasOff &&
    (since < ENGINE_SETTLES_MS || (report.state === 'catching_up' && since < ENGINE_CATCHES_UP_MS))
  );
}
