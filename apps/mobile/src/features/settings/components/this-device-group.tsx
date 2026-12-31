import { assertNever } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { SettingsNotificationsViewModel } from '@/features/settings/view-models/settings-notifications.types';
import { Button } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { SETTINGS_NAMESPACES } from './settings-translation';

type SettingsNotificationsData = Extract<
  SettingsNotificationsViewModel,
  { status: 'ready' }
>['data'];

export type ThisDeviceGroupProps = {
  push: SettingsNotificationsData['push'];
  onEnablePush: () => void;
  onOpenSettings: () => void;
};

const ACTION: ViewStyle = { marginTop: space.x3, alignItems: 'flex-start' };
const BLOCKED: ViewStyle = { marginTop: space.x3 };

/**
 * Whether this device gets notifications: only once its token reached the server, so a grant alone
 * reads as off (PM-push).
 */
export function getsPush(push: SettingsNotificationsData['push']): boolean {
  const allowed = push.permission === 'granted' || push.permission === 'limited';
  return push.supported && allowed && push.registered;
}

/**
 * SCR-settings-notifications, "This device", for a device that gets no notifications: that it gets
 * none, and the way to change that. Where there is no push, the email alternative stands in its place.
 */
export function ThisDeviceGroup({
  push,
  onEnablePush,
  onOpenSettings,
}: ThisDeviceGroupProps): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);

  if (!push.supported) {
    return (
      <Notice
        kind="info"
        text={t('common:device.push.webAlternative')}
        testID="settings.push-web"
      />
    );
  }

  const actionOf = (): ReactNode => {
    switch (push.permission) {
      case 'undetermined':
      case 'denied':
        // The permission is the device's own, so the way to turn it on needs no connection.
        return (
          <View style={ACTION}>
            <Button
              variant="secondary"
              label={t('common:device.push.enable')}
              onPress={onEnablePush}
              testID="settings.push-enable"
            />
          </View>
        );
      case 'blocked':
        return (
          <View style={BLOCKED}>
            <Notice
              kind="info"
              text={t('common:device.push.blocked')}
              action={{
                label: t('common:device.openSettings'),
                onPress: onOpenSettings,
                testID: 'settings.push-open-settings',
              }}
            />
          </View>
        );
      case 'granted':
      case 'limited':
      case 'unsupported':
        return null;
      default:
        return assertNever(push.permission);
    }
  };

  return (
    <View>
      <Text role="body" testID="settings.push-device-status">
        {t('common:device.push.thisDeviceOff')}
      </Text>
      {actionOf()}
    </View>
  );
}
