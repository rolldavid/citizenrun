// Statutory campaign finance reporting, exemption, and contribution itemisation threshold loader
// for `data/funding/thresholds.yaml`, plus pure helpers for no-report-required explanations and
// multi-cycle historical run grouping.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SafeUrlSchema, text } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import { DataFileError, parseYamlWith } from '../lib/yaml.ts';
import type { StateNoReport } from './state/scope.ts';

/** Relative path under `data/` to the statutory reporting thresholds file. */
export const FUNDING_THRESHOLDS_FILE = join('funding', 'thresholds.yaml');

/** Relative path under `data/` to the office-kind & jurisdiction-size local threshold rules file. */
export const LOCAL_FUNDING_THRESHOLDS_FILE = join('funding', 'local-thresholds.yaml');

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

// ---------------------------------------------------------------------------------------------
// Office-kind & jurisdiction-size local reporting thresholds (`data/funding/local-thresholds.yaml`)

export const LocalThresholdOfficeKindSchema = z.enum([
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
  'courts',
  'state',
  'all_local',
]);
export type LocalThresholdOfficeKind = z.infer<typeof LocalThresholdOfficeKindSchema>;

export const LocalThresholdAnswerSchema = z.enum([
  'out',
  'nothing',
  'paper',
  'short',
  'all',
  'by_pay',
  'open',
]);
export type LocalThresholdAnswer = z.infer<typeof LocalThresholdAnswerSchema>;

export const LocalThresholdRuleSchema = z
  .strictObject({
    key: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/u),
    state: z.string().regex(/^[A-Z]{2}$/u),
    office_kinds: z.array(LocalThresholdOfficeKindSchema).min(1).max(8),
    scope_description: text(240),
    population_min: z.int().min(0).nullable(),
    population_max: z.int().min(0).nullable(),
    enrollment_max: z.int().min(0).nullable(),
    voters_max: z.int().min(0).nullable(),
    annual_pay_max_cents: z.int().min(0).nullable(),
    answer: LocalThresholdAnswerSchema,
    threshold_cents: z.int().min(0).nullable(),
    statute_citation: text(240),
    exact_sentence: text(2000).nullable(),
    source_url: SafeUrlSchema.nullable(),
    verified_quote: z.boolean(),
    offices_covered: z.int().min(0),
    seats_covered: z.int().min(0),
    note: text(500).nullable(),
  })
  .refine(
    (r) => !r.verified_quote || (r.exact_sentence !== null && r.source_url !== null),
    'verified_quote requires both exact_sentence and https source_url',
  );

export type LocalThresholdRule = z.infer<typeof LocalThresholdRuleSchema>;

export const LocalThresholdsFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    rules: z.array(LocalThresholdRuleSchema).min(1).max(500),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.rules.forEach((rule, index) => {
      if (seen.has(rule.key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rules', index, 'key'],
          message: 'duplicate local threshold rule key',
        });
      }
      seen.add(rule.key);
    });
  });

export type LocalThresholdsFile = z.infer<typeof LocalThresholdsFileSchema>;

let cachedLocalThresholds: readonly LocalThresholdRule[] | null = null;

/** Loads and validates `<dir>/funding/local-thresholds.yaml` into a frozen array. */
export function loadLocalFundingThresholds(dir: string = dataDir()): readonly LocalThresholdRule[] {
  const isDefault = dir === dataDir();
  if (isDefault && cachedLocalThresholds !== null) {
    return cachedLocalThresholds;
  }
  const path = join(dir, LOCAL_FUNDING_THRESHOLDS_FILE);
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const parsed = parseYamlWith(
    raw,
    `data/${LOCAL_FUNDING_THRESHOLDS_FILE}`,
    LocalThresholdsFileSchema,
  );
  const frozen = Object.freeze(parsed.rules.map((r) => Object.freeze({ ...r })));
  if (isDefault) {
    cachedLocalThresholds = frozen;
  }
  return frozen;
}

export type LocalNoReportLookup = {
  readonly state: string;
  readonly officeKind: string;
  readonly population?: number | null;
  readonly enrollment?: number | null;
  readonly registeredVoters?: number | null;
  readonly annualPayCents?: number | null;
  /** Must be true (person was actually searched in the state/local register); otherwise returns null. */
  readonly lookedUpInRegister: boolean;
  /** True only when an exemption paper/affidavit/short form (e.g. Form 470, Certificate of Intention) was seen on file. */
  readonly declaredExemptionSeen?: boolean;
};

function normaliseOfficeKind(kind: string): LocalThresholdOfficeKind | null {
  switch (kind) {
    case 'county':
    case 'city':
    case 'township':
    case 'school_district':
    case 'special_district':
    case 'courts':
      return kind;
    case 'village':
    case 'borough':
    case 'municipality':
      return 'city';
    case 'town':
      return 'township';
    case 'school':
      return 'school_district';
    default:
      return null;
  }
}

