import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetNavigationState } from '@/lib/navigation';
import { clearRetiredPage, useRetiredPage } from '@/lib/retired-page';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { keepLinkOpener, resetStartLink, routeSystemLink } from '@/lib/start-link';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { setViewport } from '@/test/render';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls, setNavigatorReady, setRoute } from '@/test/router-mock';

import { resetSystemState, setBoot, setMinorEnded } from '../data/system-state';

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
    signedIn();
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
      expect(routerCalls).toEqual([{ op: 'replace', path: '/explore' }]);
    });
  });

  it('opens a link that came during the start over the screen the start ends on, once', async () => {
    const opened: string[] = [];
    keepLinkOpener((url) => {
      opened.push(`${url} after ${String(routerCalls.length)}`);
    });
    routeSystemLink('fixture-scheme://messages', false);
    signedIn();
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await settle();
    expect(opened).toEqual([]);

    act(() => {
      setBoot('ready');
    });
    // Explore takes the start's place first: a replace after the link would take the link's page.
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/explore' }]);
    });
    await waitFor(() => {
      expect(opened).toEqual(['/chats after 1']);
    });
    act(() => {
      setRoute('/chats');
    });
    await settle();
    expect(routerCalls).toHaveLength(1);
    expect(opened).toHaveLength(1);
  });

  it('opens a visitor’s link over the landing, and asks for an account for its page', async () => {
    const opened: string[] = [];
    keepLinkOpener((url) => {
      opened.push(url);
    });
    routeSystemLink('fixture-scheme://messages', false);
    setSessionPresence('absent');
    setBoot('ready');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(opened).toEqual(['/chats']);
    });
    act(() => {
      setRoute('/chats');
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/sign-in?next=%2Fchats' }]);
    });
    expect(opened).toHaveLength(1);
  });

  it('leaves a visitor on the landing', async () => {
    setBoot('ready');
    setSessionPresence('absent');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await settle();
    expect(routerCalls).toEqual([]);
  });

  it('sends a person with a session from / to Explore', async () => {
    setBoot('ready');
    signedIn();
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/explore' }]);
    });
  });

  it('sends a person mid-onboarding to their step', async () => {
    setBoot('ready');
    signedIn(fixtureMe({ onboardingStep: 'handle' }));
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls.at(-1)).toEqual({ op: 'replace', path: '/onboarding/handle' });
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

  // Sign-in opens over Explore, so a replace at the end of onboarding would leave a second Explore,
  // and a second map, in the stack under the new one.
  it('ends sign-up by dismissing back to Explore, not by stacking a second one', async () => {
    setBoot('ready');
    signedIn(fixtureMe({ onboardingStep: 'done' }));
    setRoute('/onboarding/location');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'dismissTo', path: '/explore' }]);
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
    signedIn();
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
    expect(routerCalls).toEqual([{ op: 'replace', path: '/explore' }]);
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

  it('leads the old page for a post to Explore at every size, for anyone, and has it said once', async () => {
    for (const [width, height] of [
      [400, 800],
      [1440, 900],
    ] as const) {
      for (const who of ['present', 'absent'] as const) {
        routerCalls.length = 0;
        setViewport(width, height);
        setBoot('ready');
        if (who === 'present') signedIn();
        else setSessionPresence('absent');
        setRoute('/create');
        const { result, unmount } = renderHookWithClient(() => {
          useNavigationGuard();
          return useRetiredPage();
        });
        await waitFor(() => {
          expect(routerCalls).toEqual([{ op: 'replace', path: '/explore' }]);
        });
        expect(result.current, `${String(width)} ${who}`).toBe(true);
        act(clearRetiredPage);
        unmount();
      }
    }
  });

  it('keeps what an old address carried', async () => {
    setBoot('ready');
    signedIn();
    for (const [path, params, target] of [
      ['/messages', { share: '1' }, '/chats?share=1'],
      ['/messages/c1', { id: 'c1' }, '/chats/dm/c1'],
      ['/profile', { list: 'following' }, '/campaigns'],
      ['/', { next: '/office/x' }, '/office/x'],
    ] as const) {
      routerCalls.length = 0;
      setRoute(path, params);
      const { result, unmount } = renderHookWithClient(() => {
        useNavigationGuard();
        return useRetiredPage();
      });
      await waitFor(() => {
        expect(routerCalls, path).toEqual([{ op: 'replace', path: target }]);
      });
      expect(result.current, path).toBe(false);
      unmount();
    }
  });

  it('sends a development route to Explore in a production build', async () => {
    constants.extra.variant = 'production';
    setBoot('ready');
    setSessionPresence('absent');
    setRoute('/dev/gallery');
    renderHookWithClient(() => {
      useNavigationGuard();
    });
    await waitFor(() => {
      expect(routerCalls[0]).toEqual({ op: 'replace', path: '/explore' });
    });
    expect(routerCalls).toHaveLength(1);
  });
});
