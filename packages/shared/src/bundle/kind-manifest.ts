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
import {
  BodyKeySchema,
  HostPatternSchema,
  MeasurePartSchema,
  RecordScopeSchema,
  RubricVersionSchema,
} from './kinds-common.ts';

/** The largest money or records manifest the loader reads; the writers refuse to publish a larger one. */
export const KIND_MANIFEST_MAX_BYTES = 10_000_000; // PIPE-money-loader, PIPE-records-loader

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
  'state_lobbying_rows',
  'donor_categories',
  'money_category_breakdowns',
  'money_win_benchmarks',
  'money_spending_lines',
  'money_spending_payees',
  'money_reports',
  'money_seat_cycles',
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
  'person_documents',
  'executive_actions',
  'record_committees',
  'committee_seats',
  'member_attendance',
  'executive_action_labels',
  'position_summaries',
]);

/** One fetched text an ethics quote grounds in: its SHA-256 (the rows' quote_text_sha256), the UTF-8 object's path and size. */
export const DocumentTextSchema = z.strictObject({
  sha256: Hex64Schema,
  path: RelPathSchema,
  bytes: z.int().min(1),
});

export const KindManifestSchema = z.strictObject({
  format: z.literal('citizenrun-bundle'),
  kind: z.enum(['money', 'records']),
  version: z.string().regex(/^(sample-)?\d{8}T\d{6}Z-(money|records)$/),
  schema_version: z.literal(BUNDLE_SCHEMA_VERSION),
  schema_revision: z.int().min(6),
  created_at: IsoInstantSchema,
  git_sha: z.string().regex(/^[0-9a-f]{40}$/),
  scopes: z.array(z.string().regex(/^(federal|US|[A-Z]{2}(-[A-Z0-9]{2,8})?)$/)).min(1), // money: money scopes; records: record scopes
  bodies: z.array(BodyKeySchema), // records: the bodies with files, every body is a record_bodies row; money: []
  rule_version: z
    .string()
    .regex(/^r\d+$/)
    .nullable(), // records: L-claim-rule's version; money: null
  rubric_version: RubricVersionSchema.nullable(), // the greatest family version in DATA-rubric; money: null at r6
  files: z
    .array(
      z.strictObject({
        name: KindFileNameSchema,
        part: z.union([z.literal(''), MeasurePartSchema, BodyKeySchema, RecordScopeSchema]),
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
  // From revision 16, a records bundle carrying person_documents: each publisher's official hosts
  // (from data/sources.yaml) and the texts its ethics quotes ground in (records_gate_11).
  document_publishers: z
    .record(
      z
        .string()
        .max(60)
        .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
      z.array(HostPatternSchema).min(1).max(20),
    )
    .optional(),
  document_texts: z.array(DocumentTextSchema).optional(),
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
  // The roll calls a records load inserted per body key, and the people whose covered cycle total
  // a money load changed per scope: what the new_votes and new_money events read (D-945, D-948).
  new_roll_calls: z.record(z.string(), z.array(z.uuid()).max(500)).optional(),
  new_money_people: z.record(z.string(), z.array(z.uuid()).max(2000)).optional(),
  // A money load's unchanged files, left out (D-1140): the state it read beside the bundle, for the
  // next load to compare, and the files it did not read. `files` holds the checksum of every file.
  source_state: z.string().max(200).optional(),
  skipped_files: z.array(z.string().max(80)).optional(),
});
export type KindBundleStats = z.infer<typeof KindBundleStatsSchema>;
