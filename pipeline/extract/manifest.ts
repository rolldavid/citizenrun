// The batch manifests (PIPE-ai-runner, D-284): the page manifest of the extraction flow and the label
// manifest of PIPE-ai-label. Collect routes each batch by its manifest's `purpose`.
import {
  EXTRACT_PROMPT_VERSION,
  EXTRACT_PROMPT_VERSIONS,
  LABEL_PROMPT_VERSIONS,
  SCREEN_PROMPT_VERSION,
  SECOND_PASS_PROMPT_VERSION,
  TEXT_BASES_AI,
} from '@citizenrun/ai';
import { EXECUTIVE_DOCUMENT_KINDS, IsoInstantSchema } from '@citizenrun/shared';
import { parseExecutiveActionKey } from '@citizenrun/shared/record';
import { z } from 'zod';
import { LABEL_KINDS, LabelQueueEntrySchema, Sha256 } from '../records/label-queue-entry.ts';
import { QueueEntrySchema, QueueRefSchema } from './queue.ts';

const PageCustomIdSchema = z.string().regex(/^[0-9a-f]{40}[AB]$/);
const RunIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,60}$/);
export const BatchIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);

export const PageManifestItemSchema = z.strictObject({
  custom_id: PageCustomIdSchema,
  text_sha256: QueueEntrySchema.shape.text_sha256,
  pass: QueueEntrySchema.shape.pass,
  refs: z.array(QueueRefSchema),
  fields: QueueEntrySchema.shape.fields,
  entry: QueueEntrySchema,
  reserved_micro_usd: z.int().min(0),
  // Pass A: the instruction block its request carried, which collect records on the findings file;
  // absent in a manifest written before prompt versions followed the page kind (`extract-v1`).
  prompt_version: z.enum(EXTRACT_PROMPT_VERSIONS).optional(),
});

export const PageManifestSchema = z.strictObject({
  run_id: RunIdSchema,
  created_at: IsoInstantSchema,
  purpose: z.enum(['extract', 'calibration']),
  model: z.string().min(1).max(100),
  prompt_versions: z.strictObject({
    A: z.literal(EXTRACT_PROMPT_VERSION),
    B: z.literal(SECOND_PASS_PROMPT_VERSION),
  }),
  batch_id: BatchIdSchema.nullable(),
  items: z.array(PageManifestItemSchema).min(1).max(10_000),
});

/**
 * What a label pass reads: a measure version, or an executive document (an executive order's own
 * text), whose findings collect routes to the executive labels.
 */
export const LABEL_SUBJECTS = ['measure_version', 'executive_document'] as const;
export type LabelSubject = (typeof LABEL_SUBJECTS)[number];

/**
 * The subject a label entry or item stands for: an executive document when its version key is the
 * action key of an executive order (`exec:<scope>:executive_order:<ref>`); else a measure version.
 */
export function labelSubjectOf(e: { readonly version_key: string | null }): LabelSubject {
  const kind = e.version_key === null ? undefined : parseExecutiveActionKey(e.version_key)?.kind;
  return kind !== undefined && DOCUMENT_KINDS.includes(kind)
    ? 'executive_document'
    : 'measure_version';
}

const DOCUMENT_KINDS: readonly string[] = EXECUTIVE_DOCUMENT_KINDS;

const LabelManifestItemObject = z.strictObject({
  custom_id: z.string().regex(/^([LS][0-9a-f]{40}[AB]?|[WT][0-9a-f]{40})$/),
  kind: z.enum(LABEL_KINDS),
  text_sha256: Sha256,
  version_key: z.string().nullable(),
  body: z.string().nullable(),
  items: z.array(z.string()).max(25).nullable(),
  attempt: z.union([z.literal(1), z.literal(2)]),
  // The text basis the request carried, for collect's `title_only` method; null when not known.
  basis: z.enum(TEXT_BASES_AI).nullable().default(null),
  entry: LabelQueueEntrySchema,
  reserved_micro_usd: z.int().min(0),
  // Label kinds: the family id to version map of the rubric block sent; collect copies it into
  // the findings.
  family_versions: z.record(z.string(), z.string()).optional(),
  // What the item labels; absent in a manifest written before executive documents were labelled,
  // read as labelSubjectOf gives it. An executive document's version key is its action key.
  subject: z.enum(LABEL_SUBJECTS).optional(),
});

export const LabelManifestItemSchema = LabelManifestItemObject.refine(
  (item) =>
    item.subject === undefined ||
    (item.subject === labelSubjectOf(item) &&
      (item.subject === 'measure_version' || item.kind === 'label_a' || item.kind === 'label_b')),
  {
    message: 'an executive document is a label pass whose version key is its action key',
    path: ['subject'],
  },
);

/** An item's subject: its own field, else the one its version key gives (`measure_version` by default). */
export function labelItemSubject(
  item: Pick<LabelManifestItem, 'subject' | 'version_key'>,
): LabelSubject {
  return item.subject ?? labelSubjectOf(item);
}

export const LabelManifestSchema = z.strictObject({
  run_id: z.string(),
  created_at: IsoInstantSchema,
  purpose: z.literal('labels'),
  model: z.string(),
  prompt_versions: z.strictObject({
    // A batch asked under an earlier label version is still read: collect and the spike's report
    // read ended batches, and the version is recorded on every findings file.
    label: z.enum(LABEL_PROMPT_VERSIONS),
    screen: z.literal(SCREEN_PROMPT_VERSION),
  }),
  cache: z.boolean(),
  vocabulary: z.strictObject({
    issues: z.array(z.string()),
    families: z.array(z.string()),
    countries: z.array(z.string()),
    rubric_versions: z.record(z.string(), z.string()),
  }),
  batch_id: z.string().nullable(),
  items: z.array(LabelManifestItemSchema).min(1),
});

export const ManifestSchema = z.union([PageManifestSchema, LabelManifestSchema]);

export type PageManifestItem = z.infer<typeof PageManifestItemSchema>;
export type PageManifest = z.infer<typeof PageManifestSchema>;
export type LabelManifestItem = z.infer<typeof LabelManifestItemSchema>;
export type LabelManifest = z.infer<typeof LabelManifestSchema>;
export type Manifest = z.infer<typeof ManifestSchema>;
