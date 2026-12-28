import { z } from 'zod';
import { IsoInstantSchema } from './common.ts';

// The worker gates and the publisher's advisory comparison use the same thresholds.
export const GATE_ORDER = [
  'schema_compatible',
  'pipeline_checks',
  'checksums',
  'schema_valid',
  'shrink',
  'references',
  'reference_ids',
  'deadlines_before_elections',
  'personal_data',
  'geometry',
  'assets',
] as const;
export const SHRINK_MIN_PERCENT = 95; // PIPE-loader-gates
export const SHRINK_RETIRING = [
  'jurisdictions',
  'districts',
  'district_registrations', // D-942
  'offices',
  'elections',
  'people',
] as const;
export const SHRINK_ALL_ROWS = [
  'office_powers',
  'filing_tracks',
  'officeholders',
  'results',
  'forms',
  'office_past_terms',
] as const; // forms are never retired: every live row counts
/**
 * The files whose shrink gate only warns, for each state (PIPE-loader-gates): a load adds and corrects
 * their rows and never removes one, so a short file takes nothing away.
 */
export const SHRINK_WARNS_ONLY: ReadonlySet<string> = new Set(['results']);
/** A state's results are short when the file lacks more rows than this, and more than 5% of them. */
export const RESULTS_SHORT_MIN_ROWS = 25;

/** One state in the detail of `shrink:results`: the rows the file has of it, and the live ones. */
export function resultsShortEntry(state: string, staged: number, live: number): string {
  return `${state} rows ${String(staged)} of live ${String(live)}`;
}

/** The states a detail of `shrink:results` says the file has no result of at all. */
export function statesWithoutResults(detail: string): string[] {
  return [...detail.matchAll(/\b([A-Z]{2}) rows 0 of live \d+/gu)].flatMap(
    ([, state]) => state ?? [],
  );
}

// The poll worker owns this environment-local file. Never extend the strict loader.json
// handshake with operational metadata. An unknown gate must never copy free text into a report.
export const BUNDLE_LOAD_STATUS_KEY = 'bundles/index/load-status.json';
export const SHRINK_TABLES = [...SHRINK_RETIRING, ...SHRINK_ALL_ROWS] as const;
export const LOAD_KINDS = ['full', 'filings', 'records', 'money'] as const;
export const MONEY_GATES = [
  'money_gate_01',
  'money_gate_02',
  'money_gate_03',
  'money_gate_04',
  'money_gate_05',
  'money_gate_06',
  'money_gate_07',
  'money_gate_08',
  'money_gate_09',
  'money_gate_10',
  'money_gate_11',
  'money_gate_12',
  'money_gate_13',
  'money_gate_14',
  'money_gate_15',
  'money_gate_16',
  'money_gate_17',
  'money_gate_18',
] as const;
const Edition = z.string().regex(/^\d{8}T\d{6}Z-(full|filings|records|money)$/);
const failedNames = new Set<string>([
  ...GATE_ORDER,
  ...MONEY_GATES,
  'load_failed',
  'load_error',
  'superseded',
  ...SHRINK_TABLES.map((t) => 'shrink:' + t),
]);
export const FailedGateSchema = z.string().refine((name) => failedNames.has(name));
const loadState = z
  .strictObject({
    kind: z.enum(LOAD_KINDS),
    latest: Edition,
    status: z.enum(['loading', 'loaded', 'held', 'rejected', 'reverted']),
    failed_gate: FailedGateSchema.nullable(),
    active: z
      .strictObject({
        version: Edition,
        loaded_at: IsoInstantSchema,
        rows: z.partialRecord(z.enum(SHRINK_TABLES), z.int().nonnegative()),
      })
      .nullable(),
  })
  .refine(
    (row) =>
      row.latest.endsWith('-' + row.kind) &&
      (row.active === null || row.active.version.endsWith('-' + row.kind)) &&
      (row.status === 'loaded') === (row.active?.version === row.latest) &&
      (row.status !== 'loaded' || row.failed_gate === null) &&
      (row.kind === 'full' || Object.keys(row.active?.rows ?? {}).length === 0),
  );
export const BundleLoadStatusSchema = z.strictObject({
  checked_at: IsoInstantSchema,
  loads: z
    .array(loadState)
    .max(LOAD_KINDS.length)
    .refine((rows) => new Set(rows.map((r) => r.kind)).size === rows.length),
});
export type BundleLoadStatus = z.infer<typeof BundleLoadStatusSchema>;
