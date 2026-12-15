import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { PersonWhere } from '../components/person-where';
import { useFundingParts } from '@/features/profile/components/funding-parts';
import { useRecordParts } from '@/features/profile/components/record-parts';
import { MenuAnchor } from '@/features/profile/components/menu-anchor';
import { PostGrid } from '@/features/profile/components/post-grid';
import {
  PERSON_TEST_IDS,
  errorSentence,
  presentPersonHeader,
  presentSeatRow,
} from '@/features/profile/components/present-person';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import { usePersonViewModel } from '@/features/profile/view-models/use-person-view-model';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { goBack } from '@/lib/navigation';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { WordSpace } from '@/ui/components/fact-row';
import { GroupCard } from '@/ui/components/group-card';
import { RowIcon } from '@/ui/components/row-icon';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { Menu } from '@/ui/components/menu';
import { Notice } from '@/ui/components/notice';
import { ProfileHeader } from '@/ui/components/profile-header';
import { ProfileDetails } from '@/ui/components/profile-details';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { presentItemMenu } from '@/ui/present/item-menu';
import { space } from '@/ui/tokens';

export type PersonScreenProps = { slug: string };

type ReadyPerson = Extract<PersonViewModel, { status: 'ready' }>;

const PERSON_NAMESPACES = [
  'profile',
  'explore',
  'funding',
  'record',
  'common',
  'errors',
  'post',
] as const;

/** The row that leads to a person's Record where the section stands on its own screen. */
const RECORD_ENTRY_TEST_ID = 'person.record-entry';

/** The seat rows the page shows while it loads. */
const LOADING_ROWS = 2;

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
// The page over the posts that tag the person: the grid's first cells stand a step under it.
const OVER_POSTS: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x2 };
const POSTS_HEAD: ViewStyle = { paddingBottom: space.x2 };
const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
const UNDER_HEADER: ViewStyle = { paddingTop: space.x4 };
const SECTION: ViewStyle = { paddingTop: space.x4 };
const NONE: ViewStyle = { paddingVertical: space.x3 };
// The offices held, each a row card.
const ROWS: ViewStyle = { gap: space.x2 };

