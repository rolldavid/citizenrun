import { assertNever } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { goBack } from '@/lib/navigation';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import type { ScreenProps } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { space } from '@/ui/tokens';

import { PostGridLoading } from '../components/post-grid-loading';
import { errorSentence } from '../components/use-person-t';
import { useTakeOver } from '../components/use-take-over';
import { useUserT } from '../components/use-user-t';
import { UserDocumentTitle } from '../components/user-document-title';
import { useUserPage } from '../components/user-page-loader';
import { USER_TEST_IDS } from '../components/user-test-ids';
import { useUserProfileViewModel } from '../view-models/use-user-profile-view-model';
import type { UserProfileViewModel } from '../view-models/user-profile.types';

export type UserProfileScreenProps = { handle: string };

type AppBar = NonNullable<ScreenProps['appBar']>;

/** A handle as it is written. */
const AT = '@';

// What stands under the app bar starts a step below it.
const TOP: ViewStyle = { paddingTop: space.x4 };
const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
// The loading blocks stand where the header's photo and its lines will.
const LOADING_HEADER: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x4 };
const LOADING_LINES: ViewStyle = { flex: 1, minWidth: 0 };
const LOADING_GRID: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x6 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** Back from an account's page: where the viewer came from, or Home on a direct load. */
function leave(): void {
  goBack('/');
}

/** The bar of a state that shows no account: the way back, and nothing else. */
const PLAIN_BAR: AppBar = { variant: 'screen', title: null, onBack: leave };

/** A full-screen state of the page: its sentence is the heading. */
function StateFrame({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Screen width="profile" appBar={PLAIN_BAR} testID={USER_TEST_IDS.screen}>
      <View style={STATE}>{children}</View>
    </Screen>
  );
}

/** The page while it loads: blocks in the shape of the header, then of the first posts. */
function UserLoading(): JSX.Element {
  return (
    <Screen width="profile" appBar={PLAIN_BAR} testID={USER_TEST_IDS.screen}>
      <View style={TOP}>
        <View style={LOADING_HEADER}>
          <Skeleton shape="circle" />
          <View {...QUIET} style={LOADING_LINES}>
            <Skeleton shape="line" lines={3} />
          </View>
        </View>
      </View>
      <View style={LOADING_GRID}>
        <PostGridLoading quiet={true} testID={USER_TEST_IDS.postGrid} />
      </View>
    </Screen>
  );
}

function UserStates({ vm }: { vm: UserProfileViewModel }): JSX.Element {
  const { t } = useUserT();
  // What draws a loaded account arrives on demand, asked for while the account is on the way.
  const page = useUserPage();
  // The server's #os-hero stays while the loading blocks stand under it, and leaves in the commit
  // that first draws the account, or the sentence that says the page's code could not be fetched.
  useTakeOver(
    vm.status === 'ready' ? vm.data.publicPage : null,
    vm.status === 'ready' && (page.parts !== null || page.failed),
  );
  switch (vm.status) {
    case 'loading':
      return <UserLoading />;
    case 'error':
      if (vm.code === 'not_found') {
        // No such account, or one the viewer cannot see: the same sentence for each.
        return (
          <StateFrame>
            <EmptyState
              kind="empty"
              art="chair"
              headingLevel={1}
              title={t('profile:user.notFound')}
            />
          </StateFrame>
        );
      }
      return (
        <StateFrame>
          <EmptyState
            kind="error"
            art="chair"
            headingLevel={1}
            title={t('common:states.errorTitle')}
            body={errorSentence(vm.code, t)}
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: 'profile.user-retry',
            }}
          />
        </StateFrame>
      );
    case 'offline':
      return (
        <StateFrame>
          <EmptyState
            art="chair"
            headingLevel={1}
            title={t('common:states.offlineTitle')}
            body={t('common:states.offlineBody')}
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: 'profile.user-retry',
            }}
          />
        </StateFrame>
      );
    case 'ready':
      if (page.parts !== null) {
        return <page.parts.UserPage vm={vm} onBack={leave} />;
      }
      // The account has answered before the code that draws the page: the loading blocks stay
      // until it arrives. When it cannot be fetched, the screen says so and offers another try.
      if (page.failed) {
        return (
          <StateFrame>
            <EmptyState
              kind="error"
              art="chair"
              headingLevel={1}
              title={t('common:states.errorTitle')}
              body={t('errors:generic')}
              action={{
                label: t('common:ui.retry'),
                onPress: page.retry,
                testID: 'profile.user-retry',
              }}
            />
          </StateFrame>
        );
      }
      return <UserLoading />;
    default:
      return assertNever(vm);
  }
}

/** SCR-u-handle: an account's page in every state of its view-model, all of them one visit. */
export function UserProfileScreenView({ vm }: { vm: UserProfileViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <UserStates vm={vm} />
    </ScreenVisit>
  );
}

/** SCR-u-handle: the route's screen. */
export function UserProfileScreen({ handle }: UserProfileScreenProps): JSX.Element {
  const { t } = useUserT();
  const vm = useUserProfileViewModel({ handle });
  return (
    <>
      {/* One title a status: the title of the account's public page once the account is known. */}
      {vm.status === 'ready' ? (
        <UserDocumentTitle profile={vm.data.profile} />
      ) : (
        <head.Title>{t('common:documentTitle', { title: AT + handle })}</head.Title>
      )}
      <UserProfileScreenView vm={vm} />
    </>
  );
}
