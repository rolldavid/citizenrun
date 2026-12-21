import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';

import type { Href } from '@/lib/view-models/common.types';
import { Button } from '@/ui/components/button';

/** The id of "Message" on a profile, whichever page draws it. */
export const MESSAGE_BUTTON_TEST_ID = 'profile.message-button';

export type MessageButtonProps = {
  /** The conversation with this account, or the way to start one. */
  href: Href;
  t: TFunction;
};

/**
 * "Message" among a profile's actions: an outline button at Follow's height that is a link to the
 * conversation. A page draws it when its view-model holds the link, and for no other reason.
 */
export function MessageButton({ href, t }: MessageButtonProps): JSX.Element {
  return (
    <Button
      variant="secondary"
      label={t('profile:message')}
      href={href}
      testID={MESSAGE_BUTTON_TEST_ID}
    />
  );
}
