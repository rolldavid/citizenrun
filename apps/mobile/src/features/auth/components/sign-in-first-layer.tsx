import type { JSX } from 'react';

import { useLentReauth } from '../view-models/use-lent-reauth';
import { useReauth } from '../view-models/use-reauth';

import { ReauthLayer } from './late-sheets';

/** For a page that has no sign-in sheet of its own. */
export function SignInFirstLayer(): JSX.Element {
  return <ReauthLayer vm={useLentReauth(useReauth())} />;
}
