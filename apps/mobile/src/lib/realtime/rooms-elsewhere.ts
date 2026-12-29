import { WS_CLOSE } from '@citizenrun/shared';
import type { QueryClient } from '@tanstack/react-query';

import { liveRooms } from './live-rooms';
import type { RoomsReader } from './live-rooms';
import { refreshChats } from './refresh';

/** Between two reads that a crowded group asks for. */
const EVERY_MS = 5_000;
/** A server spreads its readers over this much time at most. */
const SPREAD_MOST_MS = 60_000;

/**
 * The reader of rooms while no page of Chats is open. It tells the server that this app knows the
 * frames of rooms, and has the count in the menu read as something moves in one of them. The rest is
 * the business of a page of Chats, which reads for itself.
 */
export function createRoomsElsewhere(client: QueryClient): RoomsReader & { stop: () => void } {
  let coming: { timer: ReturnType<typeof setTimeout>; due: number } | null = null;
  let readAt = -Infinity;
  // A server that does not know the frame closes the connection over it: it is told once.
  let isKnown = true;

  /** One read for all that is said meanwhile, at the earliest time of them. */
  const readIn = (wait: number): void => {
    const due = Math.max(Date.now() + wait, readAt + EVERY_MS);
    if (coming !== null) {
      if (coming.due <= due) return;
      clearTimeout(coming.timer);
    }
    coming = {
      due,
      timer: setTimeout(() => {
        coming = null;
        readAt = Date.now();
        refreshChats(client);
      }, due - Date.now()),
    };
  };
  return {
    opened: () => {
      if (isKnown) liveRooms.send(JSON.stringify({ type: 'watch', roomId: null, seq: 0 }));
    },
    closed: (code) => {
      if (code === WS_CLOSE.badFrame) isKnown = false;
    },
    frame: (raw) => {
      if (typeof raw !== 'object' || raw === null || !('type' in raw)) return;
      switch (raw.type) {
        case 'room': {
          const spread = 'spreadMs' in raw && typeof raw.spreadMs === 'number' ? raw.spreadMs : 0;
          readIn(Math.random() * Math.min(Math.max(spread, 0), SPREAD_MOST_MS));
          return;
        }
        case 'room_out':
          // Nothing of a room stays on the device once it is closed to the person.
          if ('roomId' in raw && typeof raw.roomId === 'string') {
            client.removeQueries({ queryKey: ['/v1/rooms', raw.roomId] });
          }
          readIn(0);
          return;
        case 'rooms_reset':
          client.removeQueries({ queryKey: ['/v1/rooms'] });
          readIn(0);
          return;
        default:
          // The answer to the watch says nothing here.
          return;
      }
    },
    stop: () => {
      if (coming !== null) clearTimeout(coming.timer);
      coming = null;
    },
  };
}
