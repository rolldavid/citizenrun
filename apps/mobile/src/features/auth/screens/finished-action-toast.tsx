import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { AUTH_NAMESPACES } from '@/features/auth/components/auth-translation';
import { finishedText, unfinishedText } from '@/features/auth/components/finished-words';
import { useActionSubject } from '@/features/auth/view-models/use-action-subject';
import type { PendingActionResult } from '@/lib/pending-action';
import { showToast } from '@/ui/components/toast';

/**
 * Says, once, how the press a person made before they signed up ended: done, or not and why. The page
 * they land on holds the same button, so a press that failed is made again there.
 */
export function FinishedActionToast({ result }: { result: PendingActionResult }): null {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const { t: common } = useTranslation('common');
  const { subject, settled } = useActionSubject(result.action);
  const name = subject?.title ?? null;
  useEffect(() => {
    if (!settled) return;
    const words = { t, common };
    const { kind } = result.action;
    if (result.status === 'failed') {
      const text = unfinishedText(kind, name, result.errorCode ?? 'unavailable', words);
      showToast({ kind: 'error', text, testID: 'auth.action-unfinished' });
    } else {
      const text = finishedText(kind, name, words);
      if (text !== null) {
        showToast({ kind: 'success', text, testID: 'auth.action-finished' });
      }
    }
    result.onDismiss();
  }, [result, settled, name, t, common]);
  return null;
}
