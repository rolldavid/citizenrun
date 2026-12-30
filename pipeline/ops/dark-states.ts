// Dark-state and half-dark-state results alarm: classifies each state's vote days over the last
// 120 days from stored pipeline artifacts, enforces dated silences, and builds one daily ops.alert
// payload listing newly dark states first.
import { toDayNumber } from '@citizenrun/rules';
import { IsoDateSchema, StateCodeSchema, text } from '@citizenrun/shared';
import type { OpsAlertKind } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';

/** How many days after an election a vote day remains in the results monitoring window. */
export const DARK_LOOKBACK_DAYS = 120;
/** Days after election day before 0 contests triggers a dark-state alarm. */
export const DARK_AFTER_DAYS = 14;
/** Days before the earliest term start when 0 contests triggers a dark-state alarm immediately. */
export const DARK_TERM_START_LEAD_DAYS = 10;
/** Days past statutory certification before low placement triggers a half-dark alarm. */
export const HALF_DARK_AFTER_CERT_DAYS = 14;
/** Minimum share of voted offices placed before a state is flagged half-dark (10%). */
export const HALF_DARK_MIN_PLACED_RATIO = 0.1;
/** Bucket key recording the last daily dark-state alert date and previously alerted state-dates. */
export const DARK_ALERT_STATE_KEY = 'pipeline-state/ops/results-dark-alert.json';
/** Maximum summary lines carried in one ops.alert payload (each <= 120 chars). */
export const DARK_ALERT_SUMMARY_LINES = 5;

export const VOTE_DAY_REASONS = [
  'not_posted',
  'refused',
  'terms',
  'no_browser',
  'failed',
  'no_address',
  'not_run',
] as const;
export type VoteDayReason = (typeof VOTE_DAY_REASONS)[number];

export type DarkStateStatus = 'fine' | 'dark' | 'half_dark';

export type VoteDayMetrics = {
  readonly state: string;
  readonly election_date: string;
  readonly days_since: number;
  readonly offices_voted: number;
  readonly first_term_start: string | null;
  readonly certification_date: string | null;
  readonly sources: readonly string[];
  readonly files_stored: number;
  readonly contests: number;
  readonly placed: number;
  readonly last_good_read: string | null;
  readonly reason: VoteDayReason | null;
  readonly host: string | null;
};

export type VoteDayStatus = VoteDayMetrics & {
  readonly status: DarkStateStatus;
};

/**
 * A temporary silence entry suppressing dark-state alerts for one state (optionally scoped to one
 * election date). Every silence MUST declare an `until` end date; once `today > until`, the
 * silence expires and no longer suppresses alerts.
 */
export const DarkStateSilenceSchema = z.strictObject({
  state: StateCodeSchema,
  election_date: IsoDateSchema.optional(),
  until: IsoDateSchema,
  reason: text(300),
});
export type DarkStateSilence = z.infer<typeof DarkStateSilenceSchema>;

export const DarkStateAlertStateSchema = z.strictObject({
  last_alert_date: IsoDateSchema.nullable(),
  known_keys: z.array(z.string().max(40)).max(500),
});
export type DarkStateAlertState = z.infer<typeof DarkStateAlertStateSchema>;

export type DarkStateAlertPayload = {
  readonly kind: Extract<OpsAlertKind, 'results_dark_states'>;
  readonly values: Readonly<Record<string, string | number | boolean | null>>;
};

export type DarkStateAlertDecision = {
  readonly shouldSend: boolean;
  readonly reason: 'send' | 'no_active_findings' | 'already_alerted_today';
  readonly active: readonly VoteDayStatus[];
  readonly silenced: readonly VoteDayStatus[];
  readonly expiredSilences: readonly DarkStateSilence[];
  readonly newKeys: readonly string[];
  readonly payload: DarkStateAlertPayload | null;
  readonly nextState: DarkStateAlertState;
};

/** Stable key identifying one state + vote day pair (`AR|2026-11-03`). */
export function voteDayAlertKey(item: Pick<VoteDayMetrics, 'state' | 'election_date'>): string {
  return `${item.state}|${item.election_date}`;
}

