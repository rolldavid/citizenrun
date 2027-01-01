// PIPE-records-bodies: the body registry's coverage, stage, audit status and as-of date, and the
// `record_bodies` row built from them. Pure functions over typed inputs: no clock, environment,
// network or file. Every body-specific value is data in data/records/bodies.yaml (INV-76).
import { BRecordBodySchema } from '@citizenrun/shared/kinds';
import type { BRecordBody } from '@citizenrun/shared/kinds';
import type {
  LegistarClientsFile,
  RecordsAuditsFile,
  RecordsBodyEntry,
} from '../lib/data-files.ts';
import type { MinutesAuditsFile } from '../lib/data-files-minutes.ts';
import type { MinutesBody } from './minutes-index.ts';
import { MINUTES_MOTION_RULES } from './minutes-policy.ts';

type AuditRun = RecordsAuditsFile['runs'][number];
type Stage = BRecordBody['stage'];

/**
 * A body entry as the build reads it: a `bodies.yaml` entry, or a minutes body of
 * `minutes-bodies/<ST>.json` whose source is `minutes` (12a 1.3, D-942 O-Q).
 */
export type BodyEntry = Omit<RecordsBodyEntry, 'source'> & {
  readonly source: RecordsBodyEntry['source'] | 'minutes';
};

/** One row of a body's published motion-rule table. */
export type MotionRuleRow = NonNullable<BRecordBody['motion_rules']>[number];

/** The recall check that opens a body's topics: the latest run an agent recorded (D-579, D-1238). */
export type RecallState =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'agent_run';
      readonly runId: string;
      readonly drawnOn: string;
      readonly drawn: number;
      readonly misses: number;
      readonly passed: boolean;
    };

/** The owner's audit: the latest run the owner recorded (PC12A-47). */
export type AuditState = {
  readonly status: 'none' | 'in_progress' | 'passed' | 'failed';
  readonly auditedOn: string | null;
  readonly runId: string | null;
};

export type BodyCoverage = {
  readonly coverage: 'votes' | 'no_vote_data' | 'documents_only' | 'no_recorded_votes';
  readonly reason: string | null;
};

export type BodyChecks = {
  readonly coverage: BodyCoverage;
  readonly motionRulesPass: boolean;
  readonly recall: RecallState;
  readonly members: { readonly complete: number; readonly total: number };
  readonly audit: AuditState;
};

export type BodyHold =
  | 'no_votes'
  | 'motion_rules'
  | 'recall_missing'
  | 'recall_failed'
  | 'members_incomplete'
  | 'audit_not_passed'
  | 'target';

export type BodyRowInput = {
  readonly entry: BodyEntry;
  readonly checks: BodyChecks;
  readonly today: string;
  readonly asOf: string | null;
  readonly composition: BRecordBody['composition'];
  readonly asymmetry: BRecordBody['asymmetry'];
  readonly motionRules: {
    readonly rows: readonly MotionRuleRow[];
    /** Null for a local body, which has no motion-rule file. */
    readonly version: string | null;
  } | null;
  readonly previous: {
    readonly listedOn: string | null;
    readonly directedOn: string | null;
  } | null;
};

/** A recall run passes with fewer than this many measures that belong under a topic (D-579). */
const RECALL_MISS_LIMIT = 2;

/** A body with fewer published votes than this stays `off` (D-1238). */
export const PUBLISHED_VOTES_MIN = 20;

const STAGE_RANK: Readonly<Record<Stage, number>> = { off: 0, listed: 1, directed: 2 };

/** The latest run recorded by `by`, by `drawn_on`; on a tie the later in the file. */
function latestRun(file: RecordsAuditsFile | null, by: AuditRun['recall_by']): AuditRun | null {
  let latest: AuditRun | null = null;
  for (const run of file?.runs ?? []) {
    if (run.recall_by === by && (latest === null || run.drawn_on >= latest.drawn_on)) {
      latest = run;
    }
  }
  return latest;
}

/** The agent's recall check: the latest `recall_by: agent` run, passed with fewer than two misses. */
export function recallState(file: RecordsAuditsFile | null): RecallState {
  const run = latestRun(file, 'agent');
  if (run === null) {
    return { kind: 'none' };
  }
  const misses = run.recall.filter((entry) => entry.belongs_under !== null).length;
  return {
    kind: 'agent_run',
    runId: run.run_id,
    drawnOn: run.drawn_on,
    drawn: run.recall.length,
    misses,
    passed: misses < RECALL_MISS_LIMIT,
  };
}

