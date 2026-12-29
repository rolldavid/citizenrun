import type { ContactTarget } from '@/lib/contact-target';
import type { OpenOutcome } from '@/platform/links';
import type { DistrictMapModel } from '@/lib/view-models/district-map';
import type { OfficeDepth } from '@/lib/view-models/depth.types';
import type { PastHolders, RoleLine } from '@/lib/view-models/over-time.types';
import type {
  ContactKind,
  ContactDeskName,
  ContactPointView,
  OfficeCandidateView,
  OfficeDetail,
  PostView,
  PublicDeclarationView,
} from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';
import type { RepostFlow } from '@/features/post';
import type {
  BlockFlow,
  Href,
  ItemMenu,
  OfficeActions,
  Paged,
  PersonEntry,
  ReportFlow,
  ShareMenuViewModel,
  UserEntry,
} from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { OfficeBuildInput } from './office.build';

export type OfficeReadyData = {
  office: OfficeDetail; // unchanged; every nullable key stays null until drawn
  depth: OfficeDepth; // officeDepthOf(office): the depth facts with their proofs (D-944)
  contact: OfficeContact | null; // the official contact points (D-1125); null draws no block
  actions: OfficeActions;
  signedIn: boolean;
  candidates: {
    entries: readonly { candidacy: OfficeCandidateView; entry: PersonEntry }[];
    total: number;
    onShowAll: (() => void) | null;
  };
  declaredRunners: {
    entries: readonly { declaration: PublicDeclarationView; entry: UserEntry }[];
    total: number;
    onShowAll: (() => void) | null;
  };
  officeholders: readonly { holder: OfficeDetail['officeholders'][number]; entry: PersonEntry }[];
  roles: Readonly<Record<string, readonly RoleLine[]>>; // by person id: a holder's roles inside the body today, the first the line under the name; a holder with none is absent
  pastHolders: PastHolders; // who held it before; no part when total is 0
  posts: Paged<{ post: PostView; href: Href }> | null; // SCR-office-slug block 16; null while the first page loads, fails or is empty
  where: DistrictMapModel; // MAP-mini-map: opens Explore's map on the district; null with no outline
  share: (() => void) | null; // SCR-office-slug: opens the share menu on the office's link
  shareMenu: ShareMenuViewModel; // SCR-office-slug: the open share menu, or its closed state
  menu: ItemMenu; // SCR-office-slug: onShare set, every other member null for every viewer; a declared runner's row has its own report
  report: ReportFlow; // SCR-office-slug: a declared runner's row opens it with { type: 'declaration', id }
  block: BlockFlow; // SCR-office-slug
  publicPage: PublicPageChrome | null; // not null for a web visitor with no session
  userContentPending: boolean; // true while the screen shows the page's placeholder data; declaredRunners is then empty and office.declaredRunners is not read
  repostFlow: RepostFlow | null; // SCR-office-slug: the office-share dialog; null when logged out
  onOpenContact: (target: ContactTarget) => Promise<OpenOutcome>; // links.openContact (D-1125)
  onRefresh: () => void;
};

/** One contact point of the office, its body or its unit (D-1125). Never a person's. */
export type OfficeContactEntry = {
  key: string;
  owner: ContactPointView['ownerKind'];
  desk: ContactDeskName; // the desk's word is desks:name.<desk>; 'other' for one this version does not know
  alsoElections: boolean; // the elections office is reached here too
  mainLine: boolean; // the desk answers for the whole of its owner; false: for a part of it, or not known
  lines: readonly string[]; // what is read: a number, an address, the hours; [] for a link, which `host` names
  target: ContactTarget | null; // a phone or a mailbox, opened with links.openContact
  href: string | null; // the https address of a link, opened with links.openExternal
  host: string | null; // the site a link opens
  sourceUrl: string;
  sourceHost: string;
  checkedOn: string; // YYYY-MM-DD, the day the source was read
};

/** The contact points by kind, in CONTACT_KINDS' order; no groups when none is known. */
export type OfficeContact = {
  groups: readonly { kind: ContactKind; entries: readonly OfficeContactEntry[] }[];
};

/** The members of the ready data the social layer adds: built by the hook, not by buildOffice. */
export type OfficeSocialKey =
  'posts' | 'share' | 'shareMenu' | 'menu' | 'report' | 'block' | 'repostFlow';

export type OfficeViewModel = ViewState<OfficeReadyData>;

/**
 * What the hook answers with: the office, and what its page is built from. The page builds the rest
 * (`completeOffice`), for what builds it loads with the page and not before.
 */
export type OfficeAnsweredData = Pick<
  OfficeReadyData,
  'office' | 'publicPage' | OfficeSocialKey
> & {
  input: OfficeBuildInput;
};

export type OfficeAnswer = ViewState<OfficeAnsweredData>;
