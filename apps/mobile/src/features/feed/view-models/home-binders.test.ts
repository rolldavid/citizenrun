import type { OfficeSummary, PostView } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import {
  fixtureFeedOffice,
  fixtureFeedPerson,
  fixtureFeedPost,
  fixtureFeedUser,
  issueSpotlightItem,
  newFilingItem,
  officeSuggestion,
  personSuggestion,
  postItem,
  repostItem,
  runAgainstItem,
  suggestedFollowsItem,
} from '@/lib/optimistic-feed.fixtures';
import { sharedHeld, sharedVote } from '@/ui/present/shared-thing.fixtures';
import { fixtureBlockFlow, fixtureReportFlow } from '@/lib/view-models/__fixtures__/social';

import { createHomeBinders } from './home-binders';
import type { HomeBinderInput } from './home-binders';
import type { MenuTargets } from './home.build';
import type { ShareMenuExtras } from '@/lib/share-menu';

// The post feature's index draws its screens, which a node test cannot load; who may repost is the
// rule canRepost states, tested with canRepost itself.
vi.mock('@/features/post', () => ({
  canRepost: (post: PostView, signedIn: boolean): boolean =>
    signedIn && !post.viewer.isAuthor && post.kind === 'post' && post.status === 'live',
}));

const VIEWER_ID = '00000000-0000-4000-8000-000000000999';

type Call = [string, ...unknown[]];

/** An input whose every effect writes one entry into the same ordered log. */
function recording(): { input: HomeBinderInput; log: Call[] } {
  const log: Call[] = [];
  const spy =
    (name: string) =>
    (...args: unknown[]): void => {
      log.push([name, ...args]);
    };
  const input: HomeBinderInput = {
    viewerId: VIEWER_ID,
    toggles: {
      toggleOfficeFollow: spy('toggleOfficeFollow'),
      toggleOfficeBookmark: spy('toggleOfficeBookmark'),
      toggleLike: spy('toggleLike'),
      toggleUserFollow: spy('toggleUserFollow'),
      togglePersonFollow: spy('togglePersonFollow'),
    },
    record: spy('record'),
    open: spy('open'),
    navigate: spy('navigate'),
    // The server says yes at once.
    runOffice: (office, runState, onRan) => {
      log.push(['runOffice', office, runState]);
      if (runState === 'idle') onRan();
    },
    share: spy('share'),
    openRepost: spy('openRepost'),
    undoRepost: spy('undoRepost'),
    openWhy: spy('openWhy'),
    hide: spy('hide'),
    report: fixtureReportFlow({ onOpen: spy('report') }),
    block: fixtureBlockFlow({ onOpen: spy('block') }),
    removeTag: spy('removeTag'),
    askDelete: spy('askDelete'),
    prompt: {
      device: { supported: true, status: 'idle', failure: null },
      onUseDevice: spy('useDevice'),
    },
  };
  return { input, log };
}

function withViewer(
  office: OfficeSummary,
  viewer: Partial<OfficeSummary['viewer']>,
): OfficeSummary {
  return { ...office, viewer: { ...office.viewer, ...viewer } };
}

function liked(post: PostView): PostView {
  return { ...post, viewer: { ...post.viewer, liked: true } };
}

const NO_EXTRAS: ShareMenuExtras = {
  onRepost: null,
  onShareToFollowers: null,
  sendInMessage: null,
};

/** The extras a logged share call carried. */
function extrasOf(call: Call | undefined): ShareMenuExtras {
  if (call?.[0] !== 'share') throw new Error('expected a share call');
  return call[3] as ShareMenuExtras; // the share input's third argument
}

const O1 = fixtureFeedOffice(11);
const O2 = fixtureFeedOffice(12);
const O3 = fixtureFeedOffice(13);
const CAROUSEL = issueSpotlightItem(4, [O1, O2, O3]);
const AUTHOR = fixtureFeedUser(21);
const POST = fixtureFeedPost(31, { author: AUTHOR });