/**
 * The owner's audit: the latest `recall_by: owner` run's result. An agent's run never sets it.
 * `auditedOn` is a passed run's `composition_signed_on`, the last of the acts the pass rule needs.
 */
export function auditState(file: RecordsAuditsFile | null): AuditState {
  const run = latestRun(file, 'owner');
  if (run === null) {
    return { status: 'none', auditedOn: null, runId: null };
  }
  return {
    status: run.result,
    auditedOn: run.result === 'passed' ? run.composition_signed_on : null,
    runId: run.run_id,
  };
}

/**
 * Coverage for the whole window: an entry that is not `votes` keeps its own (a `documents_only`
 * body keeps its `minutes_url` through recordBodyRow); otherwise what the adapter wrote decides: a
 * missing output is `no_vote_data` (`adapter_output_missing`), a local adapter's failure is
 * `no_vote_data` with its reason passed through (PC12B-52), and an output with no roll call with a
 * member vote is `no_vote_data` (`no_member_votes`); never stale rows.
 */
export function bodyCoverage(
  entry: BodyEntry,
  adapter: {
    readonly rollCallsWithMemberVotes: number;
    readonly failure?: { readonly reason: string } | null;
  } | null,
): BodyCoverage {
  if (entry.coverage !== 'votes') {
    return { coverage: entry.coverage, reason: entry.coverage_reason };
  }
  if (adapter === null) {
    return { coverage: 'no_vote_data', reason: 'adapter_output_missing' };
  }
  if (adapter.failure !== undefined && adapter.failure !== null) {
    return { coverage: 'no_vote_data', reason: adapter.failure.reason };
  }
  if (adapter.rollCallsWithMemberVotes === 0) {
    return { coverage: 'no_vote_data', reason: 'no_member_votes' };
  }
  return { coverage: 'votes', reason: null };
}

/** The longest example a motion-rule row keeps (MotionRuleRowSchema) and the examples a row lists. */
const EXAMPLE_MAX = 300;
const EXAMPLES_PER_ROW = 10;

/**
 * A local body's published rule table (PIPE-motion-rules): a `passage` row whose
 * examples are the first ten action names of its client's `action_rules`, and an `unknown` row,
 * neither counted (L-19), with no version: a local body has no motion-rule file.
 */
export function localMotionRuleSummary(client: LegistarClientsFile[number]): {
  rows: MotionRuleRow[];
  version: null;
} {
  const examples = client.action_rules
    .slice(0, EXAMPLES_PER_ROW)
    .map((rule) => Array.from(rule.action_name).slice(0, EXAMPLE_MAX).join(''));
  return {
    rows: [
      {
        kind: 'passage',
        yes_relation: 'for_measure',
        counted: false,
        fast_track_statute: null,
        examples,
      },
      {
        kind: 'unknown',
        yes_relation: 'none',
        counted: false,
        fast_track_statute: null,
        examples: [],
      },
    ],
    version: null,
  };
}

/** True when more than half of the body's members pass the completeness check (PC12B-34). */
function membersComplete(members: BodyChecks['members']): boolean {
  return members.total > 0 && members.complete * 2 > members.total;
}

/**
 * The stage: the lower of `stage_target` and what the checks allow, with every hold that applies.
 * A missing or failed recall check holds a body back from `directed` only (D-1238).
 */
export function bodyStage(
  entry: BodyEntry,
  checks: BodyChecks,
): { readonly stage: Stage; readonly holds: readonly BodyHold[] } {
  const holds: BodyHold[] = [];
  if (checks.coverage.coverage !== 'votes') holds.push('no_votes');
  if (!checks.motionRulesPass) holds.push('motion_rules');
  if (!membersComplete(checks.members)) holds.push('members_incomplete');
  const shown = holds.length === 0;
  const recalled = checks.recall.kind === 'agent_run' && checks.recall.passed;
  if (!recalled) holds.push(checks.recall.kind === 'none' ? 'recall_missing' : 'recall_failed');

  let allowed: Stage = 'off';
  if (shown) {
    // records_gate_07: directed needs a passed owner audit with its date; a local body never.
    const audited = checks.audit.status === 'passed' && checks.audit.auditedOn !== null;
    if (!audited) holds.push('audit_not_passed');
    allowed = recalled && audited && entry.tier !== 'local' ? 'directed' : 'listed';
  }
  if (STAGE_RANK[entry.stage_target] < STAGE_RANK[allowed]) {
    holds.push('target');
    return { stage: entry.stage_target, holds };
  }
  return { stage: allowed, holds };
}

