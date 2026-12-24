import { useEffect } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { onDemand } from '@/lib/on-demand';
import { setSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import { showToast } from '@/ui/components/toast';

import { useSignUpPrompt } from '../view-models/use-sign-up-prompt';

// Loaded on the first press that asks for an account, so the prompt and the drawings of the offices
// it shows stay off every route's first load.
const promptCode = onDemand(() => import('@/ui/components/sign-up-prompt'));

export type SignUpHostProps = {
  /** Post, pressed by a person with an account: opens Create as the shell does. */
  onPost: () => void;
};

/**
 * The place of the one sign-up prompt, over whatever screen `askForAccount` was called from. Where its
 * code does not arrive the press is let go and a toast offers it again, so no press goes unanswered.
 */
export function SignUpHost({ onPost }: SignUpHostProps): JSX.Element | null {
  const { t } = useTranslation(['common', 'errors']);
  const prompt = useSignUpPrompt(onPost);
  const { parts, failed, retry } = promptCode.useParts(prompt?.open === true);

  useEffect(() => {
    if (!failed) return;
    const request = signUpRequest();
    setSignUpRequest(null);
    // The next press asks for the code again.
    retry();
    if (request === null) return;
    showToast({
      kind: 'error',
      text: t('errors:generic'),
      action: {
        label: t('common:ui.retry'),
        onPress: () => {
          setSignUpRequest(request);
        },
        testID: 'signup.failed-retry',
      },
      testID: 'signup.failed',
    });
  }, [failed, retry, t]);

  return prompt === null || parts === null ? null : <parts.SignUpPrompt {...prompt} />;
}
