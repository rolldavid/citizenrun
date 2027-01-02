import type { SignInRefusal } from '@/lib/sign-in-first';

import type { SignInViewModel } from './sign-in.types';

/** Why another way is wanted, and for how long this one will not do. */
export type OlderWayRefusal = SignInRefusal;

/** What a person without their passkey asks for in its place (D-1235). */
export type LostPasskeyViewModel = Pick<SignInViewModel, 'email' | 'code' | 'notice'> & {
  stage: 'choose' | 'email' | 'code';
  /** Null where this browser can make none. */
  onPasskey: (() => void) | null;
  /** Null where the account has an address. */
  onEmail: (() => void) | null;
  busy: boolean;
};

/** The re-authentication sheet. */
export type ReauthViewModel = Pick<
  SignInViewModel,
  'providersBusy' | 'appleButton' | 'googleButton' | 'notice' | 'code'
> & {
  open: boolean;
  methods: readonly ('email' | 'apple' | 'google')[];
  emailStatus: 'idle' | 'sending';
  /** Asks for the account's passkey; null where it has none, or this browser cannot use one. */
  onPasskey: (() => void) | null;
  onSendCode: () => void;
  /** What it was last opened for, as the server is told it; null for no one thing. */
  confirms: string | null;
  /** "I lost my passkey"; null where the account has another way in that is old enough. */
  onLost: (() => void) | null;
  /**
   * "Log out my other devices", where the sign-in is for logging out of every one (D-1251), or for taking
   * a passkey off (D-1265).
   */
  onLogoutOthers?: (() => void) | null;
  /**
   * Asks about a lost device above it, and says what becomes of the private chats on the others; null
   * where a page before has said that.
   */
  lostDevice?: 'plain' | 'removed' | 'needPasskey' | null;
  /** Stands in place of the ways to sign in once it was pressed. */
  lost: LostPasskeyViewModel | null;
  onClose: () => void;
};
