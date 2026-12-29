import { RETIRED_CREATE_PATH } from '@citizenrun/shared';

import { navigateTo } from '@/lib/navigation';
import type { Breakpoint } from '@/lib/navigation';

/** Posting has ended (D-1175): the feed's button leads where the old address does, and says so. */
export function openCreate(_breakpoint?: Breakpoint): void {
  navigateTo(RETIRED_CREATE_PATH);
}
