import type { JSX, ReactElement } from 'react';

import { ActionRow } from './action-row';
import type { ActionRowProps } from './action-row';
import { CardShell } from './card-shell';
import { OfficeTile } from './office-tile';

export type PromptCardProps = {
  /** Why the card is shown: the one line of its header. */
  reason: string;
  /** The prompt's canvas, built by the caller. */
  canvas: ReactElement;
  altText: string;
  actions: Extract<ActionRowProps, { kind: 'location' }>;
  testID: string;
};

/**
 * C-PromptCard: the card that asks for the viewer's place, or asks them to confirm it. The header
 * is a tile with the pin and the reason on one line, with no menu. The canvas says the sentence
 * about the address, so the card has no meta rows; under it stand the two buttons. A press on the
 * box does what the first button does. The card has no control that puts it away.
 */
export function PromptCard({
  reason,
  canvas,
  altText,
  actions,
  testID,
}: PromptCardProps): JSX.Element {
  return (
    <CardShell
      header={{
        leading: <OfficeTile illustration={null} icon="pin" size="md" />,
        title: reason,
        subtitle: null,
        onOpenMenu: null,
      }}
      box={{ kind: 'canvas', canvas, altText }}
      {...(actions.primaryDisabled ? {} : { onOpen: actions.onPrimary })}
      actions={<ActionRow {...actions} />}
      meta={null}
      testID={testID}
    />
  );
}
