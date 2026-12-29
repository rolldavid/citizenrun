import { Suspense, lazy, useEffect } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { usePendingActionResult } from '@/lib/pending-action';
import type { PendingActionResult } from '@/lib/pending-action';
import { showToast } from '@/ui/components/toast';

/**
 * Stands in where the code of the words did not come: a press that failed is said plainly and offered
 * again. One that is done shows on the page.
 */
function WithoutWords({ result }: { result: PendingActionResult }): null {
  const { t } = useTranslation(['common', 'errors']);
  useEffect(() => {
    if (result.status === 'failed') {
      showToast({
        kind: 'error',
        text: t('errors:generic'),
        action: {
          label: t('common:ui.retry'),
          onPress: result.onRetry,
          testID: 'auth.action-unfinished-retry',
        },
        testID: 'auth.action-unfinished',
      });
    }
    result.onDismiss();
  }, [result, t]);
  return null;
}

const FinishedActionToast = lazy(() =>
  import('./finished-action-toast').then(
    (module) => ({ default: module.FinishedActionToast }),
    () => ({ default: WithoutWords }),
  ),
);

/** Draws nothing and loads nothing until a press made before sign-up has ended. */
export function FinishedActionSlot(): JSX.Element | null {
  const result = usePendingActionResult();
  return result === null ? null : (
    <Suspense fallback={null}>
      <FinishedActionToast result={result} />
    </Suspense>
  );
}
