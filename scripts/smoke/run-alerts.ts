// The run and alert smoke tool: drives the API as a phone client and reads the databases only
// through psql in read-only transactions.
//   tsx scripts/smoke/run-alerts.ts standin --base-url <url> --email <address> --address-start <n> --out <path> [--database-url <url>] [--states NC,TX,WA,LA,VA]
//   tsx scripts/smoke/run-alerts.ts seeded --database-url <url> --stack-log <path> --work-dir <dir> --address-start <n> --out <path> [--dry-run]
// Exit codes: 0 every check ok, 1 a check failed, 2 an argument error, 3 a precondition, 4 a
// transport or psql error. It prints the report and one-line errors only, and never a token, a
// code, an address or a feed URL. Importing this file runs nothing.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, open, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CalendarFeedLinkSchema,
  CalendarTokenStatusSchema,
  DeclarationDetailSchema,
  DeclarationViewPageSchema,
  FormViewPageSchema,
  NotificationSettingsSchema,
  NotificationsPageSchema,
  OfficeListPageSchema,
  createI18n,
} from '@citizenrun/shared';
import type { DeclarationDetail, NotificationsPage, RunPlan } from '@citizenrun/shared';
import { copySampleWithMovedTrack } from './bundle-copy.ts';
import { compareEvents, expectedEvents, parseIcs, unfoldIcs } from './ics.ts';
import type { ExpectedEvent } from './ics.ts';
import {
  LOCAL_BASE_URL,
  REVIEW_ACCOUNT_PATTERN,
  SmokeArgsError,
  SmokePreconditionError,
  SmokeTransportError,
  assertAllowedBaseUrl,
  assertLocalDatabaseUrl,
  assertLocalEndpoint,
  clientAddress,
  createApi,
  formatReport,
  onboardIfNeeded,
  randomPushToken,
  readBrand,
  readMe,
  runReadOnlyQuery,
  sha256Hex,
  signInReview,
  signInSeed,
} from './lib.ts';
import type { Api, CheckResult, SmokeReport } from './lib.ts';
import { pickZones } from './zones.ts';

export const PILOT_STATES = ['NC', 'TX', 'WA', 'LA', 'VA'] as const;
export type PilotState = (typeof PILOT_STATES)[number];

export const SMOKE_DECLARER = 'seed_user_21@example.test';
export const SMOKE_FOLLOWER_NIGHT = 'seed_user_22@example.test';
export const SMOKE_FOLLOWER_DAY = 'seed_user_23@example.test';
const SEED_ACTIVITY_USER = 'seed_user_01@example.test';

export type RunAlertsArgs =
  | {
      mode: 'standin';
      baseUrl: string;
      email: string;
      addressStart: number;
      out: string;
      databaseUrl: string | null;
      states: readonly PilotState[];
    }
  | {
      mode: 'seeded';
      databaseUrl: string;
      stackLog: string;
      workDir: string;
      addressStart: number;
      out: string;
      dryRun: boolean;
    };

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SAMPLE_DIR = join(REPO_ROOT, 'packages/db/src/seed/sample-bundle');
const TSX = join(REPO_ROOT, 'node_modules/.bin/tsx');
const WORKER_DIR = join(REPO_ROOT, 'apps/worker');

const STANDIN_FLAGS = new Set([
  '--base-url',
  '--email',
  '--address-start',
  '--out',
  '--database-url',
  '--states',
]);
const SEEDED_FLAGS = new Set([
  '--database-url',
  '--stack-log',
  '--work-dir',
  '--address-start',
  '--out',
  '--dry-run',
]);
const BOOLEAN_FLAGS = new Set(['--dry-run']);
// The seeded mode signs in from address-start to address-start + 4.
const SEEDED_ADDRESSES = 5;

function flagName(arg: string): string {
  return arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : 'an argument that is not a flag';
}

function isInside(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function parseAddressStart(value: string, count: number): number {
  const n = /^[0-9]{1,3}$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1 || n + count - 1 > 254) {
    throw new SmokeArgsError(
      `--address-start must leave room for ${String(count)} addresses up to 254`,
    );
  }
  return n;
}

function parseOut(value: string): string {
  if (!isAbsolute(value) && !value.startsWith('.review-evidence/')) {
    throw new SmokeArgsError('--out must be absolute or start with .review-evidence/');
  }
  return value;
}

/** Parses either mode's command line; each error names the flag and never repeats a value. */
export function parseRunAlertsArgs(argv: readonly string[]): RunAlertsArgs {
  const [mode, ...rest] = argv;
  if (mode !== 'standin' && mode !== 'seeded') {
    throw new SmokeArgsError('the first argument must be standin or seeded');
  }
  const allowed = mode === 'standin' ? STANDIN_FLAGS : SEEDED_FLAGS;
  const values = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i] ?? '';
    if (!allowed.has(arg)) {
      throw new SmokeArgsError(`unknown argument: ${flagName(arg)}`);
    }
    if (values.has(arg)) {
      throw new SmokeArgsError(`${arg} is given twice`);
    }
    if (BOOLEAN_FLAGS.has(arg)) {
      values.set(arg, 'true');
      continue;
    }
    const value = rest[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new SmokeArgsError(`${arg} needs a value`);
    }
    values.set(arg, value);
    i += 1;
  }
  const required = (flag: string): string => {
    const value = values.get(flag);
    if (value === undefined) {
      throw new SmokeArgsError(`${flag} is required`);
    }
    return value;
  };
  if (mode === 'standin') {
    const baseUrl = required('--base-url');
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new SmokeArgsError('--base-url is not a URL');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new SmokeArgsError('--base-url must be an http: or https: URL');
    }
    const email = required('--email');
    if (!REVIEW_ACCOUNT_PATTERN.test(email)) {
      throw new SmokeArgsError('--email must be a review account');
    }
    const databaseUrl = values.get('--database-url') ?? null;
    if (databaseUrl !== null) {
      if (baseUrl !== LOCAL_BASE_URL) {
        throw new SmokeArgsError('--database-url is allowed only with the local stack');
      }
      assertLocalDatabaseUrl(databaseUrl, 'standin');
    }
    const statesText = values.get('--states');
    let states: PilotState[] = [...PILOT_STATES];
    if (statesText !== undefined) {
      const codes = statesText.split(',');
      if (
        !codes.every((code): code is PilotState =>
          (PILOT_STATES as readonly string[]).includes(code),
        )
      ) {
        throw new SmokeArgsError('--states takes only NC, TX, WA, LA and VA');
      }
      states = PILOT_STATES.filter((state) => codes.includes(state));
    }
    return {
      mode,
      baseUrl,
      email,
      addressStart: parseAddressStart(required('--address-start'), 1),
      out: parseOut(required('--out')),
      databaseUrl,
      states,
    };
  }
  const databaseUrl = required('--database-url');
  assertLocalDatabaseUrl(databaseUrl, 'seeded');
  const stackLog = required('--stack-log');
  if (!isAbsolute(stackLog)) {
    throw new SmokeArgsError('--stack-log must be an absolute path');
  }
  const workDir = required('--work-dir');
  if (!isAbsolute(workDir) || isInside(REPO_ROOT, workDir)) {
    throw new SmokeArgsError('--work-dir must be an absolute folder outside the repository');
  }
  return {
    mode,
    databaseUrl,
    stackLog,
    workDir,
    addressStart: parseAddressStart(required('--address-start'), SEEDED_ADDRESSES),
    out: parseOut(required('--out')),
    dryRun: values.has('--dry-run'),
  };
}

/** The names of the checks a run makes, in order. */
export function checkPlan(mode: 'standin' | 'seeded', dryRun: boolean): readonly string[] {
  if (mode === 'standin') {
    return [
      'standin-preconditions',
      'account',
      'offices',
      'declarations',
      'forms',
      'ics',
      'feed',
      'withdraw',
    ];
  }
  return dryRun
    ? [
        'seed-activity',
        'zones',
        'accounts',
        'office-choice',
        'dry-load',
        'dry-send',
        'unsubscribe-probe',
      ]
    : [
        'seed-activity',
        'zones',
        'accounts',
        'office-choice',
        'declare',
        'load',
        'reminder',
        'public-declaration',
        'receipts',
        'deadline-changed',
        'unsubscribe-probe',
      ];
}

// ---------------------------------------------------------------------------------------------------
// The runner

/** A check that could not run because an earlier one did not finish. */
class NotRunError extends Error {
  override readonly name = 'NotRunError';
}

type Recorder = {
  fact(name: string, value: unknown): void;
  fail(message: string): void;
};

type Deps = {
  fetch: typeof fetch;
  env: Readonly<Record<string, string | undefined>>;
  print: (line: string) => void;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
};

type CheckFn = (r: Recorder) => Promise<void>;

