import type { ErrorCode } from '@citizenrun/shared';
import type { ComponentType } from 'react';

import type { SignUpMethod } from '@/lib/view-models/sign-up.types';
import type {
  AppleSignInButtonProps,
  GoogleSignInButtonProps,
  ProviderRoom,
} from '@/platform/auth'; // PC6C-18

import type { SignInReason } from './sign-in-reason';

export type SignInStage =
  | 'methods'
  | 'passkey' // a new passkey, or one the person has
  | 'email'
  | 'code'
  | 'checkingAge'
  | 'state'
  | 'finishing';

type Bound<P> = ComponentType<
  Pick<P, Extract<keyof P, 'appearance' | 'testID' | 'accessibilityLabel'>>
>;

/** SCR-sign-in. */
export type SignInViewModel = {
  stage: SignInStage;
  /** What a visitor asked for that needs an account; null where they came to sign in. */
  reason: SignInReason | null;
  /** Whether a discussion can be joined today; null while nobody has said so. Read for a chat alone. */
  joinsOpen: boolean | null;
  signingUp: boolean; // true from 'checkingAge' on
  /** The way in chosen in the sign-up prompt: it begins by itself, or has the focus where only a press
   *  on a provider's own button may begin it. Null: none was. */
  chosenMethod: SignUpMethod | null;
  /** A passkey or a provider is being asked: no other way in takes a press. */
  providersBusy: boolean;
  /** Null where this browser has no passkeys. */
  passkey: {
    /** The one button: it finds the person's passkey, or opens the stage 'passkey'. */
    onPress: () => void;
    onCreate: () => void;
    onSignIn: () => void;
  } | null;
  appleButton: Bound<AppleSignInButtonProps> | null;
  googleButton: Bound<GoogleSignInButtonProps> | null;
  /** Whether the buttons offered are drawn: a phone's draw nothing until the server's first answer. */
  providersDrawn: boolean;
  /** The height kept for each button from the first drawing on, so nothing moves when one comes late or never. */
  providersRoom: ProviderRoom;
  notice: {
    code: ErrorCode | 'provider_unavailable' | 'generic'; // SCR-sign-in
    retryAfterSeconds: number | null;
  } | null;
  /** The public pages of the sentence under the ways in: whoever goes on agrees to both (D-1220). */
  legalLinks: { terms: string; privacyPolicy: string };
  /** From the first screen to the one that asks for the address. */
  onOpenEmail: () => void;
  email: {
    status: 'idle' | 'sending';
    errorCode: ErrorCode | null;
    retryAfterSeconds: number | null;
    onSubmit: (email: string) => void; // E-AUTH-01
  };
  code: {
    sentTo: string; // memory only
    status: 'idle' | 'checking' | 'wrong' | 'locked' | 'expired';
    resendAvailableAt: string; // EmailStartResult.resendAvailableAt
    resendStatus: 'idle' | 'sending' | 'limited';
    resendRetryAfterSeconds: number | null;
    onSubmit: (code: string) => void; // E-AUTH-02
    onResend: () => void; // E-AUTH-01
    onChangeEmail: () => void;
  } | null;
  statePicker: { codes: readonly string[]; onSubmit: (code: string) => void } | null; // SCR-sign-in
  blocked: 'adultsOnly' | { stateUnavailable: string } | null; // SCR-sign-in
  offline: boolean;
  /** Whether the first screen has a page behind it to go back to. */
  canLeave: boolean;
  /** Whether the screen that asks for the address has one behind it: the ways in, or a page. */
  canLeaveEmail: boolean;
  onBack: () => void;
};
