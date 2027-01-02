// The built stack on port 8080, from the production web export and service bundles:
//   tsx scripts/e2e-stack.ts [--up] [--build] [--stand-in]
// Without --stand-in it is the seeded end-to-end stack on citizenrun_e2e, which it drops and
// seeds at every start; with --stand-in it is the local stand-in for staging on
// citizenrun_standin, which it creates once and never drops, truncates or seeds (D-559, TC-55),
// and SIGUSR2 restarts its API process alone.
// Importing this file starts nothing.
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { existsSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { loadKeyRing, signToken } from '@citizenrun/shared/crypto';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { z } from 'zod';
import { STORE_FORWARD_PORT, storeOrigin } from '../apps/mobile/e2e/store-origin.ts';
import { mapEnvFor, startMapFixtureServer } from './e2e-map-server.ts';
import { fetchModels } from './fetch-models.ts';
import type { MapFixtureServer } from './e2e-map-server.ts';
import {
  CLEAR_SIGN_IN_LIMITS_SQL,
  SIGN_IN_LIMITS_PORT,
  startSignInLimitsServer,
} from './e2e-sign-in-limits.ts';
import type { SignInLimitsServer } from './e2e-sign-in-limits.ts';
import {
  SCORE_QUEUES,
  STACK_WAIT_LIMIT_MS,
  STACK_WAIT_QUEUES,
  stackWaitAction,
  stackWaitReason,
} from './e2e-stack-wait.ts';
import type { StackWaitInput } from './e2e-stack-wait.ts';
import { startStoreForward } from './e2e-store-forward.ts';
import type { StoreForward } from './e2e-store-forward.ts';
import { mediaCorsRules } from './lib/cors.ts';
import { run } from './lib/exec.ts';
import { repoRoot } from './lib/repo-root.ts';

export type StackMode = 'seeded' | 'standIn';
export type StackArgs = { up: boolean; build: boolean; mode: StackMode };
type Role = 'api' | 'worker';
type Env = Readonly<Record<string, string | undefined>>;

const USAGE = 'usage: tsx scripts/e2e-stack.ts [--up] [--build] [--stand-in]';

/** The stack's one origin; the seeded stack and the stand-in both use it, one at a time. */
const ORIGIN = 'http://localhost:8080';
const READY_URL = `${ORIGIN}/readyz`;
const READY_POLL_MS = 500;
const READY_LIMIT_MS = 120_000;
const NOT_READY_MESSAGE = 'e2e-stack: /readyz did not answer 200 within 120 seconds';
/** How long a restarted API process may drain before it is killed. */
const API_STOP_LIMIT_MS = 45_000;
/** How often the seeded stack reads the queues and the tile versions while it waits. */
const STACK_WAIT_POLL_MS = 1_000;
/** The fixture base map's port and folder (TEST-e2e-map-fixtures). */
const MAP_FIXTURE_PORT = 8090;
const MAP_FIXTURE_ROOT = 'apps/mobile/e2e/fixtures/map';

/** The compose stack's Postgres and object store, as the integration harness defaults to them. */
const DEFAULT_SERVER_URL = 'postgres://citizenrun:citizenrun@localhost:5432/postgres';
const DEFAULT_STORE_ENDPOINT = 'http://localhost:8333';
/** Hosts the stack may reach its Postgres and store on: this machine or a compose network. */
const LOCAL_DATABASE_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  'postgres',
  'host.docker.internal',
]);
const LOCAL_STORE_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  'seaweedfs',
  'host.docker.internal',
]);
/** The compose store's public development constants. */
const STORE = { region: 'us-east-1', accessKeyId: 'osdev', secretAccessKey: 'osdev-secret-key' };
/** The local APP_SECRET of the .env.example files, a public constant the API and worker share. */
const LOCAL_APP_SECRET = '0'.repeat(64);

/** The server's part of the key to private chats in a browser: a public constant that protects nothing. */
const LOCAL_CHAT_STORE_KEYS = `1:${Buffer.alloc(32).toString('base64')}`;

/** The only variables of the calling shell a child receives; no owner value is among them. */
const PASSED_THROUGH = ['PATH', 'HOME', 'TMPDIR', 'TZ', 'LANG', 'NODE_OPTIONS'] as const;
/** The worker's media tool paths, taken from the shell only when set (a Mac's Homebrew binaries). */
const WORKER_PASSED_THROUGH = ['FFMPEG_PATH', 'FFPROBE_PATH'] as const;

/** Where the seeded stack writes the facts journeys read (TC-33); git-ignored. */
const SEED_FACTS_FILE = 'apps/mobile/e2e/.stack/seed-facts.json';

/**
 * The seed facts of one statement each: each key's value is the one JSON value its statement
 * returns on the seeded database, read after the seed (TC-33). The facts below are read by
 * `readSeedFacts` instead, because two of them take the first one's district.
 */
