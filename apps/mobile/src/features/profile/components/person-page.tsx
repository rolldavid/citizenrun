import { sentOrNull } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { JSX, ReactElement, ReactNode } from 'react';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { useFundingParts } from '@/features/profile/components/funding-parts';
import { PostGrid } from '@/features/profile/components/post-grid';
import { PostGridLoading } from '@/features/profile/components/post-grid-loading';
import {
  presentPersonDuty,
  presentPersonHeader,
  presentPersonSupport,
  presentWholePhoto,
} from '@/features/profile/components/present-person';
import { useRecordParts } from '@/features/profile/components/record-parts';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import type { PostCell } from '@/features/profile/view-models/user-profile.types';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { TrackRecordBlock } from '@/features/track-record';
import { nextDayIn, useNow } from '@/lib/now';
import { useShareOffer } from '@/lib/shares-open';
import type { Paged } from '@/lib/view-models/common.types';
import { CandidateHeader } from '@/ui/components/candidate-header';
import { EmptyState } from '@/ui/components/empty-state';
import { ShareIconButton } from '@/ui/components/share-icon-button';
import { Menu } from '@/ui/components/menu';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { presentItemMenu } from '@/ui/present/item-menu';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';
import { noSnippet } from '@/ui/web-attrs';

import { ClaimDialog } from './claim-dialog';
import { LinksSheet, useLinksSheet } from './links-sheet';
import { MoreButton } from './more-button';
import { PersonAbout } from './person-about';
import { personActions } from './person-actions';
import { hasPersonAside, hasPersonColumn, PersonAside } from './person-aside';
import { PersonFilings } from './person-filings';
import { PersonLineText } from './person-line';
import { PersonNotices } from './person-notices';
import { PersonPhoto } from './person-photo';
import { PersonTabs } from './person-tabs';
import { PERSON_TEST_IDS } from './person-test-ids';
import type { PresentCtx } from './present-person';
import { usePersonTab } from './use-person-tab';
import { usePersonLocale, usePersonT } from './use-person-t';

type ReadyPerson = Extract<PersonViewModel, { status: 'ready' }>;

// On a phone the page starts under its bar; from medium up there is none, and it starts where the
// column beside it does.
const TOP: ViewStyle = { paddingTop: space.x3 };
const TOP_NO_BAR: ViewStyle = { paddingTop: space.x6 };
const END: ViewStyle = { paddingBottom: space.x12 };
// The box of the posts fills the screen: their grid scrolls the page.
const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const TRACK: ViewStyle = { marginTop: space.x4 };
const PAGE_BUTTONS: ViewStyle = { flexDirection: 'row', gap: space.x2 };
const WAITING_ROWS: ViewStyle = { gap: space.x2 };

/** A handle as it is written. */
const AT = '@';

/** Stands where a handler is asked for and its control is not drawn. */
function nothing(): void {
  // No control calls it.
}

/** Whether a section is drawn from what the page already holds, and so asks for nothing. */
function comesWithPage(section: object | null | undefined): boolean {
  return section != null && 'model' in section;
}

/** The posts until their first page answers: a grid that waits, and asks for nothing. */
const POSTS_WAITING: Paged<PostCell> = {
  items: [],
  status: 'loading',
  onEndReached: nothing,
  onRetryMore: nothing,
};
/** The posts when their first page failed: none to draw, and the way to try again in their place. */
const POSTS_FAILED: Paged<PostCell> = { ...POSTS_WAITING, status: 'end' };

/**
 * The way to the menu and the share icon beside it, on a page with no bar of its own. The icon comes
 * with the account's answer: it stands on the free side of the menu's button, which keeps its place.
 */
function PageButtons({
  share,
  more,
  atEnd,
  t,
}: {
  share: (() => void) | null;
  more: JSX.Element | null;
  /** The two end their line; else they follow the header's other buttons. */
  atEnd: boolean;
  t: TFunction;
}): JSX.Element {
  const icon =
    share === null ? null : (
      <ShareIconButton
        variant="framed"
        label={t('common:ui.actions.share')}
        onPress={share}
        testID={PERSON_TEST_IDS.share}
      />
    );
  return (
    <View style={PAGE_BUTTONS}>
      {atEnd ? icon : null}
      {more}
      {atEnd ? null : icon}
    </View>
  );
}

