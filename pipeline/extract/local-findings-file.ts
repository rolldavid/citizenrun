// The local model's findings file `extract/findings/<text_sha256>/L.json` (PIPE-local-second-pass,
// D-287): a findings file without a batch, carrying the model name and its quantisation.
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { FindingsFileSchema } from './findings-file.ts';

export const LocalFindingsFileSchema = FindingsFileSchema.omit({
  pass: true,
  batch_id: true,
  custom_id: true,
}).extend({
  pass: z.literal('L'),
  /** The response's `model` field, only when it differs from `model`. */
  served_model: z.string().min(1).max(100).optional(),
  /** Null when the server did not say. */
  quantisation: z.string().min(1).max(40).nullable(),
});
export type LocalFindingsFile = z.infer<typeof LocalFindingsFileSchema>;

const LOCAL_PASS = 'L';

/** Validates, then writes the file under its text; a repeated write replaces it. */
export async function writeLocalFindings(
  bucket: DataBucket,
  file: LocalFindingsFile,
): Promise<void> {
  await bucket.putJson(
    bucketKeys.findings(file.text_sha256, LOCAL_PASS),
    file,
    LocalFindingsFileSchema,
  );
}

/** The file, or null when absent; a file that fails the schema throws BucketJsonError with its key. */
export async function readLocalFindings(
  bucket: DataBucket,
  textSha256: string,
): Promise<LocalFindingsFile | null> {
  return bucket.getJson(bucketKeys.findings(textSha256, LOCAL_PASS), LocalFindingsFileSchema);
}
