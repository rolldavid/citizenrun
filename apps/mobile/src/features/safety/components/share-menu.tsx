import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';
import type { JSX } from 'react';

import { setShareMenuAwaited } from '@/lib/shares-open';
import type { ShareMenuViewModel } from '@/lib/view-models/common.types';
import type { MenuProps } from '@/ui/components/menu';
import { showToast } from '@/ui/components/toast';

import { shareMenuCode } from './share-menu-loader';
import { useSafetyT } from './use-safety-t';

type ShareNotice = NonNullable<ShareMenuViewModel['notice']>;

function noticeText(kind: ShareNotice['kind'], t: TFunction): string {
  switch (kind) {
    case 'copied':
      return t('common:device.share.copied');
    case 'failed':
      return t('common:device.share.failed');
    default:
      return assertNever(kind);
  }
}

/**
 * The share menu (PM-share) as a page holds it. Its rows load on demand, from the press at the
 * latest, and until they are here the control that was pressed shows that it waits. Where they do not
 * come the page says so and gives the share up, so the next press asks again. Each new notice of the
 * view-model is said once, in a toast.
 */
export function ShareMenu({
  vm,
  anchor,
}: {
  vm: ShareMenuViewModel;
  anchor: MenuProps['anchor'];
}): JSX.Element | null {
  const t = useSafetyT();
  const { onClose, notice } = vm;
  const wanted = vm.open || vm.opening;
  shareMenuCode.useAhead(true);
  const { parts, failed, retry } = shareMenuCode.useParts(wanted);

  const awaited = wanted && parts === null;
  useEffect(() => {
    if (!awaited) return undefined;
    setShareMenuAwaited(true);
    return () => {
      setShareMenuAwaited(false);
    };
  }, [awaited]);

  // The words and the way to close of the latest render.
  const latest = useRef({ t, onClose });
  useEffect(() => {
    latest.current = { t, onClose };
  });
  useEffect(() => {
    if (!failed) return;
    showToast({ kind: 'error', text: noticeText('failed', latest.current.t) });
    latest.current.onClose();
    // Forgets the try that failed. Nothing is asked for before the next press.
    retry();
  }, [failed, retry]);

  // The last notice said. One already there when the page is first drawn is not said again.
  const seq = notice?.seq ?? null;
  const kind = notice?.kind ?? null;
  const said = useRef(seq);
  useEffect(() => {
    if (seq !== null && kind !== null && seq !== said.current) {
      showToast({
        kind: kind === 'copied' ? 'success' : 'error',
        text: noticeText(kind, latest.current.t),
      });
    }
    said.current = seq;
  }, [seq, kind]);

  return parts === null ? null : <parts.ShareMenuRows vm={vm} anchor={anchor} />;
}
