import { LEGAL_VERSIONS, STATE_CODES } from '@citizenrun/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render as renderView, waitFor } from '@testing-library/react';
import { Suspense, use } from 'react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readMeFromCache } from '@/features/system';
import { handedToSignIn, handToSignIn } from '@/lib/google-answer';
import { markNavigationReady, peekRememberedNext, resetNavigationState } from '@/lib/navigation';
import { askForAccount, takePendingAction } from '@/lib/pending-action';
import { getSessionPresence, resetSessionPresence } from '@/lib/session-state';
import { chosenSignUpMethod, rememberSignUpMethod } from '@/lib/sign-up-request';
import { fixtureMe, fixtureSessionInfo } from '@/lib/view-models/__fixtures__/common';
import type { ProviderButtonAppearance } from '@/platform/auth';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { ageAssuranceFake } from '@/test/platform/age-assurance';
import { authFake } from '@/test/platform/auth';
import { ageAssurance } from '@/platform/age-assurance';
import type { AgeOutcome } from '@/platform/age-assurance';
import { MADE, passkeyFake, TOUCHED } from '@/test/platform/passkey';
import { queryClientFake } from '@/test/platform/query-client';
import { sessionFake } from '@/test/platform/session';
import { storageFake } from '@/test/platform/storage';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls, setCanGoBack } from '@/test/router-mock';

import type { SignInViewModel } from './sign-in.types';
import { useSignInViewModel } from './use-sign-in-view-model';

// The system feature's index loads its screens: the web builds of these two libraries, as its own tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

// The build's variants, changed per test (D-455).
const build = vi.hoisted(() => {
  const value: { variants: { variant: string; apiVariant: string | null } } = {
    variants: { variant: 'development', apiVariant: null },
  };
  return value;
});
vi.mock('@/lib/env', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  get buildVariants() {
    return build.variants;
  },
}));

const EMAIL = 'fixture@example.test';
const CODE = '123456';
const PENDING = 'p'.repeat(43);
const START = {
  pendingToken: PENDING,
  expiresAt: '2027-01-15T12:10:00.000Z',
  resendAvailableAt: '2020-01-01T00:00:00.000Z',
};
const AGREEMENTS = {
  termsVersion: LEGAL_VERSIONS.terms,
  contentPolicyVersion: LEGAL_VERSIONS.content_policy,
  privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
};
/** What a new account is known by in a password manager. */
const HANDLE = 'bmV3LWhhbmRsZQ';
const RETURNING = fixtureSessionInfo({ created: false });
const CREATED = fixtureSessionInfo({
  created: true,
  me: fixtureMe({ onboardingStep: 'photo', onboardedAt: null }),
});

let stub: ApiStub;

type Reply = StubReply | ((index: number) => StubReply);

function answers(options: {
  start?: Reply;
  verify?: Reply;
  apple?: Reply;
  google?: Reply;
  passkeyIn?: Reply;
  passkeyUp?: Reply;
}): void {
  const pick = (reply: Reply, index: number): StubReply =>
    typeof reply === 'function' ? reply(index) : reply;
  stub.use([
    {
      method: 'POST',
      path: '/v1/auth/nonce',
      reply: json(200, {
        nonce: 'n'.repeat(43),
        nonceHash: 'fixture-hash',
        state: 's'.repeat(43),
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }),
    },
    {
      method: 'POST',
      path: '/v1/auth/email/start',
      reply: (_request, index) => pick(options.start ?? json(200, START), index),
    },
    {
      method: 'POST',
      path: '/v1/auth/email/verify',
      reply: (_request, index) => pick(options.verify ?? json(200, RETURNING), index),
    },
    {
      method: 'POST',
      path: '/v1/auth/apple',
      reply: (_request, index) => pick(options.apple ?? json(200, RETURNING), index),
    },
    {
      method: 'POST',
      path: '/v1/auth/google',
      reply: (_request, index) => pick(options.google ?? json(200, RETURNING), index),
    },
    {
      method: 'POST',
      path: '/v1/auth/passkey/challenge',
      reply: (request, index) =>
        json(200, {
          challenge: `challenge-${String(index + 1)}`.padEnd(43, 'c'),
          rpId: 'app.example.test',
          userHandle: (request.body as { purpose: string }).purpose === 'sign_up' ? HANDLE : null,
          passkeys: [],
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        }),
    },
    {
      method: 'POST',
      path: '/v1/auth/passkey/sign-in',
      reply: (_request, index) => pick(options.passkeyIn ?? json(200, RETURNING), index),
    },
    {
      method: 'POST',
      path: '/v1/auth/passkey/sign-up',
      reply: (_request, index) => pick(options.passkeyUp ?? json(200, CREATED), index),
    },
  ]);
}

/** The verify answers of a new person: details asked, then each later answer in turn. */
function newPerson(...later: StubReply[]): Reply {
  return (index) =>
    index === 0
      ? apiError(422, 'signup_details_required')
      : (later[index - 1] ?? json(200, CREATED));
}

function requests(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.path === path);
}

function verifyBodies(): unknown[] {
  return requests('/v1/auth/email/verify').map((request) => request.body);
}

type Hook = ReturnType<typeof renderHookWithClient<ReturnType<typeof useSignInViewModel>, unknown>>;

function render(next: string | null = null): Hook {
  return renderHookWithClient(() => useSignInViewModel({ next }));
}

