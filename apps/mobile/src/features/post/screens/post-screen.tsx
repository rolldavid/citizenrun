import { assertNever } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { PostDocumentTitle } from '@/features/post/components/post-document-title';
import { usePostReady } from '@/features/post/components/post-ready-loader';
import { POST_NAMESPACES, errorSentence, usePostT } from '@/features/post/components/use-post-t';
import { useTakeOver } from '@/features/post/components/use-take-over';
import type { PostViewModel } from '@/features/post/view-models/post.types';
import { usePostViewModel } from '@/features/post/view-models/use-post-view-model';
import { goBack } from '@/lib/navigation';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { useFocusBackOnLeave } from '@/ui/focus-back';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

/** How many rows stand in for the comments while the post loads. */
const LOADING_ROWS = 3;

const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
const ROWS: ViewStyle = { paddingTop: space.x4 };

/** Out of a screen reader's way: every loading row after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

const TEST_IDS = {
  screen: 'post.screen',
  retry: 'post.retry',
  notFound: 'post.not-found',
} as const;

/** Back to where the post was opened from, or to Home when it was opened by its address. */
function leave(): void {
  goBack('/');
}

/**
 * A state that takes the whole screen, under the app bar with no title: its sentence is the
 * screen's heading.
 */
function StateFrame({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Screen
      width="column"
      appBar={{ variant: 'screen', title: null, onBack: leave }}
      testID={TEST_IDS.screen}
    >
      <View style={STATE}>{children}</View>
    </Screen>
  );
}

/** The frame with one card and three rows standing in for the post and its comments. */
function PostLoading(): JSX.Element {
  const { t } = usePostT();
  const layout = useBreakpoint();
  return (
    <Screen
      width="column"
      appBar={{ variant: 'screen', title: t('post:title'), onBack: leave }}
      testID={TEST_IDS.screen}
    >
      {/* The card stands where the post's own does: the feed gap inside each edge of a phone, and
          the width of the column from medium up. */}
      <View
        style={{
          marginHorizontal: (layout.breakpoint === 'compact' ? space.feedGap : 0) - layout.gutter,
        }}
      >
        <Skeleton shape="card" />
      </View>
      <View style={ROWS}>
        {Array.from({ length: LOADING_ROWS }, (_row, row) => (
          <View key={row} {...QUIET}>
            <Skeleton shape="row" />
          </View>
        ))}
      </View>
    </Screen>
  );
}

function PostStates({ vm }: { vm: PostViewModel }): JSX.Element {
  const { t } = usePostT();
  // What draws a loaded post arrives on demand, asked for while the post itself is on its way.
  const ready = usePostReady();
  // The server's #os-hero stays while the loading frame stands under it, and leaves in the commit
  // that first draws the post, or the sentence that says the post's code could not be fetched.
  useTakeOver(
    vm.status === 'ready' ? vm.data.publicPage : null,
    vm.status === 'ready' && (ready.parts !== null || ready.failed),
  );
  switch (vm.status) {
    case 'loading':
      return <PostLoading />;
    case 'error':
      if (vm.code === 'not_found') {
        return (
          <StateFrame>
            <EmptyState
              kind="empty"
              art="chair"
              headingLevel={1}
              title={t('post:notFound.title')}
              testID={TEST_IDS.notFound}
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
            action={{ label: t('common:ui.retry'), onPress: vm.onRetry, testID: TEST_IDS.retry }}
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
            action={{ label: t('common:ui.retry'), onPress: vm.onRetry, testID: TEST_IDS.retry }}
          />
        </StateFrame>
      );
    case 'ready':
      if (ready.parts !== null) {
        return <ready.parts.PostReady vm={vm} onBack={leave} />;
      }
      // The post has answered before the code that draws it: the loading frame stays until it
      // arrives. When it cannot be fetched, the screen says so and offers another try.
      if (ready.failed) {
        return (
          <StateFrame>
            <EmptyState
              kind="error"
              art="chair"
              headingLevel={1}
              title={t('common:states.errorTitle')}
              body={errorSentence(null, t)}
              action={{ label: t('common:ui.retry'), onPress: ready.retry, testID: TEST_IDS.retry }}
            />
          </StateFrame>
        );
      }
      return <PostLoading />;
    default:
      return assertNever(vm);
  }
}

/**
 * SCR-p-id: one post with its comments. A page with the post's card above its comments on a
 * phone and in the medium shell; two panes at expanded, in a dialog over the page it was opened
 * from or as a page of its own. Every state of the view-model is one visit of the screen.
 */
export function PostScreenView({ vm }: { vm: PostViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <PostStates vm={vm} />
    </ScreenVisit>
  );
}

export function PostScreen({ id }: { id: string }): JSX.Element {
  const { t } = useTranslation(POST_NAMESPACES);
  const vm = usePostViewModel({ id });
  // Closing the dialog, or going back from the page, gives the focus back to the cell or the link
  // the post was opened from.
  useFocusBackOnLeave();
  return (
    <>
      {/* One title a status: the title of the post's public page once the post is known. */}
      {vm.status === 'ready' ? (
        <PostDocumentTitle post={vm.data.entry.post} />
      ) : (
        <head.Title>{t('common:documentTitle', { title: t('post:title') })}</head.Title>
      )}
      <PostScreenView vm={vm} />
    </>
  );
}
