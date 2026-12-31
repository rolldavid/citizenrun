import { useLayoutEffect } from 'react';
import type { ReactElement } from 'react';
import { View } from 'react-native';

import type {
  AppleSignInButtonProps,
  AppleSignInResult,
  Auth,
  GoogleSignInButtonProps,
  GoogleRedirect,
  GoogleSignInResult,
  ProviderAvailability,
} from '@/platform/auth/types';

export type AuthFakeCall =
  | { op: 'mount'; provider: 'apple'; nonceHash: string; state: string }
  | { op: 'mount'; provider: 'google'; nonceHash: string }
  | { op: 'clearProviderState' }
  | { op: 'leaveScripts' }
  | { op: 'openGoogle'; request: GoogleRedirect };

const DEFAULT_AVAILABILITY: ProviderAvailability = { apple: true, google: true };

const calls: AuthFakeCall[] = [];
const state: {
  availability: ProviderAvailability;
  /** When prepare() answers; at once by default. */
  answered: Promise<void>;
  hasScripts: boolean;
  apple: AppleSignInButtonProps | null;
  google: GoogleSignInButtonProps | null;
  /** Web: Google asks on a page of its own. */
  redirects: boolean;
  /** Web: runs where the browser shows the page again that was left for Google. */
  onBack: (() => void) | null;
  googleReturn: GoogleSignInResult | null;
} = {
  availability: DEFAULT_AVAILABILITY,
  answered: Promise.resolve(),
  hasScripts: false,
  apple: null,
  google: null,
  redirects: false,
  onBack: null,
  googleReturn: null,
};

function AppleSignInButton(props: AppleSignInButtonProps): ReactElement {
  const { nonceHash, state: appleState, testID, accessibilityLabel, disabled } = props;
  // Recorded and registered in layout effects, so a button's mount is in the calls and the button
  // is callable as soon as it is on the screen (a passive effect can lag the commit a test waits
  // for); the cleanup keeps an unmounted button from being called.
  useLayoutEffect(() => {
    calls.push({ op: 'mount', provider: 'apple', nonceHash, state: appleState });
  }, [nonceHash, appleState]);
  useLayoutEffect(() => {
    state.apple = props;
    return () => {
      if (state.apple === props) {
        state.apple = null;
      }
    };
  });
  return (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
    />
  );
}

function GoogleSignInButton(props: GoogleSignInButtonProps): ReactElement {
  const { nonceHash, testID, accessibilityLabel, disabled } = props;
  useLayoutEffect(() => {
    calls.push({ op: 'mount', provider: 'google', nonceHash });
  }, [nonceHash]);
  useLayoutEffect(() => {
    state.google = props;
    return () => {
      if (state.google === props) {
        state.google = null;
      }
    };
  });
  return (
    <View
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
    />
  );
}

export const auth: Auth = {
  prepare: () => state.answered.then(() => state.availability),
  room: (height) => ({
    apple: state.availability.apple ? height : 0,
    google: state.availability.google ? height : 0,
  }),
  AppleSignInButton,
  GoogleSignInButton,
  get openGoogle() {
    if (!state.redirects) return null;
    return ({ nonceHash, state: sent }: GoogleRedirect, onBack: () => void) => {
      calls.push({ op: 'openGoogle', request: { nonceHash, state: sent } });
      state.onBack = onBack;
    };
  },
  takeGoogleReturn: () => {
    const answer = state.googleReturn;
    state.googleReturn = null;
    return answer;
  },
  hasScripts: () => state.hasScripts,
  leaveScripts: () => {
    if (state.hasScripts) calls.push({ op: 'leaveScripts' });
    return state.hasScripts;
  },
  clearProviderState: () => {
    calls.push({ op: 'clearProviderState' });
    return Promise.resolve();
  },
};

export const authFake = {
  calls: calls as readonly AuthFakeCall[],
  scriptAvailability: (availability: ProviderAvailability): void => {
    state.availability = availability;
  },
  /** The web: Google asks on a page of its own, and Apple is not offered. */
  redirectGoogle: (): void => {
    state.redirects = true;
    state.availability = { apple: false, google: true };
  },
  /** What the page was opened with as Google led back to it. */
  scriptGoogleReturn: (answer: GoogleSignInResult): void => {
    state.googleReturn = answer;
  },
  /** The person comes back from Google's page with the browser's own button. */
  comeBack: (): void => {
    state.onBack?.();
  },
  /** Presses the mounted Google button; what it answers comes later, or from Google's own page. */
  pressGoogle: (): void => {
    state.google?.onStart();
  },
  /** A provider's script is in the page. */
  putScripts: (): void => {
    state.hasScripts = true;
  },
  /** Holds prepare()'s answer until `answered` settles. */
  scriptAnswer: (answered: Promise<void>): void => {
    state.answered = answered;
  },
  /** Calls the mounted Apple button's onStart, then its onResult; nothing when none is mounted. */
  emitApple: (result: AppleSignInResult): void => {
    const button = state.apple;
    if (button !== null) {
      button.onStart();
      button.onResult(result);
    }
  },
  /** Calls the mounted Google button's onStart, then its onResult; nothing when none is mounted. */
  emitGoogle: (result: GoogleSignInResult): void => {
    const button = state.google;
    if (button !== null) {
      button.onStart();
      button.onResult(result);
    }
  },
  reset: (): void => {
    calls.length = 0;
    state.availability = DEFAULT_AVAILABILITY;
    state.answered = Promise.resolve();
    state.hasScripts = false;
    state.apple = null;
    state.google = null;
    state.redirects = false;
    state.onBack = null;
    state.googleReturn = null;
  },
};
