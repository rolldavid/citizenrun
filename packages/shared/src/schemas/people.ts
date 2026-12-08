import { z } from 'zod';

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
