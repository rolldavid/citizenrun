import { getGetFeedInfiniteQueryKey, getListSuggestionsQueryKey } from '@citizenrun/shared/api';
import type { InfiniteData, Query, QueryClient, QueryKey } from '@tanstack/react-query';
import type {
  FeedItem,
  FeedPage,
  OfficeSummary,
  Page,
  PersonSummary,
  PostView,
  SuggestionView,
  UserSummary,
} from '@citizenrun/shared';

import { replayOptimisticChanges, writeCachePatch } from './optimistic';
import type { CachePlace } from './optimistic';

// The feed's cache shapes and the patches the optimistic toggles apply to them. The feed and the
// suggestions are patched in place and never invalidated (D-179).

export type FeedInfiniteData = InfiniteData<FeedPage, string | undefined>;

type FeedEdit = (data: FeedInfiniteData) => FeedInfiniteData;
// A cursor belongs to the current snapshot. Keep one confirmed edit per field until
// a first page requested after that edit replaces the snapshot.
const confirmed = new WeakMap<Query, Map<string, FeedEdit>>();

function remember(query: Query, field: string, edit: FeedEdit): void {
  const edits = confirmed.get(query) ?? new Map<string, FeedEdit>();
  edits.set(field, edit);
  confirmed.set(query, edits);
}

/** Keep a successful local edit even when the affected item is on a page still loading. */
export function commitFeedEdit(query: Query, field: string, edit: FeedEdit): void {
  remember(query, field, edit);
  if (query.state.data === undefined) return;
  void query.cancel({ revert: true });
  writeCachePatch(query, edit(query.state.data as FeedInfiniteData));
}

/** Capture which confirmations the new request can already know about. */
export function startFeedReplacement(query: Query): (data: FeedInfiniteData) => FeedInfiniteData {
  const previous = new Map(confirmed.get(query));
  return (data) => {
    const edits = confirmed.get(query);
    for (const [field, edit] of previous) {
      if (edits?.get(field) === edit) edits.delete(field);
    }
    return reconcileFeedRead(query, data);
  };
}

// How often each feed was started over.
const restarts = new WeakMap<Query, number>();

/** Rises with every restart: an answer asked for before the last one belongs to a feed that is gone. */
export function feedRestarts(query: Query): number {
  return restarts.get(query) ?? 0;
}

/**
 * After a change of what the feed is made from (personalization, the location): every page of the
 * old order goes at once, a page still on its way is dropped, and a Home that is open asks for the
 * first page. The server refuses the old order from the same moment on.
 */
export function restartFeed(client: QueryClient): void {
  const filters = { queryKey: feedQueryKey() };
  for (const query of client.getQueryCache().findAll(filters)) {
    restarts.set(query, feedRestarts(query) + 1);
    confirmed.delete(query);
  }
  void client.resetQueries(filters);
}

/** Apply edits only to the received pages. For a cursor, extend each pending
 * toggle's before/after snapshots with the corresponding version of the new page. */
export function reconcileFeedRead(
  query: Query,
  data: FeedInfiniteData,
  append = false,
): FeedInfiniteData {
  const current = query.state.data as FeedInfiniteData | undefined;
  const offset = append && current ? current.pages.length : 0;
  if (offset && offset >= data.pages.length) return current ?? data;
  let received =
    offset > 0
      ? { pages: data.pages.slice(offset), pageParams: data.pageParams.slice(offset) }
      : data;
  for (const edit of confirmed.get(query)?.values() ?? []) received = edit(received);
  const merge = (previous: unknown, incoming: unknown): FeedInfiniteData => {
    const next = incoming as FeedInfiniteData;
    if (!offset || !previous) return next;
    const prior = previous as FeedInfiniteData;
    return { pages: [...prior.pages, ...next.pages], pageParams: data.pageParams };
  };
  return merge(current, replayOptimisticChanges(query, received, merge));
}

