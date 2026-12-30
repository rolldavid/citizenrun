import { configureApiClient } from '@citizenrun/shared';
import { act, screen } from '@testing-library/react';
import { useContext } from 'react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Navigation from '@/lib/navigation';
import { noteAsked } from '@/lib/one-question';
import { resetPublicPageDataForTests } from '@/lib/public-page-data';
import { setViewerPresence } from '@/lib/viewer';
import { storage } from '@/platform/storage';
import type { AppTarget } from '@/platform/links';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import { queueNudgeEvent, sendNudgeClick } from '../data/events';
import { openGetApp, requestNudge } from '../data/registry';
import { resetNudgeVisitForTests } from '../data/visit-state';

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

const DAY_MS = 86_400_000;
const T0 = new Date('2027-03-01T12:00:00.000Z');

type Sent = { url: string; method: string; body: unknown; keepalive: boolean | undefined };
const sent: Sent[] = [];
let reply: () => Promise<Response> = () => Promise.resolve(new Response(null, { status: 204 }));

const fetchSpy = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const body = init?.body;
  sent.push({
    url: input instanceof Request ? input.url : String(input),
    method: init?.method ?? 'GET',
    body: typeof body === 'string' ? (JSON.parse(body) as unknown) : null,
    keepalive: init?.keepalive,
  });
  return reply();
});

type EventCall = { events: { name: string; nudge: string }[]; keepalive: boolean | undefined };

/** The E-ME-17 calls made so far. */
function eventCalls(): EventCall[] {
  return sent
    .filter((request) => request.url === '/v1/me/events' && request.method === 'POST')
    .map((request) => ({
      events: (request.body as { events: { name: string; nudge: string }[] }).events,
      keepalive: request.keepalive,
    }));
}

function allEvents(): { name: string; nudge: string }[] {
  return eventCalls().flatMap((call) => call.events);
}

const DESKTOP: AppTarget = {
  kind: 'qr',
  qrValue: 'https://go.example.test/',
  appStoreUrl: null,
  playStoreUrl: null,
  device: 'desktop',
};

function iosTarget(path: string): AppTarget {
  return { kind: 'link', href: `https://go.example.test${path}`, device: 'ios' };
}

/** The bar is closed now; every case that expects an inline nudge or the card does this first. */
function closeBarNow(): void {
  storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
}

// The latest answer of each probe, so a case can press what the probe rendered.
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
  return <span data-testid="probe.card">{JSON.stringify({ show: vm.show })}</span>;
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
  vi.setSystemTime(T0);
  sent.length = 0;
  fetchSpy.mockClear();
  reply = () => Promise.resolve(new Response(null, { status: 204 }));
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