describe('createHomeBinders', () => {
  it('a follow press records one event, then toggles', () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const item = runAgainstItem(2, O1);
    binders.office(O1, item, null).actions.onToggleFollow();
    expect(log).toEqual([
      ['record', item, null, 'follow'],
      ['toggleOfficeFollow', O1],
    ]);
    log.length = 0;
    const following = withViewer(O1, { following: true });
    binders.office(following, item, null).actions.onToggleFollow();
    expect(log).toEqual([['toggleOfficeFollow', following]]);
  });

  it('the office binder without an item records nothing', () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const entry = binders.office(O1, null, null);
    entry.actions.onToggleFollow();
    expect(log).toEqual([['toggleOfficeFollow', O1]]);
    log.length = 0;
    entry.actions.onToggleBookmark();
    expect(log).toEqual([['toggleOfficeBookmark', O1]]);
    log.length = 0;
    entry.actions.onRun();
    expect(log).toEqual([['runOffice', O1, entry.actions.runState]]);
    expect(entry.actions.runState).toBe('idle');

    // With the module's item, the follow reports one event first.
    log.length = 0;
    const module = suggestedFollowsItem(3, [officeSuggestion(O1)]);
    binders.office(O1, module, null).actions.onToggleFollow();
    expect(log).toEqual([
      ['record', module, null, 'follow'],
      ['toggleOfficeFollow', O1],
    ]);
  });

  it('a carousel office records its page key', () => {
    const { input, log } = recording();
    createHomeBinders(input).office(O2, CAROUSEL, O2.id).actions.onToggleBookmark();
    expect(log).toEqual([
      ['record', CAROUSEL, O2.id, 'bookmark'],
      ['toggleOfficeBookmark', O2],
    ]);
  });

  it('Run hands over and reports only a run that started', () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const item = runAgainstItem(2, O1);
    const idle = binders.office(O1, item, null);
    expect(idle.actions.runState).toBe('idle');
    idle.actions.onRun();
    expect(log).toEqual([
      ['runOffice', O1, 'idle'],
      ['record', item, null, 'run'],
    ]);
    log.length = 0;
    const running = withViewer(O1, { running: true });
    binders.office(running, item, null).actions.onRun();
    expect(log).toEqual([['runOffice', running, 'running']]);
  });

  it('builds the office entry from the office', () => {
    const { input } = recording();
    const entry = createHomeBinders(input).office(
      withViewer(O1, { bookmarked: true }),
      runAgainstItem(0, O1),
      null,
    );
    expect(entry.href).toBe(`/office/${O1.slug}`);
    expect(entry.itemKey).toBe(`office:${O1.id}`);
    expect(entry.actions).toMatchObject({
      following: false,
      bookmarked: true,
      runUnavailable: null,
    });
  });

  it('a like of a repost acts on the original', () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const item = repostItem(5, POST, [fixtureFeedUser(22)]);
    binders.post(POST, item).onToggleLike();
    expect(log).toEqual([
      ['record', item, null, 'like'],
      ['toggleLike', POST],
    ]);
    log.length = 0;
    const already = liked(POST);
    binders.post(already, item).onToggleLike();
    expect(log).toEqual([['toggleLike', already]]);
  });

  it('the comments control opens the item, then the post', () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const item = postItem(1, POST);
    binders.post(POST, item).onOpenComments();
    expect(log).toEqual([
      ['open', item, null],
      ['navigate', `/p/${POST.id}`],
    ]);
    log.length = 0;
    binders.post(POST, null).onOpenComments();
    expect(log).toEqual([['navigate', `/p/${POST.id}`]]);
  });

  it('builds the post entry with its links', () => {
    const { input } = recording();
    const entry = createHomeBinders(input).post(POST, postItem(1, POST));
    expect(entry.href).toBe(`/p/${POST.id}`);
    expect(entry.authorHref).toBe(`/u/${AUTHOR.handle}`);
    expect(entry.itemKey).toBe(`post:${POST.id}`);
    expect(entry.onToggleRepost).toBeTypeOf('function');
    const claimed = { ...AUTHOR, claimedPerson: { id: AUTHOR.id, slug: 'fixture-person-9' } };
    expect(createHomeBinders(input).post({ ...POST, author: claimed }, null).authorHref).toBe(
      '/c/fixture-person-9',
    );
  });

  it('menus follow their targets', () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const item = postItem(1, POST);
    const targets: MenuTargets = {
      share: { kind: 'post', post: POST },
      report: null,
      block: { userId: AUTHOR.id, handle: AUTHOR.handle },
      removeTag: { postId: POST.id },
      delete: { postId: POST.id },
      repost: null,
      shareToFollowers: null,
      sendInMessage: null,
    };
    const menu = binders.menu(item, targets);
    expect(menu.onReport).toBeNull();
    expect(menu.onWhy).not.toBeNull();
    expect(menu.onHide).not.toBeNull();
    menu.onDelete?.();
    menu.onShare?.();
    menu.onBlock?.();
    menu.onRemoveTag?.();
    menu.onWhy?.();
    menu.onHide?.();
    expect(log).toEqual([
      ['askDelete', POST.id, item.key],
      ['share', { kind: 'post', post: POST }, item, NO_EXTRAS],
      ['block', { userId: AUTHOR.id, handle: AUTHOR.handle }],
      ['removeTag', POST.id],
      ['openWhy', item.id],
      ['hide', item],
    ]);
    log.length = 0;
    binders.menu(item, { ...targets, report: { type: 'post', id: POST.id } }).onReport?.();
    expect(log).toEqual([['report', { type: 'post', id: POST.id }]]);
    const empty = binders.menu(item, {
      share: null,
      report: null,
      block: null,
      removeTag: null,
      delete: null,
      repost: null,
      shareToFollowers: null,
      sendInMessage: null,
    });
    expect(empty).toMatchObject({
      onShare: null,
      onReport: null,
      onBlock: null,
      onRemoveTag: null,
      onDelete: null,
    });
  });

  it("the viewer's new post has share and delete only", () => {
    const { input, log } = recording();
    const own = { ...POST, viewer: { ...POST.viewer, isAuthor: true } };
    const menu = createHomeBinders(input).post(own, null).menu;
    expect(menu).toMatchObject({
      onWhy: null,
      onHide: null,
      onReport: null,
      onBlock: null,
      onRemoveTag: null,
    });
    expect(menu.onShare).not.toBeNull();
    expect(menu.onDelete).not.toBeNull();
    menu.onDelete?.();
    menu.onShare?.();
    expect(log).toEqual([
      ['askDelete', own.id, null],
      [
        'share',
        { kind: 'post', post: own },
        null,
        { onRepost: null, onShareToFollowers: null, sendInMessage: { type: 'post', post: own } },
      ],
    ]);
  });

  it('the repost control opens the dialog on the original and undoes a reposted post', () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const item = repostItem(5, POST, [fixtureFeedUser(22)]);
    binders.post(POST, item).onToggleRepost?.();
    expect(log).toEqual([['openRepost', { kind: 'post', postId: POST.id }, item]]);
    log.length = 0;
    const reposted = { ...POST, viewer: { ...POST.viewer, reposted: true } };
    binders.post(reposted, item).onToggleRepost?.();
    expect(log).toEqual([['undoRepost', POST.id]]);
  });

  it("no repost control on the viewer's own post or an office share", () => {
    const { input } = recording();
    const binders = createHomeBinders(input);
    const own = { ...POST, viewer: { ...POST.viewer, isAuthor: true } };
    expect(binders.post(own, null).onToggleRepost).toBeNull();
    expect(binders.post(own, postItem(1, own)).onToggleRepost).toBeNull();
    const share = { ...POST, kind: 'office_share' as const, sharedOffice: O1 };
    expect(binders.post(share, postItem(1, share)).onToggleRepost).toBeNull();
  });

  it("passes somebody else's share on as the thing, and a held one not at all", () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const share = { ...POST, kind: 'share' as const, shared: sharedVote };
    const entry = binders.post(share, postItem(1, share));
    entry.onToggleRepost?.();
    entry.onShare?.();
    expect(log.map(([name]) => name)).toEqual(['share', 'share']);
    log.length = 0;
    const held = { ...share, shared: sharedHeld };
    expect(binders.post(held, postItem(1, held))).toMatchObject({
      onShare: null,
      onToggleRepost: null,
    });
    const own = { ...share, viewer: { ...share.viewer, isAuthor: true } };
    expect(binders.post(own, postItem(1, own)).onToggleRepost).toBeNull();
  });

  it('the share icon of an office names its item, and an office of no item has none', () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const item = runAgainstItem(2, O1);
    binders.office(O1, item, null).actions.onShare?.();
    expect(log).toEqual([['share', { kind: 'office', office: O1 }, item, NO_EXTRAS, null]]);
    expect(binders.office(O1, null, null).actions.onShare).toBeNull();
  });

  it("a post's share menu offers Repost and Send in a message", () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const item = postItem(1, POST);
    binders.post(POST, item).onShare?.();
    const extras = extrasOf(log[0]);
    expect(log[0]?.slice(0, 3)).toEqual(['share', { kind: 'post', post: POST }, item]);
    expect(extras.onShareToFollowers).toBeNull();
    expect(extras.sendInMessage).toEqual({ type: 'post', post: POST });
    log.length = 0;
    extras.onRepost?.();
    expect(log).toEqual([['openRepost', { kind: 'post', postId: POST.id }, item]]);
    // A reposted post is undone from its control, so its menu offers no Repost.
    log.length = 0;
    const reposted = { ...POST, viewer: { ...POST.viewer, reposted: true } };
    binders.post(reposted, item).onShare?.();
    expect(extrasOf(log[0]).onRepost).toBeNull();
  });

  it("a menu's extras open the dialog for a post or an office", () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const item = runAgainstItem(2, O1);
    const shared = { type: 'office', office: O1 } as const;
    binders
      .menu(item, {
        share: { kind: 'office', office: O1 },
        report: null,
        block: null,
        removeTag: null,
        delete: null,
        repost: { postId: POST.id },
        shareToFollowers: { officeId: O1.id },
        sendInMessage: shared,
      })
      .onShare?.();
    const extras = extrasOf(log[0]);
    expect(extras.sendInMessage).toBe(shared);
    log.length = 0;
    extras.onRepost?.();
    extras.onShareToFollowers?.();
    expect(log).toEqual([
      ['openRepost', { kind: 'post', postId: POST.id }, item],
      ['openRepost', { kind: 'office', officeId: O1.id }, item],
    ]);
  });

  it('a feed post menu comes from its targets', () => {
    const { input, log } = recording();
    const item = postItem(1, POST);
    const menu = createHomeBinders(input).post(POST, item).menu;
    expect(menu.onDelete).toBeNull();
    menu.onReport?.();
    expect(log).toEqual([['report', { type: 'post', id: POST.id }]]);
  });

  it('a carousel page reports open when it comes into view', () => {
    const { input, log } = recording();
    const onPageChange = createHomeBinders(input).pageChange(CAROUSEL);
    onPageChange(2);
    expect(log).toEqual([['record', CAROUSEL, O2.id, 'open']]);
    log.length = 0;
    onPageChange(0);
    onPageChange(99);
    expect(log).toEqual([]);
  });

  it('rows that cannot be followed', () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const item = postItem(1, POST);
    const viewer = fixtureFeedUser(999);
    expect(viewer.id).toBe(VIEWER_ID);
    expect(binders.user(viewer, item).onToggleFollow).toBeNull();
    const other = fixtureFeedUser(22);
    binders.user(other, null).onToggleFollow?.();
    expect(log).toEqual([['toggleUserFollow', other]]);
    log.length = 0;
    binders.user(other, item).onToggleFollow?.();
    expect(log).toEqual([
      ['record', item, null, 'follow'],
      ['toggleUserFollow', other],
    ]);
  });

  it('a suggested person is followed, with one event from the feed only', () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const person = fixtureFeedPerson(41);
    const module = suggestedFollowsItem(3, [personSuggestion(person)]);
    expect(binders.person(person, module).href).toBe(`/c/${person.slug}`);
    expect(binders.person({ ...person, rosterOnly: true }, module).href).toBeNull();

    binders.person(person, module).onToggleFollow?.();
    expect(log).toEqual([
      ['record', module, null, 'follow'],
      ['togglePersonFollow', person],
    ]);
    log.length = 0;

    // Turning a follow off reports nothing.
    const followed = { ...person, viewer: { following: true } };
    binders.person(followed, module).onToggleFollow?.();
    expect(log).toEqual([['togglePersonFollow', followed]]);
    log.length = 0;

    // The right column has no origin and reports nothing.
    binders.person(person, null).onToggleFollow?.();
    expect(log).toEqual([['togglePersonFollow', person]]);
  });

  it('a new filing reports its candidacy', () => {
    const { input, log } = recording();
    const binders = createHomeBinders(input);
    const item = newFilingItem(2, fixtureFeedOffice(43), fixtureFeedPerson(44));
    const target = { type: 'candidacy' as const, id: item.candidacy.id };
    const menu = binders.menu(item, {
      share: { kind: 'office', office: item.office },
      report: target,
      block: null,
      removeTag: null,
      delete: null,
      repost: null,
      shareToFollowers: null,
      sendInMessage: null,
    });
    expect(menu.onBlock).toBeNull();
    expect(menu.onRemoveTag).toBeNull();
    expect(menu.onDelete).toBeNull();
    menu.onReport?.();
    expect(log).toEqual([['report', target]]);
  });

  it('the prompt keeps the device and leads to the address form', () => {
    const { input, log } = recording();
    const prompt = createHomeBinders(input).prompt();
    expect(prompt.device).toBe(input.prompt.device);
    expect(prompt.addressHref).toBe('/settings/location');
    prompt.onUseDevice();
    expect(log).toEqual([['useDevice']]);
  });
});
