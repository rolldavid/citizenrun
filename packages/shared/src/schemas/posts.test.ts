import type { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { CreatePostBodySchema } from './create-post.ts';
import {
  LikePostResponseSchema,
  PostMediaSchema,
  PostViewSchema,
  RepostPostBodySchema,
  RepostPostParamsSchema,
  ShareOfficeBodySchema,
  ShareOfficeParamsSchema,
  UnlikePostResponseSchema,
  UnrepostPostParamsSchema,
  UnrepostPostResponseSchema,
} from './posts.ts';
import { userSummaryFixture } from './civic.fixtures.ts';

const POST_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fb1';
const REPOST_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fb2';
const MEDIA_IDS = ['0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fb3', '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fb4'];
const TARGET_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fb5';
const VERSION_4_ID = '3f1c2b9a-1d2e-4c3b-9a00-1b2c3d4e5f60';

function media(id: string) {
  return {
    id,
    kind: 'image',
    display: {
      kind: 'image',
      key: `posts/${POST_ID}/${id}/1080.jpg`,
      url: `https://example.test/posts/${id}/1080.jpg`,
      width: 1080,
      height: 1350,
      blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
      thumb: {
        key: `posts/${POST_ID}/${id}/320.jpg`,
        url: `https://example.test/posts/${id}/320.jpg`,
        width: 320,
        height: 400,
      },
      poster: null,
      durationMs: null,
    },
  };
}

const POST = {
  id: POST_ID,
  kind: 'post',
  author: userSummaryFixture,
  caption: 'Fixture caption.',
  media: MEDIA_IDS.map(media),
  mediaCount: 2,
  tags: [
    { targetType: 'user', id: TARGET_ID, label: 'test_tagged', slug: null, handle: 'test_tagged' },
    {
      targetType: 'office',
      id: MEDIA_IDS[0],
      label: 'Fixture Council',
      slug: 'fixture-council',
      handle: null,
    },
  ],
  status: 'live',
  counts: { likes: 3, comments: 1, reposts: 0 },
  createdAt: '2027-01-15T10:00:00.000Z',
  repostOf: null,
  sharedOffice: null,
  viewer: { liked: false, reposted: false, isAuthor: false },
};

const REPOST = {
  ...POST,
  id: REPOST_ID,
  kind: 'repost',
  caption: null,
  media: [],
  mediaCount: 0,
  tags: [],
  repostOf: POST,
};

function issuesOf(result: z.ZodSafeParseResult<unknown>): { path: string; code: unknown }[] {
  return result.success
    ? []
    : result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        code: issue.code === 'custom' ? issue.params?.['code'] : issue.code,
      }));
}

function body(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: POST_ID,
    caption: 'Fixture caption.',
    media: [
      { uploadKey: 'incoming/a.jpg' },
      { uploadKey: 'incoming/b.jpg' },
      { uploadKey: 'incoming/c.jpg' },
    ],
    ...overrides,
  };
}

function keys(count: number): { uploadKey: string }[] {
  return Array.from({ length: count }, (_, index) => ({
    uploadKey: `incoming/${String(index)}.jpg`,
  }));
}

describe('PostView', () => {
  it('a post and its repost', () => {
    expect(PostViewSchema.parse(POST)).toEqual(POST);
    expect(PostViewSchema.parse(REPOST)).toEqual(REPOST);
    expect(
      PostViewSchema.safeParse({ ...REPOST, repostOf: { ...POST, repostOf: POST } }).success,
    ).toBe(false);
    expect(Object.keys(PostViewSchema.shape)).toEqual([
      'id',
      'kind',
      'author',
      'caption',
      'media',
      'mediaCount',
      'tags',
      'status',
      'counts',
      'createdAt',
      'repostOf',
      'sharedOffice',
      'shared',
      'viewer',
    ]);
    expect(PostViewSchema.safeParse({ ...POST, status: 'deleted' }).success).toBe(false);
    expect(PostViewSchema.safeParse({ ...POST, mediaCount: 11 }).success).toBe(false);
  });

  it('post media is id, kind, display and the words it carries', () => {
    expect(Object.keys(PostMediaSchema.shape)).toEqual(['id', 'kind', 'display', 'description']);
  });

  it('no ranked counter is a key', () => {
    const parsed = PostViewSchema.parse({
      ...POST,
      counts: { ...POST.counts, rankedLikes: 2 },
      rankedLikeCount: 2,
    });
    expect(parsed.counts).toEqual(POST.counts);
    expect(parsed).not.toHaveProperty('rankedLikeCount');
  });
});

