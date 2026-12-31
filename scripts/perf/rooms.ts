// The load test of one full discussion:
//   tsx scripts/perf/rooms.ts --server-url <postgres url> [--out <file>] [--members <n>]
//     [--apps <n,n>] [--rates <n,n>] [--minutes <n>] [--fill <n>] [--joins <n>] [--chats <n>]
//     [--delay-ms <n>] [--only rush]
// Makes a database of its own on that server, fills it with made-up people, starts the built API
// (pnpm --filter @citizenrun/api build) on it and opens the room in so many apps; the steps of
// rooms-steps.ts follow. `--only rush`
// leaves out all that comes before the crowded rooms and the rush. Writes the numbers as
// a table to GITHUB_STEP_SUMMARY, or to the terminal, and exits 1 when a limit was not kept. The server
// has to be on this machine: nothing else is ever touched. Importing this file runs nothing.
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import type { Server } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  createDb,
  createFlagReader,
  createPool,
  insertGroupRoom,
  runMigrations,
  startBackfill,
} from '@citizenrun/db';
import {
  DISCUSSION_MEMBER_LIMIT,
  GROUP_MEMBER_LIMIT,
  JOB_NAMES,
  JOB_POLICIES,
  OS_EVENTS_CHANNEL,
  createLogger,
  newId,
} from '@citizenrun/shared';
import { roomsFill } from '../../apps/worker/src/jobs/rooms/fill.ts';
import { stackEnv } from '../e2e-stack.ts';
import { repoRoot } from '../lib/repo-root.ts';
import { Crowd } from './rooms-crowd.ts';
import type { Account } from './rooms-crowd.ts';
import { missedLimits, roomsMarkdown } from './rooms-report.ts';
import type { FillResult, MessageCost, PhaseResult, RoomsReport } from './rooms-report.ts';
import {
  CROWDED_ROOMS,
  LIST_PEOPLE,
  LIST_READERS,
  fillChatLists,
  runSteps,
} from './rooms-steps.ts';
import type { Discussion, RunParts } from './rooms-steps.ts';

const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);
const READY_LIMIT_MS = 60_000;
/** The server's counts of a connection are complete once it has been idle for ten seconds. */
const COUNTS_SETTLE_MS = 11_000;
const COST_MESSAGES = 20;
const SMALL_ROOM = 10;
const FILL_RATE = 5;
const USAGE =
  'usage: tsx scripts/perf/rooms.ts --server-url <postgres url> [--out <file>] [--members <n>] [--apps <n,n>] [--rates <n,n>] [--minutes <n>] [--fill <n>] [--joins <n>] [--chats <n>] [--delay-ms <n>] [--only rush]';

export type RoomsArgs = {
  serverUrl: string;
  out: string | null;
  members: number;
  apps: number[];
  rates: number[];
  minutes: number;
  fill: number;
  /** People who join one room at one moment. */
  joins: number;
  /** Discussions in the long lists of chats. */
  chats: number;
  delayMs: number;
  onlyRush: boolean;
};

/** A bad argument; its message names the flag and never repeats a value. */
export class RoomsArgsError extends Error {}

/** The first members have a session: each app has one, and so has everybody of the full group. */
const signedInOf = ({ apps }: Pick<RoomsArgs, 'apps'>): number =>
  Math.max(...apps, GROUP_MEMBER_LIMIT);

