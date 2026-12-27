// PIPE-records: `records-build --scope <US|ST>`, stage `s13-records`. For one scope, in order:
// the inputs; per body the motion rules and their fixtures, classification, selection and the
// version tie, the issue screen, the labels queue, the stored labels, the recall pool, the
// reviewed earlier-office links (PIPE-prior-office), the known people, the members, the audit file
// and label promotion, the stage, the claims, the composition and the rows that go out; then the
// state's local bodies (PIPE-records-legistar steps 3 to 5); then the executive orders' entries
// and the executive action labels; then the reports, the review queues and the stage
// output. Selection joins rules 6 and 7 (sponsored-only and executive-action measures) after rules
// 1 to 5. Every byte read is a stage output, a records state object (the executive orders' texts by
// URL), a cached text, a stored finding or a repository file: this stage makes no request, and a
// voted text that is not cached waits for the next ingest (D-562). Logs carry counts only.
import { serviceDiagnostics, stateService } from './state-service.ts';
import type { StateHistory } from './state-history.ts';
import { stateVenue } from './state-venue.ts';
import { stateRecessPlan } from './state-recess.ts';
import { bodyCheckName } from './body-check-name.ts';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  AI_MODEL,
  SCREEN_ISSUE_LINES,
  labelFixedBlock,
  screenFixedBlock,
  tagOnlyFixedBlock,
} from '@citizenrun/ai';
import type {
  BMeasureLabel,
  BMeasureSponsor,
  BMemberVote,
  BPositionClaim,
  BRecordBody,
  BRecordBodyMember,
  BRollCall,
} from '@citizenrun/shared/kinds';
import { loadExecutiveActionIssuesSync } from '../lib/data-files.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import { loadMinutesAudits } from '../lib/data-files-minutes.ts';
import type {
  RecordsAuditsFile,
  RecordsBodyEntry,
  RecordsFiles,
  RecordsLocalFiles,
} from '../lib/data-files-records.ts';
import type { RunContext, StageResult } from '../lib/runner.ts';
import { checkAuditFile, bodyAuditFacts } from './audit-check.ts';
import type { BodyAuditFacts } from './audit-check.ts';
import type { RecallPoolRow } from './audit-draws.ts';
import { promoteLabels } from './audit-promote.ts';
import type { AuditBatch } from './audit-promote.ts';
import { readAuditBatches } from './audit-worksheets.ts';
import { auditState, bodyAsOf, bodyCoverage, recallState, recordBodyRow } from './bodies.ts';
import type { BodyChecks } from './bodies.ts';
import { bodyCheckLines, buildLocalBodies, heldReason } from './build-local.ts';
import { buildMinutesBodies } from './build-minutes.ts';
import {
  applyBodyLinks,
  currentOfficesOf,
  earlierOfficeInputs,
  earlierOfficeQueue,
  formerMemberships,
  serviceWindows,
  verifiedPriorOfficeWindows,
} from './build-prior-office.ts';
import { BuildReads, bodyLabelWork } from './build-labels.ts';
import { buildAttendance, copyCommittees, termFacts } from './build-service.ts';
import type { BodyLabelWork, LabelledText } from './build-labels.ts';
import {
  assembleExecutiveActionLabels,
  bodySelection,
  enqueueExecutiveDocuments,
  selectionInputs,
} from './build-issues.ts';
import type { BodySelection } from './build-issues.ts';
import { loadRecordsBuildInputs, readIngestOutput } from './build-inputs.ts';
import type { IngestOutput, RecordsBuildInputs } from './build-inputs.ts';
import type { BodyOutput } from './build-rows.ts';
import {
  bodyOutput,
  bundleMeasure,
  bundleRollCall,
  bundleVersion,
  byteOrder,
  distinctByKey,
} from './build-rows.ts';
import { writeScopeOutput } from './bundle-rows.ts';
import { executiveMeasures, readScopeExecutive } from './build-executive.ts';
import type { CheckLine, ScopeReports, ScopeRows } from './bundle-rows.ts';
import { buildVoteClaims, fairnessSigned } from './claims.ts';
import type { ClaimRows } from './claims.ts';
import {
  buildBodyMembers,
  completeShare,
  latestMemberRoll,
  serviceFromVotes,
} from './claims-members.ts';
import type { MembersInput } from './claims-members.ts';
import { createRecordsMethod } from './ingest.ts';
import {
  mergeLabelsQueue,
  orderLabelsQueue,
  readLabelQueue,
  isMinutesKind,
  relabelPlan,
  tagOnlyEntries,
  writeLabelQueue,
} from './label-queue.ts';
import type { LabelKind, LabelQueueEntry } from './label-queue.ts';
import { runBodyFixtures } from './motion-rules.fixtures.ts';
import { motionRuleSummary } from './motion-rules.ts';
import { membershipCheck, membershipInputs } from './membership-refresh.ts';
import { buildPeopleFacts, readPeopleRows } from './own-words-people.ts';
import type { PeopleFacts } from './own-words-people.ts';
import type { FormerMembership } from './prior-office.ts';
import {
  coalitionCheck,
  compositionNumbers,
  motionClasses,
  publishedComposition,
  recallPoolReport,
  unlabelledReport,
} from './reports.ts';
import type { CompositionReport } from './reports.ts';
import {
  STABILITY_SEED,
  readStabilitySample,
  stabilityFingerprint,
  stabilityReport,
  stabilitySample,
  writeStabilitySample,
} from './reports-stability.ts';
import type { StabilityReport } from './reports-stability.ts';
import {
  familyCountryMap,
  familyVersionMap,
  issueFamilyRows,
  rubricFamilies,
  rubricForPrompt,
} from './rubric.ts';
import { mergeDailyAdditions, readDailyAdditions } from './openstates.ts';
import { buildSponsorshipClaims } from './sponsors.ts';
import type { RecordsRollCallRow } from './rows.ts';
import type { IngestRollCall, SelectionRow } from './types.ts';
import { appendAll } from '../lib/arrays.ts';