export const SEED_FACTS: readonly { key: string; sql: string }[] = [
  {
    // The slug of the person seed_user_09's approved claim names (seed step 080-candidates); null
    // in that step's no-candidacy form.
    key: 'claimedPerson',
    sql: `
      select to_json(p.slug)
      from claims c
      join people p on p.id = c.person_id
      join users u on u.id = c.user_id
      where u.handle = 'seed_user_09' and c.status = 'approved'
      limit 1`,
  },
  {
    // The first person, by slug, created from filings, unclaimed, current and listed, with at
    // least one candidacy; null when none.
    key: 'unclaimedPerson',
    sql: `
      select to_json(p.slug)
      from people p
      where p.claimed_by is null and p.origin ->> 'created_by' = 'filing'
        and p.roster_only = false and p.retired_at is null and p.merged_into is null
        and exists (select 1 from candidacies c where c.person_id = p.id)
      order by p.slug limit 1`,
  },
  {
    // The first Durham County office, by slug, that offers a party line and an independent line
    // (L-ballot-select rule 1): an upcoming party primary with a party_primary track and an
    // upcoming general with an independent track; null when none.
    key: 'partisanOffice',
    sql: `
      select to_json(o.slug)
      from offices o
      join districts d on d.id = o.district_id
      join districts dc on dc.source_key = 'tiger:county:37063' and dc.retired_at is null
      where d.label_point is not null and st_covers(dc.geom, d.label_point)
        and o.retired_at is null and o.placeholder = false and o.partisan = true
        and exists (select 1 from elections e join filing_tracks t on t.election_id = e.id
                    where e.office_id = o.id and e.retired_at is null and e.kind = 'primary'
                      and e.party is not null and e.election_date >= current_date
                      and t.track = 'party_primary')
        and exists (select 1 from elections e join filing_tracks t on t.election_id = e.id
                    where e.office_id = o.id and e.retired_at is null and e.kind = 'general'
                      and e.election_date >= current_date and t.track = 'independent')
      order by o.slug limit 1`,
  },
  {
    // The sample's first fillable form with a field map, North Carolina's first, and the first
    // office by slug it applies to (L-forms-match) with an election today or later, on no ballot
    // line or the independent line of a partisan office; null when none.
    key: 'fillableFormOffice',
    sql: `
      select json_build_object('slug', o.slug, 'ballotLine', f.ballot_line, 'state', f.state,
                               'formId', f.id)
      from forms f
      join offices o on o.state = f.state
        and (f.office_type_id is null or o.office_type_id = f.office_type_id)
        and (f.jurisdiction_id is null or o.jurisdiction_id = f.jurisdiction_id)
      where f.status = 'fillable' and f.field_map is not null
        and o.retired_at is null and o.placeholder = false
        and exists (select 1 from elections e
                    where e.office_id = o.id and e.retired_at is null
                      and e.election_date >= current_date)
        and (f.ballot_line is null or (f.ballot_line = 'independent' and o.partisan = true))
      order by (f.state <> 'NC'), (f.ballot_line is not null), f.source_key, o.slug
      limit 1`,
  },
  {
    // One public officeholder with a single current seat and a drawable district. The office
    // chosen for the filing deadline journey can have no known holder.
    key: 'districtHolder',
    sql: `
      select json_build_object('person', p.slug, 'office', o.slug)
      from people p
      join officeholders oh on oh.person_id = p.id and oh.until is null
      join offices o on o.id = oh.office_id
      join districts d on d.id = o.district_id
      where p.retired_at is null and p.merged_into is null and p.roster_only = false
        and p.claimed_by is null and o.retired_at is null and o.placeholder = false
        and d.retired_at is null and d.outline_svg is not null and d.outline_bbox is not null
        and not exists (select 1 from officeholders other
                        where other.person_id = p.id and other.until is null and other.office_id <> o.id)
      order by p.slug, o.slug limit 1`,
  },
  {
    // Every unclaimed, current, listed person with a covered federal money period, as
    // `[{ id, slug }]` by slug; [] when none (TC-33).
    key: 'fundingPeople',
    sql: `
      select coalesce(json_agg(json_build_object('id', p.id, 'slug', p.slug) order by p.slug),
                      '[]'::json)
      from people p
      where p.claimed_by is null and p.retired_at is null and p.merged_into is null
        and p.roster_only = false
        and exists (select 1 from money_person_cycles m
                    where m.person_id = p.id and m.scope = 'federal' and m.coverage = 'covered')`,
  },
  {
    // The House or Senate office that lists the most people with a covered federal money period
    // among its current officeholders and the people of its candidacies in elections today or
    // later, ties by slug; null when none.
    key: 'fundingOffice',
    sql: `
      with listed as (
        select o.slug, oh.person_id from offices o
          join officeholders oh on oh.office_id = o.id and oh.until is null
          where o.office_type_id in ('us-house', 'us-senate')
        union
        select o.slug, c.person_id from offices o
          join elections e on e.office_id = o.id and e.election_date >= current_date
          join candidacies c on c.election_id = e.id
          where o.office_type_id in ('us-house', 'us-senate')
      )
      select to_json(l.slug) from listed l
      where exists (select 1 from money_person_cycles m
                    where m.person_id = l.person_id and m.scope = 'federal'
                      and m.coverage = 'covered')
      group by l.slug order by count(distinct l.person_id) desc, l.slug limit 1`,
  },
  {
    // The target keys of the money rows the seed holds or corrects (its own report's hold and its
    // override), sorted bytewise; [] when none. A journey never picks one of these rows.
    key: 'fundingExcludedKeys',
    sql: `
      select coalesce(json_agg(k.target_key order by k.target_key collate "C"), '[]'::json)
      from (
        select target_key from record_holds
          where target_type = 'money_row' and status = 'active'
        union all
        select target_key from record_overrides
          where target_type = 'money_row' and status = 'active'
      ) k`,
  },
  {
    // The first person, by the body's sort then slug, who is a current complete member with votes
    // cast of a shown `directed` body outside WA and has a `votes` claim, as
    // `{ id, slug, scope, bodyKey }`; null when none (TC-33).
    key: 'recordDirected',
    sql: `
      select json_build_object('id', p.id, 'slug', p.slug, 'scope', b.scope,
                               'bodyKey', b.source_key)
      from record_body_members m
      join record_bodies b on b.id = m.body_id
      join people p on p.id = m.person_id
      where m.is_current and m.complete and m.votes_cast > 0
        and b.stage = 'directed' and b.coverage = 'votes' and b.retired_at is null
        and b.scope <> 'WA'
        and p.retired_at is null and p.merged_into is null and p.roster_only = false
        and exists (select 1 from position_claims c where c.person_id = p.id and c.kind = 'votes')
      order by b.sort, p.slug limit 1`,
  },
  {
    // The same for a WA body that is `listed` or `directed`, with no claim condition, as
    // `{ id, slug }`; null when none (TC-33).
    key: 'recordListed',
    sql: `
      select json_build_object('id', p.id, 'slug', p.slug)
      from record_body_members m
      join record_bodies b on b.id = m.body_id
      join people p on p.id = m.person_id
      where m.is_current and m.complete and m.votes_cast > 0
        and b.stage in ('listed', 'directed') and b.coverage = 'votes' and b.retired_at is null
        and b.scope = 'WA'
        and p.retired_at is null and p.merged_into is null and p.roster_only = false
      order by b.sort, p.slug limit 1`,
  },
  {
    // Every current complete member with votes cast of a body that is not off and has votes, as
    // `[{ id, slug, bodyKey }]` by the body's sort then slug, at most 200; [] when none (TC-33).
    key: 'recordPeople',
    sql: `
      select coalesce(json_agg(json_build_object('id', q.id, 'slug', q.slug, 'bodyKey', q.body_key)
                               order by q.sort, q.slug), '[]'::json)
      from (
        select p.id, p.slug, b.source_key as body_key, b.sort
        from record_body_members m
        join record_bodies b on b.id = m.body_id
        join people p on p.id = m.person_id
        where m.is_current and m.complete and m.votes_cast > 0
          and b.stage <> 'off' and b.coverage = 'votes'
        order by b.sort, p.slug limit 200
      ) q`,
  },
  {
    // Members of such a body and the filed candidates in an election of the office they hold today
    // or later, who have no body membership, as
    // `[{ memberId, memberSlug, candidateId, candidateSlug }]` by member slug then candidate slug,
    // at most 50; [] when none (TC-33).
    key: 'recordRacePairs',
    sql: `
      select coalesce(json_agg(json_build_object('memberId', q.member_id,
                                                 'memberSlug', q.member_slug,
                                                 'candidateId', q.candidate_id,
                                                 'candidateSlug', q.candidate_slug)
                               order by q.member_slug, q.candidate_slug), '[]'::json)
      from (
        select distinct mp.id as member_id, mp.slug as member_slug,
                        cp.id as candidate_id, cp.slug as candidate_slug
        from record_body_members m
        join record_bodies b on b.id = m.body_id
        join people mp on mp.id = m.person_id
        join officeholders oh on oh.person_id = mp.id and oh.until is null
        join offices o on o.id = oh.office_id and o.office_type_id = any(b.office_type_ids)
        join elections e on e.office_id = o.id and e.retired_at is null
          and e.election_date >= current_date
        join candidacies c on c.election_id = e.id and c.status <> 'withdrawn'
          and c.person_id <> mp.id
        join people cp on cp.id = c.person_id
        where m.is_current and m.complete and m.votes_cast > 0
          and b.stage <> 'off' and b.coverage = 'votes'
          and cp.retired_at is null and cp.merged_into is null and cp.roster_only = false
          and not exists (select 1 from record_body_members x where x.person_id = cp.id)
        order by member_slug, candidate_slug limit 50
      ) q`,
  },
];

