import type { MoneyGroupName, MoneyHistoryEntry, PersonMoney } from '@citizenrun/shared';
import { parseMoneyRowKey } from '@citizenrun/shared/funding';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { ItemFocus } from '@/features/record';

import type { FundingT, PresentCtx } from '@/ui/present/present-funding';
import { NO_REPORT, presentMoneyHistory } from '@/ui/present/present-money-depth';

import { FEDERAL_SCOPE, TOPIC_ROWS_MAX_KEYS } from './constants';
import type { ShowAllEntry, TopicRowsEntry } from './funding-section.types';

/** An entity key E-FND-02's `committee` admits. */
const FEC_ENTITY_KEY = /^fec:C\d{8}$/;

/** The scope encoded in a receipt key, or null for an unrecognized key. */
export function rowScope(rowKey: string): string | null {
  const parts = parseMoneyRowKey(rowKey);
  if (parts === null) return null;
  return parts.form === 'state' ? parts.state : FEDERAL_SCOPE;
}

/** The other available scope requested by a shared receipt. */
export function focusScope(money: PersonMoney, focus: ItemFocus): string | null {
  if (focus?.param !== 'row') return null;
  const scope = rowScope(focus.value);
  return scope !== null && scope !== money.scope && money.scopes.includes(scope) ? scope : null;
}

/** Every period on record; none from an API, or an answer held from one, that sends no history. */
export function historyOf(money: {
  readonly history?: readonly MoneyHistoryEntry[];
}): readonly MoneyHistoryEntry[] {
  return money.history ?? [];
}

/** Why the person has no report at all, where the law asks for none; null for any other reason. */
export function noReportLine(money: Pick<PersonMoney, 'coverageLine'>): RenderedLine | null {
  return money.coverageLine?.template.startsWith(NO_REPORT) === true ? money.coverageLine : null;
}

/**
 * Whether the section has something to read: a period, a report by a lobbyist, a campaign on record
 * with something to say of it, or why there is none.
 */
export function holdsMoney(money: PersonMoney, t: FundingT, ctx: PresentCtx): boolean {
  return (
    money.periods.length > 0 ||
    money.lobbying.length > 0 ||
    presentMoneyHistory(historyOf(money), t, ctx, null, '').props !== null ||
    noReportLine(money) !== null
  );
}

/** The level of the scope the answer is of; the scope's code says it where no view of it was sent. */
export function levelOf(money: {
  readonly scope: string;
  readonly scopeViews?: PersonMoney['scopeViews'];
}): PersonMoney['scopeViews'][number]['level'] {
  const view = money.scopeViews?.find((each) => each.scope === money.scope);
  return (
    view?.level ??
    (money.scope === FEDERAL_SCOPE ? 'federal' : money.scope.includes('-') ? 'local' : 'state')
  );
}

/** The key of one group's "Show all" in one period. */
export function allKey(cycle: number, group: MoneyGroupName): string {
  return `${String(cycle)}:${group}`;
}

/**
 * The period a row key belongs to and the group whose "Show all" holds it; null when it is in no
 * period of the answer. The key is read only to find where to look, never to build a report target.
 */
export function locateRow(
  money: PersonMoney,
  rowKey: string,
): { cycle: number; group: MoneyGroupName; inShortList: boolean } | null {
  for (const period of money.periods) {
    for (const group of period.groups) {
      if (group.rows.some((row) => row.key === rowKey)) {
        return { cycle: period.cycle, group: group.group, inShortList: true };
      }
    }
  }
  const parts = parseMoneyRowKey(rowKey);
  if (parts === null) {
    return null;
  }
  const period = money.periods.find((each) => each.cycle === parts.cycle);
  if (period === undefined) {
    return null;
  }
  const holders = period.groups.filter(
    (group) => group.showAll?.channels.includes(parts.channel) === true,
  );
  const [holder] = holders;
  return holders.length === 1 && holder !== undefined
    ? { cycle: period.cycle, group: holder.group, inShortList: false }
    : null;
}

/**
 * The period drawn first. A new period that is not the default is never chosen unless asked for;
 * `?cycle=` outside the window is ignored.
 */
export function initialCycle(
  money: PersonMoney,
  request: { cycle: number | null; focus: ItemFocus },
): number | null {
  const first = money.periods[0];
  if (first === undefined) {
    return null;
  }
  const inWindow = (cycle: number | null): cycle is number =>
    cycle !== null && money.periods.some((period) => period.cycle === cycle);
  const { focus } = request;
  if (focus?.param === 'row') {
    const located = locateRow(money, focus.value);
    if (located !== null) {
      return located.cycle;
    }
  }
  if (focus?.param === 'none' && inWindow(request.cycle)) {
    return request.cycle;
  }
  if (inWindow(request.cycle)) {
    return request.cycle;
  }
  if (inWindow(money.defaultCycle)) {
    return money.defaultCycle;
  }
  return first.cycle;
}

/**
 * Where a group's paging stands. `isError` means the first page failed (no page arrived); a failed
 * later page is `isFetchNextPageError`.
 */
export function toShowAllStatus(q: {
  isPending: boolean;
  isError: boolean;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  isFetchNextPageError: boolean;
}): ShowAllEntry['status'] {
  if (q.isPending) return 'loading';
  if (q.isError) return 'moreFailed';
  if (q.isFetchNextPageError) return 'moreFailed';
  if (q.isFetchingNextPage) return 'loadingMore';
  if (!q.hasNextPage) return 'end';
  return 'ready';
}

/**
 * `?committees=` as E-FND-02's `committee` admits it: the `fec:` keys in the order given, each once,
 * at most 20; null when none is left.
 */
export function parseCommitteesParam(raw: string | undefined): readonly string[] | null {
  if (raw === undefined) {
    return null;
  }
  const keys: string[] = [];
  for (const part of raw.split(',')) {
    const key = part.trim();
    if (FEC_ENTITY_KEY.test(key) && !keys.includes(key)) {
      keys.push(key);
    }
  }
  const kept = keys.slice(0, TOPIC_ROWS_MAX_KEYS);
  return kept.length === 0 ? null : kept;
}

/** Where one group's named rows stand: loading while a page is pending or fetching, failed when one failed. */
export function toTopicRowsStatus(q: {
  isPending: boolean;
  isFetching: boolean;
  isError: boolean;
  isFetchNextPageError: boolean;
}): TopicRowsEntry['status'] {
  if (q.isPending || q.isFetching) return 'loading';
  if (q.isError || q.isFetchNextPageError) return 'failed';
  return 'ready';
}
