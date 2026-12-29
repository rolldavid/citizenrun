import { pushTickets, pushTokens } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertDeclaration,
  insertJurisdiction,
  insertNotification,
  insertOffice,
  insertPushTicket,
  insertPushToken,
  insertUser,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { createCapturePushClient } from '../../lib/push.ts';
import type { PushClient } from '../../lib/push.ts';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { PUSH_RECEIPTS_RETRY_DELAY_SECONDS } from './batching.ts';
import { notifyPush } from './push.ts';
import { notifyPushReceipts } from './push-receipts.ts';

// TEST-push-receipts: receipts read 20 minutes after sending, rows deleted once handled.

const NOW = '2027-03-02T18:20:00.000Z';
const SLACK_MS = 5000;

async function run(ticketRowIds: string[], attempt: 1 | 2, push: PushClient = new FakePush()) {
  return runJob(notifyPushReceipts, { ticketRowIds, attempt }, { clock: new FakeClock(NOW), push });
}

async function ticketIds(): Promise<string[]> {
  const rows = await getTestDb().select({ id: pushTickets.id }).from(pushTickets);
  return rows.map((row) => row.id).sort();
}

async function tokens(): Promise<string[]> {
  const rows = await getTestDb().select({ token: pushTokens.token }).from(pushTokens);
  return rows.map((row) => row.token);
}

function lines(event: string) {
  return captureLogs().lines.filter((line) => line.parsed.event === event);
}

