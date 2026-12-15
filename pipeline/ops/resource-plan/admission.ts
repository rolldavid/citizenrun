// The dispatch admission: which requested workflow dispatches may start now, and why the others
// wait. Pure and deterministic: the same requests, runs, windows and cooldowns give the same
// decisions. Every request gets exactly one decision, a held one says when to look again, and an
// invalid or empty scope is refused, never read as every state.
import type { RunGroup } from './workflow-facts.ts';

/** Live deadlines and filings, then current rosters and records, then corrections, then history. */
export const LANES = ['live', 'current', 'correction', 'history'] as const;
export type Lane = (typeof LANES)[number];

/** D-1025 item 2: concurrently running state jobs of one workflow, across its runs. */
export const STATE_JOB_CAP = 20;
/** A matrix runs at most this many state jobs at once (`max-parallel: 20`, D-1025). */
export const RUN_WIDTH = 20;

const STATE_CODE = /^[A-Z]{2}$/;

export type DispatchRequest = {
  /** The operation's identity, stable across attempts. */
  readonly id: string;
  readonly workflow: string;
  readonly command: string;
  /** The `states` input exactly as it would be dispatched. */
  readonly states: string;
  readonly lane: Lane;
  readonly requestedAt: string;
  /** The most its jobs can run, in minutes. */
  readonly minutes: number;
  /** The global resources it writes (fec-api-key, corpus-law-ledger, publish-full, ...). */
  readonly resources: readonly string[];
  /** The per-state resource its state jobs hold, or null for a job with no state group. */
  readonly stateResource: string | null;
  /** The hosts its requests reach that other jobs share. */
  readonly hosts: readonly string[];
};

/** A run in progress or waiting to start, scheduled or dispatched. */
export type ActiveRun = {
  readonly id: string;
  readonly workflow: string;
  readonly runGroup: string;
  readonly states: readonly string[];
  readonly stateResource: string | null;
  readonly resources: readonly string[];
  readonly endsBy: string;
};

/** A scheduled live read that is due: `*` for every state (the Monday run). */
export type LiveWindow = {
  readonly workflow: string;
  readonly state: string;
  readonly from: string;
  readonly to: string;
};

/** A host the fetcher must not ask again before `until` (Retry-After, back-off or a block). */
export type HostCooldown = { readonly host: string; readonly until: string };

export type AdmissionInput = {
  readonly now: string;
  readonly knownStates: readonly string[];
  readonly runGroups: Readonly<Record<string, RunGroup>>;
  readonly requests: readonly DispatchRequest[];
  readonly active: readonly ActiveRun[];
  readonly liveWindows: readonly LiveWindow[];
  readonly cooldowns: readonly HostCooldown[];
  /**
   * The global resources whose writers something across runners already keeps to one (a shared
   * GitHub group). Every other one is admitted one writer at a time: the serial fallback.
   */
  readonly coordinated: ReadonlySet<string>;
};

export type HoldReason =
  | 'run_group_busy'
  | 'state_busy'
  | 'live_window'
  | 'state_job_cap'
  | 'single_writer'
  | 'host_cooldown';
export type RejectReason =
  'empty_scope' | 'invalid_scope' | 'unknown_workflow' | 'history_all' | 'list_over_cap';

export type Decision =
  | {
      readonly id: string;
      readonly verdict: 'admit';
      readonly states: readonly string[];
      readonly runGroup: string;
    }
  | {
      readonly id: string;
      readonly verdict: 'hold';
      readonly reasons: readonly HoldReason[];
      readonly states: readonly string[];
      readonly runGroup: string;
      /** The earliest instant the reasons can have cleared; null when another decision must free it. */
      readonly notBefore: string | null;
    }
  | { readonly id: string; readonly verdict: 'reject'; readonly reasons: readonly RejectReason[] };

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function ms(iso: string): number {
  const value = Date.parse(iso);
  if (Number.isNaN(value)) throw new Error('not an instant');
  return value;
}

/** The states of a `states` input, or why it names none. `all` is every known state. */
export function parseScope(
  raw: string,
  known: readonly string[],
): { states: readonly string[] } | { reason: 'empty_scope' | 'invalid_scope' } {
  const trimmed = raw.trim();
  if (trimmed === '') return { reason: 'empty_scope' };
  if (trimmed === 'all') return { states: [...known].sort(byteOrder) };
  const parts = trimmed.split(',').map((part) => part.trim());
  if (parts.some((part) => !STATE_CODE.test(part) || !known.includes(part))) {
    return { reason: 'invalid_scope' };
  }
  return { states: [...new Set(parts)].sort(byteOrder) };
}

/** Named state lists of at most `size` each, in byte order: the bounded form of a wide scope. */
export function splitIntoLists(states: readonly string[], size: number = STATE_JOB_CAP): string[] {
  const sorted = [...new Set(states)].sort(byteOrder);
  const lists: string[] = [];
  for (let i = 0; i < sorted.length; i += size) {
    lists.push(sorted.slice(i, i + size).join(','));
  }
  return lists;
}

/** The run group a dispatch lands in, as the workflow's group expression computes it. */
export function dispatchRunGroup(group: RunGroup, command: string, states: string): string {
  const named = states !== 'all' && states !== '';
  return named && group.splitCommands.includes(command) ? `${group.name}-${states}` : group.name;
}

function overlaps(from: number, to: number, start: number, end: number): boolean {
  return start < to && end > from;
}

