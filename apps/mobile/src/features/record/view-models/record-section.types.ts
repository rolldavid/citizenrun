import type {
  ErrorCode,
  PersonDocuments,
  PersonQuote,
  PersonRecord,
  PersonService,
  RecordTopic,
} from '@citizenrun/shared';

import type { Href, Paged } from '@/lib/view-models/common.types';

import type { ShareMenuViewModel } from '../data/share';

import type { RecentVotes } from './record-votes.types';
import type { ItemFocus, ReceiptShare, RecordReportFlow, SectionState } from './shared.types';

export type ReplyEditorState = {
  issueId: string | null; // not null: the editor is open for this topic
  text: string; // the saved reply's text when one exists, else ''
  status: 'idle' | 'saving' | 'removing' | 'error';
  errorCode: ErrorCode | null; // text_not_allowed, candidate_tools_off, forbidden, rate_limited, invalid_request
  otherTopics: readonly { issueId: string; topicName: string }[]; // issues not on the section, by neutral name (E-REC-04); [] until asked for
  onOpen: (issueId: string) => void;
  onSave: (text: string) => void; // E-REC-09
  onRemove: () => void; // E-REC-10
  onClose: () => void;
};

/** The two ways the section lists its topics: the viewer's issues only, or every topic as sent. */
export type RecordLensValue = 'mine' | 'all';

/** The Record section's head control: "Your issues" or "All topics". */
export type RecordLens = {
  value: RecordLensValue; // 'all' whenever `shown` is false
  onChange: (value: RecordLensValue) => void;
  shown: boolean; // only when the viewer has at least one issue
};

export type RecordSectionData = {
  record: PersonRecord; // E-REC-01, unchanged; topics already in display order
  topics: readonly RecordTopic[]; // record.topics as the lens leaves them: the same entries in the order sent, never reordered
  lens: RecordLens;
  actionsHref: Href | null; // record.executive.href, the paged list of executive actions; null with no executive block
  service: PersonService | null; // committee seats and attendance per body (GET /v1/people/:id/service), as sent; null until answered, or when not sent
  documents: PersonDocuments | null; // disclosures and ethics records (GET /v1/people/:id/documents), as sent; null until answered, or when not sent
  votes: RecentVotes; // the newest of all the person's votes (GET /v1/people/:id/record/votes)
  personName: string; // for topicLineToRendered
  fundingHref: (input: { cycle: number; committees: readonly string[] }) => Href; // '/c/<slug>/funding?cycle=<cycle>&committees=<keys>'
  topicListHref: (issueId: string) => Href; // '/how-we-count#topic-<issueId>'
  quoteHistory: {
    issueId: string | null;
    quotes: Paged<PersonQuote>;
    onOpen: (issueId: string) => void;
    onClose: () => void;
  }; // E-REC-08
  reply: ReplyEditorState | null; // not null only for the person's claimed owner while a reply may be written
  focus: ItemFocus; // null inline on the person's page
  report: RecordReportFlow;
  share: ReceiptShare;
  shareMenu: ShareMenuViewModel; // the share menu `share` opens: open, or closed
  onOpenLink: (url: string) => void;
  methodHref: Href; // '/how-we-count#record'
  coverageHref: Href; // '/how-we-count#coverage'
};

/** null: PersonDetail.record is null, or E-REC-01 answered 404. */
export type RecordSectionModel =
  | SectionState<RecordSectionData>
  /** The answer is only late: it is still waited for, and shown when it comes. */
  | { status: 'error'; code: ErrorCode; onRetry: () => void; late: true }
  | null;

/** The person a page's own Record section is read for. */
export type RecordSectionPerson = {
  personId: string;
  slug: string;
  personName: string;
  isOwner: boolean;
};
