import type { DistrictMapModel } from '@/lib/view-models/district-map';
import type { PersonDetail } from '@citizenrun/shared';

import type { FundingSectionModel } from '@/features/funding';
import type { RecordSectionModel, RecordSectionPerson } from '@/features/record';
import type {
  BlockFlow,
  Href,
  ItemMenu,
  Paged,
  ReportFlow,
  ShareMenuViewModel,
} from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { PostCell } from './user-profile.types';

/**
 * Block 5b's section as the page draws it inline: the person's own, which the funding feature reads
 * and draws once the page has loaded it, or a section given whole (the screen registry's states).
 */
export type PersonFundingSection = { personId: string } | { model: FundingSectionModel };

/**
 * Block 5a's section as the page draws it inline: the person's own, which the record feature reads
 * and draws once the page has loaded it, or a section given whole (the screen registry's states).
 */
export type PersonRecordSection = { person: RecordSectionPerson } | { model: RecordSectionModel };

export type PersonReadyData = {
  where:
    { status: 'loading' } | { status: 'ready'; officeTitle: string; map: DistrictMapModel } | null;

  person: PersonDetail;
  showParty: boolean; // the current office is partisan and the party is known
  onToggleFollow: (() => void) | null; // null until person follows exist
  links: {
    website: (() => void) | null;
    donate: (() => void) | null;
    volunteer: (() => void) | null;
  }; // links.openExternal; null when the URL is null
  seats: readonly { seat: PersonDetail['seats'][number]; officeHref: Href }[];
  soliciting: boolean; // showsSolicitingControl
  record: { href: Href; section: PersonRecordSection | null } | null; // null when person.record is null, or the person is retired, merged or roster-only; section is null when soliciting
  funding: { href: Href; section: PersonFundingSection | null } | null; // null when person.funding is null or the person is retired; section is null when soliciting
  posts: Paged<PostCell> | null; // E-PPL-02, the posts that tag the person; null while its first page loads or has failed
  share: (() => void) | null;
  shareMenu: ShareMenuViewModel; // SCR-c-slug: the share menu (PM-share)
  menu: ItemMenu; // Share; Report when signed in
  report: ReportFlow;
  block: BlockFlow; // a person is not a user until a claim: nothing offers it yet
  messageHref: Href | null; // null until PersonDetail carries claimedBy; then the claimed owner's '/messages/to-<id>' when they may be messaged
  onRefresh: () => void;
};

/** The keys the page's social layer fills in, beside the person builder's. */
export type PersonSocialKey =
  'posts' | 'share' | 'shareMenu' | 'menu' | 'report' | 'block' | 'messageHref';

export type PersonViewModel = ViewState<PersonReadyData>;
