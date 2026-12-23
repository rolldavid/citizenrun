import type { CardContext } from '@citizenrun/cards';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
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
import { OfficeElectoral } from '@/features/office/components/office-electoral';
import { OfficeFiling } from '@/features/office/components/office-filing';
import { OfficeHero } from '@/features/office/components/office-hero';
import { OfficeHolders } from '@/features/office/components/office-holders';
import { OfficeLean } from '@/features/office/components/office-lean';
import { OfficeNotices } from '@/features/office/components/office-notices';
import { NO_PANEL_OPEN } from '@/features/office/components/office-panels';
import type { OfficePanel, OfficePanels } from '@/features/office/components/office-panels';
import { OfficePay } from '@/features/office/components/office-pay';
import { OfficePosts } from '@/features/office/components/office-posts';
import { OfficeResults } from '@/features/office/components/office-results';
import { OfficeRunning } from '@/features/office/components/office-running';
import { OfficeSheets } from '@/features/office/components/office-sheets';
import { OfficeSources } from '@/features/office/components/office-sources';
import { OfficeWin } from '@/features/office/components/office-win';
import { OFFICE_TEST_IDS } from '@/features/office/components/office-test-ids';
import { OfficeWhere } from '@/features/office/components/office-where';
import { presentActions } from '@/features/office/components/present-office';
import type { OfficeBlockId } from '@/features/office/components/present-office';
import { presentLean } from '@/features/office/components/present-office-scores';
import { useOfficeT } from '@/features/office/components/use-office-t';
import type { OfficeViewModel } from '@/features/office/view-models/office.types';
import { NudgeSlot, PublicFooter } from '@/features/nudges';
import { RepostOverlay } from '@/features/post';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { useNow } from '@/lib/now';
import { ActionRow } from '@/ui/components/action-row';
import { Button } from '@/ui/components/button';
import { Screen, useHeroTop, useScreenScrollProps } from '@/ui/components/screen';
import { focusTarget } from '@/ui/focus';
import { useEntrance } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { rule, size, space } from '@/ui/tokens';
import { HeroTarget } from '@/ui/transition';

type ReadyOffice = Extract<OfficeViewModel, { status: 'ready' }>;

const FILL: ViewStyle = { flex: 1 };
// The room a focus ring takes outside its control. The scroll area cuts off what leaves it, so it
// reaches at least that far past its content at both sides, and the content keeps its place.
const RING_ROOM = rule.focus + rule.focusGap;
const CONTENT: ViewStyle = { paddingBottom: space.x12 };
// The hero's tiles ride over its edge, so the hero is drawn over the block after it.
const HERO: ViewStyle = { zIndex: 1 };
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
// The nudge that follows a follow is a row of its own a step over the bar of actions. The gap
// stands only between what is drawn, so the footer is the bar alone while there is no nudge.
const OVER_BAR: ViewStyle = { gap: space.x2 };
// Beside the page the same nudge stands under the action card and travels with it.
const UNDER_CARD: ViewStyle = { gap: space.x4 };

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
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

/**
 * The page itself: one scroll area holding the blocks in their order, with the actions in a bar
 * under it, or in a card beside it when the window is wide. A visitor with no session on the web
 * finds the public footer under the page at every width: it takes the bar's place, and stands
 * under the page beside the card. The screen loads this module on demand (D-1058). Block 1 is where
 * a card's transition lands (MO-card-to-page): the target stands still round the block, so the frame
 * it reports is the hero's resting one while the block enters inside it.
 */
