import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { linksFake } from '@/test/platform/links';

import { useStartViewRemoval } from './use-start-view-removal';

function removals(): number {
  return linksFake.calls.filter((call) => call.op === 'removePublicHero').length;
}

function mount(path: string, covered = false) {
  return renderHook(
    (props: { path: string; covered: boolean }) => {
      useStartViewRemoval(props.path, props.covered);
    },
    { initialProps: { path, covered } },
  );
}

describe('useStartViewRemoval', () => {
  it('leaves the first view to Explore while Explore is on its way', () => {
    const hook = mount('/explore');
    hook.rerender({ path: '/explore', covered: false });
    expect(removals()).toBe(0);
  });

  it('takes it off when a system screen covers the page', () => {
    const hook = mount('/explore');
    hook.rerender({ path: '/explore', covered: true });
    expect(removals()).toBe(1);
  });

  it('takes it off when the app went on before Explore was drawn', () => {
    const hook = mount('/explore');
    hook.rerender({ path: '/onboarding', covered: false });
    expect(removals()).toBe(1);
  });

  it.each(['/sign-in', '/welcome'])('takes it off when the app went on from %s', (path) => {
    const hook = mount(path);
    expect(removals()).toBe(0);
    hook.rerender({ path: '/explore', covered: false });
    expect(removals()).toBe(1);
  });

  it('never touches the first view of another page', () => {
    const hook = mount('/office/county-clerk');
    hook.rerender({ path: '/office/county-clerk', covered: true });
    hook.rerender({ path: '/explore', covered: false });
    expect(removals()).toBe(0);
  });
});
