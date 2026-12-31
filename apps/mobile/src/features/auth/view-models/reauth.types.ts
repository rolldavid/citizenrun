import type { SignInViewModel } from './sign-in.types';

/** What a person without their passkey asks for in its place (D-1235). */
export type LostPasskeyViewModel = Pick<SignInViewModel, 'email' | 'code' | 'notice'> & {
  stage: 'choose' | 'email' | 'code';
  /** Null where this browser can make none. */
  onPasskey: (() => void) | null;
  onEmail: () => void;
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
  /** "I lost my passkey"; null where the account has another way in. */
  onLost: (() => void) | null;
  /** Stands in place of the ways to sign in once it was pressed. */
  lost: LostPasskeyViewModel | null;
  onClose: () => void;
};
