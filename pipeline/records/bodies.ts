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

type AuditRun = RecordsAuditsFile['runs'][number];
type Stage = BRecordBody['stage'];

/** One row of a body's published motion-rule table. */
export type MotionRuleRow = NonNullable<BRecordBody['motion_rules']>[number];

/** The recall check that opens step one: the latest run an agent recorded (D-579). */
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
  readonly entry: RecordsBodyEntry;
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
  entry: RecordsBodyEntry,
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

/** The stage: the lower of `stage_target` and what the checks allow, with every hold that applies. */
export function bodyStage(
  entry: RecordsBodyEntry,
  checks: BodyChecks,
): { readonly stage: Stage; readonly holds: readonly BodyHold[] } {
  const holds: BodyHold[] = [];
  if (checks.coverage.coverage !== 'votes') holds.push('no_votes');
  if (!checks.motionRulesPass) holds.push('motion_rules');
  if (checks.recall.kind === 'none') {
    holds.push('recall_missing');
  } else if (!checks.recall.passed) {
    holds.push('recall_failed');
  }
  if (!membersComplete(checks.members)) holds.push('members_incomplete');

  let allowed: Stage = 'off';
  if (holds.length === 0) {
    // records_gate_07: directed needs a passed owner audit with its date; a local body never.
    const audited = checks.audit.status === 'passed' && checks.audit.auditedOn !== null;
    if (!audited) holds.push('audit_not_passed');
    allowed = audited && entry.tier !== 'local' ? 'directed' : 'listed';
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
  const { entry, checks, previous } = input;
  const { stage } = bodyStage(entry, checks);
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
