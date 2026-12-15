import type { CardContext } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { LayoutChangeEvent, ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { OfficeActionCard } from '@/features/office/components/office-action-card';
import { OfficeBoard } from '@/features/office/components/office-board';
import { OfficeBudget } from '@/features/office/components/office-budget';
import { OfficeControls } from '@/features/office/components/office-controls';
import { OfficeDeal } from '@/features/office/components/office-deal';
import { OfficeEffort } from '@/features/office/components/office-effort';
import { OfficeFiling } from '@/features/office/components/office-filing';
import { OfficeHero } from '@/features/office/components/office-hero';
import { OfficeHolders } from '@/features/office/components/office-holders';
import { OfficeLean } from '@/features/office/components/office-lean';
import { OfficeLoading } from '@/features/office/components/office-loading';
import { OfficeNotices } from '@/features/office/components/office-notices';
import { NO_PANEL_OPEN } from '@/features/office/components/office-panels';
import type { OfficePanel, OfficePanels } from '@/features/office/components/office-panels';
import { OfficePay } from '@/features/office/components/office-pay';
import { OfficePosts } from '@/features/office/components/office-posts';
import { OfficeResults } from '@/features/office/components/office-results';
import { OfficeRunning } from '@/features/office/components/office-running';
import { OfficeSheets } from '@/features/office/components/office-sheets';
import { OfficeSources } from '@/features/office/components/office-sources';
import { OFFICE_TEST_IDS } from '@/features/office/components/office-test-ids';
import { OfficeWhere } from '@/features/office/components/office-where';
import { errorSentence, presentActions } from '@/features/office/components/present-office';
import type { OfficeBlockId } from '@/features/office/components/present-office';
import { presentLean } from '@/features/office/components/present-office-scores';
import type { OfficeViewModel } from '@/features/office/view-models/office.types';
import { useOfficeViewModel } from '@/features/office/view-models/use-office-view-model';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { goBack } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { head } from '@/platform/head';
import { ActionRow } from '@/ui/components/action-row';
import { Button } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen, ScreenVisit, useHeroTop, useScreenScrollProps } from '@/ui/components/screen';
import { focusTarget } from '@/ui/focus';
import { useEntrance } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

export type OfficeScreenProps = { slug: string };

type ReadyOffice = Extract<OfficeViewModel, { status: 'ready' }>;

const OFFICE_NAMESPACES = ['office', 'funding', 'common', 'errors', 'profile'] as const;

const FILL: ViewStyle = { flex: 1 };
const CONTENT: ViewStyle = { paddingBottom: space.x12 };
// The hero's tiles ride over its edge, so the hero is drawn over the block after it.
const HERO: ViewStyle = { zIndex: 1 };
const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
// The room above a block: the deal stands close under the hero, a section stands apart.
const UNDER_HERO: ViewStyle = { paddingTop: space.x3 };
const SHORTCUTS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  columnGap: space.x1,
  justifyContent: 'space-between',
  marginBottom: space.x4,
};
const SECTION: ViewStyle = { paddingTop: space.x8 };

/** Back from the office page: where the person came from, or Home on a direct load. */
function leave(): void {
  goBack('/');
}

/** The page's translate function as the presenters take it. */
function usePageT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(OFFICE_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}

/** A full-screen state of the page, under the app bar with no title: its sentence is the heading. */
function StateFrame({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Screen
      width="page"
      appBar={{ variant: 'screen', title: null, onBack: leave }}
      testID={OFFICE_TEST_IDS.screen}
    >
      <View style={STATE}>{children}</View>
    </Screen>
  );
}

type BlockProps = {
  id: OfficeBlockId;
  target?: RefObject<ViewInstance | null>;
  /** The block's place in the page's entrance; later blocks stand below the first screen and take none. */
  enter?: number;
  style?: ViewStyle;
  /** Tells the page where the block starts in its scroll area. */
  onPlace: (id: OfficeBlockId, y: number) => void;
  children: ReactNode;
};

/**
 * One block of the page, which reports where it starts so the page can move to it. The blocks of
 * the first screen rise in, one after another, the first time the page is shown (MO-entrance).
 */
function Block({ id, enter, style, onPlace, children, target }: BlockProps): JSX.Element {
  const entrance = useEntrance(enter ?? 0);
  return (
    <Animated.View
      style={[style, enter === undefined ? null : entrance]}
      onLayout={(event: LayoutChangeEvent) => {
        onPlace(id, event.nativeEvent.layout.y);
      }}
    >
      {target === undefined ? (
        children
      ) : (
        <View ref={target} tabIndex={-1}>
          {children}
        </View>
      )}
    </Animated.View>
  );
}

/**
 * Where the share action stands on the hero: the bar's action, a full target on the hero's gutter,
 * `space.x2` under the status bar (C-AppBar on a hero). The share menu hangs on this box. It draws
 * nothing and takes no press.
 */
