import { z } from 'zod';
import { LIMITS } from '../policy/limits.ts';
import { EmailAddressSchema } from './auth.ts';
import { FollowChatSchema } from './discussions.ts';

// The request schemas of the `people` area.

/** The path of `GET /v1/people/:idOrSlug` (E-PPL-01): a uuid or a slug (L-person-resolve). */
export const GetPersonParamsSchema = z
  .object({ idOrSlug: z.string().min(1).max(200) })
  .meta({ id: 'GetPersonParams' });

export type GetPersonParams = z.infer<typeof GetPersonParamsSchema>;

/** The path of `GET /v1/people/:id/posts` (E-PPL-02). */
export const ListPersonPostsParamsSchema = z
  .object({ id: z.uuid() })
  .meta({ id: 'ListPersonPostsParams' });

export type ListPersonPostsParams = z.infer<typeof ListPersonPostsParamsSchema>;

/** The query of E-PPL-02: posts that tag the person, the claimed owner's own posts, or both. */
export const ListPersonPostsQuerySchema = z
  .object({
    kind: z.enum(['all', 'tagged', 'own']).default('all'),
    cursor: z.string().min(1).max(1024).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .meta({ id: 'ListPersonPostsQuery' });

export type ListPersonPostsQuery = z.infer<typeof ListPersonPostsQuerySchema>;

// The person routes of candidates: follow, claim, links and the owner's photo (E-PPL-03 to E-PPL-07).
const PersonIdParams = { id: z.uuid() };

// A link as sent; whether it is a safe https link is parseSafeUrl's check in the service (L-links).
const LINK_INPUT_MAX = 2048;
const LinkInputSchema = z.string().min(1).max(LINK_INPUT_MAX);

// The form of a claim code: two groups of four, with no 0, 1, I or O (D-798).
const CLAIM_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

/** The path of `POST /v1/people/:id/follow` (E-PPL-03). */
export const FollowPersonParamsSchema = z.object(PersonIdParams).meta({ id: 'FollowPersonParams' });

export type FollowPersonParams = z.infer<typeof FollowPersonParamsSchema>;

/** The path of `DELETE /v1/people/:id/follow` (E-PPL-04). */
export const UnfollowPersonParamsSchema = z
  .object(PersonIdParams)
  .meta({ id: 'UnfollowPersonParams' });

export type UnfollowPersonParams = z.infer<typeof UnfollowPersonParamsSchema>;

/** The path of `POST /v1/people/:id/claims` (E-PPL-05). */
export const ClaimPersonParamsSchema = z.object(PersonIdParams).meta({ id: 'ClaimPersonParams' });

export type ClaimPersonParams = z.infer<typeof ClaimPersonParamsSchema>;

/** The path of `PATCH /v1/people/:id/links` (E-PPL-06). */
export const UpdatePersonLinksParamsSchema = z
  .object(PersonIdParams)
  .meta({ id: 'UpdatePersonLinksParams' });

export type UpdatePersonLinksParams = z.infer<typeof UpdatePersonLinksParamsSchema>;

/** The path of `PUT /v1/people/:id/photo` (E-PPL-07). */
export const SetPersonPhotoParamsSchema = z
  .object(PersonIdParams)
  .meta({ id: 'SetPersonPhotoParams' });

export type SetPersonPhotoParams = z.infer<typeof SetPersonPhotoParamsSchema>;

/** The answer of E-PPL-03. `chat` is the viewer's own state in the person's discussion, if known. */
export const FollowPersonResponseSchema = z
  .object({ following: z.literal(true), chat: FollowChatSchema.optional() })
  .meta({ id: 'FollowPersonResponse' });

export type FollowPersonResponse = z.infer<typeof FollowPersonResponseSchema>;

/** The answer of E-PPL-04. `chat` as after a follow: an unfollow leaves the chat as it is. */
export const UnfollowPersonResponseSchema = z
  .object({ following: z.literal(false), chat: FollowChatSchema.optional() })
  .meta({ id: 'UnfollowPersonResponse' });

export type UnfollowPersonResponse = z.infer<typeof UnfollowPersonResponseSchema>;

/**
 * The body of E-PPL-05 (D-798): the campaign website, the address at its domain the claimant will
 * write from (E-AUTH-01's email rule: trimmed and lower-cased) and an optional note, trimmed; an
 * absent note means null.
 */
export const ClaimPersonBodySchema = z
  .object({
    website: LinkInputSchema,
    senderEmail: EmailAddressSchema,
    evidence: z.string().trim().min(1).max(LIMITS.claimEvidenceChars).nullable().optional(),
  })
  .meta({ id: 'ClaimPersonBody' });

export type ClaimPersonBody = z.infer<typeof ClaimPersonBodySchema>;

/** The answer of E-PPL-05: the pending claim, its code and the address to email it to (D-798). */
export const ClaimPersonResponseSchema = z
  .object({
    id: z.uuid(),
    status: z.literal('pending'),
    code: z.string().regex(CLAIM_CODE_PATTERN),
    sendTo: z.string(),
  })
  .meta({ id: 'ClaimPersonResponse' });

export type ClaimPersonResponse = z.infer<typeof ClaimPersonResponseSchema>;

/** The body of E-PPL-06: at least one key; null clears a link, an omitted key keeps it. */
export const UpdatePersonLinksBodySchema = z
  .object({
    website: LinkInputSchema.nullable().optional(),
    donateUrl: LinkInputSchema.nullable().optional(),
    volunteerUrl: LinkInputSchema.nullable().optional(),
  })
  .superRefine((body, ctx) => {
    if (Object.values(body).every((value) => value === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [],
        params: { code: 'required' },
        message: 'At least one key is required.',
      });
    }
  })
  .meta({ id: 'UpdatePersonLinksBody' });

export type UpdatePersonLinksBody = z.infer<typeof UpdatePersonLinksBodySchema>;

/** The body of E-PPL-07: the key of the viewer's `person_photo` upload ticket (L-object-keys). */
export const SetPersonPhotoBodySchema = z
  .object({
    uploadKey: z.string().regex(/^incoming\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/),
  })
  .meta({ id: 'SetPersonPhotoBody' });

export type SetPersonPhotoBody = z.infer<typeof SetPersonPhotoBodySchema>;
