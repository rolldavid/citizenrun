import type { ChatKind } from '../data/chat-types';

// The addresses of Chats. Every link of this feature into a chat is made here.

export const CHATS_PATH = '/messages';
export const CHAT_REQUESTS_PATH = '/messages/requests';
export const CAMPAIGNS_PATH = '/campaigns';
export const EXPLORE_PATH = '/explore';

const ROOMS = { group: `${CHATS_PATH}/group/`, discussion: `${CHATS_PATH}/discussion/` } as const;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function chatPath(kind: ChatKind, id: string): string {
  return kind === 'dm' ? `${CHATS_PATH}/${id}` : `${ROOMS[kind]}${id}`;
}

/** The chat an address opens. Null for the lists, and for a pair that has no conversation yet. */
export function chatOf(path: string): { kind: ChatKind; id: string } | null {
  const bare = path.length > 1 ? path.replace(/\/+$/, '') : path;
  for (const kind of ['group', 'discussion'] as const) {
    if (bare.startsWith(ROOMS[kind])) {
      const id = bare.slice(ROOMS[kind].length);
      return ID.test(id) ? { kind, id } : null;
    }
  }
  const id = bare.startsWith(`${CHATS_PATH}/`) ? bare.slice(CHATS_PATH.length + 1) : '';
  return ID.test(id) ? { kind: 'dm', id } : null;
}
