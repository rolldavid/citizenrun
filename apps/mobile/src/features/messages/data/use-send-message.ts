import { ApiError, apiResponseStatus, SessionOverError } from '@citizenrun/shared';
import type { ErrorCode, MessageInput, MessageView, SharedItem } from '@citizenrun/shared';
import {
  getListMessagesInfiniteQueryKey,
  getSendMessageMutationKey,
  getStartConversationMutationKey,
  sendMessage,
} from '@citizenrun/shared/api';
import type { SendMessageBody } from '@citizenrun/shared/api';
import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import type { InfiniteData, MutationCache, QueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { isAppOnline } from '@/lib/app-activity';
import { isPrivateOnly, noteRefused } from '@/lib/protected-chats';
import { liveSocket } from '@/lib/realtime/live-thread';
import { oweWhole, pageReads } from '@/lib/realtime/page-reads-holder';
import { liveKeys } from '@/lib/realtime/query-keys';
import { readAgain } from '@/lib/realtime/read-again';
import { refreshConversation, refreshConversationLists } from '@/lib/realtime/refresh';
import { holdSession } from '@/lib/session-generation';
import { storage } from '@/platform/storage';

import type { LocalAttachment } from './chat-types';
import { noteSent, releaseLocalFile } from './local-files';
import type { MessagePage } from './use-thread';

// L-optimistic-send. A sent message is drawn from its mutation (TanStack's "UI variables" style,
// D-179): nothing enters the query cache before the server answers. The message text lives only in
// the mutation's variables; it never reaches a log, an error or an error report.

/** The variables of one send, kept unchanged for its whole life. */
export type LocalSend = {
  conversationId: string | null; // E-MSG-05's conversation; null for a first message to a new pair (E-MSG-02)
  recipientId: string | null; // the other member: set for E-MSG-02, and for E-MSG-05 too (so a thread finds both)
  input: MessageInput; // id from newId() once per tap
  local: {
    attachment: LocalAttachment | null; // what goes with it, for the pending bubble
    sharing: SharedItem | null; // the shared item, for the pending bubble
  };
};
export type LocalSendState = {
  variables: LocalSend;
  status: 'pending' | 'error';
  errorCode: ErrorCode | null;
  submittedAt: number;
};

export const SEND_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const; // L-optimistic-send

/** The mutation keys of E-MSG-05 and E-MSG-02: the keys the generated mutation options set. */
export const SEND_MESSAGE_KEY: readonly unknown[] = getSendMessageMutationKey();
export const START_CONVERSATION_KEY: readonly unknown[] = getStartConversationMutationKey();

/** E-MSG-05 and E-MSG-02's body: the input with only the keys it holds. */
export function messageBody(input: MessageInput): SendMessageBody {
  return {
    id: input.id,
    ...(input.body === undefined ? {} : { body: input.body }),
    ...(input.uploadKey === undefined ? {} : { uploadKey: input.uploadKey }),
    ...(input.attachmentUploadId === undefined
      ? {}
      : { attachmentUploadId: input.attachmentUploadId }),
    ...(input.fileName === undefined ? {} : { fileName: input.fileName }),
    ...(input.shared === undefined ? {} : { shared: input.shared }),
  };
}

/** The HTTP status of a failure, or null when no answer came (the network failed). */
function statusOf(error: unknown): number | null {
  if (error instanceof ApiError) return apiResponseStatus(error) ?? error.status;
  return null;
}

/** Up to three automatic retries after a network failure, a 5xx or a 429, never while offline. */
export function sendRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof SessionOverError || isPrivateOnly(error)) return false;
  if (!isAppOnline()) return false;
  if (failureCount >= SEND_RETRY_DELAYS_MS.length) return false;
  const status = statusOf(error);
  return status === null || status >= 500 || status === 429;
}

/**
 * The wait before a retry: a 429's Retry-After, else 1, 2 and 4 seconds. TanStack passes the number
 * of failures before this one (0 before the first retry).
 */
export function sendRetryDelay(failureCount: number, error: unknown): number {
  if (error instanceof ApiError && statusOf(error) === 429 && error.retryAfterSeconds !== null) {
    return error.retryAfterSeconds * 1_000;
  }
  return SEND_RETRY_DELAYS_MS[failureCount] ?? SEND_RETRY_DELAYS_MS[2];
}

/** The code a failed send shows: the API's, or null for a network failure. */
function errorCodeOf(error: unknown): ErrorCode | null {
  return error instanceof ApiError ? error.code : null;
}

