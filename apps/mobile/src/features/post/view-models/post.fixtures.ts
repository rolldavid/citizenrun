import type { CommentView, PostView } from '@citizenrun/shared';

import { fixtureSharePost, sharedHeld, sharedVote } from '@/ui/present/shared-thing.fixtures';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import {
  FIXTURE_AMES_ID,
  FIXTURE_BELL_ID,
  FIXTURE_POST_ID,
  fixtureBlockFlow,
  fixtureComment,
  fixtureItemMenu,
  fixturePhotoMedia,
  fixturePost,
  fixturePostEntry,
  fixtureReportFlow,
  fixtureShareMenu,
  fixtureTag,
  fixtureUser,
  fixtureVideoMedia,
} from '@/lib/view-models/__fixtures__/social';
import type { PostEntry } from '@/lib/view-models/common.types';
import { userHref } from '@/lib/view-models/user-href';

import type { PublicPageChrome } from '@/features/nudges';

import { tagEntries } from './post.build';
import type { CommentEntry, PostData, PostViewModel } from './post.types';
import type { RepostFlow } from './repost-flow.types';

// SCR-p-id's states. The viewer is test_ames; the post is test_bell's, except in the states only
// its author can see. Every account, caption and comment is invented.

type Ready = Extract<PostViewModel, { status: 'ready' }>;

const AMES = fixtureUser();
const BELL = fixtureUser({
  id: FIXTURE_BELL_ID,
  handle: 'test_bell',
  name: 'Bell Fixture',
  avatar: null,
});
const CRUZ = fixtureUser({
  id: '01890000-0000-7000-8000-000000000705',
  handle: 'test_cruz',
  name: 'Cruz Fixture',
  avatar: null,
});
const DIAZ = fixtureUser({
  id: '01890000-0000-7000-8000-000000000704',
  handle: 'test_diaz',
  name: 'Diaz Fixture',
  avatar: null,
});

function commentId(n: number): string {
  return `01890000-0000-7000-8000-${String(720 + n).padStart(12, '0')}`;
}

/** A post by test_bell, seen by test_ames. */
function bellPost(overrides: Partial<PostView> = {}): PostView {
  return fixturePost({ author: BELL, ...overrides });
}

/** test_ames's own post, in a state only its author sees. */
function ownPost(status: PostView['status']): PostView {
  return fixturePost({
    author: AMES,
    status,
    counts: { likes: 0, comments: 0, reposts: 0 },
    viewer: { liked: false, reposted: false, isAuthor: true },
  });
}

const OTHER_MENU = fixtureItemMenu({ onShare: noop, onReport: noop, onBlock: noop });
const OWN_MENU = fixtureItemMenu({ onShare: noop, onDelete: noop });

function comment(n: number, overrides: Partial<CommentView> = {}): CommentView {
  return fixtureComment({ id: commentId(n), postId: FIXTURE_POST_ID, ...overrides });
}

function commentEntry(view: CommentView, overrides: Partial<CommentEntry> = {}): CommentEntry {
  const isOwn = view.author.id === FIXTURE_AMES_ID;
  return {
    comment: view,
    authorHref: userHref(view.author),
    replies: [],
    moreReplies: null,
    menu: isOwn
      ? fixtureItemMenu({ onDelete: noop })
      : fixtureItemMenu({ onReport: noop, onBlock: noop }),
    ...overrides,
  };
}

const FOUR_COMMENTS: readonly CommentEntry[] = [
  commentEntry(comment(1, { author: BELL, body: 'Thanks for coming to the meeting.' })),
  commentEntry(comment(2, { author: CRUZ, body: 'Which ward is this?' })),
  commentEntry(comment(3, { author: DIAZ, body: 'Good to see the turnout.' })),
  commentEntry(
    comment(4, {
      author: AMES,
      body: 'Ward 3. The next one is in two weeks.',
      viewer: { canDelete: true },
    }),
  ),
];

// The repost dialog, closed.
const REPOST_CLOSED: RepostFlow = {
  target: null,
  status: 'idle',
  errorCode: null,
  notice: null,
  onOpen: noop,
  onConfirm: noop,
  onClose: noop,
};

