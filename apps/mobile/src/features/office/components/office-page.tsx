import { candidatesExpected, sentOrNull } from '@citizenrun/shared';
import type { OfficeSectionAddress } from '@citizenrun/shared';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import type { LayoutChangeEvent, ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { OfficeAbout, hasAbout } from '@/features/office/components/office-about';
import { OfficeActionCard } from '@/features/office/components/office-action-card';
import { OfficeDetailRow } from '@/features/office/components/office-detail';
import { officeParts } from '@/features/office/components/office-details';
import { OfficeHero } from '@/features/office/components/office-hero';
import { OfficeHolders, hasHolders } from '@/features/office/components/office-holders';
import { OfficeLastBallot } from '@/features/office/components/office-last-ballot';
import { OfficeNotices } from '@/features/office/components/office-notices';
import { OfficeNow } from '@/features/office/components/office-now';
import { OfficeRunning } from '@/features/office/components/office-running';
import { OFFICE_TEST_IDS } from '@/features/office/components/office-test-ids';
import { OfficeWhere } from '@/features/office/components/office-where';
import {
  discussSubjectOf,
  presentAbout,
  presentActions,
} from '@/features/office/components/present-office';
import type { OfficeBlockId, OfficeDetailId } from '@/features/office/components/present-office';
import { PAGE_TOP, useOfficeFrame } from '@/features/office/components/use-office-frame';
import { useOfficeT } from '@/features/office/components/use-office-t';
import {
  SECTION_BLOCKS,
  useSectionLanding,
} from '@/features/office/components/use-section-landing';
import { completeOffice } from '@/features/office/view-models/office.build';
import type { OfficeAnswer, OfficeViewModel } from '@/features/office/view-models/office.types';
import { NudgeSlot } from '@/features/nudges';
import { RepostOverlay } from '@/features/post';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { SeatLine, useSeatOffer } from '@/features/share';
import type { DiscussForm, DiscussSlot } from '@/lib/discuss-slot';
import { useOfficeNow } from '@/lib/filing-clock';
import { nextDayIn, useNow } from '@/lib/now';
import { ActionRow } from '@/ui/components/action-row';
import { Screen, useHeroTop, useScreenScrollProps } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { focusTarget } from '@/ui/focus';
import { useEntrance } from '@/ui/motion';
import type { ProofCtx } from '@/ui/present';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';
import { HeroTarget } from '@/ui/transition';

// The screen asks the loaded parts for it when a visitor presses an action.
export { presentSignUpSubject } from '@/features/office/components/present-office';

type ReadyOffice = Extract<OfficeViewModel, { status: 'ready' }>;
type AnsweredOffice = Extract<OfficeAnswer, { status: 'ready' }>;

const FILL: ViewStyle = { flex: 1 };
const CONTENT: ViewStyle = { paddingBottom: space.x12 };
const SECTION: ViewStyle = { paddingTop: space.x6 };
// A section that takes focus from code is no control, so it draws no ring of its own; what is in it does.
const FOCUS_TARGET: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };
// The map of the place stands under the card and travels with it. The nudge that follows a follow
// comes last, so that nothing beside the page moves for it.
const UNDER_CARD: ViewStyle = { gap: space.x4 };
// On a phone and a tablet the same nudge is a row of its own a step over the bar of actions. The
// gap stands only between what is drawn, so the footer is the bar alone while there is no nudge.
const OVER_BAR: ViewStyle = { gap: space.x2 };
/** The rail's place among the scroll area's children, for the child that stays in view. */
const RAIL_INDEX = [1];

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
      // The room over a block is nobody's: what the block above reaches into it, as the credits of the
      // map do, is still pressed there.
      pointerEvents="box-none"
      style={[style, enter === undefined ? null : entrance]}
      onLayout={(event: LayoutChangeEvent) => {
        onPlace(id, event.nativeEvent.layout.y);
      }}
    >
      {target === undefined ? (
        children
      ) : (
        <View ref={target} tabIndex={-1} style={FOCUS_TARGET}>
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
  /** The places of the children that stay at the top as the page scrolls; null for none. */
  pinned: number[] | null;
  /** The person moves the page themselves. */
  onTaken: () => void;
  children: ReactNode;
};

/** The page's scroll area. It tells the screen how far it has scrolled, for the hero at its top. */
function PageScroll({
  scrollRef,
  area,
  inside,
  pinned,
  onTaken,
  children,
}: PageScrollProps): JSX.Element {
  const told = useScreenScrollProps(scrollRef);
  // The web's page is moved with a wheel, the keys and its scrollbar too; a phone's hears none of these.
  const wheelKeysAndPointer = { onWheel: onTaken, onKeyDown: onTaken, onPointerDown: onTaken };
  return (
    <ScrollView
      ref={scrollRef}
      style={[FILL, area]}
      contentContainerStyle={[CONTENT, inside]}
      keyboardShouldPersistTaps="handled"
      {...(told ?? {})}
      onScrollBeginDrag={onTaken}
      onTouchStart={onTaken}
      {...wheelKeysAndPointer}
      {...(pinned === null ? {} : { stickyHeaderIndices: pinned })}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

/** The page of an answer, whose data is built here, or of data that is whole already, as a fixture's is. */
export function OfficePage({
  vm,
  ...page
}: Omit<OfficePageProps, 'vm'> & { vm: ReadyOffice | AnsweredOffice }): JSX.Element {
  const whole =
    'input' in vm.data ? { ...vm, data: completeOffice(vm.data) } : { ...vm, data: vm.data };
  return <WholeOffice vm={whole} {...page} />;
}

type OfficePageProps = {
  vm: ReadyOffice;
  /** The key the page shares with the cards that open it; null on no route of an office. */
  heroKey: string | null;
  /** The section the page opens at; null for its top. */
  section: OfficeSectionAddress | null;
  /** The way back of the bar on the hero. */
  onBack: () => void;
  /**
   * The way into the office's one conversation, beside Follow (D-1175), whoever holds its seats.
   * Left out, the page keeps no place for it.
   */
  discuss?: DiscussSlot | null;
};

/** The parts an address opens. */
function openedBy(section: OfficeSectionAddress | null): readonly OfficeBlockId[] {
  return section === null ? [] : SECTION_BLOCKS[section];
}

/**
 * The page itself: one scroll area holding the blocks in their order, with the actions in a bar
 * under it, or on a card beside it when the window is wide, for a visitor as for anyone. It answers
 * at a glance what the office is and where, who holds it, what comes next and what a person can do
 * (D-1175). Then in one sentence what the office does, with its pay and its term, who else holds it
 * and who is running; everything else stands behind its section link, and a part that has nothing to
 * show has none. A fact is said once, and nothing is said of how it was gathered or what is missing.
 * The screen loads this module on demand (D-1058). Block 1 is where a card's transition lands
 * (MO-card-to-page): the target stands still round the block, so the frame it reports is the hero's
 * resting one while the block enters inside it.
 */
function WholeOffice({
  vm,
  heroKey,
  section,
  onBack,
  discuss: slot = null,
}: OfficePageProps): JSX.Element {
  const { t, locale } = useOfficeT();
  const layout = useBreakpoint();
  // The dates are the office's own, so "today" ends when the office's day does (D-1140).
  const zone = vm.data.office.jurisdiction.timezone;
  const nextDay = useCallback(
    (from: Date): Date | null => (zone === null ? null : nextDayIn(zone, from)),
    [zone],
  );
  // What the page says of filing turns at its closing hour, and at each midnight there.
  useOfficeNow([vm.data.office]);
  const now = useNow(nextDay);
  const ctx = useMemo<ProofCtx>(() => ({ locale, now, zone }), [locale, now, zone]);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const shareAnchor = useRef<ViewInstance>(null);
  const tops = useRef(new Map<OfficeBlockId, number>());
  // Where the blocks after the hero start in the scroll area: each says where it stands among them.
  const columnsTop = useRef(0);
  const holdersTarget = useRef<ViewInstance>(null);
  // The section the page's address can name.
  const landing = useRef<ViewInstance>(null);

  const scrollToBlock = useCallback((id: OfficeBlockId): void => {
    const y = tops.current.get(id);
    if (y !== undefined) {
      // A cut: the page never glides to a section.
      scrollRef.current?.scrollTo({ x: 0, y: columnsTop.current + y, animated: false });
    }
  }, []);
  const land = useCallback(
    (id: OfficeBlockId, first: boolean): boolean => {
      if (!tops.current.has(id)) return false;
      if (first && landing.current !== null) focusTarget(landing.current);
      scrollToBlock(id);
      return true;
    },
    [scrollToBlock],
  );
  const { onPlaced, onTaken } = useSectionLanding(section, land);
  const place = useCallback(
    (id: OfficeBlockId, y: number): void => {
      tops.current.set(id, y);
      onPlaced();
    },
    [onPlaced],
  );
  const openHolders = useCallback((): void => {
    if (holdersTarget.current !== null) focusTarget(holdersTarget.current);
    scrollToBlock('holders');
  }, [scrollToBlock]);

  // The parts that are open: those the page's address names from the start, and what a person opens.
  const [opened, setOpened] = useState<{
    section: OfficeSectionAddress | null;
    ids: ReadonlySet<OfficeBlockId>;
  }>(() => ({ section, ids: new Set(openedBy(section)) }));
  if (opened.section !== section) {
    // The same page asked for by another address: its part opens with what is open already.
    setOpened({ section, ids: new Set([...opened.ids, ...openedBy(section)]) });
  }
  const toggle = useCallback((id: OfficeDetailId): void => {
    setOpened((before) => {
      const ids = new Set(before.ids);
      if (!ids.delete(id)) ids.add(id);
      return { ...before, ids };
    });
  }, []);

  const { data, stale } = vm;
  const { office } = data;
  const block = { data, t, ctx };
  const subject = discussSubjectOf(office, t);
  const discuss =
    slot === null ? null : (form: DiscussForm): JSX.Element => slot({ subject, ...form });
  const frame = useOfficeFrame();
  const { wide, spare } = frame;
  const about = presentAbout(office, t, ctx, data.depth);
  const parts = officeParts(block, wide);
  // While the last vote has no result, its ballot is the newest fact: it stands in the open.
  const hasLastBallot = sentOrNull(office.lastBallot) !== null;
  const landsOn = hasLastBallot
    ? 'lastBallot'
    : openedBy(section).find((id) => parts.some((part) => part.id === id));
  const hasRunning =
    data.candidates.total > 0 ||
    data.declaredRunners.total > 0 ||
    // The people who say they are running are not known before they are read.
    (!data.userContentPending && candidatesExpected(office, now));
  // The card stays beside the page as it scrolls, but not where the window is too low to hold it:
  // there it scrolls away with the hero, so its end can be reached.
  const [cardHeight, setCardHeight] = useState(0);
  const pinned = wide && cardHeight + 2 * PAGE_TOP <= layout.freeHeight;
  // The card never hangs past the page's end.
  const columns: ViewStyle = wide ? { ...frame.columns, minHeight: cardHeight } : frame.columns;
  // The nudge of a person who can follow. A visitor follows nothing before they have an account.
  // The page asks one thing: where the seat was offered to be shared, the app's own notice waits for
  // another page. The seat is offered only where somebody can still file for it, or will.
  const canRun =
    office.retiredAt === null && office.endedOn === null && office.filingStatus !== 'closed';
  const seat = useSeatOffer(office.id, canRun);
  const nudge =
    data.publicPage !== null || seat === 'empty' ? null : seat === 'line' ? (
      <SeatLine office={office} />
    ) : (
      <NudgeSlot slot="after_follow_office" eligible={true} />
    );
  // Under the page: the bar of actions, where no action card stands beside it. The nudge and the
  // buttons keep the content's place, and the bar runs edge to edge. It stands under the scroll
  // area, so nothing on the page moves when the nudge comes.
  const footer = wide ? null : (
    <View style={[OVER_BAR, { paddingHorizontal: layout.gutter }]}>
      {nudge}
      <View style={{ marginHorizontal: -(layout.gutter + spare) }}>
        <ActionRow
          {...presentActions(office, data.actions, t)}
          layout="sticky"
          sideRoom={spare}
          discuss={discuss}
        />
      </View>
    </View>
  );
  const hero = (
    <View key="hero" style={frame.hero} onLayout={frame.onHeroLayout}>
      <HeroTarget kind="cardToPage" heroKey={heroKey} ready={true} testID={OFFICE_TEST_IDS.hero}>
        <Block id="hero" enter={0} onPlace={place}>
          <OfficeHero {...block} onBack={onBack} />
          <ShareAnchor anchor={shareAnchor} />
        </Block>
      </HeroTarget>
    </View>
  );
  const rail = wide ? (
    <View key="rail" style={frame.rail}>
      <View
        style={[...frame.card, UNDER_CARD]}
        onLayout={(event: LayoutChangeEvent) => {
          setCardHeight(event.nativeEvent.layout.height);
        }}
      >
        <OfficeActionCard data={data} discuss={discuss} t={t} />
        <OfficeWhere data={data} t={t} />
        {nudge}
      </View>
    </View>
  ) : null;

  return (
    <Screen
      width={wide ? 'full' : 'page'}
      scroll={false}
      offline={stale}
      // The bar stands on the hero, whose title is the page's heading.
      appBar={null}
      {...(footer === null ? {} : { footer })}
      testID={OFFICE_TEST_IDS.screen}
    >
      <PageScroll
        scrollRef={scrollRef}
        area={frame.area}
        inside={frame.inside}
        pinned={pinned ? RAIL_INDEX : null}
        onTaken={onTaken}
      >
        {hero}
        {rail}
        <View
          key="columns"
          style={columns}
          onLayout={(event: LayoutChangeEvent) => {
            columnsTop.current = event.nativeEvent.layout.y;
            onPlaced();
          }}
        >
          <Block id="now" enter={1} onPlace={place}>
            <OfficeNow {...block} onOpenHolders={openHolders} />
          </Block>
          <Block id="notices" enter={2} onPlace={place}>
            <OfficeNotices {...block} />
          </Block>
          {hasAbout(about) ? (
            <Block id="about" enter={3} style={SECTION} onPlace={place}>
              <OfficeAbout about={about} t={t} />
            </Block>
          ) : null}
          {hasHolders(data, t) ? (
            <Block id="holders" target={holdersTarget} enter={4} style={SECTION} onPlace={place}>
              <OfficeHolders {...block} />
            </Block>
          ) : null}
          {hasRunning ? (
            <Block id="running" enter={5} style={SECTION} onPlace={place}>
              <OfficeRunning {...block} stale={stale} />
            </Block>
          ) : null}
          {hasLastBallot ? (
            <Block id="lastBallot" target={landing} style={SECTION} onPlace={place}>
              <OfficeLastBallot {...block} />
            </Block>
          ) : null}
          {parts.length === 0 ? null : (
            <Block id="more" style={SECTION} onPlace={place}>
              <SectionHeader label={t('office:section.more')} />
            </Block>
          )}
          {parts.map((part) => (
            <Block
              key={part.id}
              id={part.id}
              {...(part.id === landsOn ? { target: landing } : {})}
              onPlace={place}
            >
              <OfficeDetailRow
                id={part.id}
                title={part.title}
                line={part.line}
                open={opened.ids.has(part.id)}
                onToggle={toggle}
              >
                {part.draw}
              </OfficeDetailRow>
            </Block>
          ))}
        </View>
      </PageScroll>
      <ShareMenu vm={data.shareMenu} anchor={shareAnchor} />
      <SafetyOverlays report={data.report} block={data.block} />
      {data.repostFlow === null ? null : <RepostOverlay flow={data.repostFlow} />}
    </Screen>
  );
}
