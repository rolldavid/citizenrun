import type { DistrictMapModel } from '@/lib/view-models/district-map';
import type { PersonDepth } from '@/lib/view-models/depth.types';
import type { FactLine, PersonRoleLine } from '@/lib/view-models/over-time.types';
import type { PositionView, SupportLinks } from '@/lib/view-models/win.types';
import type { ErrorCode, PersonDetail } from '@citizenrun/shared';

import type { FundingSectionModel } from '@/features/funding';
import type { PublicPageChrome } from '@/features/nudges';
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

// SCR-c-slug
export type PersonPhotoFailure =
  | 'photos_blocked' // PickOutcome 'denied' with state 'blocked'
  | 'unsupported_format'
  | 'photo_too_large'
  | 'prepare_failed' // PrepareOutcome 'rejected' and 'failed'
  | 'upload_failed' // SendOutcome 'refused' or 'failed', or 'expired' twice
  | 'rate_limited' // E-UPL-01 429
  | 'generic'; // any other refusal of E-UPL-01 or E-PPL-07

// SCR-c-slug
export type PersonPhotoUpload =
  | { status: 'idle' }
  | { status: 'uploading'; sentBytes: number; totalBytes: number }
  | { status: 'failed'; failure: PersonPhotoFailure };

/** "Is this you?" (D-798): the claim control, its dialog and its stage. */
export type PersonClaim = {
  status: 'none' | 'pending' | 'approved' | 'rejected' | 'revoked'; // person.viewer.claimStatus
  dialog: 'closed' | 'form' | 'sent'; // the claim dialog and its stage
  website: string; // the website field's first value: person.website, else ''
  pending: { code: string; senderEmail: string; sendTo: string } | null; // E-PPL-05's 201 answer, else person.viewer.pendingClaim
  sending: boolean;
  errorCode: ErrorCode | null;
  fieldError: 'website' | 'senderEmail' | null; // the field errorCode is drawn on; null draws it as the dialog's notice
  onOpen: () => void; // dialog 'form'; with no session, sign-in with next=/c/<slug>
  onClaim: (input: { website: string; senderEmail: string }) => void; // the client checks, then E-PPL-05
  onClose: () => void; // dialog 'closed'; nothing while sending
};

/** "I'll help" (E-HELP-01, E-HELP-02). */
export type PersonHelp = {
  offered: boolean;
  sending: boolean;
  errorCode: ErrorCode | null; // SCR-c-slug: E-HELP-01's refusal
  onToggle: () => void;
};

/** The owner's own controls. */
export type PersonOwner = {
  photoPending: boolean;
  photoUpload: PersonPhotoUpload; // SCR-c-slug: the owner's upload during this visit
  linksSaving: boolean;
  linksError: ErrorCode | null; // SCR-c-slug: E-PPL-06's refusal
  editHref: Href; // SCR-c-slug: '/settings/profile'
  onChoosePhoto: () => void;
  onSaveLinks: (links: {
    website: string | null;
    donateUrl: string | null;
    volunteerUrl: string | null;
  }) => void; // E-PPL-06
};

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

  seatPending: boolean; // the current seat's office is on its way: its next election is not known to be unknown
  person: PersonDetail;
  depth: PersonDepth; // personDepthOf(person, the current seat's office): party, seats and facts with their proofs (D-944)
  showParty: boolean; // the current office is partisan and the party is known
  claimedProfile: { bio: string | null; link: string | null; linkDomain: string | null } | null; // SCR-c-slug: the owner's bio and link from E-USR-01; null while that read loads or fails
  onToggleFollow: (() => void) | null; // null for the owner; with no session it leads to sign-in
  claim: PersonClaim | null; // null when person.tools.claims is false or the viewer is the owner
  help: PersonHelp | null; // null without person.help or a shown owner
  owner: PersonOwner | null; // not null when person.viewer.isOwner
  links: {
    website: (() => void) | null;
    donate: (() => void) | null;
    volunteer: (() => void) | null;
  }; // links.openExternal; null when the URL is null
  seats: readonly { seat: PersonDetail['seats'][number]; officeHref: Href }[];
  roles: readonly PersonRoleLine[]; // inside the bodies the person sits in, today; the first is the line under the name
  facts: readonly FactLine[]; // job, education, service, under the portrait; [] draws nothing
  soliciting: boolean; // showsSolicitingControl
  record: { href: Href; section: PersonRecordSection | null } | null; // null when person.record is null, or the person is retired, merged or roster-only; section is null when soliciting
  funding: { href: Href; section: PersonFundingSection | null } | null; // null when person.funding is null or the person is retired; section is null when soliciting
  positions: readonly PositionView[] | null; // "On your issues": starred first; null while the Record section does not show, [] when no issue has a summary
  support: SupportLinks | null; // the campaign's own site, donation and volunteer pages (D-948); null when it publishes none
  posts: Paged<PostCell> | null; // E-PPL-02, the posts that tag the person; null while its first page loads or has failed
  onRetryPosts: (() => void) | null; // asks for the first page again after it failed; null otherwise
  share: (() => void) | null;
  shareMenu: ShareMenuViewModel; // SCR-c-slug: the share menu (PM-share)
  menu: ItemMenu; // Share; Report when signed in
  report: ReportFlow;
  block: BlockFlow; // a person is not a user until a claim: nothing offers it yet
  publicPage: PublicPageChrome | null; // not null for a web visitor with no session
  messageHref: Href | null; // '/messages/to-<claimedBy.id>' when the owner's canMessage is true; null otherwise and for the owner
  onAskToMessage: (() => void) | null; // with no session and a claimed person: sign-in, then the thread; null otherwise
  onRefresh: () => void;
};

/** The keys the page's social layer fills in, beside the person builder's. */
export type PersonSocialKey =
  | 'posts'
  | 'onRetryPosts'
  | 'share'
  | 'shareMenu'
  | 'menu'
  | 'report'
  | 'block'
  | 'messageHref'
  | 'onAskToMessage'
  | 'claimedProfile'
  | 'claim'
  | 'help'
  | 'owner'
  | 'publicPage';

export type PersonViewModel = ViewState<PersonReadyData>;
