import { ApiError } from '@citizenrun/shared';
import type { MoneyRow, MoneyRowPage, PersonMoney } from '@citizenrun/shared';
import {
  getGetPersonMoneyQueryKey,
  getListPersonMoneyRowsInfiniteQueryKey,
  getPersonMoney,
} from '@citizenrun/shared/api';
import type { GetPersonMoneyParams, ListPersonMoneyRowsParams } from '@citizenrun/shared/api';
import { line, parseFundingNoneKey } from '@citizenrun/shared/record';
import { replaceEqualDeep, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  InfiniteData,
  Query,
  QueryClient,
  QueryFilters,
  QueryKey,
  UseQueryResult,
} from '@tanstack/react-query';

import { rowScope } from '../view-models/funding-section.build';
import { answeredNotFound } from '../view-models/person-funding.build';

function inScope(scope: string | null): NonNullable<QueryFilters['predicate']> {
  // Both generated keys end in the request parameters. The default read omits them.
  return ({ queryKey }) => {
    const params = queryKey.at(-1);
    if (typeof params !== 'object' || params === null || !('scope' in params)) return true;
    return scope === null || params.scope === scope;
  };
}

function redact(row: MoneyRow): MoneyRow {
  return {
    ...row,
    underReview: true,
    amountCents: null,
    count: null,
    line: line('money.under_review', {}),
    sideLine: null,
    notes: [],
    filerAsOf: null,
    links: [],
  };
}

type PageSource = { queryKey: QueryKey; params: ListPersonMoneyRowsParams };

function holdPages(
  client: QueryClient,
  personId: string,
  scope: string | null,
  targets: ReadonlySet<string>,
  source?: PageSource,
) {
  if (targets.size === 0) return;
  const lists = {
    queryKey: getListPersonMoneyRowsInfiniteQueryKey(personId),
    predicate: inScope(scope),
  };
  // A page can overlap another filter of this same group. Let its own cursor
  // finish, and leave other periods and groups (including other topic reads) alone.
  const siblings = {
    queryKey: source
      ? getListPersonMoneyRowsInfiniteQueryKey(personId, {
          cycle: source.params.cycle,
          channel: source.params.channel,
          recipientKind: source.params.recipientKind,
        })
      : lists.queryKey,
    predicate: (query) => query.queryKey !== source?.queryKey && lists.predicate(query),
  } satisfies QueryFilters;
  const interrupted = client
    .getQueryCache()
    .findAll({ ...siblings, type: 'active' })
    .filter(({ state }) => state.fetchStatus !== 'idle')
    .map((query) => ({ query, meta: query.state.fetchMeta }));
  void client.cancelQueries(siblings);
  const matches = (row: MoneyRow) => targets.has(row.reportTarget.targetKey);
  client.setQueriesData<InfiniteData<MoneyRowPage>>(lists, (data) => {
    if (!data?.pages.some((page) => page.items.some(matches))) return undefined;
    return {
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        items: page.items.map((row) => (matches(row) ? redact(row) : row)),
      })),
    };
  });
  // Cancellation restores the previous fetch metadata. Resume the interrupted
  // direction so a pending "More" still appends to the redacted pages.
  for (const { query, meta } of interrupted) {
    void query.fetch(undefined, meta === null ? {} : { meta }).catch(() => undefined);
  }
}

/** Apply a confirmed hold before any refresh, including to closed groups and topic filters. */
export function holdMoneyRow(client: QueryClient, personId: string, targetKey: string): void {
  holdMoneyRows(client, personId, rowScope(targetKey), new Set([targetKey]));
}

export function holdFundingNone(client: QueryClient, personId: string, targetKey: string): void {
  const scope = parseFundingNoneKey(targetKey)?.scope ?? null;
  holdSummaries(client, personId, scope, new Set([targetKey]));
}

// A held statement has no report target. Use a cache-only identity while the
// default and explicit reads overlap, never a replacement report target.
function statementKey(
  personId: string,
  scope: string,
  cycle: number,
  kind: 'ie' | 'committeeMoney',
): string {
  return `statement:${personId}:${scope}:${String(cycle)}:${kind}`;
}

