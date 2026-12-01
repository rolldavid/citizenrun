import { assertNever } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Notice } from '@/ui/components/notice';
import { space } from '@/ui/tokens';

import type { ActivityViewModel } from '../view-models/activity.types';

import { useActivityT } from './use-activity-t';

type ActivityData = Extract<ActivityViewModel, { status: 'ready' }>['data'];

const UNDER: ViewStyle = { paddingBottom: space.x3 };

/**
 * SCR-activity: says that this device gets no notifications, and offers the one step that changes
 * it: asking for the permission, or opening the system settings once the system no longer asks.
 * Nothing where notifications are allowed or the device has none.
 */
export function ActivityPushNotice({ push }: { push: ActivityData['push'] }): JSX.Element | null {
  const { t } = useActivityT();
  if (!push.supported) {
    return null;
  }
  switch (push.permission) {
    case 'granted':
    case 'limited':
    case 'unsupported':
      return null;
    case 'undetermined':
    case 'denied':
      return (
        <View style={UNDER}>
          <Notice
            kind="info"
            text={t('activity:pushOff')}
            action={{
              label: t('common:device.push.enable'),
              onPress: push.onEnable,
              testID: 'activity.push-enable',
            }}
          />
        </View>
      );
    case 'blocked':
      return (
        <View style={UNDER}>
          <Notice
            kind="info"
            text={t('common:device.push.blocked')}
            action={{
              label: t('common:device.openSettings'),
              onPress: push.onOpenSettings,
              testID: 'activity.push-settings',
            }}
          />
        </View>
      );
    default:
      return assertNever(push.permission);
  }
}
