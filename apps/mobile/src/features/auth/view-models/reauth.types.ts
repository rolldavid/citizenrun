import type { SignInViewModel } from './sign-in.types';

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
  onClose: () => void;
};
