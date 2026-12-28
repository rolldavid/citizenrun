import type { FeedItem, OfficeSummary, PostView } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import {
  FIXTURE_SNAPSHOT_ID,
  deadlineItem,
  fixtureFeedOffice,
  fixtureFeedPage,
  fixtureFeedPerson,
  fixtureFeedPost,
  fixtureFeedUser,
  issueSpotlightItem,
  newFilingItem,
  nationwideStoryItem,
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
} from '@/lib/optimistic-feed.fixtures';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { fixtureSharePost, sharedHeld, sharedVote } from '@/ui/present/shared-thing.fixtures';
import { fixtureBlockFlow, fixtureReportFlow } from '@/lib/view-models/__fixtures__/social';

import { createHomeBinders } from './home-binders';
import {
  boxHrefFor,
  buildHomeItems,
  feedActionEvent,
  flattenFeed,
  homeItemKind,
  homeListStatus,
  isStaleSnapshot,
  menuTargetsFor,
  openActionFor,
  openPathFor,
  originFor,
  ownNewPostPending,
  suggestionEntriesFor,
  toastForError,
  visibleFeedItems,
} from './home.build';

// The post feature's index draws its screens, which a node test cannot load; who may repost is the
// rule canRepost states, tested with canRepost itself.
vi.mock('@/features/post', () => ({
  canRepost: (post: PostView, signedIn: boolean): boolean =>
    signedIn && !post.viewer.isAuthor && post.kind === 'post' && post.status === 'live',
}));

const VIEWER_ID = '00000000-0000-4000-8000-000000000999';
const NO_BLOCKS: ReadonlySet<string> = new Set();

const BINDERS = createHomeBinders({
  viewerId: VIEWER_ID,
  toggles: {
    toggleOfficeFollow: noop,
    toggleOfficeBookmark: noop,
    toggleLike: noop,
    toggleUserFollow: noop,
    togglePersonFollow: noop,
    markRunning: noop,
  },
  record: noop,
  open: noop,
  navigate: noop,
  runOffice: noop,
  share: noop,
  openRepost: noop,
  undoRepost: noop,
  openWhy: noop,
  hide: noop,
  report: fixtureReportFlow(),
  block: fixtureBlockFlow(),
  removeTag: noop,
  askDelete: noop,
  prompt: { device: { supported: true, status: 'idle', failure: null }, onUseDevice: noop },
});

const O1 = fixtureFeedOffice(11);
const O2 = fixtureFeedOffice(12);
const O3 = fixtureFeedOffice(13);
const AUTHOR = fixtureFeedUser(21);
const OTHER = fixtureFeedUser(22);

function postBy(number: number, overrides: Partial<PostView> = {}): PostView {
  return fixtureFeedPost(number, { author: AUTHOR, ...overrides });
}

const CAROUSEL = issueSpotlightItem(4, [O1, O2, O3]);