type SectionProps = {
  data: PersonReadyData;
  /** Called once the section has its answer: whether it came, or failed or is not sent. */
  onAnswered: (came: boolean) => void;
  /** Called once the section's code could not be loaded: nothing more comes by itself. */
  onStopped: () => void;
  t: TFunction;
};

/** The rows of a section whose code and words are on their way. */
function SectionLoading(): JSX.Element {
  return (
    <View style={WAITING_ROWS}>
      <Skeleton shape="row" />
      <Skeleton shape="row" />
    </View>
  );
}

/** The place of a section whose code could not be loaded, with the way to ask for it again. */
function SectionFailed({
  onRetry,
  onStopped,
  t,
}: Pick<SectionProps, 'onStopped' | 't'> & { onRetry: () => void }): JSX.Element {
  // In the same drawing as what stands under it.
  useLayoutEffect(() => {
    onStopped();
  }, [onStopped]);
  return (
    <EmptyState
      kind="error"
      art="none"
      title={t('common:states.errorTitle')}
      action={{
        label: t('common:ui.retry'),
        onPress: onRetry,
        testID: PERSON_TEST_IDS.sectionRetry,
      }}
    />
  );
}

/**
 * The Record in its tab, in the form its own screen draws. The tab stands only where the section
 * does: a page that asks for help for the person links to the section's own screen instead.
 */
function PersonRecord({ data, onAnswered, onStopped, t }: SectionProps): JSX.Element | null {
  const section = data.record?.section ?? null;
  const { parts, failed, retry } = useRecordParts(section !== null);
  if (section === null) {
    return null;
  }
  if (parts === null) {
    return failed ? (
      <SectionFailed onRetry={retry} onStopped={onStopped} t={t} />
    ) : (
      <SectionLoading />
    );
  }
  return 'model' in section ? (
    <parts.RecordSectionBlock model={section.model} />
  ) : (
    <parts.RecordSectionForPerson person={section.person} onAnswered={onAnswered} />
  );
}

/** Funding in its tab, by the same rule. */
function PersonFunding({ data, onAnswered, onStopped, t }: SectionProps): JSX.Element | null {
  const section = data.funding?.section ?? null;
  const { parts, failed, retry } = useFundingParts(section !== null);
  if (section === null) {
    return null;
  }
  if (parts === null) {
    return failed ? (
      <SectionFailed onRetry={retry} onStopped={onStopped} t={t} />
    ) : (
      <SectionLoading />
    );
  }
  return 'model' in section ? (
    <parts.FundingSectionBlock model={section.model} />
  ) : (
    <parts.FundingSectionForPerson personId={section.personId} onAnswered={onAnswered} />
  );
}

/**
 * The page of a candidate or an officeholder: the header every person gets, with the office held, the
 * race and the next date, and what the page has to say under it; the person's votes and money in two
 * figures where they are known; then its sections as tabs, open on the first that has something to
 * read. Posts are the ones that tag the person; Record and Funding stand in tabs where the page does
 * not ask for help for the person, and are links to their own screens where it does (D-948); Filings
 * holds the races, the offices held and the map of where the office is. At expanded that map stands in
 * a column beside every tab. The screen loads this module on demand (D-1058).
 */
