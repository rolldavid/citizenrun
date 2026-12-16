import { officeShareHeaderLine, repostHeaderLine } from '@citizenrun/cards';

import type { ColorToken } from '@/ui/tokens';

import {
  FIXTURE_LONG_NAME_REPOSTS,
  FIXTURE_OFFICE_SHARE_POST,
  FIXTURE_REPOSTS,
} from './__fixtures__/feed-items';
import { fixtureT } from './__fixtures__/fixture-canvas';
import type { InteractionPreviewState } from './pressable';
import type { RepostHeaderProps } from './repost-header';

// Renee Castillo and Dana Okafor are invented people of the reference mockups. Each sentence is
// the one the card builders write for the reposts it stands for.

const t = fixtureT();

export const STATES = {
  // One person reposted: the line names them.
  repostedOne: {
    text: repostHeaderLine({ reposts: FIXTURE_REPOSTS, repostCount: 1 }, t),
    testID: 'gallery.repost-header-reposted-one',
  },
  // Two: both are named.
  repostedTwo: {
    text: repostHeaderLine({ reposts: FIXTURE_REPOSTS, repostCount: 2 }, t),
    testID: 'gallery.repost-header-reposted-two',
  },
  // More: the first is named and the rest are counted.
  repostedMore: {
    text: repostHeaderLine({ reposts: FIXTURE_REPOSTS, repostCount: 3 }, t),
    testID: 'gallery.repost-header-reposted-more',
  },
  // A shared office: the line goes to the person who shared it.
  sharedOffice: {
    text: officeShareHeaderLine(FIXTURE_OFFICE_SHARE_POST, t),
    href: '/u/test_dana_okafor',
    testID: 'gallery.repost-header-shared-office',
  },
  // A name of 60 characters: the line wraps and is never cut.
  longName: {
    text: repostHeaderLine({ reposts: FIXTURE_LONG_NAME_REPOSTS, repostCount: 3 }, t),
    testID: 'gallery.repost-header-long-name',
  },
} as const satisfies Readonly<Record<string, RepostHeaderProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
