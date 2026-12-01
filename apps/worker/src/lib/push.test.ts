import { createLogger } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { Expo } from 'expo-server-sdk';
import type { ExpoPushMessage, ExpoPushTicket } from 'expo-server-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RetryableJobError } from '../jobs/types.ts';
import { testWorkerEnv } from '../testing/env.ts';
import { OUTBOUND_HOSTS } from './outbound-fetch.ts';
import {
  CAPTURE_PUSH_KEEP,
  EXPO_PUSH_HOST,
  PUSH_CHUNK_SIZE,
  createCapturePushClient,
  createExpoPushClient,
  createPushClient,
} from './push.ts';
import type { PushMessage } from './push.ts';

// A visibly fake token, never a real one.
const FIXTURE_ACCESS_TOKEN = 'fixture-expo-token-0001';

function token(n: number): string {
  return `ExponentPushToken[fixture-${String(n)}]`;
}

function message(n: number, overrides: Partial<PushMessage> = {}): PushMessage {
  return {
    to: token(n),
    title: 'Fixture title',
    body: `Fixture body ${String(n)}`,
    data: { url: '/settings', nid: null, t: 'account_notice' },
    ttl: 86_400,
    priority: 'normal',
    collapseId: 'n:account:export_ready',
    channelId: 'account',
    sound: 'default',
    ...overrides,
  };
}

function messages(count: number): PushMessage[] {
  return Array.from({ length: count }, (_, index) => message(index + 1));
}

function fixtureExpo(): Expo {
  return new Expo({ accessToken: FIXTURE_ACCESS_TOKEN });
}

// Tickets whose ids name the token they answer, so their order can be checked.
function okTickets(chunk: ExpoPushMessage[]): ExpoPushTicket[] {
  return chunk.map((sent) => ({ status: 'ok', id: `ticket-${String(sent.to)}` }));
}

function captured(): { raw: string[]; logger: ReturnType<typeof createLogger> } {
  const raw: string[] = [];
  return {
    raw,
    logger: createLogger({
      service: 'worker',
      level: 'debug',
      sink: (line) => {
        raw.push(line);
      },
    }),
  };
}

