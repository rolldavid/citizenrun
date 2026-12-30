// The minutes bodies of a scope inside `records-build` (PIPE-records-bodies and PIPE-records-legistar
// steps 3 to 5 as D-942 O-Q extends them): the state's `minutes-bodies/<ST>.json` beside
// `bodies.yaml`, and its newest `s13-records-minutes` output read as it is. Per minutes body in key
// order its status, its tag jobs and stored tags, its known people, its members, its stage by the
// minutes rule (two agreed meetings, the state's passed minutes draw under 45 days old, members'
// completeness), and the rows that go out: roll calls only on measures with a tag, each carrying
// `read_from: 'minutes'` and its grounded sentence, never a direction, a count or a category
// (L-19). A failed body (`adapter_failed`), a missing output and one older than 15 days carry their
// body row and no other row. Every byte read is a stage output, a stored finding or a repository
// file: this makes no request. Nothing here logs; the caller logs counts.
import type {
  BMeasure,
  BMeasureLabel,
  BMeasureVersion,
  BMemberVote,
  BRecordBody,
  BRecordBodyMember,
  BRollCall,
} from '@citizenrun/shared/kinds';
import type { MinutesAuditsFile } from '../lib/data-files-minutes.ts';
import { appendAll } from '../lib/arrays.ts';
import type { RunContext } from '../lib/runner.ts';
import type { RecallPoolRow } from './audit-draws.ts';
import {
  bodyAsOf,
  bodyCoverage,
  minutesAuditState,
  minutesBodyEntry,
  minutesBodyRow,
  minutesBodyStage,
} from './bodies.ts';
import type { BodyCoverage, BodyEntry, MinutesAuditState, MinutesBodyChecks } from './bodies.ts';
import {
  LOCAL_OUTPUT_MAX_AGE_DAYS,
  bodyAsOfMin,
  bodyCheckLines,
  filterKnownRecordRows,
  knownPerson,
  localBodyMembers,
} from './build-local.ts';
import type { HeldReason, LocalBodyCounts, LocalBuild } from './build-local.ts';
import { currentOfficesOf } from './build-prior-office.ts';
import {
  bodyOutput,
  bundleMeasure,
  bundleRollCall,
  bundleVersion,
  separateByVoteBasis,
  voteBasisOf,
  withRecentRollCalls,
} from './build-rows.ts';
import { unreadableLocalTitleReason } from './local-title.ts';
import type { CheckLine, PersonMatchQueue } from './bundle-rows.ts';
import { completeShare } from './claims-members.ts';
import { assembleTags, readTagFindings } from './label-collect.ts';
import type { TagJob } from './label-queue.ts';
import { minutesTagJobs, readMinutesOutput } from './minutes.ts';
import type { MinutesOutput } from './minutes.ts';
import { readMinutesBodies } from './minutes-index.ts';
import type { PeopleFacts } from './own-words-people.ts';

const DAY_MS = 86_400_000;
const STATE = /^[A-Z]{2}$/;

/** What `buildMinutesBodies` reads besides the bucket. */
export type MinutesBuildInputs = {
  readonly people: PeopleFacts;
  /** The minutes audit files of `data/records/audits/minutes-<ST>.yaml`, by state. */
  readonly minutesAudits: ReadonlyMap<string, MinutesAuditsFile>;
  /** Emit tally-derived roll calls and member votes only when the target loader supports vote_basis. */
  readonly includeTallyDerived?: boolean;
};

/** The first hold of a minutes body's stage, as the per-body checks name it. */
function minutesHeldReason(checks: MinutesBodyChecks): HeldReason {
  const { holds } = minutesBodyStage(checks);
  if (holds.includes('no_votes')) return 'coverage';
  if (holds.includes('meetings')) return 'meetings';
  if (holds.some((hold) => hold.startsWith('audit_'))) return 'minutes_audit';
  if (holds.includes('members_incomplete')) return 'completeness';
  return 'ok';
}

type MinutesRows = {
  record_bodies: BRecordBody[];
  measures: BMeasure[];
  measure_versions: BMeasureVersion[];
  measure_labels: BMeasureLabel[];
  roll_calls: BRollCall[];
  member_votes: BMemberVote[];
  record_body_members: BRecordBodyMember[];
};

