import { z } from 'zod';
import {
  BUNDLE_SCHEMA_VERSION,
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  RelPathSchema,
  SafeUrlSchema,
  SlugSchema,
  StateCodeSchema,
  text,
} from './common.ts';

export const BundleFileNameSchema = z.enum([
  'jurisdictions',
  'districts',
  'district_fallbacks',
  'offices',
  'office_powers',
  'elections',
  'filing_tracks',
  'results',
  'people',
  'person_aliases',
  'officeholders',
  'given_name_aliases',
  'power_phrases',
  'search_synonyms',
  'forms',
  'filings',
  'field_report_resolutions',
  'parties',
  'elector_contests',
  'district_registrations',
  'finance_report_deadlines',
  'campaign_links',
  'legislative_committees',
  'committee_memberships',
  'office_pay_years',
  'contact_points',
  'zip_centroids',
  'geometry',
]);
export type BundleFileName = z.infer<typeof BundleFileNameSchema>;

/** The schema revision in which each file first appears. */
export const FILE_FIRST_REVISION: Readonly<Record<BundleFileName, number>> = {
  jurisdictions: 0,
  districts: 0,
  district_fallbacks: 0,
  offices: 0,
  office_powers: 0,
  elections: 0,
  filing_tracks: 0,
  results: 1,
  people: 0,
  person_aliases: 0,
  officeholders: 0,
  given_name_aliases: 0,
  power_phrases: 1,
  search_synonyms: 1,
  forms: 2,
  filings: 3,
  field_report_resolutions: 5, // D-958
  parties: 8, // D-944
  elector_contests: 9, // D-943
  district_registrations: 11, // D-942
  finance_report_deadlines: 15, // D-945
  campaign_links: 15, // D-945
  legislative_committees: 17,
  committee_memberships: 17,
  office_pay_years: 24, // D-1024
  contact_points: 35, // D-1125
  zip_centroids: 0,
  geometry: 0,
};

/** The files a bundle of `revision` may carry, in BundleFileNameSchema's order. */
export function filesOfRevision(revision: number): readonly BundleFileName[] {
  return BundleFileNameSchema.options.filter((name) => FILE_FIRST_REVISION[name] <= revision);
}

export const BundleManifestSchema = z
  .strictObject({
    format: z.literal('citizenrun-bundle'),
    kind: z.enum(['full', 'filings', 'geometry']),
    version: z.string().regex(/^(sample-)?\d{8}T\d{6}Z-(full|filings|geometry)$/), // 'sample-' only on the sample bundle
    schema_version: z.literal(BUNDLE_SCHEMA_VERSION),
    schema_revision: z.int().min(0),
    created_at: IsoInstantSchema,
    git_sha: z.string().regex(/^[0-9a-f]{40}$/),
    geometry_version: z
      .string()
      .regex(/^(sample-)?\d{8}T\d{6}Z-geometry$/)
      .nullable(), // required for 'full'; null otherwise
    tiger_vintage: z
      .string()
      .regex(/^\d{4}$/)
      .nullable(), // required for 'geometry'
    states: z.array(StateCodeSchema).min(1),
    files: z.array(
      z.strictObject({
        name: BundleFileNameSchema,
        state: StateCodeSchema.nullable(), // set only for 'geometry' files (one per state)
        path: RelPathSchema,
        sha256: Hex64Schema,
        bytes: z.int().min(0),
        rows: z.int().min(0),
      }),
    ),
    assets: z.array(
      z.strictObject({
        path: RelPathSchema, // '../../assets/photos/<sha256>.jpg'
        sha256: Hex64Schema,
        kind: z.enum(['photo', 'form']),
        bytes: z.int().min(1).max(20_000_000),
        content_type: z.enum(['image/jpeg', 'application/pdf']),
      }),
    ),
    datasets: z.record(
      z.string(),
      z.strictObject({
        edition: text(100),
        downloaded_on: IsoDateSchema,
        source_url: SafeUrlSchema,
      }),
    ),
    checks: z.array(z.strictObject({ name: text(80), passed: z.boolean(), detail: text(2000) })),
    filing_sources: z.array(
      z.strictObject({
        source: SlugSchema,
        state: StateCodeSchema,
        snapshot: z.enum(['full', 'none']),
        fetched_at: IsoInstantSchema.nullable(),
        rows: z.int().min(0),
      }),
    ),
    two_source_fields: z.int().min(0),
    coverage_path: RelPathSchema.nullable(), // '../../reports/coverage/<version>.json'
    attribution_path: RelPathSchema.nullable(),
  })
  .refine(
    (m) =>
      m.geometry_version === null ||
      m.version.startsWith('sample-') === m.geometry_version.startsWith('sample-'),
    'sample and real versions mixed',
  );
