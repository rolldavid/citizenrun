import { candidatesExpected, sentOrNull } from '@citizenrun/shared';
import type { OfficeSectionAddress } from '@citizenrun/shared';
import { presentAbout } from '@citizenrun/shared/pages/office-about';
import type { OfficeDetailId } from '@citizenrun/shared/pages/office-parts';
import { runnersAwaited } from '@citizenrun/shared/pages/office-running';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';

import { OfficeAbout, hasAbout } from '@/features/office/components/office-about';
import { OfficeActionCard } from '@/features/office/components/office-action-card';
import { OfficeDetailRow } from '@/features/office/components/office-detail';
import { officeParts } from '@/features/office/components/office-details';
import { OfficeHero } from '@/features/office/components/office-hero';
import { OfficeHolders, hasHolders } from '@/features/office/components/office-holders';
import { OfficeLastBallot } from '@/features/office/components/office-last-ballot';
import { OfficeNotices } from '@/features/office/components/office-notices';
import { OfficeNow } from '@/features/office/components/office-now';
import { partBodies } from '@/features/office/components/office-part-bodies-loader';
import { OfficeRunning } from '@/features/office/components/office-running';
import { OFFICE_TEST_IDS } from '@/features/office/components/office-test-ids';
import { OfficeWhere } from '@/features/office/components/office-where';
import { discussSubjectOf, presentActions } from '@/features/office/components/present-office';
import type { OfficeBlockId } from '@/features/office/components/present-office';
import { PAGE_TOP, useOfficeFrame } from '@/features/office/components/use-office-frame';
import { useOfficeT } from '@/features/office/components/use-office-t';
import {
  SECTION_BLOCKS,
  useSectionLanding,
} from '@/features/office/components/use-section-landing';
import { completeOffice } from '@/features/office/view-models/office.build';
import type { OfficeAnswer, OfficeViewModel } from '@/features/office/view-models/office.types';
import { LateNudgeSlot } from '@/features/nudges';
import { ShareMenu } from '@/features/safety';
import { SeatLine, useSeatOffer } from '@/features/share';
import type { DiscussForm, DiscussSlot } from '@/lib/discuss-slot';
import { useOfficeNow } from '@/lib/filing-clock';
import { nextDayIn, useNow } from '@/lib/now';
import { ActionRow } from '@/ui/components/action-row';
import { PageBlock as Block, PageScroll, ShareAnchor } from '@/ui/components/hero-page-scroll';
import { Screen } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { focusTarget } from '@/ui/focus';
import type { ProofCtx } from '@/ui/present';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';
import { HeroTarget } from '@/ui/transition';

// The screen asks the loaded parts for it when a visitor presses an action.
export { presentSignUpSubject } from '@/features/office/components/present-office';

type ReadyOffice = Extract<OfficeViewModel, { status: 'ready' }>;
type AnsweredOffice = Extract<OfficeAnswer, { status: 'ready' }>;

const SECTION: ViewStyle = { paddingTop: space.x6 };
// The map of the place stands under the card and travels with it. The nudge that follows a follow
// comes last, so that nothing beside the page moves for it.
const UNDER_CARD: ViewStyle = { gap: space.x4 };
// On a phone and a tablet the same nudge is a row of its own a step over the bar of actions. The
// gap stands only between what is drawn, so the footer is the bar alone while there is no nudge.
const OVER_BAR: ViewStyle = { gap: space.x2 };
/** The rail's place among the scroll area's children, for the child that stays in view. */
const RAIL_INDEX = [1];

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
  const { wide, spare, heroRef } = frame;
  const about = presentAbout(office, t, ctx, data.depth);
  const parts = officeParts(block, wide);
  partBodies.useAhead(parts.length > 0);
  // While the last vote has no result, its ballot is the newest fact: it stands in the open.
  const hasLastBallot = sentOrNull(office.lastBallot) !== null;
  const landsOn = hasLastBallot
    ? 'lastBallot'
    : openedBy(section).find((id) => parts.some((part) => part.id === id));
  const hasRunning =
    data.candidates.total > 0 ||
    data.declaredRunners.total > 0 ||
    // Those who say that they run are not read yet, and how many they are is known (D-1201).
    (data.userContentPending && runnersAwaited(office) > 0) ||
    candidatesExpected(office, now);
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
      <LateNudgeSlot slot="after_follow_office" eligible={true} />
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
    <View key="hero" ref={heroRef} style={frame.hero} onLayout={frame.onHeroLayout}>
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
              <OfficeRunning {...block} />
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
    </Screen>
  );
}
