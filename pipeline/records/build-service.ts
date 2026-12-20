// The two records-build steps of PIPE-records-committees and PIPE-records-attendance: the scope's
// newest complete committees output copied byte for byte into its `s13-records` output (and read
// the same way by records-bundle for a scope with no records output), and each
// member's attendance per Congress or session and over the current term, computed from every roll
// call the scope's ingest output holds (D-942 O-N). The term facts (`since`, `term_end`,
// `term_years`) come from the newest published full bundle; nothing reads a database or makes a
// request, and nothing reads a money row.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import {
  BMemberAttendanceSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  IsoDateSchema,
  SourceKeySchema,
} from '@citizenrun/shared';
import type { BMemberAttendance, BundleManifest } from '@citizenrun/shared';
import type { BMemberVote, BRecordBodyMember } from '@citizenrun/shared/kinds';
import type { MemberVoteOption } from '@citizenrun/shared/record';
import { z } from 'zod';
import { appendAll } from '../lib/arrays.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta, stageFileObjectName, verifyStageOutput } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { computeAttendanceReport, excusedPeriods } from './attendance.ts';
import type { AttendanceInput, AttendanceTerm } from './attendance.ts';
import {
  COMMITTEE_CONFLICTS_FILE,
  COMMITTEE_SEATS_FILE,
  COMMITTEE_UNLINKED_FILE,
  RECORD_COMMITTEES_FILE,
} from './bundle-rows.ts';
import type { CommitteesCopy, CopiedFile, ServiceScope } from './bundle-rows.ts';
import type { IngestOutput } from './build-inputs.ts';
import type { RecordsRollCallRow } from './rows.ts';
import {
  COMMITTEES_FILE,
  COMMITTEES_SOURCE_CHECK,
  COMMITTEES_STAGE,
  CONFLICTS_FILE,
  SEATS_FILE,
  UNLINKED_FILE,
} from './committees.ts';
import { FullBundleInvalidError, FullBundleMissingError } from './own-words-people.ts';
import type { PeopleFacts } from './own-words-people.ts';

// ---- copyCommittees ----------------------------------------------------------------------------

/** Each committees output file and the name its copy takes in the `s13-records` output. */
const COPIES: readonly (readonly [from: string, to: string])[] = [
  [COMMITTEES_FILE, RECORD_COMMITTEES_FILE],
  [SEATS_FILE, COMMITTEE_SEATS_FILE],
  [CONFLICTS_FILE, COMMITTEE_CONFLICTS_FILE],
  [UNLINKED_FILE, COMMITTEE_UNLINKED_FILE],
];

/**
 * The scope's newest complete `s13-records-committees` output, each file's bytes unchanged under
 * the name the `s13-records` output gives it, with the output's datasets and each file's SHA-256;
 * null when the scope has no complete output (no `_meta.json`, a file it does not list, or one
 * whose SHA-256 differs), so a partial output is never read.
 */
export async function copyCommittees(
  ctx: RunContext,
  scope: string,
  newerThan?: string,
): Promise<CommitteesCopy | null> {
  const meta = await readStageMeta(ctx.bucket, COMMITTEES_STAGE, scope);
  if (meta === null) return null;
  if (
    newerThan !== undefined &&
    (meta.stage !== COMMITTEES_STAGE ||
      meta.state !== scope ||
      !(Date.parse(meta.finished_at) > Date.parse(newerThan)) ||
      !meta.checks.some((check) => check.name === COMMITTEES_SOURCE_CHECK && check.passed) ||
      meta.checks.some((check) => !check.passed))
  )
    return null;
  if (!(await verifyStageOutput(ctx.bucket, COMMITTEES_STAGE, scope))) return null;
  const files: CopiedFile[] = [];
  const fileSha: Record<string, string> = {};
  for (const [from, to] of COPIES) {
    const entry = meta.files.find((file) => file.name === from);
    if (entry === undefined) return null;
    const bytes = await ctx.bucket.getBytes(
      bucketKeys.stageOut(COMMITTEES_STAGE, scope, stageFileObjectName(from)),
    );
    // A concurrent stage commit may have changed a file since verifyStageOutput.
    if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== entry.sha256)
      return null;
    const json = from.endsWith('.json');
    files.push({
      name: to,
      object: stageFileObjectName(to),
      bytes,
      rows: entry.rows,
      contentType: json ? 'application/json' : 'application/gzip',
    });
    fileSha[from] = entry.sha256;
  }
  return { files, datasets: { ...meta.datasets }, fileSha };
}

const SCOPE_META = /^([A-Z]{2})\/_meta\.json$/;

