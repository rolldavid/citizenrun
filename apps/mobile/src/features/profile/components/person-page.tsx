import type { JSX } from 'react';
import { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { useFundingParts } from '@/features/profile/components/funding-parts';
import { MenuAnchor } from '@/features/profile/components/menu-anchor';
import { PostGrid } from '@/features/profile/components/post-grid';
import { presentPersonHeader, presentSeatRow } from '@/features/profile/components/present-person';
import { useRecordParts } from '@/features/profile/components/record-parts';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { useNow } from '@/lib/now';
import { EmptyState } from '@/ui/components/empty-state';
import { WordSpace } from '@/ui/components/fact-row';
import { GroupCard } from '@/ui/components/group-card';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { Menu } from '@/ui/components/menu';
import { ProfileDetails } from '@/ui/components/profile-details';
import { ProfileHeader } from '@/ui/components/profile-header';
import { RowIcon } from '@/ui/components/row-icon';
import { Screen } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { presentItemMenu } from '@/ui/present/item-menu';
import { space } from '@/ui/tokens';

import { CandidacyTimeline } from './candidacy-timeline';
import { ClaimDialog } from './claim-dialog';
import { LinksSheet, useLinksSheet } from './links-sheet';
import { personActions } from './person-actions';
import { PersonNotices } from './person-notices';
import { PERSON_TEST_IDS } from './person-test-ids';
import { PersonWhere } from './person-where';
import type { PresentCtx } from './present-person';
import { usePersonLocale, usePersonT } from './use-person-t';

type ReadyPerson = Extract<PersonViewModel, { status: 'ready' }>;

/** The row that leads to a person's Record where the section stands on its own screen. */
const RECORD_ENTRY_TEST_ID = 'person.record-entry';

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
// The page over the posts that tag the person: the grid's first cells stand a step under it.
const OVER_POSTS: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x2 };
const POSTS_HEAD: ViewStyle = { paddingBottom: space.x2 };
const SECTION: ViewStyle = { paddingTop: space.x4 };
const NONE: ViewStyle = { paddingVertical: space.x3 };

/** Stands where a handler is asked for and its control is not drawn. */
function nothing(): void {
  // No control calls it.
}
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

/**
 * The Record on the person's page, after the offices held and before Funding, each under its own
 * heading. Where the page asks for help for the person, the section stands on its own screen and
 * one row leads there; the row reads the same for every person, whatever their record holds.
 * Everywhere else the section stands here in full, in the form its own screen draws. Nothing is
 * drawn, and no room is kept, for a person with no Record to show. The block's code and words load
 * on demand: it is drawn once they have.
 */
function PersonRecord({ data }: { data: PersonReadyData }): JSX.Element | null {
  const t = usePersonT();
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
  const t = usePersonT();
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

/** A handle as it is written. */
const AT = '@';

/**
 * The page itself: the header every person gets with its actions, what the page has to say under
 * it, the filing timeline, the offices held, each a way to its office, then the Record and
 * Funding, then the posts that tag the person. The posts never hold the page back:
 * until their first page answers the page ends at Funding, and from then on their grid scrolls the
 * page. The screen loads this module on demand (D-1058).
 */
export function PersonPage({ vm, onBack }: { vm: ReadyPerson; onBack: () => void }): JSX.Element {
  const t = usePersonT();
  const locale = usePersonLocale();
  const now = useNow();
  const ctx = useMemo<PresentCtx>(() => ({ locale, now }), [locale, now]);
  const anchor = useRef<HostInstance>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const { data, stale } = vm;
  const { person, seats, posts, claim, owner } = data;
  const linksSheet = useLinksSheet(owner);
  const { tag, ...header } = presentPersonHeader(data, t);
  // A person is no account: the menu names none, so it never offers a block.
  const items = presentItemMenu(data.menu, t, { handle: null, deleteLabel: 'plain' });
  const page = (
    <>
      <GroupCard>
        <ProfileHeader
          {...header}
          tag={tag === null ? null : <Tag label={tag.label} variant={tag.variant} />}
          actions={personActions(data, t, {
            onClaim: claim === null ? nothing : claim.onOpen,
            onEditLinks: linksSheet.onOpen,
            stale,
          })}
          testID={PERSON_TEST_IDS.header}
        />
      </GroupCard>
      <PersonNotices
        data={data}
        onTryPhotoAgain={owner === null ? nothing : owner.onChoosePhoto}
        t={t}
      />
      <CandidacyTimeline data={data} t={t} ctx={ctx} />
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
          // The header's name is the page's heading where it stands over a handle; the bar then
          // shows the handle, as an account's page does.
          ...(header.handle === null
            ? { title: person.name }
            : {
                title: null,
                center: (
                  <Text role="meta" align="center" numberOfLines={1}>
                    {AT + header.handle}
                  </Text>
                ),
              }),
          onBack,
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
                    {person.claimed
                      ? t('profile:person.postsClaimed')
                      : t('profile:person.posts', { name: person.name })}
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
      {claim === null ? null : <ClaimDialog claim={claim} t={t} />}
      {owner === null ? null : (
        <LinksSheet owner={owner} person={person} state={linksSheet} t={t} />
      )}
      <SafetyOverlays report={data.report} block={data.block} />
    </>
  );
}
