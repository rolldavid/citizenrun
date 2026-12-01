import { RetryableJobError } from '../../jobs/types.ts';
import { PUSH_CHUNK_SIZE } from '../../lib/push.ts';
import type {
  PushClient,
  PushErrorCode,
  PushMessage,
  PushReceipt,
  PushTicket,
} from '../../lib/push.ts';

export type FakeTicketOutcome = 'ok' | Exclude<PushErrorCode, 'other'>;
export type FakeReceiptOutcome = 'ok' | Exclude<PushErrorCode, 'other'> | 'missing';

/**
 * The push client fake (TEST-fake-push): records every message and chunk, answers scripted tickets
 * per token and receipts per ticket id, and can be told to fail the next call. A call with an
 * aborted signal rejects with RetryableJobError('shutdown'). It makes no network call and logs
 * nothing.
 */
export class FakePush implements PushClient {
  readonly mode = 'fake';
  /** Every message, in send order. */
  readonly messages: PushMessage[] = [];
  /** The size of each chunk sent, PUSH_CHUNK_SIZE at most. */
  readonly chunks: number[] = [];
  /** The ticket ids of each receipts call. */
  readonly receiptQueries: string[][] = [];
  readonly #tickets = new Map<string, FakeTicketOutcome>();
  readonly #receipts = new Map<string, FakeReceiptOutcome>();
  readonly #issued: string[] = [];
  #allReceipts: FakeReceiptOutcome = 'ok';
  #failNext = false;

  /** The ticket every message to `token` gets; default 'ok'. */
  setTicket(token: string, outcome: FakeTicketOutcome): void {
    this.#tickets.set(token, outcome);
  }

  /** The receipt of `ticketId`; default 'ok', or the outcome of the last setAllReceipts. */
  setReceipt(ticketId: string, outcome: FakeReceiptOutcome): void {
    this.#receipts.set(ticketId, outcome);
  }

  /** The receipt of every ticket id, replacing earlier setReceipt calls. */
  setAllReceipts(outcome: FakeReceiptOutcome): void {
    this.#receipts.clear();
    this.#allReceipts = outcome;
  }

  /** The next send or receipts call throws RetryableJobError('push_unavailable'). */
  failNext(): void {
    this.#failNext = true;
  }

  /** The ids of the `ok` tickets issued, 'fake-ticket-<n>', in issue order. */
  issuedTicketIds(): string[] {
    return [...this.#issued];
  }

  send(messages: readonly PushMessage[], signal: AbortSignal): Promise<PushTicket[]> {
    const failure = this.#failure(signal);
    if (failure !== null) {
      return Promise.reject(failure);
    }
    const tickets: PushTicket[] = [];
    for (let start = 0; start < messages.length; start += PUSH_CHUNK_SIZE) {
      const chunk = messages.slice(start, start + PUSH_CHUNK_SIZE);
      this.chunks.push(chunk.length);
      for (const message of chunk) {
        this.messages.push({ ...message });
        tickets.push(this.#ticketFor(message.to));
      }
    }
    return Promise.resolve(tickets);
  }

  receipts(
    ticketIds: readonly string[],
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, PushReceipt>> {
    const failure = this.#failure(signal);
    if (failure !== null) {
      return Promise.reject(failure);
    }
    this.receiptQueries.push([...ticketIds]);
    const receipts = new Map<string, PushReceipt>();
    for (const id of ticketIds) {
      const outcome = this.#receipts.get(id) ?? this.#allReceipts;
      if (outcome === 'ok') {
        receipts.set(id, { status: 'ok' });
      } else if (outcome !== 'missing') {
        receipts.set(id, { status: 'error', code: outcome });
      }
    }
    return Promise.resolve(receipts);
  }

  // As the real client answers: an aborted signal is a shutdown; failNext is an outage, once.
  #failure(signal: AbortSignal): RetryableJobError | null {
    if (signal.aborted) {
      return new RetryableJobError('shutdown');
    }
    const fail = this.#failNext;
    this.#failNext = false;
    return fail ? new RetryableJobError('push_unavailable') : null;
  }

  #ticketFor(token: string): PushTicket {
    const outcome = this.#tickets.get(token) ?? 'ok';
    if (outcome !== 'ok') {
      return { status: 'error', code: outcome };
    }
    const ticketId = `fake-ticket-${String(this.#issued.length + 1)}`;
    this.#issued.push(ticketId);
    return { status: 'ok', ticketId };
  }
}
