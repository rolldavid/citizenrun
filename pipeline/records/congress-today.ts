// The same-day Congress read (PIPE-records-congress step 7, D-945 item 1): the House Clerk's next
// roll calls of the session and the Senate's new votes of the session, each with its member votes,
// its measure's single bill-status file when the output has no row for the measure yet, and the
// records method run over the merged roll calls, written as the `s13-records-congress` output the
// nightly run writes. A roll call already in the output is kept as it is; none is ever removed.
// Logs carry counts and keys only, never a member, a question, a title or a bill's text.
import {
  congressMeasureTypeOf,
  measureVersionKey,
  parseMeasureKey,
  parseRollCallKey,
  rollCallKey,
} from '@citizenrun/shared/record';
import type { CongressMeasureType, MemberVoteOption } from '@citizenrun/shared/record';
import { z } from 'zod';
import { storeText } from '../crawlers/text-store.ts';
import { RECORDS_PREFIXES, selectionKey, versionMapKey } from '../lib/bucket.ts';
import { loadParties } from '../lib/data-files.ts';
import type { PartiesFile } from '../lib/data-files.ts';
import { readStageMeta, runStage } from '../lib/runner.ts';
import type {
  RunContext,
  StageMeta,
  StageModule,
  StageOptions,
  StageResult,
} from '../lib/runner.ts';
import { datasetEntry } from '../sources/dataset.ts';
import type { DatasetUse } from '../sources/dataset.ts';
import { SOURCE_ID as BILL_SOURCE_ID, readBillStatus } from '../sources/govinfo-bill.ts';
import { newestSummary } from '../sources/govinfo.ts';
import type { BillStatus } from '../sources/govinfo.ts';
import { billTextUrl, sessionOfDate } from '../sources/govinfo-text.ts';
import {
  ClerkParseError,
  clerkRollCallKey,
  clerkUrl,
  fetchClerkRollCall,
} from '../sources/house-clerk.ts';
import type { ClerkRollCall } from '../sources/house-clerk.ts';
import { readVoteMenu } from '../sources/senate-list.ts';
import { SenateParseError, fetchSenateRollCall, senatePageUrl } from '../sources/senate-lis.ts';
import type { SenateRollCall } from '../sources/senate-lis.ts';
import {
  congressesInWindow,
  currentCongress,
  measureKeyFromBillNumber,
} from '../sources/voteview.ts';
import { STAGE_ID } from './congress.ts';
import {
  BodyCounts,
  bodyOfMeasureType,
  cleanText,
  congressGovUrl,
  readPassed,
  talliesFromClerk,
} from './congress-rows.ts';
import { loadLegislatorIds } from './inputs.ts';
import {
  readPreviousReport,
  readRecordsRows,
  writeIngestReport,
  writeRecordsRows,
  writeRecordsState,
} from './io.ts';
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

export { STAGE_ID } from './congress.ts';

const SCOPE = 'US';
const BODIES = ['us-house', 'us-senate'] as const;
type CongressBody = (typeof BODIES)[number];

/** At most this many House roll numbers are read in one run (PIPE-records-congress step 7). */
export const HOUSE_CAP = 40;

const MOTION_MAX = 1000;
const QUESTION_MAX = 300;
const RESULT_MAX = 200;
const TITLE_MAX = 2000;
const REPORT_HOSTS_MAX = 50;
/** This run's counts go into the report beside the nightly run's, under this prefix. */
const TODAY_PREFIX = 'today_';

const COUNT_NAMES = [
  'roll_calls_added',
  'member_votes_added',
  'clerk_not_yet',
  'clerk_deferred',
  'clerk_refused',
  'clerk_fetch_error',
  'clerk_parse_error',
  'clerk_candidate_election',
  'house_cap_reached',
  'senate_list_unavailable',
  'senate_refused',
  'senate_unavailable',
  'senate_parse_error',
  'lis_unmapped',
  'party_code_unmapped',
  'measures_added',
  'versions_added',
  'billstatus_fetched',
  'billstatus_not_modified',
  'billstatus_missing',
  'billstatus_shape',
  'billstatus_unavailable',
  'roll_calls_no_measure',
] as const;

/** `pipeline-state/records/congress-today-health.json`: consecutive refusal state for alarms. */
export const CONGRESS_TODAY_HEALTH_KEY = `${RECORDS_PREFIXES.state}congress-today-health.json`;