function redactSummary(money: PersonMoney, targets: ReadonlySet<string>): PersonMoney {
  if (targets.size === 0) return money;
  const matches = (row: MoneyRow) => !row.underReview && targets.has(row.reportTarget.targetKey);
  const periods = money.periods.map((period) => {
    const { ie, committeeMoney } = period.noneReportTargets;
    const holdIe =
      (ie !== null && targets.has(ie.targetKey)) ||
      (period.ieNone?.template === 'money.ie_none' &&
        targets.has(statementKey(money.personId, money.scope, period.cycle, 'ie')));
    const holdCommittee =
      (committeeMoney !== null && targets.has(committeeMoney.targetKey)) ||
      (period.noCommitteeMoney?.template === 'money.no_committee_money' &&
        targets.has(statementKey(money.personId, money.scope, period.cycle, 'committeeMoney')));
    if (!holdIe && !holdCommittee && !period.groups.some((group) => group.rows.some(matches))) {
      return period;
    }
    return {
      ...period,
      ieNone: holdIe ? line('money.under_review', {}) : period.ieNone,
      noCommitteeMoney: holdCommittee ? line('money.under_review', {}) : period.noCommitteeMoney,
      noneReportTargets: {
        ie: holdIe ? null : ie,
        committeeMoney: holdCommittee ? null : committeeMoney,
      },
      noneItemUrls: {
        ie: holdIe ? null : period.noneItemUrls.ie,
        committeeMoney: holdCommittee ? null : period.noneItemUrls.committeeMoney,
      },
      groups: period.groups.map((group) => ({
        ...group,
        rows: group.rows.map((row) => (matches(row) ? redact(row) : row)),
      })),
    };
  });
  return periods.some((period, i) => period !== money.periods[i]) ? { ...money, periods } : money;
}

function holdPendingRead(queryKey: QueryKey, targets: ReadonlySet<string>) {
  const holds = inFlight.get(queryKey);
  if (holds) {
    for (const key of targets) holds.add(key);
  }
}

function holdSummaries(
  client: QueryClient,
  personId: string,
  scope: string | null,
  targets: ReadonlySet<string>,
): void {
  const answers = { queryKey: getGetPersonMoneyQueryKey(personId), predicate: inScope(scope) };
  for (const { queryKey, state } of client.getQueryCache().findAll(answers)) {
    // Keep live scope changes and other holds from a refresh that started before this hold.
    if (state.fetchStatus === 'fetching') holdPendingRead(queryKey, targets);
    const money = client.getQueryData<PersonMoney | null>(queryKey);
    if (!money) continue;
    const next = redactSummary(money, targets);
    if (next === money) continue;
    const data = client.setQueryData<PersonMoney>(queryKey, next, {
      updatedAt: state.dataUpdatedAt,
    });
    const order = applied.get(money);
    if (data && order !== undefined) applied.set(data, order);
  }
  if (scope !== null) {
    const explicit = cachedAnswer(client, personId, scope, { scope });
    if (explicit) seedDefault(client, explicit.data);
  }
}

/** Redact both summary keys and every other cached list in one pass per response. */
export function holdMoneyRows(
  client: QueryClient,
  personId: string,
  scope: string | null,
  targets: ReadonlySet<string>,
  source?: PageSource,
): void {
  if (targets.size === 0) return;
  holdSummaries(client, personId, scope, targets);
  holdPages(client, personId, scope, targets, source);
}

/** A failed refresh keeps its data. A 404 still takes the section down. */
function cachedAnswer(
  client: QueryClient,
  personId: string,
  scope: string,
  params?: GetPersonMoneyParams,
) {
  const key = getGetPersonMoneyQueryKey(personId, params);
  const state = client.getQueryState<CachedMoney>(key);
  if (state?.data?.personId !== personId || state.data.scope !== scope) {
    return null;
  }
  return { key, data: state.data, updatedAt: state.dataUpdatedAt };
}

/** An explicitly opened default can outlive the inactive unscoped entry. */
function cachedDefault(client: QueryClient, personId: string) {
  const scope = newestList(client, personId, null)?.scopes[0];
  return scope === undefined ? null : cachedAnswer(client, personId, scope, { scope });
}

/** Resolve the scope left on screen from the same caches that receive holds. */
export function cachedScope(client: QueryClient, personId: string, scope: string) {
  const answer =
    cachedAnswer(client, personId, scope, { scope }) ?? cachedAnswer(client, personId, scope);
  return answer && client.getQueryData<PersonMoney>(answer.key);
}

/** A shared receipt can outlive the default entry. A cached 404 is also an answer. */
export function cachedReceiptScope(client: QueryClient, personId: string, rowKey: string) {
  const scope = rowScope(rowKey);
  if (scope === null) return null;
  const key = getGetPersonMoneyQueryKey(personId, { scope });
  const money = client.getQueryData<PersonMoney | null>(key);
  if (money === null) return scope;
  return money?.personId === personId && money.scope === scope ? scope : null;
}