export function PersonPage({
  vm,
  onBack,
  discuss = null,
}: {
  vm: ReadyPerson;
  onBack: () => void;
  /** The entry "Discuss", beside Follow; null draws nothing and keeps no room. */
  discuss?: ReactElement | null;
}): JSX.Element {
  const t = usePersonT();
  const locale = usePersonLocale();
  // Whoever holds an office has their days of proof by its clock, so "today" ends when its day does
  // (D-1140). Without one, or with no zone on file for it, the page never says today.
  const seat = vm.data.seats.find((each) => each.seat.current)?.seat;
  const zone = seat === undefined ? null : sentOrNull(seat.timezone);
  const nextDay = useCallback(
    (from: Date): Date | null => (zone === null ? null : nextDayIn(zone, from)),
    [zone],
  );
  const now = useNow(nextDay);
  const ctx = useMemo<PresentCtx>(() => ({ locale, now, zone }), [locale, now, zone]);
  const layout = useBreakpoint();
  const compact = layout.breakpoint === 'compact';
  const expanded = layout.breakpoint === 'expanded';
  const anchor = useRef<HostInstance>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const { data, stale } = vm;
  const { person, claim, owner } = data;
  const linksSheet = useLinksSheet(owner);

  const { tab, frame, opened, onChange, onNothing } = usePersonTab(data, stale);
  // Where the page opened on a section that is still on its way, what stands under it comes with it:
  // drawn at once it would be pushed down before the reader's eyes.
  const [answeredFor, setAnsweredFor] = useState<string | null>(null);
  const onStopped = useCallback(() => {
    setAnsweredFor(person.id);
  }, [person.id]);
  const settled = answeredFor === person.id;
  const onAnswered = useCallback(
    (came: boolean) => {
      // The first answer alone: a later one that fails moves nobody.
      if (settled) return;
      onStopped();
      if (!came) onNothing();
    },
    [settled, onStopped, onNothing],
  );
  const onItsWay =
    opened &&
    !settled &&
    ((tab === 'record' && !comesWithPage(data.record?.section)) ||
      (tab === 'funding' && !comesWithPage(data.funding?.section)));
  const besideMoney = frame === 'record' || frame === 'funding';
  const failed = data.posts === null && data.onRetryPosts !== null;
  const posts = data.posts ?? (failed ? POSTS_FAILED : POSTS_WAITING);

  const { lines, ...header } = presentPersonHeader(data, t, ctx);
  const support = presentPersonSupport(data, t);
  const { actions, quiet } = personActions(data, t, {
    onEditLinks: linksSheet.onOpen,
    stale,
    besideMoney,
    discuss,
    support,
  });

  // A person is no account: the menu names none, so it never offers a block.
  // While sharing is open the page has the share icon in its own place, so the menu is without it.
  const sharesOpen = useShareOffer();
  const share = sharesOpen ? data.share : null;
  const items = presentItemMenu(share === null ? data.menu : { ...data.menu, onShare: null }, t, {
    handle: null,
    deleteLabel: 'plain',
  });
  const openMenu = (): void => {
    setMenuOpen(true);
  };

  const column = expanded && hasPersonColumn(data, support);
  const aside = hasPersonAside(data, support, besideMoney, column) ? (
    <PersonAside
      data={data}
      support={support}
      column={column}
      besideMoney={besideMoney}
      stale={stale}
      t={t}
      ctx={ctx}
    />
  ) : null;
  const photo = presentWholePhoto(person, t);
  const top = (
    <View style={compact ? TOP : TOP_NO_BAR}>
      <CandidateHeader
        {...header}
        lines={lines.map((line) => (
          <PersonLineText key={line.id} line={line} duty={presentPersonDuty(data, line, t)} />
        ))}
        notes={
          owner?.photoPending === true
            ? [{ text: t('profile:own.photoPending'), testID: PERSON_TEST_IDS.photoPending }]
            : []
        }
        actions={actions}
        quiet={quiet}
        more={
          compact || (items.length === 0 && share === null) ? null : (
            <PageButtons
              share={share}
              atEnd={actions.length === 0 && quiet.length === 0}
              more={
                items.length === 0 ? null : (
                  <MoreButton
                    anchor={anchor}
                    onPress={openMenu}
                    t={t}
                    testID={PERSON_TEST_IDS.more}
                  />
                )
              }
              t={t}
            />
          )
        }
        testID={PERSON_TEST_IDS.header}
      />
      {photo === null ? null : <PersonPhoto {...photo} />}
      <PersonNotices
        data={data}
        onTryPhotoAgain={owner === null ? nothing : owner.onChoosePhoto}
        t={t}
      />
      <PersonAbout facts={data.facts} roles={data.roles} locale={locale} t={t} />
      {/* A page that asks for help for the person shows no amount: its links lead to the sections. */}
      {data.soliciting || (data.record === null && data.funding === null) ? null : (
        <View style={TRACK}>
          <TrackRecordBlock
            row={person}
            name={person.name}
            ctx={ctx}
            form="card"
            testID={PERSON_TEST_IDS.trackRecord}
          />
        </View>
      )}
      <PersonTabs data={data} active={tab} onChange={onChange} t={t} />
    </View>
  );

  // The page before its tab is known and the page of a section are one layout, so nothing over the
  // tabs is drawn again when the section comes. What stands under it comes with it.
  const under = (panel: ReactNode, end: ReactNode): JSX.Element => (
    <View style={END}>
      {top}
      {panel}
      {end}
    </View>
  );
  const section = (label: string, content: ReactNode): JSX.Element =>
    under(
      // Each section has a panel of its own: one that was kept would move as the section changes.
      <View key={label} role="tabpanel" aria-label={label}>
        {content}
      </View>,
      column || onItsWay ? null : aside,
    );
  const body = (): JSX.Element => {
    switch (tab) {
      case null:
        return under(<PostGridLoading testID={PERSON_TEST_IDS.postGrid} />, null);
      case 'record':
        return section(
          t('profile:person.tabRecord'),
          <PersonRecord data={data} onAnswered={onAnswered} onStopped={onStopped} t={t} />,
        );
      case 'funding':
        return section(
          t('profile:person.tabFunding'),
          <PersonFunding data={data} onAnswered={onAnswered} onStopped={onStopped} t={t} />,
        );
      case 'filings':
        return section(
          t('profile:person.tabFilings'),
          <PersonFilings data={data} placeBeside={column} t={t} ctx={ctx} />,
        );
      case 'posts': {
        return (
          // What people posted is theirs: search engines are told not to quote it (INV-19). The
          // grid scrolls the page, so the one view that holds the posts holds the page over them,
          // and says so only once there are posts in it.
          <View
            style={FILL}
            role="tabpanel"
            aria-label={t('profile:person.tabPosts')}
            testID={PERSON_TEST_IDS.posts}
            {...(data.posts === null ? {} : noSnippet())}
          >
            <PostGrid
              posts={posts}
              top={top}
              empty={
                failed ? (
                  <EmptyState
                    kind="error"
                    title={t('common:states.errorTitle')}
                    action={{
                      label: t('common:ui.retry'),
                      onPress: data.onRetryPosts ?? nothing,
                      testID: PERSON_TEST_IDS.postsRetry,
                    }}
                  />
                ) : (
                  <EmptyState title={t('profile:person.noPostsNamed', { name: person.name })} />
                )
              }
              end={column ? null : aside}
              t={t}
              onRefresh={data.onRefresh}
              refreshing={vm.refreshing}
              restoreKey={`/c/${person.slug}#grid`}
              testID={PERSON_TEST_IDS.postGrid}
            />
          </View>
        );
      }
    }
  };

  return (
    <>
      <Screen
        width="page"
        offline={stale}
        scroll={tab !== 'posts'}
        aside={column ? aside : null}
        appBar={
          compact
            ? {
                variant: 'screen',
                // The name is the page's heading, right under the bar.
                title: null,
                onBack,
                // A claimed page is its owner's account too; an unclaimed one is no account.
                ...(person.claimedBy === null
                  ? {}
                  : {
                      center: (
                        <Text role="meta" align="center" numberOfLines={1}>
                          {AT + person.claimedBy.handle}
                        </Text>
                      ),
                    }),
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
                        onPress: openMenu,
                        testID: PERSON_TEST_IDS.moreBar,
                      },
              }
            : null
        }
        testID={PERSON_TEST_IDS.screen}
      >
        {body()}
      </Screen>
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
    </>
  );
}