export { RECORDS_STAGE } from './bundle-rows.ts';
export type { RecordsBuildInputs } from './build-inputs.ts';
export type { HeldReason } from './build-local.ts';

/** A scope that no body of `bodies.yaml` has (`records.unknown_scope`, exit 2). */
export class RecordsScopeError extends Error {
  override readonly name = 'RecordsScopeError';
  readonly code = 'records.unknown_scope';

  constructor() {
    super('records.unknown_scope');
  }
}

export type RecordsBuildOptions = {
  /** The repository files; `data/` when absent. */
  readonly inputs?: RecordsBuildInputs;
  /**
   * The Legistar clients and the reviewed earlier-office links; read from the inputs' repository
   * root (`fixtureRoot`) when absent.
   */
  readonly localFiles?: Pick<RecordsLocalFiles, 'legistarClients' | 'priorOffice'>;
};

/**
 * A roll call voted within this many days before the run is sent out with its member votes whether
 * or not its measure has a label (D-945); it is in no claim until a label passes the gates.
 */
export const RECENT_VOTE_DAYS = 30;

/** The kinds of roll call never sent out, whatever their measure (T-roll_calls). */
const NEVER_SENT: ReadonlySet<BRollCall['kind']> = new Set(['committee', 'nomination']);

/** The first day of the recent window: `today` less RECENT_VOTE_DAYS days. */
export function recentFrom(today: string): string {
  const day = Date.parse(`${today}T00:00:00.000Z`) - RECENT_VOTE_DAYS * 86_400_000;
  return new Date(day).toISOString().slice(0, 10);
}

/**
 * A body's output with the 30-day rule (D-945) and retained state calls: each eligible call that the labels did not
 * send out (no committee or nomination vote) is added with its kept member votes, its measure, its
 * version and the measure's sponsors, when the measure goes out (it has an https source) and its
 * version is known. No label, claim or evidence row is added.
 */
export function withRecentRollCalls(
  sent: BodyOutput,
  i: {
    readonly from: string;
    readonly retained?: ReadonlySet<string>;
    readonly rollCalls: readonly BRollCall[];
    readonly memberVotes: readonly BMemberVote[];
    readonly sponsors: readonly BMeasureSponsor[];
    readonly measureSent: (key: string) => boolean;
    readonly versionKnown: (key: string) => boolean;
  },
): BodyOutput {
  const already = new Set(sent.rollCalls.map((row) => row.source_key));
  const recent = i.rollCalls.filter(
    (row) =>
      (row.vote_date >= i.from || i.retained?.has(row.source_key) === true) &&
      !already.has(row.source_key) &&
      !NEVER_SENT.has(row.kind) &&
      i.measureSent(row.measure_key) &&
      (row.version_key === null || i.versionKnown(row.version_key)),
  );
  if (recent.length === 0) return sent;
  const keys = new Set(recent.map((row) => row.source_key));
  const measureKeys = new Set(sent.measureKeys);
  const versionKeys = new Set(sent.versionKeys);
  const newMeasures = new Set<string>();
  for (const row of recent) {
    if (!measureKeys.has(row.measure_key)) newMeasures.add(row.measure_key);
    measureKeys.add(row.measure_key);
    if (row.version_key !== null) versionKeys.add(row.version_key);
  }
  return {
    rollCalls: [...sent.rollCalls, ...recent],
    memberVotes: [
      ...sent.memberVotes,
      ...i.memberVotes.filter((vote) => keys.has(vote.roll_call_key)),
    ],
    measureKeys,
    versionKeys,
    labels: sent.labels,
    sponsors: [
      ...sent.sponsors,
      ...i.sponsors.filter((sponsor) => newMeasures.has(sponsor.measure_key)),
    ],
  };
}

const EMPTY_INGEST: IngestOutput = {
  rollCalls: [],
  memberVotes: [],
  members: [],
  measures: [],
  versions: [],
  sponsors: [],
  datasets: {},
};

/** The source's roll call as it came in, before the method classifies, ties and decides it. */
export function asIngested(row: RecordsRollCallRow): IngestRollCall {
  return {
    source_key: row.source_key,
    body_key: row.body_key,
    session: row.session,
    roll_number: row.roll_number,
    vote_date: row.vote_date,
    motion_text: row.motion_text,
    question: row.question,
    procedure: row.procedure,
    measure_key: row.measure_key,
    measure_type: row.measure_type,
    measure_title: row.measure_title,
    yes_count: row.yes_count,
    no_count: row.no_count,
    present_count: row.present_count,
    not_voting_count: row.not_voting_count,
    party_tallies: row.party_tallies,
    tally_only: row.tally_only,
    result: row.result,
    passed: row.passed,
    source_url: row.source_url,
    cross_check: row.cross_check,
    checked_at: row.checked_at,
    ...(row.held_back === undefined ? {} : { held_back: row.held_back }),
    ...(row.held_back_reason === undefined ? {} : { held_back_reason: row.held_back_reason }),
  };
}

type RuleFile = NonNullable<ReturnType<RecordsBuildInputs['motionRules']['get']>>;

/** Each rule file's fixture outcome by fixture root and body, run once per process. */
const fixtureOutcomes = new WeakMap<RuleFile, Map<string, Promise<boolean>>>();

/** True when a body's rule file has at least one fixture case and every case passes. */
function fixturesPass(root: string, bodyKey: string, rules: RuleFile): Promise<boolean> {
  const byRoot = fixtureOutcomes.get(rules) ?? new Map<string, Promise<boolean>>();
  fixtureOutcomes.set(rules, byRoot);
  const key = `${root}\u0000${bodyKey}`;
  let outcome = byRoot.get(key);
  if (outcome === undefined) {
    outcome = runBodyFixtures(root, bodyKey, rules).then(
      (results) => results.length > 0 && results.every((result) => result.pass),
    );
    byRoot.set(key, outcome);
  }
  return outcome;
}

