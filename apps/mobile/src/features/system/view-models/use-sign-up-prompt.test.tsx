import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { JOINS_WAIT_MS } from '@/lib/joins-open';
import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import {
  askForAccount,
  pendingActionResult,
  resetPendingAction,
  takePendingAction,
} from '@/lib/pending-action';
import type { PendingAction } from '@/lib/pending-action';
import {
  resetSessionPresence,
  setSessionCheckFailed,
  setSessionPresence,
} from '@/lib/session-state';
import { chosenSignUpMethod, resetSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { authFake } from '@/test/platform/auth';
import { passkeyFake } from '@/test/platform/passkey';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, routerCalls, setRoute } from '@/test/router-mock';
import { Button } from '@/ui/components/button';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

import { writeMeToCache } from '../data/me';
import { resetPendingActionRunner } from '../data/pending-action-runner';
import { SignUpHost } from '../screens/sign-up-host';
import { PROVIDERS_WAIT_MS } from './use-sign-up-prompt';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const ID = '01890000-0000-7000-8000-000000009901';
const PAGE = '/office/wren-county-clerk';
const RUN: PendingAction = { kind: 'run', officeId: ID, slug: 'wren-county-clerk' };
const FOLLOW: PendingAction = { kind: 'follow_office', officeId: ID, slug: 'wren-county-clerk' };
const FOLLOW_PERSON: PendingAction = { kind: 'follow_person', personId: ID, slug: 'dana-okafor' };
const FOLLOW_ACCOUNT: PendingAction = { kind: 'follow_user', userId: ID, handle: 'test_bell' };
const SUBJECT: SignUpSubject = {
  kind: 'office',
  title: 'County Clerk',
  detail: 'Fixture Wren County, ZZ',
  illustration: 'county-treasurer',
};
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

let stub: ApiStub;

// The host loads the prompt on the first press. Loaded here, no case waits for a slow machine to compile it.
beforeAll(async () => {
  await import('@/ui/components/sign-up-prompt');
}, 60_000);

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  setRoute(PAGE);
  trackCurrentPath(PAGE);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSignUpRequest();
  takePendingAction();
  resetPendingAction();
  resetPendingActionRunner();
  resetSessionPresence();
  resetNavigationState();
  resetRouterMock();
  queryClient.get().clear();
});

/** A page with one button that asks, and the host beside it. */
function draw(action: PendingAction, subject: SignUpSubject | null = SUBJECT): HTMLElement {
  renderWithProviders(
    <>
      <Button
        variant="primary"
        label="Press"
        testID="probe.press"
        onPress={() => {
          askForAccount(action, { subject });
        }}
      />
      <SignUpHost />
    </>,
  );
  return screen.getByTestId('probe.press');
}

function press(button: HTMLElement): void {
  act(() => {
    button.focus();
  });
  fireEvent.click(button);
}