/** From the methods to a submitted code. */
async function submitCode(hook: Hook): Promise<void> {
  act(() => {
    hook.result.current.email.onSubmit(` ${EMAIL.toUpperCase()} `);
  });
  await waitFor(() => {
    expect(hook.result.current.stage).toBe('code');
  });
  act(() => {
    hook.result.current.code?.onSubmit(CODE);
  });
}

async function reachStage(hook: Hook, stage: string): Promise<void> {
  await waitFor(() => {
    expect(hook.result.current.stage).toBe(stage);
  });
}

const APPEARANCE: ProviderButtonAppearance = {
  appleStyle: 'black',
  googleTheme: 'outline',
  googleShape: 'rectangular',
  googleSize: 'large',
  width: 320,
  height: 44,
};

/** The view-model with its two provider buttons drawn, as the screen draws them. */
function renderWithButtons(): { vm: () => SignInViewModel } {
  let latest: SignInViewModel | null = null;
  function Screen(): JSX.Element {
    const vm = useSignInViewModel({ next: null });
    latest = vm;
    const Apple = vm.appleButton;
    const Google = vm.googleButton;
    return (
      <>
        {Apple === null ? null : (
          <Apple appearance={APPEARANCE} testID="apple" accessibilityLabel="Apple" />
        )}
        {Google === null ? null : (
          <Google appearance={APPEARANCE} testID="google" accessibilityLabel="Google" />
        )}
      </>
    );
  }
  renderView(
    <QueryClientProvider client={queryClient.get()}>
      <Screen />
    </QueryClientProvider>,
  );
  return {
    vm: () => {
      if (latest === null) throw new Error('the screen never rendered');
      return latest;
    },
  };
}

beforeEach(() => {
  stub = installApiStub([]);
  answers({});
  configureTestApiClient();
  markNavigationReady();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  build.variants = { variant: 'development', apiVariant: null };
});

describe('the sign-in refusals and the Apple rule', () => {
  it('a banned identity returns to the address with its notice', async () => {
    answers({ verify: apiError(403, 'account_banned') });
    const hook = render();
    await submitCode(hook);
    await reachStage(hook, 'email');
    expect(hook.result.current.notice).toEqual({ code: 'account_banned', retryAfterSeconds: null });
    expect(hook.result.current.code).toBeNull();
    expect(getSessionPresence()).not.toBe('present');
  });

  it('closed sign-ups return to the address with their notice', async () => {
    answers({ verify: newPerson(apiError(403, 'signups_closed')) });
    ageAssuranceFake.setStoreSignalSupported(false);
    const hook = render();
    await submitCode(hook);
    await reachStage(hook, 'email');
    expect(hook.result.current.notice).toEqual({ code: 'signups_closed', retryAfterSeconds: null });
    expect(hook.result.current.signingUp).toBe(false);
    expect(verifyBodies()).toHaveLength(2);
    expect(getSessionPresence()).not.toBe('present');
  });

  it("Apple is hidden when the build calls another variant's API", async () => {
    build.variants = { variant: 'production', apiVariant: 'staging' };
    const screen = renderWithButtons();
    await waitFor(() => {
      expect(screen.vm().googleButton).not.toBeNull();
    });
    expect(screen.vm().appleButton).toBeNull();
    expect(
      authFake.calls.filter((call) => call.op === 'mount' && call.provider === 'apple'),
    ).toEqual([]);
  });

  it("Apple stays when the API is the build's own", async () => {
    for (const apiVariant of [null, 'production']) {
      build.variants = { variant: 'production', apiVariant };
      const hook = render();
      await waitFor(() => {
        expect(hook.result.current.appleButton).not.toBeNull();
      });
      expect(hook.result.current.googleButton).not.toBeNull();
      hook.unmount();
    }
  });
});

