// Stage 13's Congress ingest, `s13-records-congress` (PIPE-records-congress steps 1 to 6): every
// roll call and member vote of both chambers from the 115th Congress on, from Voteview, checked
// against the House Clerk's files and, when it answers, the Senate's; the measures, versions,
// recorded votes and sponsors from GovInfo; the records method's classification, version map and
// selection; and the voted texts of the selected measures in the text cache. Logs carry counts and
// keys only, never a member, a bill's text or a quote.
import type { Readable } from 'node:stream';
import {
  congressMeasureKey,
  congressMeasureTypeOf,
  measureVersionKey,
  parseMeasureKey,
  parseRollCallKey,
  rollCallKey,
} from '@citizenrun/shared/record';
import type { CongressMeasureType, MemberVoteOption } from '@citizenrun/shared/record';
import type { z } from 'zod';
import { storeText } from '../crawlers/text-store.ts';
import { versionMapKey, selectionKey } from '../lib/bucket.ts';
import { loadParties, loadRecordsFiles, loadSources } from '../lib/data-files.ts';
import type { PartiesFile, RecordsBodyEntry } from '../lib/data-files.ts';
import { repoRoot } from '../lib/paths.ts';
import { StageOutputMismatchError } from '../lib/runner.ts';
import type { RunContext, StageModule, StageOptions, StageResult } from '../lib/runner.ts';
import { readStoredZip } from '../lib/zip-stream.ts';
import { DatasetUnavailableError, datasetEntry } from '../sources/dataset.ts';
import type { DatasetUse } from '../sources/dataset.ts';
import { billTextUrl, sessionOfDate } from '../sources/govinfo-text.ts';
import {
  BillStatusShapeError,
  billStatusZipUrl,
  emptyBillStatusCounts,
  newestSummary,
  parseBillStatus,
} from '../sources/govinfo.ts';
import type { BillStatus } from '../sources/govinfo.ts';
import type { BillRequest } from '../sources/govinfo-archives.ts';
import { ensureNewestEdition } from '../sources/voteview-edition.ts';
import { ClerkParseError, clerkUrl, fetchClerkRollCall } from '../sources/house-clerk.ts';
import {
  SenateParseError,
  fetchSenateRollCall,
  probeSenate,
  senatePageUrl,
} from '../sources/senate-lis.ts';
import type { SenateProbe } from '../sources/senate-lis.ts';
import {
  VoteviewHeaderError,
  congressesInWindow,
  currentCongress,
  measureKeyFromBillNumber,
  readVoteviewCongress,
} from '../sources/voteview.ts';
import type { VoteviewMember } from '../sources/voteview.ts';
import {
  BodyCounts,
  bodyOfMeasureType,
  cleanText,
  codePoints,
  congressGovUrl,
  daysBetween,
  readPassed,
  shrinkFailures,
  talliesFromClerk,
  talliesFromPartyCodes,
} from './congress-rows.ts';
import { collectBillTexts, TEXT_STOP_MINUTES } from './congress-texts.ts';
import { latestExecutiveOutput } from './executive-io.ts';
import { loadLegislatorIds, loadPublishedPeopleKeys } from './inputs.ts';
import {
  FullBundleInvalidError,
  FullBundleMissingError,
  readPeopleFacts,
} from './own-words-people.ts';
import { labelVersionOf, selectByRules } from './select.ts';
import { currentMembersOf, executiveMeasures, sponsoredOnly } from './select-sponsored.ts';
import type { ExecutiveMeasureSelection, SponsorLink } from './select-sponsored.ts';
import { readRecordsRows, writeIngestReport, writeRecordsRows, writeRecordsState } from './io.ts';
import {
  ClerkCheckRowSchema,
  CongressCountRowSchema,
  RECORDS_INGEST_FILES,
  RecordsMeasureRowSchema,
  RecordsMemberServiceRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRecordedVoteRowSchema,
  RecordsRollCallRowSchema,
  RecordsSponsorRowSchema,
  RecordsVersionRowSchema,
  SelectionRowSchema,
  VersionMapRowSchema,
} from './rows.ts';
import type {
  ClerkCheckRow,
  CongressCountRow,
  RecordsIngestFile,
  RecordsIngestReport,
  RecordsMeasureRow,
  RecordsMemberServiceRow,
  RecordsRecordedVoteRow,
  RecordsRollCallRow,
} from './rows.ts';
import type {
  IngestRollCall,
  RecordsMethod,
  SelectionRow,
  VersionMapRow,
  VersionRow,
} from './types.ts';
import { appendAll } from '../lib/arrays.ts';

export { readPassed } from './congress-rows.ts';

export const STAGE_ID = 's13-records-congress';
const SCOPE = 'US';
const BODIES = ['us-house', 'us-senate'] as const;
type CongressBody = (typeof BODIES)[number];

/** The window's start when a body's `window_from` is not known yet: the 115th Congress's first day. */
export const DEFAULT_WINDOW_FROM = '2017-01-03';
/** A Clerk-checked roll call older than this is reused from the last good output. */
export const RECHECK_DAYS = 14;
/** Ages in days at which a Senate roll call is rechecked after its initial read. */
export const SENATE_RECHECK_DAYS: ReadonlySet<number> = new Set([1, 3, 14]);
/**
 * The most House cross-check requests in one run, newest roll calls first.
 */
export const CONGRESS_NEW_CHECKS_PER_RUN = 1000;
/**
 * The most Senate cross-check requests in one nightly run, kept below the Senate site's burst
 * refusal threshold.
 */
export const SENATE_NEW_CHECKS_PER_RUN = 60;

const MOTION_MAX = 1000;
const QUESTION_MAX = 300;
const RESULT_MAX = 200;
const TITLE_MAX = 2000;

/** The counts the report carries for each body. */
const COUNT_NAMES = [
  'roll_calls',
  'roll_calls_no_measure',
  'member_votes',
  'member_votes_person_unknown',
  'clerk_ok',
  'clerk_not_yet',
  'clerk_deferred',
  'clerk_refused',
  'clerk_fetch_error',
  'clerk_disagreements',
  'clerk_missing_member',
  'clerk_parse_error',
  'clerk_pending',
  'senate_lis_ok',
  'senate_lis_pending',
  'senate_parse_error',
  'lis_unmapped',
  'measures',
  'versions',
  'texts_fetched',
  'text_missing',
  'text_deferred',
  'version_invalid',
  'measure_from_clerk',
  'measure_from_billstatus',
  'billstatus_missing',
  'billstatus_shape',
  'party_code_unmapped',
  'member_no_bioguide',
  'voteview_tally_differs',
  'selected_measures',
  'selected_sponsorship',
  'selected_executive',
  'selected_no_version',
  'measures_unvoted',
  'result_unread',
  'window_from_unknown',
] as const;

/** `data/records/bodies.yaml` is absent: the ingest has no window to read. */
export class RecordsBodiesMissingError extends Error {
  override readonly name = 'RecordsBodiesMissingError';
  readonly code = 'records.bodies_missing';

  constructor() {
    super('data/records/bodies.yaml is absent');
  }
}

/** One roll call while the stage builds it. */
type Working = {
  row: IngestRollCall;
  body: CongressBody;
  congress: number;
  session: 1 | 2;
  number: number;
  /** Voteview's `vote_desc`, for the Senate's motion text. */
  description: string;
  /** Final member votes by person key. */
  votes: Map<string, MemberVoteOption>;
};

type MethodState = {
  versionMaps: Map<CongressBody, readonly VersionMapRow[]>;
  selections: Map<CongressBody, readonly SelectionRow[]>;
};

function bodyOfChamber(chamber: 'house' | 'senate'): CongressBody {
  return chamber === 'house' ? 'us-house' : 'us-senate';
}

function motionText(question: string, description: string): string {
  const joined = description.trim() === '' ? question : `${question}: ${description}`;
  return cleanText(joined, MOTION_MAX) ?? question;
}

/** The ingest fields of a written roll-call row (the method's fields left out). */
function ingestFields(row: RecordsRollCallRow): IngestRollCall {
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
  };
}

