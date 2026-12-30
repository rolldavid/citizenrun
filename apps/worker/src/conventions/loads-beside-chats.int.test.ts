import { noteJoinIntent } from '@citizenrun/db';
import { insertLoadingBundle } from '@citizenrun/db/bundle';
import {
  fixtureFilingRow,
  fixtureFilingSource,
  fixtureVersion,
  getTestDb,
  insertFollow,
  insertRoomMessage,
  insertUser,
  resetDb,
  resetStorage,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
} from '@citizenrun/db/testing';
import type { FixtureRows } from '@citizenrun/db/testing';
import type { BFiling, JobName } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';
import { activityRead } from '../jobs/activity/read.ts';
import { bundleLoad } from '../jobs/bundle/load.ts';
import { roomsReconcile } from '../jobs/rooms/reconcile.ts';
import { roomsSweepJoins } from '../jobs/rooms/sweep-joins.ts';
import { QUEUE_REGISTRY } from '../queues.ts';
import { createFakeOutbound } from '../testing/fakes/outbound.ts';
import { runJob, runQueued } from '../testing/job.ts';

// What is on file of offices, elections and people is the same whether the chats are closed, in use, or
// open while the jobs of the rooms and of Activity stand still; and no load asks a source for more.

const TODAY = '2027-01-15';
const START = Date.parse('2027-01-15T06:00:00Z');
const HOUR_MS = 3_600_000;
const SEAT = 'zz-fixture-seat-001';
const GENERAL = '2027-08-03';

type Chats = 'closed' | 'open' | 'stopped';

/** The jobs of the rooms and of Activity. */
const isOfChats = (name: JobName): boolean => name.startsWith('rooms.') || name === 'activity.read';

// The tiles and what overlaps on the map are drawn from the rows compared here.
const EVERY_QUEUE = QUEUE_REGISTRY.map(({ name }) => name).filter(
  (name) => name !== 'tiles.prewarm' && name !== 'places.overlaps',
);

function filing(last: string, status: BFiling['raw']['status']): BFiling {
  return fixtureFilingRow({
    officeHint: SEAT,
    raw: {
      name: `Fixture ${last}`,
      first_name: 'Fixture',
      last_name: last,
      election_date: GENERAL,
      status,
    },
  });
}

/** A first bundle, and one after it in which one withdrew, one is new and an office has another title. */
function bundles(): [FixtureRows, FixtureRows] {
  const before = { ...zzBundle({ today: TODAY, results: 1 }), filings: [filing('Quill', 'filed')] };
  const after = {
    ...zzBundle({ today: TODAY, results: 1 }),
    filings: [filing('Quill', 'withdrawn'), filing('Marrow', 'filed')],
  };
  after.offices = (after.offices ?? []).map((office) =>
    office.source_key === SEAT ? { ...office, title: 'Fixture Seat Renamed' } : office,
  );
  return [before, after];
}

async function publish(minute: number, files: FixtureRows): Promise<string> {
  const version = fixtureVersion(`2027-01-15T06:0${String(minute)}:00Z`, 'full');
  const filingSources = [fixtureFilingSource('zz-list', files.filings?.length ?? 0)];
  await writeFixtureBundle({ version, files, geometry: zzGeometry(), filingSources });
  const id = await getTestDb().transaction((tx) =>
    insertLoadingBundle(tx, { version, kind: 'full' }),
  );
  if (id === null) {
    throw new Error('A bundle of this version already exists.');
  }
  return id;
}

/** What belongs to accounts, chats and Activity; every other table that holds a row is compared. */
const OF_PEOPLE = new Set([
  'activity_reads',
  'app_flags',
  'auth_identities',
  'follows',
  'notifications',
  'room_join_intents',
  'room_members',
  'room_messages',
  'room_seats',
  'rooms',
  'users',
]);

// When a row was written, and the numbers the database counts up as rows are first written, in an order
// no load promises.
const OF_THE_RUN = ['created_at', 'updated_at', 'tile_id'];

/** Every row of every table that holds one, by table, with each load named by its place. */
async function everyRow(loads: readonly string[]): Promise<Map<string, string[]>> {
  const db = getTestDb();
  const tables = await db.execute<{ name: string; shapes: string[] }>(
    sql`select t.table_name as name,
               array(select c.column_name::text from information_schema.columns c
                     where c.table_schema = 'public' and c.table_name = t.table_name
                       and c.udt_name = 'geometry') as shapes
        from information_schema.tables t
        where t.table_schema = 'public' and t.table_type = 'BASE TABLE'
          and t.table_name <> 'spatial_ref_sys'`,
    'objects',
  );
  const all = new Map<string, string[]>();
  for (const { name, shapes } of tables) {
    // One shape can be written from any of its corners on.
    const drawn = shapes.map(
      (shape) =>
        sql` || jsonb_build_object(${shape}::text, st_astext(st_normalize(t.${sql.identifier(shape)})))`,
    );
    const rows = await db.execute<{ row: Record<string, unknown> }>(
      sql`select (to_jsonb(t) - ${sql.param(OF_THE_RUN)}::text[])${sql.join(drawn)} as row
          from ${sql.identifier(name)} t`,
      'objects',
    );
    if (rows.length === 0) {
      continue;
    }
    const written = rows.map(({ row }) => {
      const { id, ...rest } = row;
      return loads.reduce(
        (text, load, n) => text.replaceAll(load, `load ${String(n + 1)}`),
        JSON.stringify(typeof id === 'number' ? rest : row),
      );
    });
    all.set(name, written.sort());
  }
  return all;
}

