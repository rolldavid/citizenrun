import { GOOGLE_RETURN } from '@citizenrun/shared';
import type { ReactElement } from 'react';

import { getAppEnv } from '@/lib/env';
import { Button } from '@/ui/components/button';
import { size } from '@/ui/tokens';

import { googleAuthorizeUrl, readGoogleReturn } from './google-redirect';
import type { Auth, GoogleSignInButtonProps } from './types';

/** Google's button: the app's own, with Google's mark. */
function GoogleSignInButton(props: GoogleSignInButtonProps): ReactElement {
  const { accessibilityLabel, appearance, disabled, testID } = props;
  return (
    <Button
      variant="secondary"
      size={appearance.height > size.button ? 'lg' : 'md'}
      fullWidth
      mark="google"
      label={accessibilityLabel}
      disabled={disabled}
      onPress={() => {
        props.onStart();
      }}
      testID={testID}
    />
  );
}

/** What the page's first script took out of the address; without a server that writes one, the address. */
function takeFragment(): string | null {
  const page = window as { [GOOGLE_RETURN.held]?: string | undefined };
  const held = page[GOOGLE_RETURN.held];
  if (held !== undefined) {
    page[GOOGLE_RETURN.held] = undefined;
    return held;
  }
  const { hash, pathname } = window.location;
  if (pathname !== GOOGLE_RETURN.path || hash.length < 2) return null;
  window.history.replaceState(window.history.state, '', pathname);
  return hash;
}

function hasGoogle(): boolean {
  return getAppEnv().googleWebClientId !== null;
}

// No script of a provider is ever in the page: Apple's button is the iPhone app's alone, and Google
// asks on a page of its own (D-1232).
export const auth: Auth = {
  prepare: () => Promise.resolve({ apple: false, google: hasGoogle() }),
  room: (height) => ({ apple: 0, google: hasGoogle() ? height : 0 }),
  AppleSignInButton: () => null,
  GoogleSignInButton,
  openGoogle: (request, onBack) => {
    const clientId = getAppEnv().googleWebClientId;
    if (clientId === null) {
      onBack();
      return;
    }
    const onShown = (event: PageTransitionEvent): void => {
      if (!event.persisted) return;
      window.removeEventListener('pageshow', onShown);
      onBack();
    };
    window.addEventListener('pageshow', onShown);
    window.location.assign(
      googleAuthorizeUrl({ ...request, clientId, origin: window.location.origin }),
    );
  },
  takeGoogleReturn: (sent) => {
    const fragment = takeFragment();
    return fragment === null ? null : readGoogleReturn(fragment, sent);
  },
  leaveScripts: () => false,
  hasScripts: () => false,
  clearProviderState: () => Promise.resolve(),
};

export type * from './types';