/**
 * The statements of the Durham County facts (TC-33). `$1` of the second and third is the
 * `district_id` the first one returns, bound as a parameter. `officeWithDeadline` derives each
 * office's next fileable election from `elections` by L-target-election rules 1 and 2, as the API
 * does while `offices.next_election_id` is empty: a runoff is never fileable (D-758).
 */
export const SEED_FACT_QUERIES = {
  durhamPoint: `
    select d.id as district_id, st_y(d.label_point) as lat, st_x(d.label_point) as lng
    from districts d
    where d.source_key = 'tiger:county:37063' and d.retired_at is null and d.label_point is not null`,
  officeWithDeadline: `
    select o.slug
    from offices o
    join districts d on d.id = o.district_id
    join jurisdictions oj on oj.id = o.jurisdiction_id
    cross join districts dc
    cross join lateral (
      select (now() at time zone coalesce(oj.timezone, 'America/New_York'))::date as today
    ) t
    cross join lateral (
      select e.filing_deadline
      from elections e
      where e.office_id = o.id and e.retired_at is null
        and e.kind not in ('primary_runoff', 'general_runoff')
        and (e.filing_deadline >= t.today
          or (e.filing_deadline is null and e.election_date > t.today))
      order by coalesce(e.filing_deadline, e.election_date), e.election_date,
        array_position(array['primary', 'general', 'special', 'primary_runoff', 'general_runoff'], e.kind),
        coalesce(e.party, ''), e.id
      limit 1
    ) ne
    where dc.id = $1
      and o.retired_at is null and d.label_point is not null
      and st_covers(dc.geom, d.label_point)
      and ne.filing_deadline is not null
    order by ne.filing_deadline, o.slug limit 1`,
  officeNotKnown: `
    select o.slug
    from offices o join districts d on d.id = o.district_id, districts dc
    where dc.id = $1 and o.retired_at is null and d.label_point is not null
      and st_covers(dc.geom, d.label_point)
      and o.pay_annual_cents is null and o.pay_amount_cents is null
      and o.pay_kind is distinct from 'none'
    order by o.slug limit 1`,
  // The newest live post seed account 02 wrote itself: E-USR-02's order, which lists no repost.
  postOfSeed02: `
    select p.id
    from posts p join users u on u.id = p.author_id
    where u.handle = 'seed_user_02' and p.kind = 'post' and p.status = 'live'
    order by p.created_at desc, p.id desc limit 1`,
} as const;

export type SeedFactKey = keyof typeof SEED_FACT_QUERIES;

/** What each statement needs, named when it finds no row. */
const SEED_FACT_NEEDS: Readonly<Record<SeedFactKey, string>> = {
  durhamPoint: 'the Durham County district with a label point',
  officeWithDeadline:
    'an office in Durham County whose next fileable election has a filing deadline today or later',
  officeNotKnown: 'an office in Durham County with no pay amount and pay kind other than none',
  postOfSeed02: 'a live post written by seed_user_02',
};

/** Runs one fact's statement with its parameters; resolves with its rows as JSON objects. */
export type SeedFactQuery = (
  key: SeedFactKey,
  params: readonly string[],
) => Promise<readonly Record<string, unknown>[]>;

export type DurhamSeedFacts = {
  durhamPoint: { lat: number; lng: number };
  officeWithDeadline: string;
  officeNotKnown: string;
  postOfSeed02: string;
};

/** The first row of a fact's rows; a fact with no row stops the stack, naming what it needs. */
function firstRow(
  key: SeedFactKey,
  rows: readonly Record<string, unknown>[],
): Record<string, unknown> {
  const row = rows[0];
  if (row === undefined) {
    throw stackError(`seed fact ${key} not found: ${SEED_FACT_NEEDS[key]}`);
  }
  return row;
}

function columnOf(key: SeedFactKey, row: Record<string, unknown>, column: string): unknown {
  const value = row[column];
  if (value === undefined || value === null) {
    throw stackError(`seed fact ${key} has no ${column}`);
  }
  return value;
}

function stringColumn(key: SeedFactKey, row: Record<string, unknown>, column: string): string {
  const value = columnOf(key, row, column);
  if (typeof value !== 'string' || value === '') {
    throw stackError(`seed fact ${key}: ${column} is not a string`);
  }
  return value;
}

function numberColumn(key: SeedFactKey, row: Record<string, unknown>, column: string): number {
  const value = columnOf(key, row, column);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw stackError(`seed fact ${key}: ${column} is not a number`);
  }
  return value;
}

/**
 * Reads the Durham County facts, the district's label point first, then the two offices, each
 * bound to that district, and the post of seed account 02. Throws
 * `seed fact <key> not found: <what it needs>` for a fact with no row, so a journey never runs
 * against a missing value. The district id is not a fact.
 */
