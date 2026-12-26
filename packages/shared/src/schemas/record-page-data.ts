import { z } from 'zod';
import { CommitteeDetailSchema, MoneyMethodSchema, PersonMoneySchema } from './funding.ts';
import {
  CorrectionsPageSchema,
  ExecutiveActionRowPageSchema,
  MeasureDetailSchema,
  PersonRecordSchema,
  PersonVoteRowPageSchema,
  RecordVoteRowPageSchema,
  RubricSchema,
} from './record.ts';

// Read by the API alone, so it stands apart from web.ts: the app's first load carries
// PublicPageDataSchema, and must not carry the record and funding schemas with it (D-448).

/**
 * The JSON in `#os-page-data` of a record page (E-RWEB-01 to E-RWEB-09, D-949): the exact
 * logged-out body of the `/v1` read the screen makes, under the switches, holds and overrides in
 * force. These are the record-page members of the public pages' data union.
 */
export const RecordPageDataSchema = z
  .discriminatedUnion('route', [
    z.object({
      v: z.literal(1),
      route: z.literal('person_funding'),
      params: z.object({ slug: z.string() }),
      mode: z.literal('placeholder'),
      data: PersonMoneySchema,
    }),
    z.object({
      v: z.literal(1),
      route: z.literal('committee'),
      params: z.object({ fecId: z.string() }),
      mode: z.literal('placeholder'),
      data: CommitteeDetailSchema,
    }),
    z.object({
      v: z.literal(1),
      route: z.literal('how_we_count'),
      params: z.object({}),
      mode: z.literal('placeholder'),
      // Each part is null while its switch is off (E-RWEB-03).
      data: z.object({ money: MoneyMethodSchema.nullable(), rubric: RubricSchema.nullable() }),
    }),
    z.object({
      v: z.literal(1),
      route: z.literal('corrections'),
      params: z.object({}),
      mode: z.literal('placeholder'),
      data: CorrectionsPageSchema,
    }),
    z.object({
      v: z.literal(1),
      route: z.literal('person_record'),
      params: z.object({ slug: z.string() }),
      mode: z.literal('placeholder'),
      data: PersonRecordSchema,
    }),
    z.object({
      v: z.literal(1),
      route: z.literal('person_record_issue'),
      params: z.object({ slug: z.string(), issueId: z.string() }),
      mode: z.literal('placeholder'),
      data: RecordVoteRowPageSchema,
    }),
    // E-RWEB-09: the first page of E-REC-16.
    z.object({
      v: z.literal(1),
      route: z.literal('person_record_votes'),
      params: z.object({ slug: z.string() }),
      mode: z.literal('placeholder'),
      data: PersonVoteRowPageSchema,
    }),
    // E-RWEB-08: the first page of E-REC-12.
    z.object({
      v: z.literal(1),
      route: z.literal('person_record_actions'),
      params: z.object({ slug: z.string() }),
      mode: z.literal('placeholder'),
      data: ExecutiveActionRowPageSchema,
    }),
    z.object({
      v: z.literal(1),
      route: z.literal('measure'),
      params: z.object({ slug: z.string() }),
      mode: z.literal('placeholder'),
      data: MeasureDetailSchema,
    }),
  ])
  .meta({ id: 'RecordPageData' });

export type RecordPageData = z.infer<typeof RecordPageDataSchema>;
