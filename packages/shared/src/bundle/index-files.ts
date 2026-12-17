import { z } from 'zod';
import { BUNDLE_SCHEMA_VERSION, IsoInstantSchema, StateCodeSchema } from './common.ts';

const PublishedVersion = z.string().regex(/^\d{8}T\d{6}Z-(full|filings|geometry)$/); // never a sample- version (D-458)

/** bundles/index/full.json, filings.json, geometry.json: the newest published manifest of one kind. */
export const BundlePointerSchema = z
  .strictObject({
    kind: z.enum(['full', 'filings', 'geometry']),
    version: PublishedVersion,
    manifest: z.string().regex(/^bundles\/\d{8}T\d{6}Z-(full|filings|geometry)\/manifest\.json$/),
    published_at: IsoInstantSchema,
  })
  .refine(
    (p) => p.version.endsWith(`-${p.kind}`) && p.manifest === `bundles/${p.version}/manifest.json`,
    'pointer kind, version and manifest disagree',
  );
export type BundlePointer = z.infer<typeof BundlePointerSchema>;

/** bundles/index/loader.json, written by J-bundle.poll at each run. */
export const LoaderInfoSchema = z.strictObject({
  schema_version: z.literal(BUNDLE_SCHEMA_VERSION),
  schema_revision: z.int().min(0),
  updated_at: IsoInstantSchema,
});
export type LoaderInfo = z.infer<typeof LoaderInfoSchema>;

/** ai-ledger/<yyyy-mm>/pipeline-total.json; the same shape as the worker's worker.json (J-ai.ledger-sync). */
export const AiMonthTotalSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  settled_micro_usd: z.int().min(0),
  reserved_micro_usd: z.int().min(0),
  updated_at: IsoInstantSchema,
});
export type AiMonthTotal = z.infer<typeof AiMonthTotalSchema>;

/** ai-ledger/<yyyy-mm>/labels-total.json: the labels line's month to date and its cap. */
export const AiLabelsTotalSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  settled_micro_usd: z.int().min(0),
  reserved_micro_usd: z.int().min(0),
  cap_micro_usd: z.int().min(0),
  updated_at: IsoInstantSchema,
});
export type AiLabelsTotal = z.infer<typeof AiLabelsTotalSchema>;

/** ai-ledger/<yyyy-mm>/donors-total.json: the donors line's month to date and its cap (D-946); the labels total's form. */
export const AiDonorsTotalSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  settled_micro_usd: z.int().min(0),
  reserved_micro_usd: z.int().min(0),
  cap_micro_usd: z.int().min(0),
  updated_at: IsoInstantSchema,
});
export type AiDonorsTotal = z.infer<typeof AiDonorsTotalSchema>;

/** ai-ledger/<yyyy-mm>/summaries-total.json: the summaries line's month to date and its cap (D-943); the labels total's form. */
export const AiSummariesTotalSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  settled_micro_usd: z.int().min(0),
  reserved_micro_usd: z.int().min(0),
  cap_micro_usd: z.int().min(0),
  updated_at: IsoInstantSchema,
});
export type AiSummariesTotal = z.infer<typeof AiSummariesTotalSchema>;

/** Counts from one committed match pass. No source rows, identities or contact fields. */
const MatchCount = z.int().nonnegative();
// A pre-pass snapshot of still-open placement failures. Counts only, by state.
export const FilingRecheckSchema = z
  .array(
    z
      .strictObject({
        state: StateCodeSchema,
        checked: MatchCount,
        offices: MatchCount,
        contests: MatchCount,
      })
      .refine(
        (row) => row.checked > 0 && row.checked >= row.offices && row.offices >= row.contests,
      ),
  )
  .max(64)
  .refine((rows) => new Set(rows.map((row) => row.state)).size === rows.length);
export const FilingMatchReceiptSchema = z.strictObject({
  version: z.string().regex(/^\d{8}T\d{6}Z-(full|filings)$/),
  checked_at: IsoInstantSchema,
  status: z.enum(['held', 'matched']),
  outcome: z.strictObject({
    known: MatchCount,
    matched: MatchCount,
    created: MatchCount,
    queued: MatchCount,
    gone: MatchCount,
    results_closed: MatchCount,
  }),
  recheck: FilingRecheckSchema.optional(),
  inventory: z.strictObject({
    active: MatchCount,
    pending: MatchCount,
    no_jurisdiction: MatchCount,
    no_office: MatchCount,
    no_election: MatchCount,
    ambiguous_office: MatchCount,
    review: MatchCount,
    unresolved_results: MatchCount,
  }),
});
export type FilingMatchReceipt = z.infer<typeof FilingMatchReceiptSchema>;
export function filingMatchReceiptKey(version: string): string {
  return `reports/filing-matches/${FilingMatchReceiptSchema.shape.version.parse(version)}.json`;
}
