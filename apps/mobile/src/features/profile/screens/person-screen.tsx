import { assertNever } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { HeaderLoading, QUIET_BLOCK } from '@/features/profile/components/header-loading';
import { PersonDocumentTitle } from '@/features/profile/components/person-document-title';
import { usePersonPage } from '@/features/profile/components/person-page-loader';
import { PERSON_TEST_IDS } from '@/features/profile/components/person-test-ids';
import { PostGridLoading } from '@/features/profile/components/post-grid-loading';
import { errorSentence, usePersonT } from '@/features/profile/components/use-person-t';
import { useTakeOver } from '@/features/profile/components/use-take-over';
import type { PersonViewModel } from '@/features/profile/view-models/person.types';
import { usePersonViewModel } from '@/features/profile/view-models/use-person-view-model';
import { goBack } from '@/lib/navigation';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

export type PersonScreenProps = { slug: string };

const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
// The loading blocks stand where the header and the first posts will.
const LOADING_ASIDE: ViewStyle = { gap: space.x3 };
const LOADING_TOP: ViewStyle = { paddingTop: space.x3 };
const LOADING_TOP_NO_BAR: ViewStyle = { paddingTop: space.x6 };
const LOADING_GRID: ViewStyle = { paddingTop: space.x8, paddingBottom: space.x12 };
const LOADING_GRID_UNDER_OFFICE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
const LOADING_NOTES: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
const LOADING_TABS: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x3 };
const LOADING_SOURCE: ViewStyle = { height: size.target, justifyContent: 'center' };
/** Back from a person's page: where the viewer came from, or Home on a direct load. */
function leave(): void {
  goBack('/');
}

/** The page's frame under an app bar with no title: a loading page, or a full-screen state. */
function Frame({ testID, children }: { testID: string; children: ReactNode }): JSX.Element {
  return (
    <Screen
      width="profile"
      appBar={{ variant: 'screen', title: null, onBack: leave }}
      testID={testID}
    >
      {children}
    </Screen>
  );
}

/** A full-screen state of the page: its sentence is the heading. */
function StateFrame({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Frame testID={PERSON_TEST_IDS.screen}>
      <View style={STATE}>{children}</View>
    </Frame>
  );
}

/**
 * What stands between the header and the posts where no column stands beside them: the notes, the
 * main action, the tabs, and the office with the line of its source.
 */
function OverPostsLoading(): JSX.Element {
  return (
    <View {...QUIET_BLOCK} testID={PERSON_TEST_IDS.loadingOverPosts}>
      <View style={LOADING_NOTES}>
        <Skeleton shape="line" lines={2} />
      </View>
      <Skeleton shape="block" height={size.button} />
      <View style={LOADING_TABS}>
        <Skeleton shape="block" height={size.target} />
      </View>
      <Skeleton shape="block" height={size.listRowMin} />
      <View style={LOADING_SOURCE}>
        <Skeleton shape="line" />
      </View>
    </View>
  );
}

/** The page while it loads: blocks in the shape of the header, then of the first posts. */
function PersonLoading(): JSX.Element {
  const layout = useBreakpoint();
  const compact = layout.breakpoint === 'compact';
  const expanded = layout.breakpoint === 'expanded';
  return (
    <Screen
      width="page"
      // From medium up the loaded page has no bar, and at expanded it has a column beside it, so
      // nothing moves when it arrives.
      appBar={compact ? { variant: 'screen', title: null, onBack: leave } : null}
      aside={
        <View {...QUIET_BLOCK} style={LOADING_ASIDE}>
          <Skeleton shape="block" height={size.listRowMin} />
          <Skeleton shape="block" height={size.mapCardWide + size.target} />
        </View>
      }
      testID={PERSON_TEST_IDS.loading}
    >
      <View style={compact ? LOADING_TOP : LOADING_TOP_NO_BAR}>
        <HeaderLoading avatar="candidate" />
        {expanded ? null : <OverPostsLoading />}
      </View>
      <View style={expanded ? LOADING_GRID : LOADING_GRID_UNDER_OFFICE}>
        <PostGridLoading quiet={true} testID={PERSON_TEST_IDS.postGrid} />
      </View>
    </Screen>
  );
}

/** SCR-c-slug: a person's page in every state of its view-model, all of them one visit. */
export function PersonScreenView({ vm }: { vm: PersonViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <PersonStates vm={vm} />
    </ScreenVisit>
  );
}

function PersonStates({ vm }: { vm: PersonViewModel }): JSX.Element {
  const t = usePersonT();
  // What draws a loaded person arrives on demand, asked for while the person is on the way.
  const page = usePersonPage();
  // The server's #os-hero stays while the loading blocks stand under it, and leaves in the commit
  // that first draws the person, or the sentence that says the page's code could not be fetched.
  useTakeOver(
    vm.status === 'ready' ? vm.data.publicPage : null,
    vm.status === 'ready' && (page.parts !== null || page.failed),
  );
  switch (vm.status) {
    case 'loading':
      return <PersonLoading />;
    case 'error':
      if (vm.code === 'not_found') {
        return (
          <StateFrame>
            <EmptyState
              kind="empty"
              art="chair"
              headingLevel={1}
              title={t('profile:notFound.title')}
              action={{
                label: t('profile:notFound.home'),
                href: '/',
                testID: PERSON_TEST_IDS.notFoundAction,
              }}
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
              testID: PERSON_TEST_IDS.retry,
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
              testID: PERSON_TEST_IDS.retry,
            }}
          />
        </StateFrame>
      );
    case 'ready':
      if (page.parts !== null) {
        return <page.parts.PersonPage vm={vm} onBack={leave} />;
      }
      // The person has answered before the code that draws the page: the loading blocks stay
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
                testID: PERSON_TEST_IDS.retry,
              }}
            />
          </StateFrame>
        );
      }
      return <PersonLoading />;
    default:
      return assertNever(vm);
  }
}

export function PersonScreen({ slug }: PersonScreenProps): JSX.Element {
  const t = usePersonT();
  const vm = usePersonViewModel(slug);
  return (
    <>
      {/* One title a status: the title of the person's public page once the person is known. */}
      {vm.status === 'ready' ? (
        <PersonDocumentTitle person={vm.data.person} />
      ) : (
        <head.Title>
          {t('common:documentTitle', { title: t('profile:person.documentTitle') })}
        </head.Title>
      )}
      <PersonScreenView vm={vm} />
    </>
  );
}
