import type { JSX } from 'react';

import { SignInScreen, SignInScreenView } from './sign-in-screen';

/**
 * SCR-welcome: the first screen for someone with no session. It is the first screen of sign-in, so
 * nobody passes one page to reach the other; its address stays for the links that lead to it.
 */
export function WelcomeScreen({ next }: { next: string | null }): JSX.Element {
  return <SignInScreen next={next} />;
}

export { SignInScreenView as WelcomeScreenView };
