import type { MoneyGroupName, MoneyRow, PersonMoney } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useRecordReportFlow } from '@/features/record';
import type { ItemFocus, ReceiptShare } from '@/features/record';
import { failureCode, readApiFailure, useIsOnline } from '@/lib/view-models/query';
import { links } from '@/platform/links';

import { useMoneyRowsPages, useTopicRowsPages } from '../data/money-rows';
import { usePersonMoneyQuery } from '../data/person-money';
import { useFundingLinkShare } from '../data/share';

import { FUNDING_GROUPS, METHOD_HREF, NOT_SHOWN_HREF } from './constants';
import {
  allKey,
  initialCycle,
  locateRow,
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
const [CAMPAIGN, EARMARKED, OTHERS, LEADERSHIP, JFC] = FUNDING_GROUPS;

function withKey(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  return set.has(key) ? set : new Set([...set, key]);
}

function answeredNotFound(error: unknown): boolean {
  const failure = readApiFailure(error);
  return failure.kind === 'api' && failure.status === 404;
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
  const pages = useMoneyRowsPages({ personId, cycle, showAll, enabled: open });
  const { data, isPending, isError, isFetching, isFetchingNextPage, hasNextPage } = pages;
  const { isFetchNextPageError, fetchNextPage, refetch } = pages;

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
    isFetchNextPageError,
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
  const status = toTopicRowsStatus({ isPending, isFetching, isError, isFetchNextPageError });
  const entry = useMemo(
    () => (live ? { rows, status, onRetry } : null),
    [live, rows, status, onRetry],
  );
  const refetchLive = useCallback(() => {
    if (live) void refetch();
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
  const { personId, focus } = input;
  const active = input.shown && personId !== null;
  const moneyQuery = usePersonMoneyQuery(personId, active);
  const online = useIsOnline();
  const share = useFundingLinkShare();
  const money = active ? moneyQuery.data : undefined;

  const [chosen, setChosen] = useState<number | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string>>(NONE_OPENED);
  // The named committees' filter, until the reader drops it; it is never taken up again.
  const [cleared, setCleared] = useState(false);

  // A focused row outside its group's short list opens that group once, so its pages load.
  const located =
    money !== undefined && focus?.param === 'row' ? locateRow(money, focus.value) : null;
  const focusKey =
    located !== null && !located.inShortList ? allKey(located.cycle, located.group) : null;
  const [openedForFocus, setOpenedForFocus] = useState<string | null>(null);
  if (focusKey !== null && focusKey !== openedForFocus) {
    setOpenedForFocus(focusKey);
    setOpened((current) => withKey(current, focusKey));
  }

  const selectedCycle =
    money === undefined
      ? null
      : chosen !== null && money.periods.some((period) => period.cycle === chosen)
        ? chosen
        : initialCycle(money, { cycle: input.cycle, focus });

  // One call per group, always in the same order; a closed group's query is disabled.
  const shared = { personId, money, cycle: selectedCycle, opened };
  const campaign = useGroupPages({ ...shared, group: CAMPAIGN });
  const earmarked = useGroupPages({ ...shared, group: EARMARKED });
  const others = useGroupPages({ ...shared, group: OTHERS });
  const leadership = useGroupPages({ ...shared, group: LEADERSHIP });
  const jfc = useGroupPages({ ...shared, group: JFC });
  const groups = [campaign, earmarked, others, leadership, jfc];
  const { key: campaignKey, entry: campaignEntry } = campaign;
  const { key: earmarkedKey, entry: earmarkedEntry } = earmarked;
  const { key: othersKey, entry: othersEntry } = others;
  const { key: leadershipKey, entry: leadershipEntry } = leadership;
  const { key: jfcKey, entry: jfcEntry } = jfc;

  // The rows a topic line named: one call per group, always both, in this order.
  const namedKeys = input.committees ?? null;
  const keyText = namedKeys === null || namedKeys.length === 0 ? null : namedKeys.join(',');
  const keys = useMemo(() => (keyText === null ? null : keyText.split(',')), [keyText]);
  const filtering = active && keys !== null && !cleared;
  const named = { personId, cycle: selectedCycle, committees: keys, enabled: filtering };
  const namedCampaign = useNamedRows({ ...named, group: 'campaign' });
  const namedEarmarked = useNamedRows({ ...named, group: 'earmarked' });
  const onClear = useCallback(() => {
    setCleared(true);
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
  ]);

  // The focused row's group pages on until the row is loaded or the list ends.
  const focusGroup =
    focusKey === null ? null : (groups.find((each) => each.key === focusKey) ?? null);
  const focusRowKey = focus?.param === 'row' ? focus.value : null;
  const focusFound = focusGroup?.rows.some((row) => row.key === focusRowKey) ?? false;
  const focusCanPage =
    focusGroup !== null && focusGroup.pages.hasNextPage && !focusGroup.pages.isFetching;
  const focusFetchNext = focusGroup?.pages.fetchNextPage ?? null;
  useEffect(() => {
    if (!focusFound && focusCanPage && focusFetchNext !== null) void focusFetchNext();
  }, [focusFound, focusCanPage, focusFetchNext]);

  // After a report that placed a hold: E-FND-01 and every open E-FND-02 query, read again.
  const report = useRecordReportFlow({
    refetch: () => {
      void moneyQuery.refetch();
      for (const group of groups) {
        if (group.entry !== null) void group.pages.refetch();
      }
      namedCampaign.refetch();
      namedEarmarked.refetch();
    },
  });

  const onSelectCycle = useCallback((cycle: number) => {
    setChosen(cycle);
  }, []);
  const onShowAll = useCallback((cycle: number, group: MoneyGroupName) => {
    setOpened((current) => withKey(current, allKey(cycle, group)));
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
  // The switch turned off between the person's answer and this one.
  if (moneyQuery.error !== null && answeredNotFound(moneyQuery.error)) {
    return null;
  }
  if (money === undefined) {
    return moneyQuery.status === 'error'
      ? {
          status: 'error',
          code: failureCode(readApiFailure(moneyQuery.error)),
          onRetry: () => {
            void moneyQuery.refetch();
          },
        }
      : { status: 'loading' };
  }
  return {
    status: 'ready',
    data: {
      money,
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
    refreshing: moneyQuery.fetchStatus === 'fetching',
    stale: !online,
  };
}