export type BundleManifest = z.infer<typeof BundleManifestSchema>;

/**
 * The name of the entry of `checks` that says the read behind a `filing_sources` entry was complete,
 * so that a filing it lacks is not on the list. Without the entry the read proves nobody absent
 * (D-1145).
 */
export function filingsReadCheck(source: string, state: string): string {
  return `filings_read:${source}:${state}`;
}

/** Since when no read of a list was complete, and the rows of the last one that could not be read. */
export const IncompleteReadsSchema = z.strictObject({
  since: IsoInstantSchema,
  bad_rows: z.int().min(0),
});
export type IncompleteReads = z.infer<typeof IncompleteReadsSchema>;

/** What the read behind a `filing_sources` entry proves. */
export type FilingsRead = {
  /** That a filing it lacks is not on the list. */
  readonly complete: boolean;
  readonly incomplete: IncompleteReads | null;
  /** The filings it has and no status is true of, each by the first 16 hex digits of its key's SHA-256. */
  readonly unstated: readonly string[];
};

/** The hashes in one entry of `checks`, whose detail has at most 2,000 characters. */
const UNSTATED_PER_CHECK = 100;
const FilingHashSchema = z.string().regex(/^[0-9a-f]{16}$/);

const incompleteCheck = (source: string, state: string): string =>
  `filings_incomplete:${source}:${state}`;
const unstatedCheck = (source: string, state: string): string =>
  `filings_unstated:${source}:${state}:`;

/** The entries of `checks` for one read; every one has passed, as an edition with a failed one is refused. */
export function filingsReadChecks(
  source: string,
  state: string,
  { complete, incomplete, unstated }: FilingsRead,
): BundleManifest['checks'] {
  const checks: BundleManifest['checks'] = [];
  if (complete) {
    checks.push({ name: filingsReadCheck(source, state), passed: true, detail: 'complete' });
  } else if (incomplete !== null) {
    const detail = JSON.stringify(IncompleteReadsSchema.parse(incomplete));
    checks.push({ name: incompleteCheck(source, state), passed: true, detail });
  }
  for (let start = 0; start < unstated.length; start += UNSTATED_PER_CHECK) {
    checks.push({
      name: `${unstatedCheck(source, state)}${String(start / UNSTATED_PER_CHECK)}`,
      passed: true,
      detail: unstated.slice(start, start + UNSTATED_PER_CHECK).join(','),
    });
  }
  return checks;
}

/** What `checks` says of the read of one list (filingsReadChecks); an entry it cannot read says nothing. */
export function filingsReadOf(
  checks: BundleManifest['checks'],
  source: string,
  state: string,
): FilingsRead {
  const passed = checks.filter((check) => check.passed);
  const detailOf = (name: string) => passed.find((check) => check.name === name)?.detail;
  let incomplete: IncompleteReads | null = null;
  try {
    const detail: unknown = JSON.parse(detailOf(incompleteCheck(source, state)) ?? 'null');
    incomplete = IncompleteReadsSchema.safeParse(detail).data ?? null;
  } catch {
    // Not one of ours.
  }
  return {
    complete: detailOf(filingsReadCheck(source, state)) !== undefined,
    incomplete,
    unstated: passed
      .filter((check) => check.name.startsWith(unstatedCheck(source, state)))
      .flatMap((check) => check.detail.split(','))
      .filter((hash) => FilingHashSchema.safeParse(hash).success),
  };
}
