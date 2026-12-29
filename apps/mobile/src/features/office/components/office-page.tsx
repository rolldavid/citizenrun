import { saysSeatsNotKnown, saysWhyUnnamed, sentOrNull } from '@citizenrun/shared';
import type { OfficeSectionAddress } from '@citizenrun/shared';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import type { LayoutChangeEvent, ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { OfficeActionCard } from '@/features/office/components/office-action-card';
import { OfficeBoard } from '@/features/office/components/office-board';
import { OfficeBudget } from '@/features/office/components/office-budget';
import { OfficeContactPoints } from '@/features/office/components/office-contact';
import { OfficeControls } from '@/features/office/components/office-controls';
import { OfficeDeal } from '@/features/office/components/office-deal';
import { OfficeEffort } from '@/features/office/components/office-effort';
import { OfficeElectoral } from '@/features/office/components/office-electoral';
import { OfficeFiling } from '@/features/office/components/office-filing';
import { OfficeFirstFacts, OfficeHero } from '@/features/office/components/office-hero';
import { OfficeHolders } from '@/features/office/components/office-holders';
import { OfficeLastBallot } from '@/features/office/components/office-last-ballot';
import { OfficeLinks } from '@/features/office/components/office-links';
import { OfficeLean } from '@/features/office/components/office-lean';
import { StillCollecting, hasGaps } from '@/features/office/components/office-missing';
import { OfficeNotices } from '@/features/office/components/office-notices';
import { NO_PANEL_OPEN } from '@/features/office/components/office-panels';
import type { OfficePanel, OfficePanels } from '@/features/office/components/office-panels';
import { OfficePastHolders } from '@/features/office/components/office-past-holders';
import { OfficePay } from '@/features/office/components/office-pay';
import { OfficePosts } from '@/features/office/components/office-posts';
import { OfficeResults } from '@/features/office/components/office-results';
import { OfficeRunning } from '@/features/office/components/office-running';
import { OfficeSheets } from '@/features/office/components/office-sheets';
import { OfficeSources } from '@/features/office/components/office-sources';
import { OfficeWin } from '@/features/office/components/office-win';
import { OFFICE_TEST_IDS } from '@/features/office/components/office-test-ids';
import { OfficeWhere } from '@/features/office/components/office-where';
import {
  presentActions,
  presentOfficialLinks,
  presentPageSources,
} from '@/features/office/components/present-office';
import type { OfficeBlockId } from '@/features/office/components/present-office';
import { presentContact } from '@/features/office/components/present-office-contact';
import { hasDeal, presentLean } from '@/features/office/components/present-office-scores';
import { PAGE_TOP, useOfficeFrame } from '@/features/office/components/use-office-frame';
import { useOfficeT } from '@/features/office/components/use-office-t';
import { useSectionLanding } from '@/features/office/components/use-section-landing';
import { completeOffice } from '@/features/office/view-models/office.build';
import type {
  OfficeAnswer,
  OfficeFactKey,
  OfficeLeadFact,
  OfficeSectionId,
  OfficeViewModel,
} from '@/features/office/view-models/office.types';
import { NudgeSlot } from '@/features/nudges';
import { RepostOverlay } from '@/features/post';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { SeatLine, useSeatOffer } from '@/features/share';
import { RaceMoneyBlock, RaceOutsideBlock, SeatMoneyBlock } from '@/features/track-record';
import { useOfficeNow } from '@/lib/filing-clock';
import { nextDayIn, useNow } from '@/lib/now';
import {
  raceCampaignsOf,
  raceOutsideOf,
  saysCampaignMoney,
  seatCampaignsOf,
} from '@/lib/view-models/listed-money';
import { ActionRow } from '@/ui/components/action-row';
import { Screen, useHeroTop, useScreenScrollProps } from '@/ui/components/screen';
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
// Who held it before belongs to who holds it now: a step under them and no section of its own.
const UNDER_HOLDERS: ViewStyle = { paddingTop: space.x3 };
// A section that takes focus from code is no control, so it draws no ring of its own; what is in it does.
const FOCUS_TARGET: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };
// The map of the place stands under the card and travels with it. The nudge that follows a follow
// comes last, so that nothing beside the page moves for it.
const UNDER_CARD: ViewStyle = { gap: space.x4 };
// On a phone and a tablet the same nudge is a row of its own a step over the bar of actions. The
// gap stands only between what is drawn, so the footer is the bar alone while there is no nudge.
const OVER_BAR: ViewStyle = { gap: space.x2 };
/** The fact of "Pay and time" that each of the first tiles says; the votes are not of it. */
const LEAD_FIELD: Readonly<Record<OfficeLeadFact, OfficeFactKey | ''>> = {
  pay: 'payAmountCents',
  hours: 'hoursPerWeek',
  term: 'termYears',
  votes: '',
};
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
};

