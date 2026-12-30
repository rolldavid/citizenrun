import { apiFetch } from '@citizenrun/shared';
import type { DiscussionDoor, DiscussionSubject, RoomAccess, RoomView } from '@citizenrun/shared';

import type {
  AttachmentLink,
  AttachmentLinkInput,
  ChatsFilter,
  ChatsPage,
  ChatsUnread,
  RoomChanges,
  RoomMessageInput,
  RoomMessageView,
  RoomMessagesPage,
} from './chat-types';

/** The office or the person a discussion is about. */
export type SubjectRef = Pick<DiscussionSubject, 'kind' | 'id'>;

/** Which messages of a room: those around a place, before or after it, or the newest. */
export type RoomPart = { before: number } | { after: number } | { around: number } | 'newest';

const JSON_BODY = { 'Content-Type': 'application/json' } as const;

/** A request that writes, with what it carries. */
export function sends(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: JSON_BODY, body: JSON.stringify(body) };
}

// The requests of Chats, through the client's own fetch with the wire's types. One object, so that
// what asks for them can be tested without a server.

export const roomRequests = {
  chats(filter: ChatsFilter, cursor: string | null, signal?: AbortSignal): Promise<ChatsPage> {
    const query = new URLSearchParams({ filter, ...(cursor === null ? {} : { cursor }) });
    return apiFetch<ChatsPage>(`/v1/chats?${query.toString()}`, {
      method: 'GET',
      ...(signal === undefined ? {} : { signal }),
    });
  },
  unread(signal?: AbortSignal): Promise<ChatsUnread> {
    return apiFetch<ChatsUnread>('/v1/chats/unread', {
      method: 'GET',
      ...(signal === undefined ? {} : { signal }),
    });
  },
  room(id: string, signal?: AbortSignal): Promise<RoomAccess> {
    return apiFetch<RoomAccess>(`/v1/rooms/${id}`, {
      method: 'GET',
      ...(signal === undefined ? {} : { signal }),
    });
  },
  door({ kind, id }: SubjectRef, signal?: AbortSignal): Promise<DiscussionDoor> {
    return apiFetch<DiscussionDoor>(`/v1/discussions/${kind}/${id}`, {
      method: 'GET',
      ...(signal === undefined ? {} : { signal }),
    });
  },
  join({ kind, id }: SubjectRef): Promise<DiscussionDoor> {
    return apiFetch<DiscussionDoor>(`/v1/discussions/${kind}/${id}/join`, sends('POST'));
  },
  leave(id: string, epoch: number): Promise<{ epoch: number }> {
    return apiFetch<{ epoch: number }>(`/v1/rooms/${id}/leave`, sends('POST', { epoch }));
  },
  rejoin(id: string, epoch: number): Promise<DiscussionDoor> {
    return apiFetch<DiscussionDoor>(`/v1/rooms/${id}/rejoin`, sends('POST', { epoch }));
  },
  messages(id: string, part: RoomPart, signal?: AbortSignal): Promise<RoomMessagesPage> {
    const query = new URLSearchParams(
      part === 'newest'
        ? {}
        : Object.entries(part).map(([name, place]) => [name, String(place)] as [string, string]),
    );
    const asked = query.toString();
    return apiFetch<RoomMessagesPage>(
      `/v1/rooms/${id}/messages${asked === '' ? '' : `?${asked}`}`,
      { method: 'GET', ...(signal === undefined ? {} : { signal }) },
    );
  },
  changes(id: string, after: number, epoch: number): Promise<RoomChanges> {
    const query = new URLSearchParams({ after: String(after), epoch: String(epoch) });
    return apiFetch<RoomChanges>(`/v1/rooms/${id}/changes?${query.toString()}`, { method: 'GET' });
  },
  send(id: string, input: RoomMessageInput): Promise<RoomMessageView> {
    return apiFetch<RoomMessageView>(`/v1/rooms/${id}/messages`, sends('POST', input));
  },
  remove(messageId: string): Promise<void> {
    return apiFetch<undefined>(`/v1/room-messages/${messageId}`, sends('DELETE'));
  },
  read(id: string, epoch: number, position: number): Promise<{ position: number }> {
    return apiFetch<{ position: number }>(
      `/v1/rooms/${id}/read`,
      sends('POST', { epoch, position }),
    );
  },
  setMuted(id: string, muted: boolean): Promise<RoomView> {
    return apiFetch<RoomView>(`/v1/rooms/${id}/me`, sends('PATCH', { muted }));
  },
  links(items: readonly AttachmentLinkInput[]): Promise<{ links: AttachmentLink[] }> {
    return apiFetch<{ links: AttachmentLink[] }>(
      '/v1/chat-attachments/links',
      sends('POST', { items }),
    );
  },
};