/** The repost block of a post the viewer may repost. */
function repostBlock(overrides: Partial<NonNullable<PostData['repost']>> = {}): PostData['repost'] {
  return {
    open: false,
    reposted: false,
    sending: false,
    onOpen: noop,
    onConfirm: noop,
    onUndo: noop,
    onClose: noop,
    ...overrides,
  };
}

/** The share menu, open with these items and extra items, every callback a no-op. */
function openShareMenu(
  items: PostData['shareMenu']['items'],
  extraIds: readonly PostData['shareMenu']['extraItems'][number]['id'][],
): PostData['shareMenu'] {
  return {
    open: true,
    items,
    extraItems: extraIds.map((id) => ({ id, onSelect: noop })),
    notice: null,
    onSelect: noop,
    onClose: noop,
  };
}

function entryOf(post: PostView, menu = OTHER_MENU, repostable = false): PostEntry {
  return fixturePostEntry(post, {
    menu: post.status === 'live' ? menu : { ...menu, onShare: null },
    onToggleRepost: repostable ? noop : null,
  });
}

function ready(post: PostView, overrides: Partial<PostData> = {}): Ready {
  const isOwn = post.author.id === FIXTURE_AMES_ID;
  return {
    status: 'ready',
    data: {
      entry: entryOf(post, isOwn ? OWN_MENU : OTHER_MENU),
      repostedBy: null,
      tags: tagEntries(post.tags),
      state: post.status,
      comments: { items: FOUR_COMMENTS, status: 'end', onEndReached: noop, onRetryMore: noop },
      composer: {
        mode: post.status === 'live' ? 'open' : 'closed',
        replyingTo: null,
        sending: false,
        errorCode: null,
        sentCount: 0,
        onSend: noop,
        onReply: noop,
        onCancelReply: noop,
        signInHref: `/sign-in?next=${encodeURIComponent(`/p/${post.id}`)}`,
        onAskToComment: noop,
        focusAsked: false,
        takeFocus: () => false,
      },
      repost: null,
      repostFlow: REPOST_CLOSED,
      muted: true,
      onToggleMute: noop,
      onRetryMedia: null,
      shareMenu: fixtureShareMenu(),
      confirmDelete: null,
      notice: null,
      report: fixtureReportFlow(),
      block: fixtureBlockFlow(),
      publicPage: null,
      presentation: 'page',
      onClose: noop,
      onRefresh: noop,
      ...overrides,
    },
    refreshing: false,
    stale: false,
  };
}

const PHOTO_POST = bellPost({
  tags: [fixtureTag('office'), fixtureTag('user')],
});

export const postLoading = { status: 'loading' } satisfies PostViewModel;

export const postPhoto = ready(PHOTO_POST) satisfies PostViewModel;

export const postCarousel = ready(
  bellPost({
    media: [fixturePhotoMedia(0), fixturePhotoMedia(1), fixturePhotoMedia(2)],
    mediaCount: 3,
  }),
) satisfies PostViewModel;

export const postVideo = ready(
  bellPost({ media: [fixtureVideoMedia()], mediaCount: 1 }),
) satisfies PostViewModel;

export const postSquare = ready(
  bellPost({ media: [fixturePhotoMedia(1)], mediaCount: 1 }),
) satisfies PostViewModel;

export const postProcessing = ready(ownPost('processing'), {
  comments: { items: [], status: 'end', onEndReached: noop, onRetryMore: noop },
}) satisfies PostViewModel;

export const postHeld = ready(ownPost('held'), {
  comments: { items: [], status: 'end', onEndReached: noop, onRetryMore: noop },
}) satisfies PostViewModel;

export const postRemoved = ready(ownPost('removed'), {
  comments: { items: [], status: 'end', onEndReached: noop, onRetryMore: noop },
}) satisfies PostViewModel;

export const postFailed = ready(ownPost('failed'), {
  comments: { items: [], status: 'end', onEndReached: noop, onRetryMore: noop },
  onRetryMedia: noop,
}) satisfies PostViewModel;

export const postNoComments = ready(bellPost({ counts: { likes: 12, comments: 0, reposts: 0 } }), {
  comments: { items: [], status: 'end', onEndReached: noop, onRetryMore: noop },
}) satisfies PostViewModel;

