import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { linksFake } from '@/test/platform/links';

import { usePublicHeroRemoval } from './use-public-hero-removal';

type Input = { tookPageData: boolean; chromeShown: boolean; ready: boolean };

function removals(): number {
  return linksFake.calls.filter((call) => call.op === 'removePublicHero').length;
}

function mount(initialProps: Input) {
  return renderHook(
    (props: Input) => {
      usePublicHeroRemoval(props);
    },
    { initialProps },
  );
}

describe('usePublicHeroRemoval', () => {
  it('removes once on the first ready commit', () => {
    const hook = mount({ tookPageData: true, chromeShown: false, ready: false });
    expect(removals()).toBe(0);
    hook.rerender({ tookPageData: true, chromeShown: false, ready: true });
    expect(removals()).toBe(1);
    hook.rerender({ tookPageData: true, chromeShown: false, ready: true });
    expect(removals()).toBe(1);
  });

  it('removes in the commit of a first render that is already ready', () => {
    mount({ tookPageData: true, chromeShown: false, ready: true });
    expect(removals()).toBe(1);
  });

  it('does nothing when the chrome is shown', () => {
    const hook = mount({ tookPageData: true, chromeShown: true, ready: true });
    hook.rerender({ tookPageData: true, chromeShown: true, ready: true });
    expect(removals()).toBe(0);
  });

  it('does nothing without page data', () => {
    const hook = mount({ tookPageData: false, chromeShown: false, ready: true });
    hook.rerender({ tookPageData: false, chromeShown: false, ready: true });
    expect(removals()).toBe(0);
  });

  it('does nothing while not ready', () => {
    const hook = mount({ tookPageData: true, chromeShown: false, ready: false });
    hook.rerender({ tookPageData: true, chromeShown: false, ready: false });
    expect(removals()).toBe(0);
  });
});
