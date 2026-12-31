import type { ViewStyle } from 'react-native';

import { size } from '@/ui/tokens';

/** The ids of SCR-c-slug-record-votes. A row adds its place from 0 after a hyphen. */
export const VOTES_TEST_IDS = {
  screen: 'votes.screen',
  screenRetry: 'votes.retry',
  list: 'votes.list',
  person: 'votes.person',
  row: 'votes.row',
  topic: 'votes.topic',
  detail: 'votes.detail',
  empty: 'votes.empty',
  older: 'votes.older',
  fromVote: 'votes.from-vote',
  newest: 'votes.newest',
  newerLines: 'votes.newer-lines',
  notFound: 'votes.not-found',
  notFoundAction: 'votes.not-found-action',
} as const;

/** The page's column, while it loads and after. */
export const COLUMN: ViewStyle = {
  alignSelf: 'stretch',
  width: '100%',
  maxWidth: size.officeContent,
};
