import { describe, expect, it } from 'vitest';

import { MADE } from '@/test/platform/passkey';

import { emailCodeReducer, INITIAL_EMAIL_CODE_STATE } from './email-code.machine';
import type { EmailCodeState } from './email-code.machine';
import { INITIAL_SIGN_IN_STATE, isSigningUp, signInReducer } from './sign-in.machine';
import type { PendingCredential, SignInEvent, SignInMachineState } from './sign-in.machine';
import type { SignInStage } from './sign-in.types';

const EMAIL_PENDING: PendingCredential = {
  kind: 'email',
  pendingToken: 'p'.repeat(43),
  code: '123456',
};
const GOOGLE_PENDING: PendingCredential = {
  kind: 'google',
  idToken: 'fixture-id-token',
  nonce: 'n'.repeat(43),
};
const PASSKEY_PENDING: PendingCredential = {
  kind: 'passkey',
  challenge: 'c'.repeat(43),
  credential: MADE.credential,
  givesSecret: true,
  owner: { rpId: 'app.example.test', userHandle: 'aGFuZGxl' },
  secret: null,
  onAnswer: () => undefined,
};
const NONE = { method: 'none', sourceTier: null } as const;
const STORE = { method: 'store_signal', sourceTier: 'declared' } as const;
const DROPPED = { pending: null, age: null, state: null };

const START_RESULT = {
  pendingToken: 'p'.repeat(43),
  expiresAt: '2027-01-15T12:10:00.000Z',
  resendAvailableAt: '2027-01-15T12:00:30.000Z',
};
const CODE_STAGE: EmailCodeState = emailCodeReducer(INITIAL_EMAIL_CODE_STATE, {
  type: 'emailSent',
  sentTo: 'fixture@example.test',
  result: START_RESULT,
});

function at(stage: SignInStage, overrides: Partial<SignInMachineState> = {}): SignInMachineState {
  return { ...INITIAL_SIGN_IN_STATE, stage, ...overrides };
}

function run(state: SignInMachineState, ...events: SignInEvent[]): SignInMachineState {
  return events.reduce(signInReducer, state);
}

/** A sign-up waiting on the final request, with every answer given. */
function finishing(pending: PendingCredential = EMAIL_PENDING): SignInMachineState {
  return at('finishing', {
    pending,
    age: NONE,
    emailCode: CODE_STAGE,
  });
}