/** Decides every request, in lane order, then by request time, then by id. */
export function admit(input: AdmissionInput): Decision[] {
  const now = ms(input.now);
  const active: ActiveRun[] = [...input.active];
  const order = [...input.requests].sort(
    (a, b) =>
      LANES.indexOf(a.lane) - LANES.indexOf(b.lane) ||
      ms(a.requestedAt) - ms(b.requestedAt) ||
      byteOrder(a.id, b.id),
  );
  const decisions: Decision[] = [];
  for (const request of order) {
    const group = input.runGroups[request.workflow];
    if (group === undefined) {
      decisions.push({ id: request.id, verdict: 'reject', reasons: ['unknown_workflow'] });
      continue;
    }
    const scope = parseScope(request.states, input.knownStates);
    if ('reason' in scope) {
      decisions.push({ id: request.id, verdict: 'reject', reasons: [scope.reason] });
      continue;
    }
    const rejects: RejectReason[] = [];
    // A history run for every state keeps the workflow's own group, so every live run would
    // wait behind it (D-1025 item 1, D-1029 item 2): history is dispatched in named lists.
    if (request.command === 'history' && request.states.trim() === 'all')
      rejects.push('history_all');
    const named = request.states.trim() !== 'all';
    if (request.stateResource !== null && named && scope.states.length > STATE_JOB_CAP) {
      rejects.push('list_over_cap');
    }
    if (rejects.length > 0) {
      decisions.push({ id: request.id, verdict: 'reject', reasons: rejects });
      continue;
    }
    const runGroup = dispatchRunGroup(group, request.command, request.states.trim());
    const end = now + request.minutes * 60_000;
    const reasons = new Set<HoldReason>();
    // The latest instant a reason clears; `open` when one clears only as another decision frees it.
    const wait: { at: number | null; open: boolean } = { at: null, open: false };
    const until = (instant: number | null): void => {
      if (instant === null) {
        wait.open = true;
      } else {
        wait.at = Math.max(wait.at ?? instant, instant);
      }
    };

    for (const run of active) {
      if (run.runGroup === runGroup) {
        reasons.add('run_group_busy');
        until(ms(run.endsBy));
      }
      if (
        request.stateResource !== null &&
        run.stateResource === request.stateResource &&
        run.states.some((state) => scope.states.includes(state))
      ) {
        reasons.add('state_busy');
        until(ms(run.endsBy));
      }
      for (const resource of request.resources) {
        if (!input.coordinated.has(resource) && run.resources.includes(resource)) {
          reasons.add('single_writer');
          until(ms(run.endsBy));
        }
      }
    }

    if (request.lane !== 'live') {
      for (const window of input.liveWindows) {
        if (window.workflow !== request.workflow) continue;
        if (window.state !== '*' && !scope.states.includes(window.state)) continue;
        if (overlaps(now, end, ms(window.from), ms(window.to))) {
          reasons.add('live_window');
          until(ms(window.to));
        }
      }
    }

    if (request.stateResource !== null) {
      const width = (count: number): number => Math.min(count, RUN_WIDTH);
      let running = 0;
      for (const run of active) {
        if (run.workflow === request.workflow && run.stateResource !== null) {
          running += width(run.states.length);
        }
      }
      for (const window of input.liveWindows) {
        if (window.workflow !== request.workflow) continue;
        if (!overlaps(now, end, ms(window.from), ms(window.to))) continue;
        running += width(window.state === '*' ? input.knownStates.length : 1);
      }
      if (running + width(scope.states.length) > STATE_JOB_CAP) {
        reasons.add('state_job_cap');
        const ends = active
          .filter((run) => run.workflow === request.workflow && run.stateResource !== null)
          .map((run) => ms(run.endsBy));
        until(ends.length === 0 ? null : Math.min(...ends));
      }
    }

    for (const cooldown of input.cooldowns) {
      if (request.hosts.includes(cooldown.host) && ms(cooldown.until) > now) {
        reasons.add('host_cooldown');
        until(ms(cooldown.until));
      }
    }

    if (reasons.size === 0) {
      decisions.push({ id: request.id, verdict: 'admit', states: scope.states, runGroup });
      active.push({
        id: request.id,
        workflow: request.workflow,
        runGroup,
        states: request.stateResource === null ? [] : scope.states,
        stateResource: request.stateResource,
        resources: request.resources,
        endsBy: new Date(end).toISOString(),
      });
      continue;
    }
    decisions.push({
      id: request.id,
      verdict: 'hold',
      reasons: [...reasons].sort(byteOrder),
      states: scope.states,
      runGroup,
      notBefore: wait.open || wait.at === null ? null : new Date(wait.at).toISOString(),
    });
  }
  return decisions;
}

/**
 * The ways the decisions fail to account for the requests: a request with no decision or with
 * two, a decision for no request, or an admitted or held request whose states are not exactly the
 * ones it asked for. Empty when every requested scope has exactly one disposition.
 */
export function partitionProblems(
  requests: readonly DispatchRequest[],
  decisions: readonly Decision[],
  known: readonly string[],
): string[] {
  const problems: string[] = [];
  const counts = new Map<string, number>();
  for (const decision of decisions) counts.set(decision.id, (counts.get(decision.id) ?? 0) + 1);
  for (const request of requests) {
    const count = counts.get(request.id) ?? 0;
    if (count !== 1) problems.push(`${request.id}: ${String(count)} decisions`);
    const decision = decisions.find((entry) => entry.id === request.id);
    if (decision === undefined || decision.verdict === 'reject') continue;
    const scope = parseScope(request.states, known);
    const asked = 'states' in scope ? scope.states.join(',') : '';
    if (decision.states.join(',') !== asked) problems.push(`${request.id}: states changed`);
  }
  for (const id of counts.keys()) {
    if (!requests.some((request) => request.id === id)) problems.push(`${id}: no request`);
  }
  return problems.sort(byteOrder);
}