export function parseRoomsArgs(argv: readonly string[]): RoomsArgs {
  const given = new Map<string, string>();
  for (let at = 0; at < argv.length; at += 2) {
    const [flag, value] = [argv[at] ?? '', argv[at + 1]];
    if (value === undefined) {
      throw new RoomsArgsError(`${flag} needs a value`);
    }
    given.set(flag, value);
  }
  const take = (flag: string, otherwise: string): string => {
    const value = given.get(flag) ?? otherwise;
    given.delete(flag);
    return value;
  };
  const numbers = (flag: string, otherwise: string, least: number, most: number): number[] =>
    take(flag, otherwise)
      .split(',')
      .map((text) => {
        const value = Number(text);
        if (text === '' || Number.isNaN(value) || value < least || value > most) {
          throw new RoomsArgsError(
            `${flag} takes numbers from ${String(least)} to ${String(most)}`,
          );
        }
        return value;
      });
  const one = (flag: string, otherwise: string, least: number, most: number): number =>
    numbers(flag, otherwise, least, most)[0] ?? least;
  const serverUrl = take('--server-url', '');
  if (!URL.canParse(serverUrl) || !LOCAL_HOSTS.has(new URL(serverUrl).hostname)) {
    throw new RoomsArgsError('--server-url takes the address of a server on this machine');
  }
  const out = take('--out', '');
  const only = take('--only', '');
  if (only !== '' && only !== 'rush') {
    throw new RoomsArgsError('--only takes rush');
  }
  const args = {
    serverUrl,
    out: out === '' ? null : out,
    members: one('--members', '99900', 300, DISCUSSION_MEMBER_LIMIT),
    apps: numbers('--apps', '1000,5000', 1, 20_000).sort((a, b) => a - b),
    rates: numbers('--rates', '1,5,20', 1, 100),
    minutes: one('--minutes', '3', 0.05, 30),
    fill: one('--fill', '10000', 0, DISCUSSION_MEMBER_LIMIT),
    joins: one('--joins', '5000', 1, 20_000),
    chats: one('--chats', '2000', 1, 2_000),
    delayMs: one('--delay-ms', '1', 0, 50),
    onlyRush: only === 'rush',
  };
  const [unknown] = given.keys();
  if (unknown !== undefined) {
    throw new RoomsArgsError(`unknown flag ${unknown}`);
  }
  if (Math.max(...args.apps) > args.members || args.fill > args.members) {
    throw new RoomsArgsError('--apps and --fill cannot be more than --members');
  }
  if (args.members - args.joins < signedInOf(args)) {
    throw new RoomsArgsError('--joins leaves too few of --members in the room');
  }
  return args;
}

type Pool = ReturnType<typeof createPool>;

const tokenOf = (n: number): string => String(n).padStart(43, 'A');
const idOf = (n: number): string => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
/** The same id in SQL, of the number `n` of a series. */
const ID = `('00000000-0000-7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid`;

type World = {
  roomId: string;
  smallRoomId: string;
  officeId: string;
  fillOfficeId: string;
  groupId: string;
  adminId: string;
  /** The rooms that are crowded beside the full one. */
  others: Discussion[];
};