/**
 * Classifies one state's vote day:
 * - `dark`: `offices_voted > 0`, `contests === 0` for that vote day, AND (`days_since >= 14` OR
 *   `first_term_start` is within 10 days of `today`).
 * - `half_dark`: not dark, `offices_voted > 0`, at least 14 days past `certification_date`, AND
 *   `placed / offices_voted < 0.10`.
 * - `fine`: otherwise.
 */
export function classifyVoteDay(
  metrics: Pick<
    VoteDayMetrics,
    | 'offices_voted'
    | 'contests'
    | 'placed'
    | 'days_since'
    | 'first_term_start'
    | 'certification_date'
  >,
  today: string,
): DarkStateStatus {
  if (metrics.offices_voted <= 0) return 'fine';
  const todayDay = toDayNumber(today);
  if (metrics.contests === 0) {
    const termSoon =
      metrics.first_term_start !== null &&
      toDayNumber(metrics.first_term_start) - todayDay <= DARK_TERM_START_LEAD_DAYS;
    if (metrics.days_since >= DARK_AFTER_DAYS || termSoon) {
      return 'dark';
    }
    return 'fine';
  }
  if (
    metrics.certification_date !== null &&
    todayDay - toDayNumber(metrics.certification_date) >= HALF_DARK_AFTER_CERT_DAYS &&
    metrics.placed / metrics.offices_voted < HALF_DARK_MIN_PLACED_RATIO
  ) {
    return 'half_dark';
  }
  return 'fine';
}

/** True when a dated silence entry is still active on `today` (expired when `today > until`). */
export function isSilenceActive(silence: DarkStateSilence, today: string): boolean {
  return today <= silence.until;
}

function silenceMatches(
  silence: DarkStateSilence,
  finding: Pick<VoteDayMetrics, 'state' | 'election_date'>,
): boolean {
  if (silence.state !== finding.state) return false;
  return silence.election_date === undefined || silence.election_date === finding.election_date;
}

/** Filters dark/half-dark findings against dated silences, returning active, silenced, and expired entries. */
export function filterDarkFindings(
  statuses: readonly VoteDayStatus[],
  silences: readonly DarkStateSilence[],
  today: string,
): {
  readonly active: readonly VoteDayStatus[];
  readonly silenced: readonly VoteDayStatus[];
  readonly expiredSilences: readonly DarkStateSilence[];
} {
  const activeSilences = silences.filter((s) => isSilenceActive(s, today));
  const expiredSilences = silences.filter((s) => !isSilenceActive(s, today));
  const active: VoteDayStatus[] = [];
  const silenced: VoteDayStatus[] = [];
  for (const item of statuses) {
    if (item.status === 'fine') continue;
    if (activeSilences.some((s) => silenceMatches(s, item))) {
      silenced.push(item);
    } else {
      active.push(item);
    }
  }
  return { active, silenced, expiredSilences };
}

function trimLine(raw: string, maxLen = 115): string {
  return raw.length <= maxLen ? raw : `${raw.slice(0, maxLen - 1)}…`;
}

function formatFindingSummary(item: VoteDayStatus, isNew: boolean): string {
  const tag = isNew ? 'NEW ' : '';
  const kind = item.status === 'dark' ? 'dark' : 'half-dark';
  const reason = item.reason ?? 'unknown';
  const counts = `${String(item.placed)}/${String(item.offices_voted)} placed, ${String(item.contests)} contests`;
  return trimLine(`${tag}${item.state} ${item.election_date} (${kind}: ${reason}; ${counts})`);
}

/**
 * Evaluates all vote-day statuses for `today`, applies dated silences, sorts newly dark/half-dark
 * states ahead of ongoing ones, enforces the one-alert-per-day cap, and builds the `ops.alert`
 * payload when an alert is due. Pure.
 */
