import type { FeedItem, OfficeSummary, Page, PostView, SuggestionView } from '@citizenrun/shared';
import {
  getGetFeedInfiniteQueryKey,
  getGetOfficeQueryKey,
  getListSuggestionsQueryKey,
} from '@citizenrun/shared/api';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import {
  deadlineItem,
  fixtureFeedData,
  fixtureFeedOffice,
  fixtureFeedPage,
  fixtureFeedPerson,
  fixtureFeedPost,
  fixtureFeedUser,
  issueSpotlightItem,
  nationwideStoryItem,
  newFilingItem,
  officeShareItem,
  officeSuggestion,
  paidOfficesItem,
  personSuggestion,
  postItem,
  repostItem,
  resultsItem,
  runAgainstItem,
  setLocationItem,
  sleeperWinItem,
  suggestedFollowsItem,
  userSuggestion,
} from './optimistic-feed.fixtures';
import {
  applyFeedPatch,
  feedCachePlaces,
  feedQueryKey,
  patchFeedItem,
  patchSuggestionsPage,
  restoreFeedCaches,
  snapshotFeedCaches,
  suggestionsQueryKeyPrefix,
  updateFeedItems,
} from './optimistic-feed';
import type { FeedInfiniteData } from './optimistic-feed';

const OFFICE = fixtureFeedOffice(1);
const OTHER = fixtureFeedOffice(2);
const FIVE = [3, 4, 5, 6].map((number) => fixtureFeedOffice(number));
const FOLLOW: Parameters<typeof patchFeedItem>[1] = {
  entity: 'office',
  id: OFFICE.id,
  following: true,
};

/** Every office a fixture item holds, in the order the item lists them. */
function officesOf(item: FeedItem): OfficeSummary[] {
  switch (item.type) {
    case 'run_against':
    case 'sleeper_win':
    case 'results':
    case 'deadline':
    case 'new_filing':
      return [item.office];
    case 'issue_spotlight':
    case 'paid_offices':
    case 'nationwide_story':
      return item.offices;
    case 'office_share':
      return item.post.sharedOffice === null ? [] : [item.post.sharedOffice];
    case 'post':
    case 'share':
    case 'repost':
    case 'suggested_follows':
    case 'set_location':
    case 'confirm_districts':
      return [];
  }
}

function officeCards(): FeedItem[] {
  const carousel = [FIVE[0], OFFICE, FIVE[1], FIVE[2], FIVE[3]].filter(
    (office): office is OfficeSummary => office !== undefined,
  );
  return [
    runAgainstItem(0, OFFICE),
    sleeperWinItem(1, OFFICE),
    resultsItem(2, OFFICE),
    deadlineItem(3, OFFICE),
    newFilingItem(4, OFFICE, fixtureFeedPerson(50)),
    issueSpotlightItem(5, carousel),
    paidOfficesItem(6, carousel),
    nationwideStoryItem(7, carousel),
    officeShareItem(8, fixtureFeedPost(60, { kind: 'office_share', sharedOffice: OFFICE })),
    runAgainstItem(9, OTHER),
  ];
}