describe('useSignUpPrompt', () => {
  it.each([
    ['a phone', COMPACT],
    ['a wide window', EXPANDED],
  ] as const)('asks a visitor in place on %s, and keeps and opens nothing', async (_name, at) => {
    setSessionPresence('absent');
    setViewport(at[0], at[1]);
    press(draw(RUN));
    const prompt = await screen.findByTestId('signup.prompt');
    expect(prompt.textContent).toContain('County Clerk');
    expect(prompt.textContent).toContain('Fixture Wren County, ZZ');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Create an account to run for this office' }),
    ).toBeDefined();
    expect(routerCalls).toEqual([]);
    expect(takePendingAction()).toBeNull();
  });

  it.each(['close', 'escape'] as const)(
    'closing it by %s stores nothing and returns the focus to what was pressed',
    async (way) => {
      setSessionPresence('absent');
      setViewport(...EXPANDED);
      const button = draw(FOLLOW);
      press(button);
      const prompt = await screen.findByTestId('signup.prompt');
      // The keyboard is in the prompt before it can press a key there.
      await waitFor(() => {
        expect(prompt.contains(document.activeElement)).toBe(true);
      });
      if (way === 'close') {
        fireEvent.click(screen.getByTestId('signup.prompt-close'));
      } else {
        fireEvent.keyDown(document, { key: 'Escape' });
        fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
      }
      await waitFor(() => {
        expect(screen.queryByTestId('signup.prompt')).toBeNull();
      });
      // The dialog gives the focus back in a task of its own, after it has left the page.
      await waitFor(() => {
        expect(document.activeElement).toBe(button);
      });
      expect(signUpRequest()).toBeNull();
      expect(takePendingAction()).toBeNull();
      expect(chosenSignUpMethod()).toBeNull();
      expect(routerCalls).toEqual([]);
      // The same press asks again.
      press(button);
      expect(await screen.findByTestId('signup.prompt')).toBeDefined();
    },
  );

  it.each([
    ['apple', 'apple'],
    ['google', 'google'],
    ['email', 'email'],
    ['log-in', null],
    ['passkey', 'passkey'],
  ] as const)('%s keeps the press for sign-in and opens it', async (button, method) => {
    passkeyFake.support();
    setSessionPresence('absent');
    press(draw(RUN));
    fireEvent.click(await screen.findByTestId(`signup.prompt-${button}`));
    expect(routerCalls).toEqual([
      { op: 'push', path: '/sign-in?next=%2Foffice%2Fwren-county-clerk' },
    ]);
    expect(takePendingAction()).toMatchObject({ action: RUN, from: 'page' });
    expect(chosenSignUpMethod()).toBe(method);
    expect(signUpRequest()).toBeNull();
  });

  it('offers a passkey only where the browser has them, first of all', async () => {
    setSessionPresence('absent');
    const first = draw(RUN);
    press(first);
    await screen.findByTestId('signup.prompt-email');
    expect(screen.queryByTestId('signup.prompt-passkey')).toBeNull();
    fireEvent.click(screen.getByTestId('signup.prompt-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('signup.prompt')).toBeNull();
    });
    passkeyFake.support();
    press(first);
    const prompt = await screen.findByTestId('signup.prompt');
    expect(
      [...prompt.querySelectorAll('[data-testid]')]
        .map((node) => node.getAttribute('data-testid'))
        .filter((id) => /-(passkey|apple|google|email)$/.test(id ?? '')),
    ).toEqual([
      'signup.prompt-passkey',
      'signup.prompt-apple',
      'signup.prompt-google',
      'signup.prompt-email',
    ]);
  });

  it('opens sign-in once for a double press', async () => {
    setSessionPresence('absent');
    press(draw(RUN));
    const email = await screen.findByTestId('signup.prompt-email');
    fireEvent.click(email);
    fireEvent.click(email);
    expect(routerCalls).toHaveLength(1);
  });

  it('carries where the press was made', async () => {
    setSessionPresence('absent');
    draw(RUN);
    act(() => {
      askForAccount(RUN, { from: 'explore', subject: SUBJECT });
    });
    fireEvent.click(await screen.findByTestId('signup.prompt-email'));
    expect(routerCalls).toEqual([{ op: 'push', path: '/sign-in?next=%2Fexplore' }]);
    expect(takePendingAction()?.from).toBe('explore');
    await waitFor(() => {
      expect(screen.queryByTestId('signup.prompt')).toBeNull();
    });
    // From a district of Explore's map, to that district.
    act(() => {
      askForAccount(RUN, { from: 'explore', office: 'wren-county-board', subject: SUBJECT });
    });
    fireEvent.click(await screen.findByTestId('signup.prompt-email'));
    expect(routerCalls.at(-1)).toEqual({
      op: 'push',
      path: '/sign-in?next=%2Fexplore%3Fview%3Dmap%26office%3Dwren-county-board',
    });
  });

  it('offers the providers this build has', async () => {
    authFake.scriptAvailability({ apple: false, google: true });
    setSessionPresence('absent');
    press(draw(RUN));
    await screen.findByTestId('signup.prompt');
    expect(screen.queryByTestId('signup.prompt-apple')).toBeNull();
    expect(screen.getByTestId('signup.prompt-google')).toBeDefined();
  });

  it('opens with email alone when the providers do not answer in time', async () => {
    const { auth } = await import('@/platform/auth');
    const prepare = vi.spyOn(auth, 'prepare').mockReturnValue(new Promise(() => undefined));
    setSessionPresence('absent');
    press(draw(RUN));
    expect(screen.queryByTestId('signup.prompt')).toBeNull();
    await screen.findByTestId('signup.prompt', {}, { timeout: PROVIDERS_WAIT_MS * 5 });
    expect(screen.queryByTestId('signup.prompt-google')).toBeNull();
    expect(screen.getByTestId('signup.prompt-email')).toBeDefined();
    prepare.mockRestore();
  });

  it.each([
    ['an office, while discussions let people in', FOLLOW, true, true],
    ['a person, while discussions let people in', FOLLOW_PERSON, true, true],
    ['an office, while they let nobody in', FOLLOW, false, false],
    ['an account, which has no discussion', FOLLOW_ACCOUNT, true, false],
    ['nothing, as to run is no follow', RUN, true, false],
  ] as const)(
    'names the discussion that comes with a follow of %s',
    async (_of, action, rooms, says) => {
      const open = { dms: false, rooms, activity: false };
      stub.use([
        { method: 'GET', path: '/v1/landing', reply: json(200, { offices: [], strip: [], open }) },
      ]);
      setSessionPresence('absent');
      press(draw(action));
      const { textContent } = await screen.findByTestId('signup.prompt');
      expect(textContent.includes('We also add the discussion to your chats.')).toBe(says);
    },
  );

  it('says nothing of a discussion where the answer does not come in time', async () => {
    stub.use([{ method: 'GET', path: '/v1/landing', reply: { kind: 'hang' } }]);
    setSessionPresence('absent');
    press(draw(FOLLOW));
    const prompt = await screen.findByTestId('signup.prompt', {}, { timeout: JOINS_WAIT_MS * 5 });
    expect(prompt.textContent).toContain('Create an account to follow this office');
    expect(prompt.textContent).not.toContain('discussion');
  });

  it('names a person by the handle where the caller has nothing to show', async () => {
    setSessionPresence('absent');
    press(draw({ kind: 'follow_user', userId: ID, handle: 'test_bell' }, null));
    const prompt = await screen.findByTestId('signup.prompt');
    expect(prompt.getAttribute('aria-label')).toContain('@test_bell');
  });

  it('goes with the page it was asked on', async () => {
    setSessionPresence('absent');
    press(draw(RUN));
    await screen.findByTestId('signup.prompt');
    act(() => {
      setRoute('/explore');
    });
    // At once: a window that fades out over the next page takes the focus from its field.
    expect(screen.queryByTestId('signup.prompt')).toBeNull();
    act(() => {
      setRoute(PAGE);
    });
    expect(screen.queryByTestId('signup.prompt')).toBeNull();
    expect(takePendingAction()).toBeNull();
  });

  it('runs the action at once for a person with an account', async () => {
    stub.use([{ method: 'POST', path: `/v1/offices/${ID}/follow`, reply: json(200, {}) }]);
    setSessionPresence('present');
    press(draw(FOLLOW));
    await waitFor(() => {
      expect(pendingActionResult()).toMatchObject({ action: FOLLOW, status: 'done' });
    });
    expect(stub.requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      `POST /v1/offices/${ID}/follow`,
    ]);
    expect(screen.queryByTestId('signup.prompt')).toBeNull();
    expect(takePendingAction()).toBeNull();
    expect(routerCalls).toEqual([]);
  });

  it('waits until it is known who is here', async () => {
    stub.use([{ method: 'POST', path: `/v1/offices/${ID}/follow`, reply: json(200, {}) }]);
    press(draw(FOLLOW));
    expect(signUpRequest()).not.toBeNull();
    expect(stub.requests).toEqual([]);
    act(() => {
      setSessionPresence('present');
    });
    await waitFor(() => {
      expect(pendingActionResult()?.status).toBe('done');
    });
    expect(screen.queryByTestId('signup.prompt')).toBeNull();
  });

  it('asks as of a visitor when nobody can say who is here, and acts if an account answers', async () => {
    stub.use([{ method: 'POST', path: `/v1/offices/${ID}/follow`, reply: json(200, {}) }]);
    press(draw(FOLLOW));
    act(() => {
      setSessionCheckFailed(true);
    });
    expect(await screen.findByTestId('signup.prompt')).toBeDefined();
    expect(stub.requests.filter(({ method }) => method !== 'GET')).toEqual([]);
    act(() => {
      setSessionPresence('present');
    });
    await waitFor(() => {
      expect(pendingActionResult()).toMatchObject({ action: FOLLOW, status: 'done' });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('signup.prompt')).toBeNull();
    });
  });

  it('asks nothing of a person about their own account', () => {
    const me = fixtureMe();
    writeMeToCache(queryClient.get(), me);
    setSessionPresence('present');
    draw(RUN);
    act(() => {
      askForAccount(
        { kind: 'follow_user', userId: me.id, handle: me.handle ?? '' },
        { subject: null },
      );
    });
    expect(stub.requests).toEqual([]);
    expect(signUpRequest()).toBeNull();
  });
});
