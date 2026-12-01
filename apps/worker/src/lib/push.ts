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

// Settles with `promise`, or rejects with RetryableJobError('timeout') after `ms` and with
// RetryableJobError('shutdown') when `signal` aborts. Any failure of `promise` becomes
// RetryableJobError('push_unavailable'): the library's text never leaves here.
function withTimeout<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(new RetryableJobError('shutdown'));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new RetryableJobError('shutdown'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      reject(new RetryableJobError('timeout'));
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        reject(new RetryableJobError('push_unavailable'));
      },
    );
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

/** The client over the push service's library: chunks of 100, each request under `timeoutMs`. */
export function createExpoPushClient(
  expo: ExpoLike,
  timeoutMs: number = OUTBOUND_TIMEOUT_MS.expo,
): PushClient {
  return {
    mode: 'expo',
    send: async (messages, signal) => {
      const tickets: PushTicket[] = [];
      for (const chunk of expo.chunkPushNotifications(messages.map(toExpoMessage))) {
        const answer = await withTimeout(
          attempt(() => expo.sendPushNotificationsAsync(chunk)),
          timeoutMs,
          signal,
        );
        if (answer.length !== chunk.length) {
          throw new RetryableJobError('push_ticket_mismatch');
        }
        tickets.push(...answer.map(toTicket));
      }
      return tickets;
    },
    receipts: async (ticketIds, signal) => {
      const receipts = new Map<string, PushReceipt>();
      for (const chunk of expo.chunkPushNotificationReceiptIds([...ticketIds])) {
        const answer = await withTimeout(
          attempt(() => expo.getPushNotificationReceiptsAsync(chunk)),
          timeoutMs,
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