/** The as-of date: the latest date given, or null when there is none. */
export function bodyAsOf(voteDates: Iterable<string>): string | null {
  let latest: string | null = null;
  for (const date of voteDates) {
    if (latest === null || date > latest) latest = date;
  }
  return latest;
}

/** The `record_bodies` row of one body, validated with BRecordBodySchema. */
export function recordBodyRow(input: BodyRowInput): BRecordBody {
  return bodyRowAt(input, bodyStage(input.entry, input.checks).stage);
}

/** The row once its published votes are counted: under the minimum it goes back to `off` (D-1238). */
export function atPublishedVotes(
  row: BRecordBody,
  published: number,
  min: number = PUBLISHED_VOTES_MIN,
): BRecordBody {
  return row.stage === 'off' || published >= min
    ? row
    : { ...row, stage: 'off', listed_on: null, directed_on: null, composition: null };
}

/** The row at a stage already decided: the dates follow the stage. */
function bodyRowAt(input: BodyRowInput, stage: Stage): BRecordBody {
  const { entry, checks, previous } = input;
  const listedOn = stage === 'off' ? null : (previous?.listedOn ?? input.today);
  const directedOn = stage === 'directed' ? (previous?.directedOn ?? input.today) : null;
  return BRecordBodySchema.parse({
    source_key: entry.key,
    name: entry.name,
    tier: entry.tier,
    scope: entry.scope,
    state: entry.state,
    office_type_ids: [...entry.office_type_ids],
    jurisdiction_key: entry.jurisdiction,
    legistar_client: entry.legistar_client,
    coverage: checks.coverage.coverage,
    coverage_reason: checks.coverage.reason,
    stage,
    audit_status: checks.audit.status,
    audited_on: checks.audit.status === 'passed' ? checks.audit.auditedOn : null,
    listed_on: listedOn,
    directed_on: directedOn,
    window_from: entry.window_from,
    as_of: input.asOf,
    composition: input.composition,
    asymmetry: input.asymmetry,
    motion_rules: input.motionRules === null ? null : [...input.motionRules.rows],
    motion_rules_version: input.motionRules?.version ?? null,
    minutes_url: entry.minutes_url,
    // The file has no source_url key (DATA-records-bodies).
    source_url: null,
    official_hosts: [...entry.official_hosts],
    sort: entry.sort,
  });
}

// --- minutes bodies (PIPE-records-bodies as D-942 O-Q amends it) ---

/** A minutes body is listed only while its state's latest minutes draw is younger than this. */
export const MINUTES_AUDIT_MAX_AGE_DAYS = 45;

/** A minutes body is listed only with at least this many meetings assembled with every item agreed. */
export const MINUTES_MEETINGS_MIN = 2;

/** Minutes bodies sort after every `bodies.yaml` entry: this, plus the body's place in its file. */
export const MINUTES_SORT_BASE = 50_000;

const DAY_MS = 86_400_000;

/** The state's latest finished minutes draw (DATA-records-minutes-audits), with its age at `today`. */
export type MinutesAuditState =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'run';
      readonly runId: string;
      readonly drawnOn: string;
      readonly ageDays: number;
      readonly wrong: number;
      readonly passed: boolean;
    };

/**
 * The latest draw of the state's minutes audit file that has a result (`passed` or `failed`, by
 * `drawn_on`; on a tie the later in the file); a draw still `in_progress` is not yet a result.
 */
