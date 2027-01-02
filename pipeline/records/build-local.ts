// The local bodies of a scope inside `records-build` (PIPE-records-legistar steps 3 to 5;
// PIPE-records-bodies): the newest `s13-records-local` output of the state, read as it is; per
// local body in `sort` order its status, its action table's fixtures, its tag jobs, its stored
// tags, its recall pool, its earlier-office links, its known people, its members, its audit file,
// its stage and row, its (always empty) claims, and the rows that go out: roll calls only on
// measures with a tag, never a direction, a count or a category (L-19). A body that fails, a
// state whose output is missing or stale, and a body whose fixtures fail carry their body row and
// no other row (PC12B-52). Every byte read is a stage output, a stored finding or a repository
// file: this makes no request. Nothing here logs; the caller logs counts.
import { bodyCheckName } from './body-check-name.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { BRecordBodyMemberSchema } from '@citizenrun/shared/kinds';
import type {
  BMeasure,
  BMeasureLabel,
  BMeasureVersion,
  BMemberVote,
  BPositionClaim,
  BRecordBody,
  BRecordBodyMember,
  BRollCall,
} from '@citizenrun/shared/kinds';
import type {
  LegistarClientsFile,
  RecordsAuditsFile,
  RecordsBodyEntry,
} from '../lib/data-files-records.ts';
import { appendAll } from '../lib/arrays.ts';
import type { RunContext } from '../lib/runner.ts';
import { checkAuditFile } from './audit-check.ts';
import type { RecallPoolRow } from './audit-draws.ts';
import {
  auditState,
  bodyAsOf,
  bodyCoverage,
  bodyStage,
  localMotionRuleSummary,
  minutesMotionRuleSummary,
  recallState,
  recordBodyRow,
} from './bodies.ts';
import type { BodyChecks } from './bodies.ts';
import {
  applyBodyLinks,
  currentOfficesOf,
  formerMemberships,
  serviceWindows,
} from './build-prior-office.ts';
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
import type { CheckLine, PersonMatchQueue, ScopeRows } from './bundle-rows.ts';
import { buildVoteClaims } from './claims.ts';
import type { ClaimRows } from './claims.ts';
import { buildBodyMembers, completeShare } from './claims-members.ts';
import type { MembersInput } from './claims-members.ts';
import { assembleTags, readTagFindings } from './label-collect.ts';
import type { TagFindings } from './label-collect.ts';
import type { TagJob } from './label-queue.ts';
import { localTagJobs, readLocalOutput } from './local.ts';
import type { LocalOutput } from './local.ts';
import { localFixturesFolder } from './local-fixtures.ts';
import { motionRulesPass } from './motion-rules.fixtures.ts';
import { isOdwBodyKey, readOdwBodies } from './open-data-works-votes.ts';
import type { OdwBodyMeta } from './open-data-works-votes.ts';
import { hostMatches, hostOf } from './openstates-build.ts';
import type { PeopleFacts } from './own-words-people.ts';
import type { FormerMembership, PriorOfficeLink } from './prior-office.ts';
import { buildSponsorshipClaims } from './sponsors.ts';

/** A state's local output older than this many days at the build turns its bodies `stale_output`. */
export const LOCAL_OUTPUT_MAX_AGE_DAYS = 15;

const DAY_MS = 86_400_000;

/** Why a body is held where it is: the first check that held it, or `ok`. */
export type HeldReason =
  | 'ok'
  | 'no_rule_file'
  | 'fixtures_failed'
  | 'coverage'
  | 'no_recall_run'
  | 'recall_failed'
  | 'completeness'
  | 'few_votes'
  | 'meetings'
  | 'minutes_audit';

/**
 * The first hold of a body's stage, after the action table's or motion rules' own hold. A recall
 * reason beside `stage=listed` means that the body's votes show and its topics do not (D-1238).
 */
export function heldReason(
  hold: 'no_rule_file' | 'fixtures_failed' | null,
  checks: BodyChecks,
  entry: RecordsBodyEntry,
): HeldReason {
  if (hold !== null) return hold;
  const { holds } = bodyStage(entry, checks);
  if (holds.includes('no_votes')) return 'coverage';
  if (holds.includes('members_incomplete')) return 'completeness';
  if (holds.includes('recall_missing')) return 'no_recall_run';
  if (holds.includes('recall_failed')) return 'recall_failed';
  return 'ok';
}

