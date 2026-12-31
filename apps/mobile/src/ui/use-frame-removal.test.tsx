import { renderHook } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { beforeEach, expect, it } from 'vitest';

import { linksFake } from '@/test/platform/links';

import { FontsProvider } from './fonts';
import { useFrameRemoval } from './use-frame-removal';

let hasFaces = true;

function Faces({ children }: { children: ReactNode }): JSX.Element {
  return <FontsProvider ready={hasFaces}>{children}</FontsProvider>;
}

const removals = (): number =>
  linksFake.calls.filter((call) => call.op === 'removePublicHero').length;

const WAITING = { parts: null, failed: false, retry: (): void => undefined };

function mount(load: { parts: object | null; failed: boolean; retry: () => void }) {
  return renderHook(
    (props: typeof load) => {
      useFrameRemoval(props, 'a.list');
    },
    { initialProps: load, wrapper: Faces },
  );
}

beforeEach(() => {
  linksFake.reset();
  hasFaces = true;
});

it('leaves the frame until what draws the page is here, and takes it off once', () => {
  const hook = mount(WAITING);
  expect(removals()).toBe(0);
  hook.rerender({ ...WAITING, parts: {} });
  hook.rerender({ ...WAITING, parts: {} });
  expect(removals()).toBe(1);
  // The focus on a link of the frame goes to the page's list.
  expect(linksFake.calls).toContainEqual({ op: 'removePublicHero', list: 'a.list' });
});

it("waits for the app's faces, so no word changes its look", () => {
  hasFaces = false;
  const hook = mount({ ...WAITING, parts: {} });
  expect(removals()).toBe(0);
  hasFaces = true;
  hook.rerender({ ...WAITING, parts: {} });
  expect(removals()).toBe(1);
});

it('takes it off where the code does not come, since the page says so', () => {
  hasFaces = false;
  mount({ ...WAITING, failed: true });
  expect(removals()).toBe(1);
});
