import type { JSX } from 'react';

import { Notice } from '@/ui/components/notice';

import type { LockedChats } from '../view-models/unlock.types';

import { useUnlockT } from './use-unlock-t';

/** That a passkey does nothing for the private chats, and what may. Nothing for every other state. */
export function NoSecretNotice({ of }: { of: LockedChats['state'] | null }): JSX.Element | null {
  const t = useUnlockT();
  if (of !== 'cannotThis' && of !== 'cannotHere') return null;
  return (
    <Notice
      kind="error"
      text={of === 'cannotThis' ? t('unlock:cannotThis') : t('unlock:cannotHere')}
      testID="unlock.no-secret"
    />
  );
}