/** The scopes with a `_meta.json` under the committees stage, sorted: every state with a committee folder, and US. */
export async function committeesScopes(ctx: RunContext): Promise<string[]> {
  const sample = bucketKeys.stageMeta(COMMITTEES_STAGE, 'US');
  const prefix = sample.slice(0, sample.length - 'US/_meta.json'.length);
  const scopes: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const scope = SCOPE_META.exec(info.key.slice(prefix.length))?.[1];
    if (scope !== undefined) scopes.push(scope);
  }
  return scopes.sort();
}

const LooseRowSchema = z.record(z.string(), z.unknown());

async function copiedRows(copy: CommitteesCopy, name: string): Promise<unknown[]> {
  const file = copy.files.find((f) => f.name === name);
  const rows: unknown[] = [];
  if (file === undefined) return rows;
  for await (const row of readNdjsonGz(Readable.from([Buffer.from(file.bytes)]), LooseRowSchema)) {
    rows.push(row);
  }
  return rows;
}

/**
 * A copied committees output as the bundle reads a scope: its committee and seat rows, no
 * attendance, and its two queues read from the copied bytes.
 */
export async function copiedServiceScope(
  scope: string,
  copy: CommitteesCopy,
): Promise<ServiceScope> {
  return {
    scope,
    service: {
      record_committees: await copiedRows(copy, RECORD_COMMITTEES_FILE),
      committee_seats: await copiedRows(copy, COMMITTEE_SEATS_FILE),
      member_attendance: [],
      committees_listed: true,
      attendance_listed: false,
    },
    queue: (file) => Promise.resolve(copy.files.find((f) => f.name === file)?.bytes ?? null),
  };
}

// ---- The term facts of the full bundle ---------------------------------------------------------

/** A current officeholder's term, by `<person key>|<office key>`. */
export type TermFacts = ReadonlyMap<string, AttendanceTerm>;

const OfficeholderTermRowSchema = z.looseObject({
  person_key: SourceKeySchema,
  office_key: z.string().min(1),
  since: IsoDateSchema.nullable().optional(),
  until: IsoDateSchema.nullable().optional(),
  term_end: IsoDateSchema.nullable().optional(),
});
const OfficeTermRowSchema = z.looseObject({
  source_key: z.string().min(1),
  term_years: z.number().positive().nullable().optional(),
});

/** The terms of the current holders (no `until`) of the given rows (pure). */
export function termFacts(
  officeholders: readonly z.infer<typeof OfficeholderTermRowSchema>[],
  offices: readonly z.infer<typeof OfficeTermRowSchema>[],
): TermFacts {
  const years = new Map<string, number | null>();
  for (const office of offices) {
    if (!years.has(office.source_key)) years.set(office.source_key, office.term_years ?? null);
  }
  const out = new Map<string, AttendanceTerm>();
  for (const row of officeholders) {
    if (row.until !== undefined && row.until !== null) continue;
    const key = `${row.person_key}|${row.office_key}`;
    if (out.has(key)) continue;
    out.set(key, {
      since: row.since ?? null,
      termEnd: row.term_end ?? null,
      termYears: years.get(row.office_key) ?? null,
    });
  }
  return out;
}

function bundleKey(version: string, path: string): string {
  const key = posix.normalize(posix.join(`bundles/${version}`, path));
  if (!key.startsWith('bundles/') || key.split('/').includes('..')) {
    throw new FullBundleInvalidError('a manifest path leaves bundles/');
  }
  return key;
}

async function manifestRows<T>(
  ctx: RunContext,
  manifest: BundleManifest,
  name: 'officeholders' | 'offices',
  schema: z.ZodType<T>,
): Promise<T[]> {
  const rows: T[] = [];
  for (const entry of manifest.files.filter((file) => file.name === name)) {
    const bytes = await ctx.bucket.getBytes(bundleKey(manifest.version, entry.path));
    if (bytes === null) throw new FullBundleInvalidError(`the ${name} file is absent`);
    if (
      bytes.byteLength !== entry.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== entry.sha256
    ) {
      throw new FullBundleInvalidError(`the ${name} file differs from its manifest entry`);
    }
    for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), schema)) {
      rows.push(row);
    }
  }
  return rows;
}

/** The current holders' terms of the full bundle `bundles/index/full.json` names. */
export async function readTermFacts(ctx: RunContext): Promise<TermFacts> {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) throw new FullBundleMissingError();
  const manifest = await ctx.bucket.getJson(pointer.manifest, BundleManifestSchema);
  if (manifest === null) throw new FullBundleInvalidError('the manifest is absent');
  return termFacts(
    await manifestRows(ctx, manifest, 'officeholders', OfficeholderTermRowSchema),
    await manifestRows(ctx, manifest, 'offices', OfficeTermRowSchema),
  );
}

