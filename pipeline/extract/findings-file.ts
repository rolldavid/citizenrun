// Findings files `extract/findings/<text_sha256>/<pass>.json` (PIPE-bucket-layout, D-285 rule 2):
// one per text and pass. What goes into `findings` and `dropped` is decided by collect.
import { EXTRACTION_FIELDS } from '@citizenrun/ai';
import { IsoInstantSchema, SafeUrlSchema, StateCodeSchema, text } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { QueueEntrySchema, QueueRefSchema } from './queue.ts';

export const FindingSchema = z.strictObject({
  ref: z.string().regex(/^[oc]\d{1,3}$/),
  field: z.enum(EXTRACTION_FIELDS),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
  quote: text(2000),
  scanned: z.boolean(),
});

export const FindingsFileSchema = z.strictObject({
  text_sha256: QueueEntrySchema.shape.text_sha256,
  pass: QueueEntrySchema.shape.pass,
  url: SafeUrlSchema,
  state: StateCodeSchema,
  jurisdiction_keys: QueueEntrySchema.shape.jurisdiction_keys,
  refs: z.array(QueueRefSchema),
  fields: QueueEntrySchema.shape.fields,
  content: z.enum(['text', 'pdf']),
  batch_id: z.string().min(1).max(100),
  custom_id: z.string().regex(/^[0-9a-f]{40}[AB]$/),
  model: z.string().min(1).max(100),
  prompt_version: z.string().min(1).max(40),
  status: z.enum(['ok', 'no_value', 'truncated', 'invalid']),
  collected_at: IsoInstantSchema,
  findings: z.array(FindingSchema).max(2000),
  dropped: z.record(z.string(), z.int().min(0)),
  attempt: z.int().min(1).max(10).optional(),
});

export type Finding = z.infer<typeof FindingSchema>;
export type FindingsFile = z.infer<typeof FindingsFileSchema>;

/** Validates and writes the file under its text and pass; a repeated write is idempotent. */
export async function writeFindings(bucket: DataBucket, file: FindingsFile): Promise<void> {
  await bucket.putJson(bucketKeys.findings(file.text_sha256, file.pass), file, FindingsFileSchema);
}

/** The file, or null when absent; a file that fails the schema throws BucketJsonError with its key. */
export async function readFindings(
  bucket: DataBucket,
  textSha256: string,
  pass: 'A' | 'B',
): Promise<FindingsFile | null> {
  return bucket.getJson(bucketKeys.findings(textSha256, pass), FindingsFileSchema);
}
