import { newId } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { Expo } from 'expo-server-sdk';
import type { ExpoPushMessage, ExpoPushReceipt, ExpoPushTicket } from 'expo-server-sdk';
import type { WorkerEnv } from '../env.ts';
import { RetryableJobError } from '../jobs/types.ts';
import { OUTBOUND_HOSTS, OUTBOUND_TIMEOUT_MS } from './outbound-fetch.ts';
import type { PushChannelId } from './push-text/delivery.ts';
import type { PushData } from './push-text/render.ts';

/** Messages per request to the push service (D-247). */
export const PUSH_CHUNK_SIZE = 100;
/**
 * Messages sent in a second at most, beside the request that begins it. The service refuses a project
 * more than 600 a second, and two workers run while one takes over from the other: together they send at
 * most 500 in their first second.
 */
export const PUSHES_PER_SECOND = 150;
/** How long a request waits for the messages of other jobs. */
const PUSH_GATHER_MS = 50;
/** Messages the capture client holds. */
export const CAPTURE_PUSH_KEEP = 50;
/** The host the push service's library calls. */
export const EXPO_PUSH_HOST = OUTBOUND_HOSTS.expo;

/**
 * A ticket or receipt error the jobs act on; any other error is `other`. `TokenRefused` is the client's own:
 * the service took the other messages of the request, and refuses this one also by itself.
 */
export type PushErrorCode =
  | 'DeviceNotRegistered'
  | 'InvalidCredentials'
  | 'MismatchSenderId'
  | 'MessageTooBig'
  | 'MessageRateExceeded'
  | 'TokenRefused'
  | 'other';

/** One push to one token. `title` null sends no title. */
export type PushMessage = {
  to: string;
  title: string | null;
  body: string;
  data: PushData;
  ttl: number;
  priority: 'normal' | 'high';
  collapseId: string;
  channelId: PushChannelId;
  sound: 'default';
};

export type PushTicket =
  { status: 'ok'; ticketId: string } | { status: 'error'; code: PushErrorCode };
export type PushReceipt = { status: 'ok' } | { status: 'error'; code: PushErrorCode };

/** What the push jobs send through: the push service, the capture client or the test fake. */
export type PushClient = {
  readonly mode: 'expo' | 'capture' | 'fake';
  /** One ticket per message, in message order. Throws RetryableJobError on a 429, a 5xx, a network error or the timeout. */
  send(messages: readonly PushMessage[], signal: AbortSignal): Promise<PushTicket[]>;
  /** Receipts by ticket id; an id with no receipt yet is absent. Same errors as send. */
  receipts(
    ticketIds: readonly string[],
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, PushReceipt>>;
};

/** The part of the push service's library the client uses; tests replace its network methods. */
export type ExpoLike = Pick<
  Expo,
  | 'chunkPushNotifications'
  | 'sendPushNotificationsAsync'
  | 'chunkPushNotificationReceiptIds'
  | 'getPushNotificationReceiptsAsync'
>;

/** One push as the capture client holds it. */
export type CapturedPush = { to: string; title: string | null; body: string; data: PushData };

/** The development mode of OI-expo-push: pushes are held in memory, never sent and never logged. */
export type CapturePushClient = PushClient & { readonly held: readonly CapturedPush[] };

// Runs `call`, so a synchronous throw becomes a rejection like any other.
function attempt<T>(call: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve) => {
    resolve(call());
  });
}

const PASSING: ReadonlySet<number> = new Set([408, 425, 429]);
const SENDER: ReadonlySet<number> = new Set([401, 403]);

// The service refuses the whole request for one message it does not take. Who asks (401, 403) and when
// (408, 425, 429) is refused whatever the messages are.
function refusal(error: unknown): 'push_refused' | 'push_forbidden' | 'push_unavailable' {
  const status: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'statusCode') : undefined;
  if (typeof status !== 'number' || status < 400 || status >= 500 || PASSING.has(status)) {
    return 'push_unavailable';
  }
  return SENDER.has(status) ? 'push_forbidden' : 'push_refused';
}

// Settles with `promise`, or rejects with RetryableJobError('timeout') after `ms`. Any failure of
// `promise` becomes a RetryableJobError with the reason of `refusal`: the library's text never leaves here.
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new RetryableJobError('timeout'));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(new RetryableJobError(refusal(error)));
      },
    );
  });
}

// Settles with `promise`, or rejects with RetryableJobError('shutdown') when `signal` aborts.
function untilAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(new RetryableJobError('shutdown'));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

type NamedPushError = Exclude<PushErrorCode, 'other' | 'TokenRefused'>;

const NAMED_PUSH_ERRORS: ReadonlySet<string> = new Set<NamedPushError>([
  'DeviceNotRegistered',
  'InvalidCredentials',
  'MismatchSenderId',
  'MessageTooBig',
  'MessageRateExceeded',
]);

function isNamedPushError(error: string): error is NamedPushError {
  return NAMED_PUSH_ERRORS.has(error);
}

