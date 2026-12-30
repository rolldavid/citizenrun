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
  PUSHES_PER_SECOND,
  PUSH_CHUNK_SIZE,
  createCapturePushClient,
  createExpoPushClient,
  createPushClient,
} from './push.ts';
import type { PushClient, PushMessage } from './push.ts';

// A visibly fake token, never a real one.
const FIXTURE_ACCESS_TOKEN = 'fixture-expo-token-0001';

/** This project as the push service names it, in these tests. */
const OURS = '@fixture/ours';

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
      createExpoPushClient(expo, { timeoutMs: 20 }).send(
        [message(1)],
        new AbortController().signal,
      ),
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
      createExpoPushClient(expo, { timeoutMs: 60_000 }).send([message(1)], controller.signal),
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

  describe('several jobs at once', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    // An answered service that notes when each request came and how many messages it held.
    function recordingExpo() {
      const requests: { at: number; count: number }[] = [];
      const expo = fixtureExpo();
      const started = Date.now();
      vi.spyOn(expo, 'sendPushNotificationsAsync').mockImplementation((chunk) => {
        requests.push({ at: Date.now() - started, count: chunk.length });
        return Promise.resolve(okTickets(chunk));
      });
      return { expo, requests };
    }

    it('share a request, and each gets its own tickets', async () => {
      const { expo, requests } = recordingExpo();
      const client = createExpoPushClient(expo);
      const { signal } = new AbortController();
      const jobs = [[message(1)], [message(2), message(3)], [message(4)]];
      const answers = await Promise.all(jobs.map((job) => client.send(job, signal)));
      expect(requests.map(({ count }) => count)).toEqual([4]);
      expect(answers).toEqual(
        jobs.map((job) => job.map(({ to }) => ({ status: 'ok', ticketId: `ticket-${to}` }))),
      );
    });

    it('never send more messages in a second than the limit, and never split those of one job', async () => {
      vi.useFakeTimers();
      const { expo, requests } = recordingExpo();
      const client = createExpoPushClient(expo);
      const { signal } = new AbortController();
      const sending = Promise.all(
        Array.from({ length: 400 }, () => client.send(messages(3), signal)),
      );
      await vi.runAllTimersAsync();
      expect((await sending).every((tickets) => tickets.length === 3)).toBe(true);
      expect(requests.reduce((sum, { count }) => sum + count, 0)).toBe(1200);
      expect(Math.max(...requests.map(({ count }) => count))).toBe(99);
      for (const { at } of requests) {
        const inTheSecond = requests.filter((one) => one.at >= at && one.at < at + 1000);
        const sent = inTheSecond.reduce((sum, { count }) => sum + count, 0);
        expect(sent).toBeLessThanOrEqual(PUSHES_PER_SECOND + PUSH_CHUNK_SIZE);
      }
      // Two workers run while one takes over from the other; the service takes 600 a second.
      expect(2 * (PUSHES_PER_SECOND + PUSH_CHUNK_SIZE)).toBeLessThanOrEqual(600);
    });

    // A service that refuses each request with one of `refused` in it, and notes the size of every request.
    function refusingExpo(refused: readonly string[], fault: object = {}) {
      const sizes: number[] = [];
      const expo = fixtureExpo();
      vi.spyOn(expo, 'sendPushNotificationsAsync').mockImplementation((chunk) => {
        sizes.push(chunk.length);
        return chunk.some(({ to }) => refused.includes(String(to)))
          ? Promise.reject(Object.assign(new Error('fixture'), { statusCode: 400, ...fault }))
          : Promise.resolve(okTickets(chunk));
      });
      return { client: createExpoPushClient(expo, { project: OURS }), sizes };
    }

    /** What each of `count` jobs of one message came to: its ticket, or why it failed. */
    async function outcomes(client: PushClient, count: number): Promise<string[]> {
      const { signal } = new AbortController();
      const answers = await Promise.allSettled(
        Array.from({ length: count }, (_, n) => client.send([message(n)], signal)),
      );
      return answers.map((answer) => {
        if (answer.status === 'rejected') {
          return answer.reason instanceof RetryableJobError ? answer.reason.reason : 'unknown';
        }
        const [ticket] = answer.value;
        return ticket !== undefined && 'code' in ticket ? ticket.code : 'ok';
      });
    }

    const foreign = [token(3), token(77)];
    const mixed = (details: unknown) => ({ code: 'PUSH_TOO_MANY_EXPERIENCE_IDS', details });
    const ours = Array.from({ length: 100 }, (_, n) => token(n)).filter(
      (each) => !foreign.includes(each),
    );

    it('devices the service lists under another project are named, and the rest is sent once', async () => {
      const { client, sizes } = refusingExpo(
        foreign,
        mixed({ [OURS]: ours, '@fixture/other': foreign.slice(0, 1), '@else/app': [token(77)] }),
      );
      const all = await outcomes(client, 100);
      expect(all.flatMap((one, n) => (one === 'OtherProject' ? [n] : []))).toEqual([3, 77]);
      expect(all.filter((one) => one === 'ok')).toHaveLength(98);
      expect(sizes).toEqual([100, 98]);
    });

    it.each<[string, object]>([
      ['has no list', mixed(undefined)],
      ['lists tokens under no project', mixed([...ours, ...foreign])],
      ['lists something else than tokens', mixed({ [OURS]: ours, '@fixture/other': 2 })],
      ['does not list this project', mixed({ '@fixture/a': ours, '@fixture/other': foreign })],
      [
        'has another code',
        { ...mixed({ [OURS]: ours, '@fixture/other': foreign }), code: 'OTHER' },
      ],
    ])('no device is named when the refusal %s', async (_, fault) => {
      vi.useFakeTimers();
      const { client } = refusingExpo(foreign, fault);
      const sent = outcomes(client, 100);
      await vi.advanceTimersByTimeAsync(10_000);
      const all = await sent;
      expect(all.flatMap((one, n) => (one === 'push_refused' ? [n] : []))).toEqual([3, 77]);
      expect(all.filter((one) => one === 'ok')).toHaveLength(98);
    });

    it('no device is named while this project has no name', async () => {
      const expo = fixtureExpo();
      vi.spyOn(expo, 'sendPushNotificationsAsync').mockImplementation((chunk) =>
        chunk.length > 1
          ? Promise.reject(
              Object.assign(new Error('fixture'), {
                statusCode: 400,
                ...mixed({ '@fixture/a': [token(0)], '@fixture/other': [token(1)] }),
              }),
            )
          : Promise.resolve(okTickets(chunk)),
      );
      const client = createExpoPushClient(expo, { project: null });
      expect(await outcomes(client, 2)).toEqual(['ok', 'ok']);
    });

    it.each([
      [401, 'push_forbidden', 3],
      [403, 'push_forbidden', 3],
      [404, 'push_refused', null],
    ] as const)(
      'a fault %i after a half was taken fails the other jobs and names nobody',
      async (statusCode, reason, requests) => {
        vi.useFakeTimers();
        const expo = fixtureExpo();
        let asked = 0;
        vi.spyOn(expo, 'sendPushNotificationsAsync').mockImplementation((chunk) => {
          asked += 1;
          return asked === 2
            ? Promise.resolve(okTickets(chunk))
            : Promise.reject(
                Object.assign(new Error('fixture'), { statusCode: asked === 1 ? 400 : statusCode }),
              );
        });
        const sent = outcomes(createExpoPushClient(expo, { project: OURS }), 100);
        await vi.advanceTimersByTimeAsync(20_000);
        const all = await sent;
        expect(all.slice(0, 50).every((one) => one === 'ok')).toBe(true);
        expect(all.slice(50).every((one) => one === reason)).toBe(true);
        if (requests !== null) {
          expect(asked).toBe(requests);
        }
      },
    );

    it('a job refused with no other beside it fails, since the fault can be ours', async () => {
      const { client, sizes } = refusingExpo([token(1)]);
      const { signal } = new AbortController();
      expect(await rejectionOf(client.send([message(1)], signal))).toMatchObject({
        reason: 'push_refused',
      });
      expect(sizes).toEqual([1]);
    });

    it('a refused request of a hundred is asked for again in halves, below the limit', async () => {
      vi.useFakeTimers();
      const { client, sizes } = refusingExpo([token(77)]);
      const sent = outcomes(client, 100);
      await vi.advanceTimersByTimeAsync(1000);
      expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(300);
      await vi.advanceTimersByTimeAsync(5000);
      const all = await sent;
      expect(all.filter((one) => one === 'ok')).toHaveLength(99);
      expect(all[77]).toBe('push_refused');
      expect(sizes.length).toBeLessThanOrEqual(15);
    });

    it('a job whose own device got nothing is tried again, also beside one of another project', async () => {
      const expo = fixtureExpo();
      const details = { [OURS]: [token(1)], '@fixture/other': [token(2)] };
      vi.spyOn(expo, 'sendPushNotificationsAsync').mockImplementation((chunk) =>
        Promise.reject(
          Object.assign(
            new Error('fixture'),
            chunk.length === 2 ? { statusCode: 400, ...mixed(details) } : { statusCode: 503 },
          ),
        ),
      );
      const client = createExpoPushClient(expo, { project: OURS });
      expect(
        await rejectionOf(client.send([message(1), message(2)], new AbortController().signal)),
      ).toMatchObject({ reason: 'push_unavailable' });
    });

    it("a refused device of a job leaves the job's other device its push", async () => {
      const { client } = refusingExpo([token(2)]);
      const tickets = await client.send([message(1), message(2)], new AbortController().signal);
      expect(tickets).toEqual([
        { status: 'ok', ticketId: `ticket-${token(1)}` },
        { status: 'error', code: 'other' },
      ]);
    });

    it('after the stop nothing more is asked for, and what was taken stays taken', async () => {
      vi.useFakeTimers();
      const stop = new AbortController();
      const expo = fixtureExpo();
      const sizes: number[] = [];
      vi.spyOn(expo, 'sendPushNotificationsAsync').mockImplementation((chunk) => {
        sizes.push(chunk.length);
        if (sizes.length === 1) {
          return Promise.reject(Object.assign(new Error('fixture'), { statusCode: 400 }));
        }
        // Once the first half is taken.
        setTimeout(() => {
          stop.abort();
        }, 1);
        return Promise.resolve(okTickets(chunk));
      });
      const client = createExpoPushClient(expo);
      const answers = Promise.allSettled(
        [1, 2, 3, 4].map((n) => client.send([message(n)], stop.signal)),
      );
      await vi.advanceTimersByTimeAsync(5000);
      expect((await answers).map(({ status }) => status)).toEqual([
        'fulfilled',
        'fulfilled',
        'rejected',
        'rejected',
      ]);
      expect(sizes).toEqual([4, 2]);
    });

    it('two workers that begin at once stay below the limit of the service', async () => {
      vi.useFakeTimers();
      const { expo, requests } = recordingExpo();
      const { signal } = new AbortController();
      for (const client of [createExpoPushClient(expo), createExpoPushClient(expo)]) {
        for (let n = 0; n < 500; n += 1) {
          void client.send([message(n)], signal);
        }
      }
      await vi.advanceTimersByTimeAsync(1000);
      const inFirst = requests.reduce((sum, { count }) => sum + count, 0);
      expect(inFirst).toBeLessThan(600);
      expect(inFirst).toBeGreaterThan(200);
      await vi.advanceTimersByTimeAsync(20_000);
    });

    it.each([429, 500, 401])(
      'an answer %i is not asked for again message by message',
      async (statusCode) => {
        const expo = fixtureExpo();
        const send = vi
          .spyOn(expo, 'sendPushNotificationsAsync')
          .mockRejectedValue(Object.assign(new Error('fixture'), { statusCode }));
        const client = createExpoPushClient(expo);
        const { signal } = new AbortController();
        const answers = await Promise.allSettled(
          [1, 2, 3].map((n) => client.send([message(n)], signal)),
        );
        expect(answers.map(({ status }) => status)).toEqual(['rejected', 'rejected', 'rejected']);
        expect(send).toHaveBeenCalledTimes(1);
      },
    );

    it('a job that was given up before its request is not sent', async () => {
      const { expo, requests } = recordingExpo();
      const client = createExpoPushClient(expo);
      const gone = new AbortController();
      const given = rejectionOf(client.send([message(1)], gone.signal));
      const kept = client.send([message(2)], new AbortController().signal);
      gone.abort();
      expect(await given).toMatchObject({ reason: 'shutdown' });
      expect(await kept).toHaveLength(1);
      expect(requests.map(({ count }) => count)).toEqual([1]);
    });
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
