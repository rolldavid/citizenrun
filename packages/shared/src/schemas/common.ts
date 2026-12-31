import { z } from 'zod';
import {
  ConfidenceSchema,
  DERIVED_RULES,
  IsoDateSchema,
  STATED_BY,
} from '../bundle/value-shapes.ts';
import type { DerivedRule } from '../bundle/common.ts';
import { SOURCE_URL_MAX } from '../policy/links.ts'; // L-links
import { ERROR_STATUSES, FIELD_CODES } from '../errors.ts';
import type { ErrorCode } from '../errors.ts';
import { CHECK_CADENCES } from '../freshness/check-cadences.ts';
import type { CheckCadence } from '../freshness/check-cadences.ts';

/** One field-level code of an `invalid_request` error (ErrorEnvelope). */
export const FieldCodeSchema = z.enum(FIELD_CODES);

const ERROR_CODE_LIST = Object.keys(ERROR_STATUSES) as [ErrorCode, ...ErrorCode[]]; // Object.keys loses the key type; ERROR_STATUSES is a non-empty `as const` object

/** A code of the error-code registry (L-error-registry). */
export const ErrorCodeSchema = z.enum(ERROR_CODE_LIST);

/** The body of every non-2xx `/v1` response (ErrorEnvelope). */
export const ErrorEnvelopeSchema = z
  .object({
    error: z.object({
      code: ErrorCodeSchema,
      message: z.string().max(200),
      fields: z.record(z.string().max(200), FieldCodeSchema),
      /** Beside `copy_moved` and `copy_missing`: how the sealed copy of private chats stands. */
      copy: z
        .object({
          version: z.int(),
          highest: z.int(),
          isDue: z.boolean(),
          revisions: z.object({ front: z.int().nullable(), highest: z.int().nullable() }),
        })
        .optional(),
    }),
  })
  .meta({ id: 'ErrorEnvelope' });

export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

/** A page of a list (`Page<T>`); `nextCursor` is null at the end and for a list that is never paged. */
export function pageSchema<T extends z.ZodType>(item: T, id: string) {
  return z
    .object({ items: z.array(item), nextCursor: z.string().max(512).nullable() })
    .meta({ id });
}

export type Page<T> = { items: T[]; nextCursor: string | null };

/** An instant on the wire: ISO 8601 UTC with milliseconds and `Z`, as `toISOString()` writes it (L-wire-format). */
export const InstantSchema = z.iso.datetime({ precision: 3 });