describe('home.build', () => {
  it('flattens pages and keeps the first of a repeated id', () => {
    const a = postItem(0, postBy(31));
    const b = postItem(1, postBy(32));
    const repeated = { ...postItem(1, postBy(32)) };
    const c = postItem(2, postBy(33));
    const flat = flattenFeed([fixtureFeedPage([a, b]), fixtureFeedPage([repeated, c])]);
    expect(flat).toEqual([a, b, c]);
    expect(flat[1]).toBe(b);
    expect(flattenFeed([])).toEqual([]);
  });

  it('a snapshot is stale after 24 hours', () => {
    const created = '2027-03-01T12:00:00.000Z';
    const at = Date.parse(created);
    expect(isStaleSnapshot(created, new Date(at + 24 * 3_600_000))).toBe(false);
    expect(isStaleSnapshot(created, new Date(at + 24 * 3_600_000 + 1))).toBe(true);
    expect(isStaleSnapshot(created, new Date(at - 3_600_000))).toBe(false);
    expect(isStaleSnapshot('not a date', new Date(at))).toBe(false);
  });

  it('maps every card type to its kind', () => {
    const rows: [string, ReturnType<typeof homeItemKind>][] = [
      ['post', 'post'],
      ['repost', 'post'],
      ['share', 'post'],
      ['office_share', 'office'],
      ['run_against', 'office'],
      ['sleeper_win', 'office'],
      ['issue_spotlight', 'carousel'],
      ['deadline', 'office'],
      ['new_filing', 'office'],
      ['paid_offices', 'carousel'],
      ['results', 'office'],
      ['nationwide_story', 'carousel'],
      ['suggested_follows', 'suggestions'],
      ['set_location', 'prompt'],
      ['confirm_districts', 'prompt'],
    ];
    for (const [type, kind] of rows) expect(homeItemKind(type)).toBe(kind);
    expect(homeItemKind('future_card')).toBeNull();
  });

  it('drops a type this build does not know', () => {
    const post = postItem(0, postBy(31));
    const future = { ...runAgainstItem(1, O1), type: 'future_card' } as unknown as FeedItem;
    const deadline = deadlineItem(2, O2);
    const built = buildHomeItems([post, future, deadline], VIEWER_ID, NO_BLOCKS, BINDERS);
    expect(built.map((each) => each.item)).toEqual([post, deadline]);
    expect(built.map((each) => each.kind)).toEqual(['post', 'office']);
  });

  it('drops a deadline whose filing has closed', () => {
    const open = deadlineItem(0, O1);
    const closed = {
      ...deadlineItem(1, O2),
      election: { ...open.election, filingStatus: 'closed' as const },
    };
    const built = buildHomeItems([open, closed], VIEWER_ID, NO_BLOCKS, BINDERS);
    expect(built.map((each) => each.item)).toEqual([open]);
  });

  it('a share is a post, whose card opens the thing and whose own page is the post', () => {
    const post = fixtureSharePost(postBy(31).id, sharedVote, { author: AUTHOR });
    const item: FeedItem = { ...postItem(0, post), type: 'share' };
    const [built] = buildHomeItems([item], VIEWER_ID, NO_BLOCKS, BINDERS);
    if (built?.kind !== 'post') throw new Error('expected a post');
    expect(built.post.post).toBe(post);
    expect(openPathFor(item, null)).toBe(`/p/${post.id}`);
    expect(boxHrefFor(item)).toBe(sharedVote.href);
  });

  it('drops an office share with no office', () => {
    const without = officeShareItem(0, postBy(31, { kind: 'office_share', sharedOffice: null }));
    const shared = officeShareItem(1, postBy(32, { kind: 'office_share', sharedOffice: O2 }));
    const built = buildHomeItems([without, shared], VIEWER_ID, NO_BLOCKS, BINDERS);
    expect(built).toHaveLength(1);
    const [first] = built;
    if (first?.kind !== 'office') throw new Error('expected an office item');
    expect(first.item).toBe(shared);
    expect(first.boxHref).toBe(`/office/${O2.slug}`);
    expect(first.office.office).toBe(O2);
    expect(first.sharer?.user).toBe(AUTHOR);
  });

  it('drops a carousel with too few offices', () => {
    const two = paidOfficesItem(0, [O1, O2]);
    const three = issueSpotlightItem(1, [O1, O2, O3]);
    const built = buildHomeItems([two, three], VIEWER_ID, NO_BLOCKS, BINDERS);
    expect(built).toHaveLength(1);
    const [first] = built;
    if (first?.kind !== 'carousel') throw new Error('expected a carousel');
    expect(first.item).toBe(three);
    expect(first.offices.map((entry) => entry.office)).toEqual([O1, O2, O3]);
  });

  it('drops an empty suggestions module', () => {
    const office = suggestedFollowsItem(0, [officeSuggestion(O1)]);
    const built = buildHomeItems([office], VIEWER_ID, NO_BLOCKS, BINDERS);
    expect(built).toHaveLength(1);
    const module = built[0];
    if (module?.kind !== 'suggestions') throw new Error('expected the suggestions module');
    expect(module.item).toBe(office);
    expect(module.people.map((each) => [each.kind, each.reason])).toEqual([
      ['office', 'similar_office'],
    ]);
    expect(module.people[0]?.kind === 'office' && module.people[0].entry.office).toBe(O1);

    const retired = suggestedFollowsItem(0, [
      officeSuggestion({ ...O1, retiredAt: '2026-11-01T00:00:00.000Z' }),
    ]);
    expect(buildHomeItems([retired], VIEWER_ID, NO_BLOCKS, BINDERS)).toEqual([]);
  });

  it('box links', () => {
    expect(boxHrefFor(runAgainstItem(0, O1))).toBe(`/office/${O1.slug}`);
    expect(boxHrefFor(deadlineItem(0, O1))).toBe(`/office/${O1.slug}#filing`);
    const person = fixtureFeedPerson(41);
    expect(boxHrefFor(newFilingItem(0, O1, person))).toBe(`/c/${person.slug}`);
    expect(boxHrefFor(newFilingItem(0, O1, { ...person, rosterOnly: true }))).toBe(
      `/office/${O1.slug}`,
    );
    expect(boxHrefFor(postItem(0, postBy(31)))).toBeNull();
  });

  it('open paths', () => {
    const post = postBy(31);
    const original = postBy(32);
    expect(openPathFor(postItem(0, post), null)).toBe(`/p/${post.id}`);
    expect(openPathFor(repostItem(0, original, [OTHER]), null)).toBe(`/p/${original.id}`);
    expect(openPathFor(deadlineItem(0, O1), null)).toBe(`/office/${O1.slug}#filing`);
    expect(openPathFor(CAROUSEL, O2.id)).toBe(`/office/${O2.slug}`);
    expect(openPathFor(CAROUSEL, null)).toBeNull();
    const share = postBy(33, { kind: 'office_share', sharedOffice: null });
    expect(openPathFor(officeShareItem(0, share), null)).toBe(`/p/${share.id}`);
  });

  it('origins', () => {
    expect(originFor(CAROUSEL, O1.id)).toEqual({
      snapshotId: FIXTURE_SNAPSHOT_ID,
      position: 4,
      itemKey: `office:${O1.id}`,
    });
    expect(originFor(CAROUSEL, null)).toEqual({
      snapshotId: FIXTURE_SNAPSHOT_ID,
      position: 4,
      itemKey: CAROUSEL.key,
    });
  });

  it('a press reports open, a carousel page press does not', () => {
    const deadline = deadlineItem(3, O1);
    expect(openActionFor(deadline, null)).toEqual({
      path: `/office/${O1.slug}#filing`,
      origin: { snapshotId: FIXTURE_SNAPSHOT_ID, position: 3, itemKey: deadline.key },
      reportOpen: true,
    });
    const post = postBy(31);
    expect(openActionFor(postItem(0, post), null)).toMatchObject({
      path: `/p/${post.id}`,
      reportOpen: true,
    });
    expect(openActionFor(CAROUSEL, O2.id)).toEqual({
      path: `/office/${O2.slug}`,
      origin: { snapshotId: FIXTURE_SNAPSHOT_ID, position: 4, itemKey: `office:${O2.id}` },
      reportOpen: false,
    });
    expect(openActionFor(CAROUSEL, null)).toBeNull();
    expect(openActionFor(setLocationItem(0), null)).toBeNull();
  });

  it('menu targets of a post by another user', () => {
    const post = postBy(31);
    expect(menuTargetsFor(postItem(0, post), VIEWER_ID)).toEqual({
      share: { kind: 'post', post },
      report: { type: 'post', id: post.id },
      block: { userId: AUTHOR.id, handle: AUTHOR.handle },
      removeTag: null,
      delete: null,
      repost: { postId: post.id },
      shareToFollowers: null,
      sendInMessage: { type: 'post', post },
    });
  });

  it("menu targets of the viewer's own post", () => {
    const post = postBy(31, { viewer: { liked: false, reposted: false, isAuthor: true } });
    expect(menuTargetsFor(postItem(0, post), VIEWER_ID)).toEqual({
      share: { kind: 'post', post },
      report: null,
      block: null,
      removeTag: null,
      delete: { postId: post.id },
      repost: null,
      shareToFollowers: null,
      sendInMessage: { type: 'post', post },
    });
  });

  it('menu targets of a post offer Repost, Send in a message', () => {
    const post = postBy(31);
    const targets = menuTargetsFor(postItem(0, post), VIEWER_ID);
    expect(targets.repost).toEqual({ postId: post.id });
    expect(targets.shareToFollowers).toBeNull();
    expect(targets.sendInMessage).toEqual({ type: 'post', post });
    // A repost item offers its original.
    const original = postBy(32);
    const repost = menuTargetsFor(repostItem(0, original, [OTHER]), VIEWER_ID);
    expect(repost.repost).toEqual({ postId: original.id });
    expect(repost.sendInMessage).toEqual({ type: 'post', post: original });
  });

  it('a reposted post offers no Repost', () => {
    const post = postBy(31, { viewer: { liked: false, reposted: true, isAuthor: false } });
    const targets = menuTargetsFor(postItem(0, post), VIEWER_ID);
    expect(targets.repost).toBeNull();
    expect(targets.sendInMessage).toEqual({ type: 'post', post });
    // Nor does a post that is not live.
    const held = postBy(33, { status: 'held' });
    expect(menuTargetsFor(postItem(0, held), VIEWER_ID).repost).toBeNull();
  });

  it("the viewer's own post offers no Repost", () => {
    const own = postBy(31, { viewer: { liked: false, reposted: false, isAuthor: true } });
    expect(menuTargetsFor(postItem(0, own), VIEWER_ID).repost).toBeNull();
  });

  it('an office card offers Share with your followers and Send in a message', () => {
    for (const item of [
      runAgainstItem(0, O1),
      sleeperWinItem(0, O1),
      resultsItem(0, O1),
      deadlineItem(0, O1),
      newFilingItem(0, O1, fixtureFeedPerson(41)),
    ]) {
      const targets = menuTargetsFor(item, VIEWER_ID);
      expect(targets.shareToFollowers, item.type).toEqual({ officeId: O1.id });
      expect(targets.sendInMessage, item.type).toEqual({ type: 'office', office: O1 });
      expect(targets.repost, item.type).toBeNull();
    }
  });

  it('a held or gone share is passed on by nobody, nor does any share offer Repost', () => {
    const live = postBy(34, { kind: 'share', shared: sharedVote });
    expect(menuTargetsFor(postItem(0, live), VIEWER_ID)).toMatchObject({
      share: { kind: 'post', post: live },
      repost: null,
      sendInMessage: { type: 'post', post: live },
    });
    const held = postBy(35, { kind: 'share', shared: sharedHeld });
    expect(menuTargetsFor(postItem(0, held), VIEWER_ID)).toMatchObject({
      share: null,
      repost: null,
      sendInMessage: null,
    });
  });

  it('an office share offers the office, not Repost', () => {
    const item = officeShareItem(0, postBy(31, { kind: 'office_share', sharedOffice: O2 }));
    const targets = menuTargetsFor(item, VIEWER_ID);
    expect(targets.repost).toBeNull();
    expect(targets.shareToFollowers).toEqual({ officeId: O2.id });
    expect(targets.sendInMessage).toEqual({ type: 'office', office: O2 });
    const gone = officeShareItem(1, postBy(32, { kind: 'office_share', sharedOffice: null }));
    expect(menuTargetsFor(gone, VIEWER_ID)).toMatchObject({
      share: null,
      repost: null,
      shareToFollowers: null,
      sendInMessage: null,
    });
  });

  it('carousels offer none', () => {
    for (const item of [CAROUSEL, nationwideStoryItem(0, [O1, O2, O3])]) {
      expect(menuTargetsFor(item, VIEWER_ID)).toMatchObject({
        repost: null,
        shareToFollowers: null,
        sendInMessage: null,
      });
    }
    expect(menuTargetsFor(setLocationItem(0), VIEWER_ID).sendInMessage).toBeNull();
  });

  it('remove my tag', () => {
    const tag = (id: string) => ({
      targetType: 'user' as const,
      id,
      label: 'test_x',
      slug: null,
      handle: 'test_x',
    });
    const tagsViewer = postBy(31, { tags: [tag(VIEWER_ID)] });
    expect(menuTargetsFor(postItem(0, tagsViewer), VIEWER_ID).removeTag).toEqual({
      postId: tagsViewer.id,
    });
    const tagsOther = postBy(32, { tags: [tag(OTHER.id)] });
    expect(menuTargetsFor(postItem(0, tagsOther), VIEWER_ID).removeTag).toBeNull();
    const own = postBy(33, {
      tags: [tag(VIEWER_ID)],
      viewer: { liked: false, reposted: false, isAuthor: true },
    });
    expect(menuTargetsFor(postItem(0, own), VIEWER_ID).removeTag).toBeNull();
  });

  it('menu targets of a repost', () => {
    const original = postBy(32);
    const targets = menuTargetsFor(repostItem(0, original, [OTHER]), VIEWER_ID);
    expect(targets.share).toEqual({ kind: 'post', post: original });
    expect(targets.report).toEqual({ type: 'post', id: original.id });
    expect(targets.block).toEqual({ userId: AUTHOR.id, handle: AUTHOR.handle });
  });

  it('menu targets of an office card', () => {
    const none = {
      share: null,
      report: null,
      block: null,
      removeTag: null,
      delete: null,
      repost: null,
      shareToFollowers: null,
      sendInMessage: null,
    };
    for (const item of [
      runAgainstItem(0, O1),
      sleeperWinItem(0, O1),
      resultsItem(0, O1),
      deadlineItem(0, O1),
    ]) {
      expect(menuTargetsFor(item, VIEWER_ID)).toEqual({
        ...none,
        share: { kind: 'office', office: O1 },
        shareToFollowers: { officeId: O1.id },
        sendInMessage: { type: 'office', office: O1 },
      });
    }
    expect(menuTargetsFor(CAROUSEL, VIEWER_ID)).toEqual(none);
    expect(menuTargetsFor(nationwideStoryItem(0, [O1, O2, O3]), VIEWER_ID)).toEqual(none);
    const share = officeShareItem(0, postBy(31, { kind: 'office_share', sharedOffice: O2 }));
    expect(menuTargetsFor(share, VIEWER_ID).share).toEqual({ kind: 'office', office: O2 });
  });

  it('menu targets of a new filing', () => {
    const item = newFilingItem(0, O1, fixtureFeedPerson(41));
    const targets = menuTargetsFor(item, VIEWER_ID);
    expect(targets.share).toEqual({ kind: 'office', office: O1 });
    expect(targets.report).toEqual({ type: 'candidacy', id: item.candidacy.id });
    expect(targets.block).toBeNull();
    expect(targets.removeTag).toBeNull();
    expect(targets.delete).toBeNull();
  });

  it('blocked authors leave the list', () => {
    const blocked = fixtureFeedUser(23);
    const kept1 = postItem(0, postBy(31));
    const blockedPost = postItem(1, fixtureFeedPost(32, { author: blocked }));
    const blockedRepost = repostItem(2, fixtureFeedPost(33, { author: blocked }), [OTHER]);
    const kept2 = runAgainstItem(3, O1);
    const blockedShare = officeShareItem(
      4,
      fixtureFeedPost(34, { author: blocked, kind: 'office_share', sharedOffice: O1 }),
    );
    const kept3 = repostItem(5, postBy(35), [blocked]);
    const visible = visibleFeedItems(
      [kept1, blockedPost, blockedRepost, kept2, blockedShare, kept3],
      new Set([blocked.id]),
    );
    expect(visible).toEqual([kept1, kept2, kept3]);
  });

  it('suggestions from public reasons', () => {
    const user = fixtureFeedUser(24);
    const blocked = fixtureFeedUser(25);
    const person = fixtureFeedPerson(42);
    const entries = suggestionEntriesFor(
      [
        userSuggestion(user),
        officeSuggestion(O1),
        personSuggestion(person),
        userSuggestion(blocked),
      ],
      new Set([blocked.id]),
      BINDERS,
      null,
    );
    expect(entries.map((each) => [each.kind, each.reason])).toEqual([
      ['user', 'co_follow'],
      ['office', 'similar_office'],
      ['person', 'candidate_in_district'],
    ]);
    expect(entries[0]?.kind === 'user' && entries[0].entry.user).toBe(user);
    const office = entries[1];
    if (office?.kind !== 'office') throw new Error('expected the office entry');
    expect(office.entry).toMatchObject({
      href: `/office/${O1.slug}`,
      itemKey: `office:${O1.id}`,
      actions: { following: false, bookmarked: false, runState: 'idle' },
    });
    expect(office.entry.office).toBe(O1);
    expect(entries[2]?.kind === 'person' && entries[2].entry.person).toBe(person);

    // The binders receive the module item, or null for the right column.
    const bound: [string, FeedItem | null][] = [];
    const bind = {
      user: (summary: typeof user, item: FeedItem | null) => {
        bound.push(['user', item]);
        return BINDERS.user(summary, item);
      },
      person: (summary: typeof person, item: FeedItem | null) => {
        bound.push(['person', item]);
        return BINDERS.person(summary, item);
      },
      office: BINDERS.office,
    };
    const module = suggestedFollowsItem(3, [userSuggestion(user), personSuggestion(person)]);
    suggestionEntriesFor(module.suggestions, NO_BLOCKS, bind, module);
    expect(bound).toEqual([
      ['user', module],
      ['person', module],
    ]);
    bound.length = 0;
    suggestionEntriesFor(module.suggestions, NO_BLOCKS, bind, null);
    expect(bound).toEqual([
      ['user', null],
      ['person', null],
    ]);
  });

  it('an office entry comes from the office binder', () => {
    const calls: [OfficeSummary, FeedItem | null, string | null][] = [];
    const bind = {
      user: BINDERS.user,
      person: BINDERS.person,
      office: (summary: OfficeSummary, item: FeedItem | null, pageOfficeId: string | null) => {
        calls.push([summary, item, pageOfficeId]);
        return BINDERS.office(summary, item, pageOfficeId);
      },
    };
    const module = suggestedFollowsItem(3, [
      officeSuggestion(O1),
      userSuggestion(fixtureFeedUser(26)),
      officeSuggestion(O2),
    ]);
    const entries = suggestionEntriesFor(module.suggestions, NO_BLOCKS, bind, module);
    expect(calls).toEqual([
      [O1, module, null],
      [O2, module, null],
    ]);
    expect(entries.map((each) => each.kind)).toEqual(['office', 'user', 'office']);

    // The right column passes no item.
    calls.length = 0;
    suggestionEntriesFor(module.suggestions, NO_BLOCKS, bind, null);
    expect(calls).toEqual([
      [O1, null, null],
      [O2, null, null],
    ]);
  });

  it('one event per press, only when turning on', () => {
    expect(feedActionEvent({ action: 'follow', following: false })).toBe('follow');
    expect(feedActionEvent({ action: 'follow', following: true })).toBeNull();
    expect(feedActionEvent({ action: 'bookmark', bookmarked: false })).toBe('bookmark');
    expect(feedActionEvent({ action: 'bookmark', bookmarked: true })).toBeNull();
    expect(feedActionEvent({ action: 'run', runState: 'idle' })).toBe('run');
    expect(feedActionEvent({ action: 'run', runState: 'running' })).toBeNull();
    expect(feedActionEvent({ action: 'run', runState: 'unavailable' })).toBeNull();
    expect(feedActionEvent({ action: 'like', liked: false })).toBe('like');
    expect(feedActionEvent({ action: 'like', liked: true })).toBeNull();
  });

  it('list status', () => {
    const flags = (
      endOfFeed: boolean,
      isFetchingNextPage: boolean,
      isFetchNextPageError: boolean,
    ) => homeListStatus({ endOfFeed, isFetchingNextPage, isFetchNextPageError });
    expect(flags(true, true, true)).toBe('end');
    expect(flags(true, false, false)).toBe('end');
    expect(flags(false, true, false)).toBe('loadingMore');
    expect(flags(false, true, true)).toBe('loadingMore');
    expect(flags(false, false, true)).toBe('moreFailed');
    expect(flags(false, false, false)).toBe('ready');
  });

  it('the new post leaves when the feed holds it', () => {
    const id = '00000000-0000-4000-8000-000000000131';
    const other = postItem(0, postBy(32));
    expect(ownNewPostPending(id, [other])).toBe(true);
    expect(ownNewPostPending(id, [other, { ...postItem(1, postBy(131)), key: `post:${id}` }])).toBe(
      false,
    );
    expect(
      ownNewPostPending(id, [other, { ...officeShareItem(1, postBy(131)), key: `share:${id}` }]),
    ).toBe(false);
  });

  it('toasts for refusals', () => {
    expect(toastForError('rate_limited')).toBeNull();
    expect(toastForError('outside_us')).toEqual({ kind: 'usOnly' });
    expect(toastForError('unavailable_in_state')).toEqual({ kind: 'stateUnavailable' });
    expect(toastForError('not_found')).toEqual({ kind: 'error', code: 'not_found' });
  });
});
