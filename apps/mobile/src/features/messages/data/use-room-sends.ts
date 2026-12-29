import { ApiError, apiResponseStatus, SessionOverError } from '@citizenrun/shared';
import type { ErrorCode, SharedItem } from '@citizenrun/shared';
import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import type { MutationCache, QueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { isAppOnline } from '@/lib/app-activity';
import { liveKeys } from '@/lib/realtime/query-keys';
import { holdSession } from '@/lib/session-generation';
import { busyFor } from '@/lib/when-free';

import type { LocalAttachment, RoomMessageInput, RoomMessageView, RoomReply } from './chat-types';
import { noteSent, releaseLocalFile } from './local-files';
import { roomRequests } from './room-requests';
import { isGone, withSent } from './room-window';
import type { RoomWindow } from './room-window';
import { changeRoom, changeWindow, roomKeys } from './room-store';

// What one writes into a room is drawn from its mutation until the server has answered. Its text
// lives in the mutation's variables alone, and reaches no log and no error report.

/** One message on its way. `input.sendKey` stays the same for every try, so it is stored once. */
export type RoomSend = {
  roomId: string;
  input: RoomMessageInput;
  local: {
    sentAt: string;
    replyTo: RoomReply | null;
    shared: SharedItem | null;
    attachment: LocalAttachment | null;
  };
};

export type RoomSendState = {
  send: RoomSend;
  status: 'pending' | 'error';
  /** Null where no answer came. */
  errorCode: ErrorCode | null;
  /** Refused because what it answers is gone: the next try is no answer any more. */
  isReplyRefused: boolean;
};

const SEND_KEY = ['roomSend'] as const;
/** A crowded room is asked for about a minute: until then the message is still on its way. */
const BUSY_TRIES = 14;
const RETRY_AFTER_MS = [1_000, 2_000, 4_000] as const;
/** A pause longer than this is told, not waited for. */
const LONGEST_WAIT_MS = 10_000;

function statusOf(error: unknown): number | null {
  return error instanceof ApiError ? (apiResponseStatus(error) ?? error.status) : null;
}

/** The refusals that a wait does not change: a room at rest, and one with a pause between messages. */
const FINAL: readonly string[] = ['room_paused', 'slow_mode', 'daily_limit_reached'];

function waitOf(failures: number, error: unknown): number {
  const named = error instanceof ApiError ? error.retryAfterSeconds : null;
  return named === null
    ? (RETRY_AFTER_MS[failures] ?? RETRY_AFTER_MS[2])
    : Math.max(1, named) * 1_000;
}

/** Three more tries after a lost connection, a busy server or a short limit; none while offline. */
export function roomSendRetry(failures: number, error: unknown): boolean {
  if (error instanceof SessionOverError) return false;
  if (!isAppOnline()) return false;
  if (busyFor(error) !== null) return failures < BUSY_TRIES;
  if (failures >= RETRY_AFTER_MS.length) return false;
  if (error instanceof ApiError && FINAL.includes(error.code)) return false;
  const status = statusOf(error);
  const mayPass = status === null || status >= 500 || status === 429;
  return mayPass && waitOf(failures, error) <= LONGEST_WAIT_MS;
}

// The session each message was written in. A try waits, and what one person wrote is never sent in the
// session of the next.
const writtenIn = new WeakMap<RoomSend, () => boolean>();

type AnyMutation = ReturnType<MutationCache['getAll']>[number];

function sendOf(mutation: AnyMutation): RoomSend {
  return mutation.state.variables as RoomSend; // only useRoomSends makes mutations of this key
}

/** The server knows no such message to answer, for this person. */
function isReplyRefused(error: unknown): boolean {
  return error instanceof ApiError && error.fields['replyToId'] !== undefined;
}

function failedSends(client: QueryClient, sendKey: string): AnyMutation[] {
  return client.getMutationCache().findAll({
    mutationKey: SEND_KEY,
    status: 'error',
    predicate: (mutation) => sendOf(mutation).input.sendKey === sendKey,
  });
}

/** One that failed for want of an answer did arrive: its copy on this device goes. */
export function forgetArrived(client: QueryClient, messages: readonly RoomMessageView[]): void {
  for (const { sendKey } of messages) {
    if (sendKey === null) continue;
    const failed = failedSends(client, sendKey);
    if (failed.length === 0) continue;
    for (const mutation of failed) client.getMutationCache().remove(mutation);
    noteSent(sendKey);
  }
}

/** The message stands in the room, the sender has read it, and its chat moves up in the inbox. */
function stored(client: QueryClient, roomId: string, message: RoomMessageView): void {
  changeWindow(client, roomId, (window) => withSent(window, message));
  const { position } = message;
  if (position !== null) {
    changeRoom(client, roomId, (room) => ({
      ...room,
      lastReadPosition: Math.max(room.lastReadPosition, position),
      latestPosition: Math.max(room.latestPosition, position),
    }));
  }
  void client.invalidateQueries({ queryKey: liveKeys.chats(), refetchType: 'active' });
}

export type RoomSends = {
  send: (send: RoomSend) => void;
  /** The same message once more, as the membership is now. */
  retry: (sendKey: string, epoch: number) => void;
  discard: (sendKey: string) => void;
};

/** Sends into one room, one after the other, so that they stand there in the order they were written. */
export function useRoomSends(roomId: string): RoomSends {
  const client = useQueryClient();
  const { mutate } = useMutation<RoomMessageView, unknown, RoomSend>({
    mutationKey: SEND_KEY,
    mutationFn: (send) =>
      writtenIn.get(send)?.() === false
        ? Promise.reject(new SessionOverError())
        : roomRequests.send(send.roomId, send.input),
    scope: { id: `room:${roomId}` },
    retry: roomSendRetry,
    retryDelay: waitOf,
    networkMode: 'always',
    // One that failed stays until it is sent again or dropped.
    gcTime: Infinity,
    onSuccess: (message, { roomId: id, input }) => {
      noteSent(input.sendKey);
      stored(client, id, message);
    },
    onError: (error, { roomId: id, input }) => {
      if (error instanceof SessionOverError) {
        // It went with its session, and what it held goes too.
        releaseLocalFile(input.sendKey);
        return;
      }
      // Whether one may write may have changed.
      void client.invalidateQueries({ queryKey: roomKeys.access(id), refetchType: 'active' });
    },
  });
  const begin = useCallback(
    (send: RoomSend) => {
      writtenIn.set(send, holdSession());
      mutate(send);
    },
    [mutate],
  );
  const drop = useCallback(
    (sendKey: string): RoomSend | null => {
      const failed = failedSends(client, sendKey);
      for (const mutation of failed) client.getMutationCache().remove(mutation);
      const [first] = failed;
      if (first === undefined) return null;
      const send = sendOf(first);
      const { replyTo } = send.local;
      const window = client.getQueryData<RoomWindow>(roomKeys.messages(send.roomId));
      const isAnswerGone =
        replyTo !== null &&
        window !== undefined &&
        isGone(window, { id: replyTo.messageId, position: replyTo.position });
      if (!isAnswerGone && !isReplyRefused(first.state.error)) return send;
      const { replyToId: _, ...input } = send.input;
      return { ...send, input, local: { ...send.local, replyTo: null } };
    },
    [client],
  );
  return useMemo(
    () => ({
      send: begin,
      retry: (sendKey, epoch) => {
        const send = drop(sendKey);
        if (send !== null) begin({ ...send, input: { ...send.input, epoch } });
      },
      discard: (sendKey) => {
        drop(sendKey);
        releaseLocalFile(sendKey);
      },
    }),
    [begin, drop],
  );
}

/** What is on its way into a room or did not get there, in the order it was written. */
export function useSendsOf(roomId: string): readonly RoomSendState[] {
  const states = useMutationState<RoomSendState | null>({
    filters: {
      mutationKey: SEND_KEY,
      predicate: (mutation) => sendOf(mutation).roomId === roomId,
    },
    select: (mutation) => {
      const { status, error } = mutation.state;
      if (status !== 'pending' && status !== 'error') return null;
      return {
        send: sendOf(mutation),
        status,
        errorCode: status === 'error' && error instanceof ApiError ? error.code : null,
        isReplyRefused: status === 'error' && isReplyRefused(error),
      };
    },
  });
  return useMemo(
    () =>
      states
        .filter((state): state is RoomSendState => state !== null)
        // The key is made as the message is written, and sorts by that time.
        .sort((a, b) => (a.send.input.sendKey < b.send.input.sendKey ? -1 : 1)),
    [states],
  );
}