function countOptions(votes: ReadonlyMap<string, MemberVoteOption>): {
  yes: number;
  no: number;
  present: number;
  notVoting: number;
} {
  const out = { yes: 0, no: 0, present: 0, notVoting: 0 };
  for (const option of votes.values()) {
    if (option === 'yes') out.yes += 1;
    else if (option === 'no') out.no += 1;
    else if (option === 'present') out.present += 1;
    else out.notVoting += 1;
  }
  return out;
}

function byKey<T>(rows: Iterable<T>, key: (row: T) => string): T[] {
  return [...rows].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

/** The previous good output's rows this run reads (PIPE-runner rule 1). */
type Previous = {
  rollCalls: Map<string, RecordsRollCallRow>;
  clerkChecks: Map<string, ClerkCheckRow>;
  versions: Map<string, VersionRow>;
  congressCounts: CongressCountRow[] | null;
};

async function readPrevious(ctx: RunContext): Promise<Previous> {
  const rollCalls = new Map<string, RecordsRollCallRow>();
  for await (const row of readRecordsRows(
    ctx,
    STAGE_ID,
    SCOPE,
    RECORDS_INGEST_FILES.rollCalls,
    RecordsRollCallRowSchema,
  )) {
    rollCalls.set(row.source_key, row);
  }
  const clerkChecks = new Map<string, ClerkCheckRow>();
  for await (const row of readRecordsRows(
    ctx,
    STAGE_ID,
    SCOPE,
    RECORDS_INGEST_FILES.clerkChecks,
    ClerkCheckRowSchema,
  )) {
    clerkChecks.set(row.roll_call_key, row);
  }
  const versions = new Map<string, VersionRow>();
  for await (const row of readRecordsRows(
    ctx,
    STAGE_ID,
    SCOPE,
    RECORDS_INGEST_FILES.versions,
    RecordsVersionRowSchema,
  )) {
    versions.set(row.source_key, row);
  }
  let congressCounts: CongressCountRow[] | null = null;
  for await (const row of readRecordsRows(
    ctx,
    STAGE_ID,
    SCOPE,
    RECORDS_INGEST_FILES.congressCounts,
    CongressCountRowSchema,
  )) {
    congressCounts ??= [];
    congressCounts.push(row);
  }
  return { rollCalls, clerkChecks, versions, congressCounts };
}

/** The previous member votes of the roll calls in `keys`, by roll call. */
async function readPreviousVotes(
  ctx: RunContext,
  keys: ReadonlySet<string>,
): Promise<Map<string, Map<string, MemberVoteOption>>> {
  const out = new Map<string, Map<string, MemberVoteOption>>();
  if (keys.size === 0) return out;
  for await (const row of readRecordsRows(
    ctx,
    STAGE_ID,
    SCOPE,
    RECORDS_INGEST_FILES.memberVotes,
    RecordsMemberVoteRowSchema,
  )) {
    if (!keys.has(row.roll_call_key)) continue;
    let votes = out.get(row.roll_call_key);
    if (votes === undefined) {
      votes = new Map();
      out.set(row.roll_call_key, votes);
    }
    votes.set(row.person_key, row.option);
  }
  return out;
}

/** The highest roll number Voteview carries this run for each chamber's session, by `chamber|congress|session`. */
function voteviewHighest(working: ReadonlyMap<string, Working>): Map<string, number> {
  const highest = new Map<string, number>();
  for (const key of working.keys()) {
    const parsed = parseRollCallKey(key);
    if (parsed === null || parsed.source !== 'congress') continue;
    const id = `${parsed.chamber}|${String(parsed.congress)}|${String(parsed.session)}`;
    if (parsed.number > (highest.get(id) ?? 0)) highest.set(id, parsed.number);
  }
  return highest;
}

/**
 * Adds to `working` each previous roll call whose row came from the Clerk or the Senate and whose
 * key Voteview does not carry this run, with its previous member votes, when Voteview has not
 * reached it yet: its session is the current one, or its number is above the highest Voteview
 * carries for its chamber's session (the last votes of a session or a Congress that Voteview has
 * not issued by the time the next one starts). A roll call of an earlier session below that
 * highest number is one Voteview has passed over, and goes with Voteview's file. Returns the keys
 * it added.
 */
async function carrySameDay(
  ctx: RunContext,
  working: Map<string, Working>,
  previous: Previous,
  congresses: readonly number[],
): Promise<Set<string>> {
  const current = sessionOfToday(ctx.today);
  const highest = voteviewHighest(working);
  const keep = new Map<
    string,
    { row: RecordsRollCallRow; congress: number; session: 1 | 2; number: number }
  >();
  for (const [key, row] of previous.rollCalls) {
    if (working.has(key)) continue;
    if (row.cross_check !== 'clerk' && row.cross_check !== 'senate_lis') continue;
    const parsed = parseRollCallKey(key);
    if (parsed === null || parsed.source !== 'congress') continue;
    if (!congresses.includes(parsed.congress)) continue;
    const session = parsed.session === 2 ? 2 : 1;
    const isCurrent = parsed.congress === current.congress && session === current.session;
    const id = `${parsed.chamber}|${String(parsed.congress)}|${String(session)}`;
    if (!isCurrent && parsed.number <= (highest.get(id) ?? 0)) continue;
    keep.set(key, { row, congress: parsed.congress, session, number: parsed.number });
  }
  const votes = await readPreviousVotes(ctx, new Set(keep.keys()));
  for (const [key, { row, congress, session, number }] of keep) {
    working.set(key, {
      row: ingestFields(row),
      body: row.body_key === 'us-senate' ? 'us-senate' : 'us-house',
      congress,
      session,
      number,
      description: row.procedure[0] ?? '',
      votes: votes.get(key) ?? new Map<string, MemberVoteOption>(),
    });
  }
  return new Set(keep.keys());
}

/** The Congress and session of a day: session 1 in the Congress's first year, 2 after. */
function sessionOfToday(today: string): { congress: number; session: 1 | 2 } {
  const congress = currentCongress(today);
  return { congress, session: Number(today.slice(0, 4)) > 1787 + 2 * congress ? 2 : 1 };
}

function failedCheck(name: string, detail: string): StageResult {
  return { files: [], checks: [{ name, passed: false, detail }], datasets: {} };
}

/**
 * The stage, taking the records method (PIPE-motion-rules, PIPE-version-match,
 * PIPE-records-select) as a parameter. The version maps and selections of `us-house` and
 * `us-senate` are written by `afterCommit`, after `_meta.json`.
 */
export function createRecordsCongressStage(
  method: RecordsMethod,
  options: { readonly newChecksPerRun?: number; readonly senateNewChecksPerRun?: number } = {},
): StageModule {
  const pending = new Map<string, MethodState>();
  const checksPerRun = options.newChecksPerRun ?? CONGRESS_NEW_CHECKS_PER_RUN;
  if (!Number.isSafeInteger(checksPerRun) || checksPerRun < 0) {
    throw new RangeError('newChecksPerRun must be a whole number of 0 or more');
  }
  const senateChecksPerRun =
    options.senateNewChecksPerRun ?? Math.min(checksPerRun, SENATE_NEW_CHECKS_PER_RUN);
  if (!Number.isSafeInteger(senateChecksPerRun) || senateChecksPerRun < 0) {
    throw new RangeError('senateNewChecksPerRun must be a whole number of 0 or more');
  }

  async function run(ctx: RunContext, state: string, opts: StageOptions): Promise<StageResult> {
    const textDeadline = performance.now() + TEXT_STOP_MINUTES * 60_000;
    pending.delete(state);
    const records = loadRecordsFiles(repoRoot());
    if (records.bodies === null) {
      ctx.log.error('records.bodies_missing', { stage: STAGE_ID });
      throw new RecordsBodiesMissingError();
    }
    const counts = new BodyCounts(BODIES, COUNT_NAMES);
    const windowFrom = new Map<CongressBody, string>();
    for (const body of BODIES) {
      const entry: RecordsBodyEntry | undefined = records.bodies.find((row) => row.key === body);
      if (entry?.window_from === null || entry?.window_from === undefined) {
        counts.add('window_from_unknown', body);
        windowFrom.set(body, DEFAULT_WINDOW_FROM);
      } else {
        windowFrom.set(body, entry.window_from);
      }
    }
    const [sources, parties] = await Promise.all([loadSources(), loadParties()]);
    const legislators = await loadLegislatorIds(ctx);
    const people = await loadPublishedPeopleKeys(ctx);
    const previous = await readPrevious(ctx);
    const datasets: Record<string, DatasetUse> = {};
    const now = ctx.now.toISOString();

    // Steps 1 to 3: Voteview, one IngestRollCall per roll call of the window.
    const congresses = congressesInWindow(ctx.today);
    const newestCongress = currentCongress(ctx.today);
    const working = new Map<string, Working>();
    const partyCodes = new Map<string, number | null>();
    for (const congress of congresses) {
      let files;
      try {
        files = await readVoteviewCongress(ctx, congress, sources, congress === newestCongress);
      } catch (error) {
        if (!(error instanceof VoteviewHeaderError)) throw error;
        ctx.log.error('records.voteview_header', { dataset: error.dataset, congress });
        return failedCheck(
          'voteview_header',
          `${error.dataset} HS${String(congress)}: first differing column ${error.column}`,
        );
      }
      if (files.kind === 'empty') {
        ctx.log.info('records.congress_empty', { congress });
        continue;
      }
      for (const [dataset, edition] of Object.entries(files.editions)) {
        datasets[`${dataset}:${String(congress)}`] = datasetEntry(ctx, dataset, edition);
      }
      buildVoteviewRollCalls(files, {
        windowFrom,
        counts,
        parties,
        now,
        working,
        partyCodes,
        bioguideByIcpsr: legislators.bioguideByIcpsr,
      });
    }

    // D-945: a roll call read the same day from the Clerk or the Senate that Voteview does not
    // carry yet is kept until Voteview issues it, across a session's or a Congress's end too;
    // Voteview's row replaces it once issued.
    const carried = await carrySameDay(ctx, working, previous, congresses);
    if (carried.size > 0) ctx.log.info('records.same_day_kept', { rollCalls: carried.size });

    // The roll-call shrink gate, before any per-roll-call request.
    const congressCounts = congressCountRows(working.values(), congresses);
    const shrunk = shrinkFailures(congressCounts, previous.congressCounts, newestCongress);
    if (shrunk.length > 0) {
      ctx.log.error('records.rollcall_shrink', { failures: shrunk.length });
      return failedCheck(
        'rollcall_shrink',
        shrunk
          .map(
            (f) =>
              `${String(f.congress)} ${f.chamber}: ${String(f.previous)} before, ${String(f.current)} now`,
          )
          .join('; '),
      );
    }

    // The Clerk's cross-check of every House roll call.
    const clerkChecks = await crossCheckHouse(ctx, working, previous, parties, counts, {
      now,
      cap: checksPerRun,
    });
    const fallbacks = new Set<RecordsIngestReport['fallbacks'][number]>();
    if (counts.get('clerk_deferred', 'us-house') > 0) fallbacks.add('clerk_deferred');

    // The Senate.
    const senate = await crossCheckSenate(
      ctx,
      working,
      previous,
      legislators.bioguideByLis,
      counts,
      senateChecksPerRun,
    );
    if (senate.status !== 'ok') fallbacks.add('senate_voteview_only');
    for (const item of working.values()) {
      if (item.body !== 'us-senate' || carried.has(item.row.source_key)) continue;
      const tallies = talliesFromPartyCodes(
        item.votes.entries(),
        (person) => partyCodes.get(person) ?? null,
        parties,
      );
      if (tallies === null && item.votes.size > 0) counts.add('party_code_unmapped', item.body);
      item.row = { ...item.row, party_tallies: tallies };
    }

    // Rules 6 and 7's inputs (PIPE-records-select): the current members of the newest published
    // full bundle and the scope's latest executive output; either missing selects nothing by it.
    const currentMembers = await readCurrentMembers(ctx, records.bodies);
    const executive = await readExecutiveMeasures(ctx);

    // Measures, versions, recorded votes and sponsors: every measure of the window's BILLSTATUS
    // files is read, with its sponsors (PIPE-records-congress step 5).
    const { statuses, introduced } = await loadWindowStatuses(ctx, {
      working,
      wanted: new Set(executive.map((entry) => entry.measureKey)),
      windowFrom,
      counts,
      datasets,
    });
    reassignFromBillStatus(working, statuses, counts);
    const measures = new Map<string, RecordsMeasureRow>();
    const versions = new Map<string, VersionRow>();
    const recordedVotes = new Map<string, RecordsRecordedVoteRow>();
    const sponsors = new Map<
      string,
      { measure_key: string; person_key: string; role: 'primary' | 'co' }
    >();
    const named = new Set<string>();
    for (const item of working.values()) {
      const key = item.row.measure_key;
      const parsed = key === null ? null : parseMeasureKey(key);
      if (key === null || parsed === null || parsed.source !== 'congress') {
        item.row = { ...item.row, measure_key: null, measure_type: null, measure_title: null };
        counts.add('roll_calls_no_measure', item.body);
        continue;
      }
      named.add(key);
      const status = statuses.get(key) ?? null;
      item.row = {
        ...item.row,
        measure_type: congressMeasureTypeOf(parsed.type),
        measure_title: status === null ? null : cleanText(status.title, TITLE_MAX),
      };
    }
    /** The measure, version, recorded-vote and sponsor rows of one measure the run keeps. */
    const addMeasure = async (key: string): Promise<void> => {
      const status = statuses.get(key);
      const parsed = parseMeasureKey(key);
      if (status === undefined || parsed === null || parsed.source !== 'congress') return;
      if (measures.has(key)) return;
      const body = bodyOfMeasureType(parsed.type);
      const summary = newestSummary(status);
      const summarySha =
        summary === null || opts.dryRun ? null : await storeText(ctx.bucket, summary);
      const latestActionDesc =
        status.latestAction === null ? null : cleanText(status.latestAction.text, TITLE_MAX);
      const latestActionDate = status.latestAction?.date ?? null;
      const committees = status.committees
        .map((name) => cleanText(name, 200))
        .filter((name): name is string => name !== null)
        .slice(0, 50);
      const laws = status.laws
        .map((law) => cleanText(law, 100))
        .filter((law): law is string => law !== null)
        .slice(0, 20);
      measures.set(key, {
        source_key: key,
        scope: SCOPE,
        body_key: body,
        session: String(parsed.congress),
        identifier: status.identifier,
        measure_type: status.measureType,
        title: cleanText(status.title, TITLE_MAX) ?? status.identifier,
        source_url: congressGovUrl(key),
        policy_area: status.policyArea === null ? null : cleanText(status.policyArea, 200),
        subjects: status.subjects
          .map((subject) => cleanText(subject, 200))
          .filter((subject): subject is string => subject !== null)
          .slice(0, 300),
        summary_source: summarySha === null ? null : 'crs',
        summary_sha256: summarySha,
        ...(latestActionDesc === null ? {} : { latest_action_description: latestActionDesc }),
        ...(latestActionDate === null ? {} : { latest_action_date: latestActionDate }),
        ...(status.introducedDate === null ? {} : { introduced_date: status.introducedDate }),
        ...(committees.length === 0 ? {} : { committees }),
        ...(laws.length === 0 ? {} : { laws }),
        checked_at: now,
      });
      counts.add('measures', body);
      for (const version of versionRows(status, parsed.congress, parsed.type, parsed.number)) {
        if (versions.has(version.source_key)) continue;
        const before = previous.versions.get(version.source_key);
        versions.set(
          version.source_key,
          before !== undefined && before.text_sha256 !== null
            ? withTextOf(version, before)
            : version,
        );
        counts.add('versions', body);
      }
      for (const vote of status.recordedVotes) {
        let rollKey: string;
        try {
          rollKey = rollCallKey({
            chamber: vote.chamber === 'House' ? 'house' : 'senate',
            congress: vote.congress,
            session: vote.session,
            number: vote.rollNumber,
          });
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
          continue;
        }
        recordedVotes.set(`${key}|${rollKey}`, {
          measure_key: key,
          roll_call_key: rollKey,
          chamber: vote.chamber === 'House' ? 'house' : 'senate',
          vote_date: vote.date,
        });
      }
      for (const sponsor of status.sponsors) {
        const person = `bioguide:${sponsor.bioguide}`;
        sponsors.set(`${key}|${person}`, {
          measure_key: key,
          person_key: person,
          role: sponsor.role,
        });
      }
    };
    for (const key of [...named].sort()) await addMeasure(key);

    // The records method, body by body.
    const decided: RecordsRollCallRow[] = [];
    const voted: SelectionRow[] = [];
    const methodState: MethodState = { versionMaps: new Map(), selections: new Map() };
    const selectedVersions = new Map<string, { session: 1 | 2 }>();
    for (const body of BODIES) {
      const rollCalls = byKey(
        [...working.values()].filter((item) => item.body === body).map((item) => item.row),
        (row) => row.source_key,
      );
      const bodyMeasures = new Set(
        rollCalls.map((row) => row.measure_key).filter((key): key is string => key !== null),
      );
      const bodyVersions = [...versions.values()].filter((row) =>
        bodyMeasures.has(row.measure_key),
      );
      const classified = method.classify({ bodyKey: body, rollCalls });
      const versionMap = method.tieVersions({
        bodyKey: body,
        tier: 'congress',
        rollCalls: classified,
        versions: bodyVersions,
        today: ctx.today,
      });
      const rows = method.decide({ bodyKey: body, rollCalls: classified, versionMap });
      const selection = method.select({ bodyKey: body, tier: 'congress', rollCalls: rows });
      appendAll(decided, rows);
      appendAll(voted, selection);
      methodState.versionMaps.set(body, versionMap);
      const selected = new Set(
        selection.filter((row) => row.selected).map((row) => row.measure_key),
      );
      counts.add('selected_measures', body, selected.size);
      for (const entry of versionMap) {
        if (entry.version_key === null || entry.measure_key === null) continue;
        if (!selected.has(entry.measure_key)) continue;
        const roll = parseRollCallKey(entry.roll_call_key);
        const session = roll !== null && roll.source === 'congress' && roll.session === 2 ? 2 : 1;
        if (!selectedVersions.has(entry.version_key)) {
          selectedVersions.set(entry.version_key, { session });
        }
      }
    }

    // Rules 6 and 7 after rules 1 to 5: each new measure's rows, and the text its rule labels.
    const sponsorLinks: SponsorLink[] = [];
    for (const status of statuses.values()) {
      for (const sponsor of status.sponsors) {
        sponsorLinks.push({
          measure_key: status.measureKey,
          person_key: `bioguide:${sponsor.bioguide}`,
          role: sponsor.role,
        });
      }
    }
    const sponsored = BODIES.flatMap((body) =>
      sponsoredOnly({
        measures: [...introduced.entries()]
          .filter(([key]) => bodyOfMeasureKey(key) === body)
          .map(([measureKey, introducedOn]) => ({ measureKey, introducedOn })),
        rollCallMeasureKeys: named,
        sponsors: sponsorLinks,
        currentMembers: currentMembers ?? new Map(),
        windowFrom: windowFrom.get(body) ?? DEFAULT_WINDOW_FROM,
      }),
    );
    const ruled = selectByRules({
      bodies: records.bodies.filter((entry) => (BODIES as readonly string[]).includes(entry.key)),
      voted,
      sponsored,
      executive,
      bodyOfMeasure: bodyOfMeasureKey,
    });
    for (const body of BODIES) {
      methodState.selections.set(
        body,
        ruled.rows.filter((row) => row.body_key === body),
      );
    }
    for (const entry of ruled.selected) {
      if (entry.versionHint === 'voted') continue;
      const body = entry.bodyKey as CongressBody;
      if (!statuses.has(entry.measureKey)) {
        counts.add('billstatus_missing', body);
        continue;
      }
      await addMeasure(entry.measureKey);
      counts.add(
        entry.reason === 'sponsorship' ? 'selected_sponsorship' : 'selected_executive',
        body,
      );
      if (!named.has(entry.measureKey)) counts.add('measures_unvoted', body);
      const own = [...versions.values()].filter((row) => row.measure_key === entry.measureKey);
      const versionKey = labelVersionOf(own, entry.measureKey, entry.versionHint);
      const version = versionKey === null ? undefined : versions.get(versionKey);
      if (versionKey === null || version === undefined) {
        counts.add('selected_no_version', body);
        continue;
      }
      if (!selectedVersions.has(versionKey)) {
        selectedVersions.set(versionKey, {
          session: labelSession(own, introduced.get(entry.measureKey) ?? null),
        });
      }
    }
    if (ruled.unplaced > 0)
      ctx.log.warn('records.selection_unplaced', { measures: ruled.unplaced });

    // The selected version is settled before choosing a transport. Group identical
    // GPO folders, never infer a date from the archive or change the selected version.
    const texts: BillRequest[] = [];
    for (const [versionKey, { session }] of selectedVersions) {
      const version = versions.get(versionKey);
      if (version === undefined || version.text_sha256 !== null) continue;
      const parsed = parseMeasureKey(version.measure_key);
      if (parsed === null || parsed.source !== 'congress') continue;
      texts.push({
        versionKey,
        congress: parsed.congress,
        type: parsed.type,
        number: parsed.number,
        code: version.version_code,
        versionDate: version.version_date,
        session:
          version.version_date === null
            ? session
            : sessionOfDate(parsed.congress, version.version_date),
      });
    }
    await collectBillTexts(
      ctx,
      texts,
      datasets,
      async ({ versionKey, type }, text) => {
        const version = versions.get(versionKey);
        if (version === undefined) throw new Error('govinfo_version_missing');
        const body = bodyOfMeasureType(type);
        counts.add('texts_fetched', body);
        const status = statuses.get(version.measure_key);
        const label = method.textToLabel({
          tier: 'congress',
          versionKey,
          text: text.text,
          crsSummary: status === undefined ? null : newestSummary(status),
          labelBlockChars: method.labelBlockChars(),
        });
        const one = label.units.length === 1 ? label.units[0] : undefined;
        const many = label.units.length > 1;
        // A version row its schema refuses fails alone: it keeps no text, as one whose text could
        // not be read, and is counted and logged by key, so the other versions and the run go on.
        const checked = RecordsVersionRowSchema.safeParse({
          ...version,
          raw_sha256: text.rawSha256,
          full_text_sha256: text.textSha256,
          full_text_chars: codePoints(text.text),
          text_basis: label.basis,
          text_sha256: one !== undefined ? one.sha256 : many ? text.textSha256 : null,
          text_chars:
            one !== undefined ? codePoints(one.text) : many ? codePoints(text.text) : null,
          division_text_sha256: many ? label.units.map((unit) => unit.sha256) : [],
          units_from_summary: label.unitsFromSummary,
          code_half: label.codeHalf,
        });
        if (!checked.success) {
          counts.add('version_invalid', body);
          ctx.log.warn('records.version_invalid', {
            stage: STAGE_ID,
            versionKey,
            units: label.units.length,
            issues: checked.error.issues
              .slice(0, 5)
              .map((issue) => `${issue.path.join('.')} ${issue.code}`),
          });
          return;
        }
        for (const unit of label.units) {
          if (!opts.dryRun && unit.sha256 !== text.textSha256)
            await storeText(ctx.bucket, unit.text);
        }
        versions.set(versionKey, checked.data);
      },
      (request, reason) => {
        const body = bodyOfMeasureType(request.type);
        counts.add('text_missing', body);
        if (reason === 'deferred') counts.add('text_deferred', body);
      },
      () => performance.now() >= textDeadline,
    );
    for (const body of BODIES) {
      const map = methodState.versionMaps.get(body) ?? [];
      methodState.versionMaps.set(
        body,
        map.map((entry) => {
          const version = entry.version_key === null ? undefined : versions.get(entry.version_key);
          if (version === undefined || version.text_sha256 === null) return entry;
          return {
            ...entry,
            text_basis: version.text_basis,
            text_sha256: version.text_sha256,
            division_text_sha256: version.division_text_sha256,
            full_text_sha256: version.full_text_sha256,
            raw_sha256: version.raw_sha256,
          };
        }),
      );
    }

    // The files.
    const memberVotes: z.infer<typeof RecordsMemberVoteRowSchema>[] = [];
    const service = new Map<string, RecordsMemberServiceRow>();
    for (const item of byKey(working.values(), (w) => w.row.source_key)) {
      counts.add('roll_calls', item.body);
      for (const [person, option] of [...item.votes.entries()].sort(([a], [b]) =>
        a < b ? -1 : 1,
      )) {
        memberVotes.push({
          source_key: `${item.row.source_key}|${person}`,
          roll_call_key: item.row.source_key,
          person_key: person,
          option,
        });
        counts.add('member_votes', item.body);
        if (people !== null && !people.keys.has(person)) {
          counts.add('member_votes_person_unknown', item.body);
        }
        const serviceKey = `${item.body}|${person}`;
        const held = service.get(serviceKey);
        const day = item.row.vote_date;
        if (held === undefined) {
          service.set(serviceKey, {
            body_key: item.body,
            person_key: person,
            first_day: day,
            last_day: day,
            basis: 'voteview_membership',
          });
        } else {
          if (day < held.first_day) held.first_day = day;
          if (held.last_day === null || day > held.last_day) held.last_day = day;
        }
      }
    }
    const files: { name: string; rows: number; sha256: string }[] = [];
    const put = async <T>(name: RecordsIngestFile, schema: z.ZodType<T>, rows: Iterable<T>) => {
      files.push({ name, ...(await writeRecordsRows(opts.out, name, schema, rows)) });
    };
    await put(
      RECORDS_INGEST_FILES.rollCalls,
      RecordsRollCallRowSchema,
      byKey(decided, (row) => row.source_key),
    );
    await put(RECORDS_INGEST_FILES.memberVotes, RecordsMemberVoteRowSchema, memberVotes);
    await put(
      RECORDS_INGEST_FILES.members,
      RecordsMemberServiceRowSchema,
      byKey(service.values(), (row) => `${row.body_key}|${row.person_key}`),
    );
    await put(
      RECORDS_INGEST_FILES.measures,
      RecordsMeasureRowSchema,
      byKey(measures.values(), (row) => row.source_key),
    );
    await put(
      RECORDS_INGEST_FILES.versions,
      RecordsVersionRowSchema,
      byKey(versions.values(), (row) => row.source_key),
    );
    await put(
      RECORDS_INGEST_FILES.sponsors,
      RecordsSponsorRowSchema,
      byKey(
        [...sponsors.values()].map((row) => ({
          source_key: `${row.measure_key}|${row.person_key}`,
          ...row,
        })),
        (row) => row.source_key,
      ),
    );
    await put(
      RECORDS_INGEST_FILES.recordedVotes,
      RecordsRecordedVoteRowSchema,
      byKey(recordedVotes.values(), (row) => `${row.measure_key}|${row.roll_call_key}`),
    );
    await put(
      RECORDS_INGEST_FILES.selection,
      SelectionRowSchema,
      BODIES.flatMap((body) =>
        byKey(methodState.selections.get(body) ?? [], (row) => row.measure_key),
      ),
    );
    await put(
      RECORDS_INGEST_FILES.clerkChecks,
      ClerkCheckRowSchema,
      byKey(clerkChecks, (row) => row.roll_call_key),
    );
    await put(RECORDS_INGEST_FILES.congressCounts, CongressCountRowSchema, congressCounts);

    // The report.
    for (const row of decided) {
      if (row.passed === null) counts.add('result_unread', row.body_key);
    }
    const hosts = new Set<string>();
    for (const row of decided) hosts.add(new URL(row.source_url).hostname);
    for (const row of measures.values()) {
      if (row.source_url !== null) hosts.add(new URL(row.source_url).hostname);
    }
    for (const row of versions.values()) {
      if (row.source_url !== null) hosts.add(new URL(row.source_url).hostname);
    }
    const newestSenate = newestSenateKey(working);
    const report: RecordsIngestReport = {
      stage: STAGE_ID,
      scope: SCOPE,
      run_id: ctx.runId.slice(0, 80),
      transport: 'fetch',
      counts: counts.record(),
      rates: {},
      source_hosts: [...hosts].sort(),
      fallbacks: [...fallbacks].sort(),
      senate_lis: {
        status: senate.status,
        http_status: senate.httpStatus,
        roll_call_key: newestSenate,
        xml_sha256: senate.xmlSha256,
      },
    };
    await writeIngestReport(opts.out, report);
    ctx.log.info('stage.done', { stage: STAGE_ID, state, ...counts.record() });
    pending.set(state, methodState);
    return { files, checks: [], datasets };
  }

  return {
    id: STAGE_ID,
    milestone: 15,
    blockingChecks: ['voteview_header', 'rollcall_shrink'],
    states: () => Promise.resolve([SCOPE]),
    run,
    async afterCommit(ctx, state) {
      const held = pending.get(state);
      pending.delete(state);
      if (held === undefined) return;
      for (const body of BODIES) {
        await writeRecordsState(
          ctx,
          versionMapKey(body),
          held.versionMaps.get(body) ?? [],
          VersionMapRowSchema,
        );
        await writeRecordsState(
          ctx,
          selectionKey(body),
          held.selections.get(body) ?? [],
          SelectionRowSchema,
        );
      }
    },
  };
}

/** Builds one working roll call per Voteview roll call of the window. */
function buildVoteviewRollCalls(
  files: Extract<Awaited<ReturnType<typeof readVoteviewCongress>>, { kind: 'ok' }>,
  into: {
    windowFrom: ReadonlyMap<CongressBody, string>;
    counts: BodyCounts;
    parties: PartiesFile;
    now: string;
    working: Map<string, Working>;
    partyCodes: Map<string, number | null>;
    bioguideByIcpsr?: ReadonlyMap<number, string>;
  },
): void {
  const members = new Map<string, VoteviewMember>();
  // The President's row is skipped, and with it the positions Voteview lists under its icpsr.
  const president = new Set<number>();
  for (const member of files.members) {
    if (member.chamber === 'President') {
      president.add(member.icpsr);
      continue;
    }
    members.set(`${member.chamber}|${String(member.icpsr)}`, member);
  }
  const votesByRoll = new Map<string, (typeof files.votes)[number][]>();
  for (const vote of files.votes) {
    if (president.has(vote.icpsr)) continue;
    const key = `${vote.chamber}|${String(vote.rollnumber)}`;
    const list = votesByRoll.get(key) ?? [];
    list.push(vote);
    votesByRoll.set(key, list);
  }
  for (const rc of files.rollCalls) {
    const chamber = rc.chamber === 'House' ? 'house' : 'senate';
    const body = bodyOfChamber(chamber);
    if (rc.date < (into.windowFrom.get(body) ?? DEFAULT_WINDOW_FROM)) continue;
    const votes = new Map<string, MemberVoteOption>();
    for (const vote of votesByRoll.get(`${rc.chamber}|${String(rc.rollnumber)}`) ?? []) {
      const member = members.get(`${vote.chamber}|${String(vote.icpsr)}`);
      const bioguideId = member?.bioguideId ?? into.bioguideByIcpsr?.get(vote.icpsr) ?? null;
      if (bioguideId === null) {
        into.counts.add('member_no_bioguide', body);
        continue;
      }
      const person = `bioguide:${bioguideId}`;
      if (votes.has(person)) continue;
      votes.set(person, vote.option);
      if (member !== undefined) into.partyCodes.set(person, member.partyCode);
    }
    const tally = countOptions(votes);
    if (tally.yes !== rc.yea || tally.no !== rc.nay) {
      into.counts.add('voteview_tally_differs', body);
    }
    let tallies = null;
    if (body === 'us-house') {
      tallies = talliesFromPartyCodes(
        votes.entries(),
        (person) => into.partyCodes.get(person) ?? null,
        into.parties,
      );
      if (tallies === null && votes.size > 0) into.counts.add('party_code_unmapped', body);
    }
    const question = cleanText(rc.voteQuestion, QUESTION_MAX) ?? 'Question not given';
    const result = cleanText(rc.voteResult, RESULT_MAX) ?? 'Result not given';
    const description = rc.voteDesc;
    const row: IngestRollCall = {
      source_key: rc.rollCallKey,
      body_key: body,
      session: `${String(rc.congress)}-${String(rc.session)}`,
      roll_number: String(rc.clerkRollnumber),
      vote_date: rc.date,
      motion_text: motionText(question, description),
      question,
      procedure: description.trim() === '' ? [] : [description],
      measure_key: rc.measureKey,
      measure_type: null,
      measure_title: null,
      yes_count: tally.yes,
      no_count: tally.no,
      present_count: tally.present,
      not_voting_count: tally.notVoting,
      party_tallies: tallies,
      tally_only: false,
      result,
      passed: readPassed(result),
      source_url:
        chamber === 'house'
          ? clerkUrl(rc.congress, rc.session, rc.clerkRollnumber)
          : senatePageUrl(rc.congress, rc.session, rc.clerkRollnumber),
      cross_check: 'voteview_only',
      checked_at: into.now,
    };
    into.working.set(rc.rollCallKey, {
      row,
      body,
      congress: rc.congress,
      session: rc.session,
      number: rc.clerkRollnumber,
      description,
      votes,
    });
  }
}

function congressCountRows(
  items: Iterable<Working>,
  congresses: readonly number[],
): CongressCountRow[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = `${String(item.congress)}|${item.body === 'us-house' ? 'house' : 'senate'}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const rows: CongressCountRow[] = [];
  for (const congress of congresses) {
    for (const chamber of ['house', 'senate'] as const) {
      rows.push({
        congress,
        chamber,
        roll_calls: counts.get(`${String(congress)}|${chamber}`) ?? 0,
      });
    }
  }
  return rows;
}

/** A roll call to cross-check, by the fields that order it. */
export type CheckCandidate = {
  readonly key: string;
  readonly date: string;
  readonly congress: number;
  readonly session: number;
  readonly number: number;
};

/** Which roll calls reuse their last check, which are checked this run and which wait. */
export type CrossCheckPlan<T> = {
  readonly reuse: readonly T[];
  /** Newest first: by vote date, then Congress, session and roll number, all descending. */
  readonly fetch: readonly T[];
  /** The roll calls past the cap, newest first; a later run checks them (D-1024). */
  readonly pending: readonly T[];
};

function newestFirst(a: CheckCandidate, b: CheckCandidate): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.congress !== b.congress) return b.congress - a.congress;
  if (a.session !== b.session) return b.session - a.session;
  if (a.number !== b.number) return b.number - a.number;
  return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
}

/**
 * Splits a chamber's roll calls: those `reusable` says keep their last check; the rest, newest
 * first, of which the first `cap` are checked this run and the others wait for a later one.
 */
export function planCrossChecks<T extends CheckCandidate>(
  items: readonly T[],
  reusable: (item: T) => boolean,
  cap: number,
): CrossCheckPlan<T> {
  if (!Number.isSafeInteger(cap) || cap < 0) {
    throw new RangeError('the cap must be a whole number of 0 or more');
  }
  const reuse: T[] = [];
  const rest: T[] = [];
  for (const item of items) {
    if (reusable(item)) reuse.push(item);
    else rest.push(item);
  }
  rest.sort(newestFirst);
  return { reuse, fetch: rest.slice(0, cap), pending: rest.slice(cap) };
}

function candidate(item: Working): CheckCandidate & { readonly item: Working } {
  return {
    key: item.row.source_key,
    date: item.row.vote_date,
    congress: item.congress,
    session: item.session,
    number: item.number,
    item,
  };
}

/** One line with the roll calls left for a later run, by Congress; counts only. */
function logPending(
  ctx: RunContext,
  body: CongressBody,
  pending: readonly { readonly congress: number }[],
): void {
  if (pending.length === 0) return;
  const byCongress: Record<string, number> = {};
  for (const item of pending) {
    const name = `c${String(item.congress)}`;
    byCongress[name] = (byCongress[name] ?? 0) + 1;
  }
  ctx.log.info('records.cross_checks_pending', {
    chamber: body === 'us-house' ? 'house' : 'senate',
    pending: pending.length,
    ...byCongress,
  });
}

/**
 * The Clerk's file for each House roll call, reusing old checks; at most `cap` requests, newest
 * roll calls first. A roll call past the cap is written `deferred` with no fetch time, as one the
 * host deferred is, and counted `clerk_pending`.
 */
async function crossCheckHouse(
  ctx: RunContext,
  working: Map<string, Working>,
  previous: Previous,
  parties: PartiesFile,
  counts: BodyCounts,
  run: { readonly now: string; readonly cap: number },
): Promise<ClerkCheckRow[]> {
  const { now } = run;
  const house = byKey(
    [...working.values()].filter((item) => item.body === 'us-house'),
    (item) => item.row.source_key,
  );
  const reusable = new Set<string>();
  for (const item of house) {
    const check = previous.clerkChecks.get(item.row.source_key);
    const row = previous.rollCalls.get(item.row.source_key);
    if (
      check?.status === 'ok' &&
      row?.cross_check === 'clerk' &&
      daysBetween(item.row.vote_date, ctx.today) > RECHECK_DAYS
    ) {
      reusable.add(item.row.source_key);
    }
  }
  const previousVotes = await readPreviousVotes(ctx, reusable);
  const plan = planCrossChecks(
    house.map(candidate),
    ({ key }) =>
      reusable.has(key) &&
      previous.clerkChecks.has(key) &&
      previous.rollCalls.has(key) &&
      previousVotes.has(key),
    run.cap,
  );
  const checks: ClerkCheckRow[] = [];
  for (const { item } of plan.reuse) {
    const key = item.row.source_key;
    const check = previous.clerkChecks.get(key);
    const before = previous.rollCalls.get(key);
    const votes = previousVotes.get(key);
    if (check === undefined || before === undefined || votes === undefined) continue;
    item.row = ingestFields(before);
    item.votes = votes;
    checks.push(check);
    counts.add('clerk_ok', item.body);
  }
  for (const { item } of plan.pending) {
    checks.push({
      roll_call_key: item.row.source_key,
      status: 'deferred',
      xml_sha256: null,
      disagreements: 0,
      missing_members: 0,
      fetched_at: null,
    });
    counts.add('clerk_pending', item.body);
  }
  logPending(ctx, 'us-house', plan.pending);
  let stopped: 'refused' | 'deferred' | null = null;
  for (const { item } of plan.fetch) {
    const key = item.row.source_key;
    const base = { roll_call_key: key, xml_sha256: null, disagreements: 0, missing_members: 0 };
    if (stopped !== null) {
      checks.push({ ...base, status: stopped, fetched_at: null });
      counts.add(stopped === 'refused' ? 'clerk_refused' : 'clerk_deferred', item.body);
      continue;
    }
    let fetched;
    try {
      fetched = await fetchClerkRollCall(ctx, {
        congress: item.congress,
        session: item.session,
        rollNumber: item.number,
      });
    } catch (error) {
      if (!(error instanceof ClerkParseError)) throw error;
      counts.add('clerk_parse_error', item.body);
      checks.push({ ...base, status: 'fetch_error', fetched_at: now });
      continue;
    }
    if (fetched.kind === 'candidate_election') {
      checks.push({
        ...base,
        status: 'ok',
        xml_sha256: fetched.xmlSha256,
        fetched_at: now,
      });
      counts.add('clerk_ok', item.body);
      continue;
    }
    if (fetched.kind !== 'ok') {
      const status = fetched.kind;
      checks.push({ ...base, status, fetched_at: now });
      counts.add(`clerk_${status}`, item.body);
      if (status === 'refused') {
        stopped = 'refused';
        ctx.log.warn('records.clerk_refused', { rollCallKey: key });
      } else if (status === 'deferred') {
        stopped = 'deferred';
      }
      continue;
    }
    const clerk = fetched.rollCall;
    const clerkVotes = new Map<string, MemberVoteOption>();
    for (const vote of clerk.votes) {
      const person = `bioguide:${vote.bioguide}`;
      if (!clerkVotes.has(person)) clerkVotes.set(person, vote.option);
    }
    let disagreements = 0;
    let missing = 0;
    for (const [person, option] of clerkVotes) {
      const voteview = item.votes.get(person);
      if (voteview !== undefined && voteview !== option) disagreements += 1;
    }
    const merged = new Map(clerkVotes);
    for (const [person, option] of item.votes) {
      if (!merged.has(person)) {
        merged.set(person, option);
        missing += 1;
      }
    }
    item.votes = merged;
    counts.add('clerk_disagreements', item.body, disagreements);
    counts.add('clerk_missing_member', item.body, missing);
    const clerkMeasure = measureKeyFromBillNumber(item.congress, clerk.legisNum);
    let measure = item.row.measure_key;
    if (clerkMeasure !== null && clerkMeasure !== measure) {
      measure = clerkMeasure;
      counts.add('measure_from_clerk', item.body);
    }
    const tallies = talliesFromClerk(clerk.partyTotals, parties);
    if (tallies === null) counts.add('party_code_unmapped', item.body);
    const question = cleanText(clerk.question, QUESTION_MAX) ?? item.row.question;
    const result = cleanText(clerk.result, RESULT_MAX) ?? item.row.result;
    item.row = {
      ...item.row,
      question,
      motion_text: motionText(question, clerk.description),
      measure_key: measure,
      yes_count: clerk.totals.yes,
      no_count: clerk.totals.no,
      present_count: clerk.totals.present,
      not_voting_count: clerk.totals.notVoting,
      party_tallies: tallies,
      result,
      passed: readPassed(result),
      cross_check: 'clerk',
    };
    checks.push({
      ...base,
      status: 'ok',
      xml_sha256: fetched.xmlSha256,
      disagreements,
      missing_members: missing,
      fetched_at: now,
    });
    counts.add('clerk_ok', item.body);
  }
  return checks;
}

function newestSenateKey(working: ReadonlyMap<string, Working>): string | null {
  let best: Working | null = null;
  for (const item of working.values()) {
    if (item.body !== 'us-senate') continue;
    if (
      best === null ||
      item.congress > best.congress ||
      (item.congress === best.congress &&
        (item.session > best.session ||
          (item.session === best.session && item.number > best.number)))
    ) {
      best = item;
    }
  }
  return best === null ? null : best.row.source_key;
}

/**
 * The Senate probe, then, when it answered, each Senate roll call's file: old checks reused, at
 * most `cap` requests, newest roll calls first; the rest are counted `senate_lis_pending` and stay
 * Voteview's until a later run checks them.
 */
async function crossCheckSenate(
  ctx: RunContext,
  working: Map<string, Working>,
  previous: Previous,
  bioguideByLis: ReadonlyMap<string, string>,
  counts: BodyCounts,
  cap: number,
): Promise<SenateProbe | { status: 'not_tried'; httpStatus: null; xmlSha256: null }> {
  const newest = newestSenateKey(working);
  if (newest === null) {
    return { status: 'not_tried', httpStatus: null, xmlSha256: null };
  }
  const probe = await probeSenate(ctx, newest);
  ctx.log.info('records.senate_probe', { status: probe.status, httpStatus: probe.httpStatus });
  if (probe.status !== 'ok') {
    return probe;
  }
  const senate = byKey(
    [...working.values()].filter((item) => item.body === 'us-senate'),
    (item) => item.row.source_key,
  );
  const reusable = new Set<string>();
  for (const item of senate) {
    const before = previous.rollCalls.get(item.row.source_key);
    const age = daysBetween(item.row.vote_date, ctx.today);
    if (before?.cross_check === 'senate_lis' && !SENATE_RECHECK_DAYS.has(age)) {
      reusable.add(item.row.source_key);
    }
  }
  const previousVotes = await readPreviousVotes(ctx, reusable);
  const plan = planCrossChecks(
    senate.map(candidate),
    ({ key }) => reusable.has(key) && previous.rollCalls.has(key) && previousVotes.has(key),
    cap,
  );
  for (const { item } of plan.reuse) {
    const before = previous.rollCalls.get(item.row.source_key);
    const votes = previousVotes.get(item.row.source_key);
    if (before === undefined || votes === undefined) continue;
    item.row = ingestFields(before);
    item.votes = votes;
    counts.add('senate_lis_ok', item.body);
  }
  counts.add('senate_lis_pending', 'us-senate', plan.pending.length);
  logPending(ctx, 'us-senate', plan.pending);
  let refused = false;
  for (const { item } of plan.fetch) {
    const key = item.row.source_key;
    if (refused) continue;
    let fetched;
    try {
      fetched = await fetchSenateRollCall(ctx, key, bioguideByLis);
    } catch (error) {
      if (!(error instanceof SenateParseError)) throw error;
      counts.add('senate_parse_error', item.body);
      continue;
    }
    if (fetched.kind === 'refused') {
      refused = true;
      ctx.log.warn('records.senate_refused', { rollCallKey: key });
      continue;
    }
    if (fetched.kind !== 'ok') continue;
    const xml = fetched.rollCall;
    counts.add('lis_unmapped', item.body, xml.lisUnmapped);
    const merged = new Map<string, MemberVoteOption>();
    for (const vote of xml.votes) {
      const person = `bioguide:${vote.bioguide}`;
      if (!merged.has(person)) merged.set(person, vote.option);
    }
    for (const [person, option] of item.votes) {
      if (!merged.has(person)) merged.set(person, option);
    }
    item.votes = merged;
    const question = cleanText(xml.question, QUESTION_MAX) ?? item.row.question;
    const result = cleanText(xml.result, RESULT_MAX) ?? item.row.result;
    item.row = {
      ...item.row,
      question,
      motion_text: motionText(question, item.description),
      yes_count: xml.counts.yeas,
      no_count: xml.counts.nays,
      present_count: xml.counts.present,
      not_voting_count: xml.counts.absent,
      result,
      passed: readPassed(result),
      cross_check: 'senate_lis',
    };
    counts.add('senate_lis_ok', item.body);
  }
  return probe;
}

/** Every BILLSTATUS type zip GovInfo publishes for a Congress. */
const STATUS_TYPES: readonly CongressMeasureType[] = [
  'hr',
  's',
  'hjres',
  'sjres',
  'hconres',
  'sconres',
  'hres',
  'sres',
];
/** One type's status zip stays under this (the status reader's own limit). */
const BILLSTATUS_ZIP_MAX_BYTES = 200_000_000;
const BILLSTATUS_DATASET = 'govinfo-billstatus';
/** A status file of a type zip: `BILLSTATUS-<congress><type><number>.xml`. */
const STATUS_ENTRY = /^BILLSTATUS-(\d+)([a-z]+?)(\d+)\.xml$/u;

/**
 * The day a status file says its measure was introduced: the bill's own `introducedDate`, which
 * the file lists among the bill's first fields, before any nested section that could hold
 * another; null when it has none.
 */
export function introducedDateOf(xml: string): string | null {
  const end = xml.search(/<(committees|relatedBills|actions|sponsors|cosponsors)\b/u);
  const head = end === -1 ? xml : xml.slice(0, end);
  return /<introducedDate>\s*(\d{4}-\d{2}-\d{2})/u.exec(head)?.[1] ?? null;
}

async function readText(body: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf8');
}

type WindowStatuses = {
  readonly statuses: Map<string, BillStatus>;
  /** Each kept measure's introduction day from its status file (null when it gives none). */
  readonly introduced: Map<string, string | null>;
};

/**
 * PIPE-records-congress step 5: every status file of every type zip of the window's Congresses
 * (and of any Congress a roll call or an executive measure names), read whole
 * through PIPE-fetch (class `dataset`), conditional on the newest stored edition. A measure a roll
 * call names or `wanted` lists is always parsed; any other is parsed when introduced on or after
 * its body's window start, else passed over. A wanted file the zip lacks is counted
 * `billstatus_missing`; a file that fails its shape `billstatus_shape`.
 */
async function loadWindowStatuses(
  ctx: RunContext,
  i: {
    readonly working: ReadonlyMap<string, Working>;
    readonly wanted: ReadonlySet<string>;
    readonly windowFrom: ReadonlyMap<CongressBody, string>;
    readonly counts: BodyCounts;
    readonly datasets: Record<string, DatasetUse>;
  },
): Promise<WindowStatuses> {
  const named = new Map<string, Set<number>>();
  const congresses = new Set(congressesInWindow(ctx.today));
  const want = (key: string | null): void => {
    const parsed = key === null ? null : parseMeasureKey(key);
    if (parsed === null || parsed.source !== 'congress') return;
    congresses.add(parsed.congress);
    const id = `${String(parsed.congress)}-${parsed.type}`;
    const set = named.get(id) ?? new Set<number>();
    set.add(parsed.number);
    named.set(id, set);
  };
  for (const item of i.working.values()) want(item.row.measure_key);
  for (const key of i.wanted) want(key);
  const statuses = new Map<string, BillStatus>();
  const introduced = new Map<string, string | null>();
  for (const congress of [...congresses].sort((a, b) => a - b)) {
    for (const type of STATUS_TYPES) {
      const id = `${String(congress)}-${type}`;
      const body = bodyOfMeasureType(type);
      const from = i.windowFrom.get(body) ?? DEFAULT_WINDOW_FROM;
      const wanted = named.get(id) ?? new Set<number>();
      const got = await ensureNewestEdition(ctx, {
        dataset: BILLSTATUS_DATASET,
        file: `BILLSTATUS-${id}.zip`,
        url: billStatusZipUrl(congress, type),
        maxBytes: BILLSTATUS_ZIP_MAX_BYTES,
      });
      if (got.kind === 'not_found') {
        i.counts.add('billstatus_missing', body, wanted.size);
        continue;
      }
      i.datasets[`${BILLSTATUS_DATASET}:${id}`] = datasetEntry(
        ctx,
        BILLSTATUS_DATASET,
        got.edition,
      );
      const stored = await ctx.bucket.getStream(got.key);
      if (stored === null) throw new DatasetUnavailableError(BILLSTATUS_DATASET, 'not_stored');
      const found = new Set<number>();
      const parseCounts = emptyBillStatusCounts();
      await readStoredZip(stored.body, async (name, open) => {
        const match = STATUS_ENTRY.exec(name.split('/').pop() ?? name);
        if (match === null || Number(match[1]) !== congress || match[2] !== type) return 'skip';
        const number = Number(match[3]);
        let measureKey: string;
        try {
          measureKey = congressMeasureKey(congress, type, number);
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
          return 'skip';
        }
        const xml = await readText(open());
        const introducedOn = introducedDateOf(xml);
        const isWanted = wanted.has(number);
        if (isWanted) found.add(number);
        if (!isWanted && (introducedOn === null || introducedOn < from)) return 'consume';
        try {
          statuses.set(measureKey, parseBillStatus(xml, measureKey, parseCounts));
          introduced.set(measureKey, introducedOn);
        } catch (error) {
          if (!(error instanceof BillStatusShapeError)) throw error;
          i.counts.add('billstatus_shape', body);
        }
        return 'consume';
      });
      i.counts.add('billstatus_missing', body, wanted.size - found.size);
    }
  }
  return { statuses, introduced };
}

/** The Congress body of a `congress:` measure key; null for any other key. */
function bodyOfMeasureKey(key: string): CongressBody | null {
  const parsed = parseMeasureKey(key);
  return parsed === null || parsed.source !== 'congress' ? null : bodyOfMeasureType(parsed.type);
}

/**
 * The session a rule 6 or 7 text is fetched under when its version is undated (an enrolled text):
 * that of the measure's newest dated version, else of its introduction, else the first.
 */
function labelSession(own: readonly VersionRow[], introducedOn: string | null): 1 | 2 {
  const parsed = own[0] === undefined ? null : parseMeasureKey(own[0].measure_key);
  if (parsed === null || parsed.source !== 'congress') return 1;
  const dated = own
    .map((row) => row.version_date)
    .filter((date): date is string => date !== null)
    .sort();
  const day = dated.at(-1) ?? introducedOn;
  return day === null ? 1 : sessionOfDate(parsed.congress, day);
}

/**
 * Person key to body key for the Congress bodies, from the newest published full bundle; null,
 * with one warning, when it is absent or unreadable (rule 6 then selects nothing).
 */
async function readCurrentMembers(
  ctx: RunContext,
  bodies: readonly RecordsBodyEntry[],
): Promise<Map<string, string> | null> {
  try {
    const facts = await readPeopleFacts(ctx);
    return currentMembersOf(
      facts,
      bodies.filter((body) => (BODIES as readonly string[]).includes(body.key)),
    );
  } catch (error) {
    if (!(error instanceof FullBundleMissingError) && !(error instanceof FullBundleInvalidError)) {
      throw error;
    }
    ctx.log.warn('records.current_members_unknown', { scope: SCOPE });
    return null;
  }
}

/**
 * Rule 7's measures of the scope's latest complete executive output; none, with one warning, when
 * the scope has no output or it differs from its `_meta.json`.
 */
async function readExecutiveMeasures(ctx: RunContext): Promise<ExecutiveMeasureSelection[]> {
  try {
    const output = await latestExecutiveOutput(ctx, SCOPE);
    if (output === null) {
      ctx.log.info('records.executive_output_missing', { scope: SCOPE });
      return [];
    }
    return executiveMeasures(output, SCOPE);
  } catch (error) {
    if (!(error instanceof StageOutputMismatchError)) throw error;
    ctx.log.warn('records.executive_output_unreadable', { scope: SCOPE });
    return [];
  }
}

/**
 * A BILLSTATUS recorded vote for a roll call whose measure's own status does not list it gives
 * the roll call that BILLSTATUS measure (PIPE-records-congress), counted `measure_from_billstatus`.
 */
function reassignFromBillStatus(
  working: Map<string, Working>,
  statuses: ReadonlyMap<string, BillStatus>,
  counts: BodyCounts,
): void {
  const listedBy = new Map<string, string[]>();
  for (const key of [...statuses.keys()].sort()) {
    for (const vote of statuses.get(key)?.recordedVotes ?? []) {
      let rollKey: string;
      try {
        rollKey = rollCallKey({
          chamber: vote.chamber === 'House' ? 'house' : 'senate',
          congress: vote.congress,
          session: vote.session,
          number: vote.rollNumber,
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        continue;
      }
      const list = listedBy.get(rollKey) ?? [];
      list.push(key);
      listedBy.set(rollKey, list);
    }
  }
  for (const [rollKey, measures] of listedBy) {
    const item = working.get(rollKey);
    const first = measures[0];
    if (item === undefined || first === undefined) continue;
    const current = item.row.measure_key;
    if (current !== null && measures.includes(current)) continue;
    item.row = { ...item.row, measure_key: first };
    counts.add('measure_from_billstatus', item.body);
  }
}

/** One version row per text version of the status, with no text yet. */
function versionRows(
  status: BillStatus,
  congress: number,
  type: CongressMeasureType,
  number: number,
): VersionRow[] {
  const rows: VersionRow[] = [];
  for (const version of status.versions) {
    let key: string;
    try {
      key = measureVersionKey(status.measureKey, version.code);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      continue;
    }
    rows.push({
      source_key: key,
      measure_key: status.measureKey,
      version_code: version.code,
      version_date: version.date,
      dated_versions: [],
      source_url:
        version.date === null
          ? null
          : billTextUrl(
              congress,
              sessionOfDate(congress, version.date),
              type,
              number,
              version.code,
            ),
      raw_sha256: null,
      full_text_sha256: null,
      full_text_chars: null,
      text_basis: null,
      text_sha256: null,
      text_chars: null,
      division_text_sha256: [],
      units_from_summary: false,
      code_half: null,
    });
  }
  return rows;
}

/** A version row with the text fields of the previous output's row for the same version. */
function withTextOf(version: VersionRow, before: VersionRow): VersionRow {
  return {
    ...version,
    raw_sha256: before.raw_sha256,
    full_text_sha256: before.full_text_sha256,
    full_text_chars: before.full_text_chars,
    text_basis: before.text_basis,
    text_sha256: before.text_sha256,
    text_chars: before.text_chars,
    division_text_sha256: before.division_text_sha256,
    units_from_summary: before.units_from_summary,
    code_half: before.code_half,
  };
}