export function buildDarkStatesAlert(input: {
  readonly statuses: readonly VoteDayStatus[];
  readonly today: string;
  readonly silences?: readonly DarkStateSilence[];
  readonly previousState?: DarkStateAlertState | null;
}): DarkStateAlertDecision {
  const previous = input.previousState ?? { last_alert_date: null, known_keys: [] };
  const prevKnown = new Set(previous.known_keys);
  const { active, silenced, expiredSilences } = filterDarkFindings(
    input.statuses,
    input.silences ?? [],
    input.today,
  );

  if (active.length === 0) {
    return {
      shouldSend: false,
      reason: 'no_active_findings',
      active: [],
      silenced,
      expiredSilences,
      newKeys: [],
      payload: null,
      nextState: {
        last_alert_date: previous.last_alert_date,
        known_keys: [],
      },
    };
  }

  const ordered = [...active].sort((a, b) => {
    const aNew = prevKnown.has(voteDayAlertKey(a)) ? 1 : 0;
    const bNew = prevKnown.has(voteDayAlertKey(b)) ? 1 : 0;
    if (aNew !== bNew) return aNew - bNew;
    const aRank = a.status === 'dark' ? 0 : 1;
    const bRank = b.status === 'dark' ? 0 : 1;
    if (aRank !== bRank) return aRank - bRank;
    if (a.state !== b.state) return a.state < b.state ? -1 : 1;
    return a.election_date < b.election_date ? -1 : a.election_date > b.election_date ? 1 : 0;
  });

  const newKeys = ordered.map((item) => voteDayAlertKey(item)).filter((key) => !prevKnown.has(key));
  const currentKeys = ordered.map((item) => voteDayAlertKey(item));

  if (previous.last_alert_date === input.today) {
    return {
      shouldSend: false,
      reason: 'already_alerted_today',
      active: ordered,
      silenced,
      expiredSilences,
      newKeys,
      payload: null,
      nextState: {
        last_alert_date: previous.last_alert_date,
        known_keys: [...new Set([...previous.known_keys, ...currentKeys])].sort(),
      },
    };
  }

  const darkStates = ordered.filter((item) => item.status === 'dark').map((item) => item.state);
  const halfDarkStates = ordered
    .filter((item) => item.status === 'half_dark')
    .map((item) => item.state);
  const values: Record<string, string | number | boolean | null> = {
    date: input.today,
    darkCount: darkStates.length,
    halfDarkCount: halfDarkStates.length,
    newCount: newKeys.length,
    darkStates: trimLine([...new Set(darkStates)].join(', ') || 'none'),
    halfDarkStates: trimLine([...new Set(halfDarkStates)].join(', ') || 'none'),
  };
  ordered.slice(0, DARK_ALERT_SUMMARY_LINES).forEach((item, index) => {
    values[`line${String(index + 1)}`] = formatFindingSummary(
      item,
      !prevKnown.has(voteDayAlertKey(item)),
    );
  });

  return {
    shouldSend: true,
    reason: 'send',
    active: ordered,
    silenced,
    expiredSilences,
    newKeys,
    payload: { kind: 'results_dark_states', values },
    nextState: {
      last_alert_date: input.today,
      known_keys: [...new Set(currentKeys)].sort(),
    },
  };
}

/**
 * Persists daily alert state in the bucket and dispatches at most one daily `ops.alert` payload
 * listing all active dark and half-dark states (new ones first).
 */
export async function dispatchDarkStatesAlert(
  ctx: RunContext,
  statuses: readonly VoteDayStatus[],
  opts: {
    readonly silences?: readonly DarkStateSilence[];
    readonly sendAlert?: (payload: DarkStateAlertPayload) => Promise<void>;
  } = {},
): Promise<DarkStateAlertDecision> {
  const previousState = await ctx.bucket.getJson(DARK_ALERT_STATE_KEY, DarkStateAlertStateSchema);
  const decision = buildDarkStatesAlert({
    statuses,
    today: ctx.today,
    ...(opts.silences === undefined ? {} : { silences: opts.silences }),
    previousState,
  });

  if (decision.expiredSilences.length > 0) {
    ctx.log.warn('results_state.silence_expired', {
      today: ctx.today,
      count: decision.expiredSilences.length,
      states: decision.expiredSilences.map((s) => `${s.state}:${s.until}`),
    });
  }

  if (decision.shouldSend && decision.payload !== null) {
    ctx.log.warn('ops.alert', {
      kind: decision.payload.kind,
      ...decision.payload.values,
    });
    if (opts.sendAlert !== undefined) {
      await opts.sendAlert(decision.payload);
    }
    await ctx.bucket.putJson(DARK_ALERT_STATE_KEY, decision.nextState, DarkStateAlertStateSchema);
  } else if (
    decision.reason === 'no_active_findings' &&
    previousState !== null &&
    previousState.known_keys.length > 0
  ) {
    await ctx.bucket.putJson(DARK_ALERT_STATE_KEY, decision.nextState, DarkStateAlertStateSchema);
  }

  return decision;
}