/** A person key the loader can resolve: one of the full bundle's people, or a filing key. */
function knownPerson(people: PeopleFacts, personKey: string): boolean {
  return people.known.has(personKey) || personKey.startsWith('filing:');
}

/** What the first pass of a body leaves for the second. */
type BodyWork = {
  readonly entry: RecordsBodyEntry;
  readonly service: ReturnType<typeof serviceDiagnostics> | null;
  readonly sourceCommittees: number;
  readonly scopeReview: number;
  readonly hold: 'no_rule_file' | 'fixtures_failed' | null;
  readonly rollCalls: readonly RecordsRollCallRow[];
  readonly selection: readonly SelectionRow[];
  readonly ruleCounts: BodySelection['counts'] | null;
  readonly labelWork: BodyLabelWork | null;
  readonly keptVotes: readonly BMemberVote[];
  readonly peopleMissing: number;
  readonly members: readonly BRecordBodyMember[];
  readonly share: ReturnType<typeof completeShare>;
  readonly auditFile: RecordsAuditsFile | null;
};

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The scope's stability sample and report (PIPE-records-reports "Stability run"). */
async function stability(
  ctx: RunContext,
  inputs: RecordsBuildInputs,
  labelledVersions: readonly string[],
): Promise<StabilityReport | null> {
  const order = [
    ...inputs.issueIds,
    ...[...inputs.rubric.keys()]
      .filter((issue) => !inputs.issueIds.includes(issue))
      .sort(byteOrder),
  ];
  const block = labelFixedBlock(rubricForPrompt(rubricFamilies(inputs.rubric, order)));
  const fingerprint = stabilityFingerprint({
    rubricBlockSha256: sha256Hex(block),
    model: AI_MODEL,
  });
  const stored = await readStabilitySample(ctx);
  if (stored !== null) {
    return stabilityReport({
      sample: stored.sample,
      fingerprint,
      lastRunFingerprint: stored.fingerprint,
    });
  }
  if (labelledVersions.length === 0) {
    return null;
  }
  const sample = stabilitySample(labelledVersions, STABILITY_SEED);
  await writeStabilitySample(ctx, { sample, fingerprint });
  return stabilityReport({ sample, fingerprint, lastRunFingerprint: null });
}

/**
 * The scope's queue entries as one read-modify-write of the labels queue: each added entry once
 * per kind and text, a text with findings only when the re-labelling plan names it. Returns the
 * number of entries added by kind; the queue is not rewritten when nothing was added.
 */
async function writeQueue(
  ctx: RunContext,
  inputs: RecordsBuildInputs,
  added: readonly LabelQueueEntry[],
  labelled: readonly LabelledText[],
  hasFindings: {
    readonly la: ReadonlySet<string>;
    readonly s: ReadonlySet<string>;
    readonly t: ReadonlySet<string>;
  },
): Promise<Record<LabelKind, number>> {
  const queued: Record<LabelKind, number> = {
    label_a: 0,
    label_b: 0,
    issue_screen: 0,
    own_words: 0,
    tag_only: 0,
  };
  if (added.length === 0) return queued;
  const familiesByIssue = new Map<string, string[]>();
  for (const file of inputs.rubric.values()) {
    familiesByIssue.set(
      file.issue,
      file.families.map((family) => family.id),
    );
  }
  const relabel = relabelPlan(labelled, familyVersionMap(inputs.rubric), familiesByIssue);
  const existing = await readLabelQueue(ctx.bucket);
  const merged = mergeLabelsQueue(
    existing,
    added,
    (sha, pass) =>
      pass === 'LA'
        ? hasFindings.la.has(sha)
        : pass === 'S'
          ? hasFindings.s.has(sha)
          : pass === 'T' && hasFindings.t.has(sha),
    relabel,
  );
  if (merged.length === existing.length) return queued;
  for (const entry of merged.slice(existing.length)) {
    if (!isMinutesKind(entry.kind)) queued[entry.kind] += 1;
  }
  const bodySort = new Map(inputs.bodies.map((body) => [body.key, body.sort]));
  await writeLabelQueue(ctx.bucket, orderLabelsQueue(merged, bodySort));
  return queued;
}

/**
 * PIPE-records for one scope. Throws RecordsScopeError for a scope no body has, and the people
 * reader's FullBundleMissingError when no full bundle is published. A failed audit file is a
 * blocking check: the scope keeps its last good output (PC12A-27).
 */
export async function runRecordsBuild(
  ctx: RunContext,
  scope: string,
  opts: RecordsBuildOptions = {},
): Promise<StageResult> {
  const batch = await prepareBuild(ctx, [scope], opts);
  return buildScope(ctx, scope, batch);
}

/** Read the full edition once. Never share mutable per-scope ingest or label state. */
async function prepareBuild(ctx: RunContext, scopes: readonly string[], opts: RecordsBuildOptions) {
  const inputs = opts.inputs ?? (await loadRecordsBuildInputs());
  const known = new Set(inputs.bodies.map((body) => body.scope));
  if (
    scopes.length === 0 ||
    scopes.length !== new Set(scopes).size ||
    scopes.some((scope) => !known.has(scope))
  ) {
    throw new RecordsScopeError();
  }
  const localFiles = opts.localFiles ?? loadRecordsFiles(inputs.fixtureRoot);
  const rows = await readPeopleRows(ctx);
  const people = buildPeopleFacts(rows);
  const terms = termFacts(rows.officeholders, rows.offices);
  const files: RecordsFiles = {
    bodies: inputs.bodies,
    motionRules: inputs.motionRules,
    screenKeywords: inputs.screenKeywords,
    labelOverrides: null,
    corrections: null,
    audits: inputs.audits,
    fairness: inputs.fairness,
    ownWordsSources: null,
    priorOffice: localFiles.priorOffice,
  };
  const earlier = earlierOfficeInputs(files, people, inputs.bodies);
  const membership = membershipInputs(rows, inputs.bodies);
  return {
    inputs,
    localFiles,
    people,
    files,
    earlier,
    terms,
    membership,
    service: stateService(rows, ctx.today),
  };
}

