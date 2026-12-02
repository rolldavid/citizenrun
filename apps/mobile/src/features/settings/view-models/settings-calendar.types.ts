import type { ErrorCode } from '@citizenrun/shared';

import type { ViewState } from '@/lib/view-state';

// SCR-settings-calendar
export type SettingsCalendarViewModel = ViewState<{
  enabled: boolean;
  feed: { url: string; webcalUrl: string } | null; // in memory only, from E-CAL-04's answer until the screen is left
  working: 'create' | 'rotate' | 'disable' | null;
  openStatus: 'idle' | 'opened' | 'copied' | 'shared' | 'failed';
  errorCode: ErrorCode | null; // a failed create, rotate or turn-off
  onCreate: () => void;
  onRotate: () => void;
  onDisable: () => void;
  onSubscribe: () => void;
}>;