describe('CreatePostBody', () => {
  it('create body', () => {
    expect(CreatePostBodySchema.parse(body({}))).toEqual(body({}));
    expect(issuesOf(CreatePostBodySchema.safeParse(body({ id: VERSION_4_ID })))).toEqual([
      { path: 'id', code: 'invalid_format' },
    ]);
    expect(CreatePostBodySchema.safeParse(body({ media: [] })).success).toBe(false);
    expect(CreatePostBodySchema.safeParse(body({ media: keys(10) })).success).toBe(true);
    expect(CreatePostBodySchema.safeParse(body({ media: keys(11) })).success).toBe(false);
    expect(
      issuesOf(
        CreatePostBodySchema.safeParse(
          body({ media: [{ uploadKey: 'incoming/a.jpg' }, { uploadKey: 'incoming/a.jpg' }] }),
        ),
      ),
    ).toEqual([{ path: 'media.1.uploadKey', code: 'invalid_value' }]);
    const tag = { targetType: 'user', targetId: TARGET_ID };
    const tags = Array.from({ length: 6 }, (_, index) => ({
      targetType: 'office',
      targetId: `0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fc${String(index)}`,
    }));
    expect(CreatePostBodySchema.safeParse(body({ tags: tags.slice(0, 5) })).success).toBe(true);
    expect(CreatePostBodySchema.safeParse(body({ tags })).success).toBe(false);
    expect(issuesOf(CreatePostBodySchema.safeParse(body({ tags: [tag, tag] })))).toEqual([
      { path: 'tags.1', code: 'invalid_value' },
    ]);
    expect(
      CreatePostBodySchema.safeParse(
        body({ tags: [tag, { targetType: 'person', targetId: TARGET_ID }] }),
      ).success,
    ).toBe(true);
    expect(issuesOf(CreatePostBodySchema.safeParse(body({ caption: 'a'.repeat(2201) })))).toEqual([
      { path: 'caption', code: 'too_long' },
    ]);
    expect(CreatePostBodySchema.safeParse(body({ caption: 'a'.repeat(2200) })).success).toBe(true);
    expect(CreatePostBodySchema.parse(body({ caption: '    ' })).caption).toBeNull();
    const noCaption = Object.fromEntries(
      Object.entries(body({})).filter(([key]) => key !== 'caption'),
    );
    expect(CreatePostBodySchema.parse(noCaption)).not.toHaveProperty('caption');
    expect(
      CreatePostBodySchema.safeParse(body({ media: [{ uploadKey: 'avatars/a.jpg' }] })).success,
    ).toBe(false);
    expect(CreatePostBodySchema.parse(body({ status: 'live' }))).not.toHaveProperty('status');
  });
});

describe('like answers', () => {
  it('like answers', () => {
    expect(LikePostResponseSchema.parse({ liked: true, likeCount: 1 })).toEqual({
      liked: true,
      likeCount: 1,
    });
    expect(LikePostResponseSchema.safeParse({ liked: false, likeCount: 1 }).success).toBe(false);
    expect(UnlikePostResponseSchema.safeParse({ liked: false, likeCount: 0 }).success).toBe(true);
    expect(UnlikePostResponseSchema.safeParse({ liked: true, likeCount: 0 }).success).toBe(false);
  });
});

describe('repost requests', () => {
  it('a note of 280 characters parses and 281 fails', () => {
    // An emoji is one code point and two UTF-16 units: 280 of them fit.
    const fits = '\u{1F5F3}'.repeat(280);
    expect(RepostPostBodySchema.parse({ note: fits })).toEqual({ note: fits });
    expect(ShareOfficeBodySchema.parse({ note: 'a'.repeat(280) })).toEqual({
      note: 'a'.repeat(280),
    });
    for (const schema of [RepostPostBodySchema, ShareOfficeBodySchema]) {
      expect(issuesOf(schema.safeParse({ note: 'a'.repeat(281) }))).toEqual([
        { path: 'note', code: 'too_long' },
      ]);
    }
    // Trimmed and NFC-normalised before it is measured.
    expect(RepostPostBodySchema.parse({ note: `  ${'a'.repeat(280)}  ` }).note).toBe(
      'a'.repeat(280),
    );
    expect(RepostPostBodySchema.parse({ note: 'Cafe\u0301' }).note).toBe('Caf\u00e9');
  });

  it('a note of spaces becomes null', () => {
    expect(RepostPostBodySchema.parse({ note: '    ' })).toEqual({ note: null });
    expect(ShareOfficeBodySchema.parse({ note: '' })).toEqual({ note: null });
    expect(RepostPostBodySchema.parse({ note: null })).toEqual({ note: null });
    expect(RepostPostBodySchema.parse({})).toEqual({});
    expect(RepostPostBodySchema.safeParse({ note: 5 }).success).toBe(false);
  });

  it('an unknown key is dropped', () => {
    expect(RepostPostBodySchema.parse({ note: 'A note.', status: 'live' })).toEqual({
      note: 'A note.',
    });
    expect(ShareOfficeBodySchema.parse({ repostOf: POST_ID })).toEqual({});
  });

  it('a non-uuid id fails', () => {
    for (const schema of [
      RepostPostParamsSchema,
      UnrepostPostParamsSchema,
      ShareOfficeParamsSchema,
    ]) {
      expect(schema.parse({ id: POST_ID })).toEqual({ id: POST_ID });
      expect(schema.safeParse({ id: 'not-a-uuid' }).success).toBe(false);
      expect(schema.safeParse({}).success).toBe(false);
    }
  });

  it('the unrepost answer', () => {
    expect(UnrepostPostResponseSchema.parse({ reposted: false, repostCount: 2 })).toEqual({
      reposted: false,
      repostCount: 2,
    });
    expect(UnrepostPostResponseSchema.safeParse({ reposted: true, repostCount: 0 }).success).toBe(
      false,
    );
    expect(UnrepostPostResponseSchema.safeParse({ reposted: false, repostCount: -1 }).success).toBe(
      false,
    );
  });
});