type CachedMoney = PersonMoney | null;

// Carry the request order through to cache commit, including when a 404 has no body.
// Manual writes and copies between keys already contain the final cache value.
type MoneyRead = {
  queryKey: QueryKey;
  order: number;
  holds: Set<string>;
  answer: CachedMoney;
};
let nextRead = 0;
const inFlight = new WeakMap<QueryKey, Set<string>>();
const applied = new WeakMap<PersonMoney, number>();
// The request order of the answer that supplied `scopes`, when newer than the periods'.
const listed = new WeakMap<PersonMoney, number>();
// Null has no object identity. Keep its scope and order only as long as the query lives.
const withdrawn = new WeakMap<QueryKey, { scope: string; order: number }>();

function lastAnswer(key: QueryKey, id: string, data: CachedMoney | undefined) {
  if (data === null) {
    const missing = withdrawn.get(key);
    return missing && { ...missing, data };
  }
  if (data?.personId !== id) return undefined;
  return { scope: data.scope, order: applied.get(data) ?? 0, data };
}

type ScopeList = { order: number; scopes: readonly string[] };

function listOrder(money: PersonMoney): number {
  return listed.get(money) ?? applied.get(money) ?? 0;
}

/**
 * The person's scopes as the newest answer of any key and scope lists them (E-FND-01).
 * An answer kept for its periods can be older than the list of choices.
 */
function newestList(
  client: QueryClient,
  personId: string,
  own: ScopeList | null,
  skip?: Query,
): ScopeList | null {
  let list = own;
  const answers = { queryKey: getGetPersonMoneyQueryKey(personId) };
  for (const query of client.getQueryCache().findAll(answers)) {
    const money = query.state.data as CachedMoney | undefined;
    if (query === skip || !money || money.personId !== personId) continue;
    const order = listOrder(money);
    if (!list || order > list.order) list = { order, scopes: money.scopes };
  }
  return list;
}

/** The same answer with the newer list of choices; its periods keep their request order. */
function withList(money: PersonMoney, list: ScopeList): PersonMoney {
  const same =
    money.scopes.length === list.scopes.length &&
    money.scopes.every((scope, index) => scope === list.scopes[index]);
  if (same || listOrder(money) >= list.order) return money;
  const copy = { ...money, scopes: [...list.scopes] };
  applied.set(copy, applied.get(money) ?? 0);
  listed.set(copy, list.order);
  return copy;
}

/** Write a cached answer in place: its age, status and any read in flight stay. */
function rewrite(client: QueryClient, query: Query, money: PersonMoney) {
  if (query.state.fetchStatus === 'idle') {
    query.setState({ data: money });
    return;
  }
  const stored = client.setQueryData<PersonMoney>(query.queryKey, money, {
    updatedAt: query.state.dataUpdatedAt,
  });
  if (stored && stored !== money) {
    applied.set(stored, applied.get(money) ?? 0);
    listed.set(stored, listOrder(money));
  }
}

/** Every other kept answer of the person offers the newest list of choices. */
function syncLists(client: QueryClient, personId: string, list: ScopeList, skip?: Query) {
  const answers = { queryKey: getGetPersonMoneyQueryKey(personId) };
  for (const query of client.getQueryCache().findAll(answers)) {
    const money = query.state.data as CachedMoney | undefined;
    if (query === skip || !money || money.personId !== personId) continue;
    const next = withList(money, list);
    if (next !== money) rewrite(client, query, next);
  }
}

// A new default can displace the only copy of another scope's periods.
// Keep the newer periods, their age and holds under the explicit key, with the new list.
function retainFormerDefault(client: QueryClient, money: PersonMoney, skip?: Query) {
  const previous = client.getQueryState<CachedMoney>(getGetPersonMoneyQueryKey(money.personId));
  if (!previous?.data) return;
  const former = previous.data;
  if (
    former.personId !== money.personId ||
    former.scope === money.scope ||
    !money.scopes.includes(former.scope)
  ) {
    return;
  }
  const key = getGetPersonMoneyQueryKey(money.personId, { scope: former.scope });
  const query = client.getQueryCache().find<CachedMoney>({ queryKey: key, exact: true });
  if (skip !== undefined && query === skip) return;
  const explicit = query?.state;
  if (explicit?.data === null) return;
  const kept =
    explicit?.data && (applied.get(explicit.data) ?? 0) >= (applied.get(former) ?? 0)
      ? { data: explicit.data, updatedAt: explicit.dataUpdatedAt }
      : { data: former, updatedAt: previous.dataUpdatedAt };
  const list = { order: listOrder(money), scopes: money.scopes };
  const data = withList(kept.data, list);
  if (data === explicit?.data) return;
  const copy = client.setQueryData<PersonMoney>(key, data, { updatedAt: kept.updatedAt });
  if (copy) {
    applied.set(copy, applied.get(kept.data) ?? 0);
    listed.set(copy, Math.max(list.order, listOrder(kept.data)));
  }
}