export function OfficePage({
  vm,
  heroKey,
  onBack,
}: {
  vm: ReadyOffice;
  /** The key the page shares with the cards that open it; null on no route of an office. */
  heroKey: string | null;
  /** The way back of the bar on the hero. */
  onBack: () => void;
}): JSX.Element {
  const { t, locale } = useOfficeT();
  const layout = useBreakpoint();
  const now = useNow();
  const ctx = useMemo<CardContext>(() => ({ locale, now }), [locale, now]);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const shareAnchor = useRef<ViewInstance>(null);
  const tops = useRef(new Map<OfficeBlockId, number>());
  const controls = useRef<ViewInstance>(null);
  const holders = useRef<ViewInstance>(null);
  const filing = useRef<ViewInstance>(null);
  const win = useRef<ViewInstance>(null);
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

  // The deal's votes sentence lands on the block that says what winning takes.
  const openWin = useCallback((): void => {
    if (win.current !== null) focusTarget(win.current);
    scrollToBlock('win');
  }, [scrollToBlock]);

  const { data, stale } = vm;
  const { office } = data;
  // An office whose every part is switched off has no such block.
  const hasWin = data.win.parts.length > 0;
  const block = { data, t, ctx };
  const lean = presentLean(office, t);
  const compact = layout.breakpoint === 'compact';
  // On a phone the scroll area leaves the frame's gutters, so the hero reaches both edges, and its
  // content takes them back. Beside the rail the column is centered and the scroll area runs to
  // both edges of the window, so the page scrolls from anywhere in it. Beside the action card,
  // and in a window with nothing to spare, it reaches out by a focus ring's room and no more.
  const spare =
    compact || layout.showsRightColumn
      ? 0
      : Math.max(0, (layout.mainWidth - (size.officeContent + layout.gutter * 2)) / 2);
  const reach = compact ? layout.gutter : Math.max(RING_ROOM, spare);
  const area: ViewStyle = { marginHorizontal: -reach };
  const inside: ViewStyle = { paddingHorizontal: reach };
  const bleed: ViewStyle = compact ? { marginHorizontal: -layout.gutter } : {};
  // Under the page: the public footer for a visitor with no session on the web, at every width,
  // in the place of the bar of actions; else that bar, where no action card stands beside the page.
  let footer: JSX.Element | null = null;
  if (data.publicPage !== null) {
    footer = <PublicFooter chrome={data.publicPage} testID={OFFICE_TEST_IDS.publicFooter} />;
  } else if (!layout.showsRightColumn) {
    // The nudge keeps the gutter the bar's buttons keep, and the bar still runs edge to edge. It
    // stands in the footer, under the scroll area, so nothing on the page moves when it comes.
    footer = (
      <View style={[OVER_BAR, { paddingHorizontal: layout.gutter }]}>
        <NudgeSlot slot="after_follow_office" eligible={true} />
        <View style={{ marginHorizontal: -layout.gutter }}>
          <ActionRow {...presentActions(office, data.actions, t)} layout="sticky" />
        </View>
      </View>
    );
  }
  // Beside the page: the action card, and under it the nudge of a person who can follow. A visitor
  // with no session follows nothing, so no nudge can follow.
  let aside: JSX.Element | null = null;
  if (layout.showsRightColumn) {
    const card = <OfficeActionCard data={data} t={t} ctx={ctx} onOpenPanel={openPanel} />;
    aside =
      data.publicPage === null ? (
        <View style={UNDER_CARD}>
          {card}
          <NudgeSlot slot="after_follow_office" eligible={true} />
        </View>
      ) : (
        card
      );
  }

  return (
    <Screen
      width="page"
      scroll={false}
      offline={stale}
      // The bar stands on the hero, whose title is the page's heading.
      appBar={null}
      {...(aside === null ? {} : { aside })}
      {...(footer === null ? {} : { footer })}
      testID={OFFICE_TEST_IDS.screen}
    >
      <OfficeSheets vm={vm} t={t} ctx={ctx} onScrollToBlock={scrollToBlock}>
        <PageScroll scrollRef={scrollRef} area={area} inside={inside}>
          <View style={[HERO, bleed]}>
            <HeroTarget
              kind="cardToPage"
              heroKey={heroKey}
              ready={true}
              testID={OFFICE_TEST_IDS.hero}
            >
              <Block id="hero" enter={0} onPlace={place}>
                <OfficeHero {...block} onBack={onBack} />
                <ShareAnchor anchor={shareAnchor} />
              </Block>
            </HeroTarget>
          </View>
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
            <OfficeDeal {...block} onOpenPanel={openPanel} onOpenWin={hasWin ? openWin : null} />
          </Block>
          {data.depth.electoral === null ? null : (
            <Block id="electoral" style={SECTION} onPlace={place}>
              <OfficeElectoral {...block} />
            </Block>
          )}
          {hasWin ? (
            <Block id="win" target={win} enter={3} style={SECTION} onPlace={place}>
              <OfficeWin {...block} />
            </Block>
          ) : null}
          <Block id="where" enter={4} style={SECTION} onPlace={place}>
            <OfficeWhere data={data} t={t} />
          </Block>
          <Block id="pay" enter={5} style={SECTION} onPlace={place}>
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
              <OfficeBoard {...block} />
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
        {data.repostFlow === null ? null : <RepostOverlay flow={data.repostFlow} />}
      </OfficeSheets>
    </Screen>
  );
}
