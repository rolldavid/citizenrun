import { z } from 'zod';
import { LIMITS } from '../policy/limits.ts';
import { InstantSchema } from './common.ts';
import { ShareKeySchema, SharedThingSchema, ShareTypeSchema } from './shared-thing.ts';
import { optionalText } from './text-input.ts';

export * from './shared-thing.ts';
export * from './share-keys.ts';

// What the share window asks and is answered. A post carries the thing itself (shared-thing.ts).

/** The body of `POST /v1/shares`. The client sends no number and no sentence of the card. */
export const CreateShareBodySchema = z
  .object({
    id: z.uuidv7(),
    type: ShareTypeSchema,
    key: ShareKeySchema,
    note: optionalText(LIMITS.repostNoteChars),
    /**
     * The `postId` of the `earlier` share the person was shown, which this one replaces. Without it
     * no earlier share is taken away.
     */
    replaces: z.uuid().nullable().optional(),
  })
  .meta({ id: 'CreateShareBody' });
export type CreateShareBody = z.infer<typeof CreateShareBodySchema>;

/** The query of `GET /v1/shares/preview`. */
export const SharePreviewQuerySchema = z
  .object({ type: ShareTypeSchema, key: ShareKeySchema })
  .meta({ id: 'SharePreviewQuery' });
export type SharePreviewQuery = z.infer<typeof SharePreviewQuerySchema>;

/** The answer of `GET /v1/shares/preview`: the card as followers will see it. */
export const SharePreviewSchema = z
  .object({
    /**
     * Null with `not_recorded`, and with `not_shareable` where the figure has no day. An office out of
     * use is sent with its card, which says so.
     */
    shared: SharedThingSchema.nullable(),
    /**
     * Why it cannot be shared now. `under_review`: the fact is being checked. `not_recorded`: the vote
     * is worked out from a result. `not_shareable`: an ended or a retired office, or a figure with no
     * day it runs through. Null when it can be.
     */
    refusal: z.enum(['under_review', 'not_recorded', 'not_shareable']).nullable(),
    /** The viewer's earlier share of the same thing; null for a visitor. */
    earlier: z
      .object({
        postId: z.uuid(),
        createdAt: InstantSchema,
        note: z.string().nullable(),
        /** False within 7 days: the sheet leads to it. True later: a new share replaces it. */
        replaceable: z.boolean(),
      })
      .nullable(),
    /** False while sharing is switched off: the sheet offers no button to share to followers. */
    open: z.boolean(),
  })
  .meta({ id: 'SharePreview' });
export type SharePreview = z.infer<typeof SharePreviewSchema>;
