import type { CampaignsFilter, CampaignsOrder, CampaignsPage } from '@citizenrun/shared';
import { clearUnavailableCampaigns } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { openDiscussion, openRoom } from '@/lib/discuss';
import type { DiscussionSubject, DiscussOutcome } from '@/lib/discuss';
import { useScreenFocused } from '@/lib/navigation';
import { holdSession } from '@/lib/session-generation';
import {
  failureCode,
  querySource,
  readApiFailure,
  useIsOnline,
  viewStateOf,
} from '@/lib/view-models/query';

import { campaignsKey, useCampaignPages } from '../data/campaign-pages';

import {
  SEARCH_REST_MS,
  campaignListStatus,
  campaignRows,
  chatOf,
  noneOf,
  searchOf,
} from './campaigns.build';
import type { CampaignsReady, CampaignsViewModel } from './campaigns.types';

const NO_PAGES: readonly CampaignsPage[] = [];
/** The empty list's way on: the map itself, not whichever view Explore was left in. */
const EXPLORE_MAP = '/explore?view=map';

function openExplore(): void {
  router.push(EXPLORE_MAP);
}

type Entry = {
  /** A press is on its way: a second one joins it. */
  opening: RefObject<boolean>;
  onOpening: (subjectId: string | null) => void;
  /** Whether the page is the one in front: nothing opens or is said over another. */
  inFront: RefObject<boolean>;
  onAnswer: (outcome: DiscussOutcome, onRejoin: () => void) => void;
};

/**
 * Asks for a subject's chat, and says what came of it with the way to ask again. It stands outside
 * the hook because it calls itself: a function inside that does makes the build keep nothing there.
 */
function askForChat(subject: DiscussionSubject, rejoin: boolean, entry: Entry): void {
  const { opening, onOpening, inFront, onAnswer } = entry;
  if (opening.current) return;
  opening.current = true;
  onOpening(subject.id);
  const isSameSession = holdSession();
  const isWanted = (): boolean => inFront.current && isSameSession();
  const settle = (outcome: DiscussOutcome): void => {
    opening.current = false;
    onOpening(null);
    if (!isWanted()) return;
    onAnswer(outcome, () => {
      if (isWanted()) askForChat(subject, true, entry);
    });
  };
  void openDiscussion(subject, { rejoin, isWanted }).then(settle, () => {
    settle({ status: 'failed', code: 'internal' });
  });
}

/**
 * The Campaigns page. What is typed, chosen and loaded lives in this screen, which stays mounted under
 * a page opened from it, and goes with the session: every kept screen is made anew when one ends.
 */
export function useCampaignsViewModel(input: {
  /** Hears what came of a press on Discuss, with the way back into a discussion the person left. */
  onDiscussAnswer: (outcome: DiscussOutcome, onRejoin: () => void) => void;
}): CampaignsViewModel {
  const { onDiscussAnswer } = input;
  const queryClient = useQueryClient();
  const online = useIsOnline();
  const focused = useScreenFocused();
  const [text, setText] = useState('');
  const [q, setQ] = useState<string | null>(null);
  const [filter, setFilter] = useState<CampaignsFilter>('all');
  const [order, setOrder] = useState<CampaignsOrder>('recent');
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [removal, setRemoval] = useState<'idle' | 'removing' | 'failed'>('idle');

  // An emptied field is answered at once; typing rests first, and what it replaces is cancelled.
  const wanted = searchOf(text);
  useEffect(() => {
    if (wanted === q) return undefined;
    const timer = setTimeout(
      () => {
        setQ(wanted);
      },
      wanted === null ? 0 : SEARCH_REST_MS,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [wanted, q]);

  const ask = useMemo(() => ({ q, filter, order }), [q, filter, order]);
  const pages = useCampaignPages(ask);
  const { data, hasNextPage, isFetching, isFetchingNextPage, isPlaceholderData } = pages;
  const { isFetchNextPageError, fetchNextPage, refetch } = pages;
  const loaded = data?.pages ?? NO_PAGES;

  // A follow that changes here makes the list read again at once. One that changed elsewhere shows on
  // the way back, where that is one page and not many.
  const hadFocus = useRef(false);
  const loadedPages = useRef(0);
  useEffect(() => {
    loadedPages.current = loaded.length;
  });
  useEffect(() => {
    if (!focused) return;
    if (hadFocus.current && loadedPages.current === 1) void refetch();
    hadFocus.current = true;
  }, [focused, refetch]);

  // The cursor is no longer taken: the list starts at its first page.
  const { error } = pages;
  const isCursorRefused =
    isFetchNextPageError && failureCode(readApiFailure(error)) === 'invalid_cursor';
  useEffect(() => {
    if (isCursorRefused)
      void queryClient.resetQueries({ queryKey: campaignsKey(ask), exact: true });
  }, [isCursorRefused, queryClient, ask]);

  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);
  const onRetryMore = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);
  const onRefresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  const onRemove = useCallback(() => {
    const isStillHere = holdSession();
    setRemoval('removing');
    void clearUnavailableCampaigns().then(
      () => {
        if (!isStillHere()) return;
        setRemoval('idle');
        void queryClient.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
      },
      () => {
        if (isStillHere()) setRemoval('failed');
      },
    );
  }, [queryClient]);

  const opening = useRef(false);
  const inFront = useRef(focused);
  useEffect(() => {
    inFront.current = focused;
    return () => {
      inFront.current = false;
    };
  }, [focused]);
  const onDiscuss = useCallback(
    (subject: DiscussionSubject) => {
      const chat = chatOf(loaded, subject);
      if (chat?.state === 'joined' && chat.roomId !== null) openRoom(chat.roomId);
      else {
        askForChat(subject, false, {
          opening,
          onOpening: setOpeningId,
          inFront,
          onAnswer: onDiscussAnswer,
        });
      }
    },
    [onDiscussAnswer, loaded],
  );

  const onClear = useCallback(() => {
    setText('');
  }, []);
  const onReset = useCallback(() => {
    setText('');
    setFilter('all');
  }, []);

  const rows = useMemo(() => campaignRows(loaded, openingId), [loaded, openingId]);
  const count = loaded[0]?.unavailable ?? 0;
  const status = campaignListStatus({ isFetchingNextPage, isFetchNextPageError, hasNextPage });
  const answer = viewStateOf<CampaignsReady>(
    [querySource(pages)],
    () => ({
      rows,
      none: noneOf(loaded, rows, q !== null),
      list: { status, onEndReached, onRetryMore },
      unavailable: count > 0 ? { count, status: removal, onRemove } : null,
    }),
    online,
  );
  return {
    search: { text, busy: wanted !== q || isPlaceholderData, onText: setText, onClear },
    filter: { value: filter, onChange: setFilter },
    order: { value: order, onChange: setOrder },
    onReset,
    onDiscuss,
    onRefresh,
    exploreHref: EXPLORE_MAP,
    onExplore: openExplore,
    answer,
  };
}