function isLocalSend(value: unknown): value is LocalSend {
  if (typeof value !== 'object' || value === null) return false;
  if (!('input' in value) || !('conversationId' in value) || !('recipientId' in value)) {
    return false;
  }
  const { input } = value;
  return (
    typeof input === 'object' && input !== null && 'id' in input && typeof input.id === 'string'
  );
}

type AnyMutation = ReturnType<MutationCache['getAll']>[number];

function keyName(key: readonly unknown[]): unknown {
  return key[0];
}

/** True for a mutation of E-MSG-05 or E-MSG-02. */
function isSendMutation(mutation: AnyMutation): boolean {
  const name = mutation.options.mutationKey?.[0];
  return name === keyName(SEND_MESSAGE_KEY) || name === keyName(START_CONVERSATION_KEY);
}

/**
 * Puts a confirmed message into the loaded page it belongs to, keeping the server's order (id
 * descending), unless a loaded page already holds it. One older than everything loaded, a failed one
 * sent again much later, comes with its page. A thread with nothing cached stays absent. A
 * read of the thread that is under way may have begun before the message was stored, and would take
 * it out again: it is put back when that read is done.
 */
export function insertConfirmedMessage(
  client: QueryClient,
  conversationId: string,
  message: MessageView,
): void {
  const put = (): void => {
    putMessage(client, conversationId, message);
  };
  put();
  const queryKey = getListMessagesInfiniteQueryKey(conversationId);
  if (client.isFetching({ queryKey, exact: true }) === 0) return;
  // Joins the read; no other is started.
  void client.refetchQueries({ queryKey, exact: true }, { cancelRefetch: false }).then(put);
}

function putMessage(client: QueryClient, conversationId: string, message: MessageView): void {
  const queryKey = getListMessagesInfiniteQueryKey(conversationId);
  const query = client.getQueryCache().find({ queryKey, exact: true });
  client.setQueryData<InfiniteData<MessagePage, string | undefined>>(queryKey, (cached) => {
    if (cached === undefined) return cached;
    if (cached.pages.some((page) => page.items.some((item) => item.id === message.id))) {
      return cached;
    }
    // Before that code has loaded: at the top, until every page is read again.
    const parts = pageReads();
    const at = parts === null ? 0 : parts.pageAt(cached, message.id);
    if (at === 0 && query !== undefined) {
      // What came before it may not have been read yet.
      if (parts === null) oweWhole(query);
      else parts.noteInserted(query);
    }
    const pages = cached.pages.map((page, index) => {
      if (index !== at) return page;
      const items = [...page.items, message].sort((a, b) => (a.id < b.id ? 1 : -1));
      return { ...page, items };
    });
    return at === -1 ? cached : { ...cached, pages };
  });
}

/** Refetches the inbox and every loaded page of the mounted conversation lists (E-MSG-01, both boxes). */
export function invalidateConversationLists(client: QueryClient): void {
  for (const queryKey of [...liveKeys.conversationLists(), liveKeys.chats()]) {
    void client.invalidateQueries({ queryKey, refetchType: 'active' });
  }
}

/** The failed mutations of one key whose message id is `messageId`. */
function failedSends(
  client: QueryClient,
  mutationKey: readonly unknown[],
  messageId: string,
): AnyMutation[] {
  return client.getMutationCache().findAll({
    mutationKey,
    predicate: (mutation) =>
      mutation.state.status === 'error' &&
      isLocalSend(mutation.state.variables) &&
      mutation.state.variables.input.id === messageId,
  });
}

// The session each send was pressed in. A retry waits, and what one person wrote is never sent in the
// session of the next.
const sentIn = new WeakMap<LocalSend, () => boolean>();

/**
 * The send mutation both hooks share: the retry rules, `networkMode: 'always'` (an offline send fails
 * at once; there is no offline write queue) and `gcTime: Infinity` (a failed bubble stays until Retry
 * or Discard). The success work is in the options, so it runs after the thread unmounts too.
 */
