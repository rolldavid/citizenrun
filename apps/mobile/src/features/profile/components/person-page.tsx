import { sentOrNull } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import type { HostInstance, LayoutChangeEvent, ScrollViewInstance, ViewStyle } from 'react-native';

import {
  discussSubjectOf,
  presentPersonDuty,
  presentPersonHeader,
  presentPersonSupport,
  presentPersonTop,
  presentWholePhoto,
} from '@/features/profile/components/present-person';
import { PERSON_SECTION_PARTS, mayHoldRecord } from '@/features/profile/view-models/person-parts';
import type { PersonPartId, PersonSection } from '@/features/profile/view-models/person-parts';
import type { PersonViewModel } from '@/features/profile/view-models/person.types';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import type { DiscussSlot } from '@/lib/discuss-slot';
import { nextDayIn, useNow } from '@/lib/now';
import { useShareOffer } from '@/lib/shares-open';
import { DetailLink, DetailRow } from '@/ui/components/detail-row';
import { PageBlock, PageScroll } from '@/ui/components/hero-page-scroll';
import { Menu } from '@/ui/components/menu';
import { Screen } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { presentItemMenu } from '@/ui/present/item-menu';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { PAGE_TOP, useHeroPage } from '@/ui/shells/use-hero-page';
import { space } from '@/ui/tokens';
import { useSectionLanding } from '@/ui/use-section-landing';

import { ClaimDialog } from './claim-dialog';
import { LinksSheet, useLinksSheet } from './links-sheet';
import { PersonActionBar, PersonActionCard } from './person-action-bar';
import { personActions } from './person-actions';
import { hasPersonAside, PersonAside } from './person-aside';
import { PersonHero } from './person-hero';
import { PersonNotices } from './person-notices';
import { PersonNow } from './person-now';
import { openedBy, personParts } from './person-parts';
import { PersonPhoto } from './person-photo';
import { RecordProbe } from './person-sections';
import { PERSON_TEST_IDS } from './person-test-ids';
import { hasWords, PersonWords } from './person-words';
import type { PresentCtx } from './present-person';
import { usePersonLocale, usePersonT } from './use-person-t';

// The title of a loaded person comes with what draws them, not with the route's first load (D-448).
export { PersonDocumentTitle } from './person-document-title';

type ReadyPerson = Extract<PersonViewModel, { status: 'ready' }>;
type BlockId = PersonPartId | 'hero' | 'now' | 'words' | 'photo' | 'notices' | 'more' | 'aside';

const SECTION: ViewStyle = { paddingTop: space.x6 };
// With no row over the hero's edge the words under it keep a step from it.
const UNDER_HERO: ViewStyle = { paddingTop: space.x4 };
const RAIL_STACK: ViewStyle = { gap: space.x4 };
/** The rail's place among the scroll area's children, for the child that stays in view. */
const RAIL_INDEX = [1];

/** Stands where a handler is asked for and its control is not drawn. */
function nothing(): void {
  // No control calls it.
}

export type PersonPageProps = {
  vm: ReadyPerson;
  onBack: () => void;
  /** The part the page's address opens; null for its top. */
  section?: PersonSection | null;
  /** The way into the person's discussion, beside Follow; null draws nothing and keeps no room. */
  discuss?: DiscussSlot | null;
};

/** Another person's page starts closed and at its top. */
export function PersonPage(props: PersonPageProps): JSX.Element {
  return <WholePerson key={props.vm.data.person.id} {...props} />;
}

/**
 * The page of a candidate or an officeholder, the sister of an office's: the name and the portrait on
 * the hero, over its edge the office they hold or run for and the one date that comes next, with Follow
 * and Discuss side by side in a bar under the page, or on a card beside it when the window is wide.
 * Everything else stands behind its row: votes, money, filings, the offices held, and where the office
 * is. A part with nothing in it has no row. The screen loads this module on demand (D-1058).
 */
