import type { MoneyGroupName, MoneyRow, PersonMoney } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useRecordReportFlow } from '@/features/record';
import type { ItemFocus, ReceiptShare } from '@/features/record';
import { failureCode, readApiFailure, useIsOnline } from '@/lib/view-models/query';
import { links } from '@/platform/links';

import { useMoneyRowsPages, useTopicRowsPages } from '../data/money-rows';
import {
  cachedReceiptScope,
  cachedScope,
  holdFundingNone,
  holdMoneyRow,
  usePersonMoneyQuery,
} from '../data/person-money';
import { useFundingLinkShare } from '../data/share';

import { FEDERAL_SCOPE, FUNDING_GROUPS, METHOD_HREF, NOT_SHOWN_HREF } from './constants';
import {
  allKey,
  focusScope,
  initialCycle,
  locateRow,
  rowScope,
  toShowAllStatus,
  toTopicRowsStatus,
} from './funding-section.build';
import type {
  FundingSectionModel,
  ShowAllEntry,
  TopicRows,
  TopicRowsEntry,
} from './funding-section.types';

const NONE_OPENED: ReadonlySet<string> = new Set();
const [CAMPAIGN, EARMARKED, OTHERS, LEADERSHIP, JFC, BUNDLED, STATE] = FUNDING_GROUPS;

type Selection = {
  personId: string | null;
  scope: string | null;
  switchFrom: string | null;
  fallingBack: boolean;
  focusState: 'pending' | 'resolved' | 'dismissed';
  chosen: number | null;
  opened: ReadonlySet<string>;
  openedForFocus: string | null;
  cleared: boolean;
};

function initialSelection(personId: string | null): Selection {
  return {
    personId,
    scope: null,
    switchFrom: null,
    fallingBack: false,
    focusState: 'pending',
    chosen: null,
    opened: NONE_OPENED,
    openedForFocus: null,
    cleared: false,
  };
}

function withKey(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  return set.has(key) ? set : new Set([...set, key]);
}

type GroupPages = {
  key: string | null; // '<cycle>:<group>' of the selected period
  rows: readonly MoneyRow[];
  entry: ShowAllEntry | null; // not null while the group's "Show all" is open
  pages: ReturnType<typeof useMoneyRowsPages>;
};

/** One group's E-FND-02 pages for the selected period, enabled only while its "Show all" is open. */
function useGroupPages(input: {
  personId: string | null;
  money: PersonMoney | undefined;
  cycle: number | null;
  group: MoneyGroupName;
  opened: ReadonlySet<string>;
}): GroupPages {
  const { personId, money, cycle, group, opened } = input;
  const period = cycle === null ? undefined : money?.periods.find((each) => each.cycle === cycle);
  const showAll = period?.groups.find((each) => each.group === group)?.showAll ?? null;
  const key = cycle === null ? null : allKey(cycle, group);
  const open = key !== null && opened.has(key) && showAll !== null;
  const pages = useMoneyRowsPages({
    personId,
    cycle,
    scope: money?.scope ?? FEDERAL_SCOPE,
    showAll,
    enabled: open,
  });
  const { data, isPending, isError, isFetching, isFetchingNextPage, hasNextPage } = pages;
  const { isFetchNextPageError, fetchNextPage, refetch } = pages;

  // A successful background refresh of earlier pages clears the query's error.
  // Keep retry visible until this cursor advances or the reader leaves this list.
  const cursor = data?.pages.at(-1)?.nextCursor ?? null;
  const nextPage =
    open && cursor !== null ? JSON.stringify([personId, money?.scope, key, cursor]) : null;
  const [failedPage, setFailedPage] = useState<string | null>(null);
  const failed = isFetchNextPageError || failedPage === nextPage ? nextPage : null;
  if (failed !== failedPage) setFailedPage(failed);

  const rows = useMemo(() => (data?.pages ?? []).flatMap((page) => page.items), [data]);
  const hasPage = data !== undefined;
  const onMore = useCallback(() => {
    if (hasNextPage && !isFetching) void fetchNextPage();
  }, [hasNextPage, isFetching, fetchNextPage]);
  const onRetry = useCallback(() => {
    if (hasPage) void fetchNextPage();
    else void refetch();
  }, [hasPage, fetchNextPage, refetch]);
  const status = toShowAllStatus({
    isPending,
    isError: isError && !hasPage,
    isFetchingNextPage,
    hasNextPage,
    isFetchNextPageError: failed !== null && !isFetchingNextPage,
  });
  const entry = useMemo(
    () => (open ? { rows, status, onMore, onRetry } : null),
    [open, rows, status, onMore, onRetry],
  );
  return { key, rows, entry, pages };
}