export const postComments = ready(PHOTO_POST) satisfies PostViewModel;

const WITH_PREVIEWS = comment(5, {
  author: CRUZ,
  body: 'Who else is going next time?',
  replyCount: 5,
  replies: [
    { ...comment(6, { author: BELL, parentId: commentId(5), body: 'I am.' }), replies: [] },
    { ...comment(7, { author: DIAZ, parentId: commentId(5), body: 'Me too.' }), replies: [] },
  ],
});

export const postReplies = ready(PHOTO_POST, {
  comments: {
    items: [
      commentEntry(WITH_PREVIEWS, {
        replies: WITH_PREVIEWS.replies.map((reply) => commentEntry({ ...reply, replies: [] })),
        moreReplies: { remaining: 3, loading: false, onLoad: noop },
      }),
      ...FOUR_COMMENTS.slice(0, 1),
    ],
    status: 'end',
    onEndReached: noop,
    onRetryMore: noop,
  },
}) satisfies PostViewModel;

export const postCommentPending = ready(PHOTO_POST, {
  comments: {
    items: [
      ...FOUR_COMMENTS.slice(0, 3),
      commentEntry(
        comment(8, {
          author: AMES,
          body: 'A fixture comment that waits for review.',
          status: 'pending',
          viewer: { canDelete: true },
        }),
      ),
    ],
    status: 'end',
    onEndReached: noop,
    onRetryMore: noop,
  },
}) satisfies PostViewModel;

export const postCommentHeld = ready(PHOTO_POST, {
  comments: {
    items: [
      ...FOUR_COMMENTS.slice(0, 3),
      commentEntry(
        comment(9, {
          author: AMES,
          body: 'A fixture comment held for review.',
          status: 'held',
          viewer: { canDelete: true },
        }),
      ),
    ],
    status: 'end',
    onEndReached: noop,
    onRetryMore: noop,
  },
}) satisfies PostViewModel;

function withComposer(base: Ready, composer: Partial<PostData['composer']>): Ready {
  return { ...base, data: { ...base.data, composer: { ...base.data.composer, ...composer } } };
}

export const postComposerError = withComposer(postComments, {
  errorCode: 'links_not_allowed',
}) satisfies PostViewModel;

export const postReplying = withComposer(postComments, {
  replyingTo: { commentId: commentId(2), handle: 'test_cruz' },
}) satisfies PostViewModel;

/** The public footer of a web visitor with no session; the store records are not known yet. */
const loggedOutChrome = (path: string): PublicPageChrome => ({
  signUpHref: '/sign-in?next=' + encodeURIComponent(path),
  onOpenInApp: () => {},
  qr: {
    open: false,
    matrix: null,
    appStoreUrl: null,
    playStoreUrl: null,
    onOpenStore: () => {},
    onClose: () => {},
  },
  onReady: () => {},
});

// Web, no session: the closed composer leads to sign-in, only Share, no repost, the public footer.
export const postSignedOut = withComposer(
  ready(PHOTO_POST, {
    entry: entryOf(PHOTO_POST, fixtureItemMenu({ onShare: noop })),
    comments: {
      items: FOUR_COMMENTS.map((entry) => ({ ...entry, menu: fixtureItemMenu() })),
      status: 'end',
      onEndReached: noop,
      onRetryMore: noop,
    },
    repost: null,
    presentation: 'page',
    publicPage: loggedOutChrome(`/p/${PHOTO_POST.id}`),
  }),
  { mode: 'signedOut' },
) satisfies PostViewModel;

export const postDialog = ready(PHOTO_POST, { presentation: 'dialog' }) satisfies PostViewModel;

export const postNotFound = {
  status: 'error',
  code: 'not_found',
  onRetry: noop,
} satisfies PostViewModel;

export const postError = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
} satisfies PostViewModel;

export const postOffline = { status: 'offline', onRetry: noop } satisfies PostViewModel;

export const postStale = { ...postPhoto, stale: true } satisfies PostViewModel;

export const postReportSheet = ready(PHOTO_POST, {
  report: fixtureReportFlow({ target: { type: 'post', id: FIXTURE_POST_ID } }),
}) satisfies PostViewModel;