function WholePerson({
  vm,
  onBack,
  section = null,
  discuss: slot = null,
}: PersonPageProps): JSX.Element {
  const t = usePersonT();
  const locale = usePersonLocale();
  const { data, stale } = vm;
  const { person, claim, owner } = data;
  // Whoever holds an office has their days of proof by its clock, so "today" ends when its day does
  // (D-1140). Without one, or with no zone on file for it, the page never says today.
  const seat = data.seats.find((each) => each.seat.current)?.seat;
  const zone = seat === undefined ? null : sentOrNull(seat.timezone);
  const nextDay = useCallback(
    (from: Date): Date | null => (zone === null ? null : nextDayIn(zone, from)),
    [zone],
  );
  const now = useNow(nextDay);
  const ctx = useMemo<PresentCtx>(() => ({ locale, now, zone }), [locale, now, zone]);
  const layout = useBreakpoint();
  const frame = useHeroPage();
  const { wide, spare } = frame;
  const anchor = useRef<HostInstance>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const linksSheet = useLinksSheet(owner);

  const scrollRef = useRef<ScrollViewInstance>(null);
  const tops = useRef(new Map<BlockId, number>());
  // Where the blocks after the hero start in the scroll area: each says where it stands among them.
  const columnsTop = useRef(0);
  const land = useCallback((id: PersonPartId): boolean => {
    const y = tops.current.get(id);
    if (y === undefined) return false;
    // A cut: the page never glides to a part.
    scrollRef.current?.scrollTo({ x: 0, y: columnsTop.current + y, animated: false });
    return true;
  }, []);
  const { onPlaced, onTaken } = useSectionLanding(section, PERSON_SECTION_PARTS, land);
  const place = useCallback(
    (id: BlockId, y: number): void => {
      tops.current.set(id, y);
      onPlaced();
    },
    [onPlaced],
  );

  // The parts that are open: the one the page's address names from the start, and what a person opens.
  // Opening and closing one leaves the address as it is, so Back leads where the reader came from.
  const [opened, setOpened] = useState<{
    section: PersonSection | null;
    ids: ReadonlySet<PersonPartId>;
  }>(() => ({ section, ids: new Set(openedBy(data, section)) }));
  if (opened.section !== section) {
    // The same page asked for by another address: its part opens with what is open already.
    setOpened({ section, ids: new Set([...opened.ids, ...openedBy(data, section)]) });
  }
  const toggle = (id: PersonPartId): void => {
    setOpened((before) => {
      const ids = new Set(before.ids);
      if (!ids.delete(id)) ids.add(id);
      return { ...before, ids };
    });
  };

  // An office that casts no votes: its holder's record has a row only once it is read and holds something.
  const [holdsRecord, setHoldsRecord] = useState(false);
  const onRecordFound = useCallback((): void => {
    setHoldsRecord(true);
  }, []);
  const parts = personParts({ data, section, holdsRecord, placeBeside: wide, t, ctx });
  const asksRecord =
    !holdsRecord && mayHoldRecord(data) && !parts.some(({ id }) => id === 'record');
  // Nothing of the app's own asks the reader to act beside open votes or money (D-948).
  const besideMoney = (['votes', 'record', 'money'] as const).some((id) => opened.ids.has(id));

  const header = presentPersonHeader(data, t);
  const { facts, lines, date } = presentPersonTop(data, t, ctx);
  // The next election is in the answer of the seat's own office, a moment later.
  const dateOnTheWay = date === null && data.seatPending && !stale;
  const support = presentPersonSupport(data, t);
  const { main, quiet } = personActions(data, t, {
    onEditLinks: linksSheet.onOpen,
    stale,
    besideMoney,
    discuss:
      slot?.({
        subject: discussSubjectOf(person, lines),
        look: 'button',
        size: 'md',
        fullWidth: true,
      }) ?? null,
    support,
  });
  const notes =
    owner?.photoPending === true
      ? [{ text: t('profile:own.photoPending'), testID: PERSON_TEST_IDS.photoPending }]
      : [];

  // A person is no account: the menu names none, so it never offers a block.
  // While sharing is open the page has the share icon in its own place, so the menu is without it.
  const sharesOpen = useShareOffer();
  const share = sharesOpen ? data.share : null;
  const items = presentItemMenu(share === null ? data.menu : { ...data.menu, onShare: null }, t, {
    handle: null,
    deleteLabel: 'plain',
  });

  const aside = hasPersonAside(data, support, besideMoney, wide) ? (
    <PersonAside
      data={data}
      support={support}
      column={wide}
      besideMoney={besideMoney}
      stale={stale}
      t={t}
      ctx={ctx}
    />
  ) : null;
  const photo = presentWholePhoto(person, t);

  // The card stays beside the page as it scrolls, but not where the window is too low to hold it.
  const [cardHeight, setCardHeight] = useState(0);
  const pinned = wide && cardHeight + 2 * PAGE_TOP <= layout.freeHeight;
  const columns: ViewStyle = wide ? { ...frame.columns, minHeight: cardHeight } : frame.columns;
  const actions = { actions: main, discusses: slot !== null, t };
  const footer =
    wide || main.length === 0 ? null : (
      <View style={{ marginHorizontal: -spare }}>
        <PersonActionBar {...actions} sideRoom={spare} />
      </View>
    );

  const hero = (
    <View key="hero" style={frame.hero} onLayout={frame.onHeroLayout}>
      <PageBlock id="hero" enter={0} onPlace={place}>
        <PersonHero
          image={header.image}
          name={header.name}
          facts={facts}
          appBar={{
            variant: 'screen',
            title: header.name,
            onBack,
            actionRef: anchor,
            lead:
              share === null
                ? null
                : {
                    icon: 'share',
                    label: t('common:ui.actions.share'),
                    onPress: share,
                    testID: PERSON_TEST_IDS.share,
                  },
            action:
              items.length === 0
                ? null
                : {
                    icon: 'more',
                    label: t('common:ui.more'),
                    onPress: () => {
                      setMenuOpen(true);
                    },
                    testID: PERSON_TEST_IDS.moreBar,
                  },
          }}
        />
      </PageBlock>
    </View>
  );
  const rail = wide ? (
    <View key="rail" style={frame.rail}>
      <View
        style={[...frame.card, RAIL_STACK]}
        onLayout={(event: LayoutChangeEvent) => {
          setCardHeight(event.nativeEvent.layout.height);
        }}
      >
        {main.length === 0 ? null : <PersonActionCard {...actions} />}
        {aside}
      </View>
    </View>
  ) : null;
  const hasNow = lines.length > 0 || date !== null;

  return (
    <Screen
      width={wide ? 'full' : 'page'}
      scroll={false}
      offline={stale}
      // The bar stands on the hero, whose title is the page's heading.
      appBar={null}
      {...(footer === null ? {} : { footer })}
      testID={PERSON_TEST_IDS.screen}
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
          style={hasNow ? columns : [columns, UNDER_HERO]}
          onLayout={(event: LayoutChangeEvent) => {
            columnsTop.current = event.nativeEvent.layout.y;
            onPlaced();
          }}
        >
          {hasNow ? (
            <PageBlock id="now" enter={1} onPlace={place}>
              <PersonNow
                lines={lines.map((line) => ({ line, duty: presentPersonDuty(data, line, t) }))}
                date={date}
                dateOnTheWay={dateOnTheWay}
              />
            </PageBlock>
          ) : null}
          {hasWords({ header, notes, quiet }) ? (
            <PageBlock id="words" enter={2} onPlace={place}>
              <PersonWords header={header} notes={notes} quiet={quiet} t={t} />
            </PageBlock>
          ) : null}
          {photo === null ? null : (
            <PageBlock id="photo" onPlace={place}>
              <PersonPhoto {...photo} />
            </PageBlock>
          )}
          <PageBlock id="notices" onPlace={place}>
            <PersonNotices
              data={data}
              onTryPhotoAgain={owner === null ? nothing : owner.onChoosePhoto}
              t={t}
            />
          </PageBlock>
          {parts.length === 0 ? null : (
            <PageBlock id="more" enter={3} style={SECTION} onPlace={place}>
              <SectionHeader label={t('profile:person.more')} />
            </PageBlock>
          )}
          {parts.map((part) => (
            <PageBlock key={part.id} id={part.id} onPlace={place}>
              {'href' in part ? (
                <DetailLink title={part.title} href={part.href} testID={part.testID} />
              ) : (
                <DetailRow
                  title={part.title}
                  // Open, the part says it itself.
                  line={opened.ids.has(part.id) ? null : part.line}
                  open={opened.ids.has(part.id)}
                  onToggle={() => {
                    toggle(part.id);
                  }}
                  testID={`${PERSON_TEST_IDS.part}-${part.id}`}
                >
                  {part.draw}
                </DetailRow>
              )}
            </PageBlock>
          ))}
          {wide || aside === null ? null : (
            <PageBlock id="aside" onPlace={place}>
              {aside}
            </PageBlock>
          )}
        </View>
      </PageScroll>
      {asksRecord ? <RecordProbe data={data} onFound={onRecordFound} /> : null}
      <Menu
        open={menuOpen}
        onClose={() => {
          setMenuOpen(false);
        }}
        anchor={anchor}
        items={items}
        label={t('common:ui.more')}
        testID={PERSON_TEST_IDS.menu}
      />
      <ShareMenu vm={data.shareMenu} anchor={anchor} />
      {claim === null ? null : <ClaimDialog claim={claim} t={t} />}
      {owner === null ? null : (
        <LinksSheet owner={owner} person={person} state={linksSheet} t={t} />
      )}
      <SafetyOverlays report={data.report} block={data.block} />
    </Screen>
  );
}
