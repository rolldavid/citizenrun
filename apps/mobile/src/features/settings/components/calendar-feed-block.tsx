import { LIMITS } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { SettingsCalendarViewModel } from '@/features/settings/view-models/settings-calendar.types';
import { Button } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { SETTINGS_NAMESPACES } from './settings-translation';

type SettingsCalendarData = Extract<SettingsCalendarViewModel, { status: 'ready' }>['data'];

export type CalendarFeedBlockProps = {
  data: SettingsCalendarData;
  stale: boolean;
  /** Making a new link stops the old one, so the screen asks first. */
  onAskRotate: () => void;
};

const NOTICE: ViewStyle = { marginTop: space.x4 };
const ACTION: ViewStyle = { marginTop: space.x6, alignItems: 'flex-start' };
const SUBSCRIBE: ViewStyle = { alignItems: 'flex-start' };
const NOTE: ViewStyle = { marginTop: space.x3 };
const ONCE: ViewStyle = { marginTop: space.x2 };
// The two ways on from a link that is on, side by side and one under the other where they do not fit.
const ACTIONS: ViewStyle = {
  marginTop: space.x6,
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
};

/**
 * SCR-settings-calendar: the feed from off, to a link just made, to a link that is on. The link
 * carries the feed's token, so it is handed to the calendar app and never drawn (CTL-27).
 */
export function CalendarFeedBlock({
  data,
  stale,
  onAskRotate,
}: CalendarFeedBlockProps): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const { working } = data;
  /** True while the button of `kind` takes no press: offline, or another request is on its way. */
  const held = (kind: NonNullable<SettingsCalendarData['working']>): boolean =>
    stale || (working !== null && working !== kind);
  /** A button that needs a connection says so while there is none. */
  const labelOf = (label: string): string => (stale ? t('common:states.offlineAction') : label);

  if (data.feed !== null) {
    return (
      <>
        <View style={SUBSCRIBE}>
          <Button
            variant="primary"
            label={t('common:device.calendar.subscribe')}
            onPress={data.onSubscribe}
            testID="settings.calendar-subscribe"
          />
        </View>
        <View style={NOTE}>
          <Text role="caption" tone="secondary">
            {t('common:device.calendar.subscribeNote')}
          </Text>
        </View>
        <View style={ONCE}>
          <Text role="caption" tone="secondary">
            {t('settings:calendar.once')}
          </Text>
        </View>
      </>
    );
  }

  if (data.enabled) {
    return (
      <>
        <Text role="body">
          {t('settings:calendar.on', { count: LIMITS.calendarFollowedOffices })}
        </Text>
        <View style={NOTICE}>
          <Notice kind="info" text={t('settings:calendar.thirdParty')} />
        </View>
        <View style={ACTIONS}>
          <Button
            variant="secondary"
            label={labelOf(t('settings:calendar.rotate'))}
            onPress={onAskRotate}
            busy={working === 'rotate'}
            disabled={held('rotate')}
            testID="settings.calendar-rotate"
          />
          <Button
            variant="quiet"
            label={labelOf(t('settings:calendar.disable'))}
            onPress={data.onDisable}
            busy={working === 'disable'}
            disabled={held('disable')}
            testID="settings.calendar-disable"
          />
        </View>
      </>
    );
  }

  return (
    <>
      <Text role="body">
        {t('settings:calendar.body', { count: LIMITS.calendarFollowedOffices })}
      </Text>
      <View style={NOTICE}>
        <Notice kind="info" text={t('settings:calendar.thirdParty')} />
      </View>
      <View style={ACTION}>
        <Button
          variant="primary"
          label={labelOf(t('settings:calendar.create'))}
          onPress={data.onCreate}
          busy={working === 'create'}
          disabled={held('create')}
          testID="settings.calendar-create"
        />
      </View>
    </>
  );
}