export async function readSeedFacts(query: SeedFactQuery): Promise<DurhamSeedFacts> {
  const district = firstRow('durhamPoint', await query('durhamPoint', []));
  const districtId = stringColumn('durhamPoint', district, 'district_id');
  const durhamPoint = {
    lat: numberColumn('durhamPoint', district, 'lat'),
    lng: numberColumn('durhamPoint', district, 'lng'),
  };
  const withDeadline = firstRow(
    'officeWithDeadline',
    await query('officeWithDeadline', [districtId]),
  );
  const notKnown = firstRow('officeNotKnown', await query('officeNotKnown', [districtId]));
  const post = firstRow('postOfSeed02', await query('postOfSeed02', []));
  return {
    durhamPoint,
    officeWithDeadline: stringColumn('officeWithDeadline', withDeadline, 'slug'),
    officeNotKnown: stringColumn('officeNotKnown', notKnown, 'slug'),
    postOfSeed02: stringColumn('postOfSeed02', post, 'id'),
  };
}

/**
 * The psql script of one fact: the statement prepared with its parameters as `$1` and on, then run
 * with the values psql holds as the variables `p1` and on, which it quotes as literals itself; the
 * rows come back as one JSON array.
 */
export function seedFactScript(sql: string, paramCount: number): string {
  const args = Array.from({ length: paramCount }, (_, index) => `:'p${String(index + 1)}'`);
  return [
    `prepare seed_fact as select coalesce(json_agg(q), '[]'::json) from (${sql}\n) q;`,
    `execute seed_fact${args.length === 0 ? '' : `(${args.join(', ')})`};`,
    '',
  ].join('\n');
}

/** The seed account whose deadline reminder email the `unsubscribeToken` fact turns off. */
const UNSUBSCRIBE_SEED_HANDLE = 'seed_user_03';
/** An `unsubscribe` token's life: 365 days (the signed-token registry). */
const UNSUBSCRIBE_TOKEN_TTL_S = 31_536_000;

/** The statements of the two account facts (TC-33), each returning one JSON value or no row. */
export const ACCOUNT_FACT_QUERIES = {
  unsubscribeUser: `
    select to_json(u.id)
    from users u
    where u.handle = '${UNSUBSCRIBE_SEED_HANDLE}'`,
  // The last active seed user numbered 31 to 49, by handle, with no notification and no office
  // follow, so no deadline reminder reaches it during the run.
  userEmptyActivity: `
    select to_json(u.handle)
    from users u
    where u.handle ~ '^seed_user_(3[1-9]|4[0-9])$'
      and u.status = 'active'
      and not exists (select 1 from notifications n where n.user_id = u.id)
      and not exists (select 1 from follows f where f.follower_id = u.id and f.target_type = 'office')
    order by u.handle desc
    limit 1`,
} as const;

export type AccountFacts = { unsubscribeToken: string; userEmptyActivity: string };

/** A string fact's value from psql's output, or a clear stop naming what it needs. */
function accountFactValue(key: string, output: string, needs: string): string {
  const value: unknown = output === '' ? null : JSON.parse(output);
  if (typeof value !== 'string' || value === '') {
    throw stackError(`seed fact ${key} not found: ${needs}`);
  }
  return value;
}

/**
 * The two account facts: an `unsubscribe` token for the deadline reminder email of
 * `seed_user_03`, signed with the key ring of the `APP_SECRET` the stack gives the API, and the
 * handle of a seed user whose Activity stays empty. The token is a bearer link: never printed.
 */
export async function readAccountFacts(
  read: (sql: string) => Promise<string>,
  appSecret: string,
  now: Date,
): Promise<AccountFacts> {
  const userId = accountFactValue(
    'unsubscribeToken',
    await read(ACCOUNT_FACT_QUERIES.unsubscribeUser),
    `the seed account ${UNSUBSCRIBE_SEED_HANDLE}`,
  );
  const userEmptyActivity = accountFactValue(
    'userEmptyActivity',
    await read(ACCOUNT_FACT_QUERIES.userEmptyActivity),
    'an active seed user numbered 31 to 49 with no notification and no office follow',
  );
  const unsubscribeToken = signToken(
    loadKeyRing(appSecret, null),
    'unsubscribe',
    { u: userId, t: 'deadline_reminder' },
    UNSUBSCRIBE_TOKEN_TTL_S,
    now,
  );
  return { unsubscribeToken, userEmptyActivity };
}

const BUILT_FILES = [
  'apps/mobile/dist/index.html',
  'apps/api/dist/server.js',
  'apps/worker/dist/main.js',
];

const CLASSIFIER_FILES_MESSAGE =
  'the classifier files could not be fetched; run node scripts/fetch-models.ts';

/**
 * Makes sure the classifier files of D-279 are in apps/worker/models/ before a worker starts: the
 * worker checks their hashes at boot. Throws one message telling the developer what to run.
 */
export async function ensureClassifierFiles(
  root: string,
  deps?: { fetchModels?: typeof fetchModels },
): Promise<void> {
  const fetchImpl = deps?.fetchModels ?? fetchModels;
  let missing: readonly string[];
  try {
    missing = (await fetchImpl({ dest: join(root, 'apps/worker/models') })).missing;
  } catch {
    throw new Error(CLASSIFIER_FILES_MESSAGE);
  }
  if (missing.length > 0) {
    throw new Error(CLASSIFIER_FILES_MESSAGE);
  }
}

/** A command-line mistake. */
export class UsageError extends Error {
  override name = 'UsageError';
}

/** Parses `--up`, `--build` and `--stand-in`; any other argument throws UsageError. */
export function parseStackArgs(argv: readonly string[]): StackArgs {
  const args: StackArgs = { up: false, build: false, mode: 'seeded' };
  for (const arg of argv) {
    if (arg === '--up') {
      args.up = true;
    } else if (arg === '--build') {
      args.build = true;
    } else if (arg === '--stand-in') {
      args.mode = 'standIn';
    } else {
      throw new UsageError(`unknown argument ${arg}; ${USAGE}`);
    }
  }
  return args;
}

export function stackDatabaseName(mode: StackMode): string {
  return mode === 'seeded' ? 'citizenrun_e2e' : 'citizenrun_standin';
}

/** The stand-in's worker reads the pipeline's home `data` bucket, and is the only one that does (D-589). */
export function stackBuckets(mode: StackMode): {
  media: string;
  data: string;
  backups: string;
  legal: string;
} {
  return mode === 'seeded'
    ? { media: 'e2e-media', data: 'e2e-data', backups: 'e2e-backups', legal: 'e2e-legal' }
    : { media: 'standin-media', data: 'data', backups: 'standin-backups', legal: 'standin-legal' };
}

