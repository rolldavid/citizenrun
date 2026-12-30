import { ApiError } from '@citizenrun/shared';
import type { RoomAccess, RoomMessageView, RoomView } from '@citizenrun/shared';
import { ROOM_REPLY_PREVIEW_MAX } from '@citizenrun/shared/rooms';
import type { QueryClient } from '@tanstack/react-query';

import { isAppFocused } from '@/lib/app-activity';
import { holdLive } from '@/lib/realtime/live-session';
import { whenFree } from '@/lib/when-free';

import { withNewest } from './chats-list';
import type { ChatsList } from './chats-list';
import { roomRequests } from './room-requests';
import type { RoomPart } from './room-requests';
import { changeWindow, loseRoom, roomKeys } from './room-store';
import { newestOf, oldestOf, windowOf, withChanges, withNewer, withOlder } from './room-window';
import type { RoomWindow } from './room-window';
import { chatsKeys, pauseLeft } from './use-chats';
import { forgetArrived } from './use-room-sends';

/** Pages of changes read one after the other; what is left waits for the next time. */
const CHANGES_ROUNDS = 5;
/** How often a page is asked for that is older than what is known of the room, and the pause between. */
const PAGE_TRIES = 3;
const PAGE_PAUSE_MS = 1_000;
/** The pause after questions that came to nothing: it grows, and half of it is chance. */
const REST_MS = 10_000;
const REST_MOST_MS = 5 * 60_000;
/** A handle as it is written. */
const AT = '@';

export type Edge = 'idle' | 'loading' | 'error';
export type Edges = { older: Edge; newer: Edge };
export const IDLE_EDGES: Edges = { older: 'idle', newer: 'idle' };

/** Where the reader is: at the newest message, or by the message at `position`. */
export type Reader = { atEnd: boolean; position: number | null };

export type RoomLive = {
  /** The part of the room that belongs on screen now, asked for at the start and after a block. */
  first: (from: number | null, signal: AbortSignal) => Promise<RoomWindow>;
  /**
   * Puts another part in place of the one held: around a place, or the newest. Null where it did not
   * come; the part that is held by then where another one was asked for meanwhile.
   */
  goTo: (place: number | null) => Promise<RoomWindow | null>;
  older: () => void;
  newer: () => void;
  /** Asks what has changed, now or as soon as the server wants to be asked again. */
  catchUp: () => Promise<void>;
  /** The person or the network came back: the pause after a failure is over, one the server asked for is not. */
  comeBack: () => void;
  /** What was read is out of date: whether one may write, and the part around the reader. */
  renew: () => Promise<void>;
  setReader: (reader: Reader) => void;
  setEpoch: (epoch: RoomView['epoch']) => void;
  begin: () => void;
  stop: () => void;
};

/** The list beside an open room has its last words as they come, and does not wait for its own turn. */
function tellList(client: QueryClient, roomId: string, changed: readonly RoomMessageView[]): void {
  const window = client.getQueryData<RoomWindow>(roomKeys.messages(roomId));
  const access = client.getQueryData<RoomAccess>(roomKeys.access(roomId));
  const last = window?.hasAfter === false ? window.messages.at(-1) : undefined;
  if (last?.status !== 'sent' || access?.access !== 'member') return;
  if (!changed.some(({ id }) => id === last.id)) return;
  const { author, own, body, attachment, shared, sentAt } = last;
  const preview = {
    author: own || author === null ? null : (author.name ?? AT + author.handle),
    own,
    // As the server shortens it: whole characters, on one line.
    text:
      body === null
        ? null
        : Array.from(body.replace(/\s+/gu, ' ')).slice(0, ROOM_REPLY_PREVIEW_MAX).join(''),
    attachment: attachment?.kind ?? null,
    shared: shared !== null,
  };
  client.setQueriesData<ChatsList>({ queryKey: chatsKeys.lists() }, (list) =>
    list === undefined
      ? list
      : withNewest(list, access.room.kind, roomId, { preview, activityAt: sentAt }),
  );
}

/**
 * Reads one open room: further in both directions, and what changes in it. No page is read twice:
 * changes come by their number, and where there were too many, the part around the reader is read
 * anew. An answer that comes after its part was replaced, or after the account went, changes nothing.
 */
