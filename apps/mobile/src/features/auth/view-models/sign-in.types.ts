import type { ErrorCode } from '@citizenrun/shared';
import type { ComponentType } from 'react';

import type { SignUpMethod } from '@/lib/view-models/sign-up.types';
import type {
  AppleSignInButtonProps,
  GoogleSignInButtonProps,
  ProviderRoom,
} from '@/platform/auth'; // PC6C-18

import type { SignInReason } from './sign-in-reason';

export type SignInStage = 'methods' | 'code' | 'checkingAge' | 'state' | 'agreements' | 'finishing';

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
  /** The way in chosen in the sign-up prompt: it comes first and has the focus. Null: none was. */
  chosenMethod: SignUpMethod | null;
  providersBusy: boolean;
  appleButton: Bound<AppleSignInButtonProps> | null;
  googleButton: Bound<GoogleSignInButtonProps> | null;
  /** Whether the buttons offered are drawn: each draws nothing until the server's first answer. */
  providersDrawn: boolean;
  /** The height kept for each button from the first drawing on, so nothing moves when one comes late or never. */
  providersRoom: ProviderRoom;
  /** True once it is known that no provider is offered: the address is then all the first stage asks. */
  onlyEmail: boolean;
  notice: {
    code: ErrorCode | 'provider_unavailable' | 'generic'; // SCR-sign-in
    retryAfterSeconds: number | null;
  } | null;
  /** The public pages the methods stage names under its options. */
  legalLinks: { terms: string; privacyPolicy: string };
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
  /** The one box of sign-up (D-900). The screen holds the tick; `onAgree` is Continue once it is ticked. */
  agreements: {
    links: { terms: string; privacyPolicy: string };
    onAgree: () => void;
  } | null;
  blocked: 'adultsOnly' | { stateUnavailable: string } | null; // SCR-sign-in
  offline: boolean;
  /** Whether the first screen has a page behind it to go back to. */
  canLeave: boolean;
  onBack: () => void;
};
