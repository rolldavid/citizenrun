import type { RecordTopic, RecordVoteRow } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { Href, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { ShareMenuViewModel } from '../data/share';

import type { PublicPageChrome } from './public-page.types';
import type { RecordSectionData } from './record-section.types';
import type { ItemFocus } from './shared.types';

/** A body the person's rows are listed in, from PersonRecord.bodies. */
export type RecordIssueBody = {
  bodyKey: string;
  name: string;
  stage: 'listed' | 'directed';
  asOf: string;
};

export type RecordIssueReadyData = {
  person: { id: string; name: string; slug: string; href: Href; recordHref: Href };
  topic: RecordTopic; // this topic's entry of PersonRecord.topics
  bodies: readonly RecordIssueBody[]; // from PersonRecord.bodies
  bodyKey: string | null; // the body whose rows are listed; null with one body
  onSelectBody: (bodyKey: string) => void;
  group: 'votes' | 'larger';
  onSelectGroup: (group: 'votes' | 'larger') => void;
  votes: Paged<RecordVoteRow>; // the selected group's pages
  footers: readonly RenderedLine[]; // PersonRecord.footers: the fixed footers the list ends with
  measureHref: (slug: string) => Href; // '/measures/<slug>'
  section: Pick<
    RecordSectionData,
    | 'personName'
    | 'fundingHref'
    | 'topicListHref'
    | 'quoteHistory'
    | 'reply'
    | 'report'
    | 'share'
    | 'onOpenLink'
    | 'methodHref'
    | 'coverageHref'
  >;
  shareMenu: ShareMenuViewModel; // the share menu `section.share` opens: open, or closed
  focus: ItemFocus;
  publicPage: PublicPageChrome | null;
  onRefresh: () => void;
};

export type RecordIssueViewModel = ViewState<RecordIssueReadyData> | { status: 'notFound' };