// E-FND-01 names its default first. A cached 404 must stay hidden.
function seedDefault(client: QueryClient, money: PersonMoney) {
  if (money.scope !== money.scopes[0]) return;
  const key = getGetPersonMoneyQueryKey(money.personId);
  const previous = client.getQueryData<CachedMoney>(key);
  const order = applied.get(money) ?? 0;
  if (previous === null) return;
  // Newer periods of the same scope stay. A former default gives way to the newest list.
  if (previous && previous.scope === money.scope && (applied.get(previous) ?? 0) >= order) return;
  retainFormerDefault(client, money);
  const copy = client.setQueryData<PersonMoney>(key, money);
  if (copy) {
    applied.set(copy, order);
    listed.set(copy, listOrder(money));
  }
}

/**
 * When the newest list names another default, the default entry takes that scope's
 * kept periods, so reopening shows it even offline. Without them it keeps its answer.
 */
function resolveDefault(client: QueryClient, personId: string, skip?: Query) {
  const list = newestList(client, personId, null, skip);
  const scope = list?.scopes[0];
  const query = client
    .getQueryCache()
    .find<CachedMoney>({ queryKey: getGetPersonMoneyQueryKey(personId), exact: true });
  const former = query?.state.data;
  if (!list || scope === undefined || !query || (skip !== undefined && query === skip)) return;
  if (!former || former.personId !== personId || former.scope === scope) return;
  const params = { scope };
  const source = client
    .getQueryCache()
    .find({ queryKey: getGetPersonMoneyQueryKey(personId, params) });
  const explicit =
    skip !== undefined && source === skip ? null : cachedAnswer(client, personId, scope, params);
  if (!explicit) return;
  const money = withList(explicit.data, list);
  retainFormerDefault(client, money, skip);
  const copy = client.setQueryData<PersonMoney>(query.queryKey, money, {
    updatedAt: explicit.updatedAt,
  });
  if (copy) {
    applied.set(copy, applied.get(explicit.data) ?? 0);
    listed.set(copy, listOrder(money));
  }
}

