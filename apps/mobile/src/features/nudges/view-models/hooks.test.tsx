import { configureApiClient } from '@citizenrun/shared';
import type { OfficeDetailPublic, PublicPageData } from '@citizenrun/shared';
import { act, configure, screen } from '@testing-library/react';
import { useContext } from 'react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import type * as Navigation from '@/lib/navigation';
import { resetPublicPageDataForTests } from '@/lib/public-page-data';
import { setViewerPresence } from '@/lib/viewer';
import type { AppTarget } from '@/platform/links';
import { PlatformError } from '@/platform/shared';
import { storage } from '@/platform/storage';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import { requestNudge } from '../data/registry';
import { noteStorageHydrated, resetNudgeVisitForTests } from '../data/visit-state';

import type { GetAppBarViewModel } from './get-app-bar.types';
import type { GetAppCardViewModel, InlineNudgeId, NudgeViewModel } from './nudge.types';
import type { PublicPageChrome } from './public-page.types';
import { useGetAppBar } from './use-get-app-bar';
import { useGetAppCard } from './use-get-app-card';
import { useNudge } from './use-nudge';
import { usePublicPageChrome } from './use-public-page-chrome';

const focus = await vi.hoisted(async () => {
  const { createContext } = await import('react');
  return { FocusContext: createContext(true) };
});

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('@/lib/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof Navigation>();
  return {
    ...actual,
    useScreenFocused: (): boolean => useContext(focus.FocusContext),
  };
});

const { FocusContext } = focus;

type Sent = { url: string; method: string; body: unknown };
const sent: Sent[] = [];

const fetchSpy = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const body = init?.body;
  sent.push({
    url: input instanceof Request ? input.url : String(input),
    method: init?.method ?? 'GET',
    body: typeof body === 'string' ? (JSON.parse(body) as unknown) : null,
  });
  return Promise.resolve(new Response(null, { status: 204 }));
});

function allEvents(): { name: string; nudge: string }[] {
  return sent
    .filter((request) => request.url === '/v1/me/events' && request.method === 'POST')
    .flatMap((request) => (request.body as { events: { name: string; nudge: string }[] }).events);
}

const APP_STORE_URL = 'https://store.example.test/apple-app';

const DESKTOP: AppTarget = {
  kind: 'qr',
  qrValue: 'https://go.example.test/',
  appStoreUrl: APP_STORE_URL,
  playStoreUrl: null,
  device: 'desktop',
};

// The registry reads only the page data's route, so the office body is a stand-in.
const OFFICE_BODY = { slug: 'x' } as unknown as OfficeDetailPublic;

const OFFICE_PAGE: PublicPageData = {
  v: 1,
  route: 'office',
  params: { slug: 'x' },
  mode: 'placeholder',
  data: OFFICE_BODY,
};

const LANDING_PAGE: PublicPageData = {
  v: 1,
  route: 'landing',
  params: {},
  mode: 'initial',
  data: { open: { dms: true, rooms: true, activity: true }, offices: [fixtureOfficeSummary()] },
};

function closeBarNow(): void {
  storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
}

/** Records the paths links.appTarget is asked for and answers a desktop target. */
function recordTargets(): string[] {
  const asked: string[] = [];
  linksFake.scriptAppTarget((path) => {
    asked.push(path);
    return DESKTOP;
  });
  return asked;
}

const nudges = new Map<string, NudgeViewModel>();
// Every answer each probe rendered, in order; a case presses the last one.
const bars: GetAppBarViewModel[] = [];
const cards: GetAppCardViewModel[] = [];
const chromes: PublicPageChrome[] = [];

function NudgeProbe({ slot, name }: { slot: InlineNudgeId; name?: string }): JSX.Element | null {
  const vm = useNudge(slot, true);
  nudges.set(name ?? slot, vm);
  return vm === null ? null : <span data-testid={`probe.${name ?? slot}`}>{vm.text}</span>;
}

function BarProbe(): JSX.Element {
  const vm = useGetAppBar();
  bars.push(vm);
  return (
    <span data-testid="probe.bar">
      {JSON.stringify({ showing: vm.showing, reserveSlot: vm.reserveSlot })}
    </span>
  );
}

function CardProbe(): JSX.Element {
  const vm = useGetAppCard();
  cards.push(vm);
  return (
    <span data-testid="probe.card">
      {JSON.stringify({
        show: vm.show,
        qrOpen: vm.qr.open,
        qrSize: vm.qr.matrix === null ? null : [vm.qr.matrix.length, vm.qr.matrix[0]?.length],
      })}
    </span>
  );
}

function ChromeProbe({ path }: { path: string }): JSX.Element {
  const vm = usePublicPageChrome(path);
  chromes.push(vm);
  return <span data-testid="probe.chrome">{vm.signUpHref}</span>;
}

function shown(name: string): boolean {
  return screen.queryByTestId(`probe.${name}`) !== null;
}

function barState(): { showing: boolean; reserveSlot: boolean } {
  return JSON.parse(screen.getByTestId('probe.bar').textContent) as {
    showing: boolean;
    reserveSlot: boolean;
  };
}

