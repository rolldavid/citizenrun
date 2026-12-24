import type { ViewStyle } from 'react-native';

import { size } from '@/ui/tokens';

/** The ids of SCR-c-slug-record-actions. A row adds its place from 0 after a hyphen. */
export const ACTIONS_TEST_IDS = {
  screen: 'actions.screen',
  screenRetry: 'actions.retry',
  list: 'actions.list',
  person: 'actions.person',
  row: 'actions.row',
  empty: 'actions.empty',
  newerLines: 'actions.newer-lines',
  notFound: 'actions.not-found',
  notFoundAction: 'actions.not-found-action',
} as const;

/** The page's column, while it loads and after. */
export const COLUMN: ViewStyle = {
  alignSelf: 'stretch',
  width: '100%',
  maxWidth: size.officeContent,
};