/** The review sign-in addresses of TC-32: the perf account and fifty load accounts. */
export function reviewSignInEmails(): string {
  const load = Array.from(
    { length: 50 },
    (_, index) => `load_${String(index + 1).padStart(2, '0')}@example.test`,
  );
  return ['perf_01@example.test', ...load].join(',');
}

/** Six digits, leading zeros kept; made at each start of the stand-in, never an owner value. */
export function makeReviewCode(randomIntFn: (min: number, max: number) => number): string {
  return String(randomIntFn(0, 1_000_000)).padStart(6, '0');
}

function stackError(message: string): Error {
  return new Error(`e2e-stack: ${message}`);
}

/**
 * The superuser URL of the Postgres server the stack uses: `TEST_DATABASE_URL` when set (a job
 * container reaches the server as `postgres`), else the compose stack on localhost:5432.
 */
export function stackServerUrl(base: Env): URL {
  const raw = base.TEST_DATABASE_URL;
  const value = raw === undefined || raw === '' ? DEFAULT_SERVER_URL : raw;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw stackError('TEST_DATABASE_URL is not a URL');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw stackError('TEST_DATABASE_URL is not a postgres URL');
  }
  if (!LOCAL_DATABASE_HOSTS.has(url.hostname)) {
    throw stackError(`TEST_DATABASE_URL names a host the stack does not use (${url.hostname})`);
  }
  return url;
}

/** The object store's endpoint: `TEST_S3_ENDPOINT` when set, else the compose store on localhost:8333. */
export function stackStoreEndpoint(base: Env): string {
  const raw = base.TEST_S3_ENDPOINT;
  const value = raw === undefined || raw === '' ? DEFAULT_STORE_ENDPOINT : raw;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw stackError('TEST_S3_ENDPOINT is not a URL');
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    !LOCAL_STORE_HOSTS.has(url.hostname)
  ) {
    throw stackError(`TEST_S3_ENDPOINT names a store the stack does not use (${url.hostname})`);
  }
  return url.origin;
}

/** The `DATABASE_URL` of the stack's own database on the server of `stackServerUrl`. */
export function stackDatabaseUrl(mode: StackMode, base: Env): string {
  const url = new URL(stackServerUrl(base).href);
  url.protocol = 'postgresql:';
  url.pathname = `/${stackDatabaseName(mode)}`;
  url.search = '';
  url.hash = '';
  return url.href;
}

function bucketSet(prefix: string, bucket: string, endpoint: string): Record<string, string> {
  return {
    [`${prefix}_BUCKET`]: bucket,
    [`${prefix}_ENDPOINT`]: endpoint,
    [`${prefix}_REGION`]: STORE.region,
    [`${prefix}_ACCESS_KEY_ID`]: STORE.accessKeyId,
    [`${prefix}_SECRET_ACCESS_KEY`]: STORE.secretAccessKey,
  };
}

/** The variables of `base` a child may see. */
function passedThrough(
  base: Env,
  names: readonly string[] = PASSED_THROUGH,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of names) {
    const value = base[name];
    if (value !== undefined) {
      env[name] = value;
    }
  }
  return env;
}

/**
 * A child's whole environment, built from nothing but the allow-listed variables of `base` and
 * the stack's own values, so no owner value exported in the shell reaches the API or the worker.
 * The `LEGAL_*` set goes to the worker only (D-025).
 */
export function stackEnv(input: {
  mode: StackMode;
  role: Role;
  base: Env;
  reviewCode: string | null;
}): Record<string, string> {
  const { mode, role, base, reviewCode } = input;
  const buckets = stackBuckets(mode);
  const endpoint = stackStoreEndpoint(base);
  const env: Record<string, string> = {
    ...passedThrough(base),
    NODE_ENV: 'production',
    APP_ENV: mode === 'seeded' ? 'ci' : 'local',
    PORT: '8080',
    PUBLIC_URL: ORIGIN,
    LOG_LEVEL: 'info',
    DATABASE_URL: stackDatabaseUrl(mode, base),
    S3_FORCE_PATH_STYLE: 'true',
    APP_SECRET: LOCAL_APP_SECRET,
    ADMIN_EMAILS: 'admin@example.test',
    ...bucketSet('MEDIA', buckets.media, endpoint),
  };
  if (role === 'api') {
    env.ENABLE_DEV_ROUTES = 'true';
    env.CLIENT_IP_HEADER = 'x-real-ip';
    env.CHAT_STORE_KEYS = LOCAL_CHAT_STORE_KEYS;
    // The fixture claims address a claim's answer names (D-798).
    env.CLAIMS_EMAIL = 'claims@example.test';
    if (mode === 'standIn' && reviewCode !== null) {
      env.REVIEW_SIGNIN_EMAILS = reviewSignInEmails();
      env.REVIEW_SIGNIN_CODE = reviewCode;
    }
    return env;
  }
  return {
    ...env,
    ...passedThrough(base, WORKER_PASSED_THROUGH),
    // The admin stack's origin, with which the admin_alert email's link starts (D-801).
    ADMIN_URL: 'http://localhost:8070',
    ...bucketSet('DATA', buckets.data, endpoint),
    ...bucketSet('BACKUPS', buckets.backups, endpoint),
    ...bucketSet('LEGAL', buckets.legal, endpoint),
  };
}

/**
 * The seed run's environment: the migration runner's, plus the seeded stack's media bucket on the
 * compose store, the bucket its API serves, where the seed writes its placeholder images.
 */
export function seedEnv(base: Env): Record<string, string> {
  return {
    ...passedThrough(base),
    DATABASE_URL: stackDatabaseUrl('seeded', base),
    APP_ENV: 'ci',
    NODE_ENV: 'production',
    ...bucketSet('MEDIA', stackBuckets('seeded').media, stackStoreEndpoint(base)),
    S3_FORCE_PATH_STYLE: 'true',
  };
}