function ShareAnchor({ anchor }: { anchor: RefObject<ViewInstance | null> }): JSX.Element {
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const hero = useHeroTop();
  // The hero keeps the top inset itself only where it reaches up under the status bar (C-Hero).
  const top = hero !== null && !hero.reaches ? 0 : insets.top;
  return (
    <View
      ref={anchor}
      // A phone keeps a view that draws nothing only when told to: the menu measures this one.
      collapsable={false}
      style={{
        position: 'absolute',
        top: top + space.x2,
        right: layout.gutter,
        width: size.target,
        height: size.target,
        pointerEvents: 'none',
      }}
    />
  );
}

type PageScrollProps = {
  scrollRef: RefObject<ScrollViewInstance | null>;
  area: ViewStyle;
  inside: ViewStyle;
  children: ReactNode;
};

/** The page's scroll area. It tells the screen how far it has scrolled, for the hero at its top. */
function PageScroll({ scrollRef, area, inside, children }: PageScrollProps): JSX.Element {
  const told = useScreenScrollProps();
  return (
    <ScrollView
      ref={scrollRef}
      style={[FILL, area]}
      contentContainerStyle={[CONTENT, inside]}
      keyboardShouldPersistTaps="handled"
      {...(told ?? {})}
    >
      {children}
    </ScrollView>
  );
}

/**
 * The page itself: one scroll area holding the blocks in their order, with the two actions in a
 * bar under it, or in a card beside it when the window is wide.
 */