// The service's `details.error` when it is one the jobs act on, else `other`.
function errorCode(error: string | undefined): PushErrorCode {
  return error !== undefined && isNamedPushError(error) ? error : 'other';
}

// The library's message: the title key only when there is a title, never `undefined`.
function toExpoMessage(message: PushMessage): ExpoPushMessage {
  return {
    to: message.to,
    ...(message.title === null ? {} : { title: message.title }),
    body: message.body,
    data: message.data,
    ttl: message.ttl,
    priority: message.priority,
    collapseId: message.collapseId,
    channelId: message.channelId,
    sound: message.sound,
  };
}

function toTicket(ticket: ExpoPushTicket): PushTicket {
  return ticket.status === 'ok'
    ? { status: 'ok', ticketId: ticket.id }
    : { status: 'error', code: errorCode(ticket.details?.error) };
}

function toReceipt(receipt: ExpoPushReceipt): PushReceipt {
  return receipt.status === 'ok'
    ? { status: 'ok' }
    : { status: 'error', code: errorCode(receipt.details?.error) };
}

/** What one job sends in one request: each message with its ticket, once it has one. */
type Part = {
  messages: readonly ExpoPushMessage[];
  tickets: (PushTicket | null)[];
  settled: boolean;
  resolve: (tickets: PushTicket[]) => void;
  reject: (error: Error) => void;
};

/** One message of a part. */
type Item = { part: Part; index: number };

const LOST: PushTicket = { status: 'error', code: 'other' };

function itemsOf(part: Part): Item[] {
  return part.messages.map((_, index) => ({ part, index }));
}

// A job whose messages were taken in part is not done again: its other device goes without this push,
// and the first one does not get it twice.
function giveUp(part: Part, failure: Error): void {
  if (part.settled) {
    return;
  }
  part.settled = true;
  if (part.tickets.every((ticket) => ticket === null)) {
    part.reject(failure);
  } else {
    part.resolve(part.tickets.map((ticket) => ticket ?? LOST));
  }
}

function answer({ part, index }: Item, ticket: PushTicket): void {
  part.tickets[index] = ticket;
  if (!part.settled && !part.tickets.includes(null)) {
    part.settled = true;
    part.resolve(part.tickets.map((each) => each ?? LOST));
  }
}

// The two halves of a refused request; a job's messages stay together while there is another job's.
function halves(items: readonly Item[]): [readonly Item[], readonly Item[]] {
  const middle = Math.ceil(items.length / 2);
  const cuts = items.flatMap((item, at) => (at > 0 && item.index === 0 ? [at] : []));
  const cut = cuts.reduce<number | null>(
    (best, at) => (best === null || Math.abs(at - middle) < Math.abs(best - middle) ? at : best),
    null,
  );
  return [items.slice(0, cut ?? middle), items.slice(cut ?? middle)];
}

/**
 * Sends the messages of several jobs in one request of at most PUSH_CHUNK_SIZE, those of a job
 * together, and no more than PUSHES_PER_SECOND. A request refused for one of its messages is asked for
 * again in halves, until that message stands alone.
 */