describe('useSignInViewModel', () => {
  it('signs a returning person in without asking their age', async () => {
    const hook = render();
    expect(hook.result.current).toMatchObject({ stage: 'methods', signingUp: false, code: null });
    // The two documents the first stage names, as addresses of the public pages.
    expect(hook.result.current.legalLinks).toEqual({
      terms: 'http://api.test/terms',
      privacyPolicy: 'http://api.test/privacy',
    });
    await submitCode(hook);
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });

    expect(requests('/v1/auth/email/start').map((request) => request.body)).toEqual([
      { email: EMAIL },
    ]);
    expect(verifyBodies()).toEqual([{ pendingToken: PENDING, code: CODE, intent: 'sign_in' }]);
    expect(ageAssuranceFake.calls).toEqual([]);
    expect(sessionFake.calls).toEqual([{ op: 'adopt', hasToken: true }]);
    expect(readMeFromCache(hook.client)).toEqual(RETURNING.me);
    expect(peekRememberedNext()).toBeNull();
    expect(hook.result.current.signingUp).toBe(false);
  });

  it('signs a new person up with the store adult signal', async () => {
    answers({ verify: newPerson() });
    ageAssuranceFake.scriptSignal({ kind: 'adult', tier: 'declared' });
    const hook = render('/settings');
    await submitCode(hook);
    await reachStage(hook, 'finishing');
    expect(hook.result.current.signingUp).toBe(true);
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });

    expect(verifyBodies()).toEqual([
      { pendingToken: PENDING, code: CODE, intent: 'sign_in' },
      {
        pendingToken: PENDING,
        code: CODE,
        intent: 'sign_in',
        signup: {
          age: { method: 'store_signal', sourceTier: 'declared' },
          agreements: AGREEMENTS,
        },
      },
    ]);
    expect(ageAssuranceFake.calls).toEqual([{ op: 'requestStoreSignal' }]);
    expect(peekRememberedNext()).toBe('/settings');
    expect(readMeFromCache(hook.client)).toEqual(CREATED.me);
  });

  it('asks no age on the web and records that no signal came', async () => {
    answers({ verify: newPerson() });
    // The web: no store signal exists, and the store is never asked.
    ageAssuranceFake.setStoreSignalSupported(false);
    const hook = render();
    await submitCode(hook);
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    expect(hook.result.current.blocked).toBeNull();
    expect(Object.keys(hook.result.current)).not.toContain('ageGate');

    expect(verifyBodies()).toEqual([
      { pendingToken: PENDING, code: CODE, intent: 'sign_in' },
      {
        pendingToken: PENDING,
        code: CODE,
        intent: 'sign_in',
        signup: {
          age: { method: 'none', sourceTier: null },
          agreements: AGREEMENTS,
        },
      },
    ]);
    expect(ageAssuranceFake.calls).toEqual([]);
    expect(storageFake.calls).toEqual([]);
  });

  it('goes on with no age record result when a phone has no store signal', async () => {
    answers({ verify: newPerson() });
    ageAssuranceFake.scriptSignal({ kind: 'unavailable' });
    const hook = render();
    await submitCode(hook);
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    expect(hook.result.current.blocked).toBeNull();

    expect(verifyBodies()[1]).toEqual({
      pendingToken: PENDING,
      code: CODE,
      intent: 'sign_in',
      signup: {
        age: { method: 'none', sourceTier: null },
        agreements: AGREEMENTS,
      },
    });
    // The store was asked once, silently; nothing was kept on the device.
    expect(ageAssuranceFake.calls).toEqual([{ op: 'requestStoreSignal' }]);
    expect(storageFake.calls).toEqual([]);
  });

  it('stops a minor store signal with no account', async () => {
    answers({ verify: newPerson() });
    ageAssuranceFake.scriptSignal({ kind: 'minor', tier: 'confirmed', under13: false });
    const hook = render();
    await submitCode(hook);
    await waitFor(() => {
      expect(hook.result.current.blocked).toBe('adultsOnly');
    });

    expect(verifyBodies()).toHaveLength(1);
    expect(hook.result.current.stage).toBe('methods');
    expect(sessionFake.calls).toEqual([]);
    expect(getSessionPresence()).not.toBe('present');
  });

  it('a person who may not have an account finishes nothing they pressed before', async () => {
    askForAccount({
      kind: 'follow_office',
      officeId: '01890000-0000-7000-8000-000000000001',
      slug: 'wren-county-clerk',
    });
    answers({ verify: newPerson() });
    ageAssuranceFake.scriptSignal({ kind: 'minor', tier: 'confirmed', under13: false });
    const hook = render();
    await submitCode(hook);
    await waitFor(() => {
      expect(hook.result.current.blocked).toBe('adultsOnly');
    });
    expect(takePendingAction()).toBeNull();
  });

  it('a minor store signal keeps no lock: the store is asked again at the next sign-up', async () => {
    answers({ verify: newPerson() });
    ageAssuranceFake.scriptSignal({ kind: 'minor', tier: 'declared', under13: false });
    const first = render();
    await submitCode(first);
    await waitFor(() => {
      expect(first.result.current.blocked).toBe('adultsOnly');
    });
    expect(storageFake.calls).toEqual([]);
    first.unmount();

    answers({ verify: newPerson() });
    const second = render();
    await submitCode(second);
    await waitFor(() => {
      expect(second.result.current.blocked).toBe('adultsOnly');
    });
    expect(ageAssuranceFake.calls).toEqual([
      { op: 'requestStoreSignal' },
      { op: 'requestStoreSignal' },
    ]);
    expect(
      verifyBodies().filter(
        (body) => body !== null && typeof body === 'object' && 'signup' in body,
      ),
    ).toEqual([]);
  });

  it('leaves the adults-only screen for the welcome screen', async () => {
    answers({ verify: newPerson() });
    ageAssuranceFake.scriptSignal({ kind: 'minor', tier: 'declared', under13: true });
    const hook = render('/settings');
    await submitCode(hook);
    await waitFor(() => {
      expect(hook.result.current.blocked).toBe('adultsOnly');
    });
    act(() => {
      hook.result.current.onBack();
    });
    // The welcome address draws this same screen, so the refusal is gone from it too.
    expect(hook.result.current.blocked).toBeNull();
    expect(routerCalls).toEqual([{ op: 'replace', path: '/welcome' }]);
  });

  it('makes the account right after the code, and asks and sends nothing more', async () => {
    answers({ verify: newPerson() });
    const stages: string[] = [];
    const hook = renderHookWithClient(() => {
      const vm = useSignInViewModel({ next: null });
      if (stages.at(-1) !== vm.stage) stages.push(vm.stage);
      return vm;
    });
    await submitCode(hook);
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    // Nothing between the code and the account waits for the person: only the store is asked.
    expect(stages.filter((stage) => stage !== 'checkingAge')).toEqual([
      'methods',
      'email',
      'code',
      'finishing',
    ]);
    expect(Object.keys(hook.result.current)).not.toContain('agreements');
    expect(Object.keys(hook.result.current)).not.toContain('aiConsent');
    expect(verifyBodies()).toHaveLength(2);
    // Exactly the age record and the three document versions.
    expect(verifyBodies()[1]).toEqual({
      pendingToken: PENDING,
      code: CODE,
      intent: 'sign_in',
      signup: { age: { method: 'store_signal', sourceTier: 'declared' }, agreements: AGREEMENTS },
    });
    expect(JSON.stringify(stub.requests)).not.toContain('aiScreening');
    expect(requests('/v1/me/consents')).toEqual([]);
  });

  it('makes no account for a person who left while the store was asked', async () => {
    answers({ verify: newPerson() });
    let answer = (_outcome: AgeOutcome): void => undefined;
    const asked = vi.spyOn(ageAssurance, 'requestStoreSignal').mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    try {
      const hook = render();
      await submitCode(hook);
      await reachStage(hook, 'checkingAge');
      hook.unmount();
      await act(async () => {
        answer({ kind: 'adult', tier: 'declared' });
        await Promise.resolve();
      });
      expect(verifyBodies()).toHaveLength(1);
      expect(getSessionPresence()).not.toBe('present');
    } finally {
      asked.mockRestore();
    }
  });

  it('goes back from the state to the methods, and forgets what was pending', async () => {
    answers({
      verify: newPerson(
        apiError(400, 'invalid_request', { fields: { 'signup.state': 'required' } }),
      ),
    });
    const hook = render();
    await submitCode(hook);
    await reachStage(hook, 'state');
    act(() => {
      hook.result.current.onBack();
    });
    expect(hook.result.current).toMatchObject({ stage: 'methods', signingUp: false, notice: null });
    expect(getSessionPresence()).not.toBe('present');
  });

  it('asks for the state only when the server says so', async () => {
    answers({
      verify: newPerson(
        apiError(400, 'invalid_request', { fields: { 'signup.state': 'required' } }),
      ),
    });
    const hook = render();
    await submitCode(hook);
    expect(hook.result.current.statePicker).toBeNull();
    await reachStage(hook, 'state');
    expect(hook.result.current.statePicker?.codes).toEqual(STATE_CODES);

    act(() => {
      hook.result.current.statePicker?.onSubmit('VT');
    });
    expect(hook.result.current.stage).toBe('finishing');
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    expect(verifyBodies()).toHaveLength(3);
    expect(verifyBodies()[1]).not.toHaveProperty('signup.state');
    expect(verifyBodies()[2]).toMatchObject({
      pendingToken: PENDING,
      code: CODE,
      signup: { state: 'VT', agreements: AGREEMENTS },
    });
  });

  it('shows the state screen for a withheld state', async () => {
    answers({
      verify: newPerson(
        apiError(400, 'invalid_request', { fields: { 'signup.state': 'required' } }),
        apiError(403, 'unavailable_in_state'),
      ),
    });
    const hook = render();
    await submitCode(hook);
    await reachStage(hook, 'state');
    act(() => {
      hook.result.current.statePicker?.onSubmit('VT');
    });
    await waitFor(() => {
      expect(hook.result.current.blocked).toEqual({ stateUnavailable: 'VT' });
    });

    act(() => {
      hook.result.current.onBack();
    });
    expect(hook.result.current.blocked).toBeNull();
    expect(hook.result.current.stage).toBe('methods');
    expect(routerCalls).toEqual([]);
  });

  it('shows the store-signal notice on the methods', async () => {
    answers({ verify: newPerson(apiError(422, 'age_signal_required')) });
    ageAssuranceFake.setStoreSignalSupported(false);
    const hook = render();
    await submitCode(hook);
    await reachStage(hook, 'methods');
    expect(hook.result.current.notice).toEqual({
      code: 'age_signal_required',
      retryAfterSeconds: null,
    });
  });

  it('returns to the code when it expired during sign-up', async () => {
    answers({ verify: newPerson(apiError(422, 'code_expired')) });
    const hook = render();
    await submitCode(hook);
    await waitFor(() => {
      expect(hook.result.current.code?.status).toBe('expired');
    });
    expect(hook.result.current.stage).toBe('code');
    expect(hook.result.current.signingUp).toBe(false);
  });

  it('marks a wrong code', async () => {
    answers({ verify: apiError(422, 'code_invalid') });
    const hook = render();
    await submitCode(hook);
    await waitFor(() => {
      expect(hook.result.current.code?.status).toBe('wrong');
    });
  });

  it('shows the resend wait', async () => {
    answers({
      start: (index) =>
        index === 0 ? json(200, START) : apiError(429, 'rate_limited', { retryAfterSeconds: 900 }),
    });
    const hook = render();
    act(() => {
      hook.result.current.email.onSubmit(EMAIL);
    });
    await reachStage(hook, 'code');
    act(() => {
      hook.result.current.code?.onResend();
    });
    await waitFor(() => {
      expect(hook.result.current.code?.resendStatus).toBe('limited');
    });
    expect(hook.result.current.code?.resendRetryAfterSeconds).toBe(900);
    expect(requests('/v1/auth/email/start').map((request) => request.body)).toEqual([
      { email: EMAIL },
      { email: EMAIL, pendingToken: PENDING },
    ]);
  });

  it('sends one request for two presses of Resend in one tick', async () => {
    const hook = render();
    act(() => {
      hook.result.current.email.onSubmit(EMAIL);
    });
    await reachStage(hook, 'code');
    act(() => {
      hook.result.current.code?.onResend();
      hook.result.current.code?.onResend();
    });
    await waitFor(() => {
      expect(hook.result.current.code?.resendStatus).toBe('idle');
    });
    expect(requests('/v1/auth/email/start')).toHaveLength(2);

    act(() => {
      hook.result.current.code?.onResend();
    });
    await waitFor(() => {
      expect(requests('/v1/auth/email/start')).toHaveLength(3);
    });
  });

  it('waits for the resend time before sending again', async () => {
    answers({ start: json(200, { ...START, resendAvailableAt: '2999-01-01T00:00:00.000Z' }) });
    const hook = render();
    act(() => {
      hook.result.current.email.onSubmit(EMAIL);
    });
    await reachStage(hook, 'code');
    act(() => {
      hook.result.current.code?.onResend();
    });
    expect(requests('/v1/auth/email/start')).toHaveLength(1);
  });

  it('refuses a malformed address without a request', () => {
    const hook = render();
    act(() => {
      hook.result.current.email.onSubmit('not an email');
    });
    expect(hook.result.current.email).toMatchObject({
      status: 'idle',
      errorCode: 'invalid_request',
    });
    expect(requests('/v1/auth/email/start')).toEqual([]);
  });

  it('does nothing while offline', () => {
    queryClientFake.setOnline(false);
    const hook = render();
    expect(hook.result.current.offline).toBe(true);
    act(() => {
      hook.result.current.email.onSubmit(EMAIL);
    });
    expect(hook.result.current.email.status).toBe('idle');
    expect(requests('/v1/auth/email/start')).toEqual([]);
  });

  it('says why a private place needs an account, and leads on to Explore without one', () => {
    const hook = render('/campaigns');
    expect(hook.result.current.reason).toBe('campaigns');
    expect(hook.result.current.canLeave).toBe(true);
    act(() => {
      hook.result.current.onBack();
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/explore' }]);
    expect(requests('/v1/')).toEqual([]);
  });

  it.each([true, false])('asks whether a discussion can be joined: %s', async (rooms) => {
    const open = { rooms, dms: true };
    stub.use([
      { method: 'GET', path: '/v1/landing', reply: json(200, { offices: [], strip: [], open }) },
    ]);
    const first = render('/chats/discussion/office-one');
    expect(first.result.current.reason).toBe('discussion');
    // Nothing is promised before the answer is here.
    expect(first.result.current.joinsOpen).toBeNull();
    await waitFor(() => {
      expect(first.result.current.joinsOpen).toBe(rooms);
    });
    first.unmount();
    // The next time it is known at once.
    expect(render('/chats/discussion/office-one').result.current.joinsOpen).toBe(rooms);
  });

  it('knows the press on Discuss that led here', () => {
    storageFake.seed({
      'action.pending': {
        action: {
          kind: 'discuss_office',
          officeId: '0195a7e0-0000-7000-8000-000000000001',
          slug: 'one',
        },
        from: 'page',
        savedAt: new Date().toISOString(),
      },
    });
    expect(render('/office/one').result.current.reason).toBe('discuss');
  });

  it('leaves the first screen the way the person came, and only where there is a way', () => {
    const alone = render('/office/one');
    expect(alone.result.current.canLeave).toBe(false);
    alone.unmount();
    setCanGoBack(true);
    const hook = render('/office/one');
    expect(hook.result.current.canLeave).toBe(true);
    act(() => {
      hook.result.current.onBack();
    });
    expect(routerCalls).toEqual([{ op: 'back', path: null }]);
  });

  describe('the way in chosen in the sign-up prompt', () => {
    it.each(['passkey', 'email', 'apple', 'google'] as const)('%s is honoured, once', (method) => {
      rememberSignUpMethod(method);
      const hook = render();
      expect(hook.result.current.chosenMethod).toBe(method);
      // Kept for as long as the screen is open, and gone for the next one.
      hook.rerender(undefined);
      expect(hook.result.current.chosenMethod).toBe(method);
      hook.unmount();
      expect(chosenSignUpMethod()).toBeNull();
      expect(render().result.current.chosenMethod).toBeNull();
    });

    it('is kept when React throws the first render of the screen away', async () => {
      rememberSignUpMethod('email');
      let arrive = (): void => undefined;
      const part = new Promise<void>((resolve) => {
        arrive = resolve;
      });
      const drawn: SignInViewModel['chosenMethod'][] = [];
      function Screen(): JSX.Element {
        const { chosenMethod } = useSignInViewModel({ next: null });
        use(part);
        drawn.push(chosenMethod);
        return <></>;
      }
      await act(async () => {
        renderView(
          <QueryClientProvider client={queryClient.get()}>
            <Suspense fallback={null}>
              <Screen />
            </Suspense>
          </QueryClientProvider>,
        );
        await Promise.resolve();
      });
      expect(drawn).toEqual([]);
      await act(async () => {
        arrive();
        await part;
      });
      expect(drawn[0]).toBe('email');
      expect(chosenSignUpMethod()).toBeNull();
    });

    it('is none where the person came by themselves', () => {
      expect(render().result.current.chosenMethod).toBeNull();
    });
  });

  it('goes back one stage at a time', async () => {
    const hook = render();
    await submitCode(hook);
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    act(() => {
      hook.result.current.onBack();
    });
    expect(hook.result.current.stage).toBe('email');
    act(() => {
      hook.result.current.onBack();
    });
    expect(hook.result.current.stage).toBe('methods');
    expect(routerCalls).toEqual([]);
  });

  it('shows a refused provider sign-in as a notice', async () => {
    const screen = renderWithButtons();
    await waitFor(() => {
      expect(authFake.calls).toContainEqual({
        op: 'mount',
        provider: 'apple',
        nonceHash: 'fixture-hash',
        state: 's'.repeat(43),
      });
    });
    act(() => {
      authFake.emitApple({ kind: 'server_refused', reason: 'token_invalid' });
    });
    expect(screen.vm()).toMatchObject({
      stage: 'methods',
      providersBusy: false,
      notice: { code: 'identity_token_invalid', retryAfterSeconds: null },
    });
  });

  it('repeats a provider sign-in with the sign-up details', async () => {
    answers({ google: newPerson() });
    const screen = renderWithButtons();
    await waitFor(() => {
      expect(authFake.calls).toContainEqual({
        op: 'mount',
        provider: 'google',
        nonceHash: 'fixture-hash',
      });
    });
    act(() => {
      authFake.emitGoogle({ kind: 'token', idToken: 'fixture-id-token' });
    });
    expect(screen.vm().providersBusy).toBe(true);
    // One way in at a time: no code is asked for while the provider's answer is on its way.
    act(() => {
      screen.vm().email.onSubmit(EMAIL);
    });
    expect(requests('/v1/auth/email/start')).toEqual([]);
    // The account is made with nothing asked in between.
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    expect(screen.vm()).toMatchObject({ stage: 'finishing', providersBusy: false });

    expect(requests('/v1/auth/google').map((request) => request.body)).toEqual([
      { idToken: 'fixture-id-token', nonce: 'n'.repeat(43), intent: 'sign_in' },
      {
        idToken: 'fixture-id-token',
        nonce: 'n'.repeat(43),
        intent: 'sign_in',
        signup: {
          age: { method: 'store_signal', sourceTier: 'declared' },
          agreements: AGREEMENTS,
        },
      },
    ]);
  });

  it('makes an account by Apple with nothing asked in between', async () => {
    answers({ apple: newPerson() });
    const screen = renderWithButtons();
    await waitFor(() => {
      expect(authFake.calls).toContainEqual(
        expect.objectContaining({ op: 'mount', provider: 'apple' }),
      );
    });
    act(() => {
      authFake.emitApple({
        kind: 'token',
        idToken: 'fixture-id-token',
        code: 'fixture-code',
        name: null,
      });
    });
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    expect(screen.vm().stage).toBe('finishing');
    const first = {
      idToken: 'fixture-id-token',
      code: 'fixture-code',
      nonce: 'n'.repeat(43),
      intent: 'sign_in',
    };
    expect(requests('/v1/auth/apple').map((request) => request.body)).toEqual([
      first,
      {
        ...first,
        signup: {
          age: { method: 'store_signal', sourceTier: 'declared' },
          agreements: AGREEMENTS,
        },
      },
    ]);
  });

  it('keeps typed values out of URLs and the device', async () => {
    answers({ verify: newPerson() });
    ageAssuranceFake.setStoreSignalSupported(false);
    const hook = render('/settings');
    await submitCode(hook);
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });

    const fixedPaths = new Set(['/v1/auth/nonce', '/v1/auth/email/start', '/v1/auth/email/verify']);
    for (const request of stub.requests) {
      expect(fixedPaths.has(request.path)).toBe(true);
      expect(request.query).toEqual({});
    }
    expect(storageFake.calls.filter((call) => call.op === 'set')).toEqual([]);
    expect(sessionFake.calls).toEqual([{ op: 'adopt', hasToken: true }]);
    const records = JSON.stringify([
      sessionFake.calls,
      storageFake.calls,
      authFake.calls,
      ageAssuranceFake.calls,
      routerCalls,
    ]);
    for (const typed of [EMAIL, CODE, PENDING, RETURNING.token ?? '']) {
      expect(records.includes(typed)).toBe(false);
    }
  });
});

