import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setViewport } from '@/test/render';
import { resetRouterMock, routerCalls, setRoute } from '@/test/router-mock';

import { legacy_subscribe, redirectSystemPath } from '../../app/+native-intent';
import MessagesRouteLayout from '../../app/messages/_layout';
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
vi.mock('@/features/messages/screens/messages-layout', () => ({
  MessagesLayout: ({ children }: { children: ReactNode }): ReactNode => children,
}));
vi.mock('@/features/messages/components/ready-parts', () => ({
  loadThreadReady: (): Promise<void> => {
    asked.push('thread-ready');
    return Promise.reject(new Error('the code did not come'));
  },
  loadRoomReady: (): Promise<void> => {
    asked.push('room-ready');
    return Promise.resolve();
  },
  loadNewChat: (): Promise<void> => {
    asked.push('new-chat');
    return Promise.resolve();
  },
}));
vi.mock('@/features/run/screens/run-plan-screen', () => ({ RunPlanScreen: (): null => null }));

afterEach(() => {
  cleanup();
  asked.length = 0;
  resetRouterMock();
  resetNavigationState();
  resetStartLink();
});

describe('the messages layout', () => {
  it('asks for all of the code of every kind of chat as the inbox opens', async () => {
    render(<MessagesRouteLayout />);
    await vi.waitFor(() => {
      expect([...asked].sort()).toEqual([
        './messages/[id].tsx',
        './messages/discussion/[id].tsx',
        './messages/group/[id].tsx',
        'new-chat',
        'room-ready',
        'thread-ready',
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
    expect(redirectSystemPath({ path: '/messages', initial: false })).toBe('/messages');
    expect(routerCalls).toEqual([{ op: 'dismissTo', path: OFFICE }]);
  });

  it('opens over the plan where the plan is a page', () => {
    openPlan(1024);
    legacy_subscribe(() => undefined);
    openStartLink();
    expect(redirectSystemPath({ path: '/messages', initial: false })).toBe('/messages');
    expect(routerCalls).toEqual([]);
  });

  it('keeps the plan open until the app has started, then closes it as the link opens', () => {
    const opened: string[] = [];
    openPlan(390);
    legacy_subscribe((url) => opened.push(url));
    expect(redirectSystemPath({ path: '/messages', initial: false })).toBe('');
    expect(routerCalls).toEqual([]);
    openStartLink();
    expect(routerCalls).toEqual([{ op: 'dismissTo', path: OFFICE }]);
    expect(opened).toEqual(['/messages']);
  });
});
