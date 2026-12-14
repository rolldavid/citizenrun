import { BRAND, brandVariant, siteOrigin } from '@citizenrun/shared';
import type { BrandVariantName } from '@citizenrun/shared';
import Constants from 'expo-constants';
import { useEffect, useMemo, useState } from 'react';

import { session } from '@/platform/session';
import { share } from '@/platform/share';
import type { PreparedShare, ShareOutcome } from '@/platform/share';

// The share menu's view-model. It lives here until the app's shared share menu exists; then this
// type gives way to that one, with the same shape.

/** An item of the share menu's own list, in its order. Record links offer the link items only. */
export type ShareMenuItemId = 'shareLink' | 'copyLink';

/** The share menu: open with its items, or closed. */
export type ShareMenuViewModel = {
  open: boolean;
  items: readonly ShareMenuItemId[]; // what the device can do, in the menu's order
  notice: { seq: number; kind: 'copied' | 'failed' } | null; // a new seq is a new toast, shown once
  onSelect: (id: ShareMenuItemId) => void; // runs the item on the share the hook prepared
  onClose: () => void; // closes the menu and releases the prepared share of that opening
};

function isVariantName(value: unknown): value is BrandVariantName {
  return typeof value === 'string' && Object.hasOwn(BRAND.variants, value);
}

/**
 * A page's path as an absolute link: the site's origin while the build's variant has a host, else
 * the API's origin, else the bare path, as the links to the other public pages are built.
 */
export function absoluteLink(path: string): string {
  const variant: unknown = Constants.expoConfig?.extra?.variant;
  if (isVariantName(variant) && brandVariant(variant).host !== null) {
    return `${siteOrigin(variant)}${path}`;
  }
  try {
    return `${session.apiOrigin}${path}`;
  } catch {
    return path;
  }
}

/** The link items the device can offer, in the menu's order. */
function linkItems(): ShareMenuItemId[] {
  const items: ShareMenuItemId[] = [];
  if (share.nativeSheetSupported) items.push('shareLink');
  if (share.copySupported) items.push('copyLink');
  return items;
}

/** What the menu shows; the prepared share itself stays inside the controller. */
export type LinkShareState = Pick<ShareMenuViewModel, 'open' | 'items' | 'notice'>;

export const LINK_SHARE_CLOSED: LinkShareState = { open: false, items: [], notice: null };

export type LinkShareController = {
  open: (path: string, title: string) => void;
  select: (id: ShareMenuItemId) => void;
  close: () => void;
  /** Takes the menu's states again after a dispose (a remount). */
  attach: () => void;
  dispose: () => void;
};

/**
 * The share menu of a record link: the link items only, prepared with a `kind: 'link'` request and
 * never an image. No feed origin is taken, so no `share` feed event is ever reported (D-591).
 * `publish` receives each new state of the menu.
 */
export function createLinkShare(publish: (state: LinkShareState) => void): LinkShareController {
  let state = LINK_SHARE_CLOSED;
  let held: PreparedShare | null = null;
  let opening = 0;
  let seq = 0;
  let disposed = false;

  const set = (next: LinkShareState): void => {
    state = next;
    if (!disposed) publish(next);
  };
  const raise = (kind: 'copied' | 'failed', open: boolean): void => {
    seq += 1;
    set({ ...state, open, items: open ? state.items : [], notice: { seq, kind } });
  };
  const release = (): void => {
    if (held !== null) {
      share.release(held);
      held = null;
    }
  };
  const closeMenu = (): void => {
    release();
    set({ ...state, open: false, items: [] });
  };

  const settle = (outcome: ShareOutcome): void => {
    switch (outcome) {
      case 'shared':
      case 'cancelled':
      case 'downloaded':
        closeMenu();
        return;
      case 'copied':
        release();
        raise('copied', false);
        return;
      case 'unsupported':
      case 'failed':
        raise('failed', true);
        return;
    }
  };

  return {
    open: (path, title) => {
      // A second opening releases the first one's share and opens again.
      release();
      opening += 1;
      const mine = opening;
      const items = linkItems();
      if (items.length === 0) {
        raise('failed', false);
        return;
      }
      share.prepare({ kind: 'link', url: absoluteLink(path), title }).then(
        (prepared) => {
          if (disposed || mine !== opening) {
            share.release(prepared);
            return;
          }
          held = prepared;
          set({ ...state, open: true, items });
        },
        () => {
          if (!disposed && mine === opening) raise('failed', false);
        },
      );
    },
    select: (id) => {
      const prepared = held;
      if (prepared === null) return;
      // The module's member is called before anything is awaited (D-184).
      const outcome = id === 'shareLink' ? share.shareLink(prepared) : share.copyLink(prepared);
      outcome.then(
        (result) => {
          if (!disposed && held === prepared) settle(result);
        },
        () => {
          if (!disposed && held === prepared) settle('failed');
        },
      );
    },
    close: () => {
      opening += 1;
      closeMenu();
    },
    attach: () => {
      disposed = false;
    },
    dispose: () => {
      opening += 1;
      release();
      disposed = true;
    },
  };
}

/** Sharing a record link: `onShare` opens the menu for an item's or a page's path, `menu` is the menu to draw. */
export function useRecordLinkShare(): {
  onShare: (path: string, title: string) => void;
  menu: ShareMenuViewModel;
} {
  const [state, setState] = useState<LinkShareState>(LINK_SHARE_CLOSED);
  const controller = useMemo(() => createLinkShare(setState), []);
  useEffect(() => {
    controller.attach();
    return () => {
      controller.dispose();
    };
  }, [controller]);
  const menu = useMemo<ShareMenuViewModel>(
    () => ({ ...state, onSelect: controller.select, onClose: controller.close }),
    [state, controller],
  );
  return { onShare: controller.open, menu };
}
