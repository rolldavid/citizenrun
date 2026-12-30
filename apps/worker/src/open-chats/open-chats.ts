import {
  AUTOMATIC_ADMIN_ID,
  RoomMovedError,
  backfillStatus,
  fillStep,
  insertAdminAction,
  resumeBackfill,
  startBackfill,
  stopFill,
} from '@citizenrun/db';
import type { BackfillStatus, Db, KillSwitchKey } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// Opens and closes the chats of an environment without an admin site (D-1189). Every change leaves the
// row an admin's change leaves, under the id of a change with no admin behind it.

/** The switches of the chats in the order they open; the older follows are added after the first. */
const OF_CHATS = [
  'room_joins_open',
  'room_sends_open',
  'room_files_open',
  'activity_reader_on',
] as const satisfies readonly KillSwitchKey[];
/** Switches the chats need and other parts of the app use too: opened when off, and never closed here. */
const SHARED = ['dms_open', 'uploads_open'] as const satisfies readonly KillSwitchKey[];

/** A load can join or part a person while a step looks at them; the step is then done again. */
const TRIES = 3;

/** It stopped for a reason of its own; the message is fixed text and may be printed. */
export class OpenChatsError extends Error {
  override readonly name = 'OpenChatsError';
}

export type OpenChatsDeps = { db: Db; now: () => Date; print: (line: string) => void };

const wordFor = (enabled: boolean): string => (enabled ? 'on' : 'off');

async function readSwitch(db: Db, key: KillSwitchKey): Promise<boolean> {
  // index: app_flags_pkey
  const [row] = await db.execute<{ enabled: boolean }>(
    sql`select enabled from app_flags where key = ${key}`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('An app_flags row is missing.');
  }
  return row.enabled;
}

async function setSwitch(deps: OpenChatsDeps, key: KillSwitchKey, enabled: boolean): Promise<void> {
  const { db, now, print } = deps;
  const was = await db.transaction(async (tx) => {
    // index: app_flags_pkey
    const [row] = await tx.execute<{ enabled: boolean; message: string | null }>(
      sql`select enabled, message from app_flags where key = ${key} for update`,
      'objects',
    );
    if (row === undefined) {
      throw new Error('An app_flags row is missing.');
    }
    if (row.enabled === enabled) {
      return row.enabled;
    }
    // index: app_flags_pkey
    await tx.execute<never>(
      sql`update app_flags
          set enabled = ${enabled}, updated_by = null, updated_at = ${now().toISOString()}::timestamptz
          where key = ${key}`,
    );
    await insertAdminAction(tx, {
      adminId: AUTOMATIC_ADMIN_ID,
      action: 'app_flag.update',
      target: {
        type: 'app_flag',
        id: key,
        before: { enabled: row.enabled, message: row.message },
        after: { enabled, message: row.message },
      },
    });
    return row.enabled;
  });
  print(`${key}: was ${wordFor(was)}, is ${wordFor(enabled)}`);
}

/** Whether the older follows were ever added; a run after that would find next to nothing. */
async function isFilled(db: Db): Promise<boolean> {
  // A few rows in all.
  const rows = await db.execute<{ one: number }>(
    sql`select 1 as one from room_backfills where mode = 'run' and status = 'done' limit 1`,
    'objects',
  );
  return rows.length > 0;
}

async function step(deps: OpenChatsDeps): Promise<'idle' | 'more' | 'done'> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return (await fillStep(deps.db, deps.now())).state;
    } catch (error) {
      if (!(error instanceof RoomMovedError) || attempt === TRIES) {
        throw error;
      }
    }
  }
}

/** Does every step of the run that is going, here and not in the worker's queue. */
async function finish(deps: OpenChatsDeps, mode: 'dry' | 'run'): Promise<BackfillStatus> {
  const { db, now } = deps;
  for (;;) {
    // Joining switched off stops a real run, as it does in the worker.
    if (mode === 'run' && !(await readSwitch(db, 'room_joins_open'))) {
      await stopFill(db, { status: 'paused', now: now() });
      throw new OpenChatsError('Joining was closed while the older follows were being added.');
    }
    if ((await step(deps)) !== 'more') {
      break;
    }
  }
  const { latest } = await backfillStatus(db, now());
  if (latest?.mode !== mode || latest.status !== 'done') {
    throw new OpenChatsError('The run of the older follows did not end.');
  }
  return latest;
}

const numbersOf = ({ counters }: BackfillStatus): string =>
  Object.entries(counters)
    .map(([name, count]) => `${name} ${count.toString()}`)
    .join(', ');

/** Counts or adds the older follows, and goes on with a run that was cut off or paused. */
async function fill(deps: OpenChatsDeps, mode: 'dry' | 'run'): Promise<void> {
  const { db, now, print } = deps;
  const name = mode === 'dry' ? 'dry run of the fill-in' : 'fill-in';
  // The steps are done here, so nothing is queued.
  const admin = {
    adminId: AUTOMATIC_ADMIN_ID,
    now: now(),
    enqueue: () => Promise.resolve(null),
  };
  const { latest } = await backfillStatus(db, now());
  const isOpen = latest !== null && latest.status !== 'done' && latest.mode === mode;
  if (isOpen) {
    await db.transaction((tx) => resumeBackfill(tx, admin));
  } else {
    const started = await db.transaction((tx) => startBackfill(tx, admin, mode));
    if (typeof started === 'string') {
      throw new OpenChatsError(`The ${name} was refused: ${started}.`);
    }
  }
  const was = latest === null ? 'never run' : `${latest.mode} ${latest.status}`;
  print(`${name}: was ${was}, is done (${numbersOf(await finish(deps, mode))})`);
}

/** Opens the chats: the count, joining, the older follows, writing, files and the reader of Activity. */
export async function openChats(deps: OpenChatsDeps): Promise<void> {
  const { db, now, print } = deps;
  const isDone = await isFilled(db);
  if (isDone) {
    print('fill-in: was done, is done');
  } else {
    const { latest } = await backfillStatus(db, now());
    // A real run that was cut off had its count before it started.
    if (latest?.mode !== 'run') {
      await fill(deps, 'dry');
    }
  }
  const [joins, ...others] = OF_CHATS;
  await setSwitch(deps, joins, true);
  if (!isDone) {
    await fill(deps, 'run');
  }
  for (const key of [...others, ...SHARED]) {
    await setSwitch(deps, key, true);
  }
}

/** Closes them again, the last one opened first. Nobody leaves a chat and nothing written is lost. */
export async function closeChats(deps: OpenChatsDeps): Promise<void> {
  const { db, now, print } = deps;
  for (const key of SHARED) {
    print(`${key}: is ${wordFor(await readSwitch(db, key))}, stays: other parts of the app use it`);
  }
  for (const key of [...OF_CHATS].reverse()) {
    if (
      key === 'room_joins_open' &&
      (await stopFill(db, { status: 'paused', now: now() })) !== null
    ) {
      print('fill-in: was running, is paused');
    }
    await setSwitch(deps, key, false);
  }
}
