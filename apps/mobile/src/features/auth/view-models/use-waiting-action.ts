import { useMemo } from 'react';

import { useKeptAction } from '../data/use-kept-action';

import { useActionSubject } from './use-action-subject';
import type { WaitingActionViewModel } from './waiting-action.types';

/**
 * D-1090: the press that waits for the account, with the name of what it is about. `look` reads the
 * device again, which each step asks for as it opens.
 */
export function useWaitingAction(): { waiting: WaitingActionViewModel | null; look: () => void } {
  const { kept, look } = useKeptAction();
  const { subject } = useActionSubject(kept?.action ?? null);
  const kind = kept?.action.kind ?? null;
  const tooOld = kept?.tooOld ?? false;
  const waiting = useMemo(
    () => (kind === null ? null : { action: kind, subject, tooOld }),
    [kind, subject, tooOld],
  );
  return { waiting, look };
}