type NamedRows = {
  key: string | null; // '<cycle>:<group>' of the selected period
  entry: TopicRowsEntry | null; // not null while the filter stands and a period is selected
  refetch: () => void; // reads the group's named rows again while the filter stands
};

/**
 * One group's rows of the committees a topic line named, for the selected period. Every page is
 * fetched by itself: at most 20 committees' rows of one group in one period.
 */
function useNamedRows(input: {
  personId: string | null;
  cycle: number | null;
  group: 'campaign' | 'earmarked';
  committees: readonly string[] | null;
  enabled: boolean;
}): NamedRows {
  const { cycle, group, committees, enabled } = input;
  const pages = useTopicRowsPages({ personId: input.personId, cycle, group, committees, enabled });
  const { data, isPending, isError, isFetching, isFetchNextPageError, hasNextPage } = pages;
  const { fetchNextPage, refetch } = pages;
  const live = enabled && committees !== null && cycle !== null;

  // The next page follows as soon as one arrives, until the end or a failure.
  const more = live && hasNextPage && !isFetching && !isError && !isFetchNextPageError;
  useEffect(() => {
    if (more) void fetchNextPage();
  }, [more, fetchNextPage]);

  const rows = useMemo(() => (data?.pages ?? []).flatMap((page) => page.items), [data]);
  const hasPage = data !== undefined;
  const onRetry = useCallback(() => {
    if (hasPage) void fetchNextPage();
    else void refetch();
  }, [hasPage, fetchNextPage, refetch]);
  // A failed refresh leaves the last complete set usable. A failed cursor
  // still needs a retry before we can present all the named committees.
  const status =
    hasPage && !hasNextPage
      ? 'ready'
      : toTopicRowsStatus({ isPending, isFetching, isError, isFetchNextPageError });
  const entry = useMemo(
    () => (live ? { rows, status, onRetry } : null),
    [live, rows, status, onRetry],
  );
  const refetchLive = useCallback(() => {
    if (live) void refetch({ cancelRefetch: false });
  }, [live, refetch]);
  return { key: cycle === null ? null : allKey(cycle, group), entry, refetch: refetchLive };
}

/**
 * The Funding section of one person (E-FND-01, with E-FND-02 behind "Show all"). Returns null and
 * fetches nothing while `shown` is false. Rows and lines are the server's: nothing here sorts, sums,
 * filters or words them.
 */
