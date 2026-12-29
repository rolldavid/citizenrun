import { loadMessageCatalogs } from '@citizenrun/shared';

import { onDemand } from '@/lib/on-demand';

/** Loads what draws a ready room, as `./thread-ready-loader` does for a conversation of two (D-448). */
export const { load: loadRoomReady, useParts: useRoomReady } = onDemand(async () => {
  const [parts] = await Promise.all([import('./room-ready'), loadMessageCatalogs()]);
  return parts;
});
