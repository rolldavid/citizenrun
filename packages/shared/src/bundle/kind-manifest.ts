import { z } from 'zod';
import {
  BUNDLE_SCHEMA_VERSION,
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  RelPathSchema,
  SafeUrlSchema,
  text,
} from './common.ts';
import { BodyKeySchema, MeasurePartSchema, RubricVersionSchema } from './kinds-common.ts';

export const KindFileNameSchema = z.enum([
  'entity_groups',
  'donor_entities',
  'donor_entity_names',
  'entity_links',
  'money_scopes',
  'money_filers',
  'money_filings',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_comparisons',
  'entity_topic_links',
  'issue_money_lists',
  'record_bodies',
  'issue_families',
  'measures',
  'measure_versions',
  'measure_labels',
  'measure_sponsors',
  'roll_calls',
  'member_votes',
  'record_body_members',
  'position_claims',
  'person_quotes',
  'label_changes',
  'override_resolutions',
  'record_report_resolutions',
]);

export const KindManifestSchema = z.strictObject({
  format: z.literal('citizenrun-bundle'),
  kind: z.enum(['money', 'records']),
  version: z.string().regex(/^(sample-)?\d{8}T\d{6}Z-(money|records)$/),
  schema_version: z.literal(BUNDLE_SCHEMA_VERSION),
  schema_revision: z.int().min(5),
  created_at: IsoInstantSchema,
  git_sha: z.string().regex(/^[0-9a-f]{40}$/),
  scopes: z.array(z.string().regex(/^(federal|US|[A-Z]{2})$/)).min(1), // money: money scopes; records: record scopes
  bodies: z.array(BodyKeySchema), // records: every body; money: []
  rule_version: z
    .string()
    .regex(/^r\d+$/)
    .nullable(), // records: L-claim-rule's version; money: null
  rubric_version: RubricVersionSchema.nullable(), // the greatest family version in DATA-rubric; money: null at r5
  files: z
    .array(
      z.strictObject({
        name: KindFileNameSchema,
        part: z.union([z.literal(''), MeasurePartSchema, BodyKeySchema]),
        path: RelPathSchema,
        sha256: Hex64Schema,
        bytes: z.int().min(0),
        rows: z.int().min(0),
      }),
    )
    .min(1),
  datasets: z.record(
    z.string(),
    z.strictObject({
      edition: text(100),
      downloaded_on: IsoDateSchema,
      source_url: SafeUrlSchema,
    }),
  ),
  checks: z.array(z.strictObject({ name: text(80), passed: z.boolean(), detail: text(2000) })),
  reports_path: RelPathSchema.nullable(), // reports/funding/<version>/ or reports/records/<version>/
  attribution_path: RelPathSchema.nullable(),
});
export type KindManifest = z.infer<typeof KindManifestSchema>;

// bundles/index/money.json and bundles/index/records.json
export const KindPointerSchema = z
  .strictObject({
    kind: z.enum(['money', 'records']),
    version: z.string().regex(/^\d{8}T\d{6}Z-(money|records)$/), // never a sample- version
    manifest: z.string().regex(/^bundles\/\d{8}T\d{6}Z-(money|records)\/manifest\.json$/),
    published_at: IsoInstantSchema,
  })
  .refine(
    (p) => p.version.endsWith(`-${p.kind}`) && p.manifest === `bundles/${p.version}/manifest.json`,
    'pointer kind, version and manifest disagree',
  );
export type KindPointer = z.infer<typeof KindPointerSchema>;

/** data_bundles.stats for kinds money and records: the base keys with the geometry and match keys null, plus the kinds' own counts. */
export const KindBundleStatsSchema = z.strictObject({
  schema_version: z.number().nullable(),
  geometry_version: z.null(),
  counts: z.record(
    z.string(),
    z.strictObject({
      rows: z.int().min(0),
      inserted: z.int().min(0),
      updated: z.int().min(0),
      retired: z.int().min(0),
    }),
  ),
  gates: z.array(
    z.strictObject({
      name: text(80),
      passed: z.boolean(),
      detail: z.string().max(2000).nullable(),
    }),
  ),
  holds: z.array(z.string().max(120)),
  datasets: z.record(
    z.string(),
    z.strictObject({ edition: z.string().max(100), downloaded_on: IsoDateSchema }),
  ),
  two_source_fields: z.null(), // the kind manifest has no such field
  notices: z.strictObject({ deadline_changed: z.literal(0), new_candidacies: z.literal(0) }), // these loads send no notice
  matched_at: z.null(),
  match: z.null(),
  files: z.record(z.string(), Hex64Schema).nullable(),
  parts_loaded: z.array(z.string()).nullable(),
  pending_filings: z.int().min(0).nullable(),
  race_downgrades: z.int().min(0).nullable(),
  overrides_retired: z.int().min(0).nullable(),
  report_resolutions: z.int().min(0).nullable(),
  holds_orphaned: z.int().min(0).nullable(),
});
export type KindBundleStats = z.infer<typeof KindBundleStatsSchema>;
