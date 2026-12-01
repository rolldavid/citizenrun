import type { ErrorCode } from '@citizenrun/shared';
import type { UpdateNotificationSettingsBody } from '@citizenrun/shared/api';
import { useRef, useState } from 'react';

import { readMeFromCache, useMe, writeMeToCache } from '@/features/system';
import { usePushDeviceState } from '@/lib/push-permission';
import { failureCode, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

import { saveNotificationSettings } from '../data/notification-settings';

import { emailUpdate, isEmailRow, pushUpdate } from './notification-rows';
import type { NotificationRowId } from './notification-rows';
import type { SettingsNotificationsViewModel } from './settings-notifications.types';

type NotificationsData = Extract<SettingsNotificationsViewModel, { status: 'ready' }>['data'];

const ACCOUNT_HREF = '/settings/account';

/** SCR-settings-notifications: E-ME-01, E-ME-16 one switch at a time, and this device's push state (PM-push). */
export function useSettingsNotificationsViewModel(): SettingsNotificationsViewModel {
  const { me, source } = useMe();
  const device = usePushDeviceState();
  const online = useIsOnline();
  const [saving, setSaving] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  const busy = useRef(false);

  // Not optimistic: the switch shows Me's value until E-ME-16 answers, and its answer is what Me gets.
  const save = (key: string, body: UpdateNotificationSettingsBody): void => {
    if (busy.current || !online) return;
    busy.current = true;
    setSaving(key);
    setErrorCode(null);
    void saveNotificationSettings(body).then((outcome) => {
      if (outcome.ok) {
        const client = queryClient.get();
        const cached = readMeFromCache(client);
        if (cached !== null) {
          writeMeToCache(client, { ...cached, notificationSettings: outcome.value });
        }
      } else {
        setErrorCode(failureCode(outcome.failure));
      }
      busy.current = false;
      setSaving(null);
    });
  };

  const hasEmail = me !== null && me.email !== null;

  const view = viewStateOf<NotificationsData | null>(
    [source],
    () =>
      me === null
        ? null
        : {
            settings: me.notificationSettings,
            push: {
              supported: device.supported,
              permission: device.permission,
              registered: device.registered,
            },
            emailStatus: me.emailStatus,
            hasEmail,
            saving,
            errorCode,
            accountHref: ACCOUNT_HREF,
            onSetPush: (rowId: NotificationRowId, on: boolean) => {
              save(`push:${rowId}`, pushUpdate(rowId, on));
            },
            onSetEmail: (rowId: NotificationRowId, on: boolean) => {
              if (!isEmailRow(rowId) || (on && !hasEmail)) return;
              save(`email:${rowId}`, emailUpdate(rowId, on));
            },
            onSetPreviews: (on: boolean) => {
              save('previews', { messagePreviews: on });
            },
            onEnablePush: device.onEnable,
            onOpenSettings: device.onOpenSettings,
          },
    online,
  );
  if (view.status !== 'ready') {
    return view;
  }
  if (view.data === null || !device.known) {
    return { status: 'loading' };
  }
  return { ...view, data: view.data };
}
