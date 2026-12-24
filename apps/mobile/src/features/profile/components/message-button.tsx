import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';

import type { Href } from '@/lib/view-models/common.types';
import { Button } from '@/ui/components/button';

/** The id of "Message" on a profile, whichever page draws it. */
export const MESSAGE_BUTTON_TEST_ID = 'profile.message-button';

export type MessageButtonProps = {
  /** The conversation with this account, or the way to start one; null for a visitor. */
  href: Href | null;
  /** What a visitor's press does: it asks for an account. Null for a viewer with one. */
  onAsk: (() => void) | null;
  /** Default 'secondary', beside Follow. 'quiet' in a person's row of words. */
  variant?: 'secondary' | 'quiet';
  fullWidth?: boolean;
  t: TFunction;
};

/** Whether the page draws "Message" at all: with the link to the conversation, or for a visitor. */
export function hasMessage(props: Pick<MessageButtonProps, 'href' | 'onAsk'>): boolean {
  return props.href !== null || props.onAsk !== null;
}

/**
 * "Message" among a profile's actions: a link to the conversation. A visitor gets the same button,
 * which asks them for an account. A page draws it when its view-model holds either, and for no
 * other reason.
 */
export function MessageButton({
  href,
  onAsk,
  variant = 'secondary',
  fullWidth = false,
  t,
}: MessageButtonProps): JSX.Element {
  return (
    <Button
      variant={variant}
      label={t('profile:message')}
      {...(href !== null ? { href } : onAsk === null ? {} : { onPress: onAsk })}
      fullWidth={fullWidth}
      testID={MESSAGE_BUTTON_TEST_ID}
    />
  );
}
