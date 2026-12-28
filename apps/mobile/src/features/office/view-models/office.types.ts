import type { ContactTarget } from '@/lib/contact-target';
import type { OpenOutcome } from '@/platform/links';
import type { DistrictMapModel } from '@/lib/view-models/district-map';
import type { OfficeDepth } from '@/lib/view-models/depth.types';
import type { PastHolders, RoleLine } from '@/lib/view-models/over-time.types';
import type {
  PositionView,
  RunDepth,
  SupportLinks,
  WinFacts,
  WinPartKey,
} from '@/lib/view-models/win.types';
import type {
  ContactKind,
  ContactDeskName,
  ContactPointView,
  OfficeCandidateView,
  ErrorCode,
  FieldReportInput,
  Issue,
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

export type OfficeFieldReport = {
  status: 'idle' | 'sending' | 'sent' | 'error';
  errorCode: ErrorCode | null; // account_too_new, daily_limit_reached, link_invalid, office_retired, rate_limited, unavailable, internal
  onSubmit: (input: FieldReportInput) => void; // E-OFF-09
  onReset: () => void;
};

export type OfficeReadyData = {
  office: OfficeDetail; // unchanged; every nullable key stays null until drawn
  depth: OfficeDepth; // officeDepthOf(office): the depth facts with their proofs (D-944)
  sections: OfficeSections; // what the page holds and lacks, section by section
  contact: OfficeContact | null; // the official contact points (D-1125); null draws no block
  win: OfficeWin; // block 3c "What it takes to win" (D-943, D-948)
  positions: Readonly<Record<string, readonly PositionView[]>>; // blocks 10 and 15: by person id, on the viewer's issues; a person with none is absent
  run: RunDepth; // block 12 "How to run" (D-945 item 3)
  support: Readonly<Record<string, SupportLinks>>; // block 15 "Ways to help": by candidacy id; a candidacy with none is absent
  openPerson: { id: string | null; onToggle: (id: string) => void }; // the holder or candidate row opened to its positions and links, by person id
  actions: OfficeActions;
  issues: readonly Issue[]; // for names and tiles
  signedIn: boolean;
  singleIssue: { issueId: string | null; onSelect: (issueId: string) => void } | null; // not null when office.impactMode is 'single_issue'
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
  pastHolders: PastHolders; // who held it before, behind one closed line; no block when total is 0
  posts: Paged<{ post: PostView; href: Href }> | null; // SCR-office-slug block 16; null while the first page loads, fails or is empty
  where: DistrictMapModel; // MAP-mini-map: opens Explore's map on the district; null with no outline
  fieldReport: OfficeFieldReport | null; // null when logged out
  onSignInToReport: (() => void) | null; // "Tell us a source" for a visitor: sign-in, then back here; null when logged in
  reportWaits: boolean; // who is here is not known yet: a press on "Tell us a source" waits for it
  share: (() => void) | null; // SCR-office-slug: opens the share menu on the office's link
  shareMenu: ShareMenuViewModel; // SCR-office-slug: the open share menu, or its closed state
  menu: ItemMenu; // SCR-office-slug: onShare set, every other member null for every viewer; rows are reported from their own control
  report: ReportFlow; // SCR-office-slug: a declared runner's row opens it with { type: 'declaration', id }, a filed candidate's (signed in) with { type: 'candidacy', id }
  block: BlockFlow; // SCR-office-slug
  publicPage: PublicPageChrome | null; // not null for a web visitor with no session
  userContentPending: boolean; // true while the screen shows the page's placeholder data; declaredRunners is then empty and office.declaredRunners is not read
  repostFlow: RepostFlow | null; // SCR-office-slug: the office-share dialog; null when logged out
  onOpenSource: (url: string) => void; // links.openExternal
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
  confirmed: boolean; // false: read more than CONTACT_CONFIRMED_DAYS ago
};

/** The contact points by kind, in CONTACT_KINDS' order; no groups when none is known. */
export type OfficeContact = {
  groups: readonly { kind: ContactKind; entries: readonly OfficeContactEntry[] }[];
};

/** A section of facts: one with nothing is named once, at the end of the page. */
export type OfficeSectionId =
  | 'holders'
  | 'pay'
  | 'filing'
  | 'lean'
  | 'results'
  | 'win'
  | 'controls'
  | 'budget'
  | 'board'
  | 'effort';

/** A fact a section holds, by the name its tile carries. */
export type OfficeFactKey =
  | 'officeholders'
  | 'vacant'
  | 'unnamedSeats'
  | 'payAmountCents'
  | 'payMaxCents'
  | 'payMinCents'
  | 'hoursPerWeek'
  | 'termYears'
  | 'benefits'
  | 'fitsDayJob'
  | 'meetingTimes'
  | 'termPayCents'
  | 'effectiveHourlyCents'
  | 'payChangeNote'
  | 'termLimitTerms'
  | 'partySelection'
  | 'filingDeadline'
  | 'filingFeeCents'
  | 'signaturesRequired'
  | 'whereToFile'
  | 'eligibility'
  | 'electionDate'
  | 'runSteps'
  | 'lean'
  | 'results'
  | WinPartKey
  | 'powers'
  | 'budget'
  | 'seatsUpNext'
  | 'majority'
  | 'partySplit'
  | 'ease'
  | 'impact'
  | 'effort';

/** Something the page lacks and names in plain words (`office:missing.item.*`). */
export type OfficeMissingItem =
  | 'holder'
  | 'pay'
  | 'hours'
  | 'term'
  | 'benefits'
  | 'meetingTimes'
  | 'termLimit'
  | 'filingDeadline'
  | 'filingFee'
  | 'signatures'
  | 'whereToFile'
  | 'whoCanRun'
  | 'electionDay'
  | 'lean'
  | 'results'
  | 'votesToWin'
  | 'campaignMoney'
  | 'holderRecord'
  | 'powers'
  | 'budget'
  | 'seatsUpNext'
  | 'boardSize'
  | 'ease'
  | 'campaignCost';

/** A fact the page can lead with. */
export type OfficeLeadFact = 'pay' | 'votes' | 'term' | 'hours';

/** A sentence of the deal. */
export type OfficeDealPart = 'pay' | 'hours' | 'impact' | 'votes';

export type OfficeSection = {
  id: OfficeSectionId;
  known: readonly OfficeFactKey[];
  missing: readonly OfficeMissingItem[];
};

export type OfficeSections = {
  /** The strongest facts held, two at most; [] draws no lead tile. */
  lead: readonly OfficeLeadFact[];
  /** The sentences of the deal that can be written. */
  deal: readonly OfficeDealPart[];
  byId: Readonly<Record<OfficeSectionId, OfficeSection>>;
  /** The sections with nothing, in the page's order; one that does not apply is in neither. */
  empty: readonly OfficeSectionId[];
};

/** Block 3c: the win path's facts and which part is open. */
export type OfficeWin = WinFacts & {
  openPart: WinPartKey | null;
  onTogglePart: (key: WinPartKey) => void;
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
