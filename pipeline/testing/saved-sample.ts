// Saved samples for parser tests: a real file under a `__fixtures__/` folder and its sidecar
// `<name>.meta.json` (TEST-pipeline-parsers; D-449). A file cut from a bulk original, or a
// redacted copy (TC-17), adds the original's SHA-256 and the list of transformations. A derived
// file, a summary the pipeline measured rather than a fetched document, has a sidecar of the
// derived kind instead (D-1023).
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { Hex64Schema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';

export const SidecarSchema = z
  .strictObject({
    url: z.url({ protocol: /^https$/ }),
    fetchedAt: IsoInstantSchema,
    sha256: Hex64Schema,
    contentType: z.string().min(1).max(200),
    originalSha256: Hex64Schema.optional(),
    transformations: z.array(z.string().min(1).max(200)).min(1).max(10).optional(),
  })
  .refine(
    (meta) => (meta.originalSha256 === undefined) === (meta.transformations === undefined),
    'originalSha256 and transformations appear together or not at all',
  );
export type Sidecar = z.infer<typeof SidecarSchema>;

/** A committed blank form, named by its SHA-256 under `pipeline/forms/__fixtures__/<st>/` (PIPE-forms). */
const FORM_BLANK = /\/forms\/__fixtures__\/[a-z]{2}\/[0-9a-f]{64}\.pdf$/;

/**
 * The sidecar's path for a saved sample: `<name>.meta.json`. A committed blank form
 * `<sha256>.pdf` keeps its sidecar at `<sha256>.meta.json` (PIPE-forms).
 */
export function sidecarPath(path: string): string {
  if (FORM_BLANK.test(path)) {
    return `${path.slice(0, -'.pdf'.length)}.meta.json`;
  }
  return `${path}.meta.json`;
}

/** A saved sample whose bytes do not hash to its sidecar's `sha256`. */
export class SavedSampleMismatchError extends Error {
  override readonly name = 'SavedSampleMismatchError';
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Reads a saved sample and its sidecar; throws when the sidecar is invalid or the hash differs. */
export async function readSavedSample(path: string): Promise<{ bytes: Uint8Array; meta: Sidecar }> {
  const [bytes, metaText] = await Promise.all([
    readFile(path),
    readFile(sidecarPath(path), 'utf8'),
  ]);
  const meta = SidecarSchema.parse(JSON.parse(metaText));
  const actual = sha256Hex(bytes);
  if (actual !== meta.sha256) {
    throw new SavedSampleMismatchError(`the saved sample ${path} does not match its sidecar`);
  }
  return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), meta };
}

/** A repository-relative path, as a derived sidecar names its inputs and its tool. */
const RepoPathSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^(?:pipeline|data)\/[A-Za-z0-9._/-]+$/)
  .refine((path) => !path.split('/').includes('..'), 'a path does not leave the repository');

/** One input of a derived file: a registered dataset's edition, or a committed fixture. */
const DerivedInputSchema = z.union([
  z.strictObject({
    dataset: z.string().regex(/^[a-z0-9][a-z0-9-]{1,80}$/),
    edition: z.string().min(1).max(40),
  }),
  z.strictObject({ fixture: RepoPathSchema, sha256: Hex64Schema }),
]);

/**
 * The sidecar of a derived file (D-1023): a summary the pipeline measured from datasets and
 * committed fixtures, not a fetched document, so it has no URL or fetch time. It names what it
 * was built from and the commit of the code that measured it.
 */
export const DerivedSidecarSchema = z.strictObject({
  kind: z.literal('derived'),
  sha256: Hex64Schema,
  contentType: z.string().min(1).max(200),
  description: z.string().min(1).max(300),
  inputs: z.array(DerivedInputSchema).min(1).max(20),
  tool: z.strictObject({
    commit: z.string().regex(/^[0-9a-f]{40}$/),
    paths: z.array(RepoPathSchema).min(1).max(10),
  }),
});
export type DerivedSidecar = z.infer<typeof DerivedSidecarSchema>;

/** Reads a derived file and its sidecar; throws when the sidecar is invalid or the hash differs. */
export async function readDerivedSample(
  path: string,
): Promise<{ bytes: Uint8Array; meta: DerivedSidecar }> {
  const [bytes, metaText] = await Promise.all([
    readFile(path),
    readFile(sidecarPath(path), 'utf8'),
  ]);
  const meta = DerivedSidecarSchema.parse(JSON.parse(metaText));
  if (sha256Hex(bytes) !== meta.sha256) {
    throw new SavedSampleMismatchError(`the derived file ${path} does not match its sidecar`);
  }
  return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), meta };
}

/** Writes a saved sample and its sidecar, with the sidecar's `sha256` computed from `bytes`. */
export async function writeSavedSample(
  path: string,
  bytes: Uint8Array,
  meta: Omit<Sidecar, 'sha256'>,
): Promise<void> {
  const sidecar = SidecarSchema.parse({ ...meta, sha256: sha256Hex(bytes) });
  const ordered: Record<string, unknown> = {
    url: sidecar.url,
    fetchedAt: sidecar.fetchedAt,
    sha256: sidecar.sha256,
    contentType: sidecar.contentType,
  };
  if (sidecar.originalSha256 !== undefined) {
    ordered['originalSha256'] = sidecar.originalSha256;
    ordered['transformations'] = sidecar.transformations;
  }
  await writeFile(path, bytes);
  await writeFile(sidecarPath(path), `${JSON.stringify(ordered, null, 2)}\n`);
}