describe('patchFeedItem', () => {
  it('patches an office in every card that holds it', () => {
    const items = officeCards();
    const patched = items.map((item) => patchFeedItem(item, FOLLOW));

    for (const [index, item] of patched.slice(0, 9).entries()) {
      const offices = officesOf(item);
      const target = offices.find((office) => office.id === OFFICE.id);
      expect(target?.viewer.following, `item ${String(index)}`).toBe(true);
      // The carousel's other offices are untouched objects.
      for (const office of offices.filter((each) => each.id !== OFFICE.id)) {
        expect(office.viewer.following).toBe(false);
        expect(officesOf(items[index] as FeedItem)).toContain(office);
      }
    }
    expect(officesOf(patched[5] as FeedItem)[1]?.viewer.following).toBe(true);
    // Another office's card is the same object.
    expect(patched[9]).toBe(items[9]);
  });

  it('patches only the flags it carries', () => {
    const item = runAgainstItem(0, { ...OFFICE, viewer: { ...OFFICE.viewer, following: true } });
    const patched = patchFeedItem(item, { entity: 'office', id: OFFICE.id, running: true });
    expect(patched.type === 'run_against' && patched.office.viewer).toEqual({
      following: true,
      bookmarked: false,
      running: true,
      declarationId: null,
    });
  });

  it("patches a like on a post, a repost's original and an office share", () => {
    const post = fixtureFeedPost(70);
    const like = { entity: 'post', id: post.id, liked: true, likesDelta: 1 } as const;
    const items: FeedItem[] = [
      postItem(0, post),
      repostItem(1, post, [fixtureFeedUser(71)]),
      officeShareItem(2, { ...post, kind: 'office_share', sharedOffice: OFFICE }),
    ];
    const posts = items.map((item) => {
      const patched = patchFeedItem(item, like);
      return patched.type === 'repost' ? patched.original : (patched as { post: PostView }).post;
    });
    for (const each of posts) {
      expect(each.viewer.liked).toBe(true);
      expect(each.counts.likes).toBe(post.counts.likes + 1);
    }

    const atZero = postItem(
      3,
      fixtureFeedPost(72, {
        viewer: { ...post.viewer, liked: true },
        counts: { likes: 0, comments: 0, reposts: 0 },
      }),
    );
    const unliked = patchFeedItem(atZero, {
      entity: 'post',
      id: atZero.post.id,
      liked: false,
      likesDelta: -1,
    });
    expect(unliked.type === 'post' && unliked.post.viewer.liked).toBe(false);
    expect(unliked.type === 'post' && unliked.post.counts.likes).toBe(0);
  });

  it("patches a user's follow wherever the user appears", () => {
    const user = fixtureFeedUser(80);
    const follow = { entity: 'user', id: user.id, following: true } as const;
    const byUser = fixtureFeedPost(81, { author: user });
    const items: FeedItem[] = [
      postItem(0, byUser),
      repostItem(1, byUser, [fixtureFeedUser(82)]),
      repostItem(2, fixtureFeedPost(83), [fixtureFeedUser(84), user]),
      suggestedFollowsItem(3, [userSuggestion(fixtureFeedUser(85)), userSuggestion(user)]),
    ];
    const [post, repost, reposted, suggestions] = items.map((item) => patchFeedItem(item, follow));

    expect(post?.type === 'post' && post.post.author.viewer.following).toBe(true);
    expect(repost?.type === 'repost' && repost.original.author.viewer.following).toBe(true);
    expect(
      reposted?.type === 'repost' && reposted.reposts.map((r) => r.author.viewer.following),
    ).toEqual([false, true]);
    expect(
      suggestions?.type === 'suggested_follows' &&
        suggestions.suggestions.map((s) => s.targetType === 'user' && s.user.viewer.following),
    ).toEqual([false, true]);
  });

  it("patches a person's follow", () => {
    const person = fixtureFeedPerson(90);
    const follow = { entity: 'person', id: person.id, following: true } as const;
    const held = fixtureFeedOffice(91, { featuredOfficeholder: person });
    const items: FeedItem[] = [
      runAgainstItem(0, OTHER, person),
      runAgainstItem(1, held),
      newFilingItem(2, OTHER, person),
      suggestedFollowsItem(3, [personSuggestion(person)]),
    ];
    const [featured, holder, filing, suggestion] = items.map((item) => patchFeedItem(item, follow));

    expect(featured?.type === 'run_against' && featured.featuredPerson?.viewer.following).toBe(
      true,
    );
    expect(
      holder?.type === 'run_against' && holder.office.featuredOfficeholder?.viewer.following,
    ).toBe(true);
    expect(filing?.type === 'new_filing' && filing.candidacy.person.viewer.following).toBe(true);
    expect(
      suggestion?.type === 'suggested_follows' &&
        suggestion.suggestions[0]?.targetType === 'person' &&
        suggestion.suggestions[0].person.viewer.following,
    ).toBe(true);
    // An office suggestion is matched as an office.
    const officeFollow = patchFeedItem(suggestedFollowsItem(4, [officeSuggestion(OFFICE)]), FOLLOW);
    expect(
      officeFollow.type === 'suggested_follows' &&
        officeFollow.suggestions[0]?.targetType === 'office' &&
        officeFollow.suggestions[0].office.viewer.following,
    ).toBe(true);
  });

  it('passes an unknown item type through unchanged', () => {
    // An item type a later server may send; the client draws nothing for it and changes nothing.
    const unknown = {
      ...setLocationItem(0),
      type: 'future_card',
      office: OFFICE,
    } as unknown as FeedItem;
    expect(patchFeedItem(unknown, FOLLOW)).toBe(unknown);
  });
});

