import { describe, expect, it, vi } from 'vitest';

import type { ShareMenuItemId } from '@/lib/view-models/common.types';
import type { PreparedShare } from '@/platform/share/types';

import { SHARE_IMAGE_WAIT_MS, shareMenuExtraIds, shareMenuItemIds } from './share-menu';
import type { ShareMenuExtras, ShareMenuFlags } from './share-menu';

// The menu's file reaches the navigation module, which reads expo-router and expo-constants.
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const REQUEST = {
  kind: 'office',
  officeId: 'fixture-office',
  url: 'https://example.test/office/fixture',
  title: 'Fixture office',
  locale: 'en',
} as const;
const IMAGE: PreparedShare = { id: 'share-1', request: REQUEST, hasImage: true };
const NO_IMAGE: PreparedShare = { id: 'share-2', request: REQUEST, hasImage: false };

/** Each flag combination with the items it offers when an image is ready, in the menu's order. */
const TABLE: readonly [ShareMenuFlags, readonly ShareMenuItemId[]][] = [
  [{ nativeSheetSupported: false, copySupported: false, downloadSupported: false }, []],
  [
    { nativeSheetSupported: false, copySupported: false, downloadSupported: true },
    ['downloadImage'],
  ],
  [{ nativeSheetSupported: false, copySupported: true, downloadSupported: false }, ['copyLink']],
  [
    { nativeSheetSupported: false, copySupported: true, downloadSupported: true },
    ['copyLink', 'downloadImage'],
  ],
  [
    { nativeSheetSupported: true, copySupported: false, downloadSupported: false },
    ['shareImage', 'shareLink'],
  ],
  [
    { nativeSheetSupported: true, copySupported: false, downloadSupported: true },
    ['shareImage', 'shareLink', 'downloadImage'],
  ],
  [
    { nativeSheetSupported: true, copySupported: true, downloadSupported: false },
    ['shareImage', 'shareLink', 'copyLink'],
  ],
  [
    { nativeSheetSupported: true, copySupported: true, downloadSupported: true },
    ['shareImage', 'shareLink', 'copyLink', 'downloadImage'],
  ],
];

const IMAGE_ITEMS: ReadonlySet<ShareMenuItemId> = new Set(['shareImage', 'downloadImage']);

describe('shareMenuItemIds', () => {
  it("shareMenuItemIds follows the share menu's table", () => {
    for (const [flags, withImage] of TABLE) {
      const label = JSON.stringify(flags);
      const linkOnly = withImage.filter((id) => !IMAGE_ITEMS.has(id));
      expect(shareMenuItemIds(IMAGE, flags), label).toEqual(withImage);
      expect(shareMenuItemIds(NO_IMAGE, flags), label).toEqual(linkOnly);
      expect(shareMenuItemIds(null, flags), label).toEqual(linkOnly);
    }
  });

  it('names the three devices', () => {
    const phone = { nativeSheetSupported: true, copySupported: false, downloadSupported: false };
    const webWithoutWebShare = {
      nativeSheetSupported: false,
      copySupported: true,
      downloadSupported: true,
    };
    const webWithWebShare = {
      nativeSheetSupported: true,
      copySupported: true,
      downloadSupported: true,
    };
    expect(shareMenuItemIds(IMAGE, phone)).toEqual(['shareImage', 'shareLink']);
    expect(shareMenuItemIds(IMAGE, webWithoutWebShare)).toEqual(['copyLink', 'downloadImage']);
    expect(shareMenuItemIds(IMAGE, webWithWebShare)).toEqual([
      'shareImage',
      'shareLink',
      'copyLink',
      'downloadImage',
    ]);
  });

  it('waits one second for the image', () => {
    expect(SHARE_IMAGE_WAIT_MS).toBe(1_000);
  });
});

describe('shareMenuExtraIds', () => {
  const noop = (): void => undefined;
  const item = { type: 'office', office: null } as const;
  const none: ShareMenuExtras = { onRepost: null, onShareToFollowers: null, sendInMessage: null };

  it('extra ids follow the order repost, office share, message', () => {
    expect(
      shareMenuExtraIds({ onRepost: noop, onShareToFollowers: noop, sendInMessage: item }),
    ).toEqual(['repost', 'shareToFollowers', 'sendInMessage']);
    expect(shareMenuExtraIds({ ...none, onRepost: noop })).toEqual(['repost']);
    expect(shareMenuExtraIds({ ...none, onShareToFollowers: noop })).toEqual(['shareToFollowers']);
    expect(shareMenuExtraIds({ ...none, sendInMessage: item })).toEqual(['sendInMessage']);
  });

  it('no extras give no extra ids', () => {
    expect(shareMenuExtraIds(none)).toEqual([]);
  });

  it('a full office menu has at most seven items', () => {
    const all = { nativeSheetSupported: true, copySupported: true, downloadSupported: true };
    const items = [
      ...shareMenuItemIds(IMAGE, all),
      ...shareMenuExtraIds({ ...none, onShareToFollowers: noop, sendInMessage: item }),
    ];
    expect(items).toHaveLength(6);
    expect(items.length).toBeLessThanOrEqual(7);
  });
});