export type FeedEntityPatch =
  | { entity: 'office'; id: string; following?: boolean; bookmarked?: boolean; running?: boolean }
  | {
      entity: 'post';
      id: string;
      liked?: boolean;
      likesDelta?: number;
      likeCount?: number;
      reposted?: boolean;
      repostsDelta?: number;
    }
  | { entity: 'user'; id: string; following: boolean }
  | { entity: 'person'; id: string; following: boolean };

/** The generated infinite query key of GET /v1/feed with no params: the feed's key and the prefix of every feed cache. */
export function feedQueryKey(): QueryKey {
  return getGetFeedInfiniteQueryKey();
}

/** The generated query key of GET /v1/suggestions with no params, used as a prefix. */
export function suggestionsQueryKeyPrefix(): QueryKey {
  return getListSuggestionsQueryKey();
}

/** The array with fn applied to each entry; the same array when no entry changed. */
function mapKeeping<T>(items: readonly T[], fn: (item: T) => T): T[] | null {
  const next = items.map(fn);
  return next.some((item, index) => item !== items[index]) ? next : null;
}

function mapArray<T>(items: T[], fn: (item: T) => T): T[] {
  return mapKeeping(items, fn) ?? items;
}

function patchPerson(person: PersonSummary, patch: FeedEntityPatch): PersonSummary {
  if (
    patch.entity !== 'person' ||
    person.id !== patch.id ||
    person.viewer.following === patch.following
  ) {
    return person;
  }
  return { ...person, viewer: { ...person.viewer, following: patch.following } };
}

function patchUser(user: UserSummary, patch: FeedEntityPatch): UserSummary {
  if (
    patch.entity !== 'user' ||
    user.id !== patch.id ||
    user.viewer.following === patch.following
  ) {
    return user;
  }
  return { ...user, viewer: { ...user.viewer, following: patch.following } };
}

function patchOfficeViewer(office: OfficeSummary, patch: FeedEntityPatch): OfficeSummary {
  if (patch.entity !== 'office' || office.id !== patch.id) {
    return office;
  }
  const viewer = { ...office.viewer };
  if (patch.following !== undefined) viewer.following = patch.following;
  if (patch.bookmarked !== undefined) viewer.bookmarked = patch.bookmarked;
  if (patch.running !== undefined) viewer.running = patch.running;
  const same =
    viewer.following === office.viewer.following &&
    viewer.bookmarked === office.viewer.bookmarked &&
    viewer.running === office.viewer.running;
  return same ? office : { ...office, viewer };
}

function patchOffice(office: OfficeSummary, patch: FeedEntityPatch): OfficeSummary {
  const patched = patchOfficeViewer(office, patch);
  const holder = patched.featuredOfficeholder;
  if (holder === null) {
    return patched;
  }
  const nextHolder = patchPerson(holder, patch);
  return nextHolder === holder ? patched : { ...patched, featuredOfficeholder: nextHolder };
}

function patchOffices(offices: OfficeSummary[], patch: FeedEntityPatch): OfficeSummary[] {
  return mapArray(offices, (office) => patchOffice(office, patch));
}

type RepostOriginal = NonNullable<PostView['repostOf']>;

/** A post's own fields: its like, its repost, its author and its shared office. */
function patchPostFields<P extends PostView | RepostOriginal>(post: P, patch: FeedEntityPatch): P {
  let next = post;
  if (patch.entity === 'post' && post.id === patch.id) {
    const liked = patch.liked ?? post.viewer.liked;
    const delta = patch.liked === post.viewer.liked ? 0 : (patch.likesDelta ?? 0);
    const likes = patch.likeCount ?? Math.max(0, post.counts.likes + delta);
    const reposted = patch.reposted ?? post.viewer.reposted;
    const repostDelta = patch.reposted === post.viewer.reposted ? 0 : (patch.repostsDelta ?? 0);
    const reposts = Math.max(0, post.counts.reposts + repostDelta);
    if (
      liked !== post.viewer.liked ||
      likes !== post.counts.likes ||
      reposted !== post.viewer.reposted ||
      reposts !== post.counts.reposts
    ) {
      next = {
        ...next,
        viewer: { ...post.viewer, liked, reposted },
        counts: { ...post.counts, likes, reposts },
      };
    }
  }
  const author = patchUser(post.author, patch);
  if (author !== post.author) {
    next = { ...next, author };
  }
  if (post.sharedOffice !== null) {
    const sharedOffice = patchOffice(post.sharedOffice, patch);
    if (sharedOffice !== post.sharedOffice) {
      next = { ...next, sharedOffice };
    }
  }
  return next;
}