export function minutesAuditState(
  file: MinutesAuditsFile | null,
  today: string,
): MinutesAuditState {
  let latest: MinutesAuditsFile['runs'][number] | null = null;
  for (const run of file?.runs ?? []) {
    if (run.result === 'in_progress') continue;
    if (latest === null || run.drawn_on >= latest.drawn_on) latest = run;
  }
  if (latest === null) return { kind: 'none' };
  const wrong = latest.rows.filter((row) => row.verdict === 'wrong').length;
  return {
    kind: 'run',
    runId: latest.run_id,
    drawnOn: latest.drawn_on,
    ageDays: Math.floor(
      (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${latest.drawn_on}T00:00:00Z`)) / DAY_MS,
    ),
    wrong,
    passed: latest.result === 'passed' && wrong === 0,
  };
}

export type MinutesBodyHold =
  'no_votes' | 'meetings' | 'audit_missing' | 'audit_failed' | 'audit_stale' | 'members_incomplete';

export type MinutesBodyChecks = {
  readonly coverage: BodyCoverage;
  /** Meetings assembled with every item both passes read agreed (the stage's `meetings_agreed`). */
  readonly meetingsAgreed: number;
  readonly audit: MinutesAuditState;
  readonly members: { readonly complete: number; readonly total: number };
};

/**
 * A minutes body's stage: `listed` only when its coverage is `votes`, it has at least two agreed
 * meetings, its state's latest minutes draw passed with no wrong row and is under 45 days old,
 * and more than half its members pass completeness; otherwise `off`. Never `directed` (L-19).
 */
export function minutesBodyStage(checks: MinutesBodyChecks): {
  readonly stage: Stage;
  readonly holds: readonly MinutesBodyHold[];
} {
  const holds: MinutesBodyHold[] = [];
  if (checks.coverage.coverage !== 'votes') holds.push('no_votes');
  if (checks.meetingsAgreed < MINUTES_MEETINGS_MIN) holds.push('meetings');
  if (checks.audit.kind === 'none') {
    holds.push('audit_missing');
  } else if (!checks.audit.passed) {
    holds.push('audit_failed');
  } else if (checks.audit.ageDays >= MINUTES_AUDIT_MAX_AGE_DAYS) {
    holds.push('audit_stale');
  }
  if (!membersComplete(checks.members)) holds.push('members_incomplete');
  return { stage: holds.length === 0 ? 'listed' : 'off', holds };
}

/**
 * A minutes body as a body entry: its key, name, offices, jurisdiction, index page and host from
 * the bodies file; `source: 'minutes'`, coverage `votes` (what its output then decides), never
 * directed, no window of its own, sorted after `bodies.yaml` by its place in the file.
 */
export function minutesBodyEntry(body: MinutesBody, state: string, place: number): BodyEntry {
  return {
    key: body.key,
    name: Array.from(body.name).slice(0, 200).join(''),
    tier: 'local',
    scope: state,
    state,
    office_type_ids: [...body.office_type_ids],
    jurisdiction: body.jurisdiction_key,
    legistar_client: body.key.replace(/^legistar:/, ''),
    source: 'minutes',
    screen: null,
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: null,
    minutes_url: body.minutes_url,
    official_hosts: [...body.official_hosts],
    sort: Math.min(MINUTES_SORT_BASE + place, 100_000),
  };
}

/** A minutes body's published rule table: the one `passage` kind, never counted (L-19). */
export function minutesMotionRuleSummary(): { rows: MotionRuleRow[]; version: null } {
  return {
    rows: MINUTES_MOTION_RULES.map((row) => ({ ...row, examples: [...row.examples] })),
    version: null,
  };
}

/** The `record_bodies` row of a minutes body, at the stage minutesBodyStage gives. */
export function minutesBodyRow(
  input: Omit<BodyRowInput, 'checks' | 'motionRules' | 'composition' | 'asymmetry'> & {
    readonly checks: MinutesBodyChecks;
  },
): BRecordBody {
  const { stage } = minutesBodyStage(input.checks);
  return bodyRowAt(
    {
      ...input,
      composition: null,
      asymmetry: null,
      motionRules: minutesMotionRuleSummary(),
      checks: {
        coverage: input.checks.coverage,
        motionRulesPass: true,
        recall: { kind: 'none' },
        members: input.checks.members,
        // The owner's audit is not a minutes body's: its state's agent draw stands in (D-579).
        audit: { status: 'none', auditedOn: null, runId: null },
      },
    },
    stage,
  );
}
