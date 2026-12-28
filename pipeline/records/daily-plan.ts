// `records-daily-plan`: the states the daily states job reads, printed as `states=<JSON array>`
// for the workflow's matrix. A state is planned when any of three session signals (daily file /
// dump sessions, source session list, or 2027 session calendar) says a session is open, when a
// session ended within the 60-day post-session signing/veto window, when the daily crawl saw its
// roll-call listing change since its last daily run, or when its session status is unknown between
// December 1 and June 30. Fails loudly (naming every missing state) when a state in session lacks
// a daily file or calendar row.
import { readChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import type { RunContext } from '../lib/runner.ts';
import type { DailyRecordsFile } from './daily-file.ts';
import { findingRebuilds } from './finding-refresh.ts';
import { membershipRebuilds } from './membership-refresh.ts';
import { openstatesBodies, readDailyMeta } from './openstates.ts';
import type { SessionWindow } from './session-calendar.ts';

export type { SessionWindow } from './session-calendar.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days after a session's end date to keep planning a state for governor signings and vetoes. */
export const POST_SESSION_SIGNING_DAYS = 60;

/** Raised when one or more states in session lack a daily records file or a session calendar row. */
export class MissingDailySessionError extends Error {
  override readonly name = 'MissingDailySessionError';
  readonly missingDailyFiles: readonly string[];
  readonly missingCalendarRows: readonly string[];
  readonly states: readonly string[];

  constructor(missingDailyFiles: readonly string[], missingCalendarRows: readonly string[]) {
    const states = [...new Set([...missingDailyFiles, ...missingCalendarRows])].sort();
    const parts: string[] = [];
    if (missingDailyFiles.length > 0) {
      parts.push(`missing daily file for in-session state(s): ${missingDailyFiles.join(', ')}`);
    }
    if (missingCalendarRows.length > 0) {
      parts.push(`missing calendar row for in-session state(s): ${missingCalendarRows.join(', ')}`);
    }
    super(`records-daily-plan failed: ${parts.join('; ')}`);
    this.missingDailyFiles = [...missingDailyFiles];
    this.missingCalendarRows = [...missingCalendarRows];
    this.states = states;
  }
}

function isoDateDiffDays(fromDate: string, toDate: string): number {
  const fromMs = Date.parse(`${fromDate}T00:00:00.000Z`);
  const toMs = Date.parse(`${toDate}T00:00:00.000Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return Number.POSITIVE_INFINITY;
  return Math.floor((toMs - fromMs) / DAY_MS);
}

/** True when any window in `sessions` holds `today`: started, and not ended before it. */
export function isWindowOpen(sessions: readonly SessionWindow[], today: string): boolean {
  return sessions.some(
    (session) => session.start <= today && (session.end === null || today <= session.end),
  );
}

/** True when one of the file's sessions holds `today`: started, and not ended before it. */
export function inSession(file: DailyRecordsFile, today: string): boolean {
  return isWindowOpen(file.openstates.sessions, today);
}

/**
 * True when any session in `sessions` ended before `today` and `today` is still within
 * `windowDays` calendar days (default 60) after its end date, so post-session governor signings
 * and vetoes continue to be read daily.
 */
export function isWithinPostSessionWindow(
  sessions: readonly SessionWindow[],
  today: string,
  windowDays: number = POST_SESSION_SIGNING_DAYS,
): boolean {
  if (windowDays <= 0) return false;
  return sessions.some((session) => {
    if (session.end === null || session.end >= today) return false;
    const elapsed = isoDateDiffDays(session.end, today);
    return elapsed > 0 && elapsed <= windowDays;
  });
}

/** True when one of the file's sessions ended within the post-session signing window (`windowDays`). */
export function inPostSessionSigningWindow(
  file: DailyRecordsFile,
  today: string,
  windowDays: number = POST_SESSION_SIGNING_DAYS,
): boolean {
  return isWithinPostSessionWindow(file.openstates.sessions, today, windowDays);
}

/**
 * True from December 1 through June 30, when state legislatures with unknown session schedules
 * are treated as open by default so a missing session announcement never causes a silent skip.
 */
export function isUnknownSessionOpenSeason(today: string): boolean {
  const mmdd = today.slice(5, 10);
  return mmdd >= '12-01' || mmdd <= '06-30';
}

/** True when a change event is the state's roll-call listing changing (not a page gone). */
export function isListingChange(file: DailyRecordsFile, event: ChangeEvent): boolean {
  if (event.kind === 'gone') return false;
  return (
    event.url === file.own_source.listing_url ||
    (event.page_kind === 'roll_calls' && event.host === file.own_source.host)
  );
}

export type DailyPlanInput = {
  readonly files: ReadonlyMap<string, DailyRecordsFile>;
  readonly bodies: readonly RecordsBodyEntry[];
  readonly today: string;
  /** The states whose listing changed since their last daily run. */
  readonly changed: ReadonlySet<string>;
  /** Signal 1 override/supplement: session windows read from the latest Open States dump. */
  readonly dumpSessions?: ReadonlyMap<string, readonly SessionWindow[]>;
  /** Signal 2: live session windows reported by the source's session list. */
  readonly sourceSessions?: ReadonlyMap<string, readonly SessionWindow[]>;
  /** Signal 3: verified session calendar windows (e.g. SESSION_CALENDAR_2027). */
  readonly calendar?: ReadonlyMap<string, readonly SessionWindow[]>;
  /** States whose session status is currently unknown (treated as open from Dec 1 to Jun 30). */
  readonly unknownSessions?: ReadonlySet<string>;
  /** Days after adjournment to keep planning states for signings/vetoes (default: 60). */
  readonly postSessionSigningDays?: number;
  /**
   * When true (or automatically when `dumpSessions`, `sourceSessions`, or `calendar` is supplied),
   * fails loudly with `MissingDailySessionError` naming any state in session that lacks a daily
   * file or calendar row.
   */
  readonly strictMissing?: boolean;
};

/**
 * The planned states, in bodies.yaml's `sort` order.
 * Plans a state whenever ANY of the three session signals (daily file / dump, source session list,
 * or session calendar) says a session is open, when a session ended within the 60-day post-session
 * signing window, when its status is unknown during Dec 1–Jun 30, or when its listing changed.
 * Fails loudly naming the missing state(s) whenever a state in session lacks a daily file or
 * calendar row (when strict validation or multi-signal inputs are active).
 */
export function planDailyStates(input: DailyPlanInput): string[] {
  const signingDays = input.postSessionSigningDays ?? POST_SESSION_SIGNING_DAYS;
  const strict =
    input.strictMissing ??
    (input.calendar !== undefined ||
      input.sourceSessions !== undefined ||
      input.dumpSessions !== undefined ||
      (input.unknownSessions !== undefined && input.unknownSessions.size > 0));
  const unknownSeason = isUnknownSessionOpenSeason(input.today);

  const missingDailyFiles: string[] = [];
  const missingCalendarRows: string[] = [];
  const out: string[] = [];

  for (const state of openstatesBodies(input.bodies).keys()) {
    const file = input.files.get(state);
    const dumpWindows = input.dumpSessions?.get(state) ?? file?.openstates.sessions ?? [];
    const sourceWindows = input.sourceSessions?.get(state) ?? [];
    const calendarWindows = input.calendar?.get(state) ?? [];

    const openInDump = isWindowOpen(dumpWindows, input.today);
    const openInSource = isWindowOpen(sourceWindows, input.today);
    const openInCalendar = isWindowOpen(calendarWindows, input.today);
    const openByUnknown = unknownSeason && (input.unknownSessions?.has(state) ?? false);
    const sessionOpen = openInDump || openInSource || openInCalendar || openByUnknown;

    const inSigningWindow =
      isWithinPostSessionWindow(dumpWindows, input.today, signingDays) ||
      isWithinPostSessionWindow(sourceWindows, input.today, signingDays) ||
      isWithinPostSessionWindow(calendarWindows, input.today, signingDays);

    if (strict && sessionOpen) {
      if (file === undefined) missingDailyFiles.push(state);
      if (input.calendar !== undefined && !input.calendar.has(state)) {
        missingCalendarRows.push(state);
      }
    }

    if (file === undefined) continue;
    if (sessionOpen || inSigningWindow || input.changed.has(state)) {
      out.push(state);
    }
  }

  if (missingDailyFiles.length > 0 || missingCalendarRows.length > 0) {
    throw new MissingDailySessionError(missingDailyFiles, missingCalendarRows);
  }
  return out;
}

/** States currently inside the 60-day post-session signing/veto window (and not in active session). */
export function postSessionSigningStates(
  files: ReadonlyMap<string, DailyRecordsFile>,
  bodies: readonly RecordsBodyEntry[],
  today: string,
  windowDays: number = POST_SESSION_SIGNING_DAYS,
): string[] {
  const out: string[] = [];
  for (const state of openstatesBodies(bodies).keys()) {
    const file = files.get(state);
    if (file === undefined) continue;
    if (!inSession(file, today) && inPostSessionSigningWindow(file, today, windowDays)) {
      out.push(state);
    }
  }
  return out;
}

/**
 * The states whose roll-call listing changed after their last daily run (its report's
 * `finished_at`), or in the day before the run when they have none.
 */
export async function listingChanges(
  ctx: RunContext,
  files: ReadonlyMap<string, DailyRecordsFile>,
  bodies: readonly RecordsBodyEntry[],
): Promise<ReadonlySet<string>> {
  const out = new Set<string>();
  for (const state of openstatesBodies(bodies).keys()) {
    const file = files.get(state);
    if (file === undefined) continue;
    const meta = await readDailyMeta(ctx, state);
    const since = meta?.finished_at ?? new Date(ctx.now.getTime() - DAY_MS).toISOString();
    const sinceMs = Date.parse(since);
    for await (const event of readChangeEvents(ctx, state, since.slice(0, 10))) {
      if (Date.parse(event.observed_at) > sinceMs && isListingChange(file, event)) {
        out.add(state);
        break;
      }
    }
  }
  return out;
}

export type RunDailyPlanOptions = {
  readonly dumpSessions?: ReadonlyMap<string, readonly SessionWindow[]>;
  readonly sourceSessions?: ReadonlyMap<string, readonly SessionWindow[]>;
  readonly calendar?: ReadonlyMap<string, readonly SessionWindow[]>;
  readonly unknownSessions?: ReadonlySet<string>;
  readonly postSessionSigningDays?: number;
  readonly strictMissing?: boolean;
};

/** The planned states and the line `records-daily-plan` prints. */
export async function runDailyPlan(
  ctx: RunContext,
  files: ReadonlyMap<string, DailyRecordsFile>,
  bodies: readonly RecordsBodyEntry[],
  opts: RunDailyPlanOptions = {},
): Promise<{
  readonly states: readonly string[];
  readonly line: string;
  readonly build: readonly string[];
}> {
  const changed = await listingChanges(ctx, files, bodies);
  const states = planDailyStates({
    files,
    bodies,
    today: ctx.today,
    changed,
    ...(opts.dumpSessions !== undefined ? { dumpSessions: opts.dumpSessions } : {}),
    ...(opts.sourceSessions !== undefined ? { sourceSessions: opts.sourceSessions } : {}),
    ...(opts.calendar !== undefined ? { calendar: opts.calendar } : {}),
    ...(opts.unknownSessions !== undefined ? { unknownSessions: opts.unknownSessions } : {}),
    ...(opts.postSessionSigningDays !== undefined
      ? { postSessionSigningDays: opts.postSessionSigningDays }
      : {}),
    ...(opts.strictMissing !== undefined ? { strictMissing: opts.strictMissing } : {}),
  });
  const rebuild = await findingRebuilds(ctx, bodies, states);
  const selected = new Set([...states, ...rebuild]);
  const changes = await membershipRebuilds(
    ctx,
    bodies,
    [...openstatesBodies(bodies).keys()].filter((state) => !selected.has(state)),
  );
  ctx.log.info('records.daily_plan', {
    rosterRefresh: changes.length,
    labelRefresh: rebuild.length,
    files: files.size,
    changed: changed.size,
    planned: states.length,
  });
  return {
    states,
    build: [...states, ...rebuild, ...changes],
    line: `states=${JSON.stringify(states)}`,
  };
}