/** What `buildLocalBodies` reads besides the bucket: what `runRecordsBuild` already loads. */
export type BuildInputs = {
  /** Every body of `bodies.yaml`; the scope's local bodies are taken from it. */
  readonly bodies: readonly RecordsBodyEntry[];
  readonly legistarClients: LegistarClientsFile | null;
  readonly audits: ReadonlyMap<string, RecordsAuditsFile>;
  readonly people: PeopleFacts;
  /** The repository root whose action-table fixtures the runner reads. */
  readonly repoRoot: string;
  /** The reviewed earlier-office links of `prior-office.yaml`. */
  readonly links: readonly PriorOfficeLink[];
  /** The rubric's family rows, for the one claims path. */
  readonly families: ClaimRows['families'];
  readonly fairnessSigned: boolean;
  /** Emit tally-derived roll calls and member votes only when the target loader supports vote_basis. */
  readonly includeTallyDerived?: boolean;
};

/** One local body's counts, for the scope's run report. */
export type LocalBodyCounts = {
  readonly bodyKey: string;
  readonly stage: BRecordBody['stage'];
  readonly reason: HeldReason;
  readonly coverage_reason: string | null;
  readonly roll_calls: number;
  readonly selected: number;
  readonly tag_jobs: number;
  readonly tagged_versions: number;
  readonly labels: number;
  readonly recall_pool: number;
  readonly members: number;
  readonly complete_members: number;
  readonly people_missing: number;
  readonly person_matches: number;
  readonly prior_office_moved: number;
  readonly roll_calls_out: number;
  readonly unreadable_title_held: number;
  readonly named_roll_calls_out: number;
  readonly tally_derived_roll_calls_out: number;
  readonly tally_derived_roll_calls_held: number;
};

export type LocalBuild = {
  readonly rows: Partial<ScopeRows>;
  readonly recallPool: readonly RecallPoolRow[];
  readonly tagJobs: readonly TagJob[];
  readonly personMatches: readonly PersonMatchQueue[];
  readonly checks: readonly CheckLine[];
  readonly former: readonly FormerMembership[];
  /** The tag documents that already have `T` findings, which the queue does not take again. */
  readonly tagged: ReadonlySet<string>;
  /** The earlier-office counts of the local bodies. */
  readonly priorOffice: {
    readonly links_applied: number;
    readonly person_unknown: number;
    readonly moved: number;
  };
  readonly bodies: readonly LocalBodyCounts[];
  /** `read`, `missing` or `stale`: what the state's local output was. */
  readonly output: 'read' | 'missing' | 'stale';
};

/** A person key the records edition holds in its full bundle people table. */
export function knownPerson(people: PeopleFacts, personKey: string): boolean {
  return people.known.has(personKey);
}

/**
 * Compares every vote and member row against `people.known`, omitting rows whose person is absent
 * from the full edition and returning per-category omitted counts so one missing person never
 * stops a records edition.
 */
export function filterKnownRecordRows(
  people: PeopleFacts,
  input: {
    readonly votes: readonly BMemberVote[];
    readonly members: readonly BRecordBodyMember[];
  },
): {
  readonly votes: BMemberVote[];
  readonly members: BRecordBodyMember[];
  readonly votesOmitted: number;
  readonly membersOmitted: number;
} {
  const votes = input.votes.filter((vote) => people.known.has(vote.person_key));
  const members = input.members.filter((member) => people.known.has(member.person_key));
  return {
    votes,
    members,
    votesOmitted: input.votes.length - votes.length,
    membersOmitted: input.members.length - members.length,
  };
}

/** Converts a dynamic Open Data Works body record into a `RecordsBodyEntry` for buildLocalBodies. */
export function odwBodyEntry(meta: OdwBodyMeta): RecordsBodyEntry {
  return {
    key: meta.key,
    name: meta.name,
    tier: 'local',
    scope: meta.state,
    state: meta.state,
    office_type_ids: [...meta.office_type_ids],
    jurisdiction: meta.jurisdiction_key,
    legistar_client: meta.key.slice('legistar:'.length),
    source: 'legistar',
    screen: null,
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: meta.window_from,
    minutes_url: null,
    official_hosts: [...meta.official_hosts],
    sort: meta.sort,
  };
}

