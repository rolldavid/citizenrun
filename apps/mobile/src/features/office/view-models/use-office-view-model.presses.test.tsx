import type { OfficeDetail } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { setSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { shareFake } from '@/test/platform/share';
import { renderHookWithClient } from '@/test/render-hook';
import { openSharing, takeShared } from '@/test/shares';
import { resetRouterMock } from '@/test/router-mock';

import { officeReady } from './office.fixtures';
import { completeOffice } from './office.build';
import type { OfficeAnswer, OfficeReadyData, OfficeViewModel } from './office.types';
import { useOfficeViewModel } from './use-office-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

// The toggles and Run record what the page asked of them, in order.
const order = vi.hoisted(() => [] as string[]);
vi.mock('../data/use-office-toggles', () => ({
  useOfficeToggles: () => ({
    setFollowing: (_officeId: string, following: boolean) => {
      order.push(following ? 'setFollowing:on' : 'setFollowing:off');
    },
    setBookmarked: (_officeId: string, bookmarked: boolean) => {
      order.push(bookmarked ? 'setBookmarked:on' : 'setBookmarked:off');
    },
  }),
}));
vi.mock('../data/use-run-office', () => ({
  useRunOffice: () => ({
    run: (_office: OfficeDetail) => {
      order.push('run');
    },
  }),
}));

function readyOf(vm: OfficeViewModel | OfficeAnswer): OfficeReadyData {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  // The page builds the rest of its data from the hook's answer.
  return 'input' in vm.data ? completeOffice(vm.data) : vm.data;
}

const FIXTURE = readyOf(officeReady);
const OFFICE: OfficeDetail = FIXTURE.office;
const SLUG = OFFICE.slug;

function serve(office: OfficeDetail = OFFICE): void {
  installApiStub([{ method: 'GET', path: `/v1/offices/${SLUG}`, reply: json(200, office) }]);
  configureTestApiClient();
}

/** Opens the page and waits for it. */
async function loaded(office?: OfficeDetail) {
  serve(office);
  const hook = renderHookWithClient(() => useOfficeViewModel(SLUG));
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

function press(hook: Awaited<ReturnType<typeof loaded>>, pick: (data: OfficeReadyData) => void) {
  act(() => {
    pick(readyOf(hook.result.current));
  });
}

beforeEach(() => {
  // Before the fixture office's filing closes. The clock only: the queries keep their own timers.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T15:00:00.000Z') });
  order.length = 0;
  markNavigationReady();
  setSessionPresence('present');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  setSignUpRequest(null);
  linksFake.reset();
  shareFake.reset();
});

describe('the presses of the office page', () => {
  const withViewer = (viewer: Partial<OfficeDetail['viewer']>): OfficeDetail => ({
    ...OFFICE,
    viewer: { ...OFFICE.viewer, ...viewer },
  });

  it('follow, bookmark and run once each', async () => {
    const hook = await loaded(withViewer({ following: false, bookmarked: false, running: false }));
    expect(order).toEqual([]);
    expect(readyOf(hook.result.current).actions.runState).toBe('idle');
    press(hook, (data) => {
      data.actions.onToggleFollow();
    });
    press(hook, (data) => {
      data.actions.onToggleBookmark();
    });
    press(hook, (data) => {
      data.actions.onRun();
    });
    expect(order).toEqual(['setFollowing:on', 'setBookmarked:on', 'run']);
  });

  it('take a follow and a bookmark back', async () => {
    const hook = await loaded(withViewer({ following: true, bookmarked: true, running: true }));
    press(hook, (data) => {
      data.actions.onToggleFollow();
    });
    press(hook, (data) => {
      data.actions.onToggleBookmark();
    });
    press(hook, (data) => {
      data.actions.onRun();
    });
    expect(order).toEqual(['setFollowing:off', 'setBookmarked:off', 'run']);
  });

  it('open the share window on this office while sharing is open', async () => {
    openSharing();
    const hook = await loaded();
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    expect(takeShared()).toMatchObject({ type: 'office', key: OFFICE.id });
    expect(readyOf(hook.result.current).shareMenu.open).toBe(false);
  });

  it("share the office's image with its page", async () => {
    const hook = await loaded();
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).shareMenu.open).toBe(true);
    });
    const office = shareFake.calls.find((call) => call.op === 'prepare' && call.kind === 'office');
    expect(office?.url.endsWith(`/office/${SLUG}`)).toBe(true);
    expect(readyOf(hook.result.current).shareMenu.items).toEqual(['shareImage', 'shareLink']);
    await act(async () => {
      readyOf(hook.result.current).shareMenu.onSelect('shareImage');
      await Promise.resolve();
    });
    expect(shareFake.calls.at(-1)?.op).toBe('release');
    expect(readyOf(hook.result.current).shareMenu.open).toBe(false);
  });

  describe('from before it is known who is here', () => {
    const early = async () => {
      setSessionPresence('unknown');
      linksFake.scriptPageViewer('account');
      return loaded(withViewer({ following: false, bookmarked: true }));
    };
    const shownBy = (hook: Awaited<ReturnType<typeof loaded>>) => {
      const { following, bookmarked } = readyOf(hook.result.current).office.viewer;
      return { following, bookmarked };
    };
    const pressBoth = (hook: Awaited<ReturnType<typeof loaded>>): void => {
      press(hook, (data) => {
        data.actions.onToggleFollow();
      });
      press(hook, (data) => {
        data.actions.onToggleBookmark();
      });
    };

    it('show at once, and are sent once an account is here', async () => {
      const hook = await early();
      pressBoth(hook);
      expect(shownBy(hook)).toEqual({ following: true, bookmarked: false });
      expect(order).toEqual([]);
      expect(signUpRequest()).toBeNull();
      act(() => {
        setSessionPresence('present');
      });
      await waitFor(() => {
        expect(order).toEqual(['setFollowing:on', 'setBookmarked:off']);
      });
      expect(signUpRequest()).toBeNull();
    });

    it('go back where nobody is here, and ask for an account', async () => {
      const hook = await early();
      press(hook, (data) => {
        data.actions.onToggleFollow();
      });
      expect(shownBy(hook).following).toBe(true);
      act(() => {
        setSessionPresence('absent');
      });
      expect(shownBy(hook).following).toBe(false);
      await waitFor(() => {
        expect(signUpRequest()?.action).toMatchObject({ kind: 'follow_office', slug: SLUG });
      });
      expect(order).toEqual([]);
    });

    it('send nothing when the second press took the first one back', async () => {
      const hook = await early();
      for (const following of [true, false]) {
        press(hook, (data) => {
          data.actions.onToggleFollow();
        });
        expect(shownBy(hook).following).toBe(following);
      }
      act(() => {
        setSessionPresence('present');
      });
      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 10);
        });
      });
      expect(order).toEqual([]);
    });
  });

  it('change nothing without an account', async () => {
    const hook = await loaded();
    setSessionPresence('absent');
    await waitFor(() => {
      expect(readyOf(hook.result.current).signedIn).toBe(false);
    });
    press(hook, (data) => {
      data.actions.onToggleFollow();
    });
    expect(order).toEqual([]);
  });
});
