import type { DiscussionDoor, RoomView, UserSummary } from '@citizenrun/shared';

import { apiError, json } from '@/test/api-stub';
import type { RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type { RoomMessageInput, RoomMessageView } from '../chat-types';

// A room as the server keeps it, for the tests of what reads and writes one: messages by their place,
// a revision for each change, and the answers of the endpoints a room's screen asks.

export const ROOM_ID = '01890000-0000-7000-8000-0000000071a1';
export const SUBJECT = {
  kind: 'office',
  id: '01890000-0000-7000-8000-0000000071a2',
  slug: 'zz-school-board-3',
  name: 'School Board, District 3',
  place: 'Cedar Bend',
  officeTypeId: 'school-board',
  photo: null,
  photoCredit: null,
  standing: 'current',
} as const;
export const MORGAN: UserSummary = fixtureUser({
  id: '01890000-0000-7000-8000-0000000071a3',
  handle: 'morgan.vale',
  name: 'Morgan Vale',
});

export function roomMessage(
  position: number | null,
  more: Partial<RoomMessageView> = {},
): RoomMessageView {
  return {
    id: `01890000-0000-7000-8000-${String(position ?? 0).padStart(12, '0')}`,
    position,
    sendKey: null,
    author: MORGAN,
    own: false,
    sentAt: new Date(Date.parse('2026-12-29T10:00:00.000Z') + (position ?? 0) * 1_000).toISOString(),
    status: 'sent',
    body: `text ${String(position)}`,
    replyTo: null,
    attachment: null,
    shared: null,
    canRemove: false,
    ...more,
  };
}

type Changed = { revision: number; message: RoomMessageView | null; id: string };

export type RoomServer = {
  room: RoomView;
  /** Whether the person is in the room. */
  member: boolean;
  door: DiscussionDoor;
  messages: RoomMessageView[];
  /** Answers in place of the room's own, by "METHOD /path"; null once lets the room answer. */
  instead: Record<string, StubReply | null>;
  /** Adds a message, or changes the one of that place, as somebody else would. */
  put: (message: RoomMessageView) => void;
  /** Takes one away so that this person no longer sees it. */
  take: (id: string) => void;
  /** More has happened than the server hands over as changes. */
  forget: () => void;
  routes: () => StubRoute[];
};

const PAGE = 20;

export function roomServer(count: number, room: Partial<RoomView> = {}): RoomServer {
  const changes: Changed[] = [];
  let oldest = 0;
  const server: RoomServer = {
    room: {
      id: ROOM_ID,
      kind: 'discussion',
      title: SUBJECT.name,
      subject: { ...SUBJECT },
      movedTo: null,
      audience: 'any_member_signed_in',
      epoch: 1,
      role: 'member',
      muted: false,
      lastReadPosition: count,
      latestPosition: count,
      revision: 100,
      send: {
        can: true,
        attachments: ['photo', 'video', 'file'],
        links: true,
        slowModeSeconds: 0,
        nextAt: null,
      },
      memberCount: null,
      ...room,
    },
    member: true,
    door: { state: 'joined', roomId: ROOM_ID, epoch: 1, subject: { ...SUBJECT } },
    messages: Array.from({ length: count }, (_, at) => roomMessage(at + 1)),
    instead: {},
    put: (message) => {
      const revision = server.room.revision + 1;
      server.messages = [
        ...server.messages.filter(({ id }) => id !== message.id),
        message,
      ].sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity));
      server.room = {
        ...server.room,
        revision,
        latestPosition: Math.max(server.room.latestPosition, message.position ?? 0),
      };
      changes.push({ revision, message, id: message.id });
    },
    take: (id) => {
      const revision = server.room.revision + 1;
      server.messages = server.messages.filter((message) => message.id !== id);
      server.room = { ...server.room, revision };
      changes.push({ revision, message: null, id });
    },
    forget: () => {
      oldest = server.room.revision + 1;
      server.room = { ...server.room, revision: oldest };
    },
    routes: () => {
      const path = `/v1/rooms/${ROOM_ID}`;
      const door = `/v1/discussions/office/${SUBJECT.id}`;
      const route = (
        method: StubRoute['method'],
        at: string,
        reply: (request: RecordedRequest) => StubReply,
      ): StubRoute => ({
        method,
        path: at,
        reply: (request) => server.instead[`${method} ${at}`] ?? reply(request),
      });
      const isPlaced = ({ position }: RoomMessageView): boolean => position !== null;
      const members = (reply: (request: RecordedRequest) => StubReply) => (request: RecordedRequest) =>
        server.member ? reply(request) : apiError(404, 'not_found');
      return [
        route('GET', path, () =>
          json(
            200,
            server.member
              ? { access: 'member', room: server.room }
              : { access: 'none', subject: SUBJECT },
          ),
        ),
        route(
          'GET',
          `${path}/messages`,
          members(({ query }) => {
            const all = server.messages.filter(isPlaced);
            const place = (name: string): number => Number(query[name]);
            const at = (test: (position: number) => boolean): number => {
              const found = all.findIndex(({ position }) => test(position ?? 0));
              return found === -1 ? all.length : found;
            };
            let from = Math.max(0, all.length - PAGE);
            let to = all.length;
            if (query['before'] !== undefined) {
              to = at((position) => position >= place('before'));
              from = Math.max(0, to - PAGE);
            } else if (query['after'] !== undefined) {
              from = at((position) => position > place('after'));
              to = Math.min(all.length, from + PAGE);
            } else if (query['around'] !== undefined) {
              const middle = at((position) => position > place('around'));
              from = Math.max(0, middle - PAGE / 2);
              to = Math.min(all.length, middle + PAGE / 2);
            }
            const messages = all.slice(from, to);
            return json(200, {
              messages,
              pending: to === all.length ? server.messages.filter((m) => !isPlaced(m)) : [],
              hasBefore: from > 0,
              hasAfter: to < all.length,
              before: messages[0]?.position ?? null,
              after: messages.at(-1)?.position ?? null,
              revision: server.room.revision,
            });
          }),
        ),
        route(
          'GET',
          `${path}/changes`,
          members(({ query }) => {
            const after = Number(query['after']);
            const { revision, epoch } = server.room;
            if (after < oldest || Number(query['epoch']) !== epoch) {
              return json(200, { changed: [], removedIds: [], revision, more: false, reset: true });
            }
            const last = new Map(
              changes.filter((change) => change.revision > after).map((change) => [change.id, change]),
            );
            const all = [...last.values()];
            return json(200, {
              changed: all.flatMap(({ message }) => (message === null ? [] : [message])),
              removedIds: all.flatMap(({ message, id }) => (message === null ? [id] : [])),
              revision,
              more: false,
              reset: false,
            });
          }),
        ),
        route(
          'POST',
          `${path}/messages`,
          members(({ body }) => {
            const input = body as RoomMessageInput; // what the app sends, by its own type
            const stored = server.messages.find(({ sendKey }) => sendKey === input.sendKey);
            if (stored !== undefined) return json(200, stored);
            const position = server.room.latestPosition + 1;
            const message = roomMessage(position, {
              own: true,
              sendKey: input.sendKey,
              body: input.body ?? null,
              canRemove: true,
            });
            server.put(message);
            return json(201, message);
          }),
        ),
        route(
          'POST',
          `${path}/read`,
          members(({ body }) => json(200, { position: (body as { position: number }).position })),
        ),
        route(
          'PATCH',
          `${path}/me`,
          members(({ body }) => {
            server.room = { ...server.room, muted: (body as { muted: boolean }).muted };
            return json(200, server.room);
          }),
        ),
        route(
          'POST',
          `${path}/leave`,
          members(() => {
            server.member = false;
            server.door = { ...server.door, state: 'left' };
            return json(200, { epoch: 1 });
          }),
        ),
        route('GET', door, () => json(200, server.door)),
        ...([`${path}/rejoin`, `${door}/join`] as const).map((at) =>
          route('POST', at, () => {
            server.member = true;
            server.room = { ...server.room, epoch: server.room.epoch + 1 };
            server.door = { ...server.door, state: 'joined', roomId: ROOM_ID };
            return json(200, server.door);
          }),
        ),
        ...server.messages.map(({ id }) =>
          route('DELETE', `/v1/room-messages/${id}`, () => ({ kind: 'empty', status: 204 })),
        ),
        route('POST', '/v1/chat-attachments/links', ({ body }) =>
          json(200, {
            links: (
              body as { items: { attachmentId: string; variant: string }[] }
            ).items.map((item) => ({
              ...item,
              url: `https://media.example.test/${item.attachmentId}`,
              expiresAt: '2099-01-01T00:00:00.000Z',
            })),
          }),
        ),
      ];
    },
  };
  return server;
}