function patchPost(post: PostView, patch: FeedEntityPatch): PostView {
  const next = patchPostFields(post, patch);
  if (post.repostOf === null) {
    return next;
  }
  const repostOf = patchPostFields(post.repostOf, patch);
  return repostOf === post.repostOf ? next : { ...next, repostOf };
}

function patchSuggestion(suggestion: SuggestionView, patch: FeedEntityPatch): SuggestionView {
  switch (suggestion.targetType) {
    case 'user': {
      const user = patchUser(suggestion.user, patch);
      return user === suggestion.user ? suggestion : { ...suggestion, user };
    }
    case 'person': {
      const person = patchPerson(suggestion.person, patch);
      return person === suggestion.person ? suggestion : { ...suggestion, person };
    }
    case 'office': {
      const office = patchOffice(suggestion.office, patch);
      return office === suggestion.office ? suggestion : { ...suggestion, office };
    }
    default:
      return suggestion; // a target type this build does not know passes through
  }
}

/** Applies fn to every item of every page; an item fn returns unchanged keeps its page's identity. */
export function updateFeedItems(
  data: FeedInfiniteData,
  fn: (item: FeedItem) => FeedItem,
): FeedInfiniteData {
  const pages = mapKeeping(data.pages, (page) => {
    const items = mapKeeping(page.items, fn);
    return items === null ? page : { ...page, items };
  });
  return pages === null ? data : { ...data, pages };
}

/** The item with the entity's viewer flags and counts patched wherever it appears; the same object when nothing matched. */
export function patchFeedItem(item: FeedItem, patch: FeedEntityPatch): FeedItem {
  switch (item.type) {
    case 'post':
    case 'office_share':
    case 'share': {
      const post = patchPost(item.post, patch);
      return post === item.post ? item : { ...item, post };
    }
    case 'repost': {
      // The item's reposts and repostCount are the followed reposters', never the viewer's own.
      const original = patchPost(item.original, patch);
      const reposts = mapArray(item.reposts, (entry) => {
        const author = patchUser(entry.author, patch);
        return author === entry.author ? entry : { ...entry, author };
      });
      return original === item.original && reposts === item.reposts
        ? item
        : { ...item, original, reposts };
    }
    case 'run_against': {
      const office = patchOffice(item.office, patch);
      const featuredPerson =
        item.featuredPerson === null ? null : patchPerson(item.featuredPerson, patch);
      return office === item.office && featuredPerson === item.featuredPerson
        ? item
        : { ...item, office, featuredPerson };
    }
    case 'sleeper_win':
    case 'results':
    case 'deadline': {
      const office = patchOffice(item.office, patch);
      return office === item.office ? item : { ...item, office };
    }
    case 'new_filing': {
      const office = patchOffice(item.office, patch);
      const person = patchPerson(item.candidacy.person, patch);
      if (office === item.office && person === item.candidacy.person) {
        return item;
      }
      const candidacy =
        person === item.candidacy.person ? item.candidacy : { ...item.candidacy, person };
      return { ...item, office, candidacy };
    }
    case 'issue_spotlight':
    case 'paid_offices':
    case 'nationwide_story': {
      const offices = patchOffices(item.offices, patch);
      return offices === item.offices ? item : { ...item, offices };
    }
    case 'suggested_follows': {
      const suggestions = mapArray(item.suggestions, (each) => patchSuggestion(each, patch));
      return suggestions === item.suggestions ? item : { ...item, suggestions };
    }
    case 'set_location':
    case 'confirm_districts':
      return item;
    default:
      return item; // an item type this build does not know passes through
  }
}

