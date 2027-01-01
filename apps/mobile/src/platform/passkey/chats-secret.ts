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

/**
 * The secret of one touch, for the encryption and for nobody else. Given once; written out it is empty.
 * Whoever took it calls `drop` after use.
 */
export class ChatsSecret {
  readonly #secret: PasskeySecret;
  #isThere = true;
  readonly #forget: () => void;
  readonly #madeAt = Date.now();
  readonly #timer: ReturnType<typeof setTimeout>;

  /** `forget`: tells the module of a phone that nobody needs the bytes it keeps. */
  constructor(secret: PasskeySecret, forget: () => void = () => undefined) {
    this.#secret = secret;
    this.#forget = forget;
    this.#timer = setTimeout(() => {
      this.drop();
    }, SECRET_KEPT_MS);
  }

  /** The first who asks gets it. Null: it was given, dropped, or is too old. */
  take(): PasskeySecret | null {
    const age = Date.now() - this.#madeAt;
    // The timer stands still while the page does, and a clock that was set back says nothing.
    if (age < 0 || age >= SECRET_KEPT_MS) this.drop();
    clearTimeout(this.#timer);
    if (!this.#isThere) return null;
    this.#isThere = false;
    return this.#secret;
  }

  /** Nobody is to have it any more, and nothing of it is left: also of what was taken. */
  drop(): void {
    clearTimeout(this.#timer);
    this.#isThere = false;
    const secret = this.#secret;
    if (secret.type === 'prf') secret.output.fill(0);
    else this.#forget();
  }
}
