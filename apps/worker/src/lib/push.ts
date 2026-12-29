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
 * more than 600 a second, and two workers run while one takes over from the other.
 */
export const PUSHES_PER_SECOND = 200;
/** How long a request waits for the messages of other jobs. */
const PUSH_GATHER_MS = 50;
/** Messages the capture client holds. */
export const CAPTURE_PUSH_KEEP = 50;
/** The host the push service's library calls. */
export const EXPO_PUSH_HOST = OUTBOUND_HOSTS.expo;

/** A ticket or receipt error the jobs act on; any other error is `other`. */
export type PushErrorCode =
  | 'DeviceNotRegistered'
  | 'InvalidCredentials'
  | 'MismatchSenderId'
  | 'MessageTooBig'
  | 'MessageRateExceeded'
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

// The service refuses the whole request for one message it does not take. Who asks and how often (401,
// 403, 429) is refused whatever the messages are.
function refusedForAMessage(error: unknown): boolean {
  const status: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'statusCode') : undefined;
  return (
    typeof status === 'number' && status >= 400 && status < 500 && ![401, 403, 429].includes(status)
  );
}

// Settles with `promise`, or rejects with RetryableJobError('timeout') after `ms`. Any failure of
// `promise` becomes RetryableJobError('push_refused') or ('push_unavailable'): the library's text never
// leaves here.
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
        reject(
          new RetryableJobError(refusedForAMessage(error) ? 'push_refused' : 'push_unavailable'),
        );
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

type NamedPushError = Exclude<PushErrorCode, 'other'>;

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

/** What one job sends in one request, and what it waits for. */
type Part = {
  messages: ExpoPushMessage[];
  signal: AbortSignal;
  resolve: (tickets: ExpoPushTicket[]) => void;
  reject: (error: Error) => void;
};

/**
 * Sends the messages of several jobs in one request of at most PUSH_CHUNK_SIZE, those of a job
 * together, and no more than PUSHES_PER_SECOND.
 */
function createPushQueue(
  expo: ExpoLike,
  timeoutMs: number,
): (messages: ExpoPushMessage[], signal: AbortSignal) => Promise<ExpoPushTicket[]> {
  let waiting: Part[] = [];
  let timer: NodeJS.Timeout | null = null;
  let nextAt = 0;

  const flushIn = (ms: number): void => {
    timer ??= setTimeout(flush, Math.max(ms, nextAt - Date.now()));
  };

  function flush(): void {
    timer = null;
    waiting = waiting.filter((part) => !part.signal.aborted);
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
    nextAt = Date.now() + (count * 1000) / PUSHES_PER_SECOND;
    void request(parts);
    if (waiting.length > 0) {
      flushIn(0);
    }
  }

  async function request(parts: readonly Part[]): Promise<void> {
    const messages = parts.flatMap((part) => part.messages);
    try {
      const tickets = await withTimeout(
        attempt(() => expo.sendPushNotificationsAsync(messages)),
        timeoutMs,
      );
      if (tickets.length !== messages.length) {
        throw new RetryableJobError('push_ticket_mismatch');
      }
      let from = 0;
      for (const part of parts) {
        part.resolve(tickets.slice(from, from + part.messages.length));
        from += part.messages.length;
      }
    } catch (error) {
      const failure =
        error instanceof RetryableJobError ? error : new RetryableJobError('push_unavailable');
      if (failure.reason === 'push_refused' && parts.length > 1) {
        for (const part of parts) {
          await request([part]);
        }
        return;
      }
      for (const part of parts) {
        part.reject(failure);
      }
    }
  }

  return (messages, signal) =>
    untilAbort(
      new Promise((resolve, reject) => {
        waiting.push({ messages, signal, resolve, reject });
        const count = waiting.reduce((sum, part) => sum + part.messages.length, 0);
        if (count >= PUSH_CHUNK_SIZE && timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        flushIn(count >= PUSH_CHUNK_SIZE ? 0 : PUSH_GATHER_MS);
      }),
      signal,
    );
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
        tickets.push(...(await sendTogether(chunk, signal)).map(toTicket));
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