function OfficePage({ vm }: { vm: ReadyOffice }): JSX.Element {
  const { t, locale } = usePageT();
  const layout = useBreakpoint();
  const now = useNow();
  const ctx = useMemo<CardContext>(() => ({ locale, now }), [locale, now]);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const shareAnchor = useRef<ViewInstance>(null);
  const tops = useRef(new Map<OfficeBlockId, number>());
  const controls = useRef<ViewInstance>(null);
  const holders = useRef<ViewInstance>(null);
  const filing = useRef<ViewInstance>(null);
  const shortcuts = [
    { id: 'controls', icon: 'layers', target: controls, label: t('office:jump.controls') },
    { id: 'holders', icon: 'people', target: holders, label: t('office:jump.holders') },
    { id: 'filing', icon: 'calendar', target: filing, label: t('office:jump.filing') },
  ] as const;

  const scrollToBlock = useCallback((id: OfficeBlockId): void => {
    const y = tops.current.get(id);
    if (y !== undefined) {
      // A cut: the page never glides to a section.
      scrollRef.current?.scrollTo({ x: 0, y, animated: false });
    }
  }, []);
  const place = useCallback((id: OfficeBlockId, y: number): void => {
    tops.current.set(id, y);
  }, []);

  // The panels of the effort section. The page holds which are open: the deal's sentences and the
  // action card's meters open one from elsewhere on the page.
  const [panels, setPanels] = useState<OfficePanels>(NO_PANEL_OPEN);
  const togglePanel = useCallback((panel: OfficePanel): void => {
    setPanels((open) => ({ ...open, [panel]: !open[panel] }));
  }, []);
  const openPanel = useCallback(
    (panel: OfficePanel): void => {
      setPanels((open) => (open[panel] ? open : { ...open, [panel]: true }));
      scrollToBlock('effort');
    },
    [scrollToBlock],
  );

  const { data, stale } = vm;
  const { office } = data;
  const block = { data, t, ctx };
  const lean = presentLean(office, t);
  const compact = layout.breakpoint === 'compact';
  // On a phone the scroll area leaves the frame's gutters, so the hero reaches both edges, and its
  // content takes them back. Beside the rail the column is centered and the scroll area runs to
  // both edges of the window, so the page scrolls from anywhere in it.
  const spare = compact
    ? 0
    : Math.max(0, (layout.mainWidth - (size.officeContent + layout.gutter * 2)) / 2);
  const area: ViewStyle = compact
    ? { marginHorizontal: -layout.gutter }
    : layout.showsRightColumn
      ? {}
      : { marginHorizontal: -spare };
  const inside: ViewStyle = compact
    ? { paddingHorizontal: layout.gutter }
    : layout.showsRightColumn
      ? {}
      : { paddingHorizontal: spare };
  const bleed: ViewStyle = compact ? { marginHorizontal: -layout.gutter } : {};

  return (
    <Screen
      width="page"
      scroll={false}
      offline={stale}
      // The bar stands on the hero, whose title is the page's heading.
      appBar={null}
      {...(layout.showsRightColumn
        ? { aside: <OfficeActionCard data={data} t={t} ctx={ctx} onOpenPanel={openPanel} /> }
        : {
            footer: <ActionRow {...presentActions(office, data.actions, t)} layout="sticky" />,
          })}
      testID={OFFICE_TEST_IDS.screen}
    >
      <OfficeSheets vm={vm} t={t} ctx={ctx} onScrollToBlock={scrollToBlock}>
        <PageScroll scrollRef={scrollRef} area={area} inside={inside}>
          <Block id="hero" enter={0} style={{ ...HERO, ...bleed }} onPlace={place}>
            <OfficeHero {...block} />
            <ShareAnchor anchor={shareAnchor} />
          </Block>
          <Block id="notices" enter={1} onPlace={place}>
            <OfficeNotices data={data} t={t} />
          </Block>
          <Block id="deal" enter={2} style={UNDER_HERO} onPlace={place}>
            <View style={SHORTCUTS}>
              {shortcuts.map(({ id, target, label, icon }) => (
                <Button
                  variant="quiet"
                  icon={icon}
                  size="sm"
                  key={id}
                  label={label}
                  onPress={() => {
                    if (target.current !== null) focusTarget(target.current);
                    scrollToBlock(id);
                  }}
                  testID={`${OFFICE_TEST_IDS.jump}-${id}`}
                />
              ))}
            </View>
            <OfficeDeal {...block} onOpenPanel={openPanel} />
          </Block>
          <Block id="where" enter={3} style={SECTION} onPlace={place}>
            <OfficeWhere data={data} t={t} />
          </Block>
          <Block id="pay" enter={4} style={SECTION} onPlace={place}>
            <OfficePay {...block} />
          </Block>
          <Block id="controls" target={controls} style={SECTION} onPlace={place}>
            <OfficeControls {...block} />
          </Block>
          <Block id="budget" style={SECTION} onPlace={place}>
            <OfficeBudget {...block} />
          </Block>
          <Block id="results" style={SECTION} onPlace={place}>
            <OfficeResults {...block} />
          </Block>
          {lean === null ? null : (
            <Block id="lean" style={SECTION} onPlace={place}>
              <OfficeLean lean={lean} t={t} />
            </Block>
          )}
          <Block id="holders" target={holders} style={SECTION} onPlace={place}>
            <OfficeHolders {...block} />
          </Block>
          {office.boardControl === null ? null : (
            <Block id="board" style={SECTION} onPlace={place}>
              <OfficeBoard data={data} t={t} />
            </Block>
          )}
          <Block id="filing" target={filing} style={SECTION} onPlace={place}>
            <OfficeFiling {...block} />
          </Block>
          <Block id="effort" style={SECTION} onPlace={place}>
            <OfficeEffort {...block} panels={panels} onTogglePanel={togglePanel} />
          </Block>
          <Block id="sources" style={SECTION} onPlace={place}>
            <OfficeSources {...block} stale={stale} />
          </Block>
          <Block id="running" style={SECTION} onPlace={place}>
            <OfficeRunning {...block} stale={stale} />
          </Block>
          {data.posts === null || data.posts.items.length === 0 ? null : (
            <Block id="posts" style={SECTION} onPlace={place}>
              <OfficePosts posts={data.posts} t={t} />
            </Block>
          )}
        </PageScroll>
        <ShareMenu vm={data.shareMenu} anchor={shareAnchor} />
        <SafetyOverlays report={data.report} block={data.block} />
      </OfficeSheets>
    </Screen>
  );
}

/** SCR-office-slug: the office page in every state of its view-model, all of them one visit. */
export function OfficeScreenView({ vm }: { vm: OfficeViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <OfficeStates vm={vm} />
    </ScreenVisit>
  );
}

function OfficeStates({ vm }: { vm: OfficeViewModel }): JSX.Element {
  const { t } = usePageT();
  switch (vm.status) {
    case 'loading':
      return <OfficeLoading />;
    case 'error':
      if (vm.code === 'not_found') {
        return (
          <StateFrame>
            <EmptyState
              kind="empty"
              art="chair"
              headingLevel={1}
              title={t('office:notFound.title')}
              action={{
                label: t('profile:empty.explore'),
                href: '/explore',
                variant: 'secondary',
                testID: OFFICE_TEST_IDS.notFoundAction,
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
              testID: `${OFFICE_TEST_IDS.screen}-retry`,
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
              testID: `${OFFICE_TEST_IDS.screen}-retry`,
            }}
          />
        </StateFrame>
      );
    case 'ready':
      return <OfficePage vm={vm} />;
    default:
      return assertNever(vm);
  }
}

export function OfficeScreen({ slug }: OfficeScreenProps): JSX.Element {
  const { t } = usePageT();
  const vm = useOfficeViewModel(slug);
  const title = vm.status === 'ready' ? vm.data.office.title : t('office:documentTitle');
  return (
    <>
      <head.Title>{t('common:documentTitle', { title })}</head.Title>
      <OfficeScreenView vm={vm} />
    </>
  );
}
