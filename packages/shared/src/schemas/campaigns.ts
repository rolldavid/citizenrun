import { z } from 'zod';
import { LevelSchema } from '../bundle/value-shapes.ts';
import { InstantSchema, MediaSchema, pageSchema } from './common.ts';
import { FollowChatSchema } from './discussions.ts';

// The offices and people a person follows, as the Campaigns page lists them (D-1175). The list is its
// owner's alone. The search text travels in a body: it may stand in no address and no log.

export const CAMPAIGNS_PAGE_DEFAULT = 25;
export const CAMPAIGNS_PAGE_MAX = 50;
export const CAMPAIGNS_SEARCH_MAX = 100;
export const CAMPAIGNS_QUERY_BODY_MAX_BYTES = 4096;

export const CampaignsFilterSchema = z
  .enum(['all', 'offices', 'people'])
  .meta({ id: 'CampaignsFilter' });

export type CampaignsFilter = z.infer<typeof CampaignsFilterSchema>;

export const CampaignsOrderSchema = z
  .enum(['recent', 'name', 'offices_first', 'people_first'])
  .meta({ id: 'CampaignsOrder' });

export type CampaignsOrder = z.infer<typeof CampaignsOrderSchema>;

/** The body of `POST /v1/me/campaigns/query`. */
export const QueryCampaignsBodySchema = z
  .strictObject({
    q: z.string().trim().min(1).max(CAMPAIGNS_SEARCH_MAX).optional(),
    filter: CampaignsFilterSchema.default('all'),
    order: CampaignsOrderSchema.default('recent'),
    cursor: z.string().max(512).optional(),
    limit: z.number().int().min(1).max(CAMPAIGNS_PAGE_MAX).default(CAMPAIGNS_PAGE_DEFAULT),
  })
  .meta({ id: 'QueryCampaignsBody' });

export type QueryCampaignsBody = z.infer<typeof QueryCampaignsBodySchema>;

/**
 * The office a person's row speaks of. No name of its own in the API document: used once with null and
 * once without, a named shape would allow null in both places.
 */
export const CampaignOfficeRefSchema = z.object({
  slug: z.string(),
  title: z.string(),
  placeName: z.string(),
  state: z.string(),
});

export type CampaignOfficeRef = z.infer<typeof CampaignOfficeRefSchema>;

/** A followed office. */
export const CampaignOfficeSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
    officeTypeId: z.string(),
    level: LevelSchema,
    state: z.string(),
    placeName: z.string(),
    /** The district's own name; null where it says no more than the place. */
    districtName: z.string().nullable(),
    seats: z.number().int(),
    /** False when the number of seats is not known: `seats` then says nothing. */
    seatsKnown: z.boolean(),
    /** The holder of an office known to have one seat; null with several seats, and when nobody is known. */
    holder: z.object({ name: z.string() }).nullable(),
    /** How many holders are known, of an office with several seats or an unknown number; else null. */
    holders: z.number().int().min(1).nullable(),
    /** Only where a source says so. */
    vacant: z.boolean(),
    /** The office's government ended. */
    ended: z.boolean(),
  })
  .meta({ id: 'CampaignOffice' });

export type CampaignOffice = z.infer<typeof CampaignOfficeSchema>;

/** A followed person from the public record. */
export const CampaignPersonSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    photo: MediaSchema.nullable(),
    /**
     * What `office` is to the person: held now, won and not yet held, run for now, held before, or run
     * for before. Null when it is not known whether they still hold it, and without an office.
     */
    status: z.enum(['holds', 'elected', 'runs', 'held', 'ran']).nullable(),
    office: CampaignOfficeRefSchema.nullable(),
    /** Another office the person was elected to or runs for while holding `office`. */
    also: z
      .object({ status: z.enum(['elected', 'runs']), office: CampaignOfficeRefSchema })
      .nullable(),
  })
  .meta({ id: 'CampaignPerson' });

export type CampaignPerson = z.infer<typeof CampaignPersonSchema>;

/** The viewer's own state in the row's discussion; missing where it could not be read. */
const ChatSchema = FollowChatSchema.optional();

export const CampaignItemSchema = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('office'),
      followedAt: InstantSchema,
      office: CampaignOfficeSchema,
      chat: ChatSchema,
    }),
    z.object({
      kind: z.literal('person'),
      followedAt: InstantSchema,
      person: CampaignPersonSchema,
      chat: ChatSchema,
    }),
  ])
  .meta({ id: 'CampaignItem' });

export type CampaignItem = z.infer<typeof CampaignItemSchema>;

/** The answer of `POST /v1/me/campaigns/query`. */
export const CampaignsPageSchema = pageSchema(CampaignItemSchema, 'CampaignItemPage')
  .extend({
    /** False: the person follows no office and no person at all. */
    hasFollows: z.boolean(),
    /** How many follows can no longer be shown. A number and nothing else; null after the first page. */
    unavailable: z.number().int().min(0).nullable(),
  })
  .meta({ id: 'CampaignsPage' });

export type CampaignsPage = z.infer<typeof CampaignsPageSchema>;

/** The answer of `POST /v1/me/campaigns/clear-unavailable`. */
export const ClearUnavailableCampaignsResponseSchema = z
  .object({ cleared: z.number().int().min(0) })
  .meta({ id: 'ClearUnavailableCampaignsResponse' });

export type ClearUnavailableCampaignsResponse = z.infer<
  typeof ClearUnavailableCampaignsResponseSchema
>;
