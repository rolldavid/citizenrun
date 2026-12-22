import { z } from 'zod';
import { CommitteeDetailSchema, MoneyMethodSchema, PersonMoneySchema } from './funding.ts';
import {
  CorrectionsPageSchema,
  ExecutiveActionRowPageSchema,
  MeasureDetailSchema,
  PersonRecordSchema,
  RecordVoteRowPageSchema,
  RubricSchema,
} from './record.ts';

/** The liveness answer of `GET /healthz` (E-WEB-01). */
export const HealthzResponseSchema = z
  .object({ status: z.literal('ok') })
  .meta({ id: 'HealthzResponse' });

export type HealthzResponse = z.infer<typeof HealthzResponseSchema>;

/**
 * The readiness answer of `GET /readyz` (E-WEB-02, D-145): the database check decides the status;
 * the worker's heartbeat freshness is reported in the body only.
 */
export const ReadyzResponseSchema = z
  .object({ db: z.enum(['ok', 'down']), worker: z.enum(['ok', 'stale', 'unknown']) })
  .meta({ id: 'ReadyzResponse' });

export type ReadyzResponse = z.infer<typeof ReadyzResponseSchema>;

/** The longest description a page's head carries (L-public-page-meta). */
export const PAGE_DESCRIPTION_MAX = 200;

/** The head of a page the server fills (L-public-page-meta). */
export const PublicPageMetaSchema = z
  .object({
    title: z.string(),
    description: z.string().max(PAGE_DESCRIPTION_MAX),
    canonicalUrl: z.url(),
    robots: z.enum(['index', 'noindex']),
    ogType: z.enum(['website', 'profile', 'article']),
    image: z
      .object({
        url: z.url(),
        width: z.literal(1200),
        height: z.literal(630),
        alt: z.string(),
      })
      .nullable(),
    twitterCard: z.enum(['summary_large_image', 'summary']),
    appleItunesApp: z.string().nullable(),
    locale: z.literal('en_US'),
  })
  .meta({ id: 'PublicPageMeta' });

export type PublicPageMeta = z.infer<typeof PublicPageMetaSchema>;

/**
 * The JSON in `#os-page-data` of a record page (E-RWEB-01 to E-RWEB-08, D-949): the exact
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
