import { z } from 'zod';
import { LIMITS } from '../policy/limits.ts';
import { SlideDesignSchema } from './slide.ts';
import { optionalText } from './text-input.ts';

// The request that makes a post, apart from the shapes of a post: every page of the app reads those,
// and only the server checks this one, so the app's chunks do not carry the validator of a slide.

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
