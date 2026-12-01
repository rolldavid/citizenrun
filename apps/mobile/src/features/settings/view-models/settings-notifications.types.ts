import type { ErrorCode, Me, NotificationSettings } from '@citizenrun/shared';

import type { Href } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { NotificationRowId } from './notification-rows';

// SCR-settings-notifications
export type SettingsNotificationsViewModel = ViewState<{
  settings: NotificationSettings;
  push: {
    supported: boolean;
    permission: 'granted' | 'limited' | 'undetermined' | 'denied' | 'blocked' | 'unsupported';
    registered: boolean; // this device's token reached E-ME-15
  };
  emailStatus: Me['emailStatus'];
  hasEmail: boolean;
  saving: string | null; // 'push:<row id>' | 'email:<row id>' | 'previews'
  errorCode: ErrorCode | null; // the last failed save
  accountHref: Href; // '/settings/account'
  onSetPush: (rowId: NotificationRowId, on: boolean) => void;
  onSetEmail: (rowId: NotificationRowId, on: boolean) => void;
  onSetPreviews: (on: boolean) => void;
  onEnablePush: () => void;
  onOpenSettings: () => void;
}>;
