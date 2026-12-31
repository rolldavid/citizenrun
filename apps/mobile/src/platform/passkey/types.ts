import type { PasskeyAssertion, PasskeyChallenge, PasskeyRegistration } from '@citizenrun/shared';

/** What the server asks a browser with (POST /v1/auth/passkey/challenge). */
export type PasskeyRequest = Pick<
  PasskeyChallenge,
  'challenge' | 'rpId' | 'userHandle' | 'passkeys'
>;

export type MadePasskey =
  /** `givesSecret` is null where the browser does not say. */
  | { kind: 'made'; credential: PasskeyRegistration; givesSecret: boolean | null }
  /** The person closed the window, or let it wait too long. */
  | { kind: 'closed' }
  /** One of the account's passkeys is in this password manager already. */
  | { kind: 'here' }
  | { kind: 'failed' };

export type TouchedPasskey =
  | { kind: 'touched'; credential: PasskeyAssertion }
  /** The window was closed, or a quiet look found nothing. */
  | { kind: 'closed' }
  | { kind: 'failed' };

/** An account as a password manager knows it: by the address and a random handle. */
export type PasskeyOwner = { rpId: string; userHandle: string };

export interface Passkey {
  /** Whether a passkey can be made and used here. */
  isSupported(): boolean;
  /** Asks the browser what it can do, so that a press need not wait for it. Never rejects. */
  prepare(): Promise<void>;
  /** Whether the browser can look for a passkey at hand without a window where there is none. False
   *  until prepare() has answered. */
  looksQuietly(): boolean;
  /** Makes a passkey. `username` is what the password manager lists it under; null while there is none. */
  make(request: PasskeyRequest, username: string | null): Promise<MadePasskey>;
  /** Asks for the touch of a passkey: one of those the request names, else any for this address.
   *  `quietly` asks for one at hand and opens nothing where there is none. */
  touch(request: PasskeyRequest, options?: { quietly?: boolean }): Promise<TouchedPasskey>;
  /** Tells the password manager that no account has this passkey, where the browser can. */
  forget(rpId: string, id: string): void;
  /** Gives the passkeys of an account their username in the password manager, where the browser can. */
  nameIs(owner: PasskeyOwner, username: string): void;
}
