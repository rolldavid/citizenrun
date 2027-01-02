import { getTestDb } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import { openProtected, refused } from '../../testing/protected-chats.ts';
import { TestPhone } from '../../testing/protected-phone.ts';

// The worker alone says that a database is the newest there was, and until then no switch opens a chat.

it('a server that starts on a database put back answers no device, though the switch is on', async () => {
  await openProtected(true);
  const ann = await TestPhone.ready(await createTestApp());
  await ann.took(await ann.get('/chat-devices'));

  // As a backup has it: written in an earlier start of the database.
  await getTestDb().execute(sql`update restore_mark set database_start = '1767225600.000000 5'`);
  const restarted = await createTestApp();
  const { auth } = ann;
  const get = (path: string) => restarted.request.get(`/v1${path}`, { auth });
  await refused(await get('/chat-devices'), 'protected_paused');
  await refused(await get('/chat-queues'), 'protected_paused');
  const body = ann.packages(1);
  await refused(
    await restarted.request.post('/v1/chat-devices/packages', { auth, body }),
    'protected_paused',
  );
  const me = await ann.took<{ flags: { protectedChats: { enabled: boolean } } }>(await get('/me'));
  expect(me.flags.protectedChats.enabled).toBe(false);
});

it('a server that has read the switches before answers nobody either', async () => {
  await openProtected(true);
  const ann = await TestPhone.ready(await createTestApp());
  await getTestDb().execute(sql`update restore_mark set database_start = '1767225600.000000 5'`);
  await refused(await ann.get('/chat-queues'), 'protected_paused');
  const body = ann.packages(1);
  await refused(await ann.post('/chat-devices/packages', body), 'protected_paused');
});
