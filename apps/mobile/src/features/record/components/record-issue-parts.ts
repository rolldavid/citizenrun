import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import type { RecordIssueViewModel } from '../view-models/record-issue.types';

export type ReadyIssue = Extract<RecordIssueViewModel, { status: 'ready' }>;
export type VoteGroup = ReadyIssue['data']['group'];
export type RequestedGroup = VoteGroup | null;

/** The ids of SCR-c-slug-record-issue. */
export const ISSUE_TEST_IDS = {
  screen: 'record.issue-screen',
  screenRetry: 'record.issue-retry',
  share: 'record.issue-share',
  list: 'record.issue-list',
  person: 'record.issue-person',
  body: 'record.issue-body',
  tabs: 'record.issue-tabs',
  none: 'record.issue-none',
  family: 'record.issue-family',
  larger: 'record.issue-larger',
  quote: 'record.issue-quote',
  reply: 'record.issue-reply',
  replyEdit: 'record.issue-reply-edit',
  moneyLine: 'record.issue-money-line',
  vote: 'record.vote',
  voteSource: 'record.vote-source',
  voteDetail: 'record.vote-detail',
  footers: 'record.footers',
  notFound: 'record.not-found',
  notFoundAction: 'record.not-found-action',
} as const;

/** The page's column, while it loads and after. */
export const COLUMN: ViewStyle = {
  alignSelf: 'stretch',
  width: '100%',
  maxWidth: size.officeContent,
};
export const PART: ViewStyle = { marginTop: space.x4 };
