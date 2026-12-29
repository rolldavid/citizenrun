// The addresses of Chats (D-1175). Every link of the app into a conversation is made here.

export const CHATS_PATH = '/chats';
export const CHAT_REQUESTS_PATH = '/chats/requests';
/** The inbox with its picker open, for something to send. */
export const CHATS_SHARE_PATH = '/chats?share=1';

const DM = '/chats/dm/';
const NEW_PAIR = 'to-';

export function dmPath(conversationId: string): string {
  return `${DM}${conversationId}`;
}

/** The conversation with somebody the person has never written to. */
export function newDmPath(userId: string): string {
  return `${DM}${NEW_PAIR}${userId}`;
}

/** The last part of a conversation's address: its id, or the pair; null for any other page. */
export function dmSegmentOf(path: string): string | null {
  const rest = path.startsWith(DM) ? path.slice(DM.length) : '';
  return rest === '' || rest.includes('/') ? null : rest;
}

/** Whether `path` opens the chat with this id: a conversation, a group or a discussion. */
export function opensChat(path: string, id: string): boolean {
  return /^\/chats\/(dm|group|discussion)\/([^/]+)$/.exec(path)?.[2] === id;
}

/** Who a conversation that does not exist yet is with. */
export function newDmUserOf(path: string): string | null {
  const segment = dmSegmentOf(path);
  return segment?.startsWith(NEW_PAIR) === true ? segment.slice(NEW_PAIR.length) : null;
}