function ruleMatchesLookup(
  rule: LocalThresholdRule,
  kind: LocalThresholdOfficeKind,
  lookup: LocalNoReportLookup,
): boolean {
  if (!rule.office_kinds.includes(kind) && !rule.office_kinds.includes('all_local')) {
    return false;
  }
  if (rule.population_min !== null) {
    if (lookup.population === undefined || lookup.population === null) return false;
    if (lookup.population < rule.population_min) return false;
  }
  if (rule.population_max !== null) {
    if (lookup.population === undefined || lookup.population === null) return false;
    if (lookup.population > rule.population_max) return false;
  }
  if (rule.enrollment_max !== null) {
    if (lookup.enrollment === undefined || lookup.enrollment === null) return false;
    if (lookup.enrollment > rule.enrollment_max) return false;
  }
  if (rule.voters_max !== null) {
    if (lookup.registeredVoters === undefined || lookup.registeredVoters === null) return false;
    if (lookup.registeredVoters > rule.voters_max) return false;
  }
  if (rule.annual_pay_max_cents !== null) {
    if (lookup.annualPayCents === undefined || lookup.annualPayCents === null) return false;
    if (lookup.annualPayCents >= rule.annual_pay_max_cents) return false;
  }
  return true;
}

function ruleSpecificity(rule: LocalThresholdRule): number {
  let score = 0;
  if (!rule.office_kinds.includes('all_local')) score += 4;
  if (rule.population_max !== null || rule.population_min !== null) score += 8;
  if (rule.enrollment_max !== null || rule.voters_max !== null) score += 8;
  if (rule.annual_pay_max_cents !== null) score += 4;
  if (rule.answer === 'out') score += 2;
  return score;
}

/**
 * Resolves a cited `StateNoReport` ruling for an unlinked local candidate or officeholder using
 * `data/funding/local-thresholds.yaml`.
 *
 * Strict guards:
 * - Returns `null` unless `lookup.lookedUpInRegister === true` (never claim no report without a lookup).
 * - Ignores every rule with `verified_quote !== true` or missing `source_url`.
 * - Emits `declared_under` ONLY when `lookup.declaredExemptionSeen === true`.
 * - Emits `none_on_file` ONLY when the verified statute states a positive dollar threshold.
 * - Emits `office_exempt` ONLY when a verified statute excludes that office class/size.
 */
export function resolveLocalNoReport(
  lookup: LocalNoReportLookup,
  rules: readonly LocalThresholdRule[],
): StateNoReport | null {
  if (!lookup.lookedUpInRegister) {
    return null;
  }
  const kind = normaliseOfficeKind(lookup.officeKind);
  if (kind === null) {
    return null;
  }
  const candidates = rules
    .filter(
      (rule) =>
        rule.state === lookup.state &&
        rule.verified_quote &&
        rule.source_url !== null &&
        ruleMatchesLookup(rule, kind, lookup),
    )
    .sort((a, b) => {
      const specDiff = ruleSpecificity(b) - ruleSpecificity(a);
      if (specDiff !== 0) return specDiff;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });

  for (const rule of candidates) {
    if (rule.source_url === null) continue;
    switch (rule.answer) {
      case 'out':
        return { reason: 'office_exempt', thresholdCents: null, url: rule.source_url };
      case 'nothing':
      case 'by_pay':
        if (rule.threshold_cents !== null && rule.threshold_cents > 0) {
          return {
            reason: 'none_on_file',
            thresholdCents: rule.threshold_cents,
            url: rule.source_url,
          };
        }
        continue;
      case 'paper':
        if (
          lookup.declaredExemptionSeen === true &&
          rule.threshold_cents !== null &&
          rule.threshold_cents > 0
        ) {
          return {
            reason: 'declared_under',
            thresholdCents: rule.threshold_cents,
            url: rule.source_url,
          };
        }
        return null;
      case 'short':
      case 'all':
      case 'open':
        return null;
    }
  }
  return null;
}

export type LocalThresholdSummary = {
  readonly totalRules: number;
  readonly verifiedRules: number;
  readonly unverifiedRules: number;
  readonly verifiedOfficesCovered: number;
  readonly verifiedSeatsCovered: number;
};

/** Summarizes verified vs unverified rules and office/seat coverage in `local-thresholds.yaml`. */
export function summarizeLocalThresholds(
  rules: readonly LocalThresholdRule[],
): LocalThresholdSummary {
  let verifiedRules = 0;
  let unverifiedRules = 0;
  let verifiedOfficesCovered = 0;
  let verifiedSeatsCovered = 0;
  for (const r of rules) {
    if (r.verified_quote) {
      verifiedRules += 1;
      verifiedOfficesCovered += r.offices_covered;
      verifiedSeatsCovered += r.seats_covered;
    } else {
      unverifiedRules += 1;
    }
  }
  return {
    totalRules: rules.length,
    verifiedRules,
    unverifiedRules,
    verifiedOfficesCovered,
    verifiedSeatsCovered,
  };
}
