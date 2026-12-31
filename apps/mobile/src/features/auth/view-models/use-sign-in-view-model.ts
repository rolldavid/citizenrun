import { START_PATH, STATE_CODES, StartEmailSignInBodySchema } from '@citizenrun/shared';
import type { SessionInfo, SignupDetails } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useReducer, useRef, useState } from 'react';

import { buildVariants, hidesAppleSignIn } from '@/lib/env';
import { handedToSignIn, handToSignIn } from '@/lib/google-answer';
import { joinsOpenKnown, joinsOpenNow } from '@/lib/joins-open';
import { canGoBack, goBack, publicPageUrl, rememberNext, replaceWith } from '@/lib/navigation';
import { dropPendingAction } from '@/lib/pending-action';
import { notePasskeyOwner } from '@/lib/passkey-name';
import { chosenSignUpMethod, forgetSignUpMethod } from '@/lib/sign-up-request';
import { failureCode, useIsOnline } from '@/lib/view-models/query';
import type { ApiFailure, Outcome } from '@/lib/view-models/query';
import { ageAssurance } from '@/platform/age-assurance';
import type { AgeOutcome } from '@/platform/age-assurance';
import { storage } from '@/platform/storage';

import { startSession } from '../data/session-start';
import {
  postAppleHandoff,
  postAppleToken,
  postGoogleToken,
  postNewPasskey,
  requestEmailCode,
  retryAfterOf,
  verifyEmailCode,
} from '../data/sign-in-requests';

import type { EmailCodeEvent } from './email-code.machine';
import { INITIAL_SIGN_IN_STATE, ageAnswerOf, isSigningUp, signInReducer } from './sign-in.machine';
import type { AgeCheckedEvent, PendingCredential, SignInEvent } from './sign-in.machine';
import type { SignInViewModel } from './sign-in.types';
import { signInReasonOf } from './sign-in-reason';
import { buildSignupDetails } from './signup-details';
import { notePasskeyUsed, usePasskey } from './use-passkey';
import { useProviders } from './use-providers';
import type { ProviderAttempt } from './use-providers';

const CODE_REFUSALS: ReadonlySet<string> = new Set([
  'code_invalid',
  'code_attempts_exhausted',
  'code_expired',
]);

function emailEvent(event: EmailCodeEvent): SignInEvent {
  return { type: 'emailCode', event };
}

function isSignupRequired(failure: ApiFailure): boolean {
  return failure.kind === 'api' && failure.code === 'signup_details_required';
}

// SCR-sign-in rule 3 (D-530)
function isStateRequired(failure: ApiFailure): boolean {
  return (
    failure.kind === 'api' &&
    failure.code === 'invalid_request' &&
    failure.fields['signup.state'] === 'required'
  );
}

/** A new account on its way: the credential, and what its request says of the person. */
type SignUp = { pending: PendingCredential; age: SignupDetails['age']; state: string | null };

// SCR-sign-in rule 1: the first credential, repeated with the sign-up answers.
function repeatWithSignup(
  pending: PendingCredential,
  signup: SignupDetails,
): Promise<Outcome<SessionInfo>> {
  switch (pending.kind) {
    case 'email':
      return verifyEmailCode({
        pendingToken: pending.pendingToken,
        code: pending.code,
        intent: 'sign_in',
        signup,
      });
    case 'apple':
      return postAppleToken({
        idToken: pending.idToken,
        code: pending.code,
        nonce: pending.nonce,
        intent: 'sign_in',
        signup,
        ...(pending.name !== null ? { name: pending.name } : {}),
      });
    case 'apple_handoff':
      return postAppleHandoff({
        code: pending.code,
        nonce: pending.nonce,
        intent: 'sign_in',
        signup,
      });
    case 'google':
      return postGoogleToken({
        idToken: pending.idToken,
        nonce: pending.nonce,
        intent: 'sign_in',
        signup,
      });
    case 'passkey':
      return postNewPasskey({
        challenge: pending.challenge,
        credential: pending.credential,
        givesSecret: pending.givesSecret,
        signup,
      });
  }
}

