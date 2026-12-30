import { z } from 'zod';
import { pageSchema } from './common.ts';
import { UserSummarySchema } from './users.ts';

// The shapes of the help area: "I'll help" offers and the Supporters list.

export const HELP_OFFERS_PAGE_DEFAULT = 50; // E-HELP-03

/** One help offer as its viewer sees it: the other party, when it was made, and the pair's conversation. */
export const HelpOfferViewSchema = z
  .object({
    user: UserSummarySchema,
    offeredAt: z.iso.datetime(),
    conversationId: z.uuid().nullable(),
  })
  .meta({ id: 'HelpOfferView' });

export type HelpOfferView = z.infer<typeof HelpOfferViewSchema>;

const CandidateUserParams = { id: z.uuid() };

/** The path of `POST /v1/users/:id/help` (E-HELP-01): the candidate's user id. */
export const OfferHelpParamsSchema = z.object(CandidateUserParams).meta({ id: 'OfferHelpParams' });

export type OfferHelpParams = z.infer<typeof OfferHelpParamsSchema>;

/** The path of `DELETE /v1/users/:id/help` (E-HELP-02): the candidate's user id. */
export const WithdrawHelpParamsSchema = z
  .object(CandidateUserParams)
  .meta({ id: 'WithdrawHelpParams' });

export type WithdrawHelpParams = z.infer<typeof WithdrawHelpParamsSchema>;

/** The answer of E-HELP-01: the offer stands, with the conversation the pair has already, if any. */
export const OfferHelpResponseSchema = z
  .object({ offered: z.literal(true), conversationId: z.uuid().nullable() })
  .meta({ id: 'OfferHelpResponse' });

export type OfferHelpResponse = z.infer<typeof OfferHelpResponseSchema>;

/** The answer of E-HELP-02. */
export const WithdrawHelpResponseSchema = z
  .object({ offered: z.literal(false) })
  .meta({ id: 'WithdrawHelpResponse' });

export type WithdrawHelpResponse = z.infer<typeof WithdrawHelpResponseSchema>;

/** The query of `GET /v1/me/help-offers` (E-HELP-03): offers received by default. */
export const ListHelpOffersQuerySchema = z
  .object({
    direction: z.enum(['received', 'made']).default('received'),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(HELP_OFFERS_PAGE_DEFAULT),
  })
  .meta({ id: 'ListHelpOffersQuery' });

export type ListHelpOffersQuery = z.infer<typeof ListHelpOffersQuerySchema>;

/** A page of help offers (E-HELP-03). */
export const ListHelpOffersResponseSchema = pageSchema(HelpOfferViewSchema, 'HelpOfferViewPage');

export type ListHelpOffersResponse = z.infer<typeof ListHelpOffersResponseSchema>;