/** A single writer in caller order. A failed check stops the batch before another scope starts. */
export async function runRecordsBatch(
  ctx: RunContext,
  scopes: readonly string[],
  opts: RecordsBuildOptions = {},
): Promise<StageResult[]> {
  const prepared = await prepareBuild(ctx, scopes, opts);
  ctx.log.info('records.batch_start', {
    version: prepared.people.fullVersion,
    scopes: scopes.length,
  });
  const results: StageResult[] = [];
  for (const scope of scopes) {
    const result = await buildScope(ctx, scope, prepared);
    results.push(result);
    if (result.checks.some((check) => !check.passed)) break;
  }
  ctx.log.info('records.batch_done', {
    version: prepared.people.fullVersion,
    processed: results.length,
    requested: scopes.length,
  });
  return results;
}

async function buildScope(
  ctx: RunContext,
  scope: string,
  prepared: Awaited<ReturnType<typeof prepareBuild>>,
): Promise<StageResult> {
  const { inputs, localFiles, people, files, earlier } = prepared;
  const scopeBodies = inputs.bodies
    .filter((body) => body.scope === scope)
    .sort((a, b) => a.sort - b.sort);
  // Congress and state chambers here; the local bodies after them (buildLocalBodies).
  const bodies = scopeBodies.filter((body) => body.tier !== 'local');
  const monthly = await readIngestOutput(ctx, scope);
  // A state's daily additions are merged with its last monthly output by roll-call key (D-945).
  const daily = scope === 'US' ? null : await readDailyAdditions(ctx, scope);
  let ingested = monthly;
  if (daily !== null) {
    const merged = mergeDailyAdditions(monthly, daily);
    ingested = merged.output;
    ctx.log.info('records.daily_merged', {
      scope,
      added: merged.added,
      duplicates: merged.duplicates,
      conflicts: merged.conflicts.length,
    });
  }
  const ingest = ingested ?? EMPTY_INGEST;
  const recentStart = recentFrom(ctx.today);
  const former: FormerMembership[] = [];
  const linkCounts = { links_applied: 0, person_unknown: 0, moved: 0 };
  const method = createRecordsMethod(files, inputs.rubric);
  const families = issueFamilyRows(inputs.rubric);
  const familyVersions = familyVersionMap(inputs.rubric);
  const familyCountries = familyCountryMap(inputs.rubric);
  const reads = new BuildReads(ctx.bucket);
  const measuresByKey = new Map(ingest.measures.map((row) => [row.source_key, row]));
  const versionsByKey = new Map(ingest.versions.map((row) => [row.source_key, row]));
  const bodyOfRollCall = new Map(ingest.rollCalls.map((row) => [row.source_key, row.body_key]));
  const votesByBody = new Map<string, BMemberVote[]>();
  for (const vote of ingest.memberVotes) {
    const body = bodyOfRollCall.get(vote.roll_call_key);
    if (body === undefined) continue;
    const list = votesByBody.get(body) ?? [];
    list.push(vote);
    votesByBody.set(body, list);
  }
  const keptSponsors = ingest.sponsors.filter((sponsor) => knownPerson(people, sponsor.person_key));
  // Rules 6 and 7's inputs: the copied executive output, the current members, the sponsors.
  const executive = await readScopeExecutive(ctx, scope);
  const ruleInputs = selectionInputs({
    scope,
    bodies,
    localBodies: scopeBodies.filter((body) => body.tier === 'local'),
    people,
    ingest,
    executive,
  });

  // 2. Per body, first pass: everything up to the members.
  const works: BodyWork[] = [];
  const excludedFromFloor = new Set<string>();
  for (const entry of bodies) {
    const windowFrom = entry.window_from;
    const inWindow = ingest.rollCalls.filter(
      (row) => row.body_key === entry.key && (windowFrom === null || row.vote_date >= windowFrom),
    );
    const rules = inputs.motionRules.get(entry.key) ?? null;
    let hold: BodyWork['hold'] = null;
    let rollCalls: readonly RecordsRollCallRow[] = inWindow;
    let selection: readonly SelectionRow[] = [];
    let ruleCounts: BodySelection['counts'] | null = null;
    let labelWork: BodyLabelWork | null = null;
    if (rules === null) {
      hold = 'no_rule_file';
    } else if (!(await fixturesPass(inputs.fixtureRoot, entry.key, rules))) {
      hold = 'fixtures_failed';
    } else {
      // 2.1 Classify, tie, decide and select with the body's own rules.
      const tier = entry.tier === 'congress' ? 'congress' : 'state';
      const classified = method.classify({
        bodyKey: entry.key,
        rollCalls: inWindow.map(asIngested),
      });
      const measureKeys = new Set(
        classified.map((row) => row.measure_key).filter((key): key is string => key !== null),
      );
      const versionMap = method.tieVersions({
        bodyKey: entry.key,
        tier,
        rollCalls: classified,
        versions: ingest.versions.filter((version) => measureKeys.has(version.measure_key)),
        today: ctx.today,
      });
      rollCalls = method.decide({ bodyKey: entry.key, rollCalls: classified, versionMap });
      const ruled = bodySelection({
        entry,
        voted: method.select({ bodyKey: entry.key, tier, rollCalls }),
        inputs: ruleInputs,
        versions: ingest.versions,
      });
      selection = ruled.rows;
      ruleCounts = ruled.counts;
      // 2.2 to 2.5: the screen, the queue, the labels and the recall pool.
      labelWork = await bodyLabelWork({
        reads,
        entry,
        rollCalls,
        selection,
        measuresByKey,
        versionsByKey,
        ruleVersions: ruled.ruleVersions,
        screenKeywords: inputs.screenKeywords,
        familyVersions,
        familyCountries,
        labelBlockChars: method.labelBlockChars(),
        screenBlockChars: screenFixedBlock().length,
        now: ctx.now,
      });
    }
    // Only the chamber can create a chamber-wide attendance opportunity.
    // Retain the original ingest for committee work. A venue still under review
    // stays in the member diagnostics, but cannot create a public vote or absence.
    const identifiedCommittees = new Set<string>();
    let scopeReview = 0;
    if (entry.tier === 'state')
      for (const motion of rollCalls) {
        const venue = stateVenue(motion);
        if (venue === 'no-hold') continue;
        excludedFromFloor.add(motion.source_key);
        if (venue === 'committee') identifiedCommittees.add(motion.source_key);
        else scopeReview++;
      }
    // The tally-only flag comes from the ingest row, never from the votes.
    const inWindowKeys = new Set(inWindow.map((row) => row.source_key));
    const bodyVotes = (votesByBody.get(entry.key) ?? []).filter((vote) =>
      inWindowKeys.has(vote.roll_call_key),
    );
    const chamberRollCalls = rollCalls
      .filter(
        (row) =>
          row.kind !== 'committee' &&
          !identifiedCommittees.has(row.source_key) &&
          row.held_back !== true,
      )
      .map((row) => ({
        key: row.source_key,
        date: row.vote_date,
        hasMemberVotes: !row.tally_only,
      }));
    const asMembersVotes = (rows: readonly BMemberVote[]): MembersInput['votes'] =>
      rows.map((vote) => ({
        rollCallKey: vote.roll_call_key,
        personKey: vote.person_key,
        option: vote.option,
      }));
    // 2.6a The reviewed earlier-office links of this body, before the known-people filter: the
    // earlier key's votes and service inside the reviewed dates become the person's.
    const rollCallDates = new Map(inWindow.map((row) => [row.source_key, row.vote_date]));
    const applied = applyBodyLinks({
      bodyKey: entry.key,
      links: earlier.links,
      votes: bodyVotes,
      rollCallDates,
      service:
        entry.tier === 'congress'
          ? serviceFromVotes(chamberRollCalls, asMembersVotes(bodyVotes))
          : serviceWindows(ingest.members.filter((row) => row.body_key === entry.key)),
      known: people.known,
    });
    linkCounts.links_applied += applied.counts.links_applied;
    linkCounts.person_unknown += applied.counts.person_unknown;
    linkCounts.moved += applied.counts.moved;
    // 2.6 Only people the loader can resolve.
    const keptVotes = applied.votes.filter((vote) => knownPerson(people, vote.person_key));
    // 2.7 Members.
    const current = currentOfficesOf(people, entry);
    const earliest = inWindow.reduce<string | null>(
      (n, row) => (n === null || row.vote_date < n ? row.vote_date : n),
      null,
    );
    const pastTerms = people.pastOffices?.({
      officeTypeIds: entry.office_type_ids,
      state: entry.state,
      jurisdiction: entry.jurisdiction,
    });
    const priorOffice = verifiedPriorOfficeWindows({
      known: people.known,
      current,
      votes: keptVotes,
      rollCallDates,
      service: applied.service,
      ...(pastTerms === undefined ? {} : { pastTerms }),
      reviewed: applied.windows,
    });
    const members = buildBodyMembers({
      body: { key: entry.key, windowFrom: windowFrom ?? earliest ?? ctx.today },
      chamberRollCalls,
      votes: asMembersVotes(keptVotes),
      service: applied.service,
      current,
      priorOffice,
    });
    // State service rows in the ingest are linked-voters only. Count a missing current holder
    // against completeness only when the full bundle confirms service by a floor roll.
    const latest =
      entry.tier === 'state'
        ? latestMemberRoll(
            rollCalls.filter((m) => !excludedFromFloor.has(m.source_key) && m.held_back !== true),
            ctx.today,
          )
        : null;
    const serving = new Set<string>();
    if (latest !== null) {
      for (const { bodyKey, personKey, since } of earlier.current) {
        if (bodyKey !== entry.key || since === null || since > latest) continue;
        if (people.known.has(personKey)) serving.add(personKey);
      }
    }
    // The former memberships the earlier-office queue proposes from, any key, known or not.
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
    works.push({
      entry,
      service:
        entry.tier === 'state'
          ? serviceDiagnostics(current, prepared.service, members, latest)
          : null,
      sourceCommittees: identifiedCommittees.size,
      scopeReview,
      hold,
      rollCalls,
      selection,
      ruleCounts,
      labelWork,
      keptVotes,
      peopleMissing: applied.votes.length - keptVotes.length,
      members,
      share: completeShare(members, serving),
      auditFile: inputs.audits.get(entry.key) ?? null,
    });
  }

  // After the members step: the scope's committees output copied, and attendance computed over
  // every roll call of the ingest output (PIPE-records-committees, PIPE-records-attendance).
  const committees = await copyCommittees(ctx, scope);
  const attendance = await buildAttendance(ctx, scope, {
    terms: prepared.terms,
    bodies: works.map((work) => ({ entry: work.entry, members: work.members })),
    ingest: {
      ...ingest,
      rollCalls: ingest.rollCalls.filter(
        (row) => !excludedFromFloor.has(row.source_key) && row.held_back !== true,
      ),
    },
    currentOffices: (body) => people.currentOffices(body),
  });

  // 2.8 The audit files, then promotion by every passed batch of the scope's bodies.
  const checks: CheckLine[] = [];
  const facts = new Map<string, BodyAuditFacts>();
  const batches: AuditBatch[] = [];
  for (const work of works) {
    const file = work.auditFile;
    if (file !== null) {
      const check = checkAuditFile(file);
      if (check.mismatches > 0 || check.agentPassed > 0) {
        checks.push({
          name: bodyCheckName('audit_file', work.entry.key),
          passed: false,
          detail: `mismatches=${String(check.mismatches)}; agent_passed=${String(check.agentPassed)}`,
        });
        continue;
      }
      const read = await readAuditBatches(ctx, work.entry.key, file);
      appendAll(batches, read.batches);
      if (read.missing.length > 0) {
        ctx.log.warn('records.audit_batches_missing', {
          bodyKey: work.entry.key,
          missing: read.missing.length,
        });
      }
    }
    facts.set(work.entry.key, bodyAuditFacts(file));
  }
  const promoted = new Map(
    promoteLabels(distinctByKey(works.map((work) => work.labelWork?.labels ?? [])), batches).map(
      (label) => [label.source_key, label],
    ),
  );

  // 2.9 to 2.12, second pass: the stage, the claims, the composition and what goes out.
  const signed = fairnessSigned(families, inputs.fairness);
  const versionRows = (keys: Iterable<string>) =>
    [...keys].flatMap((key) => {
      const row = versionsByKey.get(key);
      return row === undefined ? [] : [bundleVersion(row)];
    });
  const out = {
    bodies: [] as BRecordBody[],
    measures: [] as ReturnType<typeof bundleMeasure>[],
    versions: [] as ReturnType<typeof bundleVersion>[][],
    labels: [] as BMeasureLabel[][],
    sponsors: [] as BMeasureSponsor[][],
    rollCalls: [] as BRollCall[],
    memberVotes: [] as BMemberVote[],
    members: [] as BRecordBodyMember[],
    claims: [] as BPositionClaim[],
    recallPool: [] as RecallPoolRow[],
  };
  const compositions: { body_key: string; report: CompositionReport }[] = [];
  const coalition: ScopeReports['coalition']['pairs'] = [];
  const classes: ScopeReports['motionClasses']['bodies'] = [];
  const bodyCounts: Record<string, unknown>[] = [];
  const stateHistory: StateHistory['calls'] = [];
  for (const work of works) {
    const { entry } = work;
    const bodyLabels = (work.labelWork?.labels ?? []).map(
      (label) => promoted.get(label.source_key) ?? label,
    );
    const publishable = work.rollCalls.filter(
      (row) => !excludedFromFloor.has(row.source_key) && row.held_back !== true,
    );
    const rollCallsB = publishable.flatMap((row) => {
      const converted = bundleRollCall(row);
      return converted === null ? [] : [converted];
    });
    const versionKeys = new Set<string>(bodyLabels.map((label) => label.version_key));
    for (const row of rollCallsB) if (row.version_key !== null) versionKeys.add(row.version_key);
    // A sponsored-only or executive-action measure has labels and no roll call (rules 6 and 7).
    const measureKeys = new Set([
      ...rollCallsB.map((row) => row.measure_key),
      ...bodyLabels.map((label) => label.measure_key),
    ]);
    const measures = [...measureKeys].flatMap((key) => {
      const row = measuresByKey.get(key);
      const converted = row === undefined ? null : bundleMeasure(row);
      return converted === null ? [] : [converted];
    });
    const share = work.share;
    const auditFile = work.auditFile;
    const checksOfBody: BodyChecks = {
      coverage: bodyCoverage(
        entry,
        ingested === null
          ? null
          : { rollCallsWithMemberVotes: work.rollCalls.filter((row) => !row.tally_only).length },
      ),
      motionRulesPass: work.hold === null,
      recall: recallState(auditFile),
      members: { complete: share.complete, total: share.of },
      audit: auditState(auditFile),
    };
    const rules = inputs.motionRules.get(entry.key) ?? null;
    const rowInput = {
      entry,
      checks: checksOfBody,
      today: ctx.today,
      asOf: bodyAsOf(work.rollCalls.map((row) => row.vote_date)),
      asymmetry: null,
      motionRules: rules === null ? null : motionRuleSummary(rules),
      previous: null,
    };
    const first = recordBodyRow({ ...rowInput, composition: null });
    const claimRows: ClaimRows = {
      families,
      versions: versionRows(versionKeys),
      labels: bodyLabels,
      rollCalls: rollCallsB,
      memberVotes: work.keptVotes,
      members: work.members,
      measures,
      sponsors: keptSponsors,
    };
    // 2.10 Claims.
    const voteClaims = buildVoteClaims(first, claimRows, {
      mode: 'publish',
      fairnessSigned: signed,
    });
    const claims = [
      ...voteClaims.claims,
      ...buildSponsorshipClaims(first, claimRows, { mode: 'publish' }),
    ];
    // 2.11 Composition: published for a directed body only.
    const bodyFacts = facts.get(entry.key) ?? bodyAuditFacts(null);
    const report =
      first.window_from === null
        ? null
        : compositionNumbers({
            body: first,
            claims,
            rollCalls: rollCallsB,
            labels: bodyLabels,
            signedOn: bodyFacts.compositionSignedOn,
            sponsors: keptSponsors,
            partyOf: (key) => people.partyOf(key),
          });
    if (report !== null) compositions.push({ body_key: entry.key, report });
    const row =
      first.stage === 'directed' && report !== null
        ? recordBodyRow({ ...rowInput, composition: publishedComposition(report) })
        : first;
    // 2.12 What goes out.
    const measureSent = (key: string) => {
      const row = measuresByKey.get(key);
      return row !== undefined && bundleMeasure(row) !== null;
    };
    const versionKnown = (key: string) => versionsByKey.has(key);
    const base = bodyOutput({
      rollCalls: rollCallsB,
      memberVotes: work.keptVotes,
      labels: bodyLabels,
      sponsors: keptSponsors,
    });
    const { retained, receipts, eligible, history } =
      entry.tier === 'state' && work.hold !== 'fixtures_failed'
        ? stateRecessPlan({
            measures: measuresByKey,
            sourceVotes: votesByBody.get(entry.key) ?? [],
            service: prepared.service,
            windowFrom: entry.window_from,
            today: ctx.today,
            rollCalls: publishable,
            members: work.members,
            memberVotes: work.keptVotes,
            measureSent,
            versionKnown,
            existing: new Set([
              ...base.rollCalls.map((call) => call.source_key),
              ...rollCallsB
                .filter((call) => call.vote_date >= recentStart)
                .map((call) => call.source_key),
            ]),
          })
        : {
            retained: new Set<string>(),
            receipts: new Map<string, string>(),
            eligible: 0,
            history: undefined,
          };
    const sent = withRecentRollCalls(base, {
      from: recentStart,
      rollCalls: rollCallsB,
      memberVotes: work.keptVotes,
      sponsors: keptSponsors,
      retained,
      measureSent,
      versionKnown,
    });
    if (history) {
      const published = new Set(sent.rollCalls.map((call) => call.source_key));
      if (history.calls.some((call) => call.in_edition !== published.has(call.source_key))) {
        throw new Error('state history selection disagrees with published roll calls');
      }
      appendAll(stateHistory, history.calls);
    }
    out.bodies.push(row);
    for (const key of sent.measureKeys) {
      const source = measuresByKey.get(key);
      out.measures.push(source === undefined ? null : bundleMeasure(source));
    }
    out.versions.push(versionRows(sent.versionKeys));
    out.labels.push(sent.labels);
    out.sponsors.push(sent.sponsors);
    // Keep corrected citations out of the classifier, claims and audit inputs.
    for (const call of sent.rollCalls) {
      const source = receipts.get(call.source_key);
      out.rollCalls.push(source ? { ...call, source_url: source } : call);
    }
    appendAll(out.memberVotes, sent.memberVotes);
    appendAll(out.members, work.members);
    appendAll(out.claims, claims);
    appendAll(out.recallPool, work.labelWork?.recallPool ?? []);
    appendAll(
      coalition,
      coalitionCheck({
        bodyKey: entry.key,
        labels: bodyLabels,
        rollCalls: rollCallsB,
        memberVotes: work.keptVotes,
      }),
    );
    classes.push(motionClasses({ bodyKey: entry.key, kinds: work.rollCalls.map((r) => r.kind) }));

    const reason = heldReason(work.hold, checksOfBody, entry);
    appendAll(checks, bodyCheckLines(entry.key, row.stage, reason, work.peopleMissing));
    bodyCounts.push({
      bodyKey: entry.key,
      stage: row.stage,
      reason,
      roll_calls: work.rollCalls.length,
      published_roll_calls: sent.rollCalls.length,
      published_member_votes: sent.memberVotes.length,
      eligible_state_calls: eligible,
      known_state_committee_calls: work.sourceCommittees,
      state_venue_review_calls: work.scopeReview,
      ...work.service,
      ...history?.counts,
      verified_floor_receipts: receipts.size,
      retained_older_state_calls: sent.rollCalls.filter(
        (r) => r.vote_date < recentStart && retained.has(r.source_key),
      ).length,
      tally_only: work.rollCalls.filter((r) => r.tally_only).length,
      selected: work.selection.filter((s) => s.selected).length,
      selected_sponsorship: work.ruleCounts?.selected_sponsorship ?? 0,
      selected_executive: work.ruleCounts?.selected_executive ?? 0,
      rule_no_version: work.ruleCounts?.rule_no_version ?? 0,
      measures_to_label: work.labelWork?.counts.measures_to_label ?? 0,
      text_missing: work.labelWork?.counts.text_missing ?? 0,
      labels_read: work.labelWork?.counts.labels_read ?? 0,
      screen_pending: work.labelWork?.counts.screen_pending ?? 0,
      recall_pool: work.labelWork?.recallPool.length ?? 0,
      members: work.members.length,
      completeness_total: share.of,
      completeness_passed: share.complete,
      complete_members: work.members.filter((m) => m.complete).length,
      people_missing: work.peopleMissing,
      claims: claims.length,
    });
  }

  // 2.13 The state's local bodies (PIPE-records-legistar steps 3 to 5).
  const local = await buildLocalBodies(ctx, scope, {
    bodies: inputs.bodies,
    legistarClients: localFiles.legistarClients,
    audits: inputs.audits,
    people,
    repoRoot: inputs.fixtureRoot,
    links: earlier.links,
    families,
    fairnessSigned: signed,
  });
  appendAll(out.bodies, local.rows.record_bodies ?? []);
  appendAll(out.measures, local.rows.measures ?? []);
  out.versions.push([...(local.rows.measure_versions ?? [])]);
  out.labels.push([...(local.rows.measure_labels ?? [])]);
  appendAll(out.rollCalls, local.rows.roll_calls ?? []);
  appendAll(out.memberVotes, local.rows.member_votes ?? []);
  appendAll(out.members, local.rows.record_body_members ?? []);
  appendAll(out.claims, local.rows.position_claims ?? []);
  appendAll(out.recallPool, local.recallPool);
  appendAll(checks, local.checks);
  appendAll(former, local.former);
  linkCounts.links_applied += local.priorOffice.links_applied;
  linkCounts.person_unknown += local.priorOffice.person_unknown;
  linkCounts.moved += local.priorOffice.moved;
  for (const counts of local.bodies) bodyCounts.push({ ...counts });

  // 2.14 The state's minutes bodies (PIPE-records-bodies, D-942 O-Q).
  const minutes = await buildMinutesBodies(ctx, scope, {
    people,
    minutesAudits: inputs.minutesAudits ?? loadMinutesAudits(join(inputs.fixtureRoot, 'data')),
  });
  appendAll(out.bodies, minutes.rows.record_bodies ?? []);
  appendAll(out.measures, minutes.rows.measures ?? []);
  out.versions.push([...(minutes.rows.measure_versions ?? [])]);
  out.labels.push([...(minutes.rows.measure_labels ?? [])]);
  appendAll(out.rollCalls, minutes.rows.roll_calls ?? []);
  appendAll(out.memberVotes, minutes.rows.member_votes ?? []);
  appendAll(out.members, minutes.rows.record_body_members ?? []);
  appendAll(checks, minutes.checks);
  for (const counts of minutes.bodies) bodyCounts.push({ ...counts });

  // The executive orders' pass A entries and the executive action labels.
  const documents = await enqueueExecutiveDocuments(
    ctx,
    scope,
    executive,
    method.labelBlockChars(),
  );
  const executiveLabels = await assembleExecutiveActionLabels({
    reads,
    executive,
    texts: documents.texts,
    ruleFile: loadExecutiveActionIssuesSync(join(inputs.fixtureRoot, 'data')),
    familyVersions,
  });

  // The labels queue: one read-modify-write for the scope (PC12B-54); tags after own words.
  const added = [
    ...works.flatMap((work) => [
      ...(work.labelWork?.labelEntries ?? []),
      ...(work.labelWork?.screenEntries ?? []),
    ]),
    ...documents.entries,
    ...tagOnlyEntries(
      [...local.tagJobs, ...minutes.tagJobs],
      tagOnlyFixedBlock(SCREEN_ISSUE_LINES).length,
      ctx.now,
    ),
  ];
  const labelled = [
    ...works.flatMap((work) => work.labelWork?.labelled ?? []),
    ...executiveLabels.labelled,
  ];
  const queued = await writeQueue(ctx, inputs, added, labelled, {
    la: new Set(labelled.map((text) => text.textSha256)),
    s: new Set<string>(),
    t: new Set([...local.tagged, ...minutes.tagged]),
  });

  // The review queues: each local body's person matches and the scope's earlier offices.
  const priorOfficeQueue = earlierOfficeQueue(scope, earlier, former, people);

  // 3. Reports.
  const scopeLabels = distinctByKey(out.labels);
  const reports: ScopeReports = {
    stateHistory,
    composition: { bodies: compositions },
    unlabelled: unlabelledReport({
      pool: out.recallPool,
      sponsors: keptSponsors,
      partyOf: (key) => people.partyOf(key),
    }),
    coalition: { pairs: coalition },
    motionClasses: { bodies: classes },
    recallPool: recallPoolReport(out.recallPool),
    stability: await stability(
      ctx,
      inputs,
      [...new Set(scopeLabels.map((label) => label.version_key))].sort(byteOrder),
    ),
    queues: {
      personMatches: [...local.personMatches, ...minutes.personMatches],
      priorOffice: priorOfficeQueue,
    },
  };

  // 4. Write, with the executive actions copied, their measures carried and their labels.
  const carried = executiveMeasures(executive, (key) => {
    const source = measuresByKey.get(key);
    return source === undefined ? null : bundleMeasure(source);
  });
  const rows: ScopeRows = {
    record_bodies: out.bodies,
    measures: distinctByKey([
      out.measures.filter((row): row is NonNullable<typeof row> => row !== null),
      carried.measures,
    ]),
    measure_versions: distinctByKey(out.versions),
    measure_labels: scopeLabels,
    measure_sponsors: distinctByKey(out.sponsors),
    roll_calls: distinctByKey([out.rollCalls]),
    member_votes: distinctByKey([out.memberVotes]),
    record_body_members: distinctByKey([out.members]),
    position_claims: distinctByKey([out.claims]),
    recallPool: out.recallPool,
  };
  checks.push(membershipCheck(prepared.membership, scope));
  const result = await writeScopeOutput(
    ctx,
    scope,
    rows,
    reports,
    checks,
    ingest.datasets,
    executive === null ? null : { ...executive, labels: executiveLabels.labels },
    { committees, attendance: attendance.rows },
  );
  const failed = checks.filter((check) => !check.passed).map((check) => check.name);
  const done = {
    stage: 's13-records',
    state: scope,
    ingest: ingested === null ? 'missing' : 'read',
    local_output: local.output,
    minutes_output: minutes.output,
    queued_label_a: queued.label_a,
    queued_issue_screen: queued.issue_screen,
    queued_tag_only: queued.tag_only,
    findings_invalid: reads.invalidFindings,
    executive_actions: executive?.rows.length ?? null,
    executive_measures_missing: carried.missing.length,
    executive_measures_local: ruleInputs.executiveLocal,
    executive_measures_unplaced: ruleInputs.executiveUnplaced,
    executive_orders: documents.counts.orders,
    executive_texts_missing: documents.counts.text_missing,
    executive_document_entries: documents.entries.length,
    executive_labels: executiveLabels.counts,
    prior_office_links_applied: linkCounts.links_applied,
    prior_office_person_unknown: linkCounts.person_unknown,
    prior_office_moved: linkCounts.moved,
    prior_office_queue: priorOfficeQueue.counts,
    person_match_names: [...local.personMatches, ...minutes.personMatches].reduce(
      (n, queue) => n + queue.proposals.length,
      0,
    ),
    bodies: bodyCounts,
  };
  if (failed.length === 0) {
    ctx.log.info('stage.done', done);
  } else {
    ctx.log.warn('stage.failed', { ...done, failedChecks: failed });
  }
  return result;
}
