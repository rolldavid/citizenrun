import { usePathname } from 'expo-router';
import { useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useScreenFocused } from '@/lib/navigation';

import {
  canDisplayNudge,
  claimNudge,
  dismissNudge,
  displayedNudgePath,
  openGetApp,
  releaseNudge,
} from '../data/registry';

import type { InlineNudgeId, NudgeViewModel } from './nudge.types';
import { useQrPopover } from './use-qr-popover';
import { useVisitValue } from './use-visit-value';

/** The inline nudge this screen may show now, or null. `slot` names the screen's one nudge slot. */
export function useNudge(slot: InlineNudgeId, eligible: boolean): NudgeViewModel {
  const pathname = usePathname();
  const { t } = useTranslation('nudges');
  // A stable symbol for this slot instance, kept across re-renders and React's development remounts.
  const [holder] = useState(() => Symbol(slot));
  // A screen still mounted under a pushed one never claims.
  const focused = useScreenFocused();
  const { state: qr, open } = useQrPopover();
  const show = useVisitValue(() => focused && canDisplayNudge(slot, pathname, eligible, holder));

  // Claimed in a layout effect, which runs before paint on the web: never during render. The claim
  // notifies the visit, so the render that follows reads the path; a refused claim leaves it null.
  useLayoutEffect(() => {
    if (!show) return undefined;
    claimNudge(slot, pathname, holder);
    return () => {
      releaseNudge(slot, pathname, holder);
    };
  }, [show, slot, pathname, holder]);

  const path = useVisitValue(() => (show ? displayedNudgePath(slot, pathname, holder) : null));
  if (path === null) {
    return null;
  }
  return {
    id: slot,
    text: t(`${slot}.text`),
    buttonLabel: t('button'),
    onPress: () => {
      const target = openGetApp(slot, path);
      if (target?.kind === 'qr') open(target);
    },
    onDismiss: () => {
      dismissNudge(slot, pathname, holder);
    },
    qr,
  };
}
