import type { BlockedUserView, ErrorCode } from '@citizenrun/shared';

import type { Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

// SCR-settings-blocked
export type SettingsBlockedViewModel = ViewState<{
  blocked: Paged<{ view: BlockedUserView; unblocking: boolean; onUnblock: () => void }>;
  errorCode: ErrorCode | null; // SCR-settings-blocked: a refused E-USR-08, shown as the error toast
}>;