/** A smaller rendition of a media object: its bucket key, signed URL and pixel size (Media, L-media-url). */
export const MediaVariantSchema = z
  .object({
    key: z.string(),
    url: z.string(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
  })
  .meta({ id: 'MediaVariant' });

export type MediaVariant = z.infer<typeof MediaVariantSchema>;

/** A photo or video as every response sends it, with signed URLs (Media, L-media-url, D-471). */
export const MediaSchema = z
  .object({
    kind: z.enum(['image', 'video']),
    key: z.string(),
    url: z.string(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    blurhash: z.string().nullable(),
    thumb: MediaVariantSchema.nullable(),
    poster: MediaVariantSchema.nullable(),
    durationMs: z.number().int().nullable(),
  })
  .meta({ id: 'Media' });

export type Media = z.infer<typeof MediaSchema>;

const ConfidenceComponent = ConfidenceSchema.meta({ id: 'Confidence' });

/** How sure a sourced value is: `low` is a template default or an estimate (D-073). */
export type Confidence = z.infer<typeof ConfidenceSchema>;

/** The proof of one act-on value as the API sends it, inside an entity's `fieldMeta` (D-439). */
export type FieldMeta = {
  sourceUrl: string | null;
  quote: string | null;
  confidence: Confidence;
  checkedAt: string;
  ruleCitation: string | null;
  /** The UTC date of checkedAt, `YYYY-MM-DD` (D-943 item 3). */
  asOf: string;
  /** Past its family's freshness target at read time (PIPE-freshness, D-945); never stored. */
  stale: boolean;
  /** The second distinct source that agreed (D-944). */
  secondSourceUrl: string | null;
  /** The values of other sources that disagree, as text (D-944); null when none does. */
  conflict: FieldMetaConflict[] | null;
  /** The value was worked out by a stated rule from `inputCount` sourced rows (D-942 O-A); absent when it was not. */
  derived?: FieldMetaDerived | undefined;
  /** The value has a source, whose address is not sent because it holds personal data (D-084); absent otherwise. */
  sourceWithheld?: true | undefined;
  /**
   * How often the source is checked (PIPE-freshness): only for a source on that rhythm whose last check
   * is inside it, never with `stale` or beside a second source; absent otherwise.
   */
  cadence?: CheckCadence | undefined;
};

/** How a derived value was worked out: its rule and how many sourced rows it read (D-942 O-A). */
export type FieldMetaDerived = { rule: DerivedRule; inputCount: number };

/** One disagreeing source of a value (D-944). */
export type FieldMetaConflict = {
  value: string;
  sourceUrl: string | null;
  checkedAt: string;
  /** As FieldMeta's. */
  sourceWithheld?: true | undefined;
};

const HttpsSourceUrlSchema = z
  .string()
  .max(SOURCE_URL_MAX)
  .regex(/^https:\/\//);

/**
 * `FieldMeta` on the wire: `sourceUrl` and `quote` may be null only at `low` confidence (D-439), and
 * `sourceUrl` also where the source's address is withheld.
 */
export const FieldMetaSchema: z.ZodType<FieldMeta> = z
  .object({
    sourceUrl: HttpsSourceUrlSchema.nullable(),
    quote: z.string().max(2000).nullable(),
    confidence: ConfidenceComponent,
    checkedAt: InstantSchema,
    ruleCitation: z.string().max(500).nullable(),
    asOf: IsoDateSchema,
    stale: z.boolean(),
    secondSourceUrl: HttpsSourceUrlSchema.nullable(),
    conflict: z
      .array(
        z.object({
          value: z.string().max(500),
          sourceUrl: HttpsSourceUrlSchema.nullable(),
          checkedAt: InstantSchema,
          sourceWithheld: z.literal(true).optional(),
        }),
      )
      .max(5)
      .nullable(),
    derived: z
      .object({
        rule: z.enum(DERIVED_RULES),
        inputCount: z.int().min(1).max(10),
      })
      .optional(),
    sourceWithheld: z.literal(true).optional(),
    cadence: z.enum(CHECK_CADENCES).optional(),
  })
  .superRefine((meta, ctx) => {
    if (meta.confidence === 'low') {
      return;
    }
    for (const key of ['sourceUrl', 'quote'] as const) {
      if (meta[key] === null && !(key === 'sourceUrl' && meta.sourceWithheld === true)) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          params: { code: 'not_allowed' },
          message: 'High and medium confidence need a source and a quote.',
        });
      }
    }
  })
  .meta({ id: 'FieldMeta' });

/** A year, a month or a day: `2025`, `2025-10` or `2025-10-20`. */
export const PartDayTextSchema = z.string().regex(/^\d{4}(-\d{2}){0,2}$/);

/**
 * Where a holder's name was read (D-1140): the page, the day, how sure it is, and whether it was
 * worked out or is disputed. It has no quote, and no key says that one is stored: a quote can hold
 * the text of the page round the name. Of another source nothing is sent but that it differs.
 */
export const NameProofSchema = z.object({
  sourceUrl: HttpsSourceUrlSchema.nullable(),
  confidence: ConfidenceComponent,
  checkedAt: InstantSchema,
  /** Past the target of the holders at read time (PIPE-freshness, D-945); never stored. */
  stale: z.boolean(),
  /** The rule that worked the name out, such as from an election result; null where a page names the holder. */
  derivedRule: z.enum(DERIVED_RULES).nullable(),
  /** As FieldMeta's: there is a page, and its address is not sent. */
  sourceWithheld: z.boolean(),
  /** Another source names somebody else. */
  disputed: z.boolean(),
  /** As FieldMeta's; null where that has none. */
  cadence: z.enum(CHECK_CADENCES).nullable(),
  /** The day of the list the name stands on, as exactly as it is stated: a year, a month or a day; null when it is not known. */
  statedOn: PartDayTextSchema.nullable(),
  /** What says that day: the list, or the file it is in, which can only be younger; null without it. */
  statedBy: z.enum(STATED_BY).nullable(),
});

export type NameProof = z.infer<typeof NameProofSchema>;

/** The wire `fieldMeta` map, keyed by the camelCase field name; a null value has no entry (D-439). */
export const FieldMetaWireMapSchema = z
  .record(z.string(), FieldMetaSchema)
  .meta({ id: 'FieldMetaMap' });

export type FieldMetaWireMap = Record<string, FieldMeta>;

/** One value with its proof, as a view-model hands it to a component (D-439). */
export type Sourced<T> = { value: T | null; meta: FieldMeta | null };

/** The wire form of one sourced value, for a response whose contract says so. */
export function sourcedSchema<S extends z.ZodType>(value: S): z.ZodType<Sourced<z.infer<S>>> {
  // `.required()` states what zod cannot infer for a generic value schema: both keys are always sent.
  return z.object({ value: value.nullable(), meta: FieldMetaSchema.nullable() }).required();
}