export function useLocalSendMutation<T>(
  mutationKey: readonly unknown[],
  mutationFn: (variables: LocalSend) => Promise<T>,
  onSuccess: (client: QueryClient, answer: T, variables: LocalSend) => void,
): {
  send: (v: LocalSend) => void;
  retry: (messageId: string) => void;
  discard: (messageId: string) => void;
} {
  const client = useQueryClient();
  const { mutate } = useMutation<T, unknown, LocalSend>({
    mutationKey,
    mutationFn: (variables) =>
      sentIn.get(variables)?.() === false
        ? Promise.reject(new SessionOverError())
        : mutationFn(variables),
    retry: sendRetry,
    retryDelay: sendRetryDelay,
    networkMode: 'always',
    gcTime: Infinity,
    onSuccess: (answer, variables) => {
      onSuccess(client, answer, variables);
    },
    onError: (error, variables) => {
      // Its bubble went with the session, and what it held goes too.
      if (error instanceof SessionOverError) releaseLocalFile(variables.input.id);
      // The words stay where they are, unsent: the person decides, and nothing sends them another way.
      if (isPrivateOnly(error)) {
        noteRefused();
        readAgain(client, liveKeys.me());
      }
    },
  });

  const send = useCallback(
    (v: LocalSend) => {
      sentIn.set(v, holdSession());
      mutate(v);
    },
    [mutate],
  );

  // The same variables, so the same id: the server answers a repeat with the message it already has.
  const retry = useCallback(
    (messageId: string) => {
      const failed = failedSends(client, mutationKey, messageId);
      const variables = failed[0]?.state.variables;
      if (!isLocalSend(variables)) return;
      for (const mutation of failed) client.getMutationCache().remove(mutation);
      sentIn.set(variables, holdSession());
      mutate(variables);
    },
    [client, mutationKey, mutate],
  );

  const discard = useCallback(
    (messageId: string) => {
      for (const mutation of failedSends(client, mutationKey, messageId)) {
        client.getMutationCache().remove(mutation);
      }
      releaseLocalFile(messageId);
    },
    [client, mutationKey],
  );

  return useMemo(() => ({ send, retry, discard }), [send, retry, discard]);
}

/** What the server did not take in this chat because it takes private words alone. */
export function refusedSends(sends: readonly LocalSendState[]): readonly LocalSendState[] {
  return sends.filter(
    ({ status, errorCode }) =>
      status === 'error' && (errorCode === 'chat_protected' || errorCode === 'protected_paused'),
  );
}

/** Drops one of them, whichever way it was to go. */
export function discardRefused(client: QueryClient, messageId: string): void {
  for (const key of [SEND_MESSAGE_KEY, START_CONVERSATION_KEY]) {
    for (const mutation of failedSends(client, key, messageId)) {
      client.getMutationCache().remove(mutation);
    }
  }
  releaseLocalFile(messageId);
}

/** Pending and failed sends for one thread, by conversation id or by recipient, in id order. */
export function useLocalSends(filter: {
  conversationId: string | null;
  recipientId: string | null;
}): readonly LocalSendState[] {
  const { conversationId, recipientId } = filter;
  const states = useMutationState<LocalSendState | null>({
    filters: {
      predicate: (mutation) => {
        if (!isSendMutation(mutation)) return false;
        const { status, variables } = mutation.state;
        if (status !== 'pending' && status !== 'error') return false;
        if (!isLocalSend(variables)) return false;
        return (
          (conversationId !== null && variables.conversationId === conversationId) ||
          (recipientId !== null && variables.recipientId === recipientId)
        );
      },
    },
    select: (mutation) => {
      const { status, variables, error, submittedAt } = mutation.state;
      if (!isLocalSend(variables) || (status !== 'pending' && status !== 'error')) return null;
      return {
        variables,
        status,
        errorCode: status === 'error' ? errorCodeOf(error) : null,
        submittedAt,
      };
    },
  });
  return useMemo(
    () =>
      states
        .filter((state): state is LocalSendState => state !== null)
        .sort((a, b) =>
          a.variables.input.id < b.variables.input.id
            ? -1
            : a.variables.input.id > b.variables.input.id
              ? 1
              : 0,
        ),
    [states],
  );
}

/** E-MSG-05 for one conversation. */
export function useSendMessage(conversationId: string): {
  send: (v: LocalSend) => void;
  retry: (messageId: string) => void;
  discard: (messageId: string) => void;
} {
  return useLocalSendMutation<MessageView>(
    SEND_MESSAGE_KEY,
    async (v) => {
      const message = await sendMessage(v.conversationId ?? conversationId, messageBody(v.input));
      return message as MessageView; // the response's schema; the generated model types a photo's media apart
    },
    (client, message, variables) => {
      const id = variables.conversationId ?? conversationId;
      noteSent(message.id);
      insertConfirmedMessage(client, id, message);
      // Its requestMessagesLeft and canSend change, and its row in the lists. While the socket is
      // open the message's own event reads them.
      if (!liveSocket.isOpen()) {
        refreshConversation(client, id);
        refreshConversationLists(client, id);
      }
      storage.remove(`draft:message:${id}`);
    },
  );
}
