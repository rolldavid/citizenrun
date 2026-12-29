import type {
  CommentView,
  Media,
  PostMedia,
  PostView,
  TagRef,
  UserProfile,
  UserSummary,
} from '@citizenrun/shared';

import type {
  BlockFlow,
  ItemMenu,
  Notice,
  PostEntry,
  ReportFlow,
  ShareMenuViewModel,
} from '@/lib/view-models/common.types';
import { userHref } from '@/lib/view-models/user-href';

import { fixtureOfficeSummary } from './civic';
import { noop } from './common';

// Invented accounts, posts and comments for the social screens' fixtures. The pictures and the clip
// are the synthetic test patterns in the web app's public folder (the paths the media components'
// fixtures use, written again here because src/lib reads nothing of src/ui). No real person, place
// or organization appears.

export const FIXTURE_AMES_ID = '01890000-0000-7000-8000-000000000701';
export const FIXTURE_BELL_ID = '01890000-0000-7000-8000-000000000702';
export const FIXTURE_CRUZ_PERSON_ID = '01890000-0000-7000-8000-000000000703';
export const FIXTURE_DIAZ_ID = '01890000-0000-7000-8000-000000000704';
export const FIXTURE_POST_ID = '01890000-0000-7000-8000-000000000711';
export const FIXTURE_COMMENT_ID = '01890000-0000-7000-8000-000000000721';

/** One BlurHash string for every fixture photo. */
const FIXTURE_BLURHASH = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';

const PHOTOS = [
  { name: 'photo-4x5', width: 1080, height: 1350 },
  { name: 'photo-1x1', width: 1080, height: 1080 },
  { name: 'photo-16x9', width: 1280, height: 720 },
  { name: 'photo-9x16', width: 720, height: 1280 },
] as const;

const THUMB_WIDTH = 320;

/** An instant `dayOffset` days from today (negative: before) at `hhmm` UTC, made when the module loads. */
function fixtureInstantAt(dayOffset: number, hhmm: string): string {
  const [hours = 0, minutes = 0] = hhmm.split(':').map(Number);
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + dayOffset);
  day.setUTCHours(hours, minutes, 0, 0);
  return day.toISOString();
}

const POSTED_AT = fixtureInstantAt(-1, '15:20');
const COMMENTED_AT = fixtureInstantAt(0, '09:05');

function pictureUrl(name: string): string {
  return `/dev-fixtures/${name}.jpg`;
}

/** The fixture avatar: the square test pattern. */
function fixtureAvatar(): Media {
  return {
    kind: 'image',
    key: 'fixture-photo-1x1',
    url: pictureUrl('photo-1x1'),
    width: 1080,
    height: 1080,
    blurhash: FIXTURE_BLURHASH,
    thumb: null,
    poster: null,
    durationMs: null,
  };
}

/** `test_ames`, Ames Fixture, with an avatar; not followed by the viewer. */
export function fixtureUser(overrides: Partial<UserSummary> = {}): UserSummary {
  return {
    id: FIXTURE_AMES_ID,
    handle: 'test_ames',
    name: 'Ames Fixture',
    avatar: fixtureAvatar(),
    claimedPerson: null,
    viewer: { following: false },
    ...overrides,
  };
}

/** Ames Fixture's profile, seen by another signed-in user. */
export function fixtureUserProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    ...fixtureUser(),
    bio: 'A fixture account for the screens.',
    link: null,
    linkDomain: null,
    counts: { posts: 6, followers: 48, following: 31 },
    running: [],
    isSelf: false,
    canMessage: false,
    help: null,
    ...overrides,
  };
}

/** The photo at `index`, cycling through the four test patterns with their real sizes. */
export function fixturePhotoMedia(index: number): PostMedia {
  const photo = PHOTOS[index % PHOTOS.length] ?? PHOTOS[0];
  const serial = String(800 + index).padStart(12, '0');
  return {
    id: `01890000-0000-7000-8000-${serial}`,
    kind: 'image',
    display: {
      kind: 'image',
      key: `fixture-${photo.name}`,
      url: pictureUrl(photo.name),
      width: photo.width,
      height: photo.height,
      blurhash: FIXTURE_BLURHASH,
      thumb: {
        key: `fixture-${photo.name}-thumb`,
        url: pictureUrl(photo.name),
        width: THUMB_WIDTH,
        height: Math.round((THUMB_WIDTH * photo.height) / photo.width),
      },
      poster: null,
      durationMs: null,
    },
  };
}