function describeError(error: unknown): string {
  if (error instanceof Error && 'issues' in error && Array.isArray(error.issues)) {
    const issues = Array.isArray(error.issues) ? (error.issues as unknown[]) : [];
    const paths = issues
      .map((issue) =>
        typeof issue === 'object' && issue !== null && 'path' in issue && Array.isArray(issue.path)
          ? issue.path.map(String).join('.')
          : '',
      )
      .slice(0, 5)
      .join(', ');
    return `a response does not parse with its schema at ${paths === '' ? 'the root' : paths}`;
  }
  if (
    error instanceof SmokeTransportError ||
    error instanceof SmokePreconditionError ||
    error instanceof NotRunError
  ) {
    return error.message;
  }
  const name =
    error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(error.name)
      ? error.name
      : 'Error';
  return `${name} was thrown`;
}

/** Runs the checks in order; a transport error stops at 4, a precondition at 3, anything else is a failure. */
async function runChecks(
  plan: readonly string[],
  checks: Readonly<Record<string, CheckFn>>,
  results: CheckResult[],
): Promise<0 | 1 | 3 | 4> {
  for (const name of plan) {
    const check = checks[name];
    const result: CheckResult = { name, ok: true, facts: {}, failures: [] };
    results.push(result);
    const recorder: Recorder = {
      fact: (key, value) => {
        result.facts[key] = value;
      },
      fail: (message) => {
        result.failures.push(message);
      },
    };
    try {
      if (check === undefined) {
        throw new NotRunError(`no check named ${name}`);
      }
      await check(recorder);
    } catch (error) {
      result.failures.push(describeError(error));
      result.ok = false;
      if (error instanceof SmokeTransportError) {
        return 4;
      }
      if (error instanceof SmokePreconditionError) {
        return 3;
      }
    }
    result.ok = result.failures.length === 0;
  }
  return results.every((result) => result.ok) ? 0 : 1;
}

function need<T>(value: T | null | undefined, check: string): T {
  if (value === null || value === undefined) {
    throw new NotRunError(`not run: ${check} did not finish`);
  }
  return value;
}

/** Calls `probe` every `everyMs` until `done` holds or `untilMs` (an epoch instant) passes; answers the last value. */
async function pollFor<T>(
  deps: Deps,
  everyMs: number,
  untilMs: number,
  probe: () => Promise<T>,
  done: (value: T) => boolean,
): Promise<{ value: T; done: boolean }> {
  for (;;) {
    const value = await probe();
    if (done(value)) {
      return { value, done: true };
    }
    if (deps.now().getTime() + everyMs > untilMs) {
      return { value, done: false };
    }
    await deps.sleep(everyMs);
  }
}

const MINUTE_MS = 60_000;
const SECOND_MS = 1000;

function isSet<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

function hhmm(time: string | null): string | null {
  return time === null ? null : time.slice(0, 5);
}

/** The dates the calendar should carry for a plan: its track's, else its election's headline columns (L-ics). */
function planDates(plan: RunPlan): {
  opensOn: string | null;
  closesOn: string | null;
  petitionDue: string | null;
  electionDate: string | null;
} {
  const election = plan.election;
  const track = plan.track;
  if (track !== null) {
    return {
      opensOn: track.opensOn,
      closesOn: track.closesOn,
      petitionDue: track.petitionDue,
      electionDate: election?.electionDate ?? null,
    };
  }
  return {
    opensOn: election?.filingOpens ?? null,
    closesOn: election?.filingDeadline?.date ?? null,
    petitionDue: election?.petitionDue ?? null,
    electionDate: election?.electionDate ?? null,
  };
}

const CALENDAR_HEADERS = {
  contentType: 'text/calendar; charset=utf-8',
  cacheControl: 'private, max-age=3600',
  robots: 'noindex',
} as const;

function calendarHeaderFailures(headers: Headers, what: string): string[] {
  const failures: string[] = [];
  if (headers.get('content-type') !== CALENDAR_HEADERS.contentType) {
    failures.push(`${what}: Content-Type differs`);
  }
  if (headers.get('cache-control') !== CALENDAR_HEADERS.cacheControl) {
    failures.push(`${what}: Cache-Control differs`);
  }
  if (headers.get('etag') === null) {
    failures.push(`${what}: no ETag`);
  }
  if (headers.get('x-robots-tag') !== CALENDAR_HEADERS.robots) {
    failures.push(`${what}: X-Robots-Tag differs`);
  }
  return failures;
}

// ---------------------------------------------------------------------------------------------------
// SQL. Every statement is a select, run read-only through psql with its values as variables.

export const SQL = {
  loadedPublishedBundles: `select count(*)::int as n from data_bundles
    where kind = 'full' and status = 'loaded' and version not like 'sample-%'`,
  pilotStatesWithForms: `select count(distinct state)::int as n from forms
    where state in ('NC', 'TX', 'WA', 'LA', 'VA')`,
  openDeclarations: `select count(*)::int as n from declarations d
    where d.user_id = :'uid' and d.ended_at is null`,
  // An office of the state whose selected track for a null line is upcoming (L-ballot-select rule 3).
  nonpartisanOffice: `select o.id as office_id, o.slug, e.id as election_id, t.track, 'null' as line
    from offices o
    join jurisdictions j on j.id = o.jurisdiction_id
    join elections e on e.id = o.next_election_id and e.retired_at is null
    join filing_tracks t on t.election_id = e.id and t.track = 'nonpartisan'
    where o.state = :'st' and o.retired_at is null and o.placeholder = false and coalesce(o.partisan, false) = false
      and t.closes_on >= (now() at time zone coalesce(j.timezone, 'America/New_York'))::date
    order by t.closes_on, o.slug
    limit 1`,
  // A partisan office whose next election's only filing track is nonpartisan, the incumbent and
  // write-in tracks aside (a top-two primary), declared with a null line, which selects that track
  // (D-959).
  topTwoOffice: `select o.id as office_id, o.slug, e.id as election_id, t.track, 'null' as line
    from offices o
    join jurisdictions j on j.id = o.jurisdiction_id
    join elections e on e.id = o.next_election_id and e.retired_at is null
    join filing_tracks t on t.election_id = e.id and t.track = 'nonpartisan'
    where o.state = :'st' and o.retired_at is null and o.placeholder = false and o.partisan = true
      and not exists (select 1 from filing_tracks x
                      where x.election_id = e.id and x.track not in ('nonpartisan', 'incumbent', 'write_in'))
      and t.closes_on >= (now() at time zone coalesce(j.timezone, 'America/New_York'))::date
    order by t.closes_on, o.slug
    limit 1`,
  // A partisan office's earliest upcoming general, on its independent track.
  partisanOffice: `select o.id as office_id, o.slug, e.id as election_id, t.track, 'independent' as line
    from offices o
    join jurisdictions j on j.id = o.jurisdiction_id
    join lateral (
      select e2.id from elections e2
      where e2.office_id = o.id and e2.retired_at is null and e2.kind = 'general'
        and e2.election_date >= (now() at time zone coalesce(j.timezone, 'America/New_York'))::date
      order by e2.election_date, e2.id
      limit 1) e on true
    join filing_tracks t on t.election_id = e.id and t.track = 'independent'
    where o.state = :'st' and o.retired_at is null and o.placeholder = false and o.partisan = true
      and t.closes_on >= (now() at time zone coalesce(j.timezone, 'America/New_York'))::date
    order by t.closes_on, o.slug
    limit 1`,
  trackDates: `select t.opens_on, t.closes_on, to_char(t.closes_time, 'HH24:MI') as closes_time,
      t.petition_due, e.election_date
    from filing_tracks t join elections e on e.id = t.election_id
    where e.id = :'election' and t.track = :'track'`,
  // L-forms-match, in E-FORM-01's order.
  formsForDeclaration: `select f.id, f.sha256
    from declarations d
    join offices o on o.id = d.office_id
    join forms f on f.state = o.state
      and (f.office_type_id is null or f.office_type_id = o.office_type_id)
      and (f.jurisdiction_id is null or f.jurisdiction_id = o.jurisdiction_id)
      and (f.ballot_line is null or f.ballot_line = d.ballot_line)
    where d.id = :'decl'
    order by case f.kind when 'declaration' then 1 when 'petition' then 2
        when 'finance_registration' then 3 else 4 end,
      (f.jurisdiction_id is null), (f.office_type_id is null), f.title, f.id
    limit 50`,
  // An office nobody runs for, whose track for the line below can move to today + 13 in its zone.
  officeChoice: `with c as (
      select o.id as office_id, o.slug, coalesce(o.partisan, false) as partisan,
             coalesce(j.timezone, 'America/New_York') as tz,
             e.id as election_id, e.election_date, t.track, t.source_key, t.opens_on, t.closes_on,
             case when t.track = 'independent' then 'independent' end as line,
             ((now() at time zone coalesce(j.timezone, 'America/New_York'))::date + 13) as target
      from offices o
      join jurisdictions j on j.id = o.jurisdiction_id
      join elections e on e.office_id = o.id and e.retired_at is null
      join filing_tracks t on t.election_id = e.id
      where o.retired_at is null and o.placeholder = false
        and not exists (select 1 from declarations d where d.office_id = o.id and d.ended_at is null)
        and ((coalesce(o.partisan, false) = false and e.id = o.next_election_id and t.track = 'nonpartisan')
          or (o.partisan = true and e.id = o.next_election_id and t.track = 'nonpartisan'
            and not exists (select 1 from filing_tracks x
                            where x.election_id = e.id and x.track not in ('nonpartisan', 'incumbent', 'write_in')))
          or (o.partisan = true and t.track = 'independent' and e.id = (
                select e2.id from elections e2
                where e2.office_id = o.id and e2.retired_at is null and e2.kind = 'general'
                  and e2.election_date >= (now() at time zone coalesce(j.timezone, 'America/New_York'))::date
                order by e2.election_date, e2.id limit 1)))
    )
    select * from c
    where election_date >= target and closes_on is distinct from target
    order by partisan, slug, election_id
    limit 1`,
  deadlineChangedJobs: `select id, state, extract(epoch from start_after - created_on)::float8 as delay
    from pgboss.job
    where name = 'notify.event' and data->>'event' = 'deadline_changed' and data->>'declarationId' = :'decl'`,
  deadlineChangedJobsSince: `select count(*)::int as n from pgboss.job
    where name = 'notify.event' and data->>'event' = 'deadline_changed' and created_on >= :'since'::timestamptz`,
  jobState: `select state from pgboss.job where id = :'job'`,
  // The email.day counters from the day a check started to today (UTC), so a run that crosses
  // 00:00 UTC still counts the sends of both days.
  emailDays: `select coalesce(sum(count), 0)::int as n from usage_counters
    where name = 'email.day' and period between :'day_from'::date and :'day_to'::date`,
  reminderRows: `select id, target, pushed_at, created_at from notifications
    where user_id = :'d' and type = 'deadline_reminder' and dedupe_key like 'deadline:%:filing:%:14'`,
  notificationPushed: `select pushed_at from notifications where id = :'nid'`,
  ticketsForZone: `select pt.id, pt.sent_at from push_tickets pt
    join push_tokens k on k.token = pt.token
    where pt.notification_id = :'nid' and k.user_id = :'uid' and k.timezone = :'zone'`,
  ticketsForUser: `select pt.id, pt.sent_at from push_tickets pt
    join push_tokens k on k.token = pt.token
    where pt.notification_id = :'nid' and k.user_id = :'uid'`,
  receiptsJobs: `select id, state, extract(epoch from start_after - created_on)::float8 as delay,
      data->'ticketRowIds' as ticket_row_ids
    from pgboss.job
    where name = 'notify.push-receipts' and data->'ticketRowIds' ? :'ticket'`,
  quietNotificationPush: `select id from pgboss.job
    where name = 'notify.push' and state = 'created' and data->>'kind' = 'notification'
      and data->>'notificationId' = :'nid' and jsonb_array_length(coalesce(data->'sessionIds', '[]'::jsonb)) > 0
      and abs(extract(epoch from start_after - :'qend'::timestamptz)) <= 2`,
  quietGroupPush: `select id from pgboss.job
    where name = 'notify.push' and state = 'created' and data->>'kind' = 'group'
      and data->>'userId' = :'uid' and data->>'type' = 'public_declaration'
      and abs(extract(epoch from start_after - :'qend'::timestamptz)) <= 2`,
  emailJobs: `select id, state, data->'fields' as fields from pgboss.job
    where name = 'notify.email' and data->>'template' = :'template' and data->>'notificationId' = :'nid'`,
  publicDeclarationRows: `select id, user_id, pushed_at from notifications
    where type = 'public_declaration' and actor_id = :'d' and target->>'office_id' = :'office'
      and user_id in (:'night_follower', :'day_follower')`,
  ticketExists: `select count(*)::int as n from push_tickets where id = :'ticket'`,
  deadlineChangedRow: `select id, pinned, dedupe_key, target, pushed_at from notifications
    where user_id = :'d' and type = 'deadline_changed'`,
  notificationSettings: `select notification_settings from users where id = :'d'`,
} as const;

