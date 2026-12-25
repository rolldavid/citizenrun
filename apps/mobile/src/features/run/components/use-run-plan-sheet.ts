import { useEffect } from 'react';

import { holdRunPlanSheet } from '@/lib/navigation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

/**
 * Says that the office's plan stands as a sheet while it does: the office layout presents it as a
 * sheet at compact and as a page from there up.
 */
export function useRunPlanSheet(slug: string): void {
  const isSheet = useBreakpoint().breakpoint === 'compact';
  useEffect(() => (isSheet ? holdRunPlanSheet(`/office/${slug}`) : undefined), [isSheet, slug]);
}
