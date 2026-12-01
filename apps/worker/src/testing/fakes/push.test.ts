import { describe, expect, it } from 'vitest';
import { RetryableJobError } from '../../jobs/types.ts';
import type { PushMessage } from '../../lib/push.ts';
import { FakePush } from './push.ts';

function message(n: number): PushMessage {
  return {
    to: `ExponentPushToken[fixture-${String(n)}]`,
    title: null,
    body: `Fixture body ${String(n)}`,
    data: { url: '/activity', nid: null, t: 'public_declaration' },
    ttl: 3_600,
    priority: 'normal',
    collapseId: 'n:public_declaration',
    channelId: 'civic',
    sound: 'default',
  };
}

function messages(count: number): PushMessage[] {
  return Array.from({ length: count }, (_, index) => message(index + 1));
}

const signal = new AbortController().signal;

describe('FakePush', () => {
  it('records messages and chunks', async () => {
    const push = new FakePush();
    const tickets = await push.send(messages(150), signal);
    expect(push.mode).toBe('fake');
    expect(push.chunks).toEqual([100, 50]);
    expect(push.messages).toEqual(messages(150));
    expect(tickets).toHaveLength(150);
    expect(push.issuedTicketIds()).toHaveLength(150);
    expect(push.issuedTicketIds().slice(0, 2)).toEqual(['fake-ticket-1', 'fake-ticket-2']);
    await push.send(messages(1), signal);
    expect(push.chunks).toEqual([100, 50, 1]);
    expect(push.issuedTicketIds().at(-1)).toBe('fake-ticket-151');
  });

  it('answers scripted tickets and receipts', async () => {
    const push = new FakePush();
    push.setTicket(message(2).to, 'DeviceNotRegistered');
    const tickets = await push.send(messages(3), signal);
    expect(tickets).toEqual([
      { status: 'ok', ticketId: 'fake-ticket-1' },
      { status: 'error', code: 'DeviceNotRegistered' },
      { status: 'ok', ticketId: 'fake-ticket-2' },
    ]);
    push.setReceipt('fake-ticket-2', 'missing');
    push.setReceipt('fake-ticket-3', 'InvalidCredentials');
    const receipts = await push.receipts(
      ['fake-ticket-1', 'fake-ticket-2', 'fake-ticket-3'],
      signal,
    );
    expect([...receipts]).toEqual([
      ['fake-ticket-1', { status: 'ok' }],
      ['fake-ticket-3', { status: 'error', code: 'InvalidCredentials' }],
    ]);
    expect(push.receiptQueries).toEqual([['fake-ticket-1', 'fake-ticket-2', 'fake-ticket-3']]);

    push.setAllReceipts('MismatchSenderId');
    const all = await push.receipts(['fake-ticket-1', 'fake-ticket-3'], signal);
    expect([...all.values()]).toEqual([
      { status: 'error', code: 'MismatchSenderId' },
      { status: 'error', code: 'MismatchSenderId' },
    ]);
    push.setAllReceipts('missing');
    expect((await push.receipts(['fake-ticket-1'], signal)).size).toBe(0);
  });

  it('fails on request', async () => {
    const push = new FakePush();
    push.failNext();
    await expect(push.send(messages(1), signal)).rejects.toBeInstanceOf(RetryableJobError);
    expect(push.messages).toHaveLength(0);
    await expect(push.send(messages(1), signal)).resolves.toHaveLength(1);

    push.failNext();
    const error: unknown = await push.receipts(['fake-ticket-1'], signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RetryableJobError);
    expect((error as RetryableJobError).reason).toBe('push_unavailable');
    expect(push.receiptQueries).toHaveLength(0);
    await expect(push.receipts(['fake-ticket-1'], signal)).resolves.toEqual(
      new Map([['fake-ticket-1', { status: 'ok' }]]),
    );
  });

  it('an aborted signal is a shutdown', async () => {
    const push = new FakePush();
    const controller = new AbortController();
    controller.abort();
    const error: unknown = await push.send(messages(1), controller.signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RetryableJobError);
    expect((error as RetryableJobError).reason).toBe('shutdown');
    expect(push.messages).toHaveLength(0);
  });
});