type Count = { n: number };
type JobRow = { id: string; state: string; delay: number };
type TicketRow = { id: string; sent_at: string };
type ReceiptsJob = { id: string; state: string; delay: number; ticket_row_ids: unknown };

// ---------------------------------------------------------------------------------------------------
// The stack actions

type StackLoadResult = {
  action: 'load-bundle';
  bundleId: string;
  version: string;
  status: 'loaded' | 'rejected' | 'held';
  deadlineNotices: number;
};
type StackSendResult = { action: 'send-job'; queue: 'notify.deadlines'; jobId: string };

const STACK_ACTION_LIMIT_MS = 15 * MINUTE_MS;

/** Runs apps/worker/src/testing/stack-actions.ts and answers its exit code and its last line, parsed. */
function runStackAction(args: readonly string[]): Promise<{ code: number; result: unknown }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(TSX, ['src/testing/stack-actions.ts', ...args], {
      cwd: WORKER_DIR,
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const out: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
    }, STACK_ACTION_LIMIT_MS);
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.on('error', () => {
      clearTimeout(timer);
      reject(new SmokeTransportError('the stack action could not be started'));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const lines = Buffer.concat(out).toString('utf8').trim().split('\n');
      let result: unknown = null;
      try {
        result = JSON.parse(lines[lines.length - 1] ?? 'null');
      } catch {
        result = null;
      }
      resolvePromise({ code: code ?? 1, result });
    });
  });
}

function stackActionFailure(code: number, result: unknown): string {
  const error =
    typeof result === 'object' &&
    result !== null &&
    'error' in result &&
    typeof result.error === 'string'
      ? result.error
      : 'no error line';
  const message =
    typeof result === 'object' &&
    result !== null &&
    'message' in result &&
    typeof result.message === 'string'
      ? result.message
      : '';
  return `the stack action exited ${String(code)} (${error}${message === '' ? '' : `: ${message}`})`;
}

// ---------------------------------------------------------------------------------------------------
// The seeded mode

type Session = { api: Api; token: string };
type OfficeChoice = {
  office_id: string;
  slug: string;
  partisan: boolean;
  tz: string;
  election_id: string;
  election_date: string;
  track: string;
  source_key: string;
  opens_on: string | null;
  closes_on: string | null;
  target: string;
  /** The ballot line declared: null, or `independent` on a partisan office's independent track. */
  line: string | null;
};

async function logLinesAfter(path: string, offset: number): Promise<string[]> {
  const handle = await open(path, 'r');
  try {
    const size = (await handle.stat()).size;
    if (size <= offset) {
      return [];
    }
    const buffer = Buffer.alloc(size - offset);
    await handle.read(buffer, 0, buffer.length, offset);
    return buffer.toString('utf8').split('\n');
  } finally {
    await handle.close();
  }
}

/**
 * The `email.skipped` `no_postal_address` lines among the stack log's lines; with `jobIds`, only
 * those of these `notify.email` jobs (each job's lines carry its `jobId`), so another account's skip
 * is never taken for the declarer's.
 */
export function countEmailSkipped(lines: readonly string[], jobIds?: readonly string[]): number {
  return lines.filter(
    (line) =>
      line.includes('"event":"email.skipped"') &&
      line.includes('"reason":"no_postal_address"') &&
      (jobIds === undefined || jobIds.some((id) => line.includes(`"jobId":"${id}"`))),
  ).length;
}

/** The load of the moved copy, as the checks after it need it. */
export type LoadedCopy = {
  readonly bundleId: string;
  readonly at: Date;
  readonly moved: readonly string[];
  /** The stack log's size before the load: what the load raised can be logged at any time after. */
  readonly logOffset: number;
};

/** The skip lines (`countEmailSkipped`) of `jobIds` the stack logged since the load. */
export async function emailSkippedSinceLoad(
  stackLog: string,
  load: LoadedCopy,
  jobIds: readonly string[],
): Promise<number> {
  return countEmailSkipped(await logLinesAfter(stackLog, load.logOffset), jobIds);
}

/**
 * Whether a calendar file names a ballot line: `party:` anywhere in a property value, or the chosen
 * line as a word of its own in a value with its links left out. Office names such as "Independent
 * School District" are capitalized and links may hold an office slug, so neither counts.
 */
export function icsNamesBallotLine(text: string, line: string | null): boolean {
  for (const unfolded of unfoldIcs(text)) {
    const colon = unfolded.indexOf(':');
    const value = colon === -1 ? '' : unfolded.slice(colon + 1).replace(/https?:\/\/\S+/g, ' ');
    if (value.includes('party:')) {
      return true;
    }
    if (line !== null && new RegExp(`(^|[^a-z_])${line}([^a-z_]|$)`).test(value)) {
      return true;
    }
  }
  return false;
}

