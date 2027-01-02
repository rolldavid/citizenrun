import { useMemo } from 'react';

import { hasWaiting } from './private-chats-note';

/** Whether a text of that person waits on this device, as it is when a question about it comes up. */
export const useHasWaiting = (person: string | null, isAsked: boolean): boolean =>
  useMemo(() => isAsked && person !== null && hasWaiting(person), [isAsked, person]);
