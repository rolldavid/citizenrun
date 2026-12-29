import { sentOrNull } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { CalendarList } from '@/ui/components/calendar-list';
import { GroupCard } from '@/ui/components/group-card';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';
import { space } from '@/ui/tokens';

import type { RunCalendarRepeat } from '../view-models/run-plan.types';
import { presentCalendarMonths, presentCalendarTexts, sureEvents } from './present-run-plan';
import { UNDER } from './run-plan-parts';
import type { BlockProps } from './run-plan-parts';

const FOOTER: ViewStyle = { gap: space.x2, alignItems: 'flex-start' };

/**
 * Says that the dates are in the calendar, once each time they are added and once for a plan that
 * opens with them added. The plan calls it and not the block, which has another place at the widest
 * size and is mounted anew when it moves there.
 */
export function useCalendarAddedToast({ data, t }: Pick<BlockProps, 'data' | 't'>): void {
  const { calendar, declaration } = data;
  // A plan with no dates draws no calendar, nor does one whose government has ended.
  const drawn = calendar.events.length > 0 && sentOrNull(declaration.office.endedOn) === null;
  const added =
    drawn &&
    (calendar.status === 'added' || calendar.status === 'updated' || calendar.status === 'already');
  const text =
    calendar.status === 'updated'
      ? t('common:device.calendar.updated')
      : calendar.status === 'already'
        ? t('common:device.calendar.already')
        : t('common:device.calendar.added', { count: calendar.tally.added });
  // The words of the latest render, so the toast never says what an earlier render held.
  const latest = useRef(text);
  const was = useRef(false);
  useEffect(() => {
    latest.current = text;
  });
  useEffect(() => {
    if (added && !was.current) {
      showToast({ kind: 'success', text: latest.current, testID: 'run.calendar-added' });
    }
    was.current = added;
  }, [added]);
}

/**
 * Block 8: the plan's dates by month, and the way to carry them: one press into the phone's
 * calendar, or a calendar file and a feed on the web. At the widest size the screen draws this
 * block in the right column beside the steps.
 */
export function CalendarBlock({ data, t, ctx }: BlockProps): JSX.Element | null {
  const { calendar, declaration, push } = data;
  if (calendar.events.length === 0) {
    return null;
  }
  const add = (repeat?: RunCalendarRepeat): void => {
    calendar.onAdd(
      presentCalendarTexts(
        {
          events: calendar.events,
          officeTitle: declaration.office.title,
          placeName: declaration.office.jurisdiction.name,
        },
        t,
      ),
      repeat,
    );
  };
  const tryAgain = {
    label: t('common:device.tryAgain'),
    onPress: () => {
      add();
    },
    testID: 'run.calendar-retry',
  };
  const footer = calendar.oneTap ? (
    <Button
      variant="secondary"
      label={t('common:device.calendar.add')}
      busy={calendar.status === 'asking' || calendar.status === 'adding'}
      onPress={() => {
        add();
      }}
      testID="run.calendar-add"
    />
  ) : (
    <View style={FOOTER}>
      <Button
        variant="secondary"
        label={t('common:device.calendar.download')}
        onPress={calendar.onDownload}
        testID="run.calendar-download"
      />
      <Button
        variant="quiet"
        label={t('common:device.calendar.subscribe')}
        href={calendar.subscribeHref}
        testID="run.calendar-subscribe"
      />
      <Text role="caption" tone="secondary">
        {t('common:device.calendar.subscribeNote')}
      </Text>
    </View>
  );

  let outcome: JSX.Element | null = null;
  // The last answer stands until the next one, so nothing moves and "Try again" keeps its focus.
  switch (calendar.said) {
    case 'added':
      outcome = calendar.updates ? null : (
        <Text role="caption" tone="secondary" testID="run.calendar-no-updates">
          {t('common:device.calendar.noUpdatesIos')}
        </Text>
      );
      break;
    case 'denied':
      outcome = (
        <Text role="caption" tone="secondary" testID="run.calendar-denied">
          {t('run:calendar.denied')}
        </Text>
      );
      break;
    case 'blocked':
      outcome = (
        <Notice
          kind="info"
          text={t('common:device.calendar.blocked')}
          action={{
            label: t('common:device.openSettings'),
            // The app's own settings page, where every permission of the app is set.
            onPress: push.onOpenSettings,
            testID: 'run.calendar-settings',
          }}
        />
      );
      break;
    case 'failed':
      outcome = <Notice kind="error" text={t('common:device.calendar.failed')} action={tryAgain} />;
      break;
    case 'partial': {
      const { done, total } = calendar.tally;
      outcome = (
        <Notice
          kind="error"
          text={t('common:device.calendar.partial', { done, total })}
          action={tryAgain}
        />
      );
      break;
    }
    case 'unchecked':
      outcome = (
        <Notice
          kind="error"
          text={t('common:device.calendar.unchecked')}
          action={tryAgain}
          stacked
        />
      );
      break;
    case 'changed': {
      const count = calendar.tally.changed;
      outcome = (
        <Notice
          kind="warning"
          text={t('common:device.calendar.changed', { count })}
          action={{
            label: t('common:device.calendar.addChanged', { count }),
            onPress: () => {
              add('changed');
            },
            testID: 'run.calendar-add-changed',
          }}
          stacked
        />
      );
      break;
    }
    case 'already':
      // Android sees what the person deleted; iOS cannot, so there the person says it.
      outcome = calendar.updates ? null : (
        <Notice
          kind="info"
          text={t('common:device.calendar.againNote')}
          action={{
            label: t('common:device.calendar.addAgain'),
            onPress: () => {
              add('all');
            },
            testID: 'run.calendar-add-again',
          }}
          stacked
        />
      );
      break;
    case 'idle':
      // iOS keeps no note of what an earlier opening of the app added.
      outcome =
        !calendar.oneTap || calendar.updates ? null : (
          <Text role="caption" tone="secondary" testID="run.calendar-maybe-there">
            {t('common:device.calendar.maybeThere')}
          </Text>
        );
      break;
    case 'updated':
      break;
  }

  return (
    <View>
      <SectionHeader label={t('run:section.calendar')} />
      <GroupCard>
        <CalendarList
          months={presentCalendarMonths(sureEvents(calendar.events, data.plan.deadlineConflict), t)}
          footer={footer}
          testID="run.calendar"
        />
      </GroupCard>
      {outcome === null ? null : <View style={UNDER}>{outcome}</View>}
    </View>
  );
}