function acceptAnswer(
  client: QueryClient,
  id: string,
  params: GetPersonMoneyParams | undefined,
  previous: CachedMoney | undefined,
  incoming: CachedMoney | MoneyRead,
) {
  if (!incoming || !('answer' in incoming)) return replaceEqualDeep(previous, incoming);
  const { queryKey, answer, order, holds } = incoming;
  const current = lastAnswer(queryKey, id, previous);
  // An unscoped 404 can withdraw only the scope this key actually answered.
  const scope = answer?.scope ?? params?.scope ?? current?.scope;
  if (scope === undefined) return null;
  const other = client.getQueryCache().find<CachedMoney>({
    queryKey: getGetPersonMoneyQueryKey(id, params === undefined ? { scope } : undefined),
  });
  const peer = other && lastAnswer(other.queryKey, id, other.state.data);
  const newer =
    current?.scope === scope && current.order > order
      ? current
      : peer?.scope === scope && peer.order > order
        ? peer
        : undefined;
  if (newer?.data === null) {
    withdrawn.set(queryKey, newer);
    return null;
  }
  // Request order decides which periods to keep, but either overlapping read
  // can reach the server last and discover a hold the other one missed.
  const held = new Set<string>();
  const heldRows = new Set<string>();
  for (const period of answer?.periods ?? []) {
    if (period.ieNone?.template === 'money.under_review') {
      held.add(statementKey(id, scope, period.cycle, 'ie'));
    }
    if (period.noCommitteeMoney?.template === 'money.under_review') {
      held.add(statementKey(id, scope, period.cycle, 'committeeMoney'));
    }
    for (const group of period.groups) {
      for (const row of group.rows) {
        if (row.underReview) heldRows.add(row.reportTarget.targetKey);
      }
    }
  }
  for (const key of heldRows) held.add(key);
  // An older default read can still report holds for its former scope.
  if (params === undefined && current && current.scope !== scope && current.order > order) {
    if (held.size > 0) holdSummaries(client, id, scope, held);
    holdPages(client, id, scope, heldRows);
    return current.data;
  }
  if (newer && held.size === 0) return newer.data;
  const sameScope = peer?.scope === scope || (params === undefined && !other?.state.data);
  if (answer === null) {
    const removal = { scope, order };
    withdrawn.set(queryKey, removal);
    if (other && sameScope) {
      withdrawn.set(other.queryKey, removal);
      client.setQueryData(other.queryKey, null);
    }
    return null;
  }
  // The newest list of choices wins, whichever key, scope or period data it came with.
  const self = client.getQueryCache().find({ queryKey, exact: true });
  const source = newer?.data ?? answer;
  const own = { order: newer ? listOrder(newer.data) : order, scopes: source.scopes };
  const list = newestList(client, id, own, self) ?? own;
  const data = replaceEqualDeep(
    previous,
    withList(newer ? redactSummary(newer.data, held) : redactSummary(answer, holds), list),
  );
  const acceptedOrder = newer?.order ?? order;
  applied.set(data, acceptedOrder);
  listed.set(data, Math.max(list.order, acceptedOrder));
  if (params === undefined) retainFormerDefault(client, data, self);
  if (other && sameScope) {
    const copy = client.setQueryData<PersonMoney>(other.queryKey, data);
    if (copy) {
      applied.set(copy, acceptedOrder);
      listed.set(copy, listOrder(data));
    }
  } else if (params !== undefined) {
    seedDefault(client, data);
  }
  syncLists(client, id, { order: listOrder(data), scopes: data.scopes }, self);
  if (params !== undefined) {
    resolveDefault(client, id, self);
  } else if (data.scope !== data.scopes[0]) {
    // An older default answer: once it is stored, move the entry to the newest default.
    queueMicrotask(() => {
      resolveDefault(client, id);
    });
  }
  // The other spelling of the default may have started later but read the
  // server first. Redact its pending snapshot even if it wins by request order.
  if (other?.state.fetchStatus === 'fetching') holdPendingRead(other.queryKey, held);
  holdPages(client, id, answer.scope, heldRows);
  return data;
}

/**
 * E-FND-01 for one person, with no `cycle`: every period of the window in one answer.
 * Use the shared PersonMoney schema for cached answers. The generated model loses
 * the nullability of some lines, including the two absence statements.
 */
export function usePersonMoneyQuery(
  personId: string | null,
  enabled: boolean,
  scope: string | null,
): UseQueryResult<PersonMoney | null> {
  const client = useQueryClient();
  const id = personId ?? '';
  const params = scope === null ? undefined : { scope };
  const queryKey = getGetPersonMoneyQueryKey(id, params);
  // Seed either spelling of the default from the other, preserving its age.
  const initial =
    personId === null || client.getQueryState(queryKey)?.data !== undefined
      ? null
      : scope === null
        ? cachedDefault(client, personId)
        : cachedAnswer(client, personId, scope);
  return useQuery<CachedMoney | MoneyRead, Error, PersonMoney | null>({
    queryKey,
    enabled: enabled && personId !== null,
    ...(initial && { initialData: initial.data, initialDataUpdatedAt: initial.updatedAt }),
    placeholderData: (previous) =>
      previous && 'personId' in previous && previous.personId === personId ? previous : undefined,
    queryFn: async ({ queryKey, signal }) => {
      const order = ++nextRead;
      const holds = new Set<string>();
      inFlight.set(queryKey, holds);
      // A 404 replaces the cached answer. A subsequent network failure must
      // never expose the old rows again, even when the section reopens offline.
      const answer = await getPersonMoney(id, params, { signal }).catch((error: unknown) => {
        if (answeredNotFound(error)) return null;
        throw error;
      });
      if (answer && (answer.personId !== id || (scope !== null && answer.scope !== scope))) {
        // A mismatched response must not replace the last answer under this key.
        throw new ApiError('internal');
      }
      if (signal.aborted) return answer;
      return { queryKey, order, holds, answer };
    },
    structuralSharing: (previous, incoming) =>
      acceptAnswer(
        client,
        id,
        params,
        previous as CachedMoney | undefined,
        incoming as CachedMoney | MoneyRead,
      ),
  });
}
