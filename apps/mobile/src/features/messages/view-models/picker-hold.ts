import type { SharedItem } from '@citizenrun/shared';
import { createContext, useCallback, useContext, useMemo, useState } from 'react';

import type { InboxRouteInput } from './inbox.types';

export type PickerState = { open: boolean; sharing: SharedItem | null };

/** The picker of a new message, and what is typed in it. */
export type PickerHold = {
  picker: PickerState;
  setPicker: (picker: PickerState) => void;
  text: string;
  setText: (text: string) => void;
};

type Box = InboxRouteInput['box'];
type Held = { picker: PickerState; text: string };

export const PICKER_CLOSED: PickerState = { open: false, sharing: null };
const NOTHING_HELD: Held = { picker: PICKER_CLOSED, text: '' };

/**
 * The picker of each list of conversations, held above the list. The list is a screen on a phone
 * and a pane on a wider window, so a window that changes its width draws it anew, and an open picker
 * stays open with what was typed. Null outside Messages' own frame, where a list holds its own.
 */
export const PickerHoldContext = createContext<Record<Box, PickerHold> | null>(null);

function usePicker(): PickerHold {
  const [held, setHeld] = useState(NOTHING_HELD);
  const setPicker = useCallback((picker: PickerState): void => {
    setHeld((before) => ({ ...before, picker }));
  }, []);
  const setText = useCallback((text: string): void => {
    setHeld((before) => ({ ...before, text }));
  }, []);
  return useMemo(() => ({ ...held, setPicker, setText }), [held, setPicker, setText]);
}

/** What the frame of Messages gives `PickerHoldContext`. */
export function usePickers(): Record<Box, PickerHold> {
  const inbox = usePicker();
  const requests = usePicker();
  return useMemo(() => ({ inbox, requests }), [inbox, requests]);
}

/** The picker of the list that shows `box`. */
export function usePickerHold(box: Box): PickerHold {
  const own = usePicker();
  const kept = useContext(PickerHoldContext);
  return kept === null ? own : kept[box];
}
