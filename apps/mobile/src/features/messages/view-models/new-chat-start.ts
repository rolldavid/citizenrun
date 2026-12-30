import type { SharedItem } from '@citizenrun/shared';
import { createContext } from 'react';

/** What New chat was opened with: something of the app to send, or nothing. */
export type StartNewChat = (sharing?: SharedItem) => void;

/**
 * Opens New chat. The frame of Messages holds the sheet, over the list and the open chat, so it
 * stays as it is while the window changes its width. Null outside that frame.
 */
export const NewChatContext = createContext<StartNewChat | null>(null);