/** Made-up people, the rooms of all parts and steps, and the follows of the fill-in. */
async function fillDatabase(pool: Pool, args: RoomsArgs, joiners: number): Promise<World> {
  const people = args.members + joiners + LIST_PEOPLE;
  const signedIn = signedInOf(args);
  const inOthers = args.members - args.joins;
  const world: World = {
    roomId: newId(),
    smallRoomId: newId(),
    officeId: newId(),
    fillOfficeId: newId(),
    groupId: newId(),
    adminId: idOf(people + 1),
    others: Array.from({ length: CROWDED_ROOMS - 1 }, () => ({
      roomId: newId(),
      officeId: newId(),
    })),
  };
  const [jurisdictionId, districtId, smallOfficeId] = [newId(), newId(), newId()];
  await pool.query(
    `insert into users (id, handle, name, email, role, age_method, age_checked_at, onboarding_step,
                        onboarded_at, created_at)
     select ${ID}, 'p' || lpad(n::text, 7, '0'), 'Person ' || n, 'p' || n || '@example.test',
            case when n = $1 + 1 then 'admin' else 'user' end, 'none', now() - interval '60 days',
            'done', now() - interval '60 days', now() - interval '60 days'
     from generate_series(1, $1::int + 1) n`,
    [people],
  );
  await pool.query(
    `insert into sessions (id, user_id, token_hash, platform, last_seen_at, expires_at)
     select gen_random_uuid(), ${ID},
            encode(sha256(convert_to(lpad(n::text, 43, 'A'), 'UTF8')), 'hex'), 'ios', now(),
            now() + interval '30 days'
     from generate_series(1, $1::int) n where n <= $2 or n > $3`,
    [people, signedIn, inOthers],
  );
  await pool.query(
    `insert into jurisdictions (id, source_key, kind, state, name)
     values ($1, 'load:jurisdiction', 'county', 'ZZ', 'Load County')`,
    [jurisdictionId],
  );
  await pool.query(
    `insert into districts (id, source_key, jurisdiction_id, level, geometry_quality, name)
     values ($1, 'load:district', $2, 'county', 'county_approx', 'Load District')`,
    [districtId, jurisdictionId],
  );
  const offices = [
    world.officeId,
    smallOfficeId,
    world.fillOfficeId,
    ...world.others.map(({ officeId }) => officeId),
  ];
  for (const [n, id] of offices.entries()) {
    await pool.query(
      `insert into offices (id, source_key, title, slug, placeholder, seats, office_type_id,
                            jurisdiction_id, district_id, state)
       select $1, 'load:office:' || $2, 'Load Office ' || $2, 'load-office-' || $2, false, 1,
              (select id from office_types order by id limit 1), $3, $4, 'ZZ'`,
      [id, String(n), jurisdictionId, districtId],
    );
  }
  const fillRoom = async (id: string, officeId: string | null, count: number): Promise<void> => {
    if (officeId === null) {
      await createDb(pool).transaction((tx) =>
        insertGroupRoom(tx, { roomId: id, name: 'Load group', now: new Date() }),
      );
    } else {
      await pool.query(
        `insert into rooms (id, kind, subject_kind, subject_id) values ($1, 'discussion', 'office', $2)`,
        [id, officeId],
      );
    }
    await pool.query(
      `insert into room_seats (room_id, member_limit, active_count) values ($1, $2, $3)`,
      [id, officeId === null ? GROUP_MEMBER_LIMIT : DISCUSSION_MEMBER_LIMIT, count],
    );
    await pool.query(
      `insert into room_members (room_id, user_id, role, entry)
       select $1, ${ID}, case when $3 and n = 1 then 'owner' else 'member' end,
              case when not $3 then 'discuss' when n = 1 then 'created' else 'invite' end
       from generate_series(1, $2::int) n`,
      [id, count, officeId === null],
    );
  };
  await fillRoom(world.roomId, world.officeId, args.members);
  await fillRoom(world.smallRoomId, smallOfficeId, SMALL_ROOM);
  await fillRoom(world.groupId, null, GROUP_MEMBER_LIMIT);
  for (const { roomId, officeId } of world.others) {
    await fillRoom(roomId, officeId, inOthers);
  }
  await fillChatLists(pool, {
    chats: args.chats,
    ids: Array.from({ length: LIST_PEOPLE }, (_, n) => idOf(people - LIST_PEOPLE + 1 + n)),
    place: { jurisdictionId, districtId },
  });
  await pool.query(
    `insert into follows (follower_id, target_type, target_id, created_at)
     select ${ID}, 'office', $1, now() - interval '30 days' from generate_series(1, $2::int) n`,
    [world.fillOfficeId, args.fill],
  );
  await pool.query(
    `update app_flags set enabled = true where key in ('room_joins_open', 'room_sends_open')`,
  );
  for (const name of JOB_NAMES) {
    await pool.query(`select pgboss.create_queue($1, $2::jsonb)`, [
      name,
      JSON.stringify({ policy: JOB_POLICIES[name] }),
    ]);
  }
  await pool.query('vacuum analyze');
  return world;
}

/** Listens on a port that nothing else uses, and returns it. */
async function listenAnywhere(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('No port was given.');
  }
  return address.port;
}

/** A way to the database on which each question takes `delayMs` longer, as from one machine to another. */
async function distantServer(
  serverUrl: string,
  delayMs: number,
): Promise<{ port: number; end: () => void }> {
  const target = new URL(serverUrl);
  const server = createServer((from) => {
    const to = connect(Number(target.port === '' ? 5432 : target.port), target.hostname);
    from.setNoDelay(true);
    to.setNoDelay(true);
    from.on('data', (chunk) => {
      setTimeout(() => to.write(chunk), delayMs);
    });
    to.pipe(from);
    const end = (): void => {
      from.destroy();
      to.destroy();
    };
    for (const socket of [from, to]) {
      socket.on('close', end);
      socket.on('error', end);
    }
  });
  const port = await listenAnywhere(server);
  return { port, end: () => server.close() };
}

