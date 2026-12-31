import { z } from 'zod';

// D-1233: how much of the land of a ZIP code's area lies in each district. pipeline/zip-shares works it
// out and stores one file; J-zip_shares.load reads it.

/** From this share on, a district holds the whole of a ZIP code: lines that should be the same differ by a hair. */
export const ZIP_WHOLE_SHARE = 0.999;
/** Below this share of a ZIP code's land, a district only touches it. */
export const ZIP_LEAST_SHARE = 0.001;
/** How many characters of a district's `geom_hash` stand for its outline. */
export const ZIP_OUTLINE_CHARS = 16;

/** The file in the `data` bucket: gzipped NDJSON, one ZipShare a line. */
export const ZIP_SHARES_KEY = 'zip-shares/current.ndjson.gz';

/** One district of one ZIP code, with the start of the `geom_hash` the share was worked out for. */
export const ZipShareSchema = z.strictObject({
  zip: z.string().regex(/^[0-9]{5}$/),
  district: z.string().min(1).max(200),
  outline: z.string().regex(/^[0-9a-f]{16}$/),
  share: z.number().min(ZIP_LEAST_SHARE).max(1),
});
export type ZipShare = z.infer<typeof ZipShareSchema>;