function reserveSlot(): boolean {
  return barState().reserveSlot;
}

type CardState = { show: boolean; qrOpen: boolean; qrSize: [number, number] | null };

function cardState(): CardState {
  return JSON.parse(screen.getByTestId('probe.card').textContent) as CardState;
}

function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  resetNudgeVisitForTests();
  resetPublicPageDataForTests();
  linksFake.appPromotionSupported = true;
  setViewerPresence('signedIn');
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-03-01T12:00:00.000Z'));
  sent.length = 0;
  fetchSpy.mockClear();
  vi.stubGlobal('fetch', fetchSpy);
  configureApiClient({
    origin: '',
    clientHeader: 'web',
    getAuthorization: () => null,
    credentials: 'same-origin',
    onUnauthorized: () => undefined,
    onUpgradeRequired: () => undefined,
  });
  nudges.clear();
  bars.length = 0;
  cards.length = 0;
  chromes.length = 0;
});

afterEach(async () => {
  await vi.dynamicImportSettled();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetRouterMock();
  setViewerPresence('unknown');
});

describe('the nudge hooks', () => {
  it('after_follow_office asks once per visit', () => {
    closeBarNow();
    const asked = recordTargets();
    requestNudge('after_follow_office', '/office/a');
    requestNudge('after_follow_office', '/office/b');
    setRoute('/office/b');
    const view = renderWithProviders(<NudgeProbe slot="after_follow_office" />);
    expect(shown('after_follow_office')).toBe(true);
    act(() => {
      nudges.get('after_follow_office')?.onPress();
    });
    expect(asked).toEqual(['/office/a']);
    view.unmount();

    requestNudge('after_follow_office', '/office/c');
    setRoute('/office/c');
    renderWithProviders(<NudgeProbe slot="after_follow_office" />);
    expect(shown('after_follow_office')).toBe(false);
  });

  it('a screen under a pushed one does not claim', () => {
    closeBarNow();
    requestNudge('after_follow_office', '/office/x');
    setRoute('/office/x');
    renderWithProviders(
      <>
        <FocusContext.Provider value={false}>
          <NudgeProbe slot="after_follow_office" name="covered" />
        </FocusContext.Provider>
        <NudgeProbe slot="after_follow_office" name="front" />
      </>,
    );
    expect(shown('covered')).toBe(false);
    expect(shown('front')).toBe(true);
    advance(2_000);
    expect(allEvents()).toEqual([{ name: 'nudge_shown', nudge: 'after_follow_office' }]);
  });

  it('records one nudge_shown under StrictMode', () => {
    closeBarNow();
    requestNudge('after_run', '/office/x/run');
    setRoute('/office/x/run');
    // React runs a component's effects twice on mount only under a StrictMode at the root.
    configure({ reactStrictMode: true });
    try {
      renderWithProviders(<NudgeProbe slot="after_run" />);
    } finally {
      configure({ reactStrictMode: false });
    }
    expect(shown('after_run')).toBe(true);
    advance(2_000);
    expect(allEvents()).toEqual([{ name: 'nudge_shown', nudge: 'after_run' }]);
  });

  it('the card waits for the bar', () => {
    setRoute('/');
    renderWithProviders(
      <>
        <BarProbe />
        <CardProbe />
      </>,
    );
    expect(cardState().show).toBe(false);
    act(() => {
      bars.at(-1)?.onClose();
    });
    expect(cardState().show).toBe(true);
  });

  it('the card is shown once per visit', () => {
    closeBarNow();
    renderWithProviders(<CardProbe />);
    act(() => {
      cards.at(-1)?.onShown();
      cards.at(-1)?.onShown();
    });
    advance(2_000);
    expect(allEvents()).toEqual([{ name: 'nudge_shown', nudge: 'right_rail' }]);
  });

  it('the reserved slot', () => {
    linksFake.scriptPublicPageData(OFFICE_PAGE);
    closeBarNow();
    setRoute('/office/x');
    const first = renderWithProviders(<BarProbe />);
    expect(reserveSlot()).toBe(true);
    act(() => {
      setRoute('/explore');
    });
    expect(reserveSlot()).toBe(false);
    act(() => {
      setRoute('/office/x');
    });
    expect(reserveSlot()).toBe(false);
    first.unmount();

    // The bar closed during the visit: the shell grows instead.
    resetNudgeVisitForTests();
    resetPublicPageDataForTests();
    storageFake.reset();
    linksFake.scriptPublicPageData(OFFICE_PAGE);
    setRoute('/office/x');
    const second = renderWithProviders(<BarProbe />);
    expect(barState().showing).toBe(true);
    act(() => {
      bars.at(-1)?.onClose();
    });
    expect(barState().showing).toBe(false);
    expect(reserveSlot()).toBe(false);
    second.unmount();

    // No store has the app: the server's page keeps no place for a bar, and neither does the app's.
    resetNudgeVisitForTests();
    resetPublicPageDataForTests();
    linksFake.scriptPublicPageData(OFFICE_PAGE);
    linksFake.appOffered = false;
    setRoute('/office/x');
    const third = renderWithProviders(<BarProbe />);
    expect(barState()).toEqual({ showing: false, reserveSlot: false });
    third.unmount();
    linksFake.appOffered = true;

    // The landing page keeps no slot.
    resetNudgeVisitForTests();
    resetPublicPageDataForTests();
    linksFake.scriptPublicPageData(LANDING_PAGE);
    closeBarNow();
    setRoute('/');
    renderWithProviders(<BarProbe />);
    expect(reserveSlot()).toBe(false);
  });

  it('keeps the place of a closed bar wherever the server drew the page with one', () => {
    /** One page load at `path` with the bar closed before it; whether its place is kept. */
    const keeps = (path: string, hasView: boolean): boolean => {
      resetNudgeVisitForTests();
      resetPublicPageDataForTests();
      linksFake.scriptPublicPageData(null);
      linksFake.scriptPublicHero(hasView);
      closeBarNow();
      setRoute(path);
      const { unmount } = renderWithProviders(<BarProbe />);
      const kept = reserveSlot();
      if (kept) {
        // The view goes as the app takes over, and its place stays until another page.
        linksFake.scriptPublicHero(false);
        act(() => {
          bars.at(-1)?.onClose();
        });
        expect(reserveSlot(), path).toBe(true);
        act(() => {
          setRoute('/campaigns');
        });
        expect(reserveSlot(), path).toBe(false);
      }
      unmount();
      return kept;
    };
    expect([keeps('/explore', true), keeps('/sign-in', true)]).toEqual([true, true]);
    // An address that opens the map has no view of the server, so nothing of it can move.
    expect(keeps('/explore', false)).toBe(false);
  });

  it('the bar, the card and a nudge follow the store once it hydrates', () => {
    let hydrated = false;
    const read = storage.get.bind(storage);
    vi.spyOn(storage, 'get').mockImplementation((key) => {
      if (!hydrated) throw new PlatformError('storage', 'storage.not_hydrated');
      return read(key);
    });
    requestNudge('after_run', '/office/x/run');
    setRoute('/office/x/run');
    renderWithProviders(
      <>
        <BarProbe />
        <CardProbe />
        <NudgeProbe slot="after_run" />
      </>,
    );
    expect(barState().showing).toBe(false);
    expect(shown('after_run')).toBe(false);

    act(() => {
      hydrated = true;
      noteStorageHydrated();
    });
    expect(barState().showing).toBe(true);
    expect(cardState().show).toBe(false);
    // Rule 4: the request waits while the bar shows.
    expect(shown('after_run')).toBe(false);

    act(() => {
      bars.at(-1)?.onClose();
    });
    expect(barState().showing).toBe(false);
    expect(cardState().show).toBe(true);
    expect(shown('after_run')).toBe(true);
  });

  it("the bar's button target", () => {
    const asked = recordTargets();
    setRoute('/chats');
    const view = renderWithProviders(<BarProbe />);
    act(() => {
      bars.at(-1)?.onGetApp();
    });
    view.unmount();
    setRoute('/sign-in');
    renderWithProviders(<BarProbe />);
    act(() => {
      bars.at(-1)?.onGetApp();
    });
    expect(asked).toEqual(['/chats', '/']);
  });

  it('the QR popover opens and closes', async () => {
    closeBarNow();
    linksFake.scriptAppTarget(DESKTOP);
    setRoute('/');
    renderWithProviders(<CardProbe />);
    act(() => {
      cards.at(-1)?.onPress();
    });
    expect(cardState()).toEqual({ show: true, qrOpen: true, qrSize: null });
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(cardState().qrSize).toEqual([25, 25]);
    expect(cards.at(-1)?.qr.matrix).toHaveLength(25);

    act(() => {
      cards.at(-1)?.qr.onOpenStore('apple');
      cards.at(-1)?.qr.onOpenStore('google');
    });
    expect(linksFake.calls.filter((call) => call.op === 'openExternal')).toEqual([
      { op: 'openExternal', url: APP_STORE_URL },
    ]);

    act(() => {
      setRoute('/explore');
    });
    expect(cardState().qrOpen).toBe(false);

    act(() => {
      cards.at(-1)?.onPress();
    });
    expect(cardState().qrOpen).toBe(true);
    act(() => {
      cards.at(-1)?.qr.onClose();
    });
    expect(cardState().qrOpen).toBe(false);
    // A matrix that arrives after the popover closed is ignored.
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(cardState()).toEqual({ show: true, qrOpen: false, qrSize: null });
  });

  it('the public chrome', () => {
    setRoute('/c/dana-okafor');
    renderWithProviders(<ChromeProbe path="/c/dana-okafor" />);
    expect(screen.getByTestId('probe.chrome').textContent).toBe('/sign-in?next=%2Fc%2Fdana-okafor');
    act(() => {
      chromes.at(-1)?.onReady();
    });
    expect(linksFake.calls).toContainEqual({ op: 'removePublicHero' });
  });
});
