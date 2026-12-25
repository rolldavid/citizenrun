import { navigateTo, navTargetFor } from '@/lib/navigation';
import type { Breakpoint } from '@/lib/navigation';

import { openCreateDialog } from './create-dialog-store';

/** Opens Create for a signed-in person: its screen on a phone, its dialog from medium up (PC6B-10). */
export function openCreate(breakpoint: Breakpoint): void {
  if (breakpoint === 'compact') navigateTo(navTargetFor('post', true));
  else openCreateDialog();
}
