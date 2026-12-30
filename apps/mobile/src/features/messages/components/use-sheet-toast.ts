import { useEffect, useRef } from 'react';

import { showToast } from '@/ui/components/toast';

import type { SheetToast } from '../view-models/new-chat.types';

import { errorSentence, useInboxT } from './inbox-t';

/** Shows a refusal in words, once for each. */
export function useSheetToast(toast: SheetToast | null): void {
  const { t } = useInboxT();
  const seq = toast?.seq ?? null;
  const text = toast === null ? null : errorSentence(toast.code, t);
  const shown = useRef<number | null>(null);
  useEffect(() => {
    if (seq === null || text === null || shown.current === seq) return;
    shown.current = seq;
    showToast({ kind: 'error', text });
  }, [seq, text]);
}
