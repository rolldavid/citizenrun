import { z } from 'zod';
import { LIMITS } from '../policy/limits.ts';
import { OfficeSummarySchema } from './civic.ts';
import { MediaSchema, pageSchema } from './common.ts';
import { SlideDesignSchema } from './slide.ts';
import { optionalText } from './text-input.ts';
import { UserSummarySchema } from './users.ts';

// The shapes and request schemas of the `posts` area.

/** A tag on a post, with what the post shows for it. */
export const TagRefSchema = z
  .object({
    targetType: z.enum(['office', 'person', 'user']),
    id: z.uuid(),
    label: z.string(),
    slug: z.string().nullable(),
    handle: z.string().nullable(),
  })
  .meta({ id: 'TagRef' });

export type TagRef = z.infer<typeof TagRefSchema>;

/**
 * One finished photo or video of a post (D-471); the 320-wide copy is `display.thumb`. `description`
 * is the words of a slide in reading order, null for a photo or video that carries none (D-1084).
 */
export const PostMediaSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['image', 'video']),
    display: MediaSchema,
    description: z.string().nullable().optional(),
  })
  .meta({ id: 'PostMedia' });

export type PostMedia = z.infer<typeof PostMediaSchema>;

const Count = z.number().int().min(0);

// The keys before and after `repostOf`, written once so a repost's original has the same shape with
// its own `repostOf` null; no ranked counter is a key.
const POST_HEAD = {
  id: z.uuid(),
  kind: z.enum(['post', 'repost', 'office_share']),
  author: UserSummarySchema,
  caption: z.string().nullable(),
  media: z.array(PostMediaSchema).max(LIMITS.photosPerPost),
  mediaCount: z.number().int().min(0).max(LIMITS.photosPerPost),
  tags: z.array(TagRefSchema).max(LIMITS.tagsPerPost),
  status: z.enum(['processing', 'held', 'live', 'removed', 'failed']),
  counts: z.object({ likes: Count, comments: Count, reposts: Count }),
  createdAt: z.iso.datetime(),
};

const POST_TAIL = {
  sharedOffice: OfficeSummarySchema.nullable(),
  viewer: z.object({ liked: z.boolean(), reposted: z.boolean(), isAuthor: z.boolean() }),
};

const RepostOriginalSchema = z.object({ ...POST_HEAD, repostOf: z.null(), ...POST_TAIL });

/** A post, a repost with its original, or an office share. */
export const PostViewSchema = z
  .object({ ...POST_HEAD, repostOf: RepostOriginalSchema.nullable(), ...POST_TAIL })
  .meta({ id: 'PostView' });

export type PostView = z.infer<typeof PostViewSchema>;

/** A page of posts (E-USR-02). */
export const PostViewPageSchema = pageSchema(PostViewSchema, 'PostViewPage');

export type PostViewPage = z.infer<typeof PostViewPageSchema>;

/**
 * The body of `POST /v1/posts` (E-POST-01). The id is the client's version 7 id; its time window, the
 * kinds of the uploads and the tags' targets are the service's to check.
 */
export const CreatePostBodySchema = z
  .object({
    id: z.uuidv7(),
    caption: optionalText(LIMITS.captionChars),
    media: z
      .array(
        z.object({
          uploadKey: z.string().min(1).max(200).startsWith('incoming/'),
          // The design of a photo that carries words; its words are screened as the caption is.
          slide: SlideDesignSchema.nullable().optional(),
        }),
      )
      .min(1)
      .max(LIMITS.photosPerPost)
      .superRefine((items, ctx) => {
        const seen = new Set<string>();
        items.forEach((item, index) => {
          if (seen.has(item.uploadKey)) {
            ctx.addIssue({
              code: 'custom',
              path: [index, 'uploadKey'],
              params: { code: 'invalid_value' },
              message: 'An upload is sent twice.',
            });
          }
          seen.add(item.uploadKey);
        });
      }),
    tags: z
      .array(z.object({ targetType: z.enum(['office', 'person', 'user']), targetId: z.uuid() }))
      .max(LIMITS.tagsPerPost)
      .superRefine((items, ctx) => {
        const seen = new Set<string>();
        items.forEach((item, index) => {
          const pair = `${item.targetType}:${item.targetId}`;
          if (seen.has(pair)) {
            ctx.addIssue({
              code: 'custom',
              path: [index],
              params: { code: 'invalid_value' },
              message: 'A tag is sent twice.',
            });
          }
          seen.add(pair);
        });
      })
      .optional(),
  })
  .meta({ id: 'CreatePostBody' });