describe('updateFeedItems', () => {
  it('keeps identity when nothing matched', () => {
    const first = fixtureFeedPage([runAgainstItem(0, OTHER), setLocationItem(1)], 'next');
    const second = fixtureFeedPage([postItem(2, fixtureFeedPost(100))]);
    const data = fixtureFeedData([first, second]);

    const same = updateFeedItems(data, (item) => patchFeedItem(item, FOLLOW));
    expect(same).toBe(data);
    expect(same.pages[0]).toBe(first);
    expect(same.pages[0]?.items[0]).toBe(first.items[0]);

    const withOffice = fixtureFeedData([first, fixtureFeedPage([runAgainstItem(2, OFFICE)])]);
    const patched = updateFeedItems(withOffice, (item) => patchFeedItem(item, FOLLOW));
    expect(patched).not.toBe(withOffice);
    expect(patched.pages[0]).toBe(first);
    expect(patched.pageParams).toBe(withOffice.pageParams);
    expect(patched.pages[1]?.items[0]).not.toBe(withOffice.pages[1]?.items[0]);
  });
});

describe('patchSuggestionsPage', () => {
  it('patches the suggestions page', () => {
    const user = fixtureFeedUser(110);
    const page: Page<SuggestionView> = {
      items: [officeSuggestion(OFFICE), userSuggestion(user), officeSuggestion(OTHER)],
      nextCursor: null,
    };
    const patched = patchSuggestionsPage(page, FOLLOW);
    expect(
      patched.items[0]?.targetType === 'office' && patched.items[0].office.viewer.following,
    ).toBe(true);
    expect(patched.items[1]).toBe(page.items[1]);
    expect(patched.items[2]).toBe(page.items[2]);
    expect(patchSuggestionsPage(page, { entity: 'user', id: OTHER.id, following: true })).toBe(
      page,
    );
  });
});

function cachedClient(): {
  client: QueryClient;
  feed: FeedInfiniteData;
  suggestions: Page<SuggestionView>;
} {
  const client = new QueryClient();
  const feed = fixtureFeedData([
    fixtureFeedPage([runAgainstItem(0, OFFICE), setLocationItem(1)], 'next'),
    fixtureFeedPage([deadlineItem(2, OFFICE)]),
  ]);
  const suggestions: Page<SuggestionView> = { items: [officeSuggestion(OFFICE)], nextCursor: null };
  client.setQueryData(feedQueryKey(), feed);
  client.setQueryData(getListSuggestionsQueryKey({ limit: 3 }), suggestions);
  client.setQueryData(getGetOfficeQueryKey(OFFICE.slug), OFFICE);
  return { client, feed, suggestions };
}

function feedFollowing(client: QueryClient): boolean[] {
  const feed = client.getQueryData<FeedInfiniteData>(feedQueryKey());
  const items = feed?.pages.flatMap((page) => page.items) ?? [];
  return items.flatMap((item) => officesOf(item).map((office) => office.viewer.following));
}

function suggestionFollowing(client: QueryClient): boolean | undefined {
  const page = client.getQueryData<Page<SuggestionView>>(getListSuggestionsQueryKey({ limit: 3 }));
  const first = page?.items[0];
  return first?.targetType === 'office' ? first.office.viewer.following : undefined;
}

