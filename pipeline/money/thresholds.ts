// Statutory campaign finance reporting, exemption, and contribution itemisation threshold loader
// for `data/funding/thresholds.yaml`, plus pure helpers for no-report-required explanations and
// multi-cycle historical run grouping.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SafeUrlSchema, text } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import { DataFileError, parseYamlWith } from '../lib/yaml.ts';

/** Relative path under `data/` to the statutory reporting thresholds file. */
export const FUNDING_THRESHOLDS_FILE = join('funding', 'thresholds.yaml');

const SCOPE_PATTERN = /^(federal|[A-Z]{2}(-[A-Z0-9]{2,8})?)$/u;

/** Zod schema for one scope's statutory campaign finance threshold record. */
export const FundingThresholdEntrySchema = z.strictObject({
  scope: z.string().regex(SCOPE_PATTERN, 'scope must be federal, <ST>, or <ST>-<LOCAL>'),
  agency_name: text(160),
  registration_threshold_cents: z.int().min(0),
  filing_exemption_cents: z.int().min(0),
  itemisation_threshold_cents: z.int().min(0),
  no_report_explanation: text(600),
  statute_citation: text(240),
  source_url: SafeUrlSchema,
});

export type FundingThresholdEntry = z.infer<typeof FundingThresholdEntrySchema>;

/** Zod schema for `data/funding/thresholds.yaml`: unique scope per entry, at least one entry. */
export const FundingThresholdsFileSchema = z
  .array(FundingThresholdEntrySchema)
  .min(1)
  .max(200)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, index) => {
      if (seen.has(entry.scope)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'scope'],
          message: 'duplicate scope in funding thresholds',
        });
      }
      seen.add(entry.scope);
    });
  });

export type FundingThresholdsFile = z.infer<typeof FundingThresholdsFileSchema>;

/** Loads and validates `<dir>/funding/thresholds.yaml` into a frozen array. */
export function loadFundingThresholds(dir: string = dataDir()): readonly FundingThresholdEntry[] {
  const path = join(dir, FUNDING_THRESHOLDS_FILE);
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new DataFileError([`data/${FUNDING_THRESHOLDS_FILE}: the file is missing`]);
    }
    throw error;
  }
  const parsed = parseYamlWith(raw, `data/${FUNDING_THRESHOLDS_FILE}`, FundingThresholdsFileSchema);
  return Object.freeze(parsed.map((entry) => Object.freeze({ ...entry })));
}

/** Builds a scope-keyed lookup map from loaded funding thresholds. */
export function indexFundingThresholds(
  entries: readonly FundingThresholdEntry[],
): ReadonlyMap<string, FundingThresholdEntry> {
  return new Map(entries.map((entry) => [entry.scope, entry]));
}

/** Looks up the statutory threshold entry for a scope, or null when absent. */
export function thresholdForScope(
  scope: string,
  entries: readonly FundingThresholdEntry[] | ReadonlyMap<string, FundingThresholdEntry>,
): FundingThresholdEntry | null {
  if ('get' in entries) {
    return entries.get(scope) ?? null;
  }
  return entries.find((entry) => entry.scope === scope) ?? null;
}

/** Explanation returned when a candidate or officeholder has no itemised report on file. */
export type NoReportExplanation = {
  readonly scope: string;
  readonly agency_name: string;
  readonly filing_exemption_cents: number;
  readonly registration_threshold_cents: number;
  readonly zero_threshold_scope: boolean;
  readonly explanation: string;
  readonly statute_citation: string;
  readonly source_url: string;
};

/**
 * Returns the cited statutory explanation for why a candidate or officeholder in `scope` may have
 * no itemised campaign finance report on file, or null when the scope is not documented.
 */
export function explainNoReportRequired(
  scope: string,
  entries: readonly FundingThresholdEntry[] | ReadonlyMap<string, FundingThresholdEntry>,
): NoReportExplanation | null {
  const entry = thresholdForScope(scope, entries);
  if (entry === null) {
    return null;
  }
  return {
    scope: entry.scope,
    agency_name: entry.agency_name,
    filing_exemption_cents: entry.filing_exemption_cents,
    registration_threshold_cents: entry.registration_threshold_cents,
    zero_threshold_scope:
      entry.filing_exemption_cents === 0 && entry.registration_threshold_cents === 0,
    explanation: entry.no_report_explanation,
    statute_citation: entry.statute_citation,
    source_url: entry.source_url,
  };
}

/** A single campaign finance run record linked to a person across cycles and scopes. */
export type HistoricalCycleRun = {
  readonly person_key: string;
  readonly scope: string;
  readonly cycle: number;
  readonly filer_id: string;
  readonly role: 'officeholder' | 'candidate' | 'former_official';
};

/**
 * Groups multi-cycle campaign finance runs by `person_key`, deduplicated by `(scope, cycle,
 * filer_id)` and ordered newest cycle first (tie-breaking deterministically by scope and filer_id)
 * so every officeholder and running incumbent/former official retains their full run history.
 */
export function groupHistoricalRunsByPerson<T extends HistoricalCycleRun>(
  runs: readonly T[],
): ReadonlyMap<string, readonly T[]> {
  const byPerson = new Map<string, Map<string, T>>();
  for (const run of runs) {
    const existing = byPerson.get(run.person_key) ?? new Map<string, T>();
    const dedupeKey = `${run.scope}|${String(run.cycle)}|${run.filer_id}`;
    if (!existing.has(dedupeKey)) {
      existing.set(dedupeKey, run);
    }
    byPerson.set(run.person_key, existing);
  }
  const out = new Map<string, readonly T[]>();
  for (const [personKey, records] of byPerson) {
    const sorted = [...records.values()].sort(
      (a, b) =>
        b.cycle - a.cycle ||
        (a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0) ||
        (a.filer_id < b.filer_id ? -1 : a.filer_id > b.filer_id ? 1 : 0),
    );
    out.set(personKey, Object.freeze(sorted));
  }
  return out;
}
