import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import type { RootViewModel } from './root.types';
import { suspendedContentPolicy } from './suspended.fixtures';

// Local, not the shared fixture helpers: the root layout's barrel loads this module in the first chunk.
const noop = (): void => {};

export const rootStarting = {
  boot: 'starting',
  themeChoice: 'system',
  fontsReady: false,
  system: null,
  shell: {
    mode: 'app',
    active: 'explore',
    unread: { chats: 0, activity: 0 },
    viewer: 'unknown',
    account: null,
    page: null,
    searchKey: true,
    searchControl: false,
    signedIn: false,
    showGetAppBar: false,
    suspended: null,
  },
  suspendedScreen: null,
  createDialogOpen: false,
  createDialogBehind: false,
  onNavigate: noop,
  onReselect: noop,
  onSearch: noop,
  onHowWeCount: noop,
  onSignUp: noop,
  onLogIn: noop,
  onSettings: noop,
  onAppearance: noop,
  onLogOut: noop,
  onCloseCreateDialog: noop,
} satisfies RootViewModel;

export const rootSignedOut = {
  ...rootStarting,
  boot: 'ready',
  fontsReady: true,
  shell: { ...rootStarting.shell, active: 'explore', viewer: 'visitor' },
} satisfies RootViewModel;

export const rootSignedIn = {
  ...rootSignedOut,
  shell: {
    ...rootSignedOut.shell,
    mode: 'app',
    active: 'explore',
    viewer: 'account',
    signedIn: true,
  },
} satisfies RootViewModel;

/** Signed in and Me loaded: the person stands at the foot of the rail. */
export const rootSignedInAccount = {
  ...rootSignedIn,
  shell: {
    ...rootSignedIn.shell,
    account: { name: 'Carol Wynn', handle: 'carol_wynn', image: null },
  },
} satisfies RootViewModel;

/** Signed in, with a long name and both unread counts at their longest. */
export const rootSignedInLongText = {
  ...rootSignedIn,
  shell: {
    ...rootSignedIn.shell,
    unread: { chats: LONG_NUMBERS.count, activity: LONG_NUMBERS.count },
    account: { name: LONG_TEXT.placeName, handle: 'fixture_long_handle_of_30_chars', image: null },
  },
} satisfies RootViewModel;

export const rootUpdate = {
  ...rootSignedOut,
  system: 'update',
  shell: { ...rootSignedOut.shell, mode: 'bare', active: null },
} satisfies RootViewModel;

export const rootAdultsOnly = {
  ...rootSignedOut,
  system: 'adultsOnly',
  shell: { ...rootSignedOut.shell, mode: 'bare', active: null },
} satisfies RootViewModel;

export const rootAgreements = {
  ...rootSignedIn,
  system: 'agreements',
} satisfies RootViewModel;

const SUSPENSION = {
  reason: suspendedContentPolicy.reason,
  since: suspendedContentPolicy.since,
};

export const rootSuspended = {
  ...rootSignedIn,
  system: 'suspended',
  shell: { ...rootSignedIn.shell, mode: 'bare', active: null, suspended: SUSPENSION },
  suspendedScreen: suspendedContentPolicy,
} satisfies RootViewModel;

export const rootSuspendedBanner = {
  ...rootSignedIn,
  system: null,
  shell: { ...rootSignedIn.shell, suspended: SUSPENSION },
  suspendedScreen: suspendedContentPolicy,
} satisfies RootViewModel;
