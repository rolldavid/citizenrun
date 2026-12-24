import { createContext } from 'react';

/**
 * What starts a new message, for the pane beside the list of conversations: the list holds the
 * picker, so it says how to open it. Null while the list is on its way and while messages are
 * paused.
 */
export const NewMessageContext = createContext<(() => void) | null>(null);
