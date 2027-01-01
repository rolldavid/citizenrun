import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { trackCurrentPath } from '@/lib/current-path';
import { linksFake } from '@/test/platform/links';

import { useSystemUpdateViewModel } from './use-system-update-view-model';

describe('useSystemUpdateViewModel', () => {
  it('follows the store listing capability', () => {
    linksFake.setStoreListingSupported(true);
    expect(renderHook(() => useSystemUpdateViewModel()).result.current.storeSupported).toBe(true);
    linksFake.setStoreListingSupported(false);
    expect(renderHook(() => useSystemUpdateViewModel()).result.current.storeSupported).toBe(false);
  });

  it('opens the store listing', () => {
    linksFake.setStoreListingSupported(true);
    const { result } = renderHook(() => useSystemUpdateViewModel());
    expect(linksFake.calls).toEqual([]);
    result.current.onOpenStore();
    expect(linksFake.calls).toEqual([{ op: 'openStoreListing' }]);
  });

  it('loads the page anew on the web, and offers no such thing on phones', () => {
    expect(renderHook(() => useSystemUpdateViewModel()).result.current.onLoadAgain).toBeNull();
    linksFake.setLoadAgainSupported(true);
    const { result } = renderHook(() => useSystemUpdateViewModel());
    trackCurrentPath('/chats/dm/fixture');
    expect(linksFake.calls).toEqual([]);
    result.current.onLoadAgain?.();
    expect(linksFake.calls).toEqual([{ op: 'loadAgain', path: '/chats/dm/fixture' }]);
  });
});