// ---- buildAttendance ---------------------------------------------------------------------------

/** One body of the scope and its members from the members step (buildBodyMembers). */
export type AttendanceBody = {
  readonly entry: RecordsBodyEntry;
  readonly members: readonly Pick<BRecordBodyMember, 'person_key' | 'first_day' | 'last_day'>[];
};

/** The columns of an ingested roll call and member vote the attendance step reads. */
export type AttendanceIngest = {
  readonly rollCalls: readonly Pick<
    RecordsRollCallRow,
    'source_key' | 'body_key' | 'session' | 'vote_date' | 'tally_only' | 'kind'
  >[];
  readonly memberVotes: readonly Pick<BMemberVote, 'roll_call_key' | 'person_key' | 'option'>[];
  readonly datasets: IngestOutput['datasets'];
};

export type AttendanceBodyStatus =
  'computed' | 'local' | 'no_vote_data' | 'no_roll_calls' | 'no_source';

export type AttendanceBodyCount = {
  readonly body_key: string;
  readonly status: AttendanceBodyStatus;
  readonly members: number;
  readonly members_with_rows: number;
  readonly rows: number;
  readonly complete_rows: number;
  readonly term_rows: number;
  readonly excused_recorded_rows: number;
  /** `excused` options in a period whose source does not record them, counted as missed. */
  readonly stray_excused: number;
};

export type AttendanceBuild = {
  readonly rows: BMemberAttendance[];
  readonly bodies: AttendanceBodyCount[];
};

export type AttendanceBuildInput = {
  readonly bodies: readonly AttendanceBody[];
  readonly ingest: AttendanceIngest;
  readonly terms: TermFacts;
  /** Person key to office key: the current holders of the body's offices (PeopleFacts). */
  readonly currentOffices: PeopleFacts['currentOffices'];
};

/** The Voteview votes dataset of one Congress, as the Congress ingest names it in `datasets`. */
export const VOTEVIEW_VOTES_DATASET = 'voteview-votes';
/** The Open States dump the state ingest names in `datasets`. */
export const OPENSTATES_DUMP_DATASET = 'openstates-dump';

/** The Congress of a Congress roll call's `<congress>-<session>` session; null when not one. */
function congressOf(session: string): number | null {
  const match = /^(\d{1,3})-\d+$/.exec(session);
  return match === null ? null : Number(match[1]);
}

function empty(
  bodyKey: string,
  status: AttendanceBodyStatus,
  members: number,
): AttendanceBodyCount {
  return {
    body_key: bodyKey,
    status,
    members,
    members_with_rows: 0,
    rows: 0,
    complete_rows: 0,
    term_rows: 0,
    excused_recorded_rows: 0,
    stray_excused: 0,
  };
}

function maxOf(dates: readonly string[]): string | null {
  return dates.reduce<string | null>((n, d) => (n === null || d > n ? d : n), null);
}

function minOf(dates: readonly string[]): string | null {
  return dates.reduce<string | null>((n, d) => (n === null || d < n ? d : n), null);
}