/** Runs one statement with psql on the server's admin database, or on `database` when given; resolves with its output. */
async function psql(root: string, base: Env, sql: string, database?: string): Promise<string> {
  const result = await run(
    'psql',
    [
      database ?? stackServerUrl(base).href,
      '-X',
      '-q',
      '-A',
      '-t',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      sql,
    ],
    { cwd: root, env: passedThrough(base) },
  );
  if (result.code !== 0) {
    throw stackError(`psql failed: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

async function prepareDatabase(root: string, mode: StackMode, base: Env): Promise<void> {
  const name = stackDatabaseName(mode);
  if (mode === 'seeded') {
    await psql(root, base, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    console.log(`e2e-stack: DROP DATABASE ${name}`);
    await psql(root, base, `CREATE DATABASE ${name}`);
    console.log(`e2e-stack: CREATE DATABASE ${name}`);
    return;
  }
  const found = await psql(root, base, `SELECT 1 FROM pg_database WHERE datname = '${name}'`);
  if (found === '1') {
    console.log(`e2e-stack: database ${name} exists; kept as it is`);
    return;
  }
  await psql(root, base, `CREATE DATABASE ${name}`);
  console.log(`e2e-stack: CREATE DATABASE ${name}`);
}

/** Migrates, and for the seeded stack seeds, the stack's database. */
async function migrateAndSeed(root: string, mode: StackMode, base: Env): Promise<void> {
  const env = {
    ...passedThrough(base),
    DATABASE_URL: stackDatabaseUrl(mode, base),
    APP_ENV: mode === 'seeded' ? 'ci' : 'local',
    NODE_ENV: 'production',
  };
  const migrate = await run(process.execPath, ['packages/db/dist/migrate.js'], {
    cwd: root,
    env,
    inherit: true,
  });
  if (migrate.code !== 0) {
    throw stackError(`the migration runner exited ${String(migrate.code)}`);
  }
  if (mode === 'seeded') {
    const seed = await run('pnpm', ['--filter', '@citizenrun/db', 'run', 'seed'], {
      cwd: root,
      env: seedEnv(base),
      inherit: true,
    });
    if (seed.code !== 0) {
      throw stackError(`the seed exited ${String(seed.code)}`);
    }
  }
}

const SeedRowsSchema = z.array(z.record(z.string(), z.unknown()));

/** Runs one fact's statement on the seeded database through psql, its values bound by psql. */
function seededQuery(root: string, base: Env): SeedFactQuery {
  return async (key, params) => {
    const variables = params.flatMap((value, index) => ['-v', `p${String(index + 1)}=${value}`]);
    const result = await runWithInput(
      'psql',
      [
        stackDatabaseUrl('seeded', base),
        '-X',
        '-q',
        '-A',
        '-t',
        '-v',
        'ON_ERROR_STOP=1',
        ...variables,
        '-f',
        '-',
      ],
      seedFactScript(SEED_FACT_QUERIES[key], params.length),
      { cwd: root, env: passedThrough(base) },
    );
    if (result.code !== 0) {
      throw stackError(`psql failed on seed fact ${key}: ${result.stderr.trim()}`);
    }
    return SeedRowsSchema.parse(JSON.parse(result.stdout.trim()));
  };
}

/** Runs a command with `input` on its standard input; resolves with its exit code and output. */
function runWithInput(
  command: string,
  args: readonly string[],
  input: string,
  options: { cwd: string; env: Readonly<Record<string, string>> },
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: options.cwd,
      env: options.env,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolvePromise({
        code: code ?? 1,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
    child.stdin.end(input);
  });
}

/** Writes the seeded stack's facts file from SEED_FACTS and the Durham County facts. */
async function writeSeedFacts(root: string, base: Env): Promise<void> {
  const facts: Record<string, unknown> = {};
  for (const fact of SEED_FACTS) {
    const output = await psql(root, base, fact.sql, stackDatabaseUrl('seeded', base));
    const value: unknown = output === '' ? null : JSON.parse(output);
    facts[fact.key] = value;
  }
  Object.assign(facts, await readSeedFacts(seededQuery(root, base)));
  Object.assign(
    facts,
    await readAccountFacts(
      (sql) => psql(root, base, sql, stackDatabaseUrl('seeded', base)),
      LOCAL_APP_SECRET,
      new Date(),
    ),
  );
  if (facts['claimedPerson'] === null) {
    console.error(
      'seed fact claimedPerson is null: the sample holds no candidacy (OI-local-fetches)',
    );
  }
  const file = join(root, SEED_FACTS_FILE);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(facts, null, 2)}\n`);
  console.log(`e2e-stack: wrote ${SEED_FACTS_FILE}`);
}

/** Creates the stack's four buckets when missing and sets the media bucket's CORS rule. */
async function prepareBuckets(mode: StackMode, base: Env): Promise<void> {
  const buckets = stackBuckets(mode);
  const client = createS3Client({
    endpoint: stackStoreEndpoint(base),
    region: STORE.region,
    accessKeyId: STORE.accessKeyId,
    secretAccessKey: STORE.secretAccessKey,
    forcePathStyle: true,
  });
  try {
    await ensureBucket(client, buckets.media, { cors: mediaCorsRules([ORIGIN]) });
    await ensureBucket(client, buckets.data);
    await ensureBucket(client, buckets.backups);
    await ensureBucket(client, buckets.legal);
  } finally {
    client.destroy();
  }
  console.log(
    `e2e-stack: buckets ${[buckets.media, buckets.data, buckets.backups, buckets.legal].join(', ')} ready`,
  );
}

/** Writes each line of a child's output with its prefix. */
function forward(child: ChildProcess, prefix: string): void {
  if (child.stdout !== null) {
    createInterface({ input: child.stdout }).on('line', (line) => {
      process.stdout.write(`${prefix}${line}\n`);
    });
  }
  if (child.stderr !== null) {
    createInterface({ input: child.stderr }).on('line', (line) => {
      process.stderr.write(`${prefix}${line}\n`);
    });
  }
}

type Running = { child: ChildProcess; exited: Promise<number | null> };

function start(root: string, file: string, env: Record<string, string>, prefix: string): Running {
  const child = spawn(process.execPath, [file], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  forward(child, prefix);
  const exited = new Promise<number | null>((resolve) => {
    child.on('exit', (code) => {
      resolve(code);
    });
    child.on('error', () => {
      resolve(null);
    });
  });
  return { child, exited };
}

function stop(running: { child: Pick<ChildProcess, 'exitCode' | 'signalCode' | 'kill'> }): void {
  if (running.child.exitCode === null && running.child.signalCode === null) {
    running.child.kill('SIGTERM');
  }
}

/** Stops a child with SIGTERM, and with SIGKILL when it has not exited `limitMs` later. */
export async function stopWithin(
  running: {
    child: Pick<ChildProcess, 'exitCode' | 'signalCode' | 'kill'>;
    exited: Promise<unknown>;
  },
  limitMs: number,
): Promise<void> {
  stop(running);
  const timer = setTimeout(() => {
    running.child.kill('SIGKILL');
  }, limitMs);
  try {
    await running.exited;
  } finally {
    clearTimeout(timer);
  }
}

/** Where the stand-in writes its process id, the target of the SIGUSR2 that restarts its API. */
export function standInPidFile(): string {
  return join(tmpdir(), 'citizenrun-standin.pid');
}

/** Writes this process's id and nothing else, readable by this user only, over a leftover file. */
export function writePidFile(file: string): void {
  rmSync(file, { force: true });
  writeFileSync(file, String(process.pid), { mode: 0o600, flag: 'wx' });
}

export type ApiRestarter = { restart(): Promise<'restarted' | 'already_restarting' | 'failed'> };

/** Restarts the API process: stop, start, wait until ready; one restart at a time. */
export function createApiRestarter(deps: {
  stopApi: () => Promise<void>;
  startApi: () => Promise<void>;
  waitReady: () => Promise<boolean>;
  print: (line: string) => void;
}): ApiRestarter {
  let restarting = false;
  return {
    async restart() {
      if (restarting) {
        return 'already_restarting';
      }
      restarting = true;
      try {
        deps.print('e2e-stack: api restart started');
        await deps.stopApi();
        await deps.startApi();
        if (!(await deps.waitReady())) {
          return 'failed';
        }
        deps.print('e2e-stack: api restart done');
        return 'restarted';
      } finally {
        restarting = false;
      }
    },
  };
}

/** Polls the readiness route until it answers 200; false at the limit or when `stopped` says so. */
async function waitUntilReady(stopped: () => boolean): Promise<boolean> {
  const deadline = Date.now() + READY_LIMIT_MS;
  while (Date.now() < deadline && !stopped()) {
    try {
      const response = await fetch(READY_URL, { signal: AbortSignal.timeout(READY_POLL_MS * 4) });
      await response.body?.cancel();
      if (response.status === 200) {
        return true;
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
  }
  return false;
}

const StackWaitRowSchema = z.object({
  now: z.number(),
  currentTileVersions: z.number().int(),
  jobs: z.array(
    z.object({
      name: z.string(),
      state: z.enum(['created', 'retry', 'active']),
      startAfter: z.number(),
    }),
  ),
});

/** A list of queue names as a SQL array literal; the names are constants of the wait module. */
function queueArray(names: readonly string[]): string {
  return `array[${names.map((name) => `'${name}'`).join(', ')}]`;
}

/**
 * What the wait decides on, read from the seeded database: the pending jobs of the score queues
 * and the pre-warm, the number of current tile versions, and the database's clock.
 */
async function readStackWait(
  root: string,
  base: Env,
): Promise<{ input: StackWaitInput; now: Date }> {
  const output = await psql(
    root,
    base,
    `select json_build_object(
       'now', extract(epoch from now()) * 1000,
       'currentTileVersions', (select count(*)::int from tile_versions where status = 'current'),
       'jobs', coalesce((
         select json_agg(json_build_object(
           'name', name, 'state', state, 'startAfter', extract(epoch from start_after) * 1000))
         from pgboss.job
         where name = any(${queueArray(STACK_WAIT_QUEUES)}) and state in ('created', 'retry', 'active')
       ), '[]'::json))`,
    stackDatabaseUrl('seeded', base),
  );
  const parsed = StackWaitRowSchema.parse(JSON.parse(output));
  return {
    now: new Date(parsed.now),
    input: {
      currentTileVersions: parsed.currentTileVersions,
      jobs: parsed.jobs.map((job) => ({
        name: job.name,
        state: job.state,
        startAfter: new Date(job.startAfter),
      })),
    },
  };
}

type StackWaitOutcome =
  { kind: 'done' } | { kind: 'stopped' } | { kind: 'timeout'; reason: string };

/**
 * Waits, up to one limit from the worker's start, until the score jobs and the tile pre-warm have
 * run and one tile version is current (D-453, D-709); the decision is `stackWaitAction`'s. A score
 * job deferred by the busy civic lock is re-driven when none is active, on this stack's throwaway
 * database only.
 */
async function waitForSettledStack(
  root: string,
  base: Env,
  startedAt: number,
  stopped: () => boolean,
): Promise<StackWaitOutcome> {
  const deadline = startedAt + STACK_WAIT_LIMIT_MS;
  let reason = 'the queues were never read';
  while (Date.now() < deadline) {
    if (stopped()) {
      return { kind: 'stopped' };
    }
    const { input, now } = await readStackWait(root, base);
    const action = stackWaitAction(input, now);
    if (action === 'done') {
      return { kind: 'done' };
    }
    reason = stackWaitReason(input, now);
    if (action === 'redrive') {
      await psql(
        root,
        base,
        `update pgboss.job set start_after = now()
         where name = any(${queueArray(SCORE_QUEUES)}) and state = 'created' and start_after > now()`,
        stackDatabaseUrl('seeded', base),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, STACK_WAIT_POLL_MS));
  }
  return { kind: 'timeout', reason };
}

/** Runs the stack until a signal or a child's exit; resolves with the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  let args: StackArgs;
  try {
    args = parseStackArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      return 2;
    }
    throw error;
  }
  const root = repoRoot();
  let base: Env = process.env;
  // The base map is read once: the fixtures on port 8090, or the real one (TEST-e2e-map-fixtures).
  let mapEnv: { serve: boolean; env: Record<string, string> };
  try {
    mapEnv = mapEnvFor(base.E2E_BASEMAP, args.mode === 'standIn');
  } catch (error) {
    console.error(
      `e2e-stack: ${error instanceof Error ? error.message : 'E2E_BASEMAP is not valid'}`,
    );
    return 2;
  }
  let fixtures: MapFixtureServer | null = null;
  let signInLimits: SignInLimitsServer | null = null;
  let store: StoreForward | null = null;
  try {
    if (args.up) {
      const up = await run('docker', ['compose', 'up', '-d', '--wait'], {
        cwd: root,
        inherit: true,
      });
      if (up.code !== 0) {
        throw stackError('docker compose up failed');
      }
    }
    if (args.build) {
      for (const script of ['build:web', 'build:api', 'build:worker']) {
        const built = await run('pnpm', [script], { cwd: root, inherit: true });
        if (built.code !== 0) {
          throw stackError(`pnpm ${script} failed`);
        }
      }
    }
    const missing = BUILT_FILES.filter((path) => !existsSync(join(root, path)));
    if (missing.length > 0) {
      throw stackError(
        `missing ${missing.join(', ')}; run pnpm stack:local, or pnpm build:web, pnpm build:api and pnpm build:worker, first`,
      );
    }
    await ensureClassifierFiles(root);
    // From here on the store has one address, for the API, the worker and the browser alike.
    const endpoint = stackStoreEndpoint(base);
    const origin = storeOrigin(endpoint);
    if (origin !== endpoint) {
      store = await startStoreForward({ to: endpoint, port: STORE_FORWARD_PORT });
      base = { ...base, TEST_S3_ENDPOINT: origin };
      console.log(`e2e-stack: the object store at ${endpoint} is reached at ${origin}`);
    }
    await prepareDatabase(root, args.mode, base);
    // The seed writes its placeholder images to the media bucket, so the buckets come first.
    await prepareBuckets(args.mode, base);
    await migrateAndSeed(root, args.mode, base);
    if (args.mode === 'seeded') {
      await writeSeedFacts(root, base);
    }
    if (mapEnv.serve) {
      fixtures = await startMapFixtureServer({
        port: MAP_FIXTURE_PORT,
        root: join(root, MAP_FIXTURE_ROOT),
      });
    }
    if (args.mode === 'seeded') {
      const database = stackDatabaseUrl('seeded', base);
      signInLimits = await startSignInLimitsServer({
        port: SIGN_IN_LIMITS_PORT,
        clear: () => psql(root, base, CLEAR_SIGN_IN_LIMITS_SQL, database),
      });
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'e2e-stack: failed');
    await fixtures?.close();
    await signInLimits?.close();
    await store?.close();
    return 1;
  }
  console.log(
    mapEnv.serve
      ? `e2e-stack: map fixtures on :${String(MAP_FIXTURE_PORT)}`
      : 'e2e-stack: real base map',
  );

  const reviewCode = args.mode === 'standIn' ? makeReviewCode(randomInt) : null;
  const workerStartedAt = Date.now();
  const worker = start(
    root,
    'apps/worker/dist/main.js',
    { ...stackEnv({ mode: args.mode, role: 'worker', base, reviewCode }), ...mapEnv.env },
    '[worker] ',
  );
  const startApi = (): Running =>
    start(
      root,
      'apps/api/dist/server.js',
      { ...stackEnv({ mode: args.mode, role: 'api', base, reviewCode }), ...mapEnv.env },
      '[api] ',
    );
  // The seeded stack starts the API only once scoring and the tile pre-warm have run (D-453, D-709).
  let api: Running | null = args.mode === 'seeded' ? null : startApi();

  let stopping = false;
  /** The API process a restart is replacing; its exit is not a crash. */
  let replaced: Running | null = null;
  let fixturesClosed: Promise<void> = Promise.resolve();
  let signInLimitsClosed: Promise<void> = Promise.resolve();
  const running = (): Running[] => (api === null ? [worker] : [worker, api]);
  const stopAll = (): void => {
    stopping = true;
    for (const child of running()) {
      stop(child);
    }
    if (fixtures !== null) {
      fixturesClosed = fixtures.close();
      fixtures = null;
    }
    if (signInLimits !== null) {
      signInLimitsClosed = signInLimits.close();
      signInLimits = null;
    }
  };
  const allExited = async (): Promise<void> => {
    await Promise.all([
      ...running().map((child) => child.exited),
      fixturesClosed,
      signInLimitsClosed,
    ]);
    // The children finish what they have in hand first, and may need the store for it.
    await store?.close();
  };

  return new Promise<number>((resolve) => {
    const onSignal = (): void => {
      if (stopping) {
        return;
      }
      stopAll();
      void allExited().then(() => {
        resolve(0);
      });
    };
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);

    // A child that exits by itself stops the other; the stack exits with that child's code.
    const watch = (child: Running): void => {
      void child.exited.then((code) => {
        if (stopping || child === replaced) {
          return;
        }
        stopAll();
        void allExited().then(() => {
          resolve(code ?? 1);
        });
      });
    };
    const fail = (message: string): void => {
      console.error(message);
      stopAll();
      void allExited().then(() => {
        resolve(1);
      });
    };
    for (const child of running()) {
      watch(child);
    }

    if (args.mode === 'seeded') {
      void waitForSettledStack(root, base, workerStartedAt, () => stopping).then(
        (outcome) => {
          if (stopping || outcome.kind === 'stopped') {
            return;
          }
          if (outcome.kind === 'timeout') {
            fail(
              `e2e-stack: the seeded stack did not settle in ${String(STACK_WAIT_LIMIT_MS / 1000)} seconds: ${outcome.reason}`,
            );
            return;
          }
          api = startApi();
          watch(api);
        },
        () => {
          if (!stopping) {
            fail('e2e-stack: reading the queues and the tile versions failed');
          }
        },
      );
    }

    /** Lets SIGUSR2 restart the API process; the worker keeps running. */
    const allowApiRestart = (): void => {
      const restarter = createApiRestarter({
        stopApi: async () => {
          if (api !== null) {
            replaced = api;
            await stopWithin(api, API_STOP_LIMIT_MS);
          }
        },
        startApi: () => {
          // A stop signal during the drain ends the stack instead.
          if (!stopping) {
            api = startApi();
            watch(api);
          }
          return Promise.resolve();
        },
        waitReady: () => waitUntilReady(() => stopping),
        print: (line) => {
          console.log(line);
        },
      });
      process.on('SIGUSR2', () => {
        if (stopping) {
          return;
        }
        void restarter.restart().then(
          (outcome) => {
            if (outcome === 'failed' && !stopping) {
              fail(NOT_READY_MESSAGE);
            }
          },
          () => {
            if (!stopping) {
              fail('e2e-stack: restarting the API failed');
            }
          },
        );
      });
      const pidFile = standInPidFile();
      process.on('exit', () => {
        try {
          rmSync(pidFile, { force: true });
        } catch {
          // The next start replaces it.
        }
      });
      try {
        writePidFile(pidFile);
      } catch {
        fail('e2e-stack: the process id file could not be written');
      }
    };

    if (args.mode === 'standIn') {
      void waitUntilReady(() => stopping).then((ready) => {
        if (stopping) {
          return;
        }
        if (!ready) {
          fail(NOT_READY_MESSAGE);
          return;
        }
        console.log(`PERF_BASE_URL=${ORIGIN}`);
        console.log(`PERF_REVIEW_CODE=${reviewCode ?? ''}`);
        allowApiRestart();
      });
    }
  });
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)));
}
