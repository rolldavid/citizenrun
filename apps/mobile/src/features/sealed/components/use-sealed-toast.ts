import { useEffect, useRef } from 'react';

import { showToast } from '@/ui/components/toast';

import type { SealedToast } from '../view-models/sealed.types';

import { useSealedT } from './use-sealed-t';

/** Says how setting up recovery went, once for each `seq`. */
export function useSealedToast(toast: SealedToast | null): void {
  const { t } = useSealedT();
  const seq = toast?.seq ?? null;
  const isReady = toast?.kind === 'recoveryReady';
  const text = isReady ? t('sealed:settings.recoveryDone') : t('sealed:settings.recoveryFailed');
  const shown = useRef<number | null>(null);
  useEffect(() => {
    if (seq === null || shown.current === seq) return;
    shown.current = seq;
    showToast({ kind: isReady ? 'success' : 'error', text });
  }, [seq, isReady, text]);
}
