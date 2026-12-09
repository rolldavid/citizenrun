import { assertNever } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ShareMenuItemId, ShareMenuViewModel } from '@/lib/view-models/common.types';
import { share } from '@/platform/share';
import type { PreparedShare, ShareOutcome, ShareRequest } from '@/platform/share';

type Menu = { open: boolean; items: readonly ShareMenuItemId[] };

const CLOSED: Menu = { open: false, items: [] };

/** The link items the device can offer, in the menu's order; read from the capability flags only. */
function linkItems(): readonly ShareMenuItemId[] {
  const items: ShareMenuItemId[] = [];
  if (share.nativeSheetSupported) items.push('shareLink');
  if (share.copySupported) items.push('copyLink');
  return items;
}

/**
 * The share menu over PM-share's link members (D-541): `open` prepares the share and then opens the
 * menu; an item runs on the prepared share before any await, while the tap's activation is live
 * (D-184); closing, a second opening and unmounting release what was prepared.
 */
export function useShareMenu(): { vm: ShareMenuViewModel; open: (request: ShareRequest) => void } {
  const [menu, setMenu] = useState<Menu>(CLOSED);
  const [notice, setNotice] = useState<ShareMenuViewModel['notice']>(null);
  const prepared = useRef<PreparedShare | null>(null);
  // Rises at each opening and closing, so an answer that comes after either is not acted on.
  const opening = useRef(0);
  const mounted = useRef(true);

  const raise = useCallback((kind: 'copied' | 'failed') => {
    if (!mounted.current) return;
    setNotice((last) => ({ seq: (last?.seq ?? 0) + 1, kind }));
  }, []);

  const releaseHeld = useCallback(() => {
    const held = prepared.current;
    prepared.current = null;
    if (held !== null) share.release(held);
  }, []);

  const close = useCallback(() => {
    opening.current += 1;
    releaseHeld();
    if (mounted.current) setMenu(CLOSED);
  }, [releaseHeld]);

  const open = useCallback(
    (request: ShareRequest) => {
      opening.current += 1;
      const ticket = opening.current;
      releaseHeld();
      setMenu(CLOSED);
      const items = linkItems();
      if (items.length === 0) {
        raise('failed');
        return;
      }
      void share.prepare(request).then(
        (made) => {
          if (opening.current !== ticket || !mounted.current) {
            share.release(made);
            return;
          }
          prepared.current = made;
          setMenu({ open: true, items });
        },
        () => {
          if (opening.current === ticket) raise('failed');
        },
      );
    },
    [raise, releaseHeld],
  );

  const onSelect = useCallback(
    (id: ShareMenuItemId) => {
      const held = prepared.current;
      if (held === null) return;
      const ticket = opening.current;
      // Called before any await: the browser accepts the share only within the tap (D-184).
      const call = id === 'shareLink' ? share.shareLink(held) : share.copyLink(held);
      const answer = (outcome: ShareOutcome): void => {
        const current = opening.current === ticket;
        switch (outcome) {
          case 'shared':
          case 'cancelled':
          case 'downloaded':
            if (current) close();
            return;
          case 'copied':
            if (current) close();
            raise('copied');
            return;
          case 'unsupported':
          case 'failed':
            raise('failed');
            return;
          default:
            assertNever(outcome);
        }
      };
      void call.then(answer, () => {
        answer('failed');
      });
    },
    [close, raise],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      opening.current += 1;
      releaseHeld();
    };
  }, [releaseHeld]);

  const vm = useMemo<ShareMenuViewModel>(
    () => ({ open: menu.open, items: menu.items, notice, onSelect, onClose: close }),
    [menu, notice, onSelect, close],
  );
  return { vm, open };
}
