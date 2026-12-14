import type { JSX } from 'react';

import { Text } from './text';

export type PartyTalliesProps = {
  /** How each party voted on the roll call, as one sentence: the segments as sent, joined. */
  text: string;
};

/**
 * C-PartyTallies: how each party voted on a roll call, as a fact about the roll call. One line in
 * the secondary caption, wrapping where it must. A party is words in that sentence: it has no
 * color, no bar and no column, and it never stands beside a person.
 */
export function PartyTallies({ text }: PartyTalliesProps): JSX.Element {
  return (
    <Text role="caption" tone="secondary" selectable={true}>
      {text}
    </Text>
  );
}