// PM-age-assurance "Callers": the sign-up account step. It asks the person nothing (D-897).
async function checkAge(): Promise<AgeCheckedEvent> {
  if (!ageAssurance.storeSignalSupported) return { type: 'storeSignalUnsupported' };
  let outcome: AgeOutcome;
  try {
    outcome = await ageAssurance.requestStoreSignal();
  } catch {
    outcome = { kind: 'unavailable' };
  }
  return { type: 'storeSignal', outcome };
}

/** Whether a discussion can be joined, asked for only where the page speaks of one. */
function useJoinsOpen(asks: boolean): boolean | null {
  const [open, setOpen] = useState(() => (asks ? joinsOpenKnown() : null));
  useEffect(() => {
    if (!asks) return;
    let isHere = true;
    void joinsOpenNow().then((answer) => {
      if (isHere && answer !== null) setOpen(answer);
    });
    return () => {
      isHere = false;
    };
  }, [asks]);
  return open;
}

/** SCR-sign-in. The route file passes the `next` parameter. */
export function useSignInViewModel(input: { next: string | null }): SignInViewModel {
  // Read once, as the screen opens: the prompt that asked has already offered every way in.
  const [chosenMethod] = useState(chosenSignUpMethod);
  useEffect(forgetSignUpMethod, []);
  const [state, dispatch] = useReducer(signInReducer, INITIAL_SIGN_IN_STATE, (initial) =>
    chosenMethod === 'email' ? { ...initial, stage: 'email' as const } : initial,
  );
  // Read once as well: the answer Google's own page gave, where the person comes from there.
  const [googleAnswer] = useState(handedToSignIn);
  const [isFinishingGoogle, setFinishingGoogle] = useState(googleAnswer?.result.kind === 'token');
  // Read once too: the press is taken by whoever finishes it, and the words stay as they were.
  const [reason] = useState(() =>
    signInReasonOf(input.next, storage.get('action.pending')?.action.kind ?? null),
  );
  const joinsOpen = useJoinsOpen(reason === 'discussion' || reason === 'discuss');
  const [hasPageBehind] = useState(canGoBack);
  // Whoever was sent here from a private address has a way on without an account.
  const canLeave = hasPageBehind || reason !== null;
  const offline = !useIsOnline();
  const client = useQueryClient();
  const inFlight = useRef(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const resending = useRef(false);
  const { emailCode } = state;
  // A person who may not have an account finishes nothing (D-1088).
  const isBlocked = state.blocked !== null;
  useEffect(() => {
    if (isBlocked) dropPendingAction();
  }, [isBlocked]);
  const challenge = emailCode.challenge;

  const finishSignIn = async (info: SessionInfo): Promise<void> => {
    const started = await startSession(info, client);
    if (started === 'store_failed') {
      dispatch({ type: 'providerNotice', code: 'generic', retryAfterSeconds: null });
      return;
    }
    if (info.created) rememberNext(input.next);
    dispatch({ type: 'signedIn' });
  };

  const finish = async (signUp: SignUp): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    const { pending, ...answers } = signUp;
    const outcome = await repeatWithSignup(pending, buildSignupDetails(answers));
    inFlight.current = false;
    if (outcome.ok) {
      if (pending.kind === 'passkey') {
        pending.onAnswer(null);
        notePasskeyUsed();
        notePasskeyOwner(outcome.value.me.id, pending.owner);
      }
      await finishSignIn(outcome.value);
      return;
    }
    if (isStateRequired(outcome.failure)) {
      dispatch({ type: 'stateRequired' });
      return;
    }
    dispatch({
      type: 'finishRefused',
      code: failureCode(outcome.failure),
      retryAfterSeconds: retryAfterOf(outcome.failure),
    });
    // Behind it, as what goes on by itself begins on the screen of the two buttons.
    if (pending.kind === 'passkey') pending.onAnswer(outcome.failure);
  };

  // A new person: the account is made at once, with nothing asked in between (D-1220).
  const startSignup = (pending: PendingCredential): void => {
    dispatch({ type: 'signupRequired', pending });
    void (async () => {
      const checked = await checkAge();
      // Whoever has left the screen meanwhile gets no account.
      if (!isHere.current) return;
      dispatch(checked);
      const age = ageAnswerOf(checked);
      if (age !== null) await finish({ pending, age, state: null });
    })();
  };

  const onStart = (): void => {
    dispatch({ type: 'providerStarted' });
  };
  const onAttempt = (attempt: ProviderAttempt): void => {
    switch (attempt.kind) {
      case 'session':
        void finishSignIn(attempt.info);
        return;
      case 'signupRequired':
        startSignup(attempt.pending);
        return;
      case 'refused':
        dispatch({
          type: 'providerNotice',
          code: attempt.code,
          retryAfterSeconds: attempt.retryAfterSeconds,
        });
        return;
    }
  };

  const [isPasskeyAsked, setPasskeyAsked] = useState(false);
  const passkeys = usePasskey({
    intent: 'sign_in',
    enabled: true,
    onStart: () => {
      setPasskeyAsked(true);
      onStart();
    },
    onEnded: () => {
      setPasskeyAsked(false);
      dispatch({ type: 'providerEnded' });
    },
    onAttempt,
    onChoose: (notice) => {
      dispatch({ type: 'passkeyOpened', notice });
    },
  });

  const providers = useProviders({
    intent: 'sign_in',
    enabled: true,
    disabled: isPasskeyAsked || offline,
    back: () => input.next,
    onStart,
    onEnded: () => {
      setFinishingGoogle(false);
      dispatch({ type: 'providerEnded' });
    },
    onAttempt,
  });
  const { goToGoogle, finishGoogle } = providers;

  // What was chosen in the prompt begins here, with no second press where the way in allows it.
  const { press } = passkeys;
  useEffect(() => {
    if (googleAnswer !== null) {
      handToSignIn(null);
      finishGoogle(googleAnswer);
    } else if (chosenMethod === 'passkey') press();
    else if (chosenMethod === 'google') goToGoogle();
  }, [googleAnswer, chosenMethod, press, goToGoogle, finishGoogle]);

  const onSubmitEmail = (typed: string): void => {
    if (offline || state.providersBusy || inFlight.current) return;
    if (emailCode.email.status === 'sending') return;
    const email = typed.trim().toLowerCase();
    if (!StartEmailSignInBodySchema.safeParse({ email }).success) {
      dispatch(
        emailEvent({ type: 'emailFailed', code: 'invalid_request', retryAfterSeconds: null }),
      );
      return;
    }
    inFlight.current = true;
    dispatch(emailEvent({ type: 'emailSubmitted' }));
    void (async () => {
      const outcome = await requestEmailCode({ email });
      inFlight.current = false;
      dispatch(
        emailEvent(
          outcome.ok
            ? { type: 'emailSent', sentTo: email, result: outcome.value }
            : {
                type: 'emailFailed',
                code: failureCode(outcome.failure),
                retryAfterSeconds: retryAfterOf(outcome.failure),
              },
        ),
      );
    })();
  };

  const onSubmitCode = (code: string): void => {
    if (offline || inFlight.current || challenge === null) return;
    if (emailCode.code.status === 'checking') return;
    const { pendingToken } = challenge;
    inFlight.current = true;
    dispatch(emailEvent({ type: 'codeSubmitted' }));
    void (async () => {
      const outcome = await verifyEmailCode({ pendingToken, code, intent: 'sign_in' });
      inFlight.current = false;
      if (outcome.ok) {
        dispatch(emailEvent({ type: 'codeAccepted' }));
        await finishSignIn(outcome.value);
        return;
      }
      const { failure } = outcome;
      if (isSignupRequired(failure)) {
        startSignup({ kind: 'email', pendingToken, code });
        return;
      }
      if (failure.kind === 'api' && CODE_REFUSALS.has(failure.code)) {
        dispatch(emailEvent({ type: 'codeRefused', code: failure.code }));
        return;
      }
      dispatch({
        type: 'finishRefused',
        code: failureCode(failure),
        retryAfterSeconds: retryAfterOf(failure),
      });
    })();
  };

  const onResend = (): void => {
    // The ref, not the rendered status: two presses before a render send one request
    if (offline || challenge === null || resending.current) return;
    if (emailCode.code.resendStatus === 'sending') return;
    if (Date.now() < Date.parse(challenge.resendAvailableAt)) return;
    resending.current = true;
    dispatch(emailEvent({ type: 'resendSubmitted' }));
    void (async () => {
      const outcome = await requestEmailCode({
        email: challenge.sentTo,
        pendingToken: challenge.pendingToken,
      });
      resending.current = false;
      dispatch(
        emailEvent(
          outcome.ok
            ? { type: 'resent', result: outcome.value }
            : {
                type: 'resendFailed',
                code: failureCode(outcome.failure),
                retryAfterSeconds: retryAfterOf(outcome.failure),
              },
        ),
      );
    })();
  };

  const onSubmitState = (code: string): void => {
    const { pending, age } = state;
    if (offline || inFlight.current || pending === null || age === null) return;
    dispatch({ type: 'statePicked', code });
    void finish({ pending, age, state: code });
  };

  const onBack = (): void => {
    const { blocked } = state;
    if (blocked === 'adultsOnly') {
      // The welcome address draws this same screen, so the refusal is cleared here too.
      dispatch({ type: 'clearBlock' });
      replaceWith('/welcome');
      return;
    }
    if (blocked !== null) {
      dispatch({ type: 'clearBlock' });
      dispatch({ type: 'back' });
      return;
    }
    if (state.stage === 'methods' || (state.stage === 'email' && startsAtEmail)) {
      goBack(START_PATH);
      return;
    }
    passkeys.stop();
    dispatch({ type: 'back' });
  };

  // Before any other rule: a build that calls another variant's API offers no Apple sign-in.
  const hidesApple = hidesAppleSignIn(buildVariants);
  // Where the address is all there is to give, the first screen asks for it.
  const onlyEmail = providers.none && !passkeys.offered;
  const startsAtEmail = chosenMethod === 'email' || onlyEmail;
  const stage = onlyEmail && state.stage === 'methods' ? 'email' : state.stage;
  return {
    stage: isFinishingGoogle ? 'finishing' : stage,
    reason,
    joinsOpen,
    signingUp: isSigningUp(state),
    chosenMethod,
    providersBusy: state.providersBusy,
    passkey: passkeys.offered
      ? { onPress: passkeys.press, onCreate: passkeys.create, onSignIn: passkeys.signIn }
      : null,
    appleButton: hidesApple ? null : providers.appleButton,
    googleButton: providers.googleButton,
    providersDrawn: providers.drawn,
    providersRoom: hidesApple ? { ...providers.room, apple: 0 } : providers.room,
    notice: state.notice,
    legalLinks: { terms: publicPageUrl('/terms'), privacyPolicy: publicPageUrl('/privacy') },
    onOpenEmail: () => {
      dispatch({ type: 'emailOpened' });
    },
    email: { ...emailCode.email, onSubmit: onSubmitEmail },
    code:
      state.stage === 'code' && challenge !== null
        ? {
            sentTo: challenge.sentTo,
            status: emailCode.code.status,
            resendAvailableAt: challenge.resendAvailableAt,
            resendStatus: emailCode.code.resendStatus,
            resendRetryAfterSeconds: emailCode.code.resendRetryAfterSeconds,
            onSubmit: onSubmitCode,
            onResend,
            onChangeEmail: () => {
              dispatch(emailEvent({ type: 'changeEmail' }));
            },
          }
        : null,
    statePicker: state.stage === 'state' ? { codes: STATE_CODES, onSubmit: onSubmitState } : null,
    blocked: state.blocked,
    offline,
    canLeave,
    canLeaveEmail: canLeave || !startsAtEmail,
    onBack,
  };
}
