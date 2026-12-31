import { STATE_CODES, size } from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import { FIXTURE_APPLE_BUTTON, FIXTURE_GOOGLE_BUTTON } from './__fixtures__/provider-buttons';
import type { SignInViewModel } from './sign-in.types';

const CODE = {
  sentTo: 'fixture@example.test',
  status: 'idle',
  resendAvailableAt: '2027-01-15T12:00:30.000Z',
  resendStatus: 'idle',
  resendRetryAfterSeconds: null,
  onSubmit: noop,
  onResend: noop,
  onChangeEmail: noop,
} satisfies SignInViewModel['code'];

export const signInMethods = {
  stage: 'methods',
  reason: null,
  joinsOpen: null,
  signingUp: false,
  chosenMethod: null,
  providersBusy: false,
  passkey: { onPress: noop, onCreate: noop, onSignIn: noop },
  appleButton: null,
  googleButton: FIXTURE_GOOGLE_BUTTON,
  providersDrawn: true,
  providersRoom: { apple: 0, google: size.buttonLarge },
  notice: null,
  legalLinks: {
    terms: 'https://example.test/terms',
    privacyPolicy: 'https://example.test/privacy',
  },
  onOpenEmail: noop,
  email: { status: 'idle', errorCode: null, retryAfterSeconds: null, onSubmit: noop },
  code: null,
  statePicker: null,
  blocked: null,
  offline: false,
  canLeave: false,
  canLeaveEmail: true,
  onBack: noop,
} satisfies SignInViewModel;

/** The app on an iPhone, which has Apple's button and no passkeys yet. */
export const signInMethodsPhone = {
  ...signInMethods,
  passkey: null,
  appleButton: FIXTURE_APPLE_BUTTON,
  providersRoom: { apple: size.buttonLarge, google: size.buttonLarge },
} satisfies SignInViewModel;

/** No passkey was found at once: a new one, or the one the person has. */
export const signInPasskey = {
  ...signInMethods,
  stage: 'passkey',
} satisfies SignInViewModel;

/** The passkey that was touched belongs to no account. */
export const signInPasskeyUnknown = {
  ...signInPasskey,
  notice: { code: 'passkey_unknown', retryAfterSeconds: null },
} satisfies SignInViewModel;

/** A visitor asked for their campaigns by an address. */
export const signInForCampaigns = {
  ...signInMethods,
  reason: 'campaigns',
  canLeave: true,
} satisfies SignInViewModel;

/** A visitor opened the address of a discussion, of which nothing is known here. */
export const signInForDiscussion = {
  ...signInMethods,
  reason: 'discussion',
  joinsOpen: true,
  canLeave: true,
} satisfies SignInViewModel;

/** A visitor pressed Discuss on a record page. */
export const signInForDiscuss = {
  ...signInMethods,
  reason: 'discuss',
  joinsOpen: true,
  canLeave: true,
} satisfies SignInViewModel;

export const signInMethodsEmailOnly = {
  ...signInMethods,
  stage: 'email',
  passkey: null,
  googleButton: null,
  providersRoom: { apple: 0, google: 0 },
  canLeaveEmail: false,
} satisfies SignInViewModel;

export const signInMethodsBusy = {
  ...signInMethods,
  providersBusy: true,
} satisfies SignInViewModel;

export const signInMethodsNotice = {
  ...signInMethods,
  notice: { code: 'account_deleting', retryAfterSeconds: null },
} satisfies SignInViewModel;

export const signInMethodsBanned = {
  ...signInMethods,
  notice: { code: 'account_banned', retryAfterSeconds: null },
} satisfies SignInViewModel;

export const signInMethodsSignupsClosed = {
  ...signInMethods,
  notice: { code: 'signups_closed', retryAfterSeconds: null },
} satisfies SignInViewModel;

// D-455: a build that calls another variant's API
export const signInMethodsNoApple = {
  ...signInMethodsPhone,
  appleButton: null,
  providersRoom: { apple: 0, google: size.buttonLarge },
} satisfies SignInViewModel;

/** Email was chosen in the sign-up prompt: its field has the focus, and the page it came from is behind. */
export const signInEmail = {
  ...signInMethods,
  stage: 'email',
  chosenMethod: 'email',
  canLeave: true,
} satisfies SignInViewModel;

/** Apple was chosen in the prompt: its button has the focus. */
export const signInAppleFirst = {
  ...signInMethodsPhone,
  chosenMethod: 'apple',
  canLeave: true,
} satisfies SignInViewModel;

/** Google was chosen in the prompt: its button has the focus. */
export const signInGoogleFirst = {
  ...signInMethodsPhone,
  chosenMethod: 'google',
  canLeave: true,
} satisfies SignInViewModel;

export const signInEmailSending = {
  ...signInEmail,
  email: { ...signInMethods.email, status: 'sending' },
} satisfies SignInViewModel;

export const signInEmailError = {
  ...signInEmail,
  email: { ...signInMethods.email, errorCode: 'email_undeliverable' },
} satisfies SignInViewModel;

export const signInCode = {
  ...signInMethods,
  stage: 'code',
  code: CODE,
} satisfies SignInViewModel;

/** The code stage: the one stage that draws an address, here a long one. */
export const signInLongText = {
  ...signInCode,
  code: { ...CODE, sentTo: LONG_TEXT.email },
} satisfies SignInViewModel;

export const signInCodeChecking = {
  ...signInCode,
  code: { ...CODE, status: 'checking' },
} satisfies SignInViewModel;

export const signInCodeWrong = {
  ...signInCode,
  code: { ...CODE, status: 'wrong' },
} satisfies SignInViewModel;

export const signInCodeLocked = {
  ...signInCode,
  code: { ...CODE, status: 'locked' },
} satisfies SignInViewModel;

export const signInCodeExpired = {
  ...signInCode,
  code: { ...CODE, status: 'expired' },
} satisfies SignInViewModel;

export const signInCodeResendLimited = {
  ...signInCode,
  code: { ...CODE, resendStatus: 'limited', resendRetryAfterSeconds: 900 },
} satisfies SignInViewModel;

export const signInCheckingAge = {
  ...signInMethods,
  stage: 'checkingAge',
  signingUp: true,
} satisfies SignInViewModel;

export const signInFinishing = {
  ...signInMethods,
  stage: 'finishing',
  signingUp: true,
} satisfies SignInViewModel;

export const signInState = {
  ...signInMethods,
  stage: 'state',
  signingUp: true,
  statePicker: { codes: STATE_CODES, onSubmit: noop },
} satisfies SignInViewModel;

export const signInAdultsOnly = {
  ...signInMethods,
  blocked: 'adultsOnly',
} satisfies SignInViewModel;

export const signInStateUnavailable = {
  ...signInMethods,
  blocked: { stateUnavailable: 'VT' },
} satisfies SignInViewModel;

export const signInOffline = {
  ...signInMethods,
  offline: true,
} satisfies SignInViewModel;
