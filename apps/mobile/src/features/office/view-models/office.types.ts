import type {
  CandidacyView,
  ErrorCode,
  FieldReportInput,
  Issue,
  OfficeDetail,
  PublicDeclarationView,
  UserSummary,
} from '@citizenrun/shared';

import type { Href, OfficeActions, PersonEntry } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

/** An account's row, linked to its page. */
export type UserEntry = {
  user: UserSummary;
  href: Href; // '/u/<handle>', or '/c/<slug>' when user.claimedPerson is set
  onToggleFollow: (() => void) | null; // null for the viewer's own row and when logged out
};

export type OfficeFieldReport = {
  status: 'idle' | 'sending' | 'sent' | 'error';
  errorCode: ErrorCode | null; // account_too_new, daily_limit_reached, link_invalid, office_retired, rate_limited, unavailable, internal
  onSubmit: (input: FieldReportInput) => void; // E-OFF-09
  onReset: () => void;
};

export type OfficeReadyData = {
  office: OfficeDetail; // unchanged; every nullable key stays null until drawn
  actions: OfficeActions;
  issues: readonly Issue[]; // for names and tiles
  signedIn: boolean;
  singleIssue: { issueId: string | null; onSelect: (issueId: string) => void } | null; // not null when office.impactMode is 'single_issue'
  candidates: {
    entries: readonly { candidacy: CandidacyView; entry: PersonEntry }[];
    total: number;
    onShowAll: (() => void) | null;
  };
  declaredRunners: {
    entries: readonly { declaration: PublicDeclarationView; entry: UserEntry }[];
    total: number;
    onShowAll: (() => void) | null;
  };
  officeholders: readonly { holder: OfficeDetail['officeholders'][number]; entry: PersonEntry }[];
  mapRow: { onOpen: (() => void) | null }; // MAP-mini-map: opens Explore's map on the district; null with no outline
  fieldReport: OfficeFieldReport | null; // null when logged out
  onOpenSource: (url: string) => void; // links.openExternal
  onRefresh: () => void;
};

export type OfficeViewModel = ViewState<OfficeReadyData>;