// Everything written to the console and the standard streams while `run` runs.
async function consoleOutput(run: () => Promise<unknown>): Promise<string> {
  const written: string[] = [];
  const record = (...args: unknown[]): void => {
    written.push(args.map(String).join(' '));
  };
  const spies = [
    vi.spyOn(console, 'log').mockImplementation(record),
    vi.spyOn(console, 'info').mockImplementation(record),
    vi.spyOn(console, 'warn').mockImplementation(record),
    vi.spyOn(console, 'error').mockImplementation(record),
    vi.spyOn(console, 'debug').mockImplementation(record),
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    }),
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    }),
  ];
  try {
    await run().catch(() => undefined);
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
  }
  return written.join('\n');
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the Expo push client', () => {
  it('chunks of 100', async () => {
    const expo = fixtureExpo();
    const send = vi
      .spyOn(expo, 'sendPushNotificationsAsync')
      .mockImplementation((chunk) => Promise.resolve(okTickets(chunk)));
    const tickets = await createExpoPushClient(expo).send(
      messages(250),
      new AbortController().signal,
    );
    expect(PUSH_CHUNK_SIZE).toBe(100);
    expect(send.mock.calls.map(([chunk]) => chunk.length)).toEqual([100, 100, 50]);
    const sentTokens = send.mock.calls.flatMap(([chunk]) => chunk.map((sent) => sent.to));
    expect(sentTokens).toEqual(messages(250).map((sent) => sent.to));
    expect(tickets).toHaveLength(250);
    expect(tickets).toEqual(
      messages(250).map((sent) => ({ status: 'ok', ticketId: `ticket-${sent.to}` })),
    );
  });

  it('maps a message without a title', async () => {
    const expo = fixtureExpo();
    const send = vi
      .spyOn(expo, 'sendPushNotificationsAsync')
      .mockImplementation((chunk) => Promise.resolve(okTickets(chunk)));
    const data = { url: '/office/zz-fixture-office', nid: null, t: 'public_declaration' };
    const untitled = message(1, {
      title: null,
      data,
      ttl: 3_600,
      priority: 'high',
      collapseId: 'n:public_declaration',
      channelId: 'civic',
    });
    await createExpoPushClient(expo).send([untitled, message(2)], new AbortController().signal);
    const [first, second] = send.mock.calls[0]?.[0] ?? [];
    expect(first).toBeDefined();
    expect(Object.hasOwn(first ?? {}, 'title')).toBe(false);
    expect(first).toEqual({
      to: token(1),
      body: 'Fixture body 1',
      data,
      ttl: 3_600,
      priority: 'high',
      collapseId: 'n:public_declaration',
      channelId: 'civic',
      sound: 'default',
    });
    expect(second?.title).toBe('Fixture title');
  });

  it('maps tickets', async () => {
    const expo = fixtureExpo();
    vi.spyOn(expo, 'sendPushNotificationsAsync').mockResolvedValue([
      { status: 'ok', id: 'ticket-ok' },
      { status: 'error', message: 'fixture', details: { error: 'DeviceNotRegistered' } },
      { status: 'error', message: 'fixture', details: { error: 'InvalidCredentials' } },
      {
        status: 'error',
        message: 'fixture',
        // An error string the library's type does not list.
        details: JSON.parse('{"error":"SomethingNew"}') as { error?: 'ExpoError' },
      },
      { status: 'error', message: 'fixture' },
    ]);
    const tickets = await createExpoPushClient(expo).send(
      messages(5),
      new AbortController().signal,
    );
    expect(tickets).toEqual([
      { status: 'ok', ticketId: 'ticket-ok' },
      { status: 'error', code: 'DeviceNotRegistered' },
      { status: 'error', code: 'InvalidCredentials' },
      { status: 'error', code: 'other' },
      { status: 'error', code: 'other' },
    ]);
  });

  it('maps receipts and leaves missing ones out', async () => {
    const expo = fixtureExpo();
    const get = vi.spyOn(expo, 'getPushNotificationReceiptsAsync').mockResolvedValue({
      'ticket-a': { status: 'ok' },
      'ticket-b': {
        status: 'error',
        message: 'fixture',
        details: JSON.parse('{"error":"MismatchSenderId"}') as { error?: 'ExpoError' },
      },
      // Not asked for: never in the answer.
      'ticket-z': { status: 'ok' },
    });
    const receipts = await createExpoPushClient(expo).receipts(
      ['ticket-a', 'ticket-b', 'ticket-c'],
      new AbortController().signal,
    );
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0]?.[0]).toEqual(['ticket-a', 'ticket-b', 'ticket-c']);
    expect(receipts.size).toBe(2);
    expect(receipts.get('ticket-a')).toEqual({ status: 'ok' });
    expect(receipts.get('ticket-b')).toEqual({ status: 'error', code: 'MismatchSenderId' });
    expect(receipts.has('ticket-c')).toBe(false);
  });

  it('an outage is retried', async () => {
    const value = marker();
    const expo = fixtureExpo();
    vi.spyOn(expo, 'sendPushNotificationsAsync').mockRejectedValue(
      new Error(`Expo responded with an error with status code 503: ${value}`),
    );
    vi.spyOn(expo, 'getPushNotificationReceiptsAsync').mockRejectedValue(
      new TypeError(`fetch failed ${value}`),
    );
    const client = createExpoPushClient(expo);
    const signal = new AbortController().signal;
    const errors: unknown[] = [];
    const output = await consoleOutput(async () => {
      errors.push(await rejectionOf(client.send([message(1)], signal)));
      errors.push(await rejectionOf(client.receipts(['ticket-a'], signal)));
    });
    expect(errors).toHaveLength(2);
    for (const error of errors) {
      expect(error).toBeInstanceOf(RetryableJobError);
      expect((error as RetryableJobError).reason).toBe('push_unavailable');
      expect(String(error)).not.toContain(value);
      expect(String((error as Error).stack)).not.toContain(value);
      expect(JSON.stringify(error)).not.toContain(value);
      expect((error as Error).cause).toBeUndefined();
    }
    expect(output).not.toContain(value);
  });

  it('a slow service times out', async () => {
    const expo = fixtureExpo();
    vi.spyOn(expo, 'sendPushNotificationsAsync').mockImplementation(
      () => new Promise<ExpoPushTicket[]>(() => undefined),
    );
    const error = await rejectionOf(
      createExpoPushClient(expo, 20).send([message(1)], new AbortController().signal),
    );
    expect(error).toBeInstanceOf(RetryableJobError);
    expect((error as RetryableJobError).reason).toBe('timeout');
  });

  it('a shutdown abandons the call', async () => {
    const expo = fixtureExpo();
    vi.spyOn(expo, 'sendPushNotificationsAsync').mockImplementation(
      () => new Promise<ExpoPushTicket[]>(() => undefined),
    );
    const controller = new AbortController();
    const pending = rejectionOf(
      createExpoPushClient(expo, 60_000).send([message(1)], controller.signal),
    );
    controller.abort();
    const error = await pending;
    expect(error).toBeInstanceOf(RetryableJobError);
    expect((error as RetryableJobError).reason).toBe('shutdown');
  });

  it('a ticket count that does not match is retried', async () => {
    const expo = fixtureExpo();
    vi.spyOn(expo, 'sendPushNotificationsAsync').mockImplementation((chunk) =>
      Promise.resolve(okTickets(chunk).slice(1)),
    );
    const error = await rejectionOf(
      createExpoPushClient(expo).send(messages(100), new AbortController().signal),
    );
    expect(error).toBeInstanceOf(RetryableJobError);
    expect((error as RetryableJobError).reason).toBe('push_ticket_mismatch');
  });

  it('the push host is the allowed host', async () => {
    // The installed library calls the global fetch, so the request it makes is read here.
    const fetchSpy = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ data: [{ status: 'ok', id: 'ticket-a' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchSpy);
    const tickets = await createExpoPushClient(fixtureExpo()).send(
      [message(1)],
      new AbortController().signal,
    );
    expect(tickets).toEqual([{ status: 'ok', ticketId: 'ticket-a' }]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [input] = fetchSpy.mock.calls[0] ?? [];
    expect(input).toBeDefined();
    const url = new URL(input instanceof Request ? input.url : (input ?? ''));
    expect(url.protocol).toBe('https:');
    expect(url.host).toBe(EXPO_PUSH_HOST);
    expect(Object.values(OUTBOUND_HOSTS)).toContain(url.host);
  });
});

