import type { ConversationView, MessageView } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAppFocused } from '@/lib/app-activity';
import { pageReads } from '@/lib/realtime/page-reads-holder';
import { loadPageReads } from '@/lib/realtime/page-reads-loader';

import type { ConversationActions } from '../data/use-conversation-actions';
import { useThreadMessages } from '../data/use-thread';

import { pagedStatus } from './inbox.build';
import { pictureOf } from './room.build';
import { confirmedMessages, readCandidate, threadMessages } from './thread.build';
import type { ThreadBinders } from './thread.build';
import type { AttachmentAccess, ThreadMessage, ThreadReady } from './thread.types';
import { useChatPictures } from './use-chat-files';
import type { FilesNotice } from './use-chat-files';

const NO_IDS: ReadonlySet<string> = new Set();

type Latest = {
  conversation: ConversationView | null;
  confirmed: readonly MessageView[];
  isAppInFront: boolean;
  mayLearn: boolean;
};

export type OldMessages = {
  query: ReturnType<typeof useThreadMessages>;
  confirmed: readonly MessageView[];
  items: readonly ThreadMessage[];
  status: ThreadReady['messages']['status'];
  onEndReached: () => void;
  onRetryMore: () => void;
  attachments: AttachmentAccess;
  onVisibleChange: (visibleMessageIds: readonly string[]) => void;
};

/**
 * The ordinary messages of two people: from before their chat was private, or from an app of before.
 * They are read, marked as read, taken away and reported. Nothing here adds one.
 */
export function useOldMessages({
  conversationId,
  conversation,
  actions,
  mayLearn,
  onReport,
  onNotice,
  onFailed,
}: {
  /** Null where there are none to ask for. */
  conversationId: string | null;
  conversation: ConversationView | null;
  actions: ConversationActions;
  /** Whether anything may go out by itself: that these were read, and that their pictures are asked for. */
  mayLearn: boolean;
  onReport: (target: { type: 'message'; id: string }) => void;
  onNotice: (notice: FilesNotice) => void;
  onFailed: (error: unknown) => void;
}): OldMessages {
  const client = useQueryClient();
  const isAppInFront = useAppFocused();
  const query = useThreadMessages(conversationId);
  const pages = query.data?.pages;
  const confirmed = useMemo(() => confirmedMessages(pages), [pages]);
  const [revealed, setRevealed] = useState(NO_IDS);
  const { onSeen, access } = useChatPictures(onNotice);

  // The values the callbacks read; written after each render.
  const latest = useRef<Latest>({ conversation, confirmed, isAppInFront, mayLearn });
  useEffect(() => {
    latest.current = { conversation, confirmed, isAppInFront, mayLearn };
  });

  // The read marker (E-MSG-09): the newest message of the other member, once it is on screen while
  // the app and this screen have focus. A failed call is tried again at the next change.
  const visibleIds = useRef<ReadonlySet<string>>(NO_IDS);
  const lastReadSent = useRef<string | null>(null);
  const isScreenInFront = useRef(false);
  const { markRead, removeMessage } = actions;
  const maybeMarkRead = useCallback(() => {
    const current = latest.current;
    if (!current.mayLearn || !current.isAppInFront || !isScreenInFront.current) return;
    const candidate = readCandidate(current.conversation, current.confirmed, visibleIds.current);
    if (candidate === null || candidate === lastReadSent.current) return;
    lastReadSent.current = candidate;
    markRead(candidate).catch(() => {
      if (lastReadSent.current === candidate) lastReadSent.current = null;
    });
  }, [markRead]);
  useEffect(() => {
    maybeMarkRead();
  }, [confirmed, conversation, isAppInFront, mayLearn, maybeMarkRead]);
  useFocusEffect(
    useCallback(() => {
      isScreenInFront.current = true;
      maybeMarkRead();
      return () => {
        isScreenInFront.current = false;
      };
    }, [maybeMarkRead]),
  );

  const showPictures = useCallback(() => {
    if (!latest.current.mayLearn) return;
    const entries = latest.current.confirmed.map(({ id, attachment = null }) => ({
      key: id,
      picture: pictureOf(attachment, null),
    }));
    onSeen(entries, visibleIds.current);
  }, [onSeen]);
  useEffect(() => {
    showPictures();
  }, [confirmed, mayLearn, showPictures]);

  const shownId = useRef(conversationId);
  useEffect(() => {
    if (shownId.current === conversationId) return;
    shownId.current = conversationId;
    visibleIds.current = NO_IDS;
    lastReadSent.current = null;
  }, [conversationId]);
  const onVisibleChange = useCallback(
    (visibleMessageIds: readonly string[]) => {
      visibleIds.current = new Set(visibleMessageIds);
      showPictures();
      if (conversationId !== null) {
        const parts = pageReads();
        if (parts !== null) parts.showMessages(client, conversationId, visibleMessageIds);
        else
          loadPageReads().then(
            ({ showMessages }) => {
              if (shownId.current === conversationId)
                showMessages(client, conversationId, [...visibleIds.current]);
            },
            () => undefined,
          );
      }
      maybeMarkRead();
    },
    [client, conversationId, maybeMarkRead, showPictures],
  );

  const bind = useMemo<ThreadBinders>(
    () => ({
      reveal: (id) => {
        setRevealed((held) => new Set([...held, id]));
      },
      remove: (id) => {
        removeMessage(id).catch(onFailed);
      },
      report: (id) => {
        onReport({ type: 'message', id });
      },
    }),
    [onFailed, onReport, removeMessage],
  );
  const items = useMemo(
    () => threadMessages({ confirmed, revealed, bind }),
    [confirmed, revealed, bind],
  );

  const { data, error, refetch, fetchNextPage, hasNextPage, isFetching } = query;
  const status =
    conversationId === null
      ? 'end'
      : data !== undefined
        ? pagedStatus(query)
        : error === null
          ? 'loadingMore'
          : 'moreFailed';
  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching && status !== 'moreFailed') void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetching, status]);
  const isHere = data !== undefined;
  const onRetryMore = useCallback(() => {
    void (isHere ? fetchNextPage() : refetch());
  }, [fetchNextPage, isHere, refetch]);

  return {
    query,
    confirmed,
    items,
    status,
    onEndReached,
    onRetryMore,
    attachments: access,
    onVisibleChange,
  };
}