describe('signInReducer', () => {
  it('opens on the methods with nothing pending', () => {
    expect(INITIAL_SIGN_IN_STATE).toMatchObject({
      stage: 'methods',
      pending: null,
      notice: null,
      blocked: null,
      providersBusy: false,
    });
  });

  it('asking for a code stays on the address and clears the notice', () => {
    const state = run(at('email', { notice: { code: 'unavailable', retryAfterSeconds: null } }), {
      type: 'emailCode',
      event: { type: 'emailSubmitted' },
    });
    expect(state.stage).toBe('email');
    expect(state.notice).toBeNull();
    expect(state.emailCode.email.status).toBe('sending');
  });

  it('a refused address stays where it is typed, with its error on the field', () => {
    const state = run(
      at('email'),
      { type: 'emailCode', event: { type: 'emailSubmitted' } },
      {
        type: 'emailCode',
        event: { type: 'emailFailed', code: 'email_undeliverable', retryAfterSeconds: null },
      },
    );
    expect(state.stage).toBe('email');
    expect(state.emailCode.email.errorCode).toBe('email_undeliverable');
  });

  it("a returning person's first answer never asks for the age", () => {
    const sent = run(
      at('email'),
      { type: 'emailCode', event: { type: 'emailSubmitted' } },
      {
        type: 'emailCode',
        event: { type: 'emailSent', sentTo: 'fixture@example.test', result: START_RESULT },
      },
    );
    expect(sent.stage).toBe('code');
    const signedIn = run(
      sent,
      { type: 'emailCode', event: { type: 'codeSubmitted' } },
      { type: 'emailCode', event: { type: 'codeAccepted' } },
      { type: 'signedIn' },
    );
    expect(signedIn.stage).toBe('code');
    expect(isSigningUp(signedIn)).toBe(false);
    expect(signedIn.pending).toBeNull();
  });

  it('a failed resend leads back to where the address is typed', () => {
    const state = run(at('code', { emailCode: CODE_STAGE }), {
      type: 'emailCode',
      event: { type: 'resendFailed', code: 'email_undeliverable', retryAfterSeconds: null },
    });
    expect(state.stage).toBe('email');
    expect(state.emailCode.email.errorCode).toBe('email_undeliverable');
  });

  it('signup details are asked only after the server asks', () => {
    const fromCode = run(at('code', { emailCode: CODE_STAGE, providersBusy: true }), {
      type: 'signupRequired',
      pending: EMAIL_PENDING,
    });
    expect(fromCode).toMatchObject({
      stage: 'checkingAge',
      pending: EMAIL_PENDING,
      age: null,
      state: null,
      notice: null,
      providersBusy: false,
    });
    expect(isSigningUp(fromCode)).toBe(true);
    const fromMethods = run(at('methods'), { type: 'signupRequired', pending: GOOGLE_PENDING });
    expect(fromMethods.stage).toBe('checkingAge');
    expect(fromMethods.pending).toEqual(GOOGLE_PENDING);
  });

  it('a store adult goes straight on to the account, with its tier', () => {
    const state = run(at('checkingAge', { pending: EMAIL_PENDING }), {
      type: 'storeSignal',
      outcome: { kind: 'adult', tier: 'confirmed' },
    });
    expect(state.stage).toBe('finishing');
    expect(state.age).toEqual({ method: 'store_signal', sourceTier: 'confirmed' });
  });

  it('a store minor stops sign-up', () => {
    const state = run(at('checkingAge', { pending: EMAIL_PENDING }), {
      type: 'storeSignal',
      outcome: { kind: 'minor', tier: 'declared', under13: false },
    });
    expect(state).toMatchObject({ blocked: 'adultsOnly', stage: 'methods', ...DROPPED });
  });

  it('a store minor under 13 stops sign-up the same way', () => {
    const state = run(at('checkingAge', { pending: EMAIL_PENDING }), {
      type: 'storeSignal',
      outcome: { kind: 'minor', tier: 'confirmed', under13: true },
    });
    expect(state).toMatchObject({ blocked: 'adultsOnly', stage: 'methods', ...DROPPED });
  });

  it('with no store signal sign-up goes straight on to the account and asks no age', () => {
    const unavailable = run(at('checkingAge', { pending: EMAIL_PENDING }), {
      type: 'storeSignal',
      outcome: { kind: 'unavailable' },
    });
    const unsupported = run(at('checkingAge', { pending: EMAIL_PENDING }), {
      type: 'storeSignalUnsupported',
    });
    for (const state of [unavailable, unsupported]) {
      expect(state.stage).toBe('finishing');
      expect(state.age).toEqual(NONE);
      expect(state.pending).toEqual(EMAIL_PENDING);
      expect(state.blocked).toBeNull();
    }
  });

  it('holds no AI-screening answer, and has no stage that asks one or an agreement', () => {
    expect(Object.keys(INITIAL_SIGN_IN_STATE).sort()).toEqual([
      'age',
      'blocked',
      'emailCode',
      'notice',
      'pending',
      'providersBusy',
      'stage',
      'state',
    ]);
    const stages: Record<SignInStage, true> = {
      methods: true,
      passkey: true,
      email: true,
      code: true,
      checkingAge: true,
      state: true,
      finishing: true,
    };
    expect(Object.keys(stages)).toHaveLength(7);
  });

  it('the state picker shows only after the server asks', () => {
    const asked = run(finishing(), { type: 'stateRequired' });
    expect(asked.stage).toBe('state');
    const picked = run(asked, { type: 'statePicked', code: 'VT' });
    expect(picked.stage).toBe('finishing');
    expect(picked.state).toBe('VT');
    expect(run(at('checkingAge'), { type: 'stateRequired' }).stage).toBe('checkingAge');
    expect(run(at('finishing'), { type: 'statePicked', code: 'VT' }).state).toBeNull();
  });

  it('an expired code during sign-up returns to the code', () => {
    const state = run(finishing(), {
      type: 'finishRefused',
      code: 'code_expired',
      retryAfterSeconds: null,
    });
    expect(state).toMatchObject({ stage: 'code', ...DROPPED });
    expect(state.emailCode.code.status).toBe('expired');
    expect(state.emailCode.challenge).not.toBeNull();
  });

  it('an expired provider credential returns to the methods with the notice', () => {
    const state = run(finishing(GOOGLE_PENDING), {
      type: 'finishRefused',
      code: 'code_expired',
      retryAfterSeconds: null,
    });
    expect(state.stage).toBe('methods');
    expect(state.notice).toEqual({ code: 'code_expired', retryAfterSeconds: null });
  });

  it('a withheld state blocks with its code', () => {
    const state = run(
      { ...finishing(), state: 'VT' },
      { type: 'finishRefused', code: 'unavailable_in_state', retryAfterSeconds: null },
    );
    expect(state).toMatchObject({
      blocked: { stateUnavailable: 'VT' },
      stage: 'methods',
      ...DROPPED,
    });
  });

  it('a store-signal requirement shows the notice on the methods', () => {
    const state = run(finishing(), {
      type: 'finishRefused',
      code: 'age_signal_required',
      retryAfterSeconds: null,
    });
    expect(state).toMatchObject({
      stage: 'methods',
      notice: { code: 'age_signal_required', retryAfterSeconds: null },
      ...DROPPED,
    });
  });

  it('any other refusal returns to its own way in, with its code and wait', () => {
    const fromFinishing = run(finishing(), {
      type: 'finishRefused',
      code: 'rate_limited',
      retryAfterSeconds: 60,
    });
    expect(fromFinishing).toMatchObject({
      stage: 'email',
      notice: { code: 'rate_limited', retryAfterSeconds: 60 },
      ...DROPPED,
    });
    expect(fromFinishing.emailCode).toEqual(INITIAL_EMAIL_CODE_STATE);
    const refusal = {
      type: 'finishRefused',
      code: 'signups_closed',
      retryAfterSeconds: null,
    } as const;
    expect(run(finishing(PASSKEY_PENDING), refusal)).toMatchObject({
      stage: 'passkey',
      notice: { code: 'signups_closed', retryAfterSeconds: null },
      ...DROPPED,
    });
    expect(run(finishing(GOOGLE_PENDING), refusal).stage).toBe('methods');
    const fromCode = run(at('code', { emailCode: CODE_STAGE }), {
      type: 'finishRefused',
      code: 'account_deleting',
      retryAfterSeconds: null,
    });
    expect(fromCode.stage).toBe('email');
    expect(fromCode.notice).toEqual({ code: 'account_deleting', retryAfterSeconds: null });
    expect(fromCode.emailCode).toEqual(INITIAL_EMAIL_CODE_STATE);
  });

  it('a session ends the pending sign-up and the busy state', () => {
    const state = run(finishing(), { type: 'signedIn' });
    expect(state.stage).toBe('finishing');
    expect(state.pending).toBeNull();
    expect(state.providersBusy).toBe(false);
  });

  it('a provider flow marks the methods busy and clears the notice', () => {
    const state = run(at('methods', { notice: { code: 'unavailable', retryAfterSeconds: null } }), {
      type: 'providerStarted',
    });
    expect(state.providersBusy).toBe(true);
    expect(state.notice).toBeNull();
  });

  it('the end of a provider flow ends the busy state', () => {
    expect(
      run(at('methods', { providersBusy: true }), { type: 'providerEnded' }).providersBusy,
    ).toBe(false);
  });

  it('a provider refusal shows its notice on the methods', () => {
    const state = run(at('code', { providersBusy: true }), {
      type: 'providerNotice',
      code: 'provider_unavailable',
      retryAfterSeconds: null,
    });
    expect(state).toMatchObject({
      stage: 'methods',
      notice: { code: 'provider_unavailable', retryAfterSeconds: null },
      providersBusy: false,
    });
  });

  it('the address and the question about a passkey each open from the methods alone', () => {
    const asked = run(at('methods', { providersBusy: true }), {
      type: 'passkeyOpened',
      notice: null,
    });
    expect(asked).toMatchObject({ stage: 'passkey', notice: null, providersBusy: false });
    const notice = { code: 'passkey_unknown', retryAfterSeconds: null } as const;
    // The passkey that was touched there has no account: it is asked again, with the reason.
    expect(run(asked, { type: 'passkeyOpened', notice })).toMatchObject({
      stage: 'passkey',
      notice,
    });
    expect(run(at('methods'), { type: 'emailOpened' }).stage).toBe('email');
    // Not while another way in is under way, and not over a step further on.
    const busy = at('methods', { providersBusy: true });
    expect(run(busy, { type: 'emailOpened' })).toBe(busy);
    for (const stage of ['email', 'code', 'checkingAge', 'state', 'finishing'] as const) {
      const later = at(stage);
      expect(run(later, { type: 'passkeyOpened', notice: null }), stage).toBe(later);
      expect(run(later, { type: 'emailOpened' }), stage).toBe(later);
    }
  });

  it('a passkey shows its own work and its own refusal where it is asked for', () => {
    const busy = run(at('passkey'), { type: 'providerStarted' });
    expect(busy).toMatchObject({ stage: 'passkey', providersBusy: true });
    expect(
      run(busy, { type: 'providerNotice', code: 'rate_limited', retryAfterSeconds: 60 }),
    ).toMatchObject({
      stage: 'passkey',
      providersBusy: false,
      notice: { code: 'rate_limited', retryAfterSeconds: 60 },
    });
    expect(run(busy, { type: 'signupRequired', pending: PASSKEY_PENDING })).toMatchObject({
      stage: 'checkingAge',
      pending: PASSKEY_PENDING,
      providersBusy: false,
    });
  });

  it('back from the address or the passkey returns to the methods, with nothing left of them', () => {
    const notice = { code: 'generic', retryAfterSeconds: null } as const;
    for (const stage of ['email', 'passkey'] as const) {
      const state = run(at(stage, { notice, providersBusy: true }), { type: 'back' });
      expect(state).toEqual(INITIAL_SIGN_IN_STATE);
    }
  });

  it('back from the code returns to the address and forgets the challenge', () => {
    const state = run(at('code', { emailCode: CODE_STAGE }), { type: 'back' });
    expect(state.stage).toBe('email');
    expect(state.emailCode).toEqual(INITIAL_EMAIL_CODE_STATE);
  });

  it('back from the state picker returns to the methods and drops the pending sign-in', () => {
    for (const age of [NONE, STORE]) {
      const state = run(at('state', { pending: EMAIL_PENDING, age }), { type: 'back' });
      expect(state).toMatchObject({ stage: 'methods', ...DROPPED });
    }
  });

  it('back does nothing on the methods, while waiting or while blocked', () => {
    for (const state of [
      at('methods'),
      at('checkingAge', { pending: EMAIL_PENDING }),
      finishing(),
      at('methods', { blocked: 'adultsOnly' }),
    ]) {
      expect(run(state, { type: 'back' })).toBe(state);
    }
  });

  it('clearing a state block returns to the methods', () => {
    const state = run(at('methods', { blocked: { stateUnavailable: 'VT' } }), {
      type: 'clearBlock',
    });
    expect(state.blocked).toBeNull();
    expect(state.stage).toBe('methods');
  });

  it('ignores events that do not belong to the stage', () => {
    const cases: [SignInMachineState, SignInEvent][] = [
      [at('finishing'), { type: 'emailCode', event: { type: 'emailSubmitted' } }],
      [at('finishing'), { type: 'signupRequired', pending: EMAIL_PENDING }],
      [
        at('finishing'),
        { type: 'storeSignal', outcome: { kind: 'minor', tier: 'declared', under13: false } },
      ],
      [at('methods'), { type: 'storeSignalUnsupported' }],
      [at('finishing'), { type: 'storeSignalUnsupported' }],
      [at('methods'), { type: 'finishRefused', code: 'unavailable', retryAfterSeconds: null }],
      [at('code'), { type: 'providerStarted' }],
    ];
    for (const [state, event] of cases) {
      expect(signInReducer(state, event)).toBe(state);
    }
  });
});
