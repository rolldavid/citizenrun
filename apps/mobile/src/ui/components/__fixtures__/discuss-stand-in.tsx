import type { JSX } from 'react';

import type { DiscussForm } from '@/lib/discuss-slot';

import { Button } from '../button';
import { IconButton } from '../icon-button';

const WORD = 'Discuss';
const NAME = 'Discuss County Treasurer';

/** Stands where the way into a discussion does, in each form a page asks for it. */
export function discussStandIn(testID: string): (form: DiscussForm) => JSX.Element {
  return function StandIn({ look, size, fullWidth }) {
    return look === 'icon' ? (
      <IconButton
        icon="messages"
        variant="framed"
        label={NAME}
        onPress={() => undefined}
        testID={testID}
      />
    ) : (
      <Button
        variant="secondary"
        size={size}
        label={WORD}
        accessibilityLabel={NAME}
        fullWidth={fullWidth}
        onPress={() => undefined}
        testID={testID}
      />
    );
  };
}