function emptyCounts(
  bodyKey: string,
  row: BRecordBody,
  reason: HeldReason,
  personMatches: number,
): LocalBodyCounts {
  return {
    bodyKey,
    stage: row.stage,
    reason,
    coverage_reason: row.coverage_reason,
    roll_calls: 0,
    selected: 0,
    tag_jobs: 0,
    tagged_versions: 0,
    labels: 0,
    recall_pool: 0,
    members: 0,
    complete_members: 0,
    people_missing: 0,
    person_matches: personMatches,
    prior_office_moved: 0,
    roll_calls_out: 0,
    unreadable_title_held: 0,
    named_roll_calls_out: 0,
    tally_derived_roll_calls_out: 0,
    tally_derived_roll_calls_held: 0,
  };
}

/**
 * The scope's minutes bodies. A scope that is not a state, or a state with no bodies file, has
 * none. A state with no minutes output gives every body `adapter_output_missing`; one whose
 * output finished more than LOCAL_OUTPUT_MAX_AGE_DAYS before `ctx.now` gives `stale_output`; a
 * body the stage failed gives `adapter_failed`; in each, no row but the body's.
 */
export async function buildMinutesBodies(
  ctx: RunContext,
  scope: string,
  inputs: MinutesBuildInputs,
): Promise<LocalBuild> {
  const out: MinutesRows = {
    record_bodies: [],
    measures: [],
    measure_versions: [],
    measure_labels: [],
    roll_calls: [],
    member_votes: [],
    record_body_members: [],
  };
  const tagJobs: TagJob[] = [];
  const personMatches: PersonMatchQueue[] = [];
  const checks: CheckLine[] = [];
  const tagged = new Set<string>();
  const counts: LocalBodyCounts[] = [];
  const result = (output: LocalBuild['output']): LocalBuild => ({
    rows: { ...out, position_claims: [] },
    recallPool: [] as RecallPoolRow[],
    tagJobs,
    personMatches,
    checks,
    former: [],
    tagged,
    priorOffice: { links_applied: 0, person_unknown: 0, moved: 0 },
    bodies: counts,
    output,
  });
  const file = STATE.test(scope) ? await readMinutesBodies(ctx.bucket, scope) : null;
  if (file === null || file.bodies.length === 0) return result('missing');

  // 1. The state's newest complete minutes output, if it is fresh enough.
  const read = await readMinutesOutput(ctx, scope);
  let output: MinutesOutput | null = read;
  let state: LocalBuild['output'] = read === null ? 'missing' : 'read';
  let wholeFailure: string | null = null;
  if (
    read !== null &&
    ctx.now.getTime() - Date.parse(read.finishedAt) > LOCAL_OUTPUT_MAX_AGE_DAYS * DAY_MS
  ) {
    output = null;
    state = 'stale';
    wholeFailure = 'stale_output';
  }
  const today = ctx.now.toISOString().slice(0, 10);
  const checkedAt = ctx.now.toISOString();
  const audit: MinutesAuditState = minutesAuditState(
    inputs.minutesAudits.get(scope) ?? null,
    today,
  );

  // 2. Per minutes body in key order (the file's order).
  for (const [place, body] of file.bodies.entries()) {
    const entry: BodyEntry = minutesBodyEntry(body, scope, place);
    const status = output?.bodyStatus.find((row) => row.body_key === entry.key) ?? null;
    const queue: PersonMatchQueue = {
      body_key: entry.key,
      proposals:
        output === null ? [] : output.personMatches.filter((row) => row.body_key === entry.key),
    };
    personMatches.push(queue);
    const offRow = (coverage: BodyCoverage, meetingsAgreed: number) => {
      const bodyChecks: MinutesBodyChecks = {
        coverage,
        meetingsAgreed,
        audit,
        members: { complete: 0, total: 0 },
      };
      const row = minutesBodyRow({ entry, checks: bodyChecks, today, asOf: null, previous: null });
      const reason = minutesHeldReason(bodyChecks);
      out.record_bodies.push(row);
      appendAll(checks, bodyCheckLines(entry.key, row.stage, reason, 0));
      counts.push(emptyCounts(entry.key, row, reason, queue.proposals.length));
    };
    // 2.1 Status: a missing or stale output, or a failed body.
    if (output === null) {
      offRow(
        bodyCoverage(
          entry,
          wholeFailure === null
            ? null
            : { rollCallsWithMemberVotes: 0, failure: { reason: wholeFailure } },
        ),
        0,
      );
      continue;
    }
    if (status === null || status.status === 'failed') {
      offRow(
        bodyCoverage(
          entry,
          status === null
            ? null
            : {
                rollCallsWithMemberVotes: 0,
                failure: { reason: status.reason ?? 'adapter_failed' },
              },
        ),
        0,
      );
      continue;
    }
    const bodyRollCalls = output.rollCalls.filter((row) => row.body_key === entry.key);
    const rollCallKeys = new Set(bodyRollCalls.map((row) => row.source_key));
    const bodyVotes = output.memberVotes.filter((vote) => rollCallKeys.has(vote.roll_call_key));
    const voted = new Set(bodyVotes.map((vote) => vote.roll_call_key));
    const coverage = bodyCoverage(entry, {
      rollCallsWithMemberVotes: bodyRollCalls.filter((row) => voted.has(row.source_key)).length,
      failure: null,
    });
    const prefix = `${entry.key}:`;
    const selected = new Set(
      output.selection
        .filter((row) => row.body_key === entry.key && row.selected)
        .map((row) => row.measure_key),
    );
    // 2.2 Tag jobs for the scope's labels queue, and the stored tags of each version.
    const jobs = minutesTagJobs(output, entry.key);
    appendAll(tagJobs, jobs);
    const versions = output.versions.filter((row) => row.measure_key.startsWith(prefix));
    const labels: BMeasureLabel[] = [];
    let taggedVersions = 0;
    for (const version of versions) {
      if (version.text_sha256 === null) continue;
      const findings = await readTagFindings(ctx, version.text_sha256);
      if (findings === null) continue;
      tagged.add(version.text_sha256);
      taggedVersions += 1;
      appendAll(
        labels,
        assembleTags({
          versionKey: version.source_key,
          measureKey: version.measure_key,
          findings,
          checkedAt,
        }),
      );
    }
    // 2.3 Only people the full edition holds.
    const keptVotes = bodyVotes.filter((vote) => knownPerson(inputs.people, vote.person_key));
    const votesMissing = bodyVotes.length - keptVotes.length;
    // 2.4 Members, over every roll call of the body in the output.
    const current = currentOfficesOf(inputs.people, entry);
    const earliest = bodyAsOfMin(bodyRollCalls.map((row) => row.vote_date));
    const memberRollCallBasis = new Map(
      bodyRollCalls.map((row) => [row.source_key, voteBasisOf(row)] as const),
    );
    const rawMembers = localBodyMembers(entry.key, {
      body: { key: entry.key, windowFrom: earliest ?? today },
      chamberRollCalls: bodyRollCalls.map((row) => ({
        key: row.source_key,
        date: row.vote_date,
        hasMemberVotes: voted.has(row.source_key),
        voteBasis: voteBasisOf(row),
      })),
      votes: keptVotes.map((vote) => ({
        rollCallKey: vote.roll_call_key,
        personKey: vote.person_key,
        option: vote.option,
        voteBasis: vote.vote_basis ?? memberRollCallBasis.get(vote.roll_call_key),
      })),
      service: [],
      current,
    });
    const verified = filterKnownRecordRows(inputs.people, {
      votes: keptVotes,
      members: rawMembers,
    });
    const members = verified.members;
    const verifiedVotes = verified.votes;
    const peopleMissing = votesMissing + verified.votesOmitted + verified.membersOmitted;
    // 2.5 Stage and row: listed at most (L-19).
    const share = completeShare(members);
    const bodyChecks: MinutesBodyChecks = {
      coverage,
      meetingsAgreed: status.meetings_agreed,
      audit,
      members: { complete: share.complete, total: share.of },
    };
    const row = minutesBodyRow({
      entry,
      checks: bodyChecks,
      today,
      asOf: bodyAsOf(bodyRollCalls.map((rollCall) => rollCall.vote_date)),
      previous: null,
    });
    // 2.6 What goes out: every minutes roll call in the body's window whose measure has a readable
    // title, including votes without a topic label; selection stays strict so no extra label jobs
    // are queued, and tally-derived votes stay distinct from named roll-call votes.
    const rollCallsB = bodyRollCalls.flatMap((rollCall) => {
      const converted = bundleRollCall(rollCall);
      return converted === null ? [] : [converted];
    });
    const measuresB = new Map<string, BMeasure>();
    for (const measure of output.measures) {
      if (measure.body_key !== entry.key) continue;
      const converted = bundleMeasure(measure);
      if (converted !== null) measuresB.set(converted.source_key, converted);
    }
    const versionsByKey = new Map(versions.map((version) => [version.source_key, version]));
    let unreadableTitleHeld = 0;
    const readableMeasureKeys = new Set<string>();
    for (const [key, measure] of measuresB) {
      if (unreadableLocalTitleReason(measure.title) === null) {
        readableMeasureKeys.add(key);
      }
    }
    const readableRollCalls: BRollCall[] = [];
    for (const rollCall of rollCallsB) {
      if (!measuresB.has(rollCall.measure_key)) continue;
      if (!readableMeasureKeys.has(rollCall.measure_key)) {
        unreadableTitleHeld += 1;
        continue;
      }
      readableRollCalls.push(rollCall);
    }
    const rollCallBasis = new Map(
      readableRollCalls.map((rollCall) => [rollCall.source_key, voteBasisOf(rollCall)]),
    );
    const taggedVotes: BMemberVote[] = verifiedVotes.map((vote) => {
      if (vote.vote_basis !== undefined) return vote;
      return rollCallBasis.get(vote.roll_call_key) === 'tally_derived'
        ? { ...vote, vote_basis: 'tally_derived' as const }
        : vote;
    });
    const base = bodyOutput({
      rollCalls: readableRollCalls,
      memberVotes: taggedVotes,
      labels: labels.filter((label) => readableMeasureKeys.has(label.measure_key)),
      sponsors: [],
    });
    const sent = withRecentRollCalls(base, {
      from: earliest ?? '0000-01-01',
      rollCalls: readableRollCalls,
      memberVotes: taggedVotes,
      sponsors: [],
      measureSent: (key) => readableMeasureKeys.has(key),
      versionKnown: (key) => versionsByKey.has(key),
    });
    const byBasis = separateByVoteBasis(sent.rollCalls);
    const emitTallyDerived = inputs.includeTallyDerived === true;
    const emittedRollCalls = emitTallyDerived ? sent.rollCalls : byBasis.named;
    const emittedRollCallKeys = new Set(emittedRollCalls.map((rc) => rc.source_key));
    const emittedVotes = emitTallyDerived
      ? sent.memberVotes
      : sent.memberVotes.filter((vote) => emittedRollCallKeys.has(vote.roll_call_key));
    const emittedMeasureKeys = new Set<string>([
      ...sent.labels.map((label) => label.measure_key),
      ...emittedRollCalls.map((rc) => rc.measure_key),
    ]);
    const emittedVersionKeys = new Set<string>();
    for (const rc of emittedRollCalls) {
      if (rc.version_key !== null && versionsByKey.has(rc.version_key)) {
        emittedVersionKeys.add(rc.version_key);
      }
    }
    for (const label of sent.labels) {
      if (versionsByKey.has(label.version_key)) emittedVersionKeys.add(label.version_key);
    }
    out.record_bodies.push(row);
    appendAll(out.roll_calls, emittedRollCalls);
    appendAll(out.member_votes, emittedVotes);
    appendAll(out.measure_labels, sent.labels);
    for (const key of emittedMeasureKeys) {
      const measure = measuresB.get(key);
      if (measure !== undefined) out.measures.push(measure);
    }
    for (const key of emittedVersionKeys) {
      const version = versionsByKey.get(key);
      if (version !== undefined) out.measure_versions.push(bundleVersion(version));
    }
    appendAll(out.record_body_members, members);
    // 2.7 The per-body checks.
    const reason = minutesHeldReason(bodyChecks);
    appendAll(checks, bodyCheckLines(entry.key, row.stage, reason, peopleMissing));
    counts.push({
      bodyKey: entry.key,
      stage: row.stage,
      reason,
      coverage_reason: row.coverage_reason,
      roll_calls: bodyRollCalls.length,
      selected: selected.size,
      tag_jobs: jobs.length,
      tagged_versions: taggedVersions,
      labels: labels.length,
      recall_pool: 0,
      members: members.length,
      complete_members: share.complete,
      people_missing: peopleMissing,
      person_matches: queue.proposals.length,
      prior_office_moved: 0,
      roll_calls_out: emittedRollCalls.length,
      unreadable_title_held: unreadableTitleHeld,
      named_roll_calls_out: byBasis.named.length,
      tally_derived_roll_calls_out: emitTallyDerived ? byBasis.tallyDerived.length : 0,
      tally_derived_roll_calls_held: emitTallyDerived ? 0 : byBasis.tallyDerived.length,
    });
  }
  return result(state);
}