/** The scope's local bodies: `bodies.yaml` entries followed by dynamic ODW bodies, in `sort` order. */
function localBodiesOf(
  bodies: readonly RecordsBodyEntry[],
  scope: string,
  odwBodies: readonly OdwBodyMeta[] = [],
): RecordsBodyEntry[] {
  const configured = bodies.filter((body) => body.scope === scope && body.tier === 'local');
  const seen = new Set(configured.map((body) => body.key));
  const merged = [...configured];
  for (const meta of odwBodies) {
    if (seen.has(meta.key)) continue;
    seen.add(meta.key);
    merged.push(odwBodyEntry(meta));
  }
  return merged.sort((a, b) => a.sort - b.sort || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The three per-body checks every body carries (PIPE-records-bundle step 4). */
export function bodyCheckLines(
  bodyKey: string,
  stage: string,
  reason: HeldReason,
  peopleMissing: number,
): CheckLine[] {
  const detail = `stage=${stage}; reason=${reason}`;
  return [
    { name: bodyCheckName('motion_rules', bodyKey), passed: true, detail },
    { name: bodyCheckName('recall', bodyKey), passed: true, detail },
    { name: bodyCheckName('people_missing', bodyKey), passed: true, detail: String(peopleMissing) },
  ];
}

/** The action table's state: passing, no table or fixture folder, or fixtures that fail. */
async function actionTable(
  repoRoot: string,
  entry: RecordsBodyEntry,
  client: LegistarClientsFile[number] | null,
): Promise<'no_rule_file' | 'fixtures_failed' | null> {
  const slug = entry.legistar_client;
  if (client === null || slug === null) return 'no_rule_file';
  const expected = join(
    repoRoot,
    'data',
    'records',
    'motion-rules',
    '__fixtures__',
    localFixturesFolder(slug),
    'expected.yaml',
  );
  if (!existsSync(expected)) return 'no_rule_file';
  return (await motionRulesPass(repoRoot, entry.key)) ? null : 'fixtures_failed';
}

/** The rows of the scope's local bodies; no sponsor (a local body has none). */
type LocalRows = {
  record_bodies: BRecordBody[];
  measures: BMeasure[];
  measure_versions: BMeasureVersion[];
  measure_labels: BMeasureLabel[];
  roll_calls: BRollCall[];
  member_votes: BMemberVote[];
  record_body_members: BRecordBodyMember[];
  position_claims: BPositionClaim[];
};

/**
 * PIPE-records-legistar steps 3 to 5 for the scope's local bodies. A state with no local output
 * gives every local body `adapter_output_missing`; one whose output finished more than
 * LOCAL_OUTPUT_MAX_AGE_DAYS before `ctx.now` gives `stale_output`; in both, no row but the body's.
 */
export async function buildLocalBodies(
  ctx: RunContext,
  scope: string,
  inputs: BuildInputs,
): Promise<LocalBuild> {
  const odwFile = await readOdwBodies(ctx.bucket, scope);
  const bodies = localBodiesOf(inputs.bodies, scope, odwFile?.bodies ?? []);
  const out: LocalRows = {
    record_bodies: [],
    measures: [],
    measure_versions: [],
    measure_labels: [],
    roll_calls: [],
    member_votes: [],
    record_body_members: [],
    position_claims: [],
  };
  const recallPool: RecallPoolRow[] = [];
  const tagJobs: TagJob[] = [];
  const personMatches: PersonMatchQueue[] = [];
  const checks: CheckLine[] = [];
  const former: FormerMembership[] = [];
  const tagged = new Set<string>();
  const counts: LocalBodyCounts[] = [];
  const priorOffice = { links_applied: 0, person_unknown: 0, moved: 0 };
  if (bodies.length === 0) {
    return {
      rows: out,
      recallPool,
      tagJobs,
      personMatches,
      checks,
      former,
      tagged,
      priorOffice,
      bodies: counts,
      output: 'missing',
    };
  }

  // 1. The state's newest complete local output. When older than LOCAL_OUTPUT_MAX_AGE_DAYS,
  // mark the state stale for monitoring while keeping the last-good votes in the edition.
  const read = await readLocalOutput(ctx, scope);
  const output: LocalOutput | null = read;
  let state: LocalBuild['output'] = read === null ? 'missing' : 'read';
  if (read !== null) {
    const age = ctx.now.getTime() - Date.parse(read.finishedAt);
    if (age > LOCAL_OUTPUT_MAX_AGE_DAYS * DAY_MS) {
      state = 'stale';
    }
  }
  const clients = new Map((inputs.legistarClients ?? []).map((entry) => [entry.client, entry]));
  const today = ctx.now.toISOString().slice(0, 10);
  const checkedAt = ctx.now.toISOString();

  // 2. Per local body in sort order.
  for (const entry of bodies) {
    const isOdw = isOdwBodyKey(entry.key);
    const client =
      entry.legistar_client === null ? null : (clients.get(entry.legistar_client) ?? null);
    const motionRules = isOdw
      ? minutesMotionRuleSummary()
      : client === null
        ? null
        : localMotionRuleSummary(client);
    const auditFile = inputs.audits.get(entry.key) ?? null;
    const status = output?.bodyStatus.find((row) => row.body_key === entry.key) ?? null;
    const queue: PersonMatchQueue = {
      body_key: entry.key,
      proposals:
        output === null ? [] : output.personMatches.filter((row) => row.body_key === entry.key),
    };
    personMatches.push(queue);
    // 2.9 The audit file: a disagreeing file fails the scope (PC12A-27), as for every body.
    if (auditFile !== null) {
      const check = checkAuditFile(auditFile);
      if (check.mismatches > 0 || check.agentPassed > 0) {
        checks.push({
          name: `audit_file:${entry.key}`,
          passed: false,
          detail: `mismatches=${String(check.mismatches)}; agent_passed=${String(check.agentPassed)}`,
        });
      }
    }
    const offRow = (
      coverage: BodyChecks['coverage'],
      hold: 'no_rule_file' | 'fixtures_failed' | null,
    ) => {
      const bodyChecks: BodyChecks = {
        coverage,
        motionRulesPass: hold === null,
        recall: recallState(auditFile),
        members: { complete: 0, total: 0 },
        audit: auditState(auditFile),
      };
      const row = recordBodyRow({
        entry,
        checks: bodyChecks,
        today,
        asOf: null,
        composition: null,
        asymmetry: null,
        motionRules,
        previous: null,
      });
      const reason = heldReason(hold, bodyChecks, entry);
      out.record_bodies.push(row);
      appendAll(checks, bodyCheckLines(entry.key, row.stage, reason, 0));
      counts.push({
        bodyKey: entry.key,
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
        person_matches: queue.proposals.length,
        prior_office_moved: 0,
        roll_calls_out: 0,
        unreadable_title_held: 0,
        named_roll_calls_out: 0,
        tally_derived_roll_calls_out: 0,
        tally_derived_roll_calls_held: 0,
      });
    };
    // 2.1 Status: a missing output, a failed body, or a body that is not `votes`.
    if (output === null) {
      offRow(bodyCoverage(entry, null), null);
      continue;
    }
    if (entry.coverage !== 'votes') {
      offRow(bodyCoverage(entry, null), null);
      continue;
    }
    if (status === null || status.status === 'failed') {
      offRow(
        status === null
          ? bodyCoverage(entry, null)
          : bodyCoverage(entry, {
              rollCallsWithMemberVotes: 0,
              failure: { reason: status.reason ?? 'adapter_error' },
            }),
        null,
      );
      continue;
    }
    const windowFrom = entry.window_from;
    const bodyRollCalls = output.rollCalls.filter(
      (row) =>
        row.body_key === entry.key &&
        (windowFrom === null || row.vote_date >= windowFrom) &&
        (!isOdw || hostMatches(hostOf(row.source_url), entry.official_hosts)),
    );
    const coverage = bodyCoverage(entry, {
      rollCallsWithMemberVotes: bodyRollCalls.filter((row) => !row.tally_only).length,
      failure: null,
    });
    // 2.2 The action table: a body whose fixtures do not pass is held off and nothing is queued.
    // Dynamic Open Data Works bodies carry pre-classified passage/unknown actions and official
    // meeting links rather than a per-client Legistar action-rule fixture file.
    const hold = isOdw ? null : await actionTable(inputs.repoRoot, entry, client);
    if (hold !== null) {
      offRow(coverage, hold);
      continue;
    }
    const prefix = `${entry.key}:`;
    const selection = output.selection.filter((row) => row.body_key === entry.key);
    const selected = new Set(selection.filter((row) => row.selected).map((row) => row.measure_key));
    // 2.3 Tag jobs for the scope's labels queue.
    const jobs = localTagJobs(output, entry.key);
    // 2.4 Stored tags of every version of the body with a tag document.
    const versions = output.versions.filter((row) => row.measure_key.startsWith(prefix));
    const labels: BMeasureLabel[] = [];
    const findingsOf = new Map<string, TagFindings>();
    for (const version of versions) {
      if (version.text_sha256 === null) continue;
      const findings = await readTagFindings(ctx, version.text_sha256);
      if (findings === null) continue;
      tagged.add(version.text_sha256);
      findingsOf.set(version.source_key, findings);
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
    appendAll(tagJobs, jobs);
    // 2.5 The recall pool: selected measures whose findings ended with no kept tag.
    const measuresByKey = new Map(
      output.measures
        .filter((row) => row.body_key === entry.key)
        .map((row) => [row.source_key, row]),
    );
    const poolOfBody: RecallPoolRow[] = [];
    for (const version of versions) {
      const findings = findingsOf.get(version.source_key);
      const measure = measuresByKey.get(version.measure_key);
      if (
        findings === undefined ||
        findings.stop !== 'end_turn' ||
        findings.tags.length > 0 ||
        !selected.has(version.measure_key) ||
        measure === undefined ||
        measure.source_url === null
      ) {
        continue;
      }
      poolOfBody.push({
        body_key: entry.key,
        measure_key: version.measure_key,
        identifier: measure.identifier,
        title: measure.title,
        version_key: version.source_key,
        reason: 'no_label',
        source_url: measure.source_url,
      });
    }
    appendAll(recallPool, poolOfBody);
    // 2.6 Earlier offices: the reviewed links of this body, before the known-people filter.
    const rollCallKeys = new Set(bodyRollCalls.map((row) => row.source_key));
    const rollCallDates = new Map(bodyRollCalls.map((row) => [row.source_key, row.vote_date]));
    const applied = applyBodyLinks({
      bodyKey: entry.key,
      links: inputs.links,
      votes: output.memberVotes.filter((vote) => rollCallKeys.has(vote.roll_call_key)),
      rollCallDates,
      service: serviceWindows(output.service.filter((row) => row.body_key === entry.key)),
      known: inputs.people.known,
    });
    priorOffice.links_applied += applied.counts.links_applied;
    priorOffice.person_unknown += applied.counts.person_unknown;
    priorOffice.moved += applied.counts.moved;
    // 2.7 Only people the full edition holds.
    const keptVotes = applied.votes.filter((vote) => knownPerson(inputs.people, vote.person_key));
    const votesMissing = applied.votes.length - keptVotes.length;
    // 2.8 Members, over every roll call of the body in the output.
    const current = currentOfficesOf(inputs.people, entry);
    const earliest = bodyAsOfMin(bodyRollCalls.map((row) => row.vote_date));
    const memberRollCallBasis = new Map(
      bodyRollCalls.map((row) => [row.source_key, voteBasisOf(row)] as const),
    );
    const rawMembers = localBodyMembers(entry.key, {
      body: { key: entry.key, windowFrom: windowFrom ?? earliest ?? today },
      chamberRollCalls: bodyRollCalls.map((row) => ({
        key: row.source_key,
        date: row.vote_date,
        hasMemberVotes: !row.tally_only,
        voteBasis: voteBasisOf(row),
      })),
      votes: keptVotes.map((vote) => ({
        rollCallKey: vote.roll_call_key,
        personKey: vote.person_key,
        option: vote.option,
        voteBasis: vote.vote_basis ?? memberRollCallBasis.get(vote.roll_call_key),
      })),
      service: applied.service,
      current,
      priorOffice: applied.windows,
    });
    const verified = filterKnownRecordRows(inputs.people, {
      votes: keptVotes,
      members: rawMembers,
    });
    const members = verified.members;
    const verifiedVotes = verified.votes;
    const peopleMissing = votesMissing + verified.votesOmitted + verified.membersOmitted;
    // 2.10 Stage and row; a local body is never directed (records_gate_07; L-19).
    const share = completeShare(members);
    const bodyChecks: BodyChecks = {
      coverage,
      motionRulesPass: true,
      recall: recallState(auditFile),
      members: { complete: share.complete, total: share.of },
      audit: auditState(auditFile),
    };
    const row = recordBodyRow({
      entry,
      checks: bodyChecks,
      today,
      asOf: bodyAsOf(bodyRollCalls.map((rollCall) => rollCall.vote_date)),
      composition: null,
      asymmetry: null,
      motionRules,
      previous: null,
    });
    // 2.11 Claims: one path for every body; a local body has none.
    const rollCallsB = bodyRollCalls.flatMap((rollCall) => {
      const converted = bundleRollCall(rollCall);
      return converted === null ? [] : [converted];
    });
    const measuresB = new Map<string, BMeasure>();
    for (const measure of measuresByKey.values()) {
      const converted = bundleMeasure(measure);
      if (converted !== null) measuresB.set(converted.source_key, converted);
    }
    const versionsByKey = new Map(versions.map((version) => [version.source_key, version]));
    const claimRows: ClaimRows = {
      families: inputs.families,
      versions: versions.map(bundleVersion),
      labels,
      rollCalls: rollCallsB,
      memberVotes: verifiedVotes,
      members,
      measures: [...measuresB.values()],
      sponsors: [],
    };
    const claims = [
      ...buildVoteClaims(row, claimRows, { mode: 'publish', fairnessSigned: inputs.fairnessSigned })
        .claims,
      ...buildSponsorshipClaims(row, claimRows, { mode: 'publish' }),
    ];
    if (claims.length > 0) {
      checks.push({
        name: `local_claim:${entry.key}`,
        passed: false,
        detail: String(claims.length),
      });
    }
    // 2.12 What goes out: every roll call in the body's window whose measure has a readable title,
    // including votes without a topic label (selection stays strict so no extra label jobs are queued).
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
      from: windowFrom ?? earliest ?? '0000-01-01',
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
    // 2.13 The per-body checks.
    const reason = heldReason(null, bodyChecks, entry);
    appendAll(checks, bodyCheckLines(entry.key, row.stage, reason, peopleMissing));
    // 2.15 Former memberships for the earlier-office proposals.
    appendAll(
      former,
      formerMemberships({
        body: entry,
        service: applied.service,
        current,
        votes: applied.votes,
        rollCallDates,
      }),
    );
    counts.push({
      bodyKey: entry.key,
      stage: row.stage,
      reason,
      coverage_reason: row.coverage_reason,
      roll_calls: bodyRollCalls.length,
      selected: selected.size,
      tag_jobs: jobs.length,
      tagged_versions: findingsOf.size,
      labels: labels.length,
      recall_pool: poolOfBody.length,
      members: members.length,
      complete_members: share.complete,
      people_missing: peopleMissing,
      person_matches: queue.proposals.length,
      prior_office_moved: applied.counts.moved,
      roll_calls_out: emittedRollCalls.length,
      unreadable_title_held: unreadableTitleHeld,
      named_roll_calls_out: byBasis.named.length,
      tally_derived_roll_calls_out: emitTallyDerived ? byBasis.tallyDerived.length : 0,
      tally_derived_roll_calls_held: emitTallyDerived ? 0 : byBasis.tallyDerived.length,
    });
  }
  return {
    rows: out,
    recallPool,
    tagJobs,
    personMatches,
    checks,
    former,
    tagged,
    priorOffice,
    bodies: counts,
    output: state,
  };
}

/** A chamber key that `bodyMemberKey` accepts, under which a local body's members are built. */
const STAND_IN_BODY = 'us-house';

/**
 * `buildBodyMembers` for a local body. The shared `bodyMemberKey` accepts chamber keys only, while
 * the row schema takes `legistar:<client>|<person>`; the body's key is used for nothing but the
 * rows' keys, so the rows are built under a chamber key and re-keyed to the body, each parsed
 * again with its schema.
 */
export function localBodyMembers(bodyKey: string, input: MembersInput): BRecordBodyMember[] {
  return buildBodyMembers({ ...input, body: { ...input.body, key: STAND_IN_BODY } }).map((row) =>
    BRecordBodyMemberSchema.parse({
      ...row,
      source_key: `${bodyKey}|${row.person_key}`,
      body_key: bodyKey,
    }),
  );
}

export function bodyAsOfMin(dates: readonly string[]): string | null {
  let earliest: string | null = null;
  for (const date of dates) if (earliest === null || date < earliest) earliest = date;
  return earliest;
}
