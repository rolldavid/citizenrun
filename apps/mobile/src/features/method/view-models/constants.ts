import type { MoneyChannel } from '@citizenrun/shared';
import { MONEY_CHANNELS } from '@citizenrun/shared/funding';

export const METHOD_KIND_CHANNELS: readonly MoneyChannel[] = MONEY_CHANNELS; // SCR-how-we-count
export const CORRECTIONS_PAGE_SIZE = 20; // E-REC-06
export const METHOD_ANCHORS = [
  'money',
  'places',
  'kinds',
  'numbers',
  'order',
  'pages',
  'platforms',
  'sources',
  'status',
  'not-shown',
  'cannot-show',
  'topics',
  'record',
  'counting',
  'rubric',
  'motions',
  'executive',
  'coverage',
  'corrections',
] as const; // SCR-how-we-count
/** The rows of a long list before "Show more", and how many each press adds. */
export const FIRST_ROWS = 20;
export const TOPIC_LIST_PAGE_SIZE = 50; // E-FND-05
export const TOPIC_ANCHOR_PREFIX = 'topic-';
