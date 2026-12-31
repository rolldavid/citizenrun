import type {
  EmailStartResult,
  NonceResult,
  PasskeyAssertion,
  PasskeyChallenge,
  PasskeyPurpose,
  PasskeyRegistration,
  SessionInfo,
  SignupDetails,
} from '@citizenrun/shared';
import type { SignupDetails as SignupDetailsBody } from '@citizenrun/shared/api';
import {
  appleSignInHandoff,
  createAuthNonce,
  signInWithApple,
  signInWithGoogle,
  signInWithPasskey,
  signUpWithPasskey,
  startEmailSignIn,
  startPasskey,
  verifyEmailSignIn,
} from '@citizenrun/shared/api';

import { attempt } from '@/lib/view-models/query';
import type { ApiFailure, Outcome } from '@/lib/view-models/query';

import { giveWayToSignIn } from './running-logout';

export type SignInIntent = 'sign_in' | 'reauth';

/** The wait a refusal carries (Retry-After), else null. */
export function retryAfterOf(failure: ApiFailure): number | null {
  return failure.kind === 'api' ? failure.retryAfterSeconds : null;
}

// The body's optional `state` key is present only when it holds a value.
function signupDetails({ state, ...rest }: SignupDetails): SignupDetailsBody {
  return { ...rest, ...(state === undefined ? {} : { state }) };
}

function signupBody(signup: SignupDetails | undefined): { signup?: SignupDetailsBody } {
  return signup === undefined ? {} : { signup: signupDetails(signup) };
}

// E-AUTH-01
export function requestEmailCode(body: {
  email: string;
  pendingToken?: string;
}): Promise<Outcome<EmailStartResult>> {
  return attempt(() => startEmailSignIn(body));
}

// E-AUTH-02
export function verifyEmailCode(body: {
  pendingToken: string;
  code: string;
  intent: SignInIntent | 'add_email';
  signup?: SignupDetails;
}): Promise<Outcome<SessionInfo>> {
  const { signup, ...rest } = body;
  giveWayToSignIn();
  return attempt(() => verifyEmailSignIn({ ...rest, ...signupBody(signup) }));
}

// E-AUTH-03
export function requestNonce(): Promise<Outcome<NonceResult>> {
  return attempt(() => createAuthNonce({}));
}

// E-AUTH-04
export function postAppleToken(body: {
  idToken: string;
  code: string | null;
  nonce: string;
  name?: { givenName: string | null; familyName: string | null };
  intent: SignInIntent;
  signup?: SignupDetails;
}): Promise<Outcome<SessionInfo>> {
  const { signup, ...rest } = body;
  giveWayToSignIn();
  return attempt(() => signInWithApple({ ...rest, ...signupBody(signup) }));
}

// E-AUTH-06
export function postAppleHandoff(body: {
  code: string;
  nonce: string;
  intent: SignInIntent;
  signup?: SignupDetails;
}): Promise<Outcome<SessionInfo>> {
  const { signup, ...rest } = body;
  giveWayToSignIn();
  return attempt(() => appleSignInHandoff({ ...rest, ...signupBody(signup) }));
}

// E-AUTH-08
export function postGoogleToken(body: {
  idToken: string;
  nonce: string;
  intent: SignInIntent;
  signup?: SignupDetails;
}): Promise<Outcome<SessionInfo>> {
  const { signup, ...rest } = body;
  giveWayToSignIn();
  return attempt(() => signInWithGoogle({ ...rest, ...signupBody(signup) }));
}

// D-1231
export function requestPasskeyChallenge(
  purpose: PasskeyPurpose,
): Promise<Outcome<PasskeyChallenge>> {
  return attempt(() => startPasskey({ purpose }));
}

// D-1231
export function postPasskey(body: {
  challenge: string;
  credential: PasskeyAssertion;
  intent: SignInIntent;
}): Promise<Outcome<SessionInfo>> {
  giveWayToSignIn();
  return attempt(() => signInWithPasskey(body));
}

// D-1231
export function postNewPasskey(body: {
  challenge: string;
  credential: PasskeyRegistration;
  givesSecret: boolean | null;
  signup: SignupDetails;
}): Promise<Outcome<SessionInfo>> {
  const { signup, ...rest } = body;
  giveWayToSignIn();
  return attempt(() => signUpWithPasskey({ ...rest, signup: signupDetails(signup) }));
}