async function startApi(databaseUrl: string): Promise<{ api: ChildProcess; baseUrl: string }> {
  const probe = createServer();
  const port = await listenAnywhere(probe);
  await new Promise((resolve) => probe.close(resolve));
  const baseUrl = `http://localhost:${String(port)}`;
  const root = repoRoot();
  const env = stackEnv({
    mode: 'seeded',
    role: 'api',
    base: process.env,
    reviewCode: null,
  });
  const api = spawn(
    process.execPath,
    ['--enable-source-maps', join(root, 'apps/api/dist/server.js')],
    {
      env: {
        ...env,
        DATABASE_URL: databaseUrl,
        PORT: String(port),
        PUBLIC_URL: baseUrl,
        LOG_LEVEL: 'error',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  // The report counts who was refused; a line for each of them would bury every other error.
  createInterface({ input: api.stdout }).on('line', (line) => {
    if (!line.includes('"errorCode":"unavailable"')) {
      console.log(line);
    }
  });
  const deadline = Date.now() + READY_LIMIT_MS;
  while (Date.now() < deadline && api.exitCode === null) {
    const answer = await fetch(`${baseUrl}/readyz`).catch(() => null);
    if (answer?.ok === true) {
      return { api, baseUrl };
    }
    await sleep(500);
  }
  api.kill('SIGKILL');
  throw new Error('The API did not start.');
}

const execFileAsync = promisify(execFile);

/** Seconds of processor time a process has used; null where the system does not say. */
function cpuSeconds(pid: number): number | null {
  try {
    const after =
      readFileSync(`/proc/${String(pid)}/stat`, 'utf8')
        .split(') ')[1]
        ?.split(' ') ?? [];
    return (Number(after[11]) + Number(after[12])) / 100;
  } catch {
    return null;
  }
}

/** Looks at the server and its connections once a second, until it is ended. */
function watchServer(
  pool: Pool,
  pid: number,
): () => Promise<{
  connections: { open: number; busy: number };
  memoryMb: number;
  cpu: number | null;
}> {
  const connections = { open: 0, busy: 0 };
  let memoryMb = 0;
  const watching = new AbortController();
  const [start, before] = [performance.now(), cpuSeconds(pid)];
  const looking = (async () => {
    while (!watching.signal.aborted) {
      const { rows } = await pool.query<{ open: number; busy: number }>(
        `select count(*)::int as open, (count(*) filter (where state <> 'idle'))::int as busy
         from pg_stat_activity
         where datname = current_database() and application_name not like 'perf%'
           and backend_type = 'client backend'`,
      );
      connections.open = Math.max(connections.open, rows[0]?.open ?? 0);
      connections.busy = Math.max(connections.busy, rows[0]?.busy ?? 0);
      const { stdout } = await execFileAsync('ps', ['-o', 'rss=', '-p', String(pid)]);
      memoryMb = Math.max(memoryMb, Math.round(Number(stdout.trim()) / 1024));
      await sleep(1_000);
    }
  })();
  return async () => {
    watching.abort();
    await looking;
    const after = cpuSeconds(pid);
    const seconds = (performance.now() - start) / 1_000;
    return {
      connections,
      memoryMb,
      cpu: before === null || after === null ? null : (after - before) / seconds,
    };
  };
}

type Counts = { read: number; written: number };

async function databaseCounts(pool: Pool): Promise<Counts> {
  await sleep(COUNTS_SETTLE_MS);
  const { rows } = await pool.query<{ read: string; written: string }>(
    `select (select sum(seq_tup_read + coalesce(idx_tup_fetch, 0)) from pg_stat_user_tables)
              + (select sum(idx_tup_read) from pg_stat_user_indexes) as read,
            (select sum(n_tup_ins + n_tup_upd + n_tup_del) from pg_stat_user_tables) as written`,
  );
  return { read: Number(rows[0]?.read), written: Number(rows[0]?.written) };
}

/** What one message costs in a small room and in the full one, with no app open. */
async function messageCost(
  pool: Pool,
  baseUrl: string,
  world: World,
  writers: readonly Account[],
): Promise<{ small: MessageCost; large: MessageCost; smallMembers: number }> {
  const listener = await pool.connect();
  let notices = 0;
  listener.on('notification', () => {
    notices += 1;
  });
  await listener.query(`listen ${OS_EVENTS_CHANNEL}`);
  const write = async (roomId: string, count: number): Promise<void> => {
    for (let n = 0; n < count; n += 1) {
      const answer = await fetch(`${baseUrl}/v1/rooms/${roomId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${writers[n % writers.length]?.token ?? ''}`,
          'X-OS-Client': 'ios/1.4.0',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sendKey: newId(), epoch: 1, body: `Quiet ${String(n)}` }),
      });
      if (!answer.ok) {
        throw new Error(`A message of the quiet room was answered with ${String(answer.status)}.`);
      }
    }
  };
  const costOf = async (roomId: string): Promise<MessageCost> => {
    await write(roomId, 1);
    const before = await databaseCounts(pool);
    notices = 0;
    await write(roomId, COST_MESSAGES);
    const heard = notices;
    const after = await databaseCounts(pool);
    const each = (total: number): number => Math.round(total / COST_MESSAGES);
    return {
      rowsRead: each(after.read - before.read),
      rowsWritten: each(after.written - before.written),
      notices: each(heard),
    };
  };
  try {
    return {
      small: await costOf(world.smallRoomId),
      large: await costOf(world.roomId),
      smallMembers: SMALL_ROOM,
    };
  } finally {
    listener.release(true);
  }
}

