import { asc, eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { allowSweep } from './allow-sweep.ts';
import { createEnqueue } from './queue/enqueue.ts';
import { adminActions } from './schema/index.ts';
import { createTestBoss, getTestDb, insertUser } from './testing/index.ts';

it('allowing a sweep queues one run for one place, with its audit row, and never a second', async () => {
  const boss = await createTestBoss();
  const enqueue = createEnqueue(boss);
  const db = getTestDb();
  const adminId = (await insertUser(db)).id;
  const allow = (place: 'chats' | 'incoming', note?: string) =>
    db.transaction((tx) => allowSweep(tx, { adminId, enqueue }, { place, objects: 501 }, note));

  expect(await allow('incoming')).toBe('queued');
  expect(await allow('incoming')).toBe('already_queued');
  const jobs = await boss.findJobs('cleanup.retention');
  expect(jobs.map((job) => job.data)).toEqual([
    { scope: 'weekly', allow: { place: 'incoming', objects: 501 } },
  ]);
  const rows = await db.select().from(adminActions).where(eq(adminActions.adminId, adminId));
  expect(rows.map(({ action, target }) => ({ action, target }))).toEqual([
    {
      action: 'media.sweep_allow',
      target: { type: 'sweep', id: 'incoming', objects: 501, job_id: jobs[0]?.id },
    },
  ]);

  // The other place waits for nobody. What the admin wrote is in the row alone, not in the job.
  expect(await allow('chats', 'Counted by hand.')).toBe('queued');
  const [, chats] = await db
    .select()
    .from(adminActions)
    .where(eq(adminActions.adminId, adminId))
    .orderBy(asc(adminActions.id));
  expect(chats?.target).toMatchObject({ id: 'chats', objects: 501, note: 'Counted by hand.' });
  expect(JSON.stringify(await boss.findJobs('cleanup.retention'))).not.toContain('Counted by hand');
});

it('a sweep that cannot be queued leaves no audit row', async () => {
  const db = getTestDb();
  const adminId = (await insertUser(db)).id;
  const enqueue = () => Promise.reject(new Error('no queue'));
  await expect(
    db.transaction((tx) => allowSweep(tx, { adminId, enqueue }, { place: 'chats', objects: 900 })),
  ).rejects.toThrow('no queue');
  expect(await db.$count(adminActions, eq(adminActions.adminId, adminId))).toBe(0);
});