describe('the capture push client', () => {
  it('capture client holds the last fifty and answers ok', async () => {
    const client = createCapturePushClient();
    const signal = new AbortController().signal;
    let tickets: Awaited<ReturnType<typeof client.send>> = [];
    let receipts: Awaited<ReturnType<typeof client.receipts>> = new Map();
    const output = await consoleOutput(async () => {
      tickets = await client.send(messages(60), signal);
      receipts = await client.receipts(['capture-x', 'anything'], signal);
    });
    expect(client.mode).toBe('capture');
    expect(CAPTURE_PUSH_KEEP).toBe(50);
    expect(client.held).toHaveLength(50);
    expect(client.held).toEqual(
      messages(60)
        .slice(10)
        .map((sent) => ({ to: sent.to, title: sent.title, body: sent.body, data: sent.data })),
    );
    expect(tickets).toHaveLength(60);
    const ids = new Set<string>();
    for (const ticket of tickets) {
      expect(ticket.status).toBe('ok');
      if (ticket.status === 'ok') {
        expect(ticket.ticketId).toMatch(/^capture-[0-9a-f-]{36}$/);
        ids.add(ticket.ticketId);
      }
    }
    expect(ids.size).toBe(60);
    expect([...receipts]).toEqual([
      ['capture-x', { status: 'ok' }],
      ['anything', { status: 'ok' }],
    ]);
    expect(output).toBe('');
  });

  it('selects the client from configuration', () => {
    const capture = captured();
    expect(createPushClient(testWorkerEnv(), capture.logger).mode).toBe('capture');
    const expo = captured();
    expect(
      createPushClient(testWorkerEnv({ EXPO_ACCESS_TOKEN: FIXTURE_ACCESS_TOKEN }), expo.logger)
        .mode,
    ).toBe('expo');
    for (const [log, mode] of [
      [capture, 'capture'],
      [expo, 'expo'],
    ] as const) {
      expect(log.raw).toHaveLength(1);
      const line = JSON.parse(log.raw[0] ?? '{}') as Record<string, unknown>;
      expect(line).toMatchObject({ level: 'info', event: 'push.client', mode });
      expect(log.raw.join('\n')).not.toContain(FIXTURE_ACCESS_TOKEN);
    }
  });
});
