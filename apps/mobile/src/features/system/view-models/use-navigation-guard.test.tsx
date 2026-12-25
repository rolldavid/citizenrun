import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { keepLinkOpener, resetStartLink, routeSystemLink } from '@/lib/start-link';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { setViewport } from '@/test/render';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls, setNavigatorReady, setRoute } from '@/test/router-mock';

import { resetSystemState, setBoot, setMinorEnded } from '../data/system-state';

import { isCreateDialogOpen, resetCreateDialog } from './create-dialog-store';
import { useGuardState } from './guard-state';
import { useNavigationGuard } from './use-navigation-guard';

// The window size jsdom starts with, restored after each test.
const DEFAULT_VIEWPORT = { width: window.innerWidth, height: window.innerHeight };

const constants = vi.hoisted(() => ({ extra: { variant: 'development' } }));

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: constants.extra } } }));

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetStartLink();
  resetSessionPresence();
  resetSystemState();
  resetCreateDialog();
  setViewport(DEFAULT_VIEWPORT.width, DEFAULT_VIEWPORT.height);
  constants.extra.variant = 'development';
});

/** A signed-in person whose Me the stub answers. */
function signedIn(me = fixtureMe()): void {
  stub.use([{ method: 'GET', path: '/v1/me', reply: json(200, me) }]);
  setSessionPresence('present');
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('useNavigationGuard', () => {
  it('does nothing before the app and the navigator are ready', async () => {
    setSessionPresence('absent');
    setNavigatorReady(false);
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await settle();
    expect(routerCalls).toEqual([]);

    act(() => {
      setBoot('ready');
    });
    await settle();
    expect(routerCalls).toEqual([]);

    act(() => {
      setNavigatorReady(true);
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/welcome' }]);
    });
  });

  it('opens a link that came during the start over the screen the start ends on, once', async () => {
    const opened: string[] = [];
    keepLinkOpener((url) => {
      opened.push(`${url} after ${String(routerCalls.length)}`);
    });
    routeSystemLink('fixture-scheme://messages', false);
    setSessionPresence('absent');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await settle();
    expect(opened).toEqual([]);

    act(() => {
      setBoot('ready');
    });
    // The welcome screen takes Home's place first: a replace after the link would take the link's page.
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/welcome' }]);
    });
    await waitFor(() => {
      expect(opened).toEqual(['fixture-scheme://messages after 1']);
    });
    act(() => {
      setRoute('/messages');
    });
    await waitFor(() => {
      expect(routerCalls.at(-1)).toEqual({ op: 'replace', path: '/sign-in?next=%2Fmessages' });
    });
    expect(opened).toHaveLength(1);
  });

  it('sends a visitor with no session from / to the welcome screen', async () => {
    setBoot('ready');
    setSessionPresence('absent');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/welcome' }]);
    });
  });

  it('sends a person mid-onboarding to their step', async () => {
    setBoot('ready');
    signedIn(fixtureMe({ onboardingStep: 'handle' }));
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/onboarding/handle' }]);
    });
  });

  it('follows next after sign-in, dismissing the sign-in screens back to it', async () => {
    setBoot('ready');
    signedIn();
    setRoute('/sign-in', { next: '/settings/export' });
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'dismissTo', path: '/settings/export' }]);
    });
  });

  // The landing page's sign-up button pushes the sign-in screen over the visitor's Home, so a
  // replace at the end of onboarding would leave a second Home in the stack under the new one.
  it('ends sign-up by dismissing back to Home, not by stacking a second Home', async () => {
    setBoot('ready');
    signedIn(fixtureMe({ onboardingStep: 'done' }));
    setRoute('/onboarding/location');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'dismissTo', path: '/' }]);
    });
  });

  it('still replaces within the sign-in flow', async () => {
    setBoot('ready');
    signedIn(fixtureMe({ onboardingStep: 'handle' }));
    setRoute('/sign-in');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/onboarding/handle' }]);
    });
  });

  it('does not replace when already there', async () => {
    setBoot('ready');
    setSessionPresence('absent');
    const { rerender } = renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls).toHaveLength(1);
    });
    rerender();
    await settle();
    rerender();
    await settle();
    expect(routerCalls).toEqual([{ op: 'replace', path: '/welcome' }]);
  });

  it('waits while a session may exist and Me has not loaded', async () => {
    setBoot('ready');
    stub.use([{ method: 'GET', path: '/v1/me', reply: { kind: 'hang' } }]);
    setRoute('/settings');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await settle();
    expect(stub.requests).toHaveLength(1);
    expect(routerCalls).toEqual([]);
  });

  it('does not redirect while a system screen replaces the navigator', async () => {
    setBoot('ready');
    setSessionPresence('absent');
    setMinorEnded(true);
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await settle();
    expect(routerCalls).toEqual([]);
  });

  it('lets a development route through for a person mid-onboarding', async () => {
    setBoot('ready');
    signedIn(fixtureMe({ onboardingStep: 'handle' }));
    setRoute('/dev/gallery');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    await settle();
    expect(routerCalls).toEqual([]);
  });

  it('opens the create dialog on Home for /create on a wide screen', async () => {
    setViewport(1440, 900);
    setBoot('ready');
    signedIn();
    setRoute('/create');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/' }]);
    });
    expect(isCreateDialogOpen()).toBe(true);
  });

  it('leaves /create to the create screen on a phone', async () => {
    setViewport(400, 800);
    setBoot('ready');
    signedIn();
    setRoute('/create');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    await settle();
    expect(routerCalls).toEqual([]);
    expect(isCreateDialogOpen()).toBe(false);
  });

  it('turning a phone on its side keeps the create screen, and the next visit opens the dialog', async () => {
    setViewport(400, 800);
    setBoot('ready');
    signedIn();
    setRoute('/create');
    const { result } = renderHookWithClient(() => {
      useNavigationGuard();
      return useGuardState();
    });
    await waitFor(() => {
      expect(result.current.input.session.kind).toBe('ready');
    });
    act(() => {
      setViewport(800, 400);
    });
    await waitFor(() => {
      expect(result.current.input.breakpoint).toBe('medium');
    });
    expect(routerCalls).toEqual([]);
    expect(isCreateDialogOpen()).toBe(false);

    act(() => {
      setRoute('/explore');
    });
    act(() => {
      setRoute('/create');
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/' }]);
    expect(isCreateDialogOpen()).toBe(true);
  });

  it('opens no dialog for a redirect to / from another path', async () => {
    constants.extra.variant = 'production';
    setViewport(1440, 900);
    setBoot('ready');
    setSessionPresence('absent');
    setRoute('/dev/gallery');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls[0]).toEqual({ op: 'replace', path: '/' });
    });
    expect(isCreateDialogOpen()).toBe(false);
  });

  it('sends a development route to / in a production build', async () => {
    constants.extra.variant = 'production';
    setBoot('ready');
    setSessionPresence('absent');
    setRoute('/dev/gallery');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls[0]).toEqual({ op: 'replace', path: '/' });
    });
    // From `/` the visitor goes on to the welcome screen, by the guard's next row.
    expect(routerCalls.filter((call) => call.path === '/')).toHaveLength(1);
  });
});