export const postReportSent = ready(PHOTO_POST, {
  report: fixtureReportFlow({ target: { type: 'post', id: FIXTURE_POST_ID }, status: 'sent' }),
}) satisfies PostViewModel;

export const postBlockDialog = ready(PHOTO_POST, {
  block: fixtureBlockFlow({ target: { userId: FIXTURE_BELL_ID, handle: 'test_bell' } }),
}) satisfies PostViewModel;

export const postDeleteConfirm = ready(ownPost('live'), {
  confirmDelete: { kind: 'post', status: 'idle', errorCode: null, onConfirm: noop, onCancel: noop },
}) satisfies PostViewModel;

export const postShareMenu = ready(PHOTO_POST, {
  entry: entryOf(PHOTO_POST, OTHER_MENU, true),
  repost: repostBlock(),
  shareMenu: openShareMenu(['shareLink', 'copyLink'], ['repost', 'sendInMessage']),
}) satisfies PostViewModel;

export const postRepostDialog = ready(PHOTO_POST, {
  entry: entryOf(PHOTO_POST, OTHER_MENU, true),
  repost: repostBlock({ open: true }),
  repostFlow: { ...REPOST_CLOSED, target: { kind: 'post', postId: PHOTO_POST.id } },
}) satisfies PostViewModel;

const REPOSTED_POST: PostView = {
  ...PHOTO_POST,
  viewer: { ...PHOTO_POST.viewer, reposted: true },
  counts: { ...PHOTO_POST.counts, reposts: 4 },
};

export const postReposted = ready(REPOSTED_POST, {
  entry: entryOf(REPOSTED_POST, OTHER_MENU, true),
  repost: repostBlock({ reposted: true }),
}) satisfies PostViewModel;

export const postRepostError = ready(PHOTO_POST, {
  entry: entryOf(PHOTO_POST, OTHER_MENU, true),
  repost: repostBlock({ open: true }),
  repostFlow: {
    ...REPOST_CLOSED,
    target: { kind: 'post', postId: PHOTO_POST.id },
    status: 'error',
    errorCode: 'daily_limit_reached',
  },
}) satisfies PostViewModel;

/** The post of a shared vote: its card opens the vote in the person's record. */
export const postShared = ready(
  fixtureSharePost(FIXTURE_POST_ID, sharedVote, {
    author: BELL,
    caption: 'This is the bridge on my way to work.',
  }),
) satisfies PostViewModel;

/** The same share while the vote is being checked. */
export const postSharedHeld = ready(
  fixtureSharePost(FIXTURE_POST_ID, sharedHeld, { author: BELL, caption: null }),
) satisfies PostViewModel;

const LONG_CAPTION = (() => {
  const links =
    'See https://example.test/one and https://example.test/two and https://example.test/three for more. ';
  const prose = 'Fixture caption with a long line of words that wraps across the screen. ';
  return (links + prose.repeat(40)).slice(0, 2200);
})();

export const postLongCaption = ready(bellPost({ caption: LONG_CAPTION })) satisfies PostViewModel;

const LONG_BELL = { ...BELL, name: LONG_TEXT.personName, handle: LONG_TEXT.handle };

// postPhoto with every name, handle, caption, comment and count of the post at its longest.
export const postLongText = ready(
  bellPost({
    author: LONG_BELL,
    caption: LONG_TEXT.caption,
    counts: {
      likes: LONG_NUMBERS.count,
      comments: LONG_NUMBERS.count,
      reposts: LONG_NUMBERS.count,
    },
    tags: [
      { ...fixtureTag('office'), label: LONG_TEXT.officeTitle },
      { ...fixtureTag('user'), label: LONG_TEXT.handle, handle: LONG_TEXT.handle },
    ],
  }),
  {
    comments: {
      items: FOUR_COMMENTS.map((entry) => {
        const author = {
          ...entry.comment.author,
          name: LONG_TEXT.personName,
          handle: LONG_TEXT.handle,
        };
        return {
          ...entry,
          comment: { ...entry.comment, author, body: LONG_TEXT.comment },
          authorHref: userHref(author),
        };
      }),
      status: 'end',
      onEndReached: noop,
      onRetryMore: noop,
    },
  },
) satisfies PostViewModel;
