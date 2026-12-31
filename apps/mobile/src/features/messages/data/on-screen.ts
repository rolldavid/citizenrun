import { AskedError } from '@citizenrun/messaging/protected/client';
import type {
  ChatView as ClientChat,
  LineView as ClientLine,
  ProtectedChats as Client,
} from '@citizenrun/messaging/protected/client';

import type { ChatOnScreen, ChatView, LineView, ProtectedChats } from '@/lib/protected-chats';

// The calls of a screen name the chat together with the person whose name stands over it. This build of
// the client takes an id alone and numbers its lines: here one is turned into the other.

const onScreenOf = ({ kind, chat, other }: ClientChat): ChatOnScreen =>
  kind === 'dm' ? { kind, chat, person: other } : { kind: 'group', chat };

const chatOf = (chat: ClientChat): ChatView => ({ ...chat, onScreen: onScreenOf(chat) });

function lineOf(line: ClientLine, { chat, otherReadPlace }: ClientChat): LineView {
  if (line.type !== 'text') return { ...line, stands: { chat, order: line.order, place: null } };
  const { place, isOwn, state, mayBeUnread } = line;
  return {
    ...line,
    stands: { chat, order: line.order, place },
    isSeen:
      isOwn &&
      state === 'sent' &&
      !mayBeUnread &&
      place !== null &&
      otherReadPlace !== null &&
      place <= otherReadPlace,
  };
}

function sureOf(chat: ChatOnScreen, view: ClientChat): void {
  if (chat.kind === 'dm' && view.other !== chat.person) throw new AskedError('wrong_person');
}

export function forScreens(client: Client): ProtectedChats {
  /** The chat an id leads to now; fails where it is with somebody else than the screen says. */
  const now = async (chat: ChatOnScreen): Promise<ClientChat | null> => {
    const view = await client.thread({ chat: chat.chat, before: null, limit: 1 });
    if (view !== null) sureOf(chat, view.chat);
    return view?.chat ?? null;
  };
  return {
    ...client,
    list: async () => (await client.list(null)).map(chatOf),
    thread: async ({ chat, before, limit }) => {
      const id = chat.chat;
      const view = await client.thread({ chat: id, before: before?.order ?? null, limit });
      if (view === null) return null;
      sureOf(chat, view.chat);
      // A line of the chat that was there before says nothing of where this one goes on.
      if (before !== null && before.chat !== view.chat.chat) {
        return { ...view, chat: chatOf(view.chat), lines: [], hasBefore: false };
      }
      return {
        ...view,
        chat: chatOf(view.chat),
        lines: view.lines.map((line) => lineOf(line, view.chat)),
      };
    },
    chatWith: async ({ person }) => ({
      kind: 'dm',
      chat: await client.chatWith({ person }),
      person,
    }),
    send: ({ chat, ...text }) =>
      client.send({ ...text, chat: chat.chat, person: chat.kind === 'dm' ? chat.person : null }),
    remove: async ({ chat, message }) => {
      await now(chat);
      return client.remove({ chat: chat.chat, message });
    },
    markRead: async ({ chat, upTo }) => {
      if (upTo.place === null) return null;
      // The places of one chat are none of another, also where the first goes on as the second.
      if ((await now(chat))?.chat !== upTo.chat) return null;
      return client.markRead({ chat: chat.chat, place: upTo.place });
    },
    deleteChat: async ({ chat }) => {
      await now(chat);
      return client.deleteChat({ chat: chat.chat });
    },
    accept: async ({ chat }) => {
      await now(chat);
      return client.accept({ chat: chat.chat });
    },
  };
}