describe('applyFeedPatch', () => {
  it('applyFeedPatch never invalidates', () => {
    const { client } = cachedClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    applyFeedPatch(client, FOLLOW);

    expect(invalidate).not.toHaveBeenCalled();
    expect(feedFollowing(client)).toEqual([true, true]);
    expect(suggestionFollowing(client)).toBe(true);
    expect(client.getQueryState(feedQueryKey())?.isInvalidated).toBe(false);
    // A place outside the feed and the suggestions is not the feed patch's.
    expect(
      client.getQueryData<OfficeSummary>(getGetOfficeQueryKey(OFFICE.slug))?.viewer.following,
    ).toBe(false);
  });

  it('a snapshot cannot restore removed or replacement queries', () => {
    const { client } = cachedClient();
    const snapshot = snapshotFeedCaches(client);
    client.clear();
    const replacement = fixtureFeedData([]);
    client.setQueryData(feedQueryKey(), replacement);
    restoreFeedCaches(client, snapshot);
    expect(client.getQueryData(feedQueryKey())).toBe(replacement);
    expect(client.getQueriesData({ queryKey: suggestionsQueryKeyPrefix() })).toEqual([]);
  });

  it('snapshot and restore round-trip', () => {
    const { client, feed, suggestions } = cachedClient();
    const snapshot = snapshotFeedCaches(client);
    expect(snapshot).toHaveLength(2);

    applyFeedPatch(client, FOLLOW);
    expect(feedFollowing(client)).toEqual([true, true]);

    restoreFeedCaches(client, snapshot);
    expect(client.getQueryData(feedQueryKey())).toEqual(feed);
    expect(client.getQueryData(getListSuggestionsQueryKey({ limit: 3 }))).toEqual(suggestions);
  });
});

describe('the office suggestion patch', () => {
  it('patches an office suggestion in the module and the list', () => {
    const client = new QueryClient();
    const user = fixtureFeedUser(120);
    const userView = userSuggestion(user);
    const module = suggestedFollowsItem(1, [userView, officeSuggestion(OFFICE)]);
    const before = runAgainstItem(0, OTHER);
    const after = setLocationItem(2);
    const feed = fixtureFeedData([fixtureFeedPage([before, module, after])]);
    const otherView = officeSuggestion(OTHER);
    const list: Page<SuggestionView> = {
      items: [userView, officeSuggestion(OFFICE), otherView],
      nextCursor: null,
    };
    client.setQueryData(feedQueryKey(), feed);
    client.setQueryData(getListSuggestionsQueryKey({ limit: 30 }), list);
    const snapshot = snapshotFeedCaches(client);

    applyFeedPatch(client, FOLLOW);

    const items = client.getQueryData<FeedInfiniteData>(feedQueryKey())?.pages[0]?.items ?? [];
    const patchedModule = items[1];
    if (patchedModule?.type !== 'suggested_follows') throw new Error('expected the module');
    const moduleOffice = patchedModule.suggestions[1];
    expect(moduleOffice?.targetType === 'office' && moduleOffice.office.viewer.following).toBe(
      true,
    );
    // The user view and every other item keep their identity.
    expect(patchedModule.suggestions[0]).toBe(userView);
    expect(items[0]).toBe(before);
    expect(items[2]).toBe(after);

    const page = client.getQueryData<Page<SuggestionView>>(
      getListSuggestionsQueryKey({ limit: 30 }),
    );
    const listOffice = page?.items[1];
    expect(listOffice?.targetType === 'office' && listOffice.office.viewer.following).toBe(true);
    expect(page?.items[0]).toBe(userView);
    expect(page?.items[2]).toBe(otherView);

    restoreFeedCaches(client, snapshot);
    expect(client.getQueryData(feedQueryKey())).toEqual(feed);
    expect(client.getQueryData(getListSuggestionsQueryKey({ limit: 30 }))).toEqual(list);
  });
});

