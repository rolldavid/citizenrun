import { assertNever } from '@citizenrun/shared';
import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { drawnState } from '@/lib/on-demand';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen } from '@/ui/components/screen';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { useActivityList } from '../components/activity-list-loader';
import { ActivityLoading } from '../components/activity-loading';
import { ActivityTitle } from '../components/activity-title';
import { errorSentence, useActivityT } from '../components/use-activity-t';
import type { ActivityViewModel } from '../view-models/activity.types';
import { useActivityViewModel } from '../view-models/use-activity-view-model';

// What stands under the app bar starts a step below it.
const TOP: ViewStyle = { paddingTop: space.x4 };

/** SCR-activity: every state of the screen, drawn from its view-model. */
export function ActivityScreenView({ vm }: { vm: ActivityViewModel }): JSX.Element {
  const { t } = useActivityT();
  // What draws the rows arrives on demand: the loading rows keep their place until then.
  const shown = drawnState(vm, useActivityList());
  const compact = useBreakpoint().breakpoint === 'compact';
  const titledRef = useRef(false);
  const title = <ActivityTitle titledRef={titledRef} />;

  const content = (): JSX.Element => {
    switch (shown.status) {
      case 'loading':
        return <ActivityLoading />;
      case 'error':
        return (
          <View style={TOP}>
            <EmptyState
              kind="error"
              art="chair"
              title={t('common:states.errorTitle')}
              body={errorSentence(shown.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: shown.onRetry,
                testID: 'activity.retry',
              }}
            />
          </View>
        );
      case 'offline':
        return (
          <View style={TOP}>
            <EmptyState
              art="chair"
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: shown.onRetry,
                testID: 'activity.retry',
              }}
            />
          </View>
        );
      case 'ready':
        return <shown.parts.ActivityList vm={shown.vm} title={title} />;
      default:
        return assertNever(shown);
    }
  };

  return (
    // PC6B-26: a page at every breakpoint, as wide as a profile: on a phone under its own bar, and
    // from medium up under a title at the edge of its rows. The list scrolls itself.
    <Screen
      width="profile"
      appBar={compact ? { variant: 'screen', title: t('activity:title'), onBack: null } : null}
      scroll={shown.status !== 'ready'}
      offline={shown.status === 'ready' && shown.vm.stale}
      testID="activity.screen"
    >
      {shown.status === 'ready' ? null : title}
      {content()}
    </Screen>
  );
}

/** SCR-activity: the route's screen. */
export function ActivityScreen(): JSX.Element {
  const { t } = useActivityT();
  const vm = useActivityViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('activity:title') })}</head.Title>
      <ActivityScreenView vm={vm} />
    </>
  );
}