export function useFundingSection(input: {
  personId: string | null;
  shown: boolean;
  focus: ItemFocus;
  cycle: number | null;
  /** The committees a topic line named; left out (the inline section) it is null. */
  committees?: readonly string[] | null;
}): FundingSectionModel {
  const { personId } = input;
  const client = useQueryClient();
  const active = input.shown && personId !== null;
  const [selection, setSelection] = useState(() => initialSelection(personId));
  const current = selection.personId === personId ? selection : initialSelection(personId);
  if (current !== selection) setSelection(current);
  const { scope: requestedScope, chosen, opened, cleared } = current;
  const focus = current.focusState === 'dismissed' ? null : input.focus;
  const moneyQuery = usePersonMoneyQuery(personId, active, requestedScope);
  const online = useIsOnline();
  const share = useFundingLinkShare();
  // Wait for a refresh online. Offline, a failed refresh can still have a usable answer.
  const isSwitching = current.switchFrom !== null;
  const previous =
    active && current.switchFrom !== null
      ? cachedScope(client, personId, current.switchFrom)
      : null;
  const money = active ? (previous ?? moneyQuery.data ?? undefined) : undefined;
  const notFound = moneyQuery.data === null;
  const hasOfflineAnswer =
    !online &&
    !notFound &&
    moneyQuery.fetchStatus !== 'fetching' &&
    moneyQuery.data?.personId === personId &&
    (requestedScope === null || moneyQuery.data.scope === requestedScope);
  const settled =
    active &&
    !moneyQuery.isPlaceholderData &&
    (moneyQuery.fetchStatus === 'idle' || hasOfflineAnswer);
  const switchSettled = isSwitching && settled;
  // A loaded scope can lose its last cycle. Use the new default once, even if
  // consecutive answers disagree about which scopes are still available.
  const answered = settled && (moneyQuery.isSuccess || hasOfflineAnswer);
  const answer = moneyQuery.data;
  const removed = answered && !!answer && !answer.scopes.includes(answer.scope);
  const fallback = removed && !current.fallingBack ? answer.scopes[0] : undefined;
  if (answer && fallback !== undefined) {
    setSelection({
      ...initialSelection(personId),
      scope: fallback,
      switchFrom: current.switchFrom ?? answer.scope,
      fallingBack: true,
      focusState: 'dismissed',
      cleared,
    });
  } else if (answered && (isSwitching || (current.fallingBack && !removed))) {
    setSelection({ ...current, switchFrom: null, fallingBack: current.fallingBack && removed });
  }

  const selectScope = useCallback(
    (scope: string, focusState: 'resolved' | 'dismissed') => {
      if (money === undefined || !money.scopes.includes(scope)) return;
      setSelection((previous) => {
        if (previous.personId !== money.personId) return previous;
        if (scope === (previous.scope ?? money.scope)) {
          return previous.focusState === focusState ? previous : { ...previous, focusState };
        }
        return {
          ...previous,
          scope,
          switchFrom: money.scope,
          fallingBack: false,
          focusState,
          chosen: null,
          opened: NONE_OPENED,
        };
      });
    },
    [money],
  );
  const onSelect = useCallback(
    (scope: string) => {
      selectScope(scope, 'dismissed');
    },
    [selectScope],
  );

  // Resolve a shared receipt before subscribing to rows for the default answer.
  const resolvingScope = current.focusState === 'pending' && fallback === undefined;
  const linkedScope = money !== undefined && resolvingScope ? focusScope(money, focus) : null;
  // A cached list of scopes can predate the shared receipt. Give the default read
  // a chance to resolve it, including when that read is paused offline.
  const pendingScope =
    focus?.param === 'row' &&
    resolvingScope &&
    rowScope(focus.value) !== money?.scope &&
    (moneyQuery.fetchStatus !== 'idle' || moneyQuery.isError);
  if (linkedScope !== null) {
    selectScope(linkedScope, 'resolved');
  } else if (
    active &&
    !online &&
    resolvingScope &&
    moneyQuery.data === undefined &&
    focus?.param === 'row'
  ) {
    const scope = cachedReceiptScope(client, personId, focus.value);
    if (scope !== null) setSelection({ ...current, scope, focusState: 'resolved' });
  } else if (money !== undefined && resolvingScope && !pendingScope) {
    setSelection({ ...current, focusState: 'resolved' });
  }
  const rowsEnabled = !isSwitching && linkedScope === null && fallback === undefined;

  // A focused row outside its group's short list opens that group once, so its pages load.
  const located =
    rowsEnabled && money !== undefined && focus?.param === 'row'
      ? locateRow(money, focus.value)
      : null;
  const focusKey =
    located !== null && !located.inShortList ? allKey(located.cycle, located.group) : null;
  if (focusKey !== null && focusKey !== current.openedForFocus) {
    setSelection((previous) => ({
      ...previous,
      openedForFocus: focusKey,
      opened: withKey(previous.opened, focusKey),
    }));
  }

  const selectedCycle =
    money === undefined
      ? null
      : chosen !== null && money.periods.some((period) => period.cycle === chosen)
        ? chosen
        : initialCycle(money, { cycle: input.cycle, focus });

  // One call per group, always in the same order; a closed group's query is disabled.
  const shared = {
    personId,
    money,
    cycle: selectedCycle,
    opened: rowsEnabled ? opened : NONE_OPENED,
  };
  const campaign = useGroupPages({ ...shared, group: CAMPAIGN });
  const earmarked = useGroupPages({ ...shared, group: EARMARKED });
  const others = useGroupPages({ ...shared, group: OTHERS });
  const leadership = useGroupPages({ ...shared, group: LEADERSHIP });
  const jfc = useGroupPages({ ...shared, group: JFC });
  const bundled = useGroupPages({ ...shared, group: BUNDLED });
  const state = useGroupPages({ ...shared, group: STATE });
  const groups = [campaign, earmarked, others, leadership, jfc, bundled, state];
  const { key: campaignKey, entry: campaignEntry } = campaign;
  const { key: earmarkedKey, entry: earmarkedEntry } = earmarked;
  const { key: othersKey, entry: othersEntry } = others;
  const { key: leadershipKey, entry: leadershipEntry } = leadership;
  const { key: jfcKey, entry: jfcEntry } = jfc;
  const { key: bundledKey, entry: bundledEntry } = bundled;
  const { key: stateKey, entry: stateEntry } = state;

  // The rows a topic line named: one call per group, always both, in this order.
  const namedKeys = input.committees ?? null;
  const keyText = namedKeys === null || namedKeys.length === 0 ? null : namedKeys.join(',');
  const keys = useMemo(() => (keyText === null ? null : keyText.split(',')), [keyText]);
  const filtering = rowsEnabled && money?.scope === FEDERAL_SCOPE && keys !== null && !cleared;
  const named = { personId, cycle: selectedCycle, committees: keys, enabled: filtering };
  const namedCampaign = useNamedRows({ ...named, group: 'campaign' });
  const namedEarmarked = useNamedRows({ ...named, group: 'earmarked' });
  const onClear = useCallback(() => {
    setSelection((previous) => ({ ...previous, cleared: true }));
  }, []);
  const { key: campaignNamedKey, entry: campaignNamed } = namedCampaign;
  const { key: earmarkedNamedKey, entry: earmarkedNamed } = namedEarmarked;
  const committees = useMemo<TopicRows | null>(() => {
    if (!filtering) {
      return null;
    }
    const rows: Record<string, TopicRowsEntry> = {};
    const pairs: readonly (readonly [string | null, TopicRowsEntry | null])[] = [
      [campaignNamedKey, campaignNamed],
      [earmarkedNamedKey, earmarkedNamed],
    ];
    for (const [key, entry] of pairs) {
      if (key !== null && entry !== null) rows[key] = entry;
    }
    return { keys, rows, onClear };
  }, [
    filtering,
    keys,
    campaignNamedKey,
    campaignNamed,
    earmarkedNamedKey,
    earmarkedNamed,
    onClear,
  ]);

  const all = useMemo(() => {
    const entries: Record<string, ShowAllEntry> = {};
    const pairs: readonly (readonly [string | null, ShowAllEntry | null])[] = [
      [campaignKey, campaignEntry],
      [earmarkedKey, earmarkedEntry],
      [othersKey, othersEntry],
      [leadershipKey, leadershipEntry],
      [jfcKey, jfcEntry],
      [bundledKey, bundledEntry],
      [stateKey, stateEntry],
    ];
    for (const [key, entry] of pairs) {
      if (key !== null && entry !== null) entries[key] = entry;
    }
    return entries;
  }, [
    campaignKey,
    campaignEntry,
    earmarkedKey,
    earmarkedEntry,
    othersKey,
    othersEntry,
    leadershipKey,
    leadershipEntry,
    jfcKey,
    jfcEntry,
    bundledKey,
    bundledEntry,
    stateKey,
    stateEntry,
  ]);

  // Only a ready page can advance. A failed cursor waits for the group's retry action.
  const focusGroup =
    focusKey === null ? null : (groups.find((each) => each.key === focusKey) ?? null);
  const focusRowKey = focus?.param === 'row' ? focus.value : null;
  const focusFound = focusGroup?.rows.some((row) => row.key === focusRowKey) ?? false;
  const focusCanPage =
    focusGroup !== null &&
    focusGroup.entry?.status === 'ready' &&
    !focusGroup.pages.isError &&
    !focusGroup.pages.isFetching;
  const focusFetchNext = focusGroup?.pages.fetchNextPage ?? null;
  useEffect(() => {
    if (!focusFound && focusCanPage && focusFetchNext !== null) void focusFetchNext();
  }, [focusFound, focusCanPage, focusFetchNext]);

  // After a report that placed a hold: E-FND-01 and every open E-FND-02 query, read again.
  const report = useRecordReportFlow({
    personId,
    onHeld: (target) => {
      if (personId === null) return;
      if (target.targetType === 'money_row') {
        holdMoneyRow(client, personId, target.targetKey);
      } else if (target.targetType === 'funding_none') {
        holdFundingNone(client, personId, target.targetKey);
      }
    },
    refetch: () => {
      void moneyQuery.refetch();
      for (const group of groups) {
        if (group.entry !== null) void group.pages.refetch({ cancelRefetch: false });
      }
      namedCampaign.refetch();
      namedEarmarked.refetch();
    },
  });

  const onSelectCycle = useCallback((cycle: number) => {
    setSelection((previous) => ({ ...previous, chosen: cycle }));
  }, []);
  const onShowAll = useCallback((cycle: number, group: MoneyGroupName) => {
    setSelection((previous) => ({
      ...previous,
      opened: withKey(previous.opened, allKey(cycle, group)),
    }));
  }, []);
  const { onShare } = share;
  const name = money?.name ?? null;
  const receiptShare = useMemo<ReceiptShare>(
    () =>
      name === null
        ? null
        : {
            onShare: (itemUrl) => {
              onShare(itemUrl, name);
            },
          },
    [name, onShare],
  );
  const onOpenLink = useCallback((url: string) => {
    void links.openExternal(url);
  }, []);

  if (!active) {
    return null;
  }
  // A cached 404 survives both revalidation and a failed request. A fresh 404
  // settles the switch above, so only then can it hide the section.
  if (notFound && !isSwitching) {
    return null;
  }
  if (
    moneyQuery.status === 'error' &&
    (money === undefined || (switchSettled && !hasOfflineAnswer))
  ) {
    return {
      status: 'error',
      code: failureCode(readApiFailure(moneyQuery.error)),
      onRetry: () => {
        void moneyQuery.refetch();
      },
    };
  }
  if (money === undefined) {
    return { status: 'loading' };
  }
  return {
    status: 'ready',
    data: {
      money,
      scope:
        money.scopes.length <= 1
          ? null
          : {
              value: requestedScope ?? money.scope,
              options: money.scopes,
              onSelect,
            },
      selectedCycle,
      onSelectCycle,
      all,
      onShowAll,
      committees,
      focus,
      report,
      share: receiptShare,
      shareMenu: share.menu,
      onOpenLink,
      methodHref: METHOD_HREF,
      notShownHref: NOT_SHOWN_HREF,
    },
    refreshing: isSwitching || moneyQuery.fetchStatus === 'fetching',
    stale: !online,
  };
}
