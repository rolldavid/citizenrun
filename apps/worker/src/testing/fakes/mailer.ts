import { registerScanSource } from '@citizenrun/db/testing';
import type { EmailMessage } from '@citizenrun/shared';
import { PermanentJobError, RetryableJobError } from '../../jobs/types.ts';
import { CAPTURE_KEEP, createCaptureStore } from '../../lib/mailer.ts';
import type { CapturedEmail, UnblockResult, WorkerMailer } from '../../lib/mailer.ts';

const SIX_DIGIT_CODE = /\b\d{6}\b/;

let mailers = 0;

/**
 * The worker's mailer fake (TEST-fake-mailer): holds the newest 50 messages, de-duplicated by
 * idempotency key as the capture mailer is, and can be told to fail the next send. Every message it
 * holds is read by the always-on privacy scan until the next test, so make one inside the test.
 */
export class CaptureMailer implements WorkerMailer {
  readonly #store = createCaptureStore(CAPTURE_KEEP);
  #failNext: '5xx' | '429' | '4xx' | null = null;
  #onUnblock: UnblockResult | '5xx' | '4xx' = 'done';
  /** The addresses that were taken off the provider's list, each with how many emails had gone before. */
  readonly unblocked: { address: string; sentBefore: number }[] = [];

  constructor() {
    // A name of its own per mailer: a second registration under one name replaces the first.
    mailers += 1;
    registerScanSource(`worker capture mailer ${String(mailers)}`, () =>
      this.#store.list.flatMap((message) => [message.subject, message.text, message.html]),
    );
  }

  /** Every message held, oldest first. */
  get sent(): CapturedEmail[] {
    return this.#store.list;
  }

  sendEmail(message: EmailMessage): Promise<void> {
    const failure = this.#failNext;
    if (failure !== null) {
      this.#failNext = null;
      // As the Resend mailer answers: a 5xx and a 429 alike may pass later; another 4xx never will.
      return Promise.reject(
        failure === '4xx'
          ? new PermanentJobError('The email provider refused the message.')
          : new RetryableJobError('provider_unavailable'),
      );
    }
    this.#store.add(message);
    return Promise.resolve();
  }

  unblock(address: string): Promise<UnblockResult> {
    const answer = this.#onUnblock;
    if (answer === '5xx') {
      return Promise.reject(new RetryableJobError('provider_unavailable'));
    }
    if (answer === '4xx') {
      return Promise.reject(new PermanentJobError('The email provider refused the message.'));
    }
    if (answer === 'done') {
      this.unblocked.push({ address, sentBefore: this.#store.list.length });
    }
    return Promise.resolve(answer);
  }

  /** What the provider answers from now on when an address is to go off its list. */
  answerUnblock(answer: UnblockResult | '5xx' | '4xx'): void {
    this.#onUnblock = answer;
  }

  /** The last message held for `to`, or null. */
  last(to: string): CapturedEmail | null {
    const address = to.toLowerCase();
    for (let index = this.#store.list.length - 1; index >= 0; index -= 1) {
      const message = this.#store.list[index];
      if (message?.to.some((recipient) => recipient.toLowerCase() === address) === true) {
        return message;
      }
    }
    return null;
  }

  /** The first six-digit code in the text of the last message to `to`, or null. */
  codeFor(to: string): string | null {
    const message = this.last(to);
    if (message === null) {
      return null;
    }
    return SIX_DIGIT_CODE.exec(message.text)?.[0] ?? null;
  }

  /**
   * Makes the next send throw as the Resend mailer does: RetryableJobError for a provider 5xx or
   * 429, PermanentJobError for any other provider 4xx.
   */
  failNext(kind: '5xx' | '429' | '4xx'): void {
    this.#failNext = kind;
  }
}