/** The job of the fill-in, as the worker runs it, until the run has ended. */
async function runFill(pool: Pool, world: World, people: number): Promise<FillResult> {
  const db = createDb(pool);
  const clock = { now: () => new Date() };
  const run = async (mode: 'dry' | 'run'): Promise<void> => {
    const waiting: string[] = [];
    const enqueue = (): Promise<null> => {
      waiting.push('rooms.fill');
      return Promise.resolve(null);
    };
    const started = await db.transaction((tx) =>
      startBackfill(tx, { adminId: world.adminId, now: clock.now(), enqueue }, mode),
    );
    if (typeof started === 'string') {
      throw new Error(`The fill-in did not start: ${started}.`);
    }
    const context = {
      db,
      enqueue,
      now: clock.now,
      flags: createFlagReader(db, clock),
      signal: new AbortController().signal,
      log: createLogger({ service: 'worker', level: 'error' }),
      job: { isFinalAttempt: true },
    } as unknown as Parameters<typeof roomsFill.handle>[1]; // the rest of a context is not asked for
    while (waiting.pop() !== undefined) {
      await roomsFill.handle({}, context);
      await sleep(1_000);
    }
  };
  await run('dry');
  const start = performance.now();
  await run('run');
  const seconds = Math.round((performance.now() - start) / 1_000);
  const { rows } = await pool.query<{ joined: number }>(
    `select active_count as joined from room_seats s join rooms r on r.id = s.room_id
     where r.subject_id = $1`,
    [world.fillOfficeId],
  );
  return { people, joined: rows[0]?.joined ?? 0, seconds };
}