function utcToday(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function holdsId(value: unknown, id: string): boolean {
  return Array.isArray(value) && value.includes(id);
}

function seededChecks(
  args: Extract<RunAlertsArgs, { mode: 'seeded' }>,
  deps: Deps,
  secrets: Set<string>,
): { checks: Record<string, CheckFn>; finish(results: CheckResult[]): Promise<void> } {
  const db = args.databaseUrl;
  const query = <T>(sql: string, vars: Readonly<Record<string, string>> = {}): Promise<T[]> =>
    runReadOnlyQuery<T>(db, sql, vars);
  const one = async (sql: string, vars: Readonly<Record<string, string>>): Promise<number> =>
    (await query<Count>(sql, vars))[0]?.n ?? 0;
  const signIn = async (offset: number, email: string): Promise<Session> => {
    const api = createApi(LOCAL_BASE_URL, clientAddress(args.addressStart + offset), deps.fetch);
    const token = await signInSeed(api, email);
    secrets.add(token);
    return { api, token };
  };
  const notifications = async (session: Session): Promise<NotificationsPage> => {
    const answer = await session.api.request<unknown>('GET', '/v1/notifications', {
      token: session.token,
      expect: [200],
    });
    return NotificationsPageSchema.parse(answer.json);
  };

  let zones: { quiet: string; day: string; quietEnd: Date } | null = null;
  let declarer: Session | null = null;
  let users: { d: string; f1: string; f2: string } | null = null;
  let follower: { night: Session; day: Session } | null = null;
  let choice: OfficeChoice | null = null;
  let declarationId: string | null = null;
  let loaded: LoadedCopy | null = null;
  let reminder: { logOffset: number; emailFrom: string; emailDay: number } | null = null;
  const sends: { ticket: string; job: string | null; sentAt: Date }[] = [];

  const stackLogSize = async (): Promise<number> => (await stat(args.stackLog)).size;
  // The sends counted since `from`, the UTC day a check started on.
  const emailSince = async (from: string): Promise<number> =>
    one(SQL.emailDays, { day_from: from, day_to: utcToday(deps.now()) });

  const loadMovedCopy = async (
    r: Recorder,
    c: OfficeChoice,
  ): Promise<(StackLoadResult & { moved: readonly string[] }) | null> => {
    const copy = await copySampleWithMovedTrack({
      sampleDir: SAMPLE_DIR,
      outDir: join(args.workDir, 'smoke-bundle'),
      repoRoot: REPO_ROOT,
      move: { trackSourceKey: c.source_key, closesOn: c.target },
      now: deps.now(),
    });
    r.fact('version', copy.version);
    r.fact('moved', copy.moved);
    const { code, result } = await runStackAction([
      'load-bundle',
      '--database-url',
      db,
      '--manifest',
      copy.manifestPath,
    ]);
    if (code !== 0) {
      r.fail(stackActionFailure(code, result));
      return null;
    }
    const load = result as StackLoadResult;
    r.fact('status', load.status);
    r.fact('deadlineNotices', load.deadlineNotices);
    if (load.status !== 'loaded') {
      r.fail(`the copy ended ${load.status}`);
    }
    return { ...load, version: copy.version, moved: copy.moved };
  };

  const sendDeadlines = async (r: Recorder): Promise<string | null> => {
    const { code, result } = await runStackAction([
      'send-job',
      '--database-url',
      db,
      '--queue',
      'notify.deadlines',
    ]);
    if (code !== 0) {
      r.fail(stackActionFailure(code, result));
      return null;
    }
    const send = result as StackSendResult;
    if (typeof send.jobId !== 'string' || send.jobId === '') {
      r.fail('the send answered no job id');
      return null;
    }
    return send.jobId;
  };

  const receiptsJobFor = async (ticket: string): Promise<ReceiptsJob | null> =>
    (await query<ReceiptsJob>(SQL.receiptsJobs, { ticket }))[0] ?? null;

  const checks: Record<string, CheckFn> = {
    'seed-activity': async (r) => {
      const session = await signIn(3, SEED_ACTIVITY_USER);
      const open = await session.api.request<unknown>('GET', '/v1/me/declarations?status=open', {
        token: session.token,
        expect: [200],
      });
      const page = DeclarationViewPageSchema.parse(open.json);
      r.fact('openDeclarations', page.items.length);
      const d1 = page.items[0];
      if (d1 === undefined) {
        r.fail('seed_user_01 has no open declaration');
        return;
      }
      const detail = await session.api.request<unknown>('GET', `/v1/declarations/${d1.id}`, {
        token: session.token,
        expect: [200],
      });
      const plan = DeclarationDetailSchema.parse(detail.json).plan;
      const closesOn = plan.track?.closesOn ?? plan.election?.filingDeadline?.date ?? null;
      r.fact('closesOn', closesOn);
      const activity = await notifications(session);
      r.fact(
        'pinnedTypes',
        activity.pinned.map((view) => view.type),
      );
      r.fact(
        'itemTypes',
        activity.items.map((view) => view.type),
      );
      if (
        !activity.pinned.some((v) => v.type === 'deadline_changed' && v.declarationId === d1.id)
      ) {
        r.fail('pinned holds no deadline_changed view for the declaration');
      }
      const reminderView = activity.items.find(
        (v) => v.type === 'deadline_reminder' && v.declarationId === d1.id,
      );
      if (reminderView?.type !== 'deadline_reminder') {
        r.fail('items hold no deadline_reminder view for the declaration');
      } else {
        r.fact('reminderDays', reminderView.days);
        if (reminderView.days !== 30) {
          r.fail('the reminder does not say 30 days');
        }
        if (reminderView.closesOn !== closesOn) {
          r.fail('the reminder closing date differs from the plan');
        }
      }
      const publicViews = activity.items.filter((v) => v.type === 'public_declaration').length;
      const noticeViews = activity.items.filter((v) => v.type === 'account_notice').length;
      if (publicViews !== 3) {
        r.fail(`items hold ${String(publicViews)} public_declaration views, not 3`);
      }
      if (noticeViews !== 1) {
        r.fail(`items hold ${String(noticeViews)} account_notice views, not 1`);
      }
      const me = await readMe(session.api, session.token);
      r.fact('unreadNotifications', me.unreadNotifications);
      if (me.unreadNotifications < 1) {
        r.fail('no unread notification');
      }
    },

    zones: (r) => {
      const picked = pickZones(deps.now());
      zones = picked;
      r.fact('quiet', picked.quiet);
      r.fact('day', picked.day);
      r.fact('quietEnd', picked.quietEnd.toISOString());
      return Promise.resolve();
    },

    accounts: async (r) => {
      const z = need(zones, 'zones');
      const d1 = await signIn(0, SMOKE_DECLARER);
      const d2 = await signIn(4, SMOKE_DECLARER);
      const night = await signIn(1, SMOKE_FOLLOWER_NIGHT);
      const day = await signIn(2, SMOKE_FOLLOWER_DAY);
      const ids = {
        d: (await readMe(d1.api, d1.token)).id,
        f1: (await readMe(night.api, night.token)).id,
        f2: (await readMe(day.api, day.token)).id,
      };
      for (const uid of [ids.d, ids.f1, ids.f2]) {
        if ((await one(SQL.openDeclarations, { uid })) !== 0) {
          throw new SmokePreconditionError('account has open declarations');
        }
      }
      const register = async (session: Session, timezone: string): Promise<void> => {
        const token = randomPushToken();
        secrets.add(token);
        await session.api.request('POST', '/v1/me/push-tokens', {
          token: session.token,
          body: { token, timezone },
          expect: [204],
        });
      };
      await register(d1, z.quiet);
      await register(d2, z.day);
      await register(night, z.quiet);
      await register(day, z.day);
      declarer = d1;
      follower = { night, day };
      users = ids;
      r.fact('pushTokens', 4);
      r.fact('sessions', 5);
    },

    'office-choice': async (r) => {
      const row = (await query<OfficeChoice>(SQL.officeChoice))[0];
      if (row === undefined) {
        throw new SmokePreconditionError('no office to move');
      }
      choice = row;
      r.fact('slug', row.slug);
      r.fact('line', row.line);
      r.fact('oldClosesOn', row.closes_on);
      r.fact('target', row.target);
    },

    declare: async (r) => {
      const c = need(choice, 'office-choice');
      const d = need(declarer, 'accounts');
      const f = need(follower, 'accounts');
      for (const session of [f.night, f.day]) {
        await session.api.request('POST', `/v1/offices/${c.office_id}/follow`, {
          token: session.token,
          expect: [200, 201],
        });
      }
      const settings = await d.api.request<unknown>('PATCH', '/v1/me/notification-settings', {
        token: d.token,
        body: { items: [{ type: 'deadline_reminder', email: true }] },
        expect: [200],
      });
      const parsed = NotificationSettingsSchema.parse(settings.json);
      if (parsed.items.find((item) => item.type === 'deadline_reminder')?.email !== true) {
        r.fail('the reminder email setting is not on');
      }
      const run = await d.api.request<unknown>('POST', `/v1/offices/${c.office_id}/run`, {
        token: d.token,
        body: { ballotLine: c.line },
        expect: [201],
      });
      const detail: DeclarationDetail = DeclarationDetailSchema.parse(run.json);
      const plan = detail.plan;
      if (
        plan.election?.id !== c.election_id ||
        plan.track?.track !== c.track ||
        plan.track.closesOn !== c.closes_on
      ) {
        throw new SmokePreconditionError('selection differs');
      }
      declarationId = detail.declaration.id;
      r.fact('followers', 2);
    },

    load: async (r) => {
      const c = need(choice, 'office-choice');
      const decl = need(declarationId, 'declare');
      const logOffset = await stackLogSize();
      const load = await loadMovedCopy(r, c);
      if (load === null) {
        return;
      }
      if (load.deadlineNotices > 1) {
        r.fail('notices for unchanged declarations');
      } else if (load.deadlineNotices !== 1) {
        r.fail('the load raised no deadline notice');
      }
      const jobs = await query<JobRow>(SQL.deadlineChangedJobs, { decl });
      r.fact('noticeJobs', jobs.length);
      const job = jobs[0];
      if (jobs.length !== 1 || job === undefined) {
        r.fail('not exactly one notify.event job for the declaration');
      } else {
        r.fact('noticeDelaySeconds', job.delay);
        if (job.state !== 'created') {
          r.fail('the notify.event job is not waiting');
        }
        if (job.delay < 1795 || job.delay > 1805) {
          r.fail('the notify.event job does not wait 30 minutes');
        }
      }
      const at = deps.now();
      loaded = { bundleId: load.bundleId, at, moved: load.moved, logOffset };
      r.fact('loadedAt', at.toISOString());
    },

    reminder: async (r) => {
      const z = need(zones, 'zones');
      const u = need(users, 'accounts');
      const c = need(choice, 'office-choice');
      const decl = need(declarationId, 'declare');
      const d = need(declarer, 'accounts');
      const reminderFrom = utcToday(deps.now());
      const reminderStart = {
        logOffset: await stackLogSize(),
        emailFrom: reminderFrom,
        emailDay: await emailSince(reminderFrom),
      };
      reminder = reminderStart;
      const jobId = await sendDeadlines(r);
      if (jobId === null) {
        return;
      }
      type Row = { id: string; target: Record<string, unknown>; pushed_at: string | null };
      const found = await pollFor(
        deps,
        5 * SECOND_MS,
        deps.now().getTime() + 5 * MINUTE_MS,
        async () => {
          const rows = await query<Row>(SQL.reminderRows, { d: u.d });
          return rows.length === 1 ? (rows[0] ?? null) : null;
        },
        (row) => row !== null,
      );
      const reminderRow = found.value;
      if (reminderRow === null) {
        r.fail('no single 14-day reminder row for the declarer');
        return;
      }
      const nid = reminderRow.id;
      const days = Number(reminderRow.target.days);
      r.fact('days', days);
      if (days !== 13 && days !== 12) {
        r.fail('the reminder does not say 13 or 12 days');
      }
      if (Number(reminderRow.target.threshold) !== 14) {
        r.fail('the reminder threshold is not 14');
      }
      if (reminderRow.target.closes_on !== c.target) {
        r.fail('the reminder closing date is not the moved date');
      }
      const start = reminderStart;
      const seen = await pollFor(
        deps,
        5 * SECOND_MS,
        deps.now().getTime() + 3 * MINUTE_MS,
        async () => {
          const day = await query<TicketRow>(SQL.ticketsForZone, { nid, uid: u.d, zone: z.day });
          const ticket = day.length === 1 ? (day[0] ?? null) : null;
          const emails = await query<JobRow>(SQL.emailJobs, { template: 'deadline_reminder', nid });
          return {
            ticket,
            receiptsJob: ticket === null ? null : await receiptsJobFor(ticket.id),
            pushed: isSet(
              (await query<{ pushed_at: string | null }>(SQL.notificationPushed, { nid }))[0]
                ?.pushed_at,
            ),
            quietJob:
              (
                await query<{ id: string }>(SQL.quietNotificationPush, {
                  nid,
                  qend: z.quietEnd.toISOString(),
                })
              ).length === 1,
            quietTickets: (
              await query<TicketRow>(SQL.ticketsForZone, { nid, uid: u.d, zone: z.quiet })
            ).length,
            emailState: emails.length === 1 ? (emails[0]?.state ?? null) : null,
            skipped: countEmailSkipped(
              await logLinesAfter(args.stackLog, start.logOffset),
              emails.map((job) => job.id),
            ),
            emailDelta: (await emailSince(start.emailFrom)) - start.emailDay,
          };
        },
        (s) =>
          s.ticket !== null &&
          s.receiptsJob !== null &&
          s.pushed &&
          s.quietJob &&
          s.quietTickets === 0 &&
          s.emailState === 'completed' &&
          s.skipped > 0,
      );
      const {
        ticket,
        receiptsJob,
        pushed,
        quietJob,
        quietTickets,
        emailState,
        skipped,
        emailDelta,
      } = seen.value;
      if (ticket === null) {
        r.fail('no push ticket for the day device');
      } else {
        sends.push({
          ticket: ticket.id,
          job: receiptsJob?.id ?? null,
          sentAt: new Date(ticket.sent_at),
        });
      }
      if (!pushed) {
        r.fail('pushed_at is not set');
      }
      if (receiptsJob === null) {
        r.fail('no receipts job holds the day ticket');
      } else {
        r.fact('receiptsDelaySeconds', receiptsJob.delay);
        if (receiptsJob.state !== 'created') {
          r.fail('the receipts job is not waiting');
        }
        if (receiptsJob.delay < 1195 || receiptsJob.delay > 1205) {
          r.fail('the receipts job does not wait 20 minutes');
        }
      }
      r.fact('quietDeferredTo', quietJob ? z.quietEnd.toISOString() : null);
      if (!quietJob) {
        r.fail('no notify.push job deferred to the quiet end for the quiet device');
      }
      if (quietTickets !== 0) {
        r.fail('the quiet device has a push ticket');
      }
      r.fact('emailJobState', emailState);
      if (emailState !== 'completed') {
        r.fail('the reminder email job did not complete');
      }
      if (skipped === 0) {
        r.fail('no email.skipped no_postal_address line in the stack log');
      }
      if (emailDelta !== 0) {
        r.fail('the email.day counter moved');
      }
      const activity = await notifications(d);
      const view = activity.items.find(
        (v) => v.type === 'deadline_reminder' && v.declarationId === decl,
      );
      if (view?.type !== 'deadline_reminder') {
        r.fail('Activity holds no reminder for the declaration');
      } else if ((view.days !== 13 && view.days !== 12) || view.closesOn !== c.target) {
        r.fail('the Activity reminder differs');
      }
    },

    'public-declaration': async (r) => {
      const z = need(zones, 'zones');
      const u = need(users, 'accounts');
      const c = need(choice, 'office-choice');
      const decl = need(declarationId, 'declare');
      const d = need(declarer, 'accounts');
      const f = need(follower, 'accounts');
      const patch = await d.api.request<unknown>('PATCH', `/v1/declarations/${decl}`, {
        token: d.token,
        body: { isPublic: true },
        expect: [200],
      });
      if (DeclarationDetailSchema.parse(patch.json).declaration.announcedAt === null) {
        r.fail('announcedAt is not set');
      }
      type Row = { id: string; user_id: string; pushed_at: string | null };
      const seen = await pollFor(
        deps,
        5 * SECOND_MS,
        deps.now().getTime() + 3 * MINUTE_MS,
        async () => {
          const rows = await query<Row>(SQL.publicDeclarationRows, {
            d: u.d,
            office: c.office_id,
            night_follower: u.f1,
            day_follower: u.f2,
          });
          const f2Row = rows.find((row) => row.user_id === u.f2);
          const tickets =
            f2Row === undefined
              ? []
              : await query<TicketRow>(SQL.ticketsForUser, { nid: f2Row.id, uid: u.f2 });
          const ticket = tickets[0] ?? null;
          return {
            f1Row: rows.find((row) => row.user_id === u.f1) ?? null,
            f2Row: f2Row ?? null,
            ticket,
            receiptsJob: ticket === null ? null : await receiptsJobFor(ticket.id),
            f1Job:
              (
                await query<{ id: string }>(SQL.quietGroupPush, {
                  uid: u.f1,
                  qend: z.quietEnd.toISOString(),
                })
              ).length === 1,
          };
        },
        (s) =>
          isSet(s.f2Row?.pushed_at) &&
          s.ticket !== null &&
          s.receiptsJob !== null &&
          s.f1Row !== null &&
          s.f1Row.pushed_at === null &&
          s.f1Job,
      );
      const { f1Row, f2Row, ticket, receiptsJob, f1Job } = seen.value;
      if (f2Row === null) {
        r.fail('no public_declaration row for the day follower');
      } else if (f2Row.pushed_at === null) {
        r.fail('the day follower row is not pushed');
      }
      if (ticket === null) {
        r.fail('no push ticket for the day follower');
      } else {
        sends.push({
          ticket: ticket.id,
          job: receiptsJob?.id ?? null,
          sentAt: new Date(ticket.sent_at),
        });
      }
      if (receiptsJob === null) {
        r.fail('no receipts job holds the day follower ticket');
      } else {
        r.fact('receiptsDelaySeconds', receiptsJob.delay);
        if (
          receiptsJob.state !== 'created' ||
          receiptsJob.delay < 1195 ||
          receiptsJob.delay > 1205
        ) {
          r.fail('the receipts job is not waiting 20 minutes');
        }
      }
      if (f1Row === null) {
        r.fail('no public_declaration row for the night follower');
      } else if (f1Row.pushed_at !== null) {
        r.fail('the night follower row was pushed in quiet hours');
      }
      r.fact('nightGroupDeferredTo', f1Job ? z.quietEnd.toISOString() : null);
      if (!f1Job) {
        r.fail('no group push deferred to the quiet end for the night follower');
      }
      const activity = await notifications(f.day);
      const view = activity.items.find(
        (v) => v.type === 'public_declaration' && v.office.id === c.office_id,
      );
      if (view === undefined) {
        r.fail('the day follower Activity holds no public_declaration view for the office');
      } else if (view.actors[0]?.id !== u.d) {
        r.fail('the view first actor is not the declarer');
      }
    },

    receipts: async (r) => {
      if (sends.length === 0) {
        throw new NotRunError('not run: no push was sent');
      }
      const latest = Math.max(...sends.map((send) => send.sentAt.getTime()));
      const gone = new Map<string, number>();
      await pollFor(
        deps,
        30 * SECOND_MS,
        latest + 25 * MINUTE_MS,
        async () => {
          for (const send of sends) {
            if (
              !gone.has(send.ticket) &&
              (await one(SQL.ticketExists, { ticket: send.ticket })) === 0
            ) {
              gone.set(
                send.ticket,
                Math.round((deps.now().getTime() - send.sentAt.getTime()) / SECOND_MS),
              );
            }
          }
          return gone.size;
        },
        (size) => size === sends.length,
      );
      r.fact(
        'secondsToDeletion',
        sends.map((send) => gone.get(send.ticket) ?? null),
      );
      for (const send of sends) {
        if (!gone.has(send.ticket)) {
          r.fail('a push ticket row is still there');
        }
        if (send.job === null) {
          r.fail('a send had no receipts job');
          continue;
        }
        const state = (await query<{ state: string }>(SQL.jobState, { job: send.job }))[0]?.state;
        if (state !== 'completed') {
          r.fail('a receipts job did not complete');
        }
      }
    },

    'deadline-changed': async (r) => {
      const z = need(zones, 'zones');
      const u = need(users, 'accounts');
      const c = need(choice, 'office-choice');
      const decl = need(declarationId, 'declare');
      const d = need(declarer, 'accounts');
      const load = need(loaded, 'load');
      const emailFrom = utcToday(deps.now());
      const emailDayStart = await emailSince(emailFrom);
      type Row = {
        id: string;
        pinned: boolean;
        dedupe_key: string;
        target: Record<string, unknown>;
        pushed_at: string | null;
      };
      type EmailJob = { id: string; state: string; fields: unknown };
      const found = await pollFor(
        deps,
        30 * SECOND_MS,
        load.at.getTime() + 40 * MINUTE_MS,
        async () => (await query<Row>(SQL.deadlineChangedRow, { d: u.d }))[0] ?? null,
        (row) => row !== null,
      );
      const changed = found.value;
      if (changed === null) {
        r.fail('no deadline_changed row for the declarer');
        return;
      }
      const nid = changed.id;
      const fields: unknown[] = Array.isArray(changed.target.fields) ? changed.target.fields : [];
      r.fact('changedFields', fields);
      if (!changed.pinned) {
        r.fail('the deadline_changed row is not pinned');
      }
      if (changed.dedupe_key !== `deadline_changed:${decl}:${load.bundleId}`) {
        r.fail('the deadline_changed dedupe key differs');
      }
      for (const field of load.moved) {
        if (!fields.includes(field)) {
          r.fail(`the changed fields lack ${field}`);
        }
      }
      const seen = await pollFor(
        deps,
        5 * SECOND_MS,
        deps.now().getTime() + 3 * MINUTE_MS,
        async () => {
          const quiet = await query<TicketRow>(SQL.ticketsForZone, {
            nid,
            uid: u.d,
            zone: z.quiet,
          });
          const day = await query<TicketRow>(SQL.ticketsForZone, { nid, uid: u.d, zone: z.day });
          const first = quiet[0] ?? day[0];
          const emails = await query<EmailJob>(SQL.emailJobs, {
            template: 'deadline_changed',
            nid,
          });
          return {
            quiet,
            day,
            receiptsJob: first === undefined ? null : await receiptsJobFor(first.id),
            pushed: isSet(
              (await query<{ pushed_at: string | null }>(SQL.notificationPushed, { nid }))[0]
                ?.pushed_at,
            ),
            email: emails.length === 1 ? (emails[0] ?? null) : null,
            skipped: await emailSkippedSinceLoad(
              args.stackLog,
              load,
              emails.map((job) => job.id),
            ),
          };
        },
        (s) =>
          s.quiet.length === 1 &&
          s.day.length === 1 &&
          s.receiptsJob !== null &&
          s.pushed &&
          s.email?.state === 'completed' &&
          s.skipped > 0,
      );
      const { quiet, day, receiptsJob: job, pushed, email: emailJob, skipped } = seen.value;
      r.fact('ticketsQuiet', quiet.length);
      r.fact('ticketsDay', day.length);
      if (quiet.length !== 1 || day.length !== 1) {
        r.fail('not one push ticket for each of the declarer devices');
      }
      if (!pushed) {
        r.fail('pushed_at is not set');
      }
      const quietId = quiet[0]?.id;
      const dayId = day[0]?.id;
      if (
        job === null ||
        job.state !== 'created' ||
        quietId === undefined ||
        dayId === undefined ||
        !holdsId(job.ticket_row_ids, quietId) ||
        !holdsId(job.ticket_row_ids, dayId)
      ) {
        r.fail('no waiting receipts job holds both tickets');
      }
      r.fact('emailJobState', emailJob?.state ?? null);
      if (emailJob === null || emailJob.state !== 'completed') {
        r.fail('the deadline_changed email job did not complete');
      } else if (!Array.isArray(emailJob.fields) || !emailJob.fields.includes('closes_on')) {
        r.fail('the email job fields lack closes_on');
      }
      if (skipped === 0) {
        r.fail('no new email.skipped no_postal_address line in the stack log');
      }
      if ((await emailSince(emailFrom)) !== emailDayStart) {
        r.fail('the email.day counter moved');
      }
      const activity = await notifications(d);
      const pinned = activity.pinned[0];
      if (
        pinned?.type !== 'deadline_changed' ||
        pinned.declarationId !== decl ||
        !pinned.changedFields.includes('closes_on')
      ) {
        r.fail('pinned does not open with the changed deadline');
      }
      const detail = await d.api.request<unknown>('GET', `/v1/declarations/${decl}`, {
        token: d.token,
        expect: [200],
      });
      if (DeclarationDetailSchema.parse(detail.json).plan.track?.closesOn !== c.target) {
        r.fail('the run plan does not show the moved date');
      }
    },

    'dry-load': async (r) => {
      const c = need(choice, 'office-choice');
      const since = deps.now().toISOString();
      r.fact('slug', c.slug);
      r.fact('oldClosesOn', c.closes_on);
      r.fact('target', c.target);
      const load = await loadMovedCopy(r, c);
      if (load === null) {
        return;
      }
      if (load.deadlineNotices !== 0) {
        r.fail('notices for unchanged declarations');
      }
      const jobs = await one(SQL.deadlineChangedJobsSince, { since });
      r.fact('noticeJobs', jobs);
      if (jobs !== 0) {
        r.fail('a deadline_changed event was sent');
      }
    },

    'dry-send': async (r) => {
      const started = deps.now().getTime();
      const jobId = await sendDeadlines(r);
      if (jobId === null) {
        return;
      }
      const polled = await pollFor(
        deps,
        5 * SECOND_MS,
        started + 2 * MINUTE_MS,
        async () =>
          (await query<{ state: string }>(SQL.jobState, { job: jobId }))[0]?.state ?? null,
        (state) => state === 'completed',
      );
      r.fact('jobState', polled.value);
      if (!polled.done) {
        r.fail('the notify.deadlines job did not complete in 2 minutes');
        return;
      }
      r.fact('secondsToCompletion', Math.round((deps.now().getTime() - started) / SECOND_MS));
    },

    'unsubscribe-probe': async (r) => {
      const u = need(users, 'accounts');
      const forged = randomBytes(32).toString('base64url');
      secrets.add(forged);
      const api = createApi(LOCAL_BASE_URL, clientAddress(args.addressStart), deps.fetch);
      type SettingsRow = { notification_settings: unknown };
      const before = await query<SettingsRow>(SQL.notificationSettings, { d: u.d });
      const page = await api.request<unknown>('GET', `/unsubscribe?token=${forged}`, {
        noClientHeader: true,
        expect: [200],
      });
      if (page.text.includes('<form')) {
        r.fail('the page of a forged token holds a form');
      }
      const invalid = escapeHtml(createI18n().t('common:legalPages.unsubscribeInvalid'));
      if (!page.text.includes(invalid)) {
        r.fail('the page of a forged token does not say the link no longer works');
      }
      await api.request('POST', `/unsubscribe?token=${forged}`, {
        noClientHeader: true,
        expect: [400],
      });
      const after = await query<SettingsRow>(SQL.notificationSettings, { d: u.d });
      const same = JSON.stringify(before) === JSON.stringify(after);
      r.fact('settingsUnchanged', same);
      if (!same) {
        r.fail('the declarer settings changed');
      }
    },
  };

  return {
    checks,
    // The two end-of-run facts of the reminder check (6.7).
    async finish(results) {
      const check = results.find((result) => result.name === 'reminder');
      if (check === undefined || reminder === null) {
        return;
      }
      check.facts.emailSkippedNoPostalAddress = countEmailSkipped(
        await logLinesAfter(args.stackLog, reminder.logOffset),
      );
      check.facts.emailDayDelta = (await emailSince(reminder.emailFrom)) - reminder.emailDay;
    },
  };
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// ---------------------------------------------------------------------------------------------------
// The standin mode

type ChosenOffice = {
  officeId: string;
  slug: string;
  electionId: string | null;
  track: string | null;
  line: string | null;
};
type Declared = {
  state: PilotState;
  office: ChosenOffice;
  declarationId: string;
  dates: {
    opensOn: string | null;
    closesOn: string | null;
    petitionDue: string | null;
    electionDate: string | null;
  };
  uids: string[];
};

function standinChecks(
  args: Extract<RunAlertsArgs, { mode: 'standin' }>,
  deps: Deps,
  secrets: Set<string>,
  context: { code: string; environment: 'local' | 'staging'; uidHost: string },
): Record<string, CheckFn> {
  const db = args.databaseUrl;
  const local = context.environment === 'local';
  const api = createApi(args.baseUrl, clientAddress(args.addressStart), deps.fetch);
  const query = <T>(sql: string, vars: Readonly<Record<string, string>> = {}): Promise<T[]> =>
    runReadOnlyQuery<T>(need(db, 'a database URL'), sql, vars);
  const one = async (sql: string, vars: Readonly<Record<string, string>> = {}): Promise<number> =>
    (await query<Count>(sql, vars))[0]?.n ?? 0;

  let token: string | null = null;
  let userId: string | null = null;
  const chosen = new Map<PilotState, ChosenOffice>();
  const declared: Declared[] = [];

  const chooseFromList = async (state: PilotState, t: string): Promise<ChosenOffice | null> => {
    const answer = await api.request<unknown>(
      'GET',
      `/v1/offices?scope=state&state=${state}&sort=deadline&limit=50`,
      { token: t, expect: [200] },
    );
    const page = OfficeListPageSchema.parse(answer.json);
    const office = page.items.find(
      (item) => item.filingStatus !== 'closed' && item.filingStatus !== 'no_election',
    );
    if (office === undefined) {
      return null;
    }
    return {
      officeId: office.id,
      slug: office.slug,
      electionId: office.nextElection?.id ?? null,
      track: null,
      line: office.partisan === true ? 'independent' : null,
    };
  };

  return {
    'standin-preconditions': async (r) => {
      if (db === null) {
        r.fact('database', 'not given');
        return;
      }
      const bundles = await one(SQL.loadedPublishedBundles);
      const states = await one(SQL.pilotStatesWithForms);
      r.fact('loadedPublishedBundles', bundles);
      r.fact('pilotStatesWithForms', states);
      if (bundles < 1 || states !== 5) {
        throw new SmokePreconditionError(
          'the stand-in holds no loaded bundle of the five pilot states',
        );
      }
    },

    account: async (r) => {
      const t = await signInReview(api, args.email, context.code);
      secrets.add(t);
      const digits = /_(\d{2})@/.exec(args.email)?.[1] ?? '00';
      await onboardIfNeeded(api, t, `smoke_${digits}`);
      const me = await readMe(api, t);
      token = t;
      userId = me.id;
      if (db !== null && (await one(SQL.openDeclarations, { uid: me.id })) !== 0) {
        throw new SmokePreconditionError('account has open declarations');
      }
      r.fact('onboardingStep', me.onboardingStep);
    },

    offices: async (r) => {
      const t = need(token, 'account');
      const none: PilotState[] = [];
      for (const state of args.states) {
        let office: ChosenOffice | null = null;
        if (db !== null) {
          type Row = {
            office_id: string;
            slug: string;
            election_id: string;
            track: string;
            line: string;
          };
          // A top-two office first, so a top-two state declares on a partisan office (D-959).
          const row =
            (await query<Row>(SQL.topTwoOffice, { st: state }))[0] ??
            (await query<Row>(SQL.nonpartisanOffice, { st: state }))[0] ??
            (await query<Row>(SQL.partisanOffice, { st: state }))[0];
          office =
            row === undefined
              ? null
              : {
                  officeId: row.office_id,
                  slug: row.slug,
                  electionId: row.election_id,
                  track: row.track,
                  line: row.line === 'null' ? null : row.line,
                };
        } else {
          office = await chooseFromList(state, t);
        }
        if (office === null) {
          none.push(state);
        } else {
          chosen.set(state, office);
        }
      }
      r.fact(
        'chosen',
        [...chosen.entries()].map(([state, office]) => ({
          state,
          slug: office.slug,
          line: office.line,
        })),
      );
      r.fact('noUpcomingTrack', none);
    },

    declarations: async (r) => {
      const t = need(token, 'account');
      const facts: Record<string, unknown>[] = [];
      for (const [state, office] of chosen) {
        const answer = await api.request<unknown>('POST', `/v1/offices/${office.officeId}/run`, {
          token: t,
          body: { ballotLine: office.line },
          expect: [201],
        });
        const detail = DeclarationDetailSchema.parse(answer.json);
        const plan = detail.plan;
        const fail = (message: string): void => {
          r.fail(`${state}: ${message}`);
        };
        if (detail.declaration.isPublic) {
          fail('the new declaration is public');
        }
        let dates = planDates(plan);
        if (db !== null) {
          if (plan.election?.id !== office.electionId) {
            fail('the plan election is not the chosen one');
          }
          type Row = {
            opens_on: string | null;
            closes_on: string | null;
            closes_time: string | null;
            petition_due: string | null;
            election_date: string;
          };
          const row = (
            await query<Row>(SQL.trackDates, {
              election: office.electionId ?? '',
              track: office.track ?? '',
            })
          )[0];
          if (row === undefined) {
            fail('the chosen track is not in the database');
          } else {
            const track = plan.track;
            if (
              track?.opensOn !== row.opens_on ||
              track.closesOn !== row.closes_on ||
              hhmm(track.closesTime) !== row.closes_time ||
              track.petitionDue !== row.petition_due
            ) {
              fail('the plan track dates differ from the database');
            }
            if (plan.election?.electionDate !== row.election_date) {
              fail('the plan election date differs from the database');
            }
            const closing = plan.steps.filter(
              (step) =>
                step.deadlineSource?.field === 'closes_on' && step.deadline?.date === row.closes_on,
            );
            if (closing.length === 0) {
              fail('no step closes on the track closing date');
            }
            for (const step of closing) {
              if (step.deadline?.time !== row.closes_time) {
                fail('a closing step lacks the closing time');
              }
            }
            for (const step of plan.steps) {
              if (
                isSet(step.deadline?.time) &&
                (step.deadlineSource?.field !== 'closes_on' ||
                  step.deadline.date !== row.closes_on ||
                  step.deadline.time !== row.closes_time)
              ) {
                fail('a step with a time is not the closing step');
              }
            }
            dates = {
              opensOn: row.opens_on,
              closesOn: row.closes_on,
              petitionDue: row.petition_due,
              electionDate: row.election_date,
            };
          }
        }
        declared.push({ state, office, declarationId: detail.declaration.id, dates, uids: [] });
        facts.push({ state, slug: office.slug, line: office.line, ...dates });
      }
      r.fact('declarations', facts);
    },

    forms: async (r) => {
      const t = need(token, 'account');
      const facts: Record<string, unknown>[] = [];
      for (const item of declared) {
        const answer = await api.request<unknown>(
          'GET',
          `/v1/declarations/${item.declarationId}/forms`,
          { token: t, expect: [200] },
        );
        const page = FormViewPageSchema.parse(answer.json);
        const fail = (message: string): void => {
          r.fail(`${item.state}: ${message}`);
        };
        if (page.nextCursor !== null) {
          fail('the forms page has a next cursor');
        }
        if (db !== null) {
          const rows = await query<{ id: string; sha256: string }>(SQL.formsForDeclaration, {
            decl: item.declarationId,
          });
          const want = rows.map((row) => `${row.id}:${row.sha256}`).sort();
          const got = page.items.map((form) => `${form.id}:${form.sha256}`).sort();
          if (JSON.stringify(want) !== JSON.stringify(got)) {
            fail('the forms differ from the database');
          }
        }
        let fillable = 0;
        for (const form of page.items) {
          if (form.status === 'fillable') {
            fillable += 1;
            if (form.fieldMap === null) {
              fail('a fillable form has no field map');
            }
          }
          if (!local) {
            continue;
          }
          assertLocalEndpoint(form.file.url);
          let response: Response;
          try {
            response = await deps.fetch(form.file.url);
          } catch {
            throw new SmokeTransportError('a form file did not answer');
          }
          if (response.status !== 200) {
            fail(`a form file answered ${String(response.status)}`);
            continue;
          }
          if (sha256Hex(new Uint8Array(await response.arrayBuffer())) !== form.sha256) {
            fail('a form file hash differs');
          }
        }
        facts.push({ state: item.state, forms: page.items.length, fillableForms: fillable });
      }
      r.fact('forms', facts);
    },

    ics: async (r) => {
      const t = need(token, 'account');
      const facts: Record<string, unknown>[] = [];
      for (const item of declared) {
        const path = `/v1/declarations/${item.declarationId}/calendar.ics`;
        const fail = (message: string): void => {
          r.fail(`${item.state}: ${message}`);
        };
        const answer = await api.request<unknown>('GET', path, {
          token: t,
          noClientHeader: true,
          expect: [200],
        });
        for (const failure of calendarHeaderFailures(answer.headers, 'the file')) {
          fail(failure);
        }
        const disposition = answer.headers.get('content-disposition') ?? '';
        if (!disposition.includes(`${item.office.slug}.ics`)) {
          fail('Content-Disposition does not name the office file');
        }
        const expected: ExpectedEvent[] = expectedEvents(item.dates);
        const calendar = parseIcs(answer.text);
        for (const failure of compareEvents(
          calendar,
          item.declarationId,
          context.uidHost,
          expected,
        )) {
          fail(failure);
        }
        if (icsNamesBallotLine(answer.text, item.office.line)) {
          fail('the file names the ballot line');
        }
        item.uids = calendar.events.flatMap((event) =>
          event.uid?.startsWith(`${item.declarationId}-`) === true ? [event.uid] : [],
        );
        const etag = answer.headers.get('etag');
        if (etag !== null) {
          await api.request('GET', path, {
            token: t,
            noClientHeader: true,
            headers: { 'If-None-Match': etag },
            expect: [304],
          });
        }
        facts.push({ state: item.state, events: expected.length });
      }
      r.fact('files', facts);
    },

    feed: async (r) => {
      const t = need(token, 'account');
      const status = async (): Promise<boolean> => {
        const answer = await api.request<unknown>('GET', '/v1/me/calendar-token', {
          token: t,
          expect: [200],
        });
        return CalendarTokenStatusSchema.parse(answer.json).enabled;
      };
      const makeLink = async (): Promise<string> => {
        const answer = await api.request<unknown>('POST', '/v1/me/calendar-token', {
          token: t,
          expect: [201],
        });
        const link = CalendarFeedLinkSchema.parse(answer.json);
        secrets.add(link.url);
        secrets.add(link.webcalUrl);
        secrets.add(link.url.slice(link.url.lastIndexOf('/') + 1));
        if (!link.url.startsWith(`${args.baseUrl}/v1/calendar/`)) {
          r.fail('the feed URL is not under the base URL');
        }
        if (!/^[A-Za-z0-9_-]{43}\.ics$/.test(link.url.slice(link.url.lastIndexOf('/') + 1))) {
          r.fail('the feed file is not 43 base64url characters and .ics');
        }
        if (link.webcalUrl !== link.url.replace(/^https?:/, 'webcal:')) {
          r.fail('the webcal URL differs from the feed URL');
        }
        return link.url.slice(args.baseUrl.length);
      };
      const feed = (path: string, expect: number): Promise<{ text: string; headers: Headers }> =>
        api.request<unknown>('GET', path, { noClientHeader: true, expect: [expect] });

      if (await status()) {
        r.fail('the feed is on before it was made');
      }
      const first = await makeLink();
      const answer = await feed(first, 200);
      for (const failure of calendarHeaderFailures(answer.headers, 'the feed')) {
        r.fail(failure);
      }
      if (answer.headers.get('content-disposition') !== null) {
        r.fail('the feed sends Content-Disposition');
      }
      const uids = parseIcs(answer.text)
        .events.map((event) => event.uid ?? '')
        .sort();
      const want = declared.flatMap((item) => item.uids).sort();
      if (JSON.stringify(uids) !== JSON.stringify(want)) {
        r.fail('the feed events are not those of the open declarations');
      }
      if (!(await status())) {
        r.fail('the feed is off after it was made');
      }
      const second = await makeLink();
      await feed(first, 404);
      await feed(second, 200);
      await api.request('DELETE', '/v1/me/calendar-token', { token: t, expect: [204] });
      await feed(second, 404);
      if (await status()) {
        r.fail('the feed is on after it was disabled');
      }
      r.fact('events', uids.length);
      r.fact('rotated', true);
      r.fact('disabled', true);
    },

    withdraw: async (r) => {
      const t = need(token, 'account');
      for (const item of declared) {
        await api.request('DELETE', `/v1/declarations/${item.declarationId}`, {
          token: t,
          expect: [204],
        });
      }
      const open = await api.request<unknown>('GET', '/v1/me/declarations?status=open', {
        token: t,
        expect: [200],
      });
      const left = DeclarationViewPageSchema.parse(open.json).items.length;
      r.fact('withdrawn', declared.length);
      if (left !== 0) {
        r.fail('an open declaration is left');
      }
      if (
        db !== null &&
        (await one(SQL.openDeclarations, { uid: need(userId, 'account') })) !== 0
      ) {
        r.fail('the database holds an open declaration');
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------------
// main

function gitSha(): Promise<string> {
  return new Promise((resolvePromise) => {
    const child = spawn('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const out: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.on('error', () => {
      resolvePromise('unknown');
    });
    child.on('close', (code) => {
      const sha = Buffer.concat(out).toString('utf8').trim();
      resolvePromise(code === 0 && /^[0-9a-f]{40}$/.test(sha) ? sha : 'unknown');
    });
  });
}

const EXIT_ARGS = 2;
const EXIT_PRECONDITION = 3;
const EXIT_TRANSPORT = 4;

/** CLI: see the exit codes at the top of this file. */
export async function main(argv: readonly string[], deps: Deps): Promise<number> {
  let args: RunAlertsArgs;
  let environment: 'local' | 'staging' = 'local';
  let brand: { domain: string | null; stagingHost: string | null };
  try {
    args = parseRunAlertsArgs(argv);
    brand = await readBrand(REPO_ROOT);
    if (args.mode === 'standin') {
      environment = assertAllowedBaseUrl(args.baseUrl, brand.stagingHost);
    }
  } catch (error) {
    if (error instanceof SmokeArgsError) {
      deps.print(`run-alerts: ${error.message}`);
      return EXIT_ARGS;
    }
    throw error;
  }
  const secrets = new Set<string>();
  let checks: Record<string, CheckFn>;
  let finish: (results: CheckResult[]) => Promise<void> = () => Promise.resolve();
  if (args.mode === 'standin') {
    const code = deps.env.PERF_REVIEW_CODE;
    if (code === undefined || code === '') {
      deps.print('run-alerts: PERF_REVIEW_CODE is not set');
      return EXIT_PRECONDITION;
    }
    secrets.add(code);
    checks = standinChecks(args, deps, secrets, {
      code,
      environment,
      uidHost: brand.domain ?? new URL(args.baseUrl).hostname,
    });
  } else {
    const seeded = seededChecks(args, deps, secrets);
    checks = seeded.checks;
    finish = (results) => seeded.finish(results);
  }
  const report: SmokeReport = {
    tool: 'run-alerts',
    mode: args.mode,
    dryRun: args.mode === 'seeded' && args.dryRun,
    startedAt: deps.now().toISOString(),
    gitSha: await gitSha(),
    environment,
    checks: [],
  };
  let code = await runChecks(checkPlan(args.mode, report.dryRun), checks, report.checks);
  try {
    await finish(report.checks);
  } catch (error) {
    deps.print(`run-alerts: the end-of-run facts could not be read (${describeError(error)})`);
    code = code === 0 ? 1 : code;
  }
  const text = formatReport(report, [...secrets]);
  await mkdir(dirname(resolve(args.out)), { recursive: true });
  await writeFile(resolve(args.out), `${text}\n`, 'utf8');
  deps.print(text);
  return code;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  try {
    process.exitCode = await main(process.argv.slice(2), {
      fetch: globalThis.fetch,
      env: process.env,
      print: (line) => {
        process.stdout.write(`${line}\n`);
      },
      now: () => new Date(),
      sleep: (ms) =>
        new Promise((resolvePromise) => {
          setTimeout(resolvePromise, ms);
        }),
    });
  } catch (error) {
    process.stdout.write(`run-alerts: ${describeError(error)}\n`);
    process.exitCode = EXIT_TRANSPORT;
  }
}
