import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { NudgeSlot } from '@/features/nudges';
import { ListRow } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { space } from '@/ui/tokens';

import type { BlockProps } from './run-plan-parts';

/** Whether block 4 draws anything: a phone that already alerts has nothing to offer. */
export function showsAlerts(push: BlockProps['data']['push']): boolean {
  return (
    !push.supported ||
    push.permission === 'undetermined' ||
    push.permission === 'denied' ||
    push.permission === 'blocked'
  );
}

// Two row cards: the row gap between them, and none while there is no nudge.
const ROWS: ViewStyle = { gap: space.x2 };

/**
 * Block 4: deadline alerts. A phone that has not allowed them is asked here, after Run; one that
 * has blocked them is pointed to its settings. Where the device has no push, the nudge that
 * follows Run leads the block and the row under it leads to the email reminders.
 */
export function AlertsBlock({ data, t }: BlockProps): JSX.Element | null {
  const { push } = data;
  if (!push.supported) {
    return (
      <View style={ROWS}>
        <NudgeSlot slot="after_run" eligible={true} />
        <ListRow
          form="floating"
          title={t('run:alerts.email')}
          href="/settings/notifications"
          trailing={{ kind: 'chevron' }}
          testID="run.alerts-email"
        />
      </View>
    );
  }
  switch (push.permission) {
    case 'undetermined':
    case 'denied':
      return (
        <Notice
          kind="info"
          text={t('run:alerts.offer')}
          action={{
            label: t('common:device.push.enable'),
            onPress: push.onEnable,
            testID: 'run.push-enable',
          }}
        />
      );
    case 'blocked':
      return (
        <Notice
          kind="info"
          text={t('common:device.push.blocked')}
          action={{
            label: t('common:device.openSettings'),
            onPress: push.onOpenSettings,
            testID: 'run.push-settings',
          }}
        />
      );
    case 'granted':
    case 'limited':
    case 'unsupported':
      return null;
  }
}
