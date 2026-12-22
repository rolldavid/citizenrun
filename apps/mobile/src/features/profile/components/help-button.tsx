import type { ErrorCode, TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';

import { Button } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';

import { errorSentence } from './use-person-t';

/** The ids of "I'll help" and of its refusal, on a person's page and on an account's. */
export const HELP_BUTTON_TEST_ID = 'person.help-button';
export const HELP_NOTICE_TEST_ID = 'person.help-notice';

export type HelpButtonProps = {
  help: { offered: boolean; sending: boolean; onToggle: () => void };
  /** The page is shown from the cache with no connection: an offer cannot be sent. */
  stale: boolean;
  t: TFunction;
};

/**
 * "I'll help": the main action of a profile that takes offers. Once the viewer has offered it
 * reads as done, and a press takes the offer back. While the offer is on its way it is busy.
 */
export function HelpButton({ help, stale, t }: HelpButtonProps): JSX.Element {
  if (stale) {
    return (
      <Button
        variant="primary"
        label={t('common:states.offlineAction')}
        disabled={true}
        testID={HELP_BUTTON_TEST_ID}
      />
    );
  }
  return (
    <Button
      variant="primary"
      label={help.offered ? t('profile:person.helping') : t('profile:person.help')}
      done={help.offered}
      busy={help.sending}
      onPress={help.onToggle}
      testID={HELP_BUTTON_TEST_ID}
    />
  );
}

/** Why an offer of help did not go in, under the header. */
export function HelpNotice({ code, t }: { code: ErrorCode; t: TFunction }): JSX.Element {
  return <Notice kind="error" text={errorSentence(code, t)} testID={HELP_NOTICE_TEST_ID} />;
}