async function measure(args: RoomsArgs): Promise<RoomsReport> {
  const name = `perf_rooms_${String(Date.now())}`;
  const urlOf = (database: string, port?: number): string => {
    const url = new URL(args.serverUrl);
    url.pathname = `/${database}`;
    if (port !== undefined) {
      url.host = `127.0.0.1:${String(port)}`;
    }
    return url.href;
  };
  const server = createPool(args.serverUrl, { max: 1, applicationName: 'perf-server' });
  await server.query(`create database ${name}`);
  const pool = createPool(urlOf(name), { max: 5, applicationName: 'perf-rooms' });
  let api: ChildProcess | null = null;
  let crowd: Crowd | null = null;
  let endProxy: (() => void) | null = null;
  try {
    await runMigrations(urlOf(name));
    const seconds = Math.ceil(args.minutes * 60);
    // The parts of the full room: each rate with each number of apps, the fill-in and two steps.
    const parts = args.apps.length * args.rates.length + 3;
    const joiners = parts * seconds;
    const world = await fillDatabase(pool, args, joiners);
    const accounts = (from: number, count: number): Account[] =>
      Array.from({ length: count }, (_, index) => ({ token: tokenOf(from + index) }));
    const distant = await distantServer(args.serverUrl, args.delayMs);
    endProxy = distant.end;
    const started = await startApi(urlOf(name, distant.port));
    api = started.api;
    const { baseUrl } = started;
    const pid = api.pid ?? 0;
    const cost = await messageCost(pool, baseUrl, world, accounts(1, SMALL_ROOM));
    crowd = new Crowd({
      baseUrl,
      roomId: world.roomId,
      officeId: world.officeId,
      groupId: world.groupId,
      members: accounts(1, Math.max(...args.apps)),
      groupMembers: 50,
      joiners: accounts(args.members + 1, joiners),
    });
    const open = crowd;
    const run: RunParts = async (together, perSecond, readers) => {
      const ended = watchServer(pool, pid);
      const results = await Promise.all(
        together.map(({ crowd: one, roomId }) =>
          one.run({
            perSecond,
            seconds,
            ...(readers === undefined ? {} : { readers }),
            newestRevision: async () => {
              const { rows } = await pool.query<{ revision: string }>(
                'select revision from rooms where id = $1',
                [roomId],
              );
              return Number(rows[0]?.revision);
            },
          }),
        ),
      );
      const watched = await ended();
      return together.map(({ name: part, apps }, n) => {
        const result = results[n];
        if (result === undefined) {
          throw new Error('A room has no result.');
        }
        const label = `${part}, ${String(perSecond)} a second`;
        console.log(`rooms: ${label} done`);
        return { name: label, apps, perSecond, seconds, ...result, ...watched };
      });
    };
    const fullRoom = (apps: number, more = ''): Parameters<RunParts>[0][number] => ({
      crowd: open,
      roomId: world.roomId,
      name: `${String(apps)} apps${more}`,
      apps,
    });
    const phases: PhaseResult[] = [];
    let fill: FillResult | null = null;
    for (const [index, apps] of args.onlyRush ? [] : args.apps.entries()) {
      await open.openApps(apps);
      for (const perSecond of args.rates) {
        phases.push(...(await run([fullRoom(apps)], perSecond)));
      }
      if (index === 0 && args.fill > 0) {
        const filling = runFill(pool, world, args.fill);
        phases.push(...(await run([fullRoom(apps, ', with the fill-in')], FILL_RATE)));
        fill = await filling;
      }
    }
    const steps = await runSteps(
      {
        pool,
        baseUrl,
        seconds,
        full: fullRoom(Math.max(...args.apps)),
        fullOffice: world.officeId,
        others: world.others,
        members: accounts(1, signedInOf(args)),
        readers: accounts(args.members + joiners + 1, LIST_READERS),
        chats: args.chats,
        rushers: accounts(args.members - args.joins + 1, args.joins),
        onlyRush: args.onlyRush,
        run,
      },
      phases,
    );
    return {
      members: args.members,
      minutes: args.minutes,
      databaseDelayMs: args.delayMs,
      phases,
      cost,
      fill,
      steps,
    };
  } finally {
    crowd?.close();
    api?.kill('SIGKILL');
    endProxy?.();
    await pool.end();
    await server.query(`drop database if exists ${name} with (force)`);
    await server.end();
  }
}

async function main(): Promise<number> {
  let args: RoomsArgs;
  try {
    args = parseRoomsArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof RoomsArgsError)) {
      throw error;
    }
    process.stderr.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  const report = await measure(args);
  if (args.out !== null) {
    writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`);
  }
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary === undefined || summary === '') {
    console.log(roomsMarkdown(report));
  } else {
    appendFileSync(summary, roomsMarkdown(report));
  }
  const missed = missedLimits(report);
  for (const line of missed) {
    console.error(`rooms: ${line}`);
  }
  return missed.length === 0 ? 0 : 1;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