const CongressTodayHealthSchema = z.strictObject({
  consecutive_senate_refusals: z.number().int().min(0),
  checked_at: z.iso.datetime(),
});

/** What one run did: the roll calls it added per chamber, whether the output changed, and any alarm. */
export type CongressTodayOutcome = {
  readonly house: number;
  /** `refused` when the Senate's list or a vote's XML was refused. */
  readonly senate: number | 'refused';
  readonly changed: boolean;
  readonly alarm?: boolean;
  readonly alarmReasons?: readonly string[];
};

/** The session of a day within its Congress: 1 in the odd year, 2 in the even one. */
export function sessionOfDay(today: string): { congress: number; session: 1 | 2 } {
  const congress = currentCongress(today);
  const first = 1787 + 2 * congress;
  return { congress, session: Number(today.slice(0, 4)) > first ? 2 : 1 };
}

/** The question, then `: ` and the description when there is one, as the nightly run writes it. */
function motionText(question: string, description: string): string {
  const joined = description.trim() === '' ? question : `${question}: ${description}`;
  return cleanText(joined, MOTION_MAX) ?? question;
}

function byKey<T>(rows: Iterable<T>, key: (row: T) => string): T[] {
  return [...rows].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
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

type SponsorRow = { measure_key: string; person_key: string; role: 'primary' | 'co' };

/** The last good output this run adds to (PIPE-runner rule 1). */
type Prior = {
  meta: StageMeta | null;
  rollCalls: Map<string, RecordsRollCallRow>;
  votes: Map<string, Map<string, MemberVoteOption>>;
  members: Map<string, RecordsMemberServiceRow>;
  measures: Map<string, RecordsMeasureRow>;
  versions: Map<string, VersionRow>;
  sponsors: Map<string, SponsorRow>;
  recordedVotes: Map<string, RecordsRecordedVoteRow>;
  clerkChecks: Map<string, ClerkCheckRow>;
  report: RecordsIngestReport | null;
};

async function readAll<T>(
  ctx: RunContext,
  file: RecordsIngestFile,
  schema: z.ZodType<T>,
  each: (row: T) => void,
): Promise<void> {
  for await (const row of readRecordsRows(ctx, STAGE_ID, SCOPE, file, schema)) each(row);
}

async function readPrior(ctx: RunContext): Promise<Prior> {
  const f = RECORDS_INGEST_FILES;
  const prior: Prior = {
    meta: await readStageMeta(ctx.bucket, STAGE_ID, SCOPE),
    rollCalls: new Map(),
    votes: new Map(),
    members: new Map(),
    measures: new Map(),
    versions: new Map(),
    sponsors: new Map(),
    recordedVotes: new Map(),
    clerkChecks: new Map(),
    report: await readPreviousReport(ctx, STAGE_ID, SCOPE),
  };
  await readAll(ctx, f.rollCalls, RecordsRollCallRowSchema, (row) => {
    prior.rollCalls.set(row.source_key, row);
  });
  await readAll(ctx, f.memberVotes, RecordsMemberVoteRowSchema, (row) => {
    let votes = prior.votes.get(row.roll_call_key);
    if (votes === undefined) {
      votes = new Map();
      prior.votes.set(row.roll_call_key, votes);
    }
    votes.set(row.person_key, row.option);
  });
  await readAll(ctx, f.members, RecordsMemberServiceRowSchema, (row) => {
    prior.members.set(`${row.body_key}|${row.person_key}`, row);
  });
  await readAll(ctx, f.measures, RecordsMeasureRowSchema, (row) => {
    prior.measures.set(row.source_key, row);
  });
  await readAll(ctx, f.versions, RecordsVersionRowSchema, (row) => {
    prior.versions.set(row.source_key, row);
  });
  await readAll(ctx, f.sponsors, RecordsSponsorRowSchema, (row) => {
    prior.sponsors.set(`${row.measure_key}|${row.person_key}`, {
      measure_key: row.measure_key,
      person_key: row.person_key,
      role: row.role,
    });
  });
  await readAll(ctx, f.recordedVotes, RecordsRecordedVoteRowSchema, (row) => {
    prior.recordedVotes.set(`${row.measure_key}|${row.roll_call_key}`, row);
  });
  await readAll(ctx, f.clerkChecks, ClerkCheckRowSchema, (row) => {
    prior.clerkChecks.set(row.roll_call_key, row);
  });
  return prior;
}

/** One roll call this run read, with its member votes by person key. */
type Added = {
  row: IngestRollCall;
  body: CongressBody;
  votes: Map<string, MemberVoteOption>;
};

/** The highest roll number of the chamber's session in the output; 0 when it holds none. */
export function highestRollNumber(
  keys: Iterable<string>,
  chamber: 'house' | 'senate',
  congress: number,
  session: number,
): number {
  let highest = 0;
  for (const key of keys) {
    const parsed = parseRollCallKey(key);
    if (
      parsed !== null &&
      parsed.source === 'congress' &&
      parsed.chamber === chamber &&
      parsed.congress === congress &&
      parsed.session === session &&
      parsed.number > highest
    ) {
      highest = parsed.number;
    }
  }
  return highest;
}

function houseRow(
  clerk: ClerkRollCall,
  parties: PartiesFile,
  counts: BodyCounts,
  now: string,
): Added {
  const question = cleanText(clerk.question, QUESTION_MAX) ?? 'Question not given';
  const result = cleanText(clerk.result, RESULT_MAX) ?? 'Result not given';
  const description = cleanText(clerk.description, MOTION_MAX) ?? '';
  const tallies = talliesFromClerk(clerk.partyTotals, parties);
  if (tallies === null) counts.add('party_code_unmapped', 'us-house');
  const votes = new Map<string, MemberVoteOption>();
  for (const vote of clerk.votes) {
    const person = `bioguide:${vote.bioguide}`;
    if (!votes.has(person)) votes.set(person, vote.option);
  }
  return {
    body: 'us-house',
    votes,
    row: {
      source_key: clerkRollCallKey(clerk),
      body_key: 'us-house',
      session: `${String(clerk.congress)}-${String(clerk.session)}`,
      roll_number: String(clerk.rollNumber),
      vote_date: clerk.actionDate,
      motion_text: motionText(question, description),
      question,
      procedure: description === '' ? [] : [description],
      measure_key: measureKeyFromBillNumber(clerk.congress, clerk.legisNum),
      measure_type: null,
      measure_title: null,
      yes_count: clerk.totals.yes,
      no_count: clerk.totals.no,
      present_count: clerk.totals.present,
      not_voting_count: clerk.totals.notVoting,
      party_tallies: tallies,
      tally_only: false,
      result,
      passed: readPassed(result),
      source_url: clerkUrl(clerk.congress, clerk.session, clerk.rollNumber),
      cross_check: 'clerk',
      checked_at: now,
    },
  };
}

/** `H.J.Res.` and `35` to `HJRES35`, the form the measure-key reader takes. */
function senateBillNumber(type: string | null, number: string | null): string | null {
  if (type === null || number === null) return null;
  return `${type}${number}`.replace(/[\s.]+/g, '').toUpperCase();
}

/**
 * A Senate roll call from its XML. The Senate's file carries no party per member the parser keeps,
 * so party tallies are left unknown until Voteview's file gives them (the nightly run).
 */
function senateRow(xml: SenateRollCall, now: string): Added {
  const question = cleanText(xml.question, QUESTION_MAX) ?? 'Question not given';
  const result = cleanText(xml.result, RESULT_MAX) ?? 'Result not given';
  const questionText = cleanText(xml.questionText, MOTION_MAX) ?? '';
  const description = questionText === question ? '' : questionText;
  const votes = new Map<string, MemberVoteOption>();
  for (const vote of xml.votes) {
    const person = `bioguide:${vote.bioguide}`;
    if (!votes.has(person)) votes.set(person, vote.option);
  }
  return {
    body: 'us-senate',
    votes,
    row: {
      source_key: rollCallKey({
        chamber: 'senate',
        congress: xml.congress,
        session: xml.session,
        number: xml.voteNumber,
      }),
      body_key: 'us-senate',
      session: `${String(xml.congress)}-${String(xml.session)}`,
      roll_number: String(xml.voteNumber),
      vote_date: xml.voteDate,
      motion_text: motionText(question, description),
      question,
      procedure: description === '' ? [] : [description],
      measure_key: measureKeyFromBillNumber(
        xml.congress,
        senateBillNumber(xml.documentType, xml.documentNumber),
      ),
      measure_type: null,
      measure_title: null,
      yes_count: xml.counts.yeas,
      no_count: xml.counts.nays,
      present_count: xml.counts.present,
      not_voting_count: xml.counts.absent,
      party_tallies: null,
      tally_only: false,
      result,
      passed: readPassed(result),
      source_url: senatePageUrl(xml.congress, xml.session, xml.voteNumber),
      cross_check: 'senate_lis',
      checked_at: now,
    },
  };
}

/** One version row per text version of the status, with no text yet (as the nightly run). */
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

type House = { added: Added[]; checks: ClerkCheckRow[] };

/** The Clerk's files from the roll after the output's highest, until the error body or the cap. */
async function readHouse(
  ctx: RunContext,
  prior: Prior,
  at: { congress: number; session: 1 | 2 },
  parties: PartiesFile,
  counts: BodyCounts,
  now: string,
): Promise<House> {
  const out: House = { added: [], checks: [] };
  const start = highestRollNumber(prior.rollCalls.keys(), 'house', at.congress, at.session) + 1;
  for (let rollNumber = start; rollNumber < start + HOUSE_CAP; rollNumber += 1) {
    let fetched;
    try {
      fetched = await fetchClerkRollCall(ctx, { ...at, rollNumber });
    } catch (error) {
      if (!(error instanceof ClerkParseError)) throw error;
      // A roll never skipped: the next run starts again from this number.
      counts.add('clerk_parse_error', 'us-house');
      return out;
    }
    if (fetched.kind === 'candidate_election') {
      counts.add('clerk_candidate_election', 'us-house');
      out.checks.push({
        roll_call_key: rollCallKey({ chamber: 'house', ...at, number: rollNumber }),
        status: 'ok',
        xml_sha256: fetched.xmlSha256,
        disagreements: 0,
        missing_members: 0,
        fetched_at: now,
      });
      continue;
    }
    if (fetched.kind !== 'ok') {
      counts.add(`clerk_${fetched.kind}`, 'us-house');
      if (fetched.kind === 'refused') {
        ctx.log.warn('records.clerk_refused', { rollNumber });
      }
      return out;
    }
    const added = houseRow(fetched.rollCall, parties, counts, now);
    out.added.push(added);
    out.checks.push({
      roll_call_key: added.row.source_key,
      status: 'ok',
      xml_sha256: fetched.xmlSha256,
      disagreements: 0,
      missing_members: 0,
      fetched_at: now,
    });
  }
  counts.add('house_cap_reached', 'us-house');
  return out;
}

type Senate = {
  added: Added[];
  refused: boolean;
  menuHighest: number | null;
  missingOlderVotes: number;
  /** The Senate's answer for the report: the list's, or a vote's when one was refused. */
  probe: {
    status: 'ok' | 'refused' | 'unavailable' | 'not_tried';
    httpStatus: number | null;
    key: string | null;
  };
};

/** The session's list, then each listed vote the output does not hold, lowest first. */
async function readSenate(
  ctx: RunContext,
  prior: Prior,
  at: { congress: number; session: 1 | 2 },
  counts: BodyCounts,
  now: string,
): Promise<Senate> {
  const out: Senate = {
    added: [],
    refused: false,
    menuHighest: null,
    missingOlderVotes: 0,
    probe: { status: 'not_tried', httpStatus: null, key: null },
  };
  const menu = await readVoteMenu(ctx, at.congress, at.session);
  if (menu.kind !== 'ok') {
    out.probe = { status: menu.kind, httpStatus: menu.status, key: null };
    if (menu.kind === 'refused') {
      out.refused = true;
      counts.add('senate_refused', 'us-senate');
      ctx.log.warn('records.senate_list_refused', { httpStatus: menu.status });
    } else {
      counts.add('senate_list_unavailable', 'us-senate');
    }
    return out;
  }
  out.probe = { status: 'ok', httpStatus: 200, key: null };
  const lastMenuVote = menu.menu.votes[menu.menu.votes.length - 1];
  out.menuHighest = lastMenuVote === undefined ? null : lastMenuVote.number;
  const wantedEntries = menu.menu.votes
    .map((vote) => ({
      vote,
      key: rollCallKey({
        chamber: 'senate',
        congress: at.congress,
        session: at.session,
        number: vote.number,
      }),
    }))
    .filter(({ key }) => !prior.rollCalls.has(key));
  if (wantedEntries.length === 0) return out;
  const { bioguideByLis } = await loadLegislatorIds(ctx);
  const fetchedKeys = new Set<string>();
  for (const { key } of wantedEntries) {
    let fetched;
    try {
      fetched = await fetchSenateRollCall(ctx, key, bioguideByLis);
    } catch (error) {
      if (!(error instanceof SenateParseError)) throw error;
      counts.add('senate_parse_error', 'us-senate');
      continue;
    }
    if (fetched.kind === 'refused') {
      out.refused = true;
      out.probe = { status: 'refused', httpStatus: null, key };
      counts.add('senate_refused', 'us-senate');
      ctx.log.warn('records.senate_refused', { rollCallKey: key });
      break;
    }
    if (fetched.kind !== 'ok') {
      counts.add('senate_unavailable', 'us-senate');
      continue;
    }
    counts.add('lis_unmapped', 'us-senate', fetched.rollCall.lisUnmapped);
    out.added.push(senateRow(fetched.rollCall, now));
    fetchedKeys.add(key);
  }
  const dayBeforeYesterday = new Date(Date.parse(`${ctx.today}T00:00:00.000Z`) - 2 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  for (const { vote, key } of wantedEntries) {
    if (!fetchedKeys.has(key) && vote.date !== null && vote.date <= dayBeforeYesterday) {
      out.missingOlderVotes += 1;
    }
  }
  return out;
}

type MethodState = {
  versionMaps: Map<CongressBody, readonly VersionMapRow[]>;
  selections: Map<CongressBody, readonly SelectionRow[]>;
};

type TodayRun = {
  outcome: CongressTodayOutcome;
  result: StageResult;
  state: MethodState | null;
};

/** One run over the last good output; writes nothing when nothing was added. */
async function runToday(
  ctx: RunContext,
  method: RecordsMethod,
  opts: StageOptions,
): Promise<TodayRun> {
  const counts = new BodyCounts(BODIES, COUNT_NAMES);
  const now = ctx.now.toISOString();
  const at = sessionOfDay(ctx.today);
  const parties = await loadParties();
  const prior = await readPrior(ctx);

  const house = await readHouse(ctx, prior, at, parties, counts, now);
  const senate = await readSenate(ctx, prior, at, counts, now);
  const priorHealth = await ctx.bucket.getJson(
    CONGRESS_TODAY_HEALTH_KEY,
    CongressTodayHealthSchema,
  );
  const prevRefusals =
    priorHealth?.consecutive_senate_refusals ??
    (prior.report?.senate_lis?.status === 'refused' ? 1 : 0);
  const consecutiveSenateRefusals = senate.refused
    ? prevRefusals + 1
    : senate.probe.status === 'ok'
      ? 0
      : prevRefusals;
  if (!opts.dryRun) {
    await ctx.bucket.putJson(
      CONGRESS_TODAY_HEALTH_KEY,
      { consecutive_senate_refusals: consecutiveSenateRefusals, checked_at: now },
      CongressTodayHealthSchema,
    );
  }
  const senateHeldHighest = highestRollNumber(
    [...prior.rollCalls.keys(), ...senate.added.map((item) => item.row.source_key)],
    'senate',
    at.congress,
    at.session,
  );
  const alarmReasons: string[] = [];
  if (consecutiveSenateRefusals >= 2) {
    alarmReasons.push('senate_refused_twice');
  }
  if (senate.missingOlderVotes > 0) {
    alarmReasons.push('senate_votes_missing');
  }
  const alarm = alarmReasons.length > 0;
  const added = [...house.added, ...senate.added];
  const outcome: CongressTodayOutcome = {
    house: house.added.length,
    senate: senate.refused ? 'refused' : senate.added.length,
    changed: added.length > 0,
    alarm,
    alarmReasons,
  };
  ctx.log.info('records.congress_today', {
    house: house.added.length,
    senate: senate.added.length,
    senateRefused: senate.refused,
    senateMenuHighest: senate.menuHighest,
    senateHeldHighest,
    senateMissingOlder: senate.missingOlderVotes,
    consecutiveSenateRefusals,
    alarm,
    ...counts.record(),
  });
  if (alarm) {
    ctx.log.warn('records.congress_today_alarm', {
      reasons: alarmReasons,
      senateMenuHighest: senate.menuHighest,
      senateHeldHighest,
      senateMissingOlder: senate.missingOlderVotes,
      consecutiveSenateRefusals,
    });
  }
  if (added.length === 0) {
    return { outcome, result: { skipped: true, files: [], checks: [], datasets: {} }, state: null };
  }

  // Measures the output has no row for: each measure's own status file, once.
  const datasets: Record<string, DatasetUse> = { ...(prior.meta?.datasets ?? {}) };
  const measures = new Map(prior.measures);
  const versions = new Map(prior.versions);
  const sponsors = new Map(prior.sponsors);
  const recordedVotes = new Map(prior.recordedVotes);
  const statuses = new Map<string, BillStatus>();
  const missing = new Set<string>();
  for (const item of added) {
    const key = item.row.measure_key;
    if (key !== null && !measures.has(key)) missing.add(key);
  }
  for (const key of [...missing].sort()) {
    const parsed = parseMeasureKey(key);
    if (parsed === null || parsed.source !== 'congress') continue;
    const body = bodyOfMeasureType(parsed.type);
    const read = await readBillStatus(ctx, parsed.congress, parsed.type, parsed.number);
    if (read.kind !== 'ok') {
      counts.add(
        read.kind === 'not_found'
          ? 'billstatus_missing'
          : read.kind === 'shape_error'
            ? 'billstatus_shape'
            : 'billstatus_unavailable',
        body,
      );
      continue;
    }
    counts.add(read.fresh ? 'billstatus_fetched' : 'billstatus_not_modified', body);
    datasets[BILL_SOURCE_ID] = datasetEntry(ctx, BILL_SOURCE_ID, read.edition);
    const status = read.status;
    statuses.set(key, status);
    const summary = newestSummary(status);
    const summarySha =
      summary === null || opts.dryRun ? null : await storeText(ctx.bucket, summary);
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
      checked_at: now,
    });
    counts.add('measures_added', body);
    for (const version of versionRows(status, parsed.congress, parsed.type, parsed.number)) {
      if (versions.has(version.source_key)) continue;
      versions.set(version.source_key, version);
      counts.add('versions_added', body);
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
  }

  // The added roll calls' measure fields, from the new status or the output's measure row.
  for (const item of added) {
    const key = item.row.measure_key;
    const parsed = key === null ? null : parseMeasureKey(key);
    if (key === null || parsed === null || parsed.source !== 'congress') {
      item.row = { ...item.row, measure_key: null, measure_type: null, measure_title: null };
      counts.add('roll_calls_no_measure', item.body);
      continue;
    }
    const status = statuses.get(key);
    const title =
      status !== undefined
        ? cleanText(status.title, TITLE_MAX)
        : (measures.get(key)?.title ?? null);
    item.row = {
      ...item.row,
      measure_type: congressMeasureTypeOf(parsed.type),
      measure_title: title,
    };
  }

  // Every roll call of the output, then the added ones; the method runs over all of them.
  const rows = new Map<string, { row: IngestRollCall; body: CongressBody }>();
  for (const row of prior.rollCalls.values()) {
    if (row.body_key === 'us-house' || row.body_key === 'us-senate') {
      rows.set(row.source_key, { row: ingestFields(row), body: row.body_key });
    }
  }
  const votes = new Map(prior.votes);
  for (const item of added) {
    rows.set(item.row.source_key, { row: item.row, body: item.body });
    votes.set(item.row.source_key, item.votes);
    counts.add('roll_calls_added', item.body);
    counts.add('member_votes_added', item.body, item.votes.size);
  }
  const decided: RecordsRollCallRow[] = [];
  const state: MethodState = { versionMaps: new Map(), selections: new Map() };
  for (const body of BODIES) {
    const rollCalls = byKey(
      [...rows.values()].filter((item) => item.body === body).map((item) => item.row),
      (row) => row.source_key,
    );
    const bodyMeasures = new Set(
      rollCalls.map((row) => row.measure_key).filter((key): key is string => key !== null),
    );
    const bodyVersions = [...versions.values()].filter((row) => bodyMeasures.has(row.measure_key));
    const classified = method.classify({ bodyKey: body, rollCalls });
    const versionMap = method.tieVersions({
      bodyKey: body,
      tier: 'congress',
      rollCalls: classified,
      versions: bodyVersions,
      today: ctx.today,
    });
    const bodyRows = method.decide({ bodyKey: body, rollCalls: classified, versionMap });
    appendAll(decided, bodyRows);
    state.selections.set(
      body,
      method.select({ bodyKey: body, tier: 'congress', rollCalls: bodyRows }),
    );
    // A version whose text an earlier run fetched keeps its text fields in the map.
    state.versionMaps.set(
      body,
      versionMap.map((entry) => {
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

  // Member votes and service days.
  const memberVotes: z.infer<typeof RecordsMemberVoteRowSchema>[] = [];
  for (const key of [...votes.keys()].sort()) {
    const options = votes.get(key);
    if (options === undefined) continue;
    for (const [person, option] of [...options.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      memberVotes.push({
        source_key: `${key}|${person}`,
        roll_call_key: key,
        person_key: person,
        option,
      });
    }
  }
  const service = new Map<string, RecordsMemberServiceRow>();
  for (const [key, row] of prior.members) service.set(key, { ...row });
  for (const item of added) {
    const day = item.row.vote_date;
    for (const person of item.votes.keys()) {
      const key = `${item.body}|${person}`;
      const held = service.get(key);
      if (held === undefined) {
        service.set(key, {
          body_key: item.body,
          person_key: person,
          first_day: day,
          last_day: day,
          basis: 'linked_roll_calls',
        });
        continue;
      }
      if (day < held.first_day) held.first_day = day;
      if (held.last_day !== null && day > held.last_day) held.last_day = day;
    }
  }

  // Each Congress's roll-call count, for the nightly run's shrink gate.
  const perCongress = new Map<string, number>();
  for (const row of decided) {
    const parsed = parseRollCallKey(row.source_key);
    if (parsed === null || parsed.source !== 'congress') continue;
    const id = `${String(parsed.congress)}|${parsed.chamber}`;
    perCongress.set(id, (perCongress.get(id) ?? 0) + 1);
  }
  const congressCounts: CongressCountRow[] = [];
  for (const congress of congressesInWindow(ctx.today)) {
    for (const chamber of ['house', 'senate'] as const) {
      congressCounts.push({
        congress,
        chamber,
        roll_calls: perCongress.get(`${String(congress)}|${chamber}`) ?? 0,
      });
    }
  }

  const clerkChecks = new Map(prior.clerkChecks);
  for (const check of house.checks) clerkChecks.set(check.roll_call_key, check);

  const files: { name: string; rows: number; sha256: string }[] = [];
  const put = async <T>(name: RecordsIngestFile, schema: z.ZodType<T>, list: Iterable<T>) => {
    files.push({ name, ...(await writeRecordsRows(opts.out, name, schema, list)) });
  };
  const f = RECORDS_INGEST_FILES;
  await put(
    f.rollCalls,
    RecordsRollCallRowSchema,
    byKey(decided, (row) => row.source_key),
  );
  await put(f.memberVotes, RecordsMemberVoteRowSchema, memberVotes);
  await put(
    f.members,
    RecordsMemberServiceRowSchema,
    byKey(service.values(), (row) => `${row.body_key}|${row.person_key}`),
  );
  await put(
    f.measures,
    RecordsMeasureRowSchema,
    byKey(measures.values(), (row) => row.source_key),
  );
  await put(
    f.versions,
    RecordsVersionRowSchema,
    byKey(versions.values(), (row) => row.source_key),
  );
  await put(
    f.sponsors,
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
    f.recordedVotes,
    RecordsRecordedVoteRowSchema,
    byKey(recordedVotes.values(), (row) => `${row.measure_key}|${row.roll_call_key}`),
  );
  await put(
    f.selection,
    SelectionRowSchema,
    BODIES.flatMap((body) => byKey(state.selections.get(body) ?? [], (row) => row.measure_key)),
  );
  await put(
    f.clerkChecks,
    ClerkCheckRowSchema,
    byKey(clerkChecks.values(), (row) => row.roll_call_key),
  );
  await put(f.congressCounts, CongressCountRowSchema, congressCounts);
  await writeIngestReport(
    opts.out,
    todayReport(ctx, prior.report, decided, measures, versions, senate, counts),
  );
  return { outcome, result: { files, checks: [], datasets }, state };
}

/**
 * The output's report: the nightly run's counts kept, this run's beside them under `today_`, the
 * hosts of every source link written, and the Senate's answer when this run was refused.
 */
function todayReport(
  ctx: RunContext,
  previous: RecordsIngestReport | null,
  decided: readonly RecordsRollCallRow[],
  measures: ReadonlyMap<string, RecordsMeasureRow>,
  versions: ReadonlyMap<string, VersionRow>,
  senate: Senate,
  counts: BodyCounts,
): RecordsIngestReport {
  const hosts = new Set<string>(previous?.source_hosts ?? []);
  for (const row of decided) hosts.add(new URL(row.source_url).hostname);
  for (const row of measures.values()) {
    if (row.source_url !== null) hosts.add(new URL(row.source_url).hostname);
  }
  for (const row of versions.values()) {
    if (row.source_url !== null) hosts.add(new URL(row.source_url).hostname);
  }
  const reportCounts: Record<string, number> = {};
  for (const [name, value] of Object.entries(previous?.counts ?? {})) {
    if (!name.startsWith(TODAY_PREFIX)) reportCounts[name] = value;
  }
  for (const [name, value] of Object.entries(counts.record())) {
    reportCounts[`${TODAY_PREFIX}${name}`] = value;
  }
  const fallbacks = new Set(previous?.fallbacks ?? []);
  if (senate.refused) fallbacks.add('senate_voteview_only');
  const senateLis: RecordsIngestReport['senate_lis'] = senate.refused
    ? {
        status: 'refused',
        http_status: senate.probe.httpStatus,
        roll_call_key: senate.probe.key,
        xml_sha256: null,
      }
    : (previous?.senate_lis ?? {
        status: senate.probe.status,
        http_status: senate.probe.httpStatus,
        roll_call_key: null,
        xml_sha256: null,
      });
  return {
    stage: STAGE_ID,
    scope: SCOPE,
    run_id: ctx.runId.slice(0, 80),
    transport: 'fetch',
    counts: reportCounts,
    rates: previous?.rates ?? {},
    source_hosts: [...hosts].sort().slice(0, REPORT_HOSTS_MAX),
    fallbacks: [...fallbacks].sort(),
    senate_lis: senateLis,
  };
}

/** The same-day stage with the outcome of its last run. */
export type CongressTodayStage = StageModule & {
  /** The last run's outcome; null before a run, or after a run that threw. */
  readonly lastOutcome: () => CongressTodayOutcome | null;
};

/**
 * `records-congress --today` as a stage of `s13-records-congress` for scope `US`: it reads the
 * last good output and writes it again with the day's roll calls added, or is `skipped` (the last
 * output kept) when there are none. The version maps and selections are written by `afterCommit`,
 * after `_meta.json`, as the nightly stage writes them.
 */
export function createCongressTodayStage(method: RecordsMethod): CongressTodayStage {
  const pending = new Map<string, MethodState>();
  let last: CongressTodayOutcome | null = null;
  return {
    id: STAGE_ID,
    milestone: 15,
    blockingChecks: [],
    states: () => Promise.resolve([SCOPE]),
    lastOutcome: () => last,
    async run(ctx, state, opts) {
      pending.delete(state);
      last = null;
      const run = await runToday(ctx, method, opts);
      last = run.outcome;
      if (run.state !== null) pending.set(state, run.state);
      return run.result;
    },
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

/**
 * `records-congress --today` (PIPE-records-congress step 7): one run of the same-day stage for
 * `US`. `changed` is true only when the run added a roll call and its output was committed, so the
 * caller rebuilds and publishes the `US` part only then.
 */
export async function congressToday(
  ctx: RunContext,
  opts: { readonly method: RecordsMethod; readonly dryRun: boolean },
): Promise<CongressTodayOutcome & { readonly exitCode: 0 | 1 }> {
  const stage = createCongressTodayStage(opts.method);
  const { exitCode, summaries } = await runStage(stage, ctx, [SCOPE], { dryRun: opts.dryRun });
  const outcome = stage.lastOutcome() ?? { house: 0, senate: 0, changed: false };
  const committed = summaries.some(
    (summary) => summary.state === SCOPE && summary.status === 'done',
  );
  return { ...outcome, changed: outcome.changed && committed && !opts.dryRun, exitCode };
}
