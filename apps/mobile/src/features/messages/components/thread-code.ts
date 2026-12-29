import { ctx as routeContext } from 'expo-router/_ctx';

import { loadChatParts } from './ready-parts';

// From app/, as the router names its files.
const ROUTE_FILES = [
  './chats/dm/[id].tsx',
  './chats/discussion/[id].tsx',
  './chats/group/[id].tsx',
];

/**
 * Asks for the code of the routes of a chat and of what draws one. What does not come is asked for again
 * by the chat.
 */
export function loadThreadCode(): void {
  for (const file of ROUTE_FILES) {
    Promise.resolve(file)
      .then(routeContext)
      .catch(() => undefined);
  }
  loadChatParts().catch(() => undefined);
}
