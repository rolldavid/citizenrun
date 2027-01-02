import { insertLoadingBundle } from '@citizenrun/db/bundle';
import {
  fixtureFilingRow,
  fixtureFilingSource,
  fixtureVersion,
  getTestDb,
  insertDiscussion,
  insertFollow,
  insertRoomMember,
  insertRoomMessage,
  insertUser,
  resetStorage,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
} from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { bundleLoad } from '../jobs/bundle/load.ts';
import { runJob, runQueued } from '../testing/job.ts';

// Chats and the loads of public data share a database and nothing else: the same loads leave the same
// rows, whether the chats are closed, open with people writing while a load runs, or paused.

const TODAY = '2027-01-15';
const SEAT = 'zz-fixture-seat-001';
const SWITCHES = ['room_joins_open', 'room_sends_open', 'room_files_open', 'activity_reader_on'];
const PEOPLE = 5;

type Chats = 'closed' | 'open' | 'paused';
/** The rows of a table, each as its text, in one order. */
type Rows = Record<string, string[]>;

const clock = new FakeClock(new Date(`${TODAY}T06:00:00Z`));

async function setSwitches(open: Chats): Promise<void> {
  for (const key of SWITCHES) {
    const enabled = open === 'open' || (open === 'paused' && key === 'activity_reader_on');
    await getTestDb().execute(sql`update app_flags set enabled = ${enabled} where key = ${key}`);
  }
}

async function load(
  minute: number,
  status: 'committee_registered' | 'filed' | 'withdrawn' | null,
): Promise<void> {
  const filings =
    status === null
      ? []
      : [
          fixtureFilingRow({
            officeHint: SEAT,
            raw: {
              name: 'Fixture Quill',
              first_name: 'Fixture',
              last_name: 'Quill',
              election_date: '2027-08-03',
              status,
            },
          }),
        ];
  const version = fixtureVersion(`${TODAY}T06:0${String(minute)}:00Z`, 'full');
  await writeFixtureBundle({
    version,
    files: { ...zzBundle({ today: TODAY, results: 1 }), filings },
    geometry: zzGeometry(),
    filingSources: status === null ? [] : [fixtureFilingSource('zz-list', 1)],
  });
  const bundleId = await getTestDb().transaction((tx) =>
    insertLoadingBundle(tx, { version, kind: 'full' }),
  );
  if (bundleId === null) throw new Error('A bundle of this version already exists.');
  const { outcome, error } = await runJob(bundleLoad, { bundleId, mode: 'new' }, { clock });
  expect(outcome, String(error)).toBe('completed');
  const matched = await runQueued({ queues: ['filings.match'], clock });
  expect(matched.map((run) => run.outcome)).toEqual(['completed']);
}

/** What the test itself writes: who there is, what they follow and say, and the switches. */
const NOT_LOADED = [
  'app_flags',
  'auth_identities',
  'follows',
  'room_members',
  'room_messages',
  'room_seats',
  'rooms',
  // Rows of the migrations, which every test sets again.
  'state_rules',
  'users',
];
/** What is new in each run whatever the chats do: the id a load draws, and the beat of the worker. */
const DRAWN: Readonly<Record<string, string>> = {
  data_bundles: 'id',
  bundle_changes: 'bundle_id',
  // Written every few seconds. The mark itself and the start of the database are compared: no load moves them.
  restore_mark: 'updated_at',
};

/** Every table of the application with its rows, but for those the test writes. */
async function everything(): Promise<Rows> {
  const db = getTestDb();
  // The rows of one statement get their running numbers in the order they happen to be written. An
  // area may be drawn from any of its corners: each is read in the one form equal areas share.
  const tables = await db.execute<{ name: string; numbers: string[]; areas: string[] }>(
    sql`select c.relname as name,
               array(select a.attname::text from pg_attribute a
                     where a.attrelid = c.oid and a.attidentity <> '') as numbers,
               array(select a.attname::text from pg_attribute a join pg_type y on y.oid = a.atttypid
                     where a.attrelid = c.oid and y.typname = 'geometry' and not a.attisdropped
                     order by a.attnum) as areas
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
          and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass
                            and d.objid = c.oid and d.deptype = 'e')
        order by c.relname`,
    'objects',
  );
  const rows: Rows = {};
  for (const { name, numbers, areas } of tables) {
    if (NOT_LOADED.includes(name)) continue;
    // The clock of the database is as new in each run.
    const drawn = ['created_at', ...numbers, DRAWN[name] ?? ''];
    const inOneForm = areas.map(
      (area) =>
        sql`|| jsonb_build_object(${area}::text, st_astext(st_normalize(t.${sql.identifier(area)})))`,
    );
    const found = await db.execute<{ row: string }>(
      sql`select ((to_jsonb(t) - ${sql.param(drawn)}::text[])
                  ${sql.join(inOneForm, sql` `)})::text as row
          from ${sql.identifier(name)} t`,
      'objects',
    );
    rows[name] = found.map(({ row }) => row).sort();
  }
  return rows;
}

/** The three loads in a database of its own state, and what stands in it after them. */
async function run(chats: Chats): Promise<Rows> {
  const db = getTestDb();
  await resetStorage();
  clock.set(new Date(`${TODAY}T06:00:00Z`));
  await setSwitches(chats);
  await load(1, null);
  const [office] = await db.execute<{ id: string }>(
    sql`select id from offices where slug = ${SEAT}`,
    'objects',
  );
  if (office === undefined) throw new Error('The office was not loaded.');
  const people: string[] = [];
  for (let n = 0; n < PEOPLE; n += 1) {
    const { id } = await insertUser(db);
    await insertFollow(db, { followerId: id, targetType: 'office', targetId: office.id });
    people.push(id);
  }
  if (chats === 'closed') {
    await load(2, 'filed');
    await load(3, 'withdrawn');
    return everything();
  }
  const room = await insertDiscussion(db, { kind: 'office', id: office.id });
  for (const userId of people) await insertRoomMember(db, room.id, userId);
  let written = 0;
  const say = async (): Promise<void> => {
    await insertRoomMessage(db, { roomId: room.id, senderId: people[written % PEOPLE] ?? '' });
    written += 1;
  };
  await say();
  await load(2, 'filed');
  // While the chats are open somebody writes for as long as the load takes.
  let loading = chats === 'open';
  const writing = (async () => {
    while (loading) await say();
  })();
  await load(3, 'withdrawn');
  loading = false;
  await writing;
  if (chats === 'open') expect(written).toBeGreaterThan(5);
  return everything();
}

const left = new Map<string, Rows>();

it.each([
  ['closed', 'closed'],
  ['closed again', 'closed'],
  ['open', 'open'],
  ['paused', 'paused'],
] as const)('the loads with chats %s', { timeout: 120_000 }, async (name, chats) => {
  left.set(name, await run(chats));
});

it('the loads left the same rows, down to the last column', () => {
  const closed = left.get('closed');
  if (closed === undefined) throw new Error('The first run left nothing.');
  // The tables a page about an office reads are among them, and the last load is in them.
  for (const table of ['offices', 'elections', 'officeholders', 'people', 'results', 'districts']) {
    expect(closed[table]?.length, table).toBeGreaterThan(0);
  }
  expect(closed['candidacies']?.join()).toContain('"status": "withdrawn"');
  for (const name of ['closed again', 'open', 'paused']) {
    expect(left.get(name), name).toEqual(closed);
  }
});
