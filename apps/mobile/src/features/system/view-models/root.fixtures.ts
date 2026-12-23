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
    active: 'home',
    unread: { messages: 0, activity: 0 },
    place: null,
    signedIn: false,
    showGetAppBar: false,
    suspended: null,
  },
  suspendedScreen: null,
  createDialogOpen: false,
  onNavigate: noop,
  onReselect: noop,
  onCloseCreateDialog: noop,
} satisfies RootViewModel;

export const rootSignedOut = {
  ...rootStarting,
  boot: 'ready',
  fontsReady: true,
} satisfies RootViewModel;

export const rootSignedIn = {
  ...rootSignedOut,
  shell: { ...rootSignedOut.shell, mode: 'app', active: 'home', signedIn: true },
} satisfies RootViewModel;

export const rootSignedInPlace = {
  ...rootSignedIn,
  shell: {
    ...rootSignedIn.shell,
    place: { name: 'Fixture County', districtCount: 14, officeCount: 38 },
  },
} satisfies RootViewModel;

/** Signed in, with the place, its counts and both unread counts at their longest. */
export const rootSignedInLongText = {
  ...rootSignedIn,
  shell: {
    ...rootSignedIn.shell,
    unread: { messages: LONG_NUMBERS.count, activity: LONG_NUMBERS.count },
    place: {
      name: LONG_TEXT.placeName,
      districtCount: LONG_NUMBERS.count,
      officeCount: LONG_NUMBERS.count,
    },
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
