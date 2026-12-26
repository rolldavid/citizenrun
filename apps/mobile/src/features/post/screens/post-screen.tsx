import { assertNever } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { PostDocumentTitle } from '@/features/post/components/post-document-title';
import { PostLoading } from '@/features/post/components/post-loading';
import { PostWaitedContext } from '@/features/post/components/post-media-target';
import { PostOverPage } from '@/features/post/components/post-over-page';
import { usePostReady } from '@/features/post/components/post-ready-loader';
import type { PostReadyLoad } from '@/features/post/components/post-ready-loader';
import { POST_NAMESPACES, errorSentence, usePostT } from '@/features/post/components/use-post-t';
import { useTakeOver } from '@/features/post/components/use-take-over';
import type { PostViewModel } from '@/features/post/view-models/post.types';
import { usePostViewModel } from '@/features/post/view-models/use-post-view-model';
import { canGoBack, goBack } from '@/lib/navigation';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { KeptTextsContext, newKeptTexts } from '@/ui/components/kept-text';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { useFocusBackOnLeave } from '@/ui/focus-back';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';
import { HeroPage, heroKeyFor, useHeroBack } from '@/ui/transition';

const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };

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
function StateFrame({
  onBack,
  children,
}: {
  onBack: () => void;
  children: ReactNode;
}): JSX.Element {
  return (
    <Screen
      width="column"
      appBar={{ variant: 'screen', title: null, onBack }}
      testID={TEST_IDS.screen}
    >
      <View style={STATE}>{children}</View>
    </Screen>
  );
}

/**
 * The post as a page, in every state of its view-model: the page a photo of a grid grows into, and
 * the page that fades when there is nowhere for the photo to go back to (MO-grid-to-post).
 */
function PostPages({
  vm,
  heroKey,
  ready,
}: {
  vm: PostViewModel;
  heroKey: string | null;
  ready: PostReadyLoad;
}): JSX.Element {
  const { t } = usePostT();
  // One back for every state: the transition that opened the page runs first, then the page leaves.
  const back = useHeroBack(heroKey, leave) ?? leave;
  switch (vm.status) {
    case 'loading':
      return <PostLoading heroKey={heroKey} onBack={back} />;
    case 'error':
      if (vm.code === 'not_found') {
        return (
          <StateFrame onBack={back}>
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
        <StateFrame onBack={back}>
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
        <StateFrame onBack={back}>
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
        return <ready.parts.PostReady vm={vm} onBack={back} heroKey={heroKey} />;
      }
      // The post has answered before the code that draws it: the loading frame stays until it
      // arrives. When it cannot be fetched, the screen says so and offers another try.
      if (ready.failed) {
        return (
          <StateFrame onBack={back}>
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
      return <PostLoading heroKey={heroKey} onBack={back} />;
    default:
      return assertNever(vm);
  }
}

function PostStates({ vm, heroKey }: { vm: PostViewModel; heroKey: string | null }): JSX.Element {
  const layout = useBreakpoint();
  // What draws a loaded post arrives on demand, asked for while the post itself is on its way.
  const ready = usePostReady();
  // The server's #os-hero stays while the loading frame stands under it, and leaves in the commit
  // that first draws the post, or the sentence that says the post's code could not be fetched.
  useTakeOver(
    vm.status === 'ready' ? vm.data.publicPage : null,
    vm.status === 'ready' && (ready.parts !== null || ready.failed),
  );
  // At expanded a post pushed from another screen stands over that screen, in a dialog, from the
  // moment its route arrives: while it loads the router's own answer says so, as the view-model's
  // does once the post is known. A state with no post in it is a page.
  const overPage =
    layout.breakpoint === 'expanded' &&
    !ready.failed &&
    (vm.status === 'ready'
      ? vm.data.presentation === 'dialog'
      : vm.status === 'loading' && canGoBack());
  // Whether the loading box was drawn before the post: its media then takes the box's place.
  const waits =
    vm.status === 'loading' || (vm.status === 'ready' && ready.parts === null && !ready.failed);
  const [waited, setWaited] = useState(waits);
  if (waits && !waited) setWaited(true);
  const [keptText] = useState(newKeptTexts);
  return (
    <KeptTextsContext.Provider value={keptText}>
      <PostWaitedContext.Provider value={waited}>
        {overPage && (vm.status === 'ready' || vm.status === 'loading') ? (
          // No page round the dialog: its own fade is the rest of the post arriving.
          <PostOverPage vm={vm} heroKey={heroKey} parts={ready.parts} onLeave={leave} />
        ) : (
          <HeroPage heroKey={heroKey}>
            <PostPages vm={vm} heroKey={heroKey} ready={ready} />
          </HeroPage>
        )}
      </PostWaitedContext.Provider>
    </KeptTextsContext.Provider>
  );
}

/**
 * SCR-p-id: one post with its comments. A page with the post's card above its comments on a
 * phone and in the medium shell; two panes at expanded, in a dialog over the page it was opened
 * from or as a page of its own. Every state of the view-model is one visit of the screen, and one
 * page of a grid photo's transition (MO-grid-to-post). `id` is the route's own post; a view drawn
 * on no route of a post, as a fixture is, takes the post it shows.
 */
export function PostScreenView({ vm, id }: { vm: PostViewModel; id?: string }): JSX.Element {
  // Never the path in front: a page kept under another route would read that route's.
  const own =
    id !== undefined && id !== '' ? id : vm.status === 'ready' ? vm.data.entry.post.id : null;
  const heroKey = own === null ? null : heroKeyFor(`/p/${own}`, 'gridToPost');
  return (
    <ScreenVisit>
      <PostStates vm={vm} heroKey={heroKey} />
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
      <PostScreenView vm={vm} id={id} />
    </>
  );
}
