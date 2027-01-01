// What a passkey gives for somebody's private chats opens all of them, so it is never a plain value that
// could go along with something else: it is in a request, a line of the log, an error or a store only if
// somebody takes it out and puts it there.

/** What the encryption takes. On a phone the module keeps the bytes and gives a name for them. */
export type PasskeySecret =
  { type: 'prf'; credential: string; output: Uint8Array } | { type: 'asked'; id: string };

/**
 * What a browser asks every passkey with; on a phone the module asks with the same. It is fixed for good:
 * with another one nothing opens that was sealed before.
 */
export const CHATS_INPUT = 'protected-chat recovery v1';

/** A secret is here for as long as the encryption holds one. */
export const SECRET_KEPT_MS = 120_000;

/** The secret of one touch, for the encryption and for nobody else. Given once; written out it is empty. */
export class ChatsSecret {
  #secret: PasskeySecret | null;
  readonly #timer: ReturnType<typeof setTimeout>;

  constructor(secret: PasskeySecret) {
    this.#secret = secret;
    this.#timer = setTimeout(() => {
      this.drop();
    }, SECRET_KEPT_MS);
  }

  /** The first who asks gets it, and wipes it after use. Null: it was given, dropped, or is too old. */
  take(): PasskeySecret | null {
    clearTimeout(this.#timer);
    const secret = this.#secret;
    this.#secret = null;
    return secret;
  }

  /** Nobody is to have it any more. */
  drop(): void {
    const secret = this.take();
    if (secret?.type === 'prf') secret.output.fill(0);
  }
}
