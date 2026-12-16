import { act, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resetRouterMock } from '@/test/router-mock';

import {
  rememberFeedOrigin,
  resetNavigationState,
  setFeedEventSink,
  useFeedOriginReporter,
} from './navigation';
import type { FeedOrigin, FeedOriginEvent } from './navigation';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);

// Fixture ids: version 7 uuids made up for these tests.
const POST_ID = '01900000-0000-7000-8000-0000000000a1';
const PATH = `/p/${POST_ID}`;
const ORIGIN: FeedOrigin = {
  snapshotId: '01900000-0000-7000-8000-000000000001',
  position: 7,
  itemKey: `post:${POST_ID}`,
};

type Reporter = ReturnType<typeof useFeedOriginReporter>;

function Page({ onReporter }: { onReporter: (reporter: Reporter) => void }): null {
  onReporter(useFeedOriginReporter(PATH));
  return null;
}

let unregister: (() => void) | null = null;

afterEach(() => {
  unregister?.();
  unregister = null;
  resetNavigationState();
  resetRouterMock();
});

describe('useFeedOriginReporter', () => {
  it('a page keeps its origin under StrictMode and reports nothing by itself', () => {
    const calls: [FeedOrigin, FeedOriginEvent][] = [];
    unregister = setFeedEventSink((origin, event) => {
      calls.push([origin, event]);
    });
    rememberFeedOrigin(ORIGIN, PATH);

    let first: Reporter | null = null;
    const view = render(
      <StrictMode>
        <Page
          onReporter={(reporter) => {
            first = reporter;
          }}
        />
      </StrictMode>,
    );
    const page = first as Reporter | null;
    expect(page?.origin).toBe(ORIGIN);
    expect(calls).toEqual([]);

    act(() => {
      page?.report('like');
    });
    expect(calls).toEqual([[ORIGIN, 'like']]);

    let later: Reporter | null = null;
    render(
      <Page
        onReporter={(reporter) => {
          later = reporter;
        }}
      />,
    );
    expect((later as Reporter | null)?.origin).toBeNull();
    view.unmount();
  });
});
