import type { PublicPageData } from '@citizenrun/shared';
import { act, renderHook } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetPublicPageDataForTests } from '@/lib/public-page-data';
import { linksFake } from '@/test/platform/links';
import { FontsProvider } from '@/ui/fonts';

import { FACES_WAIT_MS, useServerView } from './use-server-view';

const LIST: PublicPageData = {
  v: 1,
  route: 'explore',
  params: {},
  mode: 'initial',
  data: { items: [], nextCursor: null },
  issues: [],
};

let hasFaces = true;

function Faces({ children }: { children: ReactNode }): JSX.Element {
  return <FontsProvider ready={hasFaces}>{children}</FontsProvider>;
}

function removals(): number {
  return linksFake.calls.filter((call) => call.op === 'removePublicHero').length;
}

function mount(drawn: boolean) {
  return renderHook(
    (props: { drawn: boolean }) => {
      useServerView(props.drawn);
    },
    { initialProps: { drawn }, wrapper: Faces },
  );
}

beforeEach(() => {
  resetPublicPageDataForTests();
  linksFake.reset();
  hasFaces = true;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useServerView', () => {
  it('takes a list off when the grid is drawn, once', () => {
    linksFake.scriptPublicPageData(LIST);
    const hook = mount(false);
    expect(removals()).toBe(0);
    hook.rerender({ drawn: true });
    hook.rerender({ drawn: true });
    expect(removals()).toBe(1);
    // The focus on a tile of the view goes to the app's list.
    expect(linksFake.calls).toContainEqual({ op: 'removePublicHero', list: 'explore.grid' });
  });

  it("waits for the app's faces, without which the grid draws no tile", () => {
    linksFake.scriptPublicPageData(LIST);
    hasFaces = false;
    const hook = mount(true);
    expect(removals()).toBe(0);
    hasFaces = true;
    hook.rerender({ drawn: true });
    expect(removals()).toBe(1);
  });

  it('gives the page to the app when the faces do not come', () => {
    vi.useFakeTimers();
    linksFake.scriptPublicPageData(LIST);
    hasFaces = false;
    mount(true);
    act(() => {
      vi.advanceTimersByTime(FACES_WAIT_MS - 1);
    });
    expect(removals()).toBe(0);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(removals()).toBe(1);
  });

  it('takes a frame without a list off at once', () => {
    hasFaces = false;
    mount(false);
    expect(removals()).toBe(1);
  });
});