export function createRoomLive(
  client: QueryClient,
  roomId: string,
  setEdges: (change: (edges: Edges) => Edges) => void,
): RoomLive {
  const queryKey = roomKeys.messages(roomId);
  let reader: Reader = { atEnd: true, position: null };
  let epoch = 0;
  // A part that is read anew makes every page asked for before it one of another part.
  let part = 0;
  let isLive = holdLive(client);
  // Between begin and stop: what fails outside of that is not asked again by itself.
  let isRunning = false;
  let busy = false;
  let again = false;
  let waitUntil = 0;
  let restUntil = 0;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const asking = { older: false, newer: false };
  const read = (): RoomWindow | undefined => client.getQueryData<RoomWindow>(queryKey);

  const failed = (error: unknown): void => {
    if (!isLive()) return;
    const pause = pauseLeft(error, Date.now(), Date.now());
    if (pause > 0) waitUntil = Date.now() + pause;
    if (error instanceof ApiError && error.code === 'not_found') {
      part += 1;
      loseRoom(client, roomId);
    }
  };

  const goTo = async (place: number | null): Promise<RoomWindow | null> => {
    part += 1;
    const mine = part;
    setEdges(() => IDLE_EDGES);
    try {
      const page = await whenFree(
        () => roomRequests.messages(roomId, place === null ? 'newest' : { around: place }),
        () => part === mine && isLive(),
      );
      if (!isLive()) return null;
      if (part !== mine) return read() ?? null;
      const window = windowOf(page);
      const known = read()?.revision ?? 0;
      client.setQueryData<RoomWindow>(queryKey, window);
      forgetArrived(client, [...page.messages, ...page.pending]);
      // It may hold words that were taken back since: the changes after it are asked for at once.
      if (page.revision < known) await catchUp();
      return window;
    } catch (error) {
      if (part !== mine && isLive()) return read() ?? null;
      failed(error);
      return null;
    }
  };

  const turn = async (side: 'older' | 'newer', asked: RoomPart): Promise<void> => {
    const mine = part;
    setEdges((now) => ({ ...now, [side]: 'loading' }));
    let edge: Edge = 'idle';
    try {
      for (let turns = 1; ; turns += 1) {
        const page = await whenFree(
          () => roomRequests.messages(roomId, asked),
          () => part === mine && isLive(),
        );
        if (part !== mine || !isLive()) return;
        // One read before the changes that are known may hold words that were taken back since.
        if (page.revision >= (read()?.revision ?? 0)) {
          changeWindow(client, roomId, (held) =>
            side === 'older' ? withOlder(held, page) : withNewer(held, page),
          );
          forgetArrived(client, page.messages);
          break;
        }
        if (turns === PAGE_TRIES) throw new Error('the page is older than the room');
        await new Promise((resolve) => setTimeout(resolve, PAGE_PAUSE_MS));
        if (part !== mine || !isLive()) return;
      }
    } catch (error) {
      failed(error);
      edge = 'error';
    }
    if (part === mine) setEdges((now) => ({ ...now, [side]: edge }));
  };

  const further = (side: 'older' | 'newer'): void => {
    const held = read();
    if (held === undefined || asking[side]) return;
    const place = side === 'older' ? oldestOf(held) : newestOf(held);
    if (place === null || !(side === 'older' ? held.hasBefore : held.hasAfter)) return;
    asking[side] = true;
    void turn(side, side === 'older' ? { before: place } : { after: place }).finally(() => {
      asking[side] = false;
    });
  };

  const renew = async (): Promise<void> => {
    void client.invalidateQueries({ queryKey: roomKeys.access(roomId) });
    await goTo(reader.atEnd ? null : reader.position);
  };

  const rounds = async (): Promise<void> => {
    for (let round = 0; round < CHANGES_ROUNDS; round += 1) {
      const held = read();
      if (held === undefined) return;
      const mine = part;
      const answer = await whenFree(
        () => roomRequests.changes(roomId, held.revision, epoch),
        () => part === mine && isLive(),
      );
      if (part !== mine || !isLive()) return;
      if (answer.reset) {
        await renew();
        return;
      }
      failures = 0;
      changeWindow(client, roomId, (now) => withChanges(now, answer, reader));
      tellList(client, roomId, answer.changed);
      forgetArrived(client, answer.changed);
      if (!answer.more) return;
    }
  };

  async function catchUp(): Promise<void> {
    if (busy) {
      again = true;
      return;
    }
    if (read() === undefined || !isLive()) return;
    const wait = Math.max(waitUntil, restUntil) - Date.now();
    if (wait > 0) {
      if (!isRunning) return;
      timer ??= setTimeout(() => {
        timer = null;
        // Whoever comes back to the app asks then.
        if (isAppFocused()) void catchUp();
      }, wait);
      return;
    }
    busy = true;
    try {
      await rounds();
    } catch (error) {
      failed(error);
      restUntil =
        Date.now() + Math.min(REST_MOST_MS, REST_MS * 2 ** failures) * (0.5 + 0.5 * Math.random());
      failures += 1;
    } finally {
      busy = false;
    }
    if (again) {
      again = false;
      await catchUp();
    }
  }

  return {
    first: async (from, signal) => {
      // Asked for again, as after a block: the part around the reader, who stays where they are.
      const place = read() === undefined ? from : reader.atEnd ? null : reader.position;
      part += 1;
      const asked = place === null ? 'newest' : { around: place };
      const page = await whenFree(
        () => roomRequests.messages(roomId, asked, signal),
        () => !signal.aborted,
      );
      forgetArrived(client, [...page.messages, ...page.pending]);
      if (page.revision < (read()?.revision ?? 0)) {
        // As in goTo, once this answer stands.
        setTimeout(() => {
          void catchUp();
        }, 0);
      }
      return windowOf(page);
    },
    goTo,
    older: () => {
      further('older');
    },
    newer: () => {
      further('newer');
    },
    catchUp,
    comeBack: () => {
      restUntil = 0;
      failures = 0;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
    renew,
    setReader: (next) => {
      reader = next;
    },
    setEpoch: (next) => {
      epoch = next;
    },
    begin: () => {
      isRunning = true;
      isLive = holdLive(client);
    },
    stop: () => {
      isRunning = false;
      again = false;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
