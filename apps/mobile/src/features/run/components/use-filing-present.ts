import type { FilingWindowInput, TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';

import { useFilingNow } from '@/lib/filing-clock';

import type { PresentCtx } from './present-run-plan';
import { useRunPresent } from './run-plan-parts';

/**
 * useRunPresent with a time that also moves at each change of `windows`. It stands apart: the frame
 * of the plan has no filing to tell, and loads without the rules of one (D-448).
 */
export function useFilingPresent(windows: readonly FilingWindowInput[]): {
  t: TFunction;
  ctx: PresentCtx;
} {
  const { t, ctx } = useRunPresent();
  const now = useFilingNow(windows);
  const { locale } = ctx;
  return { t, ctx: useMemo<PresentCtx>(() => ({ locale, now }), [locale, now]) };
}