describe('feedCachePlaces', () => {
  it('feedCachePlaces gives the feed and the suggestions as two places', () => {
    const { client } = cachedClient();
    client.setQueryData(getGetFeedInfiniteQueryKey({ limit: 5 }), fixtureFeedData([]));
    const places = feedCachePlaces(FOLLOW);
    expect(places).toHaveLength(2);

    const [feedPlace, suggestionsPlace] = places;
    const keysOf = (filters: NonNullable<typeof feedPlace>['filters']) =>
      client
        .getQueryCache()
        .findAll(filters)
        .map((query) => query.queryKey);
    expect(feedPlace && keysOf(feedPlace.filters)).toEqual([
      feedQueryKey(),
      getGetFeedInfiniteQueryKey({ limit: 5 }),
    ]);
    expect(suggestionsPlace && keysOf(suggestionsPlace.filters)).toEqual([
      getListSuggestionsQueryKey({ limit: 3 }),
    ]);
    expect(suggestionsQueryKeyPrefix()).toEqual(getListSuggestionsQueryKey());

    for (const place of places) {
      expect(place.patch(undefined)).toBeUndefined();
    }
    const feed = client.getQueryData<FeedInfiniteData>(feedQueryKey());
    const patched = feedPlace?.patch(feed) as FeedInfiniteData;
    expect(
      patched.pages[0]?.items[0]?.type === 'run_against' &&
        patched.pages[0].items[0].office.viewer.following,
    ).toBe(true);
  });
});

describe('the repost patch', () => {
  const post = fixtureFeedPost(80);
  const repost = { entity: 'post', id: post.id, reposted: true, repostsDelta: 1 } as const;

  it('a repost patch flips reposted and moves the count on a post item', () => {
    const patched = patchFeedItem(postItem(0, post), repost);
    expect(patched.type === 'post' && patched.post.viewer.reposted).toBe(true);
    expect(patched.type === 'post' && patched.post.counts.reposts).toBe(post.counts.reposts + 1);
    // The like is left as it was.
    expect(patched.type === 'post' && patched.post.viewer.liked).toBe(post.viewer.liked);
    expect(patched.type === 'post' && patched.post.counts.likes).toBe(post.counts.likes);
  });

  it("a repost patch reaches a repost item's original and leaves its reposts and repostCount alone", () => {
    const item = repostItem(1, post, [fixtureFeedUser(81), fixtureFeedUser(82)]);
    const patched = patchFeedItem(item, repost);
    if (patched.type !== 'repost') throw new Error('expected a repost item');
    expect(patched.original.viewer.reposted).toBe(true);
    expect(patched.original.counts.reposts).toBe(post.counts.reposts + 1);
    expect(patched.reposts).toBe(item.reposts);
    expect(patched.repostCount).toBe(2);
  });

  it("a repost patch on an office share's post", () => {
    const shared = { ...post, kind: 'office_share' as const, sharedOffice: OFFICE };
    const patched = patchFeedItem(officeShareItem(2, shared), repost);
    expect(patched.type === 'office_share' && patched.post.viewer.reposted).toBe(true);
    expect(patched.type === 'office_share' && patched.post.counts.reposts).toBe(
      post.counts.reposts + 1,
    );
  });

  it('the count never goes below 0', () => {
    const atZero = fixtureFeedPost(83, {
      viewer: { ...post.viewer, reposted: true },
      counts: { ...post.counts, reposts: 0 },
    });
    const patched = patchFeedItem(postItem(3, atZero), {
      entity: 'post',
      id: atZero.id,
      reposted: false,
      repostsDelta: -1,
    });
    expect(patched.type === 'post' && patched.post.viewer.reposted).toBe(false);
    expect(patched.type === 'post' && patched.post.counts.reposts).toBe(0);
  });

  it('an item that does not match keeps its identity', () => {
    const other = postItem(4, fixtureFeedPost(84));
    expect(patchFeedItem(other, repost)).toBe(other);
    // A post already reposted keeps its identity too: the count moves only with the flag.
    const already = postItem(5, { ...post, viewer: { ...post.viewer, reposted: true } });
    expect(patchFeedItem(already, repost)).toBe(already);
  });

  it('settles in a field of its own, apart from the like', () => {
    const [feed] = feedCachePlaces(repost);
    const [likeFeed] = feedCachePlaces({ entity: 'post', id: post.id, liked: true, likesDelta: 1 });
    expect(feed?.field).toBe(`post:${post.id}:repost`);
    expect(likeFeed?.field).toBe(`post:${post.id}:toggle`);
  });
});
