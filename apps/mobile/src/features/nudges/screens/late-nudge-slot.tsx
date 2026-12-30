import type { ComponentProps, JSX } from 'react';

import { useNudgeAsked } from '../view-models/use-nudge-asked';

import { nudgeSlotCode } from './nudge-slot-loader';
import type { NudgeSlot } from './nudge-slot';

/**
 * C-NudgeSlot for a nudge that follows an action, whose code loads on demand: ahead, once the page is
 * quiet, or when the action asks for the nudge. Until then the slot is empty, as it is with no nudge,
 * and the nudge comes whole. Where the code does not come the page has no nudge.
 */
export function LateNudgeSlot(
  props: Omit<ComponentProps<typeof NudgeSlot>, 'slot'> & {
    slot: Parameters<typeof useNudgeAsked>[0];
  },
): JSX.Element | null {
  const asked = useNudgeAsked(props.slot);
  nudgeSlotCode.useAhead(true);
  const { parts } = nudgeSlotCode.useParts(asked);
  return parts === null ? null : <parts.NudgeSlot {...props} />;
}