describe('a passkey', () => {
  const PATHS = {
    signIn: '/v1/auth/passkey/sign-in',
    signUp: '/v1/auth/passkey/sign-up',
    challenge: '/v1/auth/passkey/challenge',
  };
  const touches = () => passkeyFake.calls.filter((call) => call.op === 'touch');

  function used(): void {
    storageFake.seed({ 'passkey.used': true });
  }

  function press(hook: Hook, way: 'onPress' | 'onCreate' | 'onSignIn' = 'onPress'): void {
    act(() => {
      hook.result.current.passkey?.[way]();
    });
  }

  async function asked(hook: Hook): Promise<void> {
    press(hook);
    await reachStage(hook, 'passkey');
  }

  it('is offered only where the browser has them', () => {
    expect(render().result.current.passkey).toBeNull();
    passkeyFake.support();
    expect(render().result.current.passkey).not.toBeNull();
  });

  it('opens the window at once where one was used here before, and signs its person in', async () => {
    passkeyFake.support();
    used();
    const hook = render('/activity');
    press(hook);
    expect(hook.result.current.providersBusy).toBe(true);
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    expect(touches()).toEqual([
      { op: 'touch', challenge: 'challenge-1'.padEnd(43, 'c'), quietly: false, passkeys: [] },
    ]);
    expect(requests(PATHS.signIn).map(({ body }) => body)).toEqual([
      {
        challenge: 'challenge-1'.padEnd(43, 'c'),
        credential: TOUCHED.credential,
        intent: 'sign_in',
      },
    ]);
    expect(hook.result.current.notice).toBeNull();
  });

  it('looks quietly where the browser can, and signs in whoever has one', async () => {
    passkeyFake.support({ looksQuietly: true });
    const hook = render();
    press(hook);
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    expect(touches()).toMatchObject([{ quietly: true }]);
    expect(storageFake.calls).toContainEqual(
      expect.objectContaining({ op: 'set', key: 'passkey.used' }),
    );
  });

  it('asks the person where nothing was found, and never makes one by itself', async () => {
    passkeyFake.support({ looksQuietly: true });
    passkeyFake.scriptTouches({ kind: 'closed' });
    const hook = render();
    await asked(hook);
    expect(hook.result.current).toMatchObject({ notice: null, providersBusy: false });
    expect(passkeyFake.calls.map(({ op }) => op)).toEqual(['touch']);
    expect(requests(PATHS.signIn)).toEqual([]);
  });

  it('asks the person at once in every other browser, with no window opened', async () => {
    passkeyFake.support();
    const hook = render();
    await asked(hook);
    expect(passkeyFake.calls).toEqual([]);
    // Back leads to the ways in, and there is nothing to undo.
    act(() => {
      hook.result.current.onBack();
    });
    expect(hook.result.current.stage).toBe('methods');
  });

  it('makes the account with a new passkey, and asks nothing more', async () => {
    passkeyFake.support();
    const hook = render('/activity');
    await asked(hook);
    press(hook, 'onCreate');
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    const purposes = requests(PATHS.challenge).map(({ body }) => body);
    expect(purposes).toContainEqual({ purpose: 'sign_up' });
    // It is listed under the app's name until there is a username.
    expect(passkeyFake.calls).toMatchObject([{ op: 'make', username: null }]);
    const made = passkeyFake.calls[0];
    expect(requests(PATHS.signUp).map(({ body }) => body)).toEqual([
      {
        challenge: made?.op === 'make' ? made.challenge : null,
        credential: MADE.credential,
        givesSecret: true,
        signup: { age: { method: 'store_signal', sourceTier: 'declared' }, agreements: AGREEMENTS },
      },
    ]);
    expect(peekRememberedNext()).toBe('/activity');
    // Next time the window opens at once.
    expect(storageFake.calls).toContainEqual(
      expect.objectContaining({ op: 'set', key: 'passkey.used' }),
    );
  });

  it('signs in from the two buttons with a window of its own', async () => {
    passkeyFake.support();
    const hook = render();
    await asked(hook);
    press(hook, 'onSignIn');
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    expect(touches()).toMatchObject([{ quietly: false }]);
  });

  it('leads on from a passkey without an account: one line, and the two buttons', async () => {
    passkeyFake.support();
    used();
    answers({ passkeyIn: apiError(422, 'passkey_unknown') });
    const hook = render();
    await asked(hook);
    expect(hook.result.current.notice).toEqual({
      code: 'passkey_unknown',
      retryAfterSeconds: null,
    });
    // The password manager is told, and the next press does not ask for it again.
    expect(passkeyFake.calls).toContainEqual({ op: 'forget', id: TOUCHED.credential.id });
    expect(storageFake.calls).toContainEqual({ op: 'remove', key: 'passkey.used' });
    press(hook, 'onCreate');
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
  });

  it('leads on from a removed passkey the same way, and its password manager keeps it', async () => {
    passkeyFake.support();
    used();
    answers({ passkeyIn: apiError(422, 'passkey_removed') });
    const hook = render();
    await asked(hook);
    expect(hook.result.current.notice?.code).toBe('passkey_removed');
    expect(passkeyFake.calls.map(({ op }) => op)).toEqual(['touch']);
    expect(storageFake.calls).toContainEqual({ op: 'remove', key: 'passkey.used' });
  });

  describe('where the answer to a new account did not come', () => {
    const makes = () => passkeyFake.calls.filter(({ op }) => op === 'make');
    const LOST = apiError(503, 'unavailable');

    /** Up to the notice after the first try; `later` answers each one after it. */
    async function lost(first: StubReply, ...later: StubReply[]): Promise<Hook> {
      passkeyFake.support();
      answers({
        passkeyUp: (index) => [first, ...later][index] ?? json(200, CREATED),
        passkeyIn: json(200, RETURNING),
      });
      const hook = render();
      await asked(hook);
      press(hook, 'onCreate');
      await waitFor(() => {
        expect(hook.result.current.notice?.code).toBe('unavailable');
      });
      expect(hook.result.current.stage).toBe('passkey');
      return hook;
    }

    async function signedIn(): Promise<void> {
      await waitFor(() => {
        expect(getSessionPresence()).toBe('present');
      });
    }

    it.each([
      ['an outage', LOST],
      ['a broken line', { kind: 'network_error' } as const],
    ])('sends the same passkey again after %s, and makes no second one', async (_name, first) => {
      const hook = await lost(first);
      press(hook, 'onCreate');
      await signedIn();
      expect(makes()).toHaveLength(1);
      const [one, two] = requests(PATHS.signUp).map(({ body }) => body);
      expect(two).toEqual(one);
    });

    it('signs in with it where the account was made after all', async () => {
      const hook = await lost(LOST, apiError(422, 'nonce_invalid'));
      press(hook, 'onCreate');
      await signedIn();
      expect(makes()).toHaveLength(1);
      expect(touches()).toMatchObject([{ passkeys: [MADE.credential.id] }]);
      expect(requests(PATHS.signUp)).toHaveLength(2);
    });

    it('asks for it first where the person begins anew', async () => {
      const hook = await lost(LOST);
      act(() => {
        hook.result.current.onBack();
      });
      press(hook);
      await signedIn();
      expect(makes()).toHaveLength(1);
      expect(touches()).toHaveLength(1);
    });

    it('makes another one only where the server never took it', async () => {
      const hook = await lost(LOST, apiError(422, 'nonce_invalid'));
      answers({
        passkeyUp: apiError(422, 'nonce_invalid'),
        passkeyIn: apiError(422, 'passkey_unknown'),
      });
      passkeyFake.scriptTouches({
        kind: 'touched',
        credential: { ...TOUCHED.credential, id: MADE.credential.id },
      });
      press(hook, 'onCreate');
      await waitFor(() => {
        expect(hook.result.current.notice?.code).toBe('passkey_unknown');
      });
      answers({});
      press(hook, 'onCreate');
      await signedIn();
      expect(makes()).toHaveLength(2);
    });
  });

  it('says nothing where the person closes the window', async () => {
    passkeyFake.support();
    const hook = render();
    await asked(hook);
    passkeyFake.scriptMade({ kind: 'closed' });
    press(hook, 'onCreate');
    await waitFor(() => {
      expect(hook.result.current.providersBusy).toBe(false);
    });
    expect(hook.result.current).toMatchObject({ stage: 'passkey', notice: null });
    expect(requests(PATHS.signUp)).toEqual([]);
  });

  it('comes back to its own screen where sign-ups are paused', async () => {
    passkeyFake.support();
    answers({ passkeyUp: apiError(403, 'signups_closed') });
    const hook = render();
    await asked(hook);
    press(hook, 'onCreate');
    await waitFor(() => {
      expect(hook.result.current.notice).toEqual({
        code: 'signups_closed',
        retryAfterSeconds: null,
      });
    });
    expect(hook.result.current.stage).toBe('passkey');
    expect(storageFake.calls.filter((call) => call.op === 'set')).toEqual([]);
  });

  it('chosen in the sign-up prompt begins by itself', async () => {
    passkeyFake.support();
    used();
    rememberSignUpMethod('passkey');
    render();
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    expect(touches()).toHaveLength(1);
  });

  it('keeps nothing of it on the device but that one was used here', async () => {
    passkeyFake.support();
    used();
    const hook = render();
    press(hook);
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    const records = JSON.stringify([storageFake.calls, routerCalls, sessionFake.calls]);
    for (const part of [TOUCHED.credential.id, 'challenge-1', 'aGFuZGxl']) {
      expect(records).not.toContain(part);
    }
  });
});

