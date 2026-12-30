import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import { rewriteSystemPath } from './native-intent';
import { clearRetiredPage, useRetiredPage } from './retired-page';

it('a link to the page for posts is remembered until it was said, and no other link is', () => {
  const hook = renderHook(() => useRetiredPage());
  act(() => {
    rewriteSystemPath('/messages');
  });
  expect(hook.result.current).toBe(false);
  act(() => {
    expect(rewriteSystemPath('fixture-scheme://create')).toBe('/explore');
  });
  expect(hook.result.current).toBe(true);
  act(clearRetiredPage);
  expect(hook.result.current).toBe(false);
});