describe('J-notify.push-receipts', () => {
  it('ok receipts delete their rows', async () => {
    const db = getTestDb();
    const first = await insertPushTicket(db);
    const second = await insertPushTicket(db);
    const push = new FakePush();
    const result = await run([first.id, second.id], 1, push);
    expect(result.outcome, String(result.error)).toBe('completed');
    expect(push.receiptQueries).toEqual([
      expect.arrayContaining([first.ticketId, second.ticketId]),
    ]);
    expect(await ticketIds()).toEqual([]);
    expect(await tokens()).toHaveLength(2);
    expect(await peekQueue('notify.push-receipts')).toEqual([]);
    expect(lines('push.receipts').map((line) => line.parsed)).toEqual([
      expect.objectContaining({ ok: 2, errors: 0, missing: 0, attempt: 1 }),
    ]);
  });

  it('dead on the receipt', async () => {
    const db = getTestDb();
    const device = await insertPushToken(db);
    const dead = await insertPushTicket(db, { token: device.token });
    const other = await insertPushTicket(db, { token: device.token });
    const elsewhere = await insertPushTicket(db);
    const push = new FakePush();
    push.setReceipt(dead.ticketId, 'DeviceNotRegistered');
    // The token's other ticket is not in this job; it goes with the token.
    await run([dead.id, elsewhere.id], 1, push);
    expect(await tokens()).not.toContain(device.token);
    expect(await ticketIds()).toEqual([]);
    expect(other.token).toBe(device.token);
  });

  it('credential errors alert', async () => {
    const db = getTestDb();
    const first = await insertPushTicket(db);
    const second = await insertPushTicket(db);
    const push = new FakePush();
    push.setReceipt(first.ticketId, 'InvalidCredentials');
    push.setReceipt(second.ticketId, 'MismatchSenderId');
    await run([first.id, second.id], 1, push);
    expect((await peekQueue('ops.alert')).map((job) => job.data)).toEqual([
      { kind: 'push_credentials', values: {} },
    ]);
    expect(await ticketIds()).toEqual([]);
    expect(await tokens()).toHaveLength(2);
  });

  it('other receipt errors are logged and deleted', async () => {
    const db = getTestDb();
    const ticket = await insertPushTicket(db);
    const push = new FakePush();
    push.setReceipt(ticket.ticketId, 'MessageTooBig');
    await run([ticket.id], 1, push);
    const errors = lines('push.receipt_error');
    expect(errors.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ level: 'warn', errorCode: 'MessageTooBig' }),
    ]);
    expect(errors[0]?.raw).not.toContain(ticket.token);
    expect(errors[0]?.raw).not.toContain(ticket.ticketId);
    expect(await ticketIds()).toEqual([]);
  });

  it('missing receipts retry once', async () => {
    const db = getTestDb();
    const answered = await insertPushTicket(db);
    const missing = await insertPushTicket(db);
    const push = new FakePush();
    push.setReceipt(missing.ticketId, 'missing');
    await run([answered.id, missing.id], 1, push);
    const retry = await peekQueue('notify.push-receipts');
    expect(retry.map((job) => job.data)).toEqual([{ ticketRowIds: [missing.id], attempt: 2 }]);
    const due = Date.now() + PUSH_RECEIPTS_RETRY_DELAY_SECONDS * 1000;
    expect(Math.abs((retry[0]?.startAfter.getTime() ?? 0) - due)).toBeLessThan(SLACK_MS);
    expect(await ticketIds()).toEqual([missing.id]);

    await run([missing.id], 2, push);
    // Left for the retention job: the row stays and nothing more is queued.
    expect(await ticketIds()).toEqual([missing.id]);
    expect((await peekQueue('notify.push-receipts')).map((job) => job.id)).toEqual(
      retry.map((job) => job.id),
    );
    expect(lines('push.receipts').map((line) => line.parsed)).toEqual([
      expect.objectContaining({ ok: 1, missing: 1, attempt: 1 }),
      expect.objectContaining({ ok: 0, missing: 1, attempt: 2 }),
    ]);
  });

  it('rows already handled are skipped', async () => {
    const push = new FakePush();
    const result = await run([newId(), newId()], 1, push);
    expect(result.outcome).toBe('completed');
    expect(push.receiptQueries).toEqual([]);
  });

  it('the capture client answers ok', async () => {
    const db = getTestDb();
    const jurisdiction = await insertJurisdiction(db, { name: 'Fixture County', state: 'ZZ' });
    const office = await insertOffice(db, { jurisdictionId: jurisdiction.id });
    const user = await insertUser(db);
    await insertPushToken(db, { userId: user.id, timezone: 'America/Chicago' });
    const own = await insertDeclaration(db, {
      userId: user.id,
      officeId: office.id,
      public: true,
    });
    const notification = await insertNotification(db, {
      userId: user.id,
      type: 'deadline_changed',
      target: {
        type: 'office',
        id: office.id,
        office_id: office.id,
        declaration_id: own.id,
        bundle_id: null,
        fields: ['fee_cents'],
        old: [5000],
        new: [7500],
      },
    });
    const capture = createCapturePushClient();
    const sent = await runJob(
      notifyPush,
      { kind: 'notification', notificationId: notification.id, sessionIds: null },
      { clock: new FakeClock('2027-03-02T18:00:00.000Z'), push: capture },
    );
    expect(sent.outcome, String(sent.error)).toBe('completed');
    const [job] = await peekQueue('notify.push-receipts');
    const payload = job?.data as { ticketRowIds: string[]; attempt: 1 };
    expect(await ticketIds()).toEqual(payload.ticketRowIds);
    const result = await run(payload.ticketRowIds, 1, capture);
    expect(result.outcome, String(result.error)).toBe('completed');
    expect(await ticketIds()).toEqual([]);
  });

  it('an outage is retried', async () => {
    const db = getTestDb();
    const ticket = await insertPushTicket(db);
    const push = new FakePush();
    push.failNext();
    const result = await run([ticket.id], 1, push);
    expect(result.outcome).toBe('failed');
    expect(await ticketIds()).toEqual([ticket.id]);
  });

  // The same job twice reads the receipts once.
  it('is idempotent', async () => {
    const db = getTestDb();
    const ticket = await insertPushTicket(db);
    const push = new FakePush();
    await run([ticket.id], 1, push);
    await run([ticket.id], 1, push);
    expect(push.receiptQueries).toHaveLength(1);
  });
});