/**
 * The page itself: one scroll area holding the blocks in their order, with the actions in a bar
 * under it, or on a card beside it when the window is wide, for a visitor as for anyone. The map of
 * the place stands under that card, and else over how the district votes. The blocks
 * tell one story: what the office is and what it could change, who holds it and who is running, what
 * it pays and asks, how to get on the ballot and win, then what is behind it. A fact is said once,
 * where it belongs, and what stands above leads there. A block whose facts nobody knows is not
 * drawn, and the last one names what is missing. The screen loads this
 * module on demand (D-1058). Block 1 is where a card's transition lands (MO-card-to-page): the
 * target stands still round the block, so the frame it reports is the hero's resting one while the
 * block enters inside it.
 */
function WholeOffice({ vm, heroKey, section, onBack }: OfficePageProps): JSX.Element {
  const { t, locale } = useOfficeT();
  const layout = useBreakpoint();
  // The days of proof are the office's own, so "today" ends when the office's day does (D-1140). With
  // no zone on file the page never says today.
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
  const win = useRef<ViewInstance>(null);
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

  // The panels of the effort section. The page holds which are open: the deal's sentence opens one
  // from elsewhere on the page.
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

  // The votes tile lands on the block that says what winning takes.
  const openWin = useCallback((): void => {
    if (win.current !== null) focusTarget(win.current);
    scrollToBlock('win');
  }, [scrollToBlock]);

  const { data, stale } = vm;
  const { office } = data;
  const { byId } = data.sections;
  /** A section is drawn where the page holds one of its facts. */
  const holds = (id: OfficeSectionId): boolean => byId[id].known.length > 0;
  // The way onto the ballot is said in Filing where that states the deadline.
  const filingSaid = byId.filing.known.includes('filingDeadline');
  const hasWin = byId.win.known.some((part) => part !== 'ballot' || !filingSaid);
  // While the last vote has no result, its ballot is the newest fact: it stands above older results.
  const hasLastBallot = sentOrNull(office.lastBallot) !== null;
  const race = raceOutsideOf(office);
  const campaigns = raceCampaignsOf(office);
  const seatMoney = seatCampaignsOf(office);
  // Where neither what was raised nor what others spent is known, one line says so for both.
  const outsideUnknown = race?.status === 'not_known';
  const nothingRaised = campaigns !== null && !saysCampaignMoney(campaigns);
  // Who has filed is looked for only once the filing window is known.
  const hasRunning = data.candidates.total > 0 || data.declaredRunners.total > 0 || filingSaid;
  const ended = sentOrNull(office.endedOn) !== null;
  // Who holds it is said where anybody is named, or why nobody is.
  const hasHolders =
    data.officeholders.length > 0 ||
    sentOrNull(office.incomingWinners) !== null ||
    saysWhyUnnamed(office) ||
    (!ended && ((sentOrNull(office.holdersNotKnown) ?? 0) > 0 || saysSeatsNotKnown(office)));
  const hasElectoral = data.depth.electoral !== null && !ended;
  // What the votes tile opens: how electoral votes are won, what winning takes, or how hard it is.
  const onOpenVotes = hasElectoral
    ? () => {
        scrollToBlock('electoral');
      }
    : hasWin
      ? openWin
      : holds('effort')
        ? () => {
            openPanel('ease');
          }
        : null;
  // A fact the first tiles say is not said again: the section stands where it has another.
  const saidFirst: readonly string[] = data.sections.lead.map((fact) => LEAD_FIELD[fact]);
  const hasPay =
    byId.pay.known.some((field) => !saidFirst.includes(field)) ||
    (sentOrNull(office.payYears)?.length ?? 0) > 0;
  const hasSources = data.fieldReport !== null || presentPageSources(office, t, ctx).length > 0;
  const block = { data, t, ctx };
  const lean = holds('lean') ? presentLean(office, t) : null;
  const frame = useOfficeFrame();
  const { wide, spare } = frame;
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
        <ActionRow {...presentActions(office, data.actions, t)} layout="sticky" sideRoom={spare} />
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
        <OfficeActionCard {...block} />
        <OfficeWhere data={data} t={t} headed={false} />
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
      <OfficeSheets vm={vm} t={t} ctx={ctx} onScrollToBlock={scrollToBlock}>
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
            <Block id="facts" enter={1} onPlace={place}>
              <OfficeFirstFacts {...block} onOpenVotes={onOpenVotes} />
            </Block>
            <Block id="notices" enter={2} onPlace={place}>
              <OfficeNotices {...block} />
            </Block>
            {hasHolders ? (
              <Block id="holders" enter={3} style={SECTION} onPlace={place}>
                <OfficeHolders {...block} />
              </Block>
            ) : null}
            {data.pastHolders.total > 0 ? (
              <Block
                id="past"
                enter={3}
                style={hasHolders ? UNDER_HOLDERS : SECTION}
                onPlace={place}
              >
                <OfficePastHolders {...block} />
              </Block>
            ) : null}
            {hasDeal(data, t) ? (
              <Block id="deal" enter={4} style={SECTION} onPlace={place}>
                <OfficeDeal {...block} onOpenPanel={openPanel} onOpenVotes={onOpenVotes} />
              </Block>
            ) : null}
            {hasRunning ? (
              <Block id="running" enter={5} style={SECTION} onPlace={place}>
                <OfficeRunning {...block} stale={stale} />
              </Block>
            ) : null}
            {campaigns === null ? null : (
              <Block id="campaigns" style={SECTION} onPlace={place}>
                <RaceMoneyBlock
                  race={campaigns}
                  holderIds={data.officeholders.map(({ holder }) => holder.person.id)}
                  severalSeats={office.seats > 1}
                  level={
                    office.level === 'federal' || office.level === 'state' ? office.level : 'local'
                  }
                  outsideUnknown={outsideUnknown}
                  ctx={ctx}
                  testID={OFFICE_TEST_IDS.raceMoney}
                />
              </Block>
            )}
            {race === null ||
            race.candidates.length === 0 ||
            (nothingRaised && outsideUnknown) ? null : (
              <Block id="outside" style={SECTION} onPlace={place}>
                <RaceOutsideBlock
                  race={race}
                  // The list stands above only where the page has it.
                  listedAbove={data.candidates.total > 0 ? data.candidates.total : null}
                  ctx={ctx}
                  testID={OFFICE_TEST_IDS.raceOutside}
                />
              </Block>
            )}
            {hasPay ? (
              <Block id="pay" style={SECTION} onPlace={place}>
                <OfficePay {...block} />
              </Block>
            ) : null}
            {holds('filing') ? (
              <Block id="filing" style={SECTION} onPlace={place}>
                <OfficeFiling {...block} />
              </Block>
            ) : null}
            {hasWin ? (
              <Block id="win" target={win} style={SECTION} onPlace={place}>
                <OfficeWin {...block} />
              </Block>
            ) : null}
            {seatMoney === null ? null : (
              <Block id="seatMoney" style={SECTION} onPlace={place}>
                <SeatMoneyBlock seat={seatMoney} ctx={ctx} testID={OFFICE_TEST_IDS.seatMoney} />
              </Block>
            )}
            {wide ? null : (
              <Block id="where" style={SECTION} onPlace={place}>
                <OfficeWhere data={data} t={t} headed={true} />
              </Block>
            )}
            {lean === null ? null : (
              <Block id="lean" style={SECTION} onPlace={place}>
                <OfficeLean lean={lean} t={t} />
              </Block>
            )}
            {hasLastBallot ? (
              <Block id="lastBallot" target={landing} style={SECTION} onPlace={place}>
                <OfficeLastBallot {...block} />
              </Block>
            ) : null}
            {holds('results') ? (
              <Block
                id="results"
                {...(hasLastBallot ? {} : { target: landing })}
                style={SECTION}
                onPlace={place}
              >
                <OfficeResults {...block} />
              </Block>
            ) : null}
            {hasElectoral ? (
              <Block
                id="electoral"
                {...(hasLastBallot || holds('results') ? {} : { target: landing })}
                style={SECTION}
                onPlace={place}
              >
                <OfficeElectoral {...block} />
              </Block>
            ) : null}
            {holds('effort') ? (
              <Block id="effort" style={SECTION} onPlace={place}>
                <OfficeEffort {...block} panels={panels} onTogglePanel={togglePanel} />
              </Block>
            ) : null}
            {holds('controls') ? (
              <Block id="controls" style={SECTION} onPlace={place}>
                <OfficeControls {...block} />
              </Block>
            ) : null}
            {holds('budget') ? (
              <Block id="budget" style={SECTION} onPlace={place}>
                <OfficeBudget {...block} />
              </Block>
            ) : null}
            {holds('board') ? (
              <Block id="board" style={SECTION} onPlace={place}>
                <OfficeBoard {...block} />
              </Block>
            ) : null}
            {data.contact === null ||
            (presentContact(data, t, ctx)?.rows.length ?? 0) === 0 ? null : (
              <Block id="contact" style={SECTION} onPlace={place}>
                <OfficeContactPoints {...block} contact={data.contact} />
              </Block>
            )}
            {presentOfficialLinks(office, t, ctx, data.contact !== null).length === 0 ? null : (
              <Block id="links" style={SECTION} onPlace={place}>
                <OfficeLinks {...block} />
              </Block>
            )}
            {hasSources ? (
              <Block id="sources" style={SECTION} onPlace={place}>
                <OfficeSources {...block} stale={stale} />
              </Block>
            ) : null}
            {data.posts === null || data.posts.items.length === 0 ? null : (
              <Block id="posts" style={SECTION} onPlace={place}>
                <OfficePosts posts={data.posts} t={t} />
              </Block>
            )}
            {hasGaps(data, t, ctx) ? (
              <Block id="still" style={SECTION} onPlace={place}>
                <StillCollecting {...block} />
              </Block>
            ) : null}
          </View>
        </PageScroll>
        <ShareMenu vm={data.shareMenu} anchor={shareAnchor} />
        <SafetyOverlays report={data.report} block={data.block} />
        {data.repostFlow === null ? null : <RepostOverlay flow={data.repostFlow} />}
      </OfficeSheets>
    </Screen>
  );
}