describe('TEST-nudges', () => {
  it('one inline nudge per screen', () => {
    closeBarNow();
    setRoute('/chats');
    renderWithProviders(
      <>
        <NudgeProbe slot="messages_inbox" />
        <NudgeProbe slot="activity_empty" />
      </>,
    );
    const rendered = [shown('messages_inbox'), shown('activity_empty')].filter(Boolean);
    expect(rendered).toHaveLength(1);
    advance(1_999);
    expect(eventCalls()).toEqual([]);
    advance(1);
    expect(allEvents()).toEqual([{ name: 'nudge_shown', nudge: 'messages_inbox' }]);
  });

  it('the bar holds inline nudges', () => {
    const asked: string[] = [];
    linksFake.scriptAppTarget((path) => {
      asked.push(path);
      return DESKTOP;
    });
    requestNudge('after_run', '/office/wren-county-clerk/run');
    setRoute('/office/wren-county-clerk/run');
    renderWithProviders(
      <>
        <BarProbe />
        <NudgeProbe slot="after_run" />
      </>,
    );
    expect(barState().showing).toBe(true);
    expect(shown('after_run')).toBe(false);
    advance(2_000);
    expect(eventCalls()).toEqual([]);

    act(() => {
      bars.at(-1)?.onClose();
    });
    expect(barState().showing).toBe(false);
    expect(shown('after_run')).toBe(true);
    advance(2_000);
    expect(allEvents()).toEqual([{ name: 'nudge_shown', nudge: 'after_run' }]);

    act(() => {
      nudges.get('after_run')?.onPress();
    });
    expect(asked).toEqual(['/office/wren-county-clerk/run']);
  });

  it('once per visit', () => {
    closeBarNow();
    setRoute('/office/x/run');
    requestNudge('after_run', '/office/x/run');
    const first = renderWithProviders(<NudgeProbe slot="after_run" />);
    expect(shown('after_run')).toBe(true);
    first.unmount();

    requestNudge('after_run', '/office/x/run');
    renderWithProviders(<NudgeProbe slot="after_run" />);
    expect(shown('after_run')).toBe(false);
    advance(2_000);
    expect(allEvents()).toEqual([{ name: 'nudge_shown', nudge: 'after_run' }]);
  });

  it('one question a visit: no other nudge on another page, whoever asked first', () => {
    closeBarNow();
    setRoute('/chats');
    const first = renderWithProviders(<NudgeProbe slot="messages_inbox" />);
    expect(shown('messages_inbox')).toBe(true);
    first.unmount();
    setRoute('/activity');
    const second = renderWithProviders(<NudgeProbe slot="activity_empty" />);
    expect(shown('activity_empty')).toBe(false);
    second.unmount();

    resetNudgeVisitForTests();
    noteAsked();
    renderWithProviders(<NudgeProbe slot="activity_empty" />);
    expect(shown('activity_empty')).toBe(false);
    advance(2_000);
    expect(allEvents()).toEqual([]);
  });

  it('the run plan keeps its line whatever was asked before, and takes no other question away', () => {
    closeBarNow();
    noteAsked();
    setRoute('/office/x/run');
    requestNudge('after_run', '/office/x/run');
    const late = renderWithProviders(<NudgeProbe slot="after_run" />);
    expect(shown('after_run')).toBe(true);
    late.unmount();

    resetNudgeVisitForTests();
    requestNudge('after_run', '/office/x/run');
    const plan = renderWithProviders(<NudgeProbe slot="after_run" />);
    expect(shown('after_run')).toBe(true);
    plan.unmount();
    setRoute('/chats');
    renderWithProviders(<NudgeProbe slot="messages_inbox" />);
    expect(shown('messages_inbox')).toBe(true);
  });

  it('dismissed stays quiet 30 days', () => {
    closeBarNow();
    setRoute('/chats');
    const first = renderWithProviders(<NudgeProbe slot="messages_inbox" />);
    expect(shown('messages_inbox')).toBe(true);

    act(() => {
      nudges.get('messages_inbox')?.onDismiss();
    });
    expect(shown('messages_inbox')).toBe(false);
    expect(storage.get('nudge:dismissed:messages_inbox')).toBe(T0.toISOString());
    advance(2_000);
    expect(allEvents()).toEqual([
      { name: 'nudge_shown', nudge: 'messages_inbox' },
      { name: 'nudge_dismissed', nudge: 'messages_inbox' },
    ]);
    first.unmount();

    // A new visit 30 days later: still quiet.
    resetNudgeVisitForTests();
    vi.setSystemTime(T0.getTime() + 30 * DAY_MS);
    closeBarNow();
    const second = renderWithProviders(<NudgeProbe slot="messages_inbox" />);
    expect(shown('messages_inbox')).toBe(false);
    second.unmount();

    resetNudgeVisitForTests();
    vi.setSystemTime(T0.getTime() + 30 * DAY_MS + 1);
    closeBarNow();
    renderWithProviders(<NudgeProbe slot="messages_inbox" />);
    expect(shown('messages_inbox')).toBe(true);
  });

  it('never in the way', () => {
    closeBarNow();
    reply = () => new Promise<Response>(() => undefined);
    // Typed as returning unknown, so the test sees whatever the call gives back: nothing, and no promise.
    const ask: (id: 'after_run', path: string) => unknown = requestNudge;
    let after = false;
    const answer = ask('after_run', '/office/x/run');
    after = true;
    expect(answer).toBeUndefined();
    expect(after).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    for (const pathname of ['/sign-in', '/welcome', '/onboarding/handle', '/dev/gallery']) {
      setRoute(pathname);
      const view = renderWithProviders(<NudgeProbe slot="after_run" />);
      expect(shown('after_run'), pathname).toBe(false);
      view.unmount();
    }

    setRoute('/office/x/run');
    renderWithProviders(<NudgeProbe slot="after_run" />);
    expect(shown('after_run')).toBe(true);
  });

  it('measured', () => {
    closeBarNow();
    linksFake.scriptAppTarget(DESKTOP);
    setRoute('/office/x/run');
    requestNudge('after_run', '/office/x/run');
    const run = renderWithProviders(<NudgeProbe slot="after_run" />);
    expect(shown('after_run')).toBe(true);

    act(() => {
      nudges.get('after_run')?.onPress();
    });
    // The click is posted at once, before the clock moves.
    const click = eventCalls();
    expect(click).toHaveLength(1);
    expect(click[0]?.keepalive).toBe(true);
    expect(click[0]?.events.at(-1)).toEqual({ name: 'nudge_clicked', nudge: 'after_run' });
    for (const event of click[0]?.events ?? []) {
      expect(Object.keys(event).sort()).toEqual(['name', 'nudge']);
    }
    run.unmount();

    setRoute('/chats');
    renderWithProviders(<NudgeProbe slot="messages_inbox" />);
    act(() => {
      nudges.get('messages_inbox')?.onDismiss();
    });
    expect(eventCalls()).toHaveLength(1);
    advance(2_000);
    const queued = eventCalls()[1];
    expect(queued?.keepalive).toBe(false);
    expect(queued?.events).toEqual([
      { name: 'nudge_shown', nudge: 'messages_inbox' },
      { name: 'nudge_dismissed', nudge: 'messages_inbox' },
    ]);

    for (let index = 0; index < 21; index += 1) {
      queueNudgeEvent('nudge_shown', 'after_run');
    }
    advance(2_000);
    expect(
      eventCalls()
        .slice(2)
        .map((call) => call.events.length),
    ).toEqual([20, 1]);

    // Logged out: a click only, through the beacon, then the target.
    const before = fetchSpy.mock.calls.length;
    setViewerPresence('signedOut');
    linksFake.scriptAppTarget(iosTarget('/office/x'));
    renderWithProviders(<ChromeProbe path="/office/x" />);
    act(() => {
      chromes.at(-1)?.onOpenInApp?.();
    });
    const handOver = linksFake.calls.filter(
      (call) => call.op === 'sendBeacon' || call.op === 'followAppTarget',
    );
    expect(handOver).toEqual([
      { op: 'sendBeacon', nudgeId: 'public_page', target: 'ios' },
      { op: 'followAppTarget', href: 'https://go.example.test/office/x' },
    ]);
    queueNudgeEvent('nudge_shown', 'after_run');
    queueNudgeEvent('nudge_dismissed', 'messages_inbox');
    advance(2_000);
    expect(fetchSpy.mock.calls.length).toBe(before);
  });

  it('what is shown before the session is known counts once it is, and never for a visitor', () => {
    closeBarNow();
    setViewerPresence('unknown');
    setRoute('/chats');
    renderWithProviders(<NudgeProbe slot="messages_inbox" />);
    expect(shown('messages_inbox')).toBe(true);
    advance(5_000);
    expect(eventCalls()).toEqual([]);

    act(() => {
      setViewerPresence('signedIn');
    });
    act(() => {
      nudges.get('messages_inbox')?.onDismiss();
    });
    advance(2_000);
    expect(allEvents()).toEqual([
      { name: 'nudge_shown', nudge: 'messages_inbox' },
      { name: 'nudge_dismissed', nudge: 'messages_inbox' },
    ]);

    // A click waits with the rest, in its place.
    sent.length = 0;
    setViewerPresence('unknown');
    queueNudgeEvent('nudge_shown', 'after_run');
    sendNudgeClick('after_run');
    expect(eventCalls()).toEqual([]);
    setViewerPresence('signedIn');
    advance(2_000);
    expect(allEvents()).toEqual([
      { name: 'nudge_shown', nudge: 'after_run' },
      { name: 'nudge_clicked', nudge: 'after_run' },
    ]);

    // Whoever turns out to be a visitor leaves nothing, also after a sign-in later on.
    sent.length = 0;
    setViewerPresence('unknown');
    queueNudgeEvent('nudge_shown', 'after_run');
    setViewerPresence('signedOut');
    setViewerPresence('signedIn');
    advance(5_000);
    expect(eventCalls()).toEqual([]);
  });

  it('nothing offers the app on the web while no store has it', () => {
    linksFake.appOffered = false;
    setRoute('/chats');
    renderWithProviders(
      <>
        <BarProbe />
        <CardProbe />
        <NudgeProbe slot="messages_inbox" />
        <ChromeProbe path="/office/x" />
      </>,
    );
    expect(barState()).toEqual({ showing: false, reserveSlot: false });
    expect(cards.at(-1)?.show).toBe(false);
    expect(shown('messages_inbox')).toBe(false);
    // The rest of a public page's chrome stands: "Sign up" leads somewhere.
    expect(chromes.at(-1)?.onOpenInApp).toBeNull();
    expect(chromes.at(-1)?.signUpHref).toBe('/sign-in?next=%2Foffice%2Fx');
  });

  it('never in the apps', () => {
    linksFake.appPromotionSupported = false;
    closeBarNow();
    requestNudge('after_run', '/office/x/run');
    requestNudge('after_follow_office', '/office/x');
    const slots: readonly [InlineNudgeId, string][] = [
      ['after_run', '/office/x/run'],
      ['after_follow_office', '/office/x'],
      ['messages_inbox', '/chats'],
      ['activity_empty', '/activity'],
    ];
    for (const [slot, pathname] of slots) {
      setRoute(pathname);
      const view = renderWithProviders(<NudgeProbe slot={slot} />);
      expect(shown(slot), slot).toBe(false);
      view.unmount();
    }
    setRoute('/');
    renderWithProviders(
      <>
        <BarProbe />
        <CardProbe />
      </>,
    );
    expect(barState()).toEqual({ showing: false, reserveSlot: false });
    expect(cards.at(-1)?.show).toBe(false);
    expect(openGetApp('bar', '/')).toBeNull();
    expect(
      linksFake.calls.filter((call) => call.op === 'sendBeacon' || call.op === 'followAppTarget'),
    ).toEqual([]);
    advance(2_000);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the bar returns after 14 days', () => {
    setRoute('/');
    const view = renderWithProviders(<BarProbe />);
    expect(barState().showing).toBe(true);
    act(() => {
      bars.at(-1)?.onClose();
    });
    expect(barState().showing).toBe(false);
    expect(storage.get('appBar.closedAt')).toBe(T0.toISOString());

    vi.setSystemTime(T0.getTime() + 14 * DAY_MS);
    view.rerender(<BarProbe />);
    expect(barState().showing).toBe(false);

    vi.setSystemTime(T0.getTime() + 14 * DAY_MS + 1);
    view.rerender(<BarProbe />);
    expect(barState().showing).toBe(true);
  });
});