export function patchSuggestionsPage(
  data: Page<SuggestionView>,
  patch: FeedEntityPatch,
): Page<SuggestionView> {
  const items = mapKeeping(data.items, (each) => patchSuggestion(each, patch));
  return items === null ? data : { ...data, items };
}

/** The feed and the suggestions as two cached places of the optimistic helper, each patched with this patch. */
export function feedCachePlaces(patch: FeedEntityPatch): readonly CachePlace[] {
  const field = [
    patch.entity,
    patch.id,
    patch.entity === 'office' && patch.bookmarked !== undefined
      ? 'bookmark'
      : patch.entity === 'office' && patch.running !== undefined
        ? 'running'
        : patch.entity === 'post' && patch.reposted !== undefined
          ? 'repost'
          : 'toggle',
  ].join(':');
  const apply = (data: FeedInfiniteData, value = patch) =>
    updateFeedItems(data, (item) => patchFeedItem(item, value));
  return [
    {
      field,
      filters: { queryKey: feedQueryKey() },
      replayOnRead: true,
      confirm: (query, data, response) => {
        const value =
          patch.entity === 'post' &&
          typeof response === 'object' &&
          response !== null &&
          'likeCount' in response &&
          typeof response.likeCount === 'number'
            ? { ...patch, likeCount: response.likeCount }
            : patch;
        const edit: FeedEdit = (feed) => apply(feed, value);
        remember(query, field, edit);
        return data === undefined ? data : edit(data as FeedInfiniteData);
      },
      patch: (data) => (data === undefined ? data : apply(data as FeedInfiniteData)),
    },
    {
      filters: { queryKey: suggestionsQueryKeyPrefix() },
      patch: (data) =>
        data === undefined
          ? data
          : // the only value cached under the suggestions' key
            patchSuggestionsPage(data as Page<SuggestionView>, patch),
    },
  ];
}

/** Patches every cached feed and suggestions query in place; never invalidates. */
export function applyFeedPatch(client: QueryClient, patch: FeedEntityPatch): void {
  for (const place of feedCachePlaces(patch)) {
    for (const query of client.getQueryCache().findAll(place.filters)) {
      if (query.state.data !== undefined) void query.cancel({ revert: true });
      const data = query.state.data;
      writeCachePatch(query, place.confirm?.(query, data, undefined) ?? place.patch(data));
    }
  }
}

export type FeedCacheSnapshot = readonly (readonly [QueryKey, unknown])[];
const owners = new WeakMap<FeedCacheSnapshot, { query: Query; edits: Map<string, FeedEdit> }[]>();

/** The current value of every cached feed and suggestions query, for a rollback. */
export function snapshotFeedCaches(client: QueryClient): FeedCacheSnapshot {
  const cache = client.getQueryCache();
  const queries = [
    ...cache.findAll({ queryKey: feedQueryKey() }),
    ...cache.findAll({ queryKey: suggestionsQueryKeyPrefix() }),
  ];
  const snapshot: FeedCacheSnapshot = queries.map((query) => [query.queryKey, query.state.data]);
  owners.set(
    snapshot,
    queries.map((query) => ({ query, edits: new Map(confirmed.get(query)) })),
  );
  return snapshot;
}

export function restoreFeedCaches(client: QueryClient, snapshot: FeedCacheSnapshot): void {
  const queries = owners.get(snapshot);
  for (const [index, [, data]] of snapshot.entries()) {
    const owner = queries?.[index];
    if (owner && client.getQueryCache().get(owner.query.queryHash) === owner.query) {
      confirmed.set(owner.query, new Map(owner.edits));
      writeCachePatch(owner.query, data);
    }
  }
}
