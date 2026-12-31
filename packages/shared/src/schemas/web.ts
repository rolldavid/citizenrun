import { z } from 'zod';
import { ElectionKindSchema, IsoDateSchema } from '../bundle/value-shapes.ts';
import { PAGE_DESCRIPTION_MAX } from '../constants/form-choices.ts';
import { OfficeDetailSchema, OfficeSummarySchema, PersonDetailSchema } from './civic.ts';
import type { OFFICE_USER_CONTENT_KEYS, PERSON_USER_CONTENT_KEYS } from './civic.ts';
import { FieldMetaSchema } from './common.ts';
import { ExploreItemPageSchema, LandingOpenSchema } from './explore.ts';
import { PostViewSchema } from './posts.ts';
import { IssueSchema } from './reference.ts';
import { UserProfileSchema } from './user-profile.ts';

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

export { PAGE_DESCRIPTION_MAX };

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
  .strict();

export type PublicPageMeta = z.infer<typeof PublicPageMetaSchema>;

// The keys a public office or candidate page leaves out of its data block (INV-56, INV-60). The
// `satisfies` fails the typecheck when a user-content key list changes and the mask does not.
const OFFICE_PUBLIC_OMIT = {
  declaredRunners: true,
} as const satisfies Record<(typeof OFFICE_USER_CONTENT_KEYS)[number], true>;

const PERSON_PUBLIC_OMIT = { claimedBy: true } as const satisfies Record<
  (typeof PERSON_USER_CONTENT_KEYS)[number],
  true
>;

/** The logged-out office of a public office page, without the keys that hold user content. */
export const OfficeDetailPublicSchema = OfficeDetailSchema.omit(OFFICE_PUBLIC_OMIT);

export type OfficeDetailPublic = z.infer<typeof OfficeDetailPublicSchema>;

/** The logged-out person of a public candidate page, without the keys that hold user content. */
export const PersonDetailPublicSchema = PersonDetailSchema.omit(PERSON_PUBLIC_OMIT);

export type PersonDetailPublic = z.infer<typeof PersonDetailPublicSchema>;

/**
 * The JSON in `#os-page-data` of the four public pages, the landing page and Explore (L-public-page-data):
 * office and candidate pages carry the logged-out body as placeholder data, user and post pages the
 * viewer's own body as initial data, the landing page its one office and what is open, Explore the first page of a
 * visitor's list.
 */
export const PublicPageDataSchema = z.discriminatedUnion('route', [
  z.object({
    v: z.literal(1),
    route: z.literal('office'),
    params: z.object({ slug: z.string() }),
    mode: z.literal('placeholder'),
    data: OfficeDetailPublicSchema,
  }),
  z.object({
    v: z.literal(1),
    route: z.literal('person'),
    params: z.object({ slug: z.string() }),
    mode: z.literal('placeholder'),
    data: PersonDetailPublicSchema,
    /** What the office of the seat they hold adds to the page's top, until the app has that office. */
    seat: z
      .object({
        slug: z.string(),
        partisan: z.boolean().nullable(),
        nextElection: z.object({ id: z.uuid(), electionDate: IsoDateSchema }).nullable(),
        nextElectionDetail: z
          .object({ id: z.uuid(), electionDateMeta: FieldMetaSchema.nullable() })
          .nullable(),
        /** The next vote of that office; `isTheirs` null where nothing says whose seat is in it. */
        nextVote: z
          .object({
            electionDate: IsoDateSchema,
            electionDateMeta: FieldMetaSchema.nullable(),
            kind: ElectionKindSchema,
            isTheirs: z.boolean().nullable(),
          })
          .nullable()
          .optional(),
      })
      .nullable()
      .optional(),
    /** The office whose place the page shows, and what that place is called. */
    place: z.object({ slug: z.string(), name: z.string() }).nullable().optional(),
  }),
  z.object({
    v: z.literal(1),
    route: z.literal('user'),
    params: z.object({ handle: z.string() }),
    mode: z.literal('initial'),
    data: UserProfileSchema,
  }),
  z.object({
    v: z.literal(1),
    route: z.literal('post'),
    params: z.object({ id: z.string() }),
    mode: z.literal('initial'),
    data: PostViewSchema,
  }),
  z.object({
    v: z.literal(1),
    route: z.literal('landing'),
    params: z.object({}).strict(),
    mode: z.literal('initial'),
    data: z.object({ offices: z.array(OfficeSummarySchema), open: LandingOpenSchema }).strict(),
  }),
  z.object({
    v: z.literal(1),
    route: z.literal('explore'),
    params: z.object({}).strict(),
    mode: z.literal('initial'),
    data: ExploreItemPageSchema,
    /** The topics as E-REF-01 answers them. */
    issues: z.array(IssueSchema),
    /** On the list of a person with a session: `listOwnerMark` of the account it was written for. */
    owner: z.string().optional(),
  }),
]);

export type PublicPageData = z.infer<typeof PublicPageDataSchema>;
