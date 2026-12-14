import type { ErrorCode, PersonQuote, PersonRecord } from '@citizenrun/shared';

import type { Href, Paged } from '@/lib/view-models/common.types';

import type { ShareMenuViewModel } from '../data/share';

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

export type RecordSectionData = {
  record: PersonRecord; // E-REC-01, unchanged; topics already in display order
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
export type RecordSectionModel = SectionState<RecordSectionData> | null;

/** The person a page's own Record section is read for. */
export type RecordSectionPerson = {
  personId: string;
  slug: string;
  personName: string;
  isOwner: boolean;
};