/** The first bundle and then the second one, with what their jobs do, while people follow and write. */
async function twoLoads(chats: Chats) {
  await resetDb();
  await resetStorage();
  const db = getTestDb();
  const clock = new FakeClock(new Date(START));
  const outbound = createFakeOutbound();
  if (chats !== 'closed') {
    await db.execute(
      sql`update app_flags set enabled = true
          where key in ('room_joins_open', 'room_sends_open', 'activity_reader_on')`,
    );
  }
  const queues = EVERY_QUEUE.filter((name) => chats !== 'stopped' || !isOfChats(name));
  const work = async (): Promise<void> => {
    const ran = await runQueued({ queues, clock, max: 500 });
    expect(ran.filter(({ outcome }) => outcome === 'failed')).toEqual([]);
  };
  const loads: string[] = [];
  const load = async (minute: number, files: FixtureRows): Promise<void> => {
    const bundleId = await publish(minute, files);
    loads.push(bundleId);
    const payload = { bundleId, mode: 'new' as const };
    const { outcome, error } = await runJob(bundleLoad, payload, {
      clock,
      outbound: outbound.fetch,
    });
    expect(outcome, String(error)).toBe('completed');
  };
  const ofChats = async (): Promise<void> => {
    if (chats !== 'stopped') {
      for (const job of [roomsSweepJoins, roomsReconcile, activityRead]) {
        expect((await runJob(job, {}, { clock, outbound: outbound.fetch })).outcome).toBe(
          'completed',
        );
      }
    }
  };
  const [before, after] = bundles();

  await load(1, before);
  await work();
  await ofChats();

  const [office] = await db.execute<{ id: string }>(
    sql`select id from offices where slug = ${SEAT}`,
    'objects',
  );
  const officeId = office?.id ?? '';
  const people: string[] = [];
  for (let n = 0; n < 5; n += 1) {
    const userId = (await insertUser(db)).id;
    people.push(userId);
    await insertFollow(db, { followerId: userId, targetType: 'office', targetId: officeId });
    await db.transaction((tx) =>
      noteJoinIntent(tx, {
        userId,
        subject: { kind: 'office', id: officeId },
        source: 'follow',
        now: clock.now(),
      }),
    );
  }
  await ofChats();
  const [room] = await db.execute<{ id: string }>(sql`select id from rooms`, 'objects');
  const talk = async (): Promise<void> => {
    if (chats === 'open' && room !== undefined) {
      for (let n = 0; n < 50; n += 1) {
        await insertRoomMessage(db, { roomId: room.id, senderId: people[n % 5] ?? '' });
      }
    }
  };

  clock.set(new Date(START + HOUR_MS));
  // The second bundle loads while people write.
  await Promise.all([load(2, after), talk()]);
  await work();
  clock.set(new Date(START + 2 * HOUR_MS));
  await ofChats();
  await work();
  return { rows: await everyRow(loads), calls: outbound.calls };
}

afterEach(() => {
  vi.restoreAllMocks();
});

it('two loads write the same rows with the chats closed, in use, and with their jobs stopped', async () => {
  const asked = vi.spyOn(globalThis, 'fetch');
  const closed = await twoLoads('closed');
  const open = await twoLoads('open');
  const stopped = await twoLoads('stopped');

  // Each run was what its name says.
  const countOf = ({ rows }: typeof closed, name: string): number => rows.get(name)?.length ?? 0;
  const lived = ['room_members', 'room_messages', 'room_join_intents', 'activity_reads'];
  expect(lived.map((name) => countOf(closed, name))).toEqual([0, 0, 5, 0]);
  expect(lived.map((name) => countOf(open, name))).toEqual([5, 50, 0, 2]);
  expect(lived.map((name) => countOf(stopped, name))).toEqual([0, 0, 5, 0]);
  expect(open.rows.get('notifications')?.join()).toContain('candidacy_changed');
  expect(closed.rows.get('offices')?.join()).toContain('Fixture Seat Renamed');
  expect(closed.rows.get('candidacies')?.join()).toContain('withdrawn');

  const civic = ({ rows }: typeof closed) =>
    Object.fromEntries([...rows].filter(([name]) => !OF_PEOPLE.has(name)));
  expect(civic(open)).toEqual(civic(closed));
  expect(civic(stopped)).toEqual(civic(closed));

  // The bundle is all a load reads: no source is asked for anything, in none of the three.
  expect([closed, open, stopped].map(({ calls }) => calls)).toEqual([[], [], []]);
  expect(asked).not.toHaveBeenCalled();
}, 60_000);