/** The four-second portrait test clip, with its poster. */
export function fixtureVideoMedia(): PostMedia {
  const poster = {
    key: 'fixture-photo-9x16',
    url: pictureUrl('photo-9x16'),
    width: 720,
    height: 1280,
  };
  return {
    id: '01890000-0000-7000-8000-000000000890',
    kind: 'video',
    display: {
      kind: 'video',
      key: 'fixture-clip',
      url: '/dev-fixtures/clip-9x16.webm',
      width: 720,
      height: 1280,
      blurhash: FIXTURE_BLURHASH,
      thumb: { ...poster, key: 'fixture-photo-9x16-thumb', width: THUMB_WIDTH, height: 569 },
      poster,
      durationMs: 4000,
    },
  };
}

/** A caption of 120 characters of plain fixture prose holding one link. */
export const FIXTURE_CAPTION =
  'A fixture caption for the post screens, in plain words with one link: https://example.test/fixture to show how it reads.';

/** A live post by Ames Fixture with one photo, 12 likes and 3 comments, not liked by the viewer. */
export function fixturePost(overrides: Partial<PostView> = {}): PostView {
  return {
    id: FIXTURE_POST_ID,
    kind: 'post',
    author: fixtureUser(),
    caption: FIXTURE_CAPTION,
    media: [fixturePhotoMedia(0)],
    mediaCount: 1,
    tags: [],
    status: 'live',
    counts: { likes: 12, comments: 3, reposts: 0 },
    createdAt: POSTED_AT,
    repostOf: null,
    sharedOffice: null,
    viewer: { liked: false, reposted: false, isAuthor: false },
    ...overrides,
  };
}

/** A live top-level comment by Bell Fixture on the fixture post, with no replies. */
export function fixtureComment(overrides: Partial<CommentView> = {}): CommentView {
  return {
    id: FIXTURE_COMMENT_ID,
    postId: FIXTURE_POST_ID,
    parentId: null,
    author: fixtureUser({
      id: FIXTURE_BELL_ID,
      handle: 'test_bell',
      name: 'Bell Fixture',
      avatar: null,
    }),
    body: 'A fixture comment on the post.',
    status: 'live',
    createdAt: COMMENTED_AT,
    replyCount: 0,
    replies: [],
    viewer: { canDelete: false },
    ...overrides,
  };
}

/** A tag of each kind: the fixture office, Cruz Fixture's person page, the user test_diaz. */
export function fixtureTag(kind: TagRef['targetType']): TagRef {
  switch (kind) {
    case 'office': {
      const office = fixtureOfficeSummary();
      return {
        targetType: 'office',
        id: office.id,
        label: office.title,
        slug: office.slug,
        handle: null,
      };
    }
    case 'person':
      return {
        targetType: 'person',
        id: FIXTURE_CRUZ_PERSON_ID,
        label: 'Cruz Fixture',
        slug: 'cruz-fixture',
        handle: null,
      };
    case 'user':
      return {
        targetType: 'user',
        id: FIXTURE_DIAZ_ID,
        label: 'test_diaz',
        slug: null,
        handle: 'test_diaz',
      };
  }
}

/** A menu that offers nothing. */
export function fixtureItemMenu(overrides: Partial<ItemMenu> = {}): ItemMenu {
  return {
    onShare: null,
    onWhy: null,
    onHide: null,
    onReport: null,
    onBlock: null,
    onRemoveTag: null,
    onDelete: null,
    ...overrides,
  };
}

/** A post as a list hands it over, with no-op callbacks and a menu that offers nothing. */
export function fixturePostEntry(
  post: PostView = fixturePost(),
  overrides: Partial<PostEntry> = {},
): PostEntry {
  return {
    post,
    href: `/p/${post.id}`,
    authorHref: userHref(post.author),
    onToggleLike: noop,
    onToggleRepost: null,
    onOpenComments: noop,
    onShare: noop,
    menu: fixtureItemMenu(),
    itemKey: `post:${post.id}`,
    ...overrides,
  };
}

/** The report flow, closed unless overridden. */
export function fixtureReportFlow(overrides: Partial<ReportFlow> = {}): ReportFlow {
  return {
    target: null,
    status: 'idle',
    errorCode: null,
    onOpen: noop,
    onSubmit: noop,
    onClose: noop,
    ...overrides,
  };
}

/** The block flow, closed unless overridden. */
export function fixtureBlockFlow(overrides: Partial<BlockFlow> = {}): BlockFlow {
  return {
    target: null,
    status: 'idle',
    onOpen: noop,
    onConfirm: noop,
    onClose: noop,
    ...overrides,
  };
}

/** The share menu, closed unless overridden. */
export function fixtureShareMenu(overrides: Partial<ShareMenuViewModel> = {}): ShareMenuViewModel {
  return {
    open: false,
    items: [],
    extraItems: [],
    notice: null,
    onSelect: noop,
    onClose: noop,
    ...overrides,
  };
}

/** No message to show. */
export const NOOP_NOTICE: Notice<never> = null;
