import { ctx as routeContext } from 'expo-router/_ctx';

import { loadRoomReady, loadThreadReady } from './ready-parts';

// From app/, as the router names its files.
const ROUTE_FILES = [
  './messages/[id].tsx',
  './messages/discussion/[id].tsx',
  './messages/group/[id].tsx',
];

/** Asks for the code of the routes of a chat and of what draws one. What does not come is asked for again by the chat. */
export function loadThreadCode(): void {
  for (const file of ROUTE_FILES) {
    Promise.resolve(file)
      .then(routeContext)
      .catch(() => undefined);
  }
  loadThreadReady().catch(() => undefined);
  loadRoomReady().catch(() => undefined);
}
