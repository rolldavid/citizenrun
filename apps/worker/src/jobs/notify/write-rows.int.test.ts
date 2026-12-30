import { followRow, newChatRow, notifications } from '@citizenrun/db';
import { getTestDb, insertUser } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';
import type { JobContext } from '../../context.ts';
import { heartbeat, recipientsOf, writePlanned } from './write-rows.ts';

const db = () => getTestDb();

function contextOf() {
  const enqueue = vi.fn(() => Promise.resolve(newId()));
  return { enqueue, ctx: { db: db(), enqueue } as unknown as JobContext };
}

const noEmail = () => null;

describe('writePlanned', () => {
  it('writes a row with its push and its e-mail once, however often it runs', async () => {
    const [me, actor] = [await insertUser(db()), await insertUser(db())];
    const row = followRow({ recipientId: me.id, actorId: actor.id, utcDate: '2027-03-02' });
    const { ctx, enqueue } = contextOf();
    const [recipient] = await recipientsOf(ctx, [me.id]);
    if (recipient === undefined) throw new Error('The recipient is active.');
    const emailFor = (notificationId: string) =>
      ({ template: 'notification', notificationId }) as never;
    expect(await writePlanned(ctx, [{ recipient, row }], emailFor)).toBe(1);
    expect(enqueue.mock.calls.map(([name]: unknown[]) => name)).toEqual([
      'notify.push',
      'notify.email',
    ]);
    expect(await writePlanned(ctx, [{ recipient, row }], emailFor)).toBe(0);
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(await db().select().from(notifications)).toHaveLength(1);
  });

  it('writes the row of a new chat without a push: that of the message is enough', async () => {
    const [me, other] = [await insertUser(db()), await insertUser(db())];
    const { ctx, enqueue } = contextOf();
    const recipient = { userId: me.id, notificationSettings: {} };
    const row = newChatRow({ conversationId: newId(), otherId: other.id });
    expect(await writePlanned(ctx, [{ recipient, row }], noEmail)).toBe(1);
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe('recipientsOf', () => {
  it('reads the settings of active accounts alone', async () => {
    const settings = { message_previews: false } as never;
    const me = await insertUser(db(), { notificationSettings: settings });
    const gone = await insertUser(db(), { status: 'suspended', suspendedAt: new Date() });
    const { ctx } = contextOf();
    expect(await recipientsOf(ctx, [me.id, gone.id])).toEqual([
      { userId: me.id, notificationSettings: settings },
    ]);
    expect(await recipientsOf(ctx, [])).toEqual([]);
  });
});

describe('heartbeat', () => {
  it('says that the job lives, and stops it when the worker goes down', async () => {
    const touch = vi.fn(() => Promise.resolve());
    const stop = new AbortController();
    const ctx = { touch, signal: stop.signal } as unknown as JobContext;
    await heartbeat(ctx);
    stop.abort();
    await expect(heartbeat(ctx)).rejects.toMatchObject({ reason: 'shutdown' });
    expect(touch).toHaveBeenCalledTimes(2);
  });
});
