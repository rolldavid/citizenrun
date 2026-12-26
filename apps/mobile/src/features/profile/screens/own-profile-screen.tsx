import { assertNever } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { navigateTo } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen } from '@/ui/components/screen';
import type { ScreenProps } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { OwnProfileLoading } from '../components/own-profile-loading';
import { useOwnProfileReady } from '../components/own-profile-ready-loader';
import { errorSentence, useProfileT } from '../components/use-profile-t';
import type { OwnProfileViewModel } from '../view-models/own-profile.types';
import { useOwnProfileViewModel } from '../view-models/use-own-profile-view-model';

type AppBar = NonNullable<ScreenProps['appBar']>;
// What stands under the app bar starts a step below it.
const TOP: ViewStyle = { paddingTop: space.x4 };

/**
 * The handle in the app bar's middle. The bar keeps a slot only at the side that holds a control,
 * so the same room at the other side sets the handle in the middle of the bar.
 */
function BarHandle({ handle }: { handle: string }): JSX.Element {
  const layout = useBreakpoint();
  const lead = Math.max(0, size.target - Math.max(0, layout.gutter - space.x1));
  return (
    <View style={{ paddingLeft: lead }}>
      <Text role="meta" align="center" numberOfLines={1}>
        {`@${handle}`}
      </Text>
    </View>
  );
}

/** SCR-profile: every state of the viewer's own profile, drawn from its view-model. */
export function OwnProfileScreenView({ vm }: { vm: OwnProfileViewModel }): JSX.Element {
  const { t } = useProfileT();
  // What draws a ready profile arrives on demand: the loading blocks keep its place until then.
  const shown = drawnState(vm, useOwnProfileReady());

  const content = (): JSX.Element => {
    switch (shown.status) {
      case 'loading':
        return <OwnProfileLoading />;
      case 'error':
        return (
          <View style={TOP}>
            <EmptyState
              kind="error"
              art="chair"
              // The bar holds no title in this state: the sentence is the screen's heading.
              headingLevel={1}
              title={t('common:states.errorTitle')}
              body={errorSentence(shown.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: shown.onRetry,
                testID: 'profile.retry',
              }}
            />
          </View>
        );
      case 'offline':
        return (
          <View style={TOP}>
            <EmptyState
              art="chair"
              headingLevel={1}
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: shown.onRetry,
                testID: 'profile.retry',
              }}
            />
          </View>
        );
      case 'ready':
        return <shown.parts.ProfileReady vm={shown.vm} />;
      default:
        return assertNever(shown);
    }
  };

  // The handle and the way into settings are the viewer's: the bar shows them once the profile is.
  // From medium up the header holds both, and there is no bar.
  const compact = useBreakpoint().breakpoint === 'compact';
  const handle = shown.status === 'ready' ? shown.vm.data.me.handle : null;
  const appBar: AppBar | null = !compact
    ? null
    : shown.status === 'ready'
      ? {
          variant: 'screen',
          title: null,
          onBack: null,
          center: handle === null ? null : <BarHandle handle={handle} />,
          action: {
            icon: 'settings',
            label: t('profile:own.settings'),
            onPress: () => {
              navigateTo(shown.vm.data.settingsHref);
            },
            testID: 'profile.settings-bar',
          },
        }
      : { variant: 'screen', title: null, onBack: null };

  return (
    // The same block in the profile column at every breakpoint, under its bar on a phone. A tab's list
    // scrolls itself.
    <Screen
      width="profile"
      appBar={appBar}
      scroll={shown.status !== 'ready'}
      offline={shown.status === 'ready' && shown.vm.stale}
      testID="profile.screen"
    >
      {content()}
    </Screen>
  );
}

/** SCR-profile: the route's screen; `openFollowing` opens the viewer's Following list on it. */
export function OwnProfileScreen({
  openFollowing = false,
}: {
  openFollowing?: boolean;
}): JSX.Element {
  const { t } = useProfileT();
  const vm = useOwnProfileViewModel({ openFollowing });
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('profile:own.title') })}</head.Title>
      <OwnProfileScreenView vm={vm} />
    </>
  );
}
