import type { JSX } from 'react';
import { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { useFundingParts } from '@/features/profile/components/funding-parts';
import { MenuAnchor } from '@/features/profile/components/menu-anchor';
import { PostGrid } from '@/features/profile/components/post-grid';
import {
  presentPersonFacts,
  presentPersonHeader,
  presentPersonPartyProof,
  presentPersonSupport,
  presentSeat,
} from '@/features/profile/components/present-person';
import { useRecordParts } from '@/features/profile/components/record-parts';
import { PublicFooter } from '@/features/nudges';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { useNow } from '@/lib/now';
import { DEPTH_TEST_IDS } from '@/lib/view-models/depth';
import { EmptyState } from '@/ui/components/empty-state';
import { WordSpace } from '@/ui/components/fact-row';
import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { FieldProofSheet } from '@/ui/components/field-proof-sheet';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import { GroupCard } from '@/ui/components/group-card';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { Menu } from '@/ui/components/menu';
import { ProfileDetails } from '@/ui/components/profile-details';
import { ProfileHeader } from '@/ui/components/profile-header';
import { RowIcon } from '@/ui/components/row-icon';
import { Screen } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { presentItemMenu } from '@/ui/present/item-menu';
import type { FieldProofBind } from '@/ui/present/present-field-proof';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';
import { noSnippet } from '@/ui/web-attrs';

import { CandidacyTimeline } from './candidacy-timeline';
import { ClaimDialog } from './claim-dialog';
import { LinksSheet, useLinksSheet } from './links-sheet';
import { personActions } from './person-actions';
import { PersonNotices } from './person-notices';
import { PersonPositionsGroup } from './person-positions';
import { PersonSupportLinks } from './person-support';
import { PersonTags, PersonTagsLine, useTagsUnder } from './person-tags';
import { PERSON_TEST_IDS } from './person-test-ids';
import { PersonWhere } from './person-where';
import type { PersonFact, PresentCtx, PresentedSeat } from './present-person';
import { usePersonLocale, usePersonT } from './use-person-t';

type ReadyPerson = Extract<PersonViewModel, { status: 'ready' }>;

/** The row that leads to a person's Record where the section stands on its own screen. */
const RECORD_ENTRY_TEST_ID = 'person.record-entry';

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
// The box of the posts fills the screen under the bar: their grid scrolls the page.
const FILL: ViewStyle = { flex: 1, minHeight: 0 };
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

/**
 * The Facts group: the dated, sourced facts of a holder or a candidate as tiles, two to a row. A
 * tile with a footing is one target that opens it. Nothing is drawn for a person with no facts.
 */
function PersonFacts({
  facts,
  label,
  onOpen,
}: {
  facts: readonly PersonFact[];
  label: string;
  onOpen: (proof: FieldProofProps) => void;
}): JSX.Element | null {
  if (facts.length === 0) {
    return null;
  }
  return (
    <View style={SECTION} testID={DEPTH_TEST_IDS.personFacts}>
      <SectionHeader label={label} />
      <FactTiles>
        {facts.map(({ id, proof, ...tile }) => (
          <FactTile
            key={id}
            {...tile}
            proof={proof}
            {...(proof === null
              ? {}
              : {
                  onPress: () => {
                    onOpen(proof);
                  },
                })}
          />
        ))}
      </FactTiles>
    </View>
  );
}

/**
 * One office held, as a row card that opens the office. A term with its end is longer than a line
 * on a phone, so it wraps and is never cut, and a date that was worked out says so under it.
 */
function SeatRow({ seat, current }: { seat: PresentedSeat; current: boolean }): JSX.Element {
  const t = usePersonT();
  const { row, line, note } = seat;
  const leading = <RowIcon name={current ? 'pin' : 'clock'} />;
  if (line === null) {
    return <ListRow {...row} leading={leading} form="floating" />;
  }
  return (
    <RowNameContext.Provider
      value={
        note === null ? line : t('common:ui.factTile.withCaption', { name: line, caption: note })
      }
    >
      <ListRow
        {...row}
        subtitle={
          <>
            <WordSpace />
            <Text role="caption" tone="secondary">
              {row.subtitle}
            </Text>
            {note === null ? null : (
              <>
                <WordSpace />
                <Text role="caption" tone="secondary">
                  {note}
                </Text>
              </>
            )}
          </>
        }
        leading={leading}
        form="floating"
      />
    </RowNameContext.Provider>
  );
}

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
 * The page itself: the header every person gets with its actions and the campaign's own links,
 * what the page has to say under it, the facts of a holder or a candidate, where they stand on the
 * viewer's issues, the filing timeline, the offices held, each a way to its office, then the
 * Record and Funding, then the posts that tag the person. One sheet shows the
 * footing of whichever fact was pressed (D-943 item 5). The posts never hold the page back:
 * until their first page answers the page ends at Funding, and from then on their grid scrolls the
 * page. A visitor with no session on the web finds the public footer under the page at every
 * width. The screen loads this module on demand (D-1058).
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
  const layout = useBreakpoint();
  // The footing on show: the one sheet of the page, for the party's tags and for every tile.
  const [proof, setProof] = useState<FieldProofProps | null>(null);
  const bind = useMemo<FieldProofBind>(
    () => ({
      // A person's page has no report of one field: the sheet offers none.
      onReport: null,
      onClose: () => {
        setProof(null);
      },
    }),
    [],
  );
  const { tags, ...header } = presentPersonHeader(data, t);
  const partyProof = presentPersonPartyProof(data, t, ctx, bind);
  const facts = presentPersonFacts(data, t, ctx, bind, layout.breakpoint === 'compact');
  const support = presentPersonSupport(data, t, ctx);
  const tagsUnder = useTagsUnder(tags);
  const tagProps = {
    tags,
    onOpenParty:
      partyProof === null
        ? null
        : (): void => {
            setProof(partyProof);
          },
  };
  // A person is no account: the menu names none, so it never offers a block.
  const items = presentItemMenu(data.menu, t, { handle: null, deleteLabel: 'plain' });
  const page = (
    <>
      <GroupCard>
        <ProfileHeader
          {...header}
          tag={tags.length === 0 || tagsUnder ? null : <PersonTags {...tagProps} />}
          actions={[
            // The row under the header's words: tags too long for the name's line stand first
            // there, on a line of their own, then the actions.
            ...(tags.length > 0 && tagsUnder ? [<PersonTagsLine key="tags" {...tagProps} />] : []),
            ...personActions(data, t, {
              onClaim: claim === null ? nothing : claim.onOpen,
              onEditLinks: linksSheet.onOpen,
              stale,
            }),
          ]}
          testID={PERSON_TEST_IDS.header}
        />
        {/* The campaign's own pages stand under the header's words and its actions, so Follow
            keeps its place on every person's page. */}
        {support === null ? null : <PersonSupportLinks support={support} />}
      </GroupCard>
      <PersonNotices
        data={data}
        onTryPhotoAgain={owner === null ? nothing : owner.onChoosePhoto}
        t={t}
      />
      <PersonFacts facts={facts} label={t('profile:section.facts')} onOpen={setProof} />
      {/* Another person's page starts with every summary closed. */}
      <PersonPositionsGroup key={`positions:${person.id}`} data={data} t={t} ctx={ctx} />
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
              <SeatRow
                key={`${item.seat.office.id}-${String(index)}`}
                seat={presentSeat(item, data.depth.seats[index] ?? null, t, ctx)}
                current={item.seat.current}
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
        {...(data.publicPage === null
          ? {}
          : { footer: <PublicFooter chrome={data.publicPage} testID="public.footer" /> })}
        testID={PERSON_TEST_IDS.screen}
      >
        <MenuAnchor anchor={anchor} />
        {posts === null ? (
          <View style={PAGE}>{page}</View>
        ) : (
          // What people posted is theirs: search engines are told not to quote it (INV-19). The
          // grid scrolls the page, so the one view that holds the posts holds the page over them.
          <View style={FILL} testID={PERSON_TEST_IDS.posts} {...noSnippet()}>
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
          </View>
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
      <FieldProofSheet proof={proof} testID={DEPTH_TEST_IDS.fieldProofSheet} />
      <SafetyOverlays report={data.report} block={data.block} />
    </>
  );
}