describe('Google on a page of its own', () => {
  beforeEach(() => {
    authFake.redirectGoogle();
  });

  const GOOGLE = { kind: 'token', idToken: 'fixture-id-token' } as const;

  it('leaves for it with what the way back is checked against', async () => {
    const screen = renderWithButtons();
    await waitFor(() => {
      expect(authFake.calls).toContainEqual(expect.objectContaining({ provider: 'google' }));
    });
    act(() => {
      authFake.pressGoogle();
    });
    await waitFor(() => {
      expect(authFake.calls).toContainEqual({
        op: 'openGoogle',
        request: { nonceHash: 'fixture-hash', state: 's'.repeat(43) },
      });
    });
    expect(screen.vm().providersBusy).toBe(true);
    // The browser's own way back shows the page as it was left: it can be pressed again.
    act(() => {
      authFake.comeBack();
    });
    expect(screen.vm()).toMatchObject({ providersBusy: false, notice: null, stage: 'methods' });
  });

  it('chosen in the sign-up prompt begins by itself', async () => {
    rememberSignUpMethod('google');
    render('/activity');
    await waitFor(() => {
      expect(authFake.calls).toContainEqual(expect.objectContaining({ op: 'openGoogle' }));
    });
  });

  it('goes on with the answer the page came back with, and makes the account of a new person', async () => {
    answers({ google: newPerson() });
    handToSignIn({
      intent: 'sign_in',
      back: '/activity',
      confirms: null,
      nonce: 'n'.repeat(43),
      result: GOOGLE,
    });
    const hook = render('/activity');
    // Nobody who comes back is shown the ways in again.
    expect(hook.result.current.stage).toBe('finishing');
    await waitFor(() => {
      expect(getSessionPresence()).toBe('present');
    });
    expect(requests('/v1/auth/google').map(({ body }) => body)).toMatchObject([
      { idToken: 'fixture-id-token', nonce: 'n'.repeat(43), intent: 'sign_in' },
      { idToken: 'fixture-id-token', nonce: 'n'.repeat(43), signup: { agreements: AGREEMENTS } },
    ]);
    expect(peekRememberedNext()).toBe('/activity');
    // The answer is good once.
    expect(handedToSignIn()).toBeNull();
  });

  it('shows the ways in where Google failed or the person changed their mind', async () => {
    handToSignIn({
      intent: 'sign_in',
      back: null,
      confirms: null,
      nonce: '',
      result: { kind: 'failed', code: 'auth.state_mismatch' },
    });
    const failed = render();
    await waitFor(() => {
      expect(failed.result.current.notice).toEqual({ code: 'generic', retryAfterSeconds: null });
    });
    expect(failed.result.current.stage).toBe('methods');
    failed.unmount();
    handToSignIn({
      intent: 'sign_in',
      back: null,
      confirms: null,
      nonce: '',
      result: { kind: 'cancelled' },
    });
    const cancelled = render();
    await waitFor(() => {
      expect(cancelled.result.current.stage).toBe('methods');
    });
    expect(cancelled.result.current.notice).toBeNull();
    expect(requests('/v1/auth/google')).toEqual([]);
  });
});