/** The full explanation travels with each link, including on narrow screens at large text. */
function EvidenceEntry({
  title,
  subtitle,
  href,
  testID,
  icon,
}: {
  title: string;
  subtitle: string;
  href: string;
  testID: string;
  icon: 'layers' | 'coins';
}): JSX.Element {
  return (
    <RowNameContext.Provider value={`${title}. ${subtitle}`}>
      <ListRow
        leading={<RowIcon name={icon} />}
        title={title}
        subtitle={
          <>
            <WordSpace />
            <Text role="caption" tone="secondary">
              {subtitle}
            </Text>
          </>
        }
        trailing={{ kind: 'chevron' }}
        href={href}
        form="floating"
        testID={testID}
      />
    </RowNameContext.Provider>
  );
}
// The loading blocks stand where the header's photo, its lines and the seat rows will.
const LOADING_HEADER: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x4 };
const LOADING_LINES: ViewStyle = { flex: 1, minWidth: 0 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** Back from a person's page: where the viewer came from, or Home on a direct load. */
function leave(): void {
  goBack('/');
}

/** The page's translate function as the presenters take it. */
function usePageT(): TFunction {
  const { t } = useTranslation(PERSON_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return t as unknown as TFunction;
}

/** The page's frame under an app bar with no title: a loading page, or a full-screen state. */
function Frame({ testID, children }: { testID: string; children: ReactNode }): JSX.Element {
  return (
    <Screen
      width="profile"
      appBar={{ variant: 'screen', title: null, onBack: leave }}
      testID={testID}
    >
      {children}
    </Screen>
  );
}

/** A full-screen state of the page: its sentence is the heading. */
function StateFrame({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Frame testID={PERSON_TEST_IDS.screen}>
      <View style={STATE}>{children}</View>
    </Frame>
  );
}

/** The page while it loads: blocks in the shape of the header and of the offices held. */
function PersonLoading(): JSX.Element {
  return (
    <Frame testID={PERSON_TEST_IDS.loading}>
      <View style={PAGE}>
        <View style={LOADING_HEADER}>
          <Skeleton shape="circle" />
          <View {...QUIET} style={LOADING_LINES}>
            <Skeleton shape="line" lines={3} />
          </View>
        </View>
        <View {...QUIET} style={SECTION}>
          {Array.from({ length: LOADING_ROWS }, (_each, index) => (
            <Skeleton key={index} shape="row" />
          ))}
        </View>
      </View>
    </Frame>
  );
}

/**
 * The Record on the person's page, after the offices held and before Funding, each under its own
 * heading. Where the page asks for help for the person, the section stands on its own screen and
 * one row leads there; the row reads the same for every person, whatever their record holds.
 * Everywhere else the section stands here in full, in the form its own screen draws. Nothing is
 * drawn, and no room is kept, for a person with no Record to show. The block's code and words load
 * on demand: it is drawn once they have.
 */
function PersonRecord({ data }: { data: PersonReadyData }): JSX.Element | null {
  const t = usePageT();
  const { record, soliciting } = data;
  const parts = useRecordParts(record !== null);
  if (record === null || parts === null) {
    return null;
  }
  if (soliciting) {
    return (
      <View style={SECTION}>
        <EvidenceEntry
          icon="layers"
          title={t('record:ui.entry.title')}
          subtitle={t('record:ui.entry.subtitle')}
          href={record.href}
          testID={RECORD_ENTRY_TEST_ID}
        />
      </View>
    );
  }
  const { section } = record;
  if (section === null) {
    return null;
  }
  return (
    <View style={SECTION}>
      {'model' in section ? (
        <parts.RecordSectionBlock model={section.model} />
      ) : (
        <parts.RecordSectionForPerson person={section.person} />
      )}
    </View>
  );
}

/**
 * Funding on the person's page, after the offices held. Where the page asks for help for the
 * person, the section stands on its own screen and one row leads there; the row reads the same for
 * every person. Everywhere else the section stands here in full. Nothing is drawn, and no room is
 * kept, for a person with no Funding to show. The block's code and words load on demand: it is
 * drawn once they have.
 */
function PersonFunding({ data }: { data: PersonReadyData }): JSX.Element | null {
  const t = usePageT();
  const { funding, soliciting } = data;
  const parts = useFundingParts(funding !== null);
  if (funding === null || parts === null) {
    return null;
  }
  if (soliciting) {
    return (
      <View style={SECTION}>
        <EvidenceEntry
          icon="coins"
          title={t('funding:ui.entry.title')}
          subtitle={t('funding:ui.entry.subtitle')}
          href={funding.href}
          testID={PERSON_TEST_IDS.fundingEntry}
        />
      </View>
    );
  }
  const { section } = funding;
  if (section === null) {
    return null;
  }
  return (
    <View style={SECTION}>
      {'model' in section ? (
        <parts.FundingSectionBlock model={section.model} />
      ) : (
        <parts.FundingSectionForPerson personId={section.personId} />
      )}
    </View>
  );
}

/**
 * The page itself: the header every person gets, the offices held, each a way to its office, then
 * the Record and Funding, then the posts that tag the person. The posts never hold the page back:
 * until their first page answers the page ends at Funding, and from then on their grid scrolls the
 * page.
 */
function PersonPage({ vm }: { vm: ReadyPerson }): JSX.Element {
  const t = usePageT();
  const anchor = useRef<HostInstance>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const { data, stale } = vm;
  const { person, seats, posts } = data;
  // A person is no account: the menu names none, so it never offers a block.
  const items = presentItemMenu(data.menu, t, { handle: null, deleteLabel: 'plain' });
  const page = (
    <>
      <GroupCard>
        <ProfileHeader {...presentPersonHeader(data, t)} />
      </GroupCard>
      {person.retiredAt === null ? null : (
        <View style={UNDER_HEADER}>
          <Notice
            kind="warning"
            text={t('profile:person.retired')}
            testID={PERSON_TEST_IDS.retiredNotice}
          />
        </View>
      )}
      <View style={SECTION}>
        <SectionHeader label={t('profile:person.seats')} />
        {seats.length === 0 ? (
          <View style={NONE}>
            <Text role="body">{t('profile:person.noSeats')}</Text>
          </View>
        ) : (
          <View style={ROWS}>
            {seats.map((item, index) => (
              // A person may have held one office twice, so the place in the list is in the key.
              <ListRow
                key={`${item.seat.office.id}-${String(index)}`}
                {...presentSeatRow(item, t)}
                leading={<RowIcon name={item.seat.current ? 'pin' : 'clock'} />}
                form="floating"
              />
            ))}
          </View>
        )}
        <PersonWhere t={t} where={data.where} />
      </View>
      <ProfileDetails.Provider
        key={person.id}
        value={
          data.record?.section && data.funding?.section
            ? {
                record: {
                  open: t('profile:person.votesOpen'),
                  close: t('profile:person.votesClose'),
                },
                funding: {
                  open: t('profile:person.moneyOpen'),
                  close: t('profile:person.moneyClose'),
                },
              }
            : null
        }
      >
        <PersonRecord data={data} />
        <PersonFunding data={data} />
      </ProfileDetails.Provider>
    </>
  );
  return (
    <>
      <Screen
        width="profile"
        offline={stale}
        scroll={posts === null}
        appBar={{
          variant: 'screen',
          title: person.name,
          onBack: leave,
          action:
            items.length === 0
              ? null
              : {
                  icon: 'more',
                  label: t('common:ui.more'),
                  onPress: () => {
                    setMenuOpen(true);
                  },
                  testID: PERSON_TEST_IDS.more,
                },
        }}
        testID={PERSON_TEST_IDS.screen}
      >
        <MenuAnchor anchor={anchor} />
        {posts === null ? (
          <View style={PAGE}>{page}</View>
        ) : (
          <PostGrid
            posts={posts}
            top={
              <View style={OVER_POSTS}>
                {page}
                <View style={[SECTION, POSTS_HEAD]}>
                  {/* The sentence holds the person's name, so it runs past the four words a
                      section header takes: it is drawn as the same line of type. */}
                  <Text role="eyebrow" tone="brand" heading={2}>
                    {t('profile:person.posts', { name: person.name })}
                  </Text>
                </View>
              </View>
            }
            empty={<EmptyState art="none" title={t('profile:person.noPosts')} />}
            t={t}
            onRefresh={data.onRefresh}
            refreshing={vm.refreshing}
            restoreKey={`/c/${person.slug}#grid`}
            testID={PERSON_TEST_IDS.postGrid}
          />
        )}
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
      <SafetyOverlays report={data.report} block={data.block} />
    </>
  );
}

/** SCR-c-slug: a person's page in every state of its view-model, all of them one visit. */
export function PersonScreenView({ vm }: { vm: PersonViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <PersonStates vm={vm} />
    </ScreenVisit>
  );
}

function PersonStates({ vm }: { vm: PersonViewModel }): JSX.Element {
  const t = usePageT();
  switch (vm.status) {
    case 'loading':
      return <PersonLoading />;
    case 'error':
      if (vm.code === 'not_found') {
        return (
          <StateFrame>
            <EmptyState
              kind="empty"
              art="chair"
              headingLevel={1}
              title={t('profile:notFound.title')}
              action={{
                label: t('profile:notFound.home'),
                href: '/',
                testID: PERSON_TEST_IDS.notFoundAction,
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
              testID: PERSON_TEST_IDS.retry,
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
              testID: PERSON_TEST_IDS.retry,
            }}
          />
        </StateFrame>
      );
    case 'ready':
      return <PersonPage vm={vm} />;
    default:
      return assertNever(vm);
  }
}

export function PersonScreen({ slug }: PersonScreenProps): JSX.Element {
  const t = usePageT();
  const vm = usePersonViewModel(slug);
  const title = vm.status === 'ready' ? vm.data.person.name : t('profile:person.documentTitle');
  return (
    <>
      <head.Title>{t('common:documentTitle', { title })}</head.Title>
      <PersonScreenView vm={vm} />
    </>
  );
}
