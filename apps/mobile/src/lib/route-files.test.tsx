import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setViewport } from '@/test/render';
import { resetRouterMock, routerCalls, setRoute } from '@/test/router-mock';

import { legacy_subscribe, redirectSystemPath } from '../../app/+native-intent';
import ExploreRoute from '../../app/(tabs)/explore';
import ChatsRouteLayout from '../../app/chats/_layout';
import RunPlanRoute from '../../app/office/[slug]/run';
import { markNavigationReady, resetNavigationState, trackCurrentPath } from './navigation';
import { openStartLink, resetStartLink } from './start-link';

// What the route files do beside showing their screens; the screens have tests of their own.
const asked = vi.hoisted((): string[] => []);
vi.mock('expo-router', async () => ({
  ...(await import('@/test/router-mock')).routerModule,
  Stack: (): null => null,
}));
vi.mock('expo-router/_ctx', () => ({
  ctx: (file: string): void => {
    asked.push(file);
  },
}));
vi.mock('@/features/system', () => ({
  OverTabBar: ({ children }: { children: ReactNode }): ReactNode => (
    <div data-testid="over-tab-bar">{children}</div>
  ),
}));
vi.mock('@/features/messages/screens/messages-layout', () => ({
  MessagesLayout: ({ children }: { children: ReactNode }): ReactNode => (
    <div data-testid="messages-layout">{children}</div>
  ),
}));
vi.mock('@/features/messages/components/ready-parts', () => ({
  loadChatParts: (): Promise<void> => {
    asked.push('chat-parts');
    return Promise.reject(new Error('the code did not come'));
  },
}));
vi.mock('@/features/explore', () => ({
  ExploreScreen: (props: object): ReactNode => (
    <div data-testid="explore">{JSON.stringify(props)}</div>
  ),
  keepServerList: (): null => null,
}));
vi.mock('@/features/run/screens/run-plan-screen', () => ({ RunPlanScreen: (): null => null }));

afterEach(() => {
  cleanup();
  asked.length = 0;
  resetRouterMock();
  resetNavigationState();
  resetStartLink();
});

describe('the Explore route', () => {
  it.each<Record<string, string>>([
    {},
    { show: 'post' },
    { show: 'office,post', kind: 'posts', view: 'posts' },
  ])(
    'opens the plain list for an address that asks for posts, as for one that asks for nothing',
    (params) => {
      setRoute('/explore', params);
      const { getByTestId } = render(<ExploreRoute />);
      expect(getByTestId('explore').textContent).toBe('{"office":null,"view":null}');
    },
  );
});

describe('the chats layout', () => {
  it('stands every page of Chats over the one bar, an open conversation too', () => {
    const { getByTestId } = render(<ChatsRouteLayout />);
    expect(getByTestId('over-tab-bar').contains(getByTestId('messages-layout'))).toBe(true);
  });

  it('asks for all of the code of every kind of chat as the inbox opens', async () => {
    render(<ChatsRouteLayout />);
    await vi.waitFor(() => {
      // The layout of the test before asks too, once its code is here.
      expect([...new Set(asked)].sort()).toEqual([
        './chats/discussion/[id].tsx',
        './chats/dm/[id].tsx',
        './chats/group/[id].tsx',
        'chat-parts',
      ]);
    });
  });
});

describe('a link over the plan', () => {
  const OFFICE = '/office/county-treasurer';

  function openPlan(width: number): void {
    setViewport(width, 800);
    setRoute(`${OFFICE}/run`, { slug: 'county-treasurer' });
    markNavigationReady();
    trackCurrentPath(`${OFFICE}/run`);
    render(<RunPlanRoute />);
  }

  it('closes the sheet, then opens', () => {
    openPlan(390);
    legacy_subscribe(() => undefined);
    openStartLink();
    expect(redirectSystemPath({ path: '/chats', initial: false })).toBe('/chats');
    expect(routerCalls).toEqual([{ op: 'dismissTo', path: OFFICE }]);
  });

  it('opens over the plan where the plan is a page', () => {
    openPlan(1024);
    legacy_subscribe(() => undefined);
    openStartLink();
    expect(redirectSystemPath({ path: '/chats', initial: false })).toBe('/chats');
    expect(routerCalls).toEqual([]);
  });

  it('keeps the plan open until the app has started, then closes it as the link opens', () => {
    const opened: string[] = [];
    openPlan(390);
    legacy_subscribe((url) => opened.push(url));
    expect(redirectSystemPath({ path: '/chats', initial: false })).toBe('');
    expect(routerCalls).toEqual([]);
    openStartLink();
    expect(routerCalls).toEqual([{ op: 'dismissTo', path: OFFICE }]);
    expect(opened).toEqual(['/chats']);
  });
});