export type CreatePostBody = z.infer<typeof CreatePostBodySchema>;

const PostIdParams = { id: z.uuid() };

/** The path of `GET /v1/posts/:id` (E-POST-02). */
export const GetPostParamsSchema = z.object(PostIdParams).meta({ id: 'GetPostParams' });

export type GetPostParams = z.infer<typeof GetPostParamsSchema>;

/** The path of `DELETE /v1/posts/:id` (E-POST-03). */
export const DeletePostParamsSchema = z.object(PostIdParams).meta({ id: 'DeletePostParams' });

export type DeletePostParams = z.infer<typeof DeletePostParamsSchema>;

/** The path of `POST /v1/posts/:id/like` (E-POST-04). */
export const LikePostParamsSchema = z.object(PostIdParams).meta({ id: 'LikePostParams' });

export type LikePostParams = z.infer<typeof LikePostParamsSchema>;

/** The path of `DELETE /v1/posts/:id/like` (E-POST-05). */
export const UnlikePostParamsSchema = z.object(PostIdParams).meta({ id: 'UnlikePostParams' });

export type UnlikePostParams = z.infer<typeof UnlikePostParamsSchema>;

/** The path of `DELETE /v1/posts/:id/tags/me` (E-POST-06). */
export const RemoveMyTagParamsSchema = z.object(PostIdParams).meta({ id: 'RemoveMyTagParams' });

export type RemoveMyTagParams = z.infer<typeof RemoveMyTagParamsSchema>;

/** The answer of E-POST-04: the effective post's like count after the change. */
export const LikePostResponseSchema = z
  .object({ liked: z.literal(true), likeCount: Count })
  .meta({ id: 'LikePostResponse' });

export type LikePostResponse = z.infer<typeof LikePostResponseSchema>;

/** The answer of E-POST-05. */
export const UnlikePostResponseSchema = z
  .object({ liked: z.literal(false), likeCount: Count })
  .meta({ id: 'UnlikePostResponse' });

export type UnlikePostResponse = z.infer<typeof UnlikePostResponseSchema>;

/** The path of `POST /v1/posts/:id/repost` (E-POST-07): a post, or a repost of it. */
export const RepostPostParamsSchema = z.object(PostIdParams).meta({ id: 'RepostPostParams' });

export type RepostPostParams = z.infer<typeof RepostPostParamsSchema>;

/** The path of `DELETE /v1/posts/:id/repost` (E-POST-08): the original, or any repost of it. */
export const UnrepostPostParamsSchema = z.object(PostIdParams).meta({ id: 'UnrepostPostParams' });

export type UnrepostPostParams = z.infer<typeof UnrepostPostParamsSchema>;

/** The path of `POST /v1/offices/:id/share` (E-POST-09). */
export const ShareOfficeParamsSchema = z.object(PostIdParams).meta({ id: 'ShareOfficeParams' });

export type ShareOfficeParams = z.infer<typeof ShareOfficeParamsSchema>;

/** A repost's or a share's optional note: NFC-normalised and trimmed, empty means null, at most 280 code points. */
export const RepostNoteSchema = optionalText(LIMITS.repostNoteChars);

/** The body of `POST /v1/posts/:id/repost` (E-POST-07). */
export const RepostPostBodySchema = z
  .object({ note: RepostNoteSchema })
  .meta({ id: 'RepostPostBody' });

export type RepostPostBody = z.infer<typeof RepostPostBodySchema>;

/** The body of `POST /v1/offices/:id/share` (E-POST-09), as E-POST-07's. */
export const ShareOfficeBodySchema = z
  .object({ note: RepostNoteSchema })
  .meta({ id: 'ShareOfficeBody' });

export type ShareOfficeBody = z.infer<typeof ShareOfficeBodySchema>;

/** The answer of E-POST-08: the original's repost count after the change. */
export const UnrepostPostResponseSchema = z
  .object({ reposted: z.literal(false), repostCount: Count })
  .meta({ id: 'UnrepostPostResponse' });

export type UnrepostPostResponse = z.infer<typeof UnrepostPostResponseSchema>;