/** One body's attendance input, or the reason it has none. */
function bodyInput(
  body: AttendanceBody,
  i: AttendanceBuildInput,
): AttendanceInput | 'no_roll_calls' | 'no_source' {
  const { entry } = body;
  const congress = entry.tier === 'congress';
  const rollCalls: AttendanceInput['rollCalls'][number][] = [];
  const keys = new Set<string>();
  for (const row of i.ingest.rollCalls) {
    // PIPE-motion-rules: committee roll calls are dropped; they are not the chamber's.
    if (row.body_key !== entry.key || row.kind === 'committee') continue;
    let period: AttendanceInput['rollCalls'][number]['period'];
    if (congress) {
      const n = congressOf(row.session);
      if (n === null) continue;
      period = { kind: 'congress', congress: n };
    } else {
      period = { kind: 'session', session: row.session };
    }
    rollCalls.push({
      key: row.source_key,
      date: row.vote_date,
      period,
      memberLevel: !row.tally_only,
    });
    keys.add(row.source_key);
  }
  const asOf = maxOf(rollCalls.map((r) => r.date));
  if (asOf === null) return 'no_roll_calls';
  let sourceUrl: string | undefined;
  if (congress) {
    const latest = Math.max(
      ...rollCalls.map((r) => (r.period.kind === 'congress' ? r.period.congress : 0)),
    );
    sourceUrl =
      i.ingest.datasets[`${VOTEVIEW_VOTES_DATASET}:${String(latest)}`]?.source_url ??
      Object.entries(i.ingest.datasets)
        .filter(([key]) => key.startsWith(`${VOTEVIEW_VOTES_DATASET}:`))
        .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))[0]?.[1].source_url;
  } else {
    sourceUrl = i.ingest.datasets[OPENSTATES_DUMP_DATASET]?.source_url;
  }
  if (sourceUrl === undefined || !sourceUrl.startsWith('https://')) return 'no_source';
  const votes = new Map<string, Map<string, MemberVoteOption>>();
  for (const vote of i.ingest.memberVotes) {
    if (!keys.has(vote.roll_call_key)) continue;
    const rows = votes.get(vote.roll_call_key) ?? new Map<string, MemberVoteOption>();
    if (!rows.has(vote.person_key)) rows.set(vote.person_key, vote.option);
    votes.set(vote.roll_call_key, rows);
  }
  const offices = i.currentOffices({ officeTypeIds: entry.office_type_ids, state: entry.state });
  const terms = new Map<string, AttendanceTerm>();
  for (const member of body.members) {
    const office = offices.get(member.person_key);
    const term = office === undefined ? undefined : i.terms.get(`${member.person_key}|${office}`);
    if (term !== undefined) terms.set(member.person_key, term);
  }
  return {
    bodyKey: entry.key,
    sourceUrl,
    asOf,
    windowFrom: entry.window_from ?? minOf(rollCalls.map((r) => r.date)) ?? asOf,
    rollCalls,
    votes,
    members: body.members.map((m) => ({
      personKey: m.person_key,
      firstDay: m.first_day,
      lastDay: m.last_day,
    })),
    terms,
    excusedRecorded: excusedPeriods(rollCalls, votes),
  };
}

/**
 * PIPE-records-attendance over the scope's bodies (pure): every body whose coverage is `votes`
 * and whose tier is not `local`, over every roll call of the ingest output; a Congress row's source
 * is the Voteview votes file of its Congress (the term row's, the latest Congress's), a state row's
 * the dump the ingest read. A body with no roll call or no https source gets no row. Rows by body
 * in the given order, then as computeAttendance orders them.
 */
export function attendanceForBodies(i: AttendanceBuildInput): AttendanceBuild {
  const rows: BMemberAttendance[] = [];
  const counts: AttendanceBodyCount[] = [];
  for (const body of i.bodies) {
    const { entry } = body;
    if (entry.tier === 'local') {
      counts.push(empty(entry.key, 'local', body.members.length));
      continue;
    }
    if (entry.coverage !== 'votes') {
      counts.push(empty(entry.key, 'no_vote_data', body.members.length));
      continue;
    }
    const input = bodyInput(body, i);
    if (typeof input === 'string') {
      counts.push(empty(entry.key, input, body.members.length));
      continue;
    }
    const result = computeAttendanceReport(input);
    const bodyRows = result.rows.map((row) => {
      if (row.period_kind !== 'congress') return row;
      const url =
        i.ingest.datasets[`${VOTEVIEW_VOTES_DATASET}:${row.period_key.slice(1)}`]?.source_url;
      return url === undefined || url === row.source_url || !url.startsWith('https://')
        ? row
        : BMemberAttendanceSchema.parse({ ...row, source_url: url });
    });
    appendAll(rows, bodyRows);
    counts.push({
      body_key: entry.key,
      status: 'computed',
      members: body.members.length,
      members_with_rows: new Set(bodyRows.map((row) => row.person_key)).size,
      rows: bodyRows.length,
      complete_rows: bodyRows.filter((row) => row.complete).length,
      term_rows: bodyRows.filter((row) => row.period_kind === 'term').length,
      excused_recorded_rows: bodyRows.filter((row) => row.excused !== null).length,
      stray_excused: result.strayExcused,
    });
  }
  return { rows, bodies: counts };
}

/**
 * The attendance step of `records-build` for one scope: the term facts of the newest published
 * full bundle, then attendanceForBodies. Throws FullBundleMissingError as the people reader does.
 */
export async function buildAttendance(
  ctx: RunContext,
  scope: string,
  i: Omit<AttendanceBuildInput, 'terms'>,
): Promise<AttendanceBuild> {
  const built = attendanceForBodies({ ...i, terms: await readTermFacts(ctx) });
  ctx.log.info('records.attendance', {
    scope,
    rows: built.rows.length,
    bodies: built.bodies.map((b) => ({ bodyKey: b.body_key, status: b.status, rows: b.rows })),
  });
  return built;
}
