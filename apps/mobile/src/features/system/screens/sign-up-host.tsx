import { Suspense, lazy } from 'react';
import type { JSX } from 'react';

import { useSignUpPrompt } from '../view-models/use-sign-up-prompt';

// Loaded on the first press that asks for an account, so the prompt and the drawings of the offices
// it shows stay off every route's first load.
const SignUpPrompt = lazy(() =>
  import('@/ui/components/sign-up-prompt').then((m) => ({ default: m.SignUpPrompt })),
);

export type SignUpHostProps = {
  /** Post, pressed by a person with an account: opens Create as the shell does. */
  onPost: () => void;
};

/** The place of the one sign-up prompt, over whatever screen `askForAccount` was called from. */
export function SignUpHost({ onPost }: SignUpHostProps): JSX.Element | null {
  const prompt = useSignUpPrompt(onPost);
  return prompt === null ? null : (
    <Suspense fallback={null}>
      <SignUpPrompt {...prompt} />
    </Suspense>
  );
}
