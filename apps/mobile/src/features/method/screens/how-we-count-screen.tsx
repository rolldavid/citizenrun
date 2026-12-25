import { assertNever, methodPageMeta } from '@citizenrun/shared';
import { useRef } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import type { ScrollViewInstance, ViewStyle } from 'react-native';

import { drawnState } from '@/lib/on-demand';
import { head } from '@/platform/head';
import { Screen, useScreenScrollProps } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { useMethodPage } from '../components/method-page-loader';
import { useMethodWords } from '../components/method-words';
import { PageFailed, PageNotFound, PageOffline, QUIET, leave } from '../components/page-states';
import type { HowWeCountViewModel } from '../view-models/how-we-count.types';
import { METHOD_TEST_IDS } from '../view-models/test-ids';
import { useHowWeCountViewModel } from '../view-models/use-how-we-count-view-model';

const SCREEN_TEST_ID = METHOD_TEST_IDS.screen;

/** The lines that stand for the contents list while the page loads, and the sections under them. */
const LOADING_CONTENTS_LINES = 5;
const LOADING_SECTIONS = 2;

const FILL: ViewStyle = { flex: 1 };
const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
const LOADING_SECTION: ViewStyle = { marginTop: space.x8 };

/** The page while it loads: lines in the place of the contents list and of two sections. */
function MethodLoading(): JSX.Element {
  return (
    <View style={PAGE}>
      <Skeleton shape="line" lines={LOADING_CONTENTS_LINES} />
      <View {...QUIET}>
        {Array.from({ length: LOADING_SECTIONS }, (_each, index) => (
          <View key={index} style={LOADING_SECTION}>
            <Skeleton shape="line" lines={3} />
          </View>
        ))}
      </View>
    </View>
  );
}

type PageScrollProps = {
  scrollRef: RefObject<ScrollViewInstance | null>;
  children: ReactNode;
};

/**
 * The page's own scroll area, which the page moves to a section. It reaches both edges of the room
 * beside the rail, so the page scrolls from anywhere in it, and its content keeps the column.
 */
function PageScroll({ scrollRef, children }: PageScrollProps): JSX.Element {
  const layout = useBreakpoint();
  const told = useScreenScrollProps(scrollRef);
  const side = layout.gutter + Math.max(0, (layout.mainWidth - size.longForm) / 2);
  return (
    <ScrollView
      ref={scrollRef}
      style={[FILL, { marginHorizontal: -side }]}
      contentContainerStyle={{ paddingHorizontal: side }}
      keyboardShouldPersistTaps="handled"
      testID={`${SCREEN_TEST_ID}-scroll`}
      {...(told ?? {})}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

/**
 * SCR-how-we-count: the published rule as a long-form page, in every state of its view-model. The
 * bar and its title stay through all of them; the ready page scrolls in its own area.
 */
export function HowWeCountScreenView({ vm }: { vm: HowWeCountViewModel }): JSX.Element {
  const { t } = useMethodWords();
  const scrollRef = useRef<ScrollViewInstance>(null);

  // What draws the page arrives on demand: the loading lines keep its place until then.
  const shown = drawnState(vm, useMethodPage());

  const bodyOf = (): ReactNode => {
    switch (shown.status) {
      case 'loading':
        return <MethodLoading />;
      case 'notFound':
        return (
          <PageNotFound
            testID={METHOD_TEST_IDS.notFound}
            actionTestID={`${METHOD_TEST_IDS.notFound}-action`}
          />
        );
      case 'error':
        return (
          <PageFailed
            code={shown.code}
            onRetry={shown.onRetry}
            retryTestID={`${SCREEN_TEST_ID}-retry`}
          />
        );
      case 'offline':
        return <PageOffline onRetry={shown.onRetry} retryTestID={`${SCREEN_TEST_ID}-retry`} />;
      case 'ready':
        return (
          <PageScroll scrollRef={scrollRef}>
            <shown.parts.MethodPage vm={shown.vm} scrollRef={scrollRef} />
          </PageScroll>
        );
      default:
        return assertNever(shown);
    }
  };

  const ready = shown.status === 'ready' ? shown.vm : null;
  return (
    <Screen
      width="longForm"
      // The ready page scrolls in its own area; every other state in the screen's.
      scroll={ready === null}
      offline={ready !== null && ready.stale}
      appBar={{ variant: 'screen', title: t('method:title'), onBack: leave }}
      testID={SCREEN_TEST_ID}
    >
      {bodyOf()}
    </Screen>
  );
}

export function HowWeCountScreen(): JSX.Element {
  const { plain } = useMethodWords();
  const vm = useHowWeCountViewModel();
  // The title's address is no part of it.
  const { title } = methodPageMeta({ page: 'how_we_count', path: '/how-we-count' }, plain, '');
  return (
    <>
      <head.Title>{title}</head.Title>
      <HowWeCountScreenView vm={vm} />
    </>
  );
}