function createPushQueue(
  expo: ExpoLike,
  timeoutMs: number,
): (messages: ExpoPushMessage[], signal: AbortSignal) => Promise<PushTicket[]> {
  let waiting: Part[] = [];
  let timer: NodeJS.Timeout | null = null;
  let nextAt = 0;

  const flushIn = (ms: number): void => {
    timer ??= setTimeout(flush, Math.max(ms, nextAt - Date.now()));
  };

  // Keeps room for `count` messages, and says how long to wait for it.
  const roomFor = (count: number): number => {
    const now = Date.now();
    const at = Math.max(now, nextAt);
    nextAt = at + (count * 1000) / PUSHES_PER_SECOND;
    return at - now;
  };

  function flush(): void {
    timer = null;
    waiting = waiting.filter((part) => !part.settled);
    // The halves of a refused request have taken the room meanwhile.
    if (nextAt > Date.now()) {
      if (waiting.length > 0) {
        flushIn(0);
      }
      return;
    }
    const parts: Part[] = [];
    let count = 0;
    for (const part of waiting) {
      if (count + part.messages.length > PUSH_CHUNK_SIZE) {
        break;
      }
      parts.push(part);
      count += part.messages.length;
    }
    if (parts.length === 0) {
      return;
    }
    waiting = waiting.slice(parts.length);
    roomFor(count);
    void sendAll(parts.flatMap(itemsOf));
    if (waiting.length > 0) {
      flushIn(0);
    }
  }

  // One request; its tickets, or why there are none.
  async function request(items: readonly Item[]): Promise<PushTicket[] | RetryableJobError> {
    const messages = items.flatMap(({ part, index }) => part.messages[index] ?? []);
    try {
      const tickets = await withTimeout(
        attempt(() => expo.sendPushNotificationsAsync(messages)),
        timeoutMs,
      );
      return tickets.length === items.length
        ? tickets.map(toTicket)
        : new RetryableJobError('push_ticket_mismatch');
    } catch (error) {
      return error instanceof RetryableJobError ? error : new RetryableJobError('push_unavailable');
    }
  }

  async function sendAll(all: readonly Item[]): Promise<void> {
    const alone: Item[] = [];
    let taken = false;
    let halving = false;
    const open: (readonly Item[])[] = [all];
    for (let items = open.shift(); items !== undefined; items = open.shift()) {
      if (halving) {
        const wait = roomFor(items.length);
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
      // Who was given up while the halves were asked for is not sent.
      const left = items.filter(({ part }) => !part.settled);
      if (left.length === 0) {
        continue;
      }
      const tickets = await request(left);
      if (Array.isArray(tickets)) {
        taken = true;
        for (const [at, item] of left.entries()) {
          answer(item, tickets[at] ?? LOST);
        }
        continue;
      }
      // Beside a refused request, a half that is not allowed is one of another sender's devices.
      const refused =
        tickets.reason === 'push_refused' || (halving && tickets.reason === 'push_forbidden');
      if (!refused) {
        for (const { part } of left) {
          giveUp(part, tickets);
        }
      } else if (left.length === 1) {
        alone.push(...left);
      } else {
        halving = true;
        open.unshift(...halves(left));
      }
    }
    for (const item of alone) {
      // With no other message taken, the fault can be the worker's own.
      if (taken) {
        answer(item, { status: 'error', code: 'TokenRefused' });
      } else {
        giveUp(item.part, new RetryableJobError('push_refused'));
      }
    }
  }

  return (messages, signal) =>
    new Promise<PushTicket[]>((resolve, reject) => {
      const onAbort = (): void => {
        giveUp(part, new RetryableJobError('shutdown'));
      };
      const part: Part = {
        messages,
        tickets: messages.map(() => null),
        settled: false,
        resolve: (tickets) => {
          signal.removeEventListener('abort', onAbort);
          resolve(tickets);
        },
        reject: (error) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      waiting.push(part);
      const count = waiting.reduce((sum, each) => sum + each.messages.length, 0);
      if (count >= PUSH_CHUNK_SIZE && timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      flushIn(count >= PUSH_CHUNK_SIZE ? 0 : PUSH_GATHER_MS);
    });
}

/** The client over the push service's library: jobs that send at once share a request, each under `timeoutMs`. */
export function createExpoPushClient(
  expo: ExpoLike,
  timeoutMs: number = OUTBOUND_TIMEOUT_MS.expo,
): PushClient {
  const sendTogether = createPushQueue(expo, timeoutMs);
  return {
    mode: 'expo',
    send: async (messages, signal) => {
      const tickets: PushTicket[] = [];
      for (const chunk of expo.chunkPushNotifications(messages.map(toExpoMessage))) {
        tickets.push(...(await sendTogether(chunk, signal)));
      }
      return tickets;
    },
    receipts: async (ticketIds, signal) => {
      const receipts = new Map<string, PushReceipt>();
      for (const chunk of expo.chunkPushNotificationReceiptIds([...ticketIds])) {
        const answer = await untilAbort(
          withTimeout(
            attempt(() => expo.getPushNotificationReceiptsAsync(chunk)),
            timeoutMs,
          ),
          signal,
        );
        for (const id of chunk) {
          const receipt = Object.hasOwn(answer, id) ? answer[id] : undefined;
          if (receipt !== undefined) {
            receipts.set(id, toReceipt(receipt));
          }
        }
      }
      return receipts;
    },
  };
}

/** The capture client (D-416, D-557): holds the newest 50 pushes, answers `ok`, logs nothing. */
export function createCapturePushClient(): CapturePushClient {
  const held: CapturedPush[] = [];
  return {
    mode: 'capture',
    held,
    send: (messages) => {
      for (const message of messages) {
        held.push({
          to: message.to,
          title: message.title,
          body: message.body,
          data: message.data,
        });
      }
      if (held.length > CAPTURE_PUSH_KEEP) {
        held.splice(0, held.length - CAPTURE_PUSH_KEEP);
      }
      return Promise.resolve(
        messages.map((): PushTicket => ({ status: 'ok', ticketId: `capture-${newId()}` })),
      );
    },
    receipts: (ticketIds) =>
      Promise.resolve(
        new Map(ticketIds.map((id): [string, PushReceipt] => [id, { status: 'ok' }])),
      ),
  };
}

/**
 * The worker's push client, chosen from configuration alone: the push service when
 * EXPO_ACCESS_TOKEN is set, else the capture client in local and ci. Logs `push.client` with the
 * mode once; never the token.
 */
export function createPushClient(env: WorkerEnv, logger: Logger): PushClient {
  let client: PushClient;
  if (env.EXPO_ACCESS_TOKEN !== null) {
    client = createExpoPushClient(new Expo({ accessToken: env.EXPO_ACCESS_TOKEN }));
  } else if (env.capturePush) {
    client = createCapturePushClient();
  } else {
    // Unreachable: the environment refuses a deployed worker without the token (D-557).
    throw new Error('push client not configured');
  }
  logger.info('push.client', { mode: client.mode });
  return client;
}
