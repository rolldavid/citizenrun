// Statutory pay-authority fallback rules (`data/pay/authority-rules.yaml`) and pay decision-stage
// classifier (`proposed` vs `decided` vs `paid`).
//
// Fallback rules name who sets pay under state statute and apply ONLY when an office has no more
// specific dollar/range/unpaid pay from registers, `data/pay/statutes/`, or template entries.
// Unverified rules and `law_names_no_pay` statutes never emit a `pay_set_by` claim.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FieldMetaRowSchema, LocalSetBySchema, SafeUrlSchema, text } from '@citizenrun/shared';
import type { FieldMetaRow, LocalSetBy } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import { parseYamlWith } from '../lib/yaml.ts';

export const PAY_AUTHORITY_RULES_FILE = join('pay', 'authority-rules.yaml');

/** Decision stage of a pay source: only `decided` and `paid` may display as an office's pay. */
export const PayStageSchema = z.enum(['proposed', 'decided', 'paid']);
export type PayStage = z.infer<typeof PayStageSchema>;

export const PayAuthorityOfficeKindSchema = z.enum([
  'city',
  'township',
  'county_board',
  'county_officers',
  'school_district',
  'special_district',
  'courts',
]);
export type PayAuthorityOfficeKind = z.infer<typeof PayAuthorityOfficeKindSchema>;

export const PayAuthorityFormSchema = z.enum([
  'rule',
  'cap',
  'min',
  'range',
  'schedule',
  'none',
  'law_names_no_pay',
]);
export type PayAuthorityForm = z.infer<typeof PayAuthorityFormSchema>;

export const PayAuthorityVerificationSchema = z.enum([
  'official_text',
  'plan_verified',
  'unverified',
]);
export type PayAuthorityVerification = z.infer<typeof PayAuthorityVerificationSchema>;

export const PayAuthorityPeriodSchema = z.enum(['year', 'month', 'meeting', 'day']);
export type PayAuthorityPeriod = z.infer<typeof PayAuthorityPeriodSchema>;

export const PayAuthorityRuleSchema = z
  .strictObject({
    key: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/u),
    state: z.string().regex(/^[A-Z]{2}$/u),
    office_kind: PayAuthorityOfficeKindSchema,
    district_function: text(120).nullable(),
    name_pattern: text(200).nullable().optional(),
    population_min: z.int().min(0).nullable(),
    population_max: z.int().min(0).nullable(),
    form: PayAuthorityFormSchema,
    set_by: LocalSetBySchema.nullable(),
    who_sets_summary: text(400),
    amount_cents: z.int().min(0).nullable().optional(),
    amount_min_cents: z.int().min(0).nullable().optional(),
    period: PayAuthorityPeriodSchema.nullable().optional(),
    annual_limit_cents: z.int().min(0).nullable().optional(),
    citation: text(300),
    source_url: SafeUrlSchema.nullable(),
    quote: text(2000).nullable(),
    verified: PayAuthorityVerificationSchema,
    open_offices_answered: z.int().min(0),
    note: text(500).nullable(),
  })
  .refine(
    (r) =>
      r.population_min === null ||
      r.population_max === null ||
      r.population_min <= r.population_max,
    { message: 'population_min cannot exceed population_max' },
  )
  .refine(
    (r) =>
      r.amount_min_cents == null || r.amount_cents == null || r.amount_min_cents <= r.amount_cents,
    { message: 'amount_min_cents cannot exceed amount_cents' },
  )
  .refine((r) => r.form !== 'law_names_no_pay' || r.set_by === null, {
    message: 'law_names_no_pay rule must have set_by null',
  });

export type PayAuthorityRule = z.infer<typeof PayAuthorityRuleSchema>;

export const PayAuthorityRulesFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    rules: z.array(PayAuthorityRuleSchema).min(1).max(1000),
  })
  .superRefine((file, ctx) => {
    const keys = new Set<string>();
    file.rules.forEach((rule, index) => {
      if (keys.has(rule.key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rules', index, 'key'],
          message: 'duplicate pay authority rule key',
        });
      }
      keys.add(rule.key);
    });
  });

export type PayAuthorityRulesFile = z.infer<typeof PayAuthorityRulesFileSchema>;

let cachedDefaultRules: readonly PayAuthorityRule[] | null = null;

/** Loads and validates `data/pay/authority-rules.yaml` into a frozen array. */
export function loadPayAuthorityRules(dir: string = dataDir()): readonly PayAuthorityRule[] {
  const defaultPath = dir === dataDir();
  if (defaultPath && cachedDefaultRules !== null) {
    return cachedDefaultRules;
  }
  const fullPath = join(dir, PAY_AUTHORITY_RULES_FILE);
  let raw: string;
  try {
    raw = readFileSync(fullPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const parsed = parseYamlWith(
    raw,
    `data/${PAY_AUTHORITY_RULES_FILE}`,
    PayAuthorityRulesFileSchema,
  );
  const frozen = Object.freeze(parsed.rules.map((r) => Object.freeze({ ...r })));
  if (defaultPath) {
    cachedDefaultRules = frozen;
  }
  return frozen;
}

/** Office attributes inspected when resolving a statutory pay-authority fallback. */
export type PayAuthorityOfficeInput = {
  readonly state: string;
  readonly jurisdiction_kind: string;
  readonly office_type_id: string;
  readonly special_district_function: string | null;
  readonly unit_name?: string | null;
  readonly population: number | null;
  readonly placeholder: boolean;
};

export type PayAuthorityFallbackMatch = {
  readonly rule: PayAuthorityRule;
  readonly set_by: LocalSetBy;
  readonly meta: FieldMetaRow;
};

const COURT_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'trial-judge',
  'state-appellate-judge',
  'justice-of-the-peace',
  'municipal-judge',
  'probate-judge',
  'magistrate',
  'district-judge',
  'county-judge',
  'constable',
]);

const COUNTY_BOARD_TYPES: ReadonlySet<string> = new Set([
  'county-commission',
  'county-board',
  'county-council',
  'county-legislature',
  'county-supervisor',
]);

const PARTY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'party-precinct-committee',
  'party-committee',
]);

const EXCLUDED_LANDOWNER_FUNCTIONS = /\b(?:irrigation|water\s+improvement)\b/iu;

function normaliseDistrictFunction(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/^\s*\d+\s*-\s*/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Maps an office's jurisdiction kind and office type to a pay-authority category. */
export function payAuthorityKindOf(
  office: Pick<PayAuthorityOfficeInput, 'jurisdiction_kind' | 'office_type_id'>,
): PayAuthorityOfficeKind | null {
  if (PARTY_OFFICE_TYPES.has(office.office_type_id)) {
    return null;
  }
  if (
    office.jurisdiction_kind === 'state' ||
    office.jurisdiction_kind === 'federal' ||
    office.jurisdiction_kind === 'nation'
  ) {
    return null;
  }
  if (
    COURT_OFFICE_TYPES.has(office.office_type_id) &&
    office.office_type_id !== 'constable' &&
    office.jurisdiction_kind !== 'city' &&
    office.jurisdiction_kind !== 'township'
  ) {
    return 'courts';
  }
  switch (office.jurisdiction_kind) {
    case 'city':
      return 'city';
    case 'township':
      return 'township';
    case 'county':
      return COUNTY_BOARD_TYPES.has(office.office_type_id) ? 'county_board' : 'county_officers';
    case 'school_district':
      return 'school_district';
    case 'special_district':
      return 'special_district';
    default:
      return null;
  }
}

function districtFunctionMatches(ruleFn: string | null, officeFn: string | null): boolean {
  if (ruleFn === null) return true;
  if (officeFn === null) return false;
  const want = normaliseDistrictFunction(ruleFn);
  const got = normaliseDistrictFunction(officeFn);
  return got === want || got.includes(want);
}

function namePatternMatches(
  pattern: string | null | undefined,
  unitName: string | null | undefined,
): boolean {
  if (pattern === undefined || pattern === null) return true;
  if (unitName === undefined || unitName === null || unitName.trim() === '') return false;
  try {
    return new RegExp(pattern, 'iu').test(unitName);
  } catch {
    return false;
  }
}

function populationMatches(rule: PayAuthorityRule, population: number | null): boolean {
  if (rule.population_min === null && rule.population_max === null) return true;
  if (population === null) return false;
  if (rule.population_min !== null && population < rule.population_min) return false;
  if (rule.population_max !== null && population > rule.population_max) return false;
  return true;
}

function compareRuleSpecificity(a: PayAuthorityRule, b: PayAuthorityRule): number {
  const aName = a.name_pattern !== undefined && a.name_pattern !== null ? 1 : 0;
  const bName = b.name_pattern !== undefined && b.name_pattern !== null ? 1 : 0;
  if (bName !== aName) return bName - aName;
  const aFn = a.district_function !== null ? 1 : 0;
  const bFn = b.district_function !== null ? 1 : 0;
  if (bFn !== aFn) return bFn - aFn;
  const aPop = a.population_min !== null || a.population_max !== null ? 1 : 0;
  const bPop = b.population_min !== null || b.population_max !== null ? 1 : 0;
  if (bPop !== aPop) return bPop - aPop;
  const aVer = a.verified === 'official_text' ? 1 : 0;
  const bVer = b.verified === 'official_text' ? 1 : 0;
  if (bVer !== aVer) return bVer - aVer;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/**
 * Finds the best verified statutory pay-authority fallback for an office lacking specific pay.
 * Returns null for placeholders, state/federal/party offices, landowner-held district functions,
 * unverified rules, `law_names_no_pay` statutes, or rules lacking an official `https://` URL.
 */
export function findPayAuthorityFallback(
  office: PayAuthorityOfficeInput,
  rules: readonly PayAuthorityRule[],
  now: Date = new Date(),
): PayAuthorityFallbackMatch | null {
  if (office.placeholder) return null;
  if (
    office.special_district_function !== null &&
    EXCLUDED_LANDOWNER_FUNCTIONS.test(office.special_district_function)
  ) {
    return null;
  }
  const kind = payAuthorityKindOf(office);
  if (kind === null) return null;

  const candidates = rules.filter(
    (rule) =>
      rule.state === office.state &&
      rule.office_kind === kind &&
      rule.verified !== 'unverified' &&
      rule.form !== 'law_names_no_pay' &&
      rule.form !== 'none' &&
      rule.set_by !== null &&
      rule.source_url !== null &&
      districtFunctionMatches(rule.district_function, office.special_district_function) &&
      namePatternMatches(rule.name_pattern, office.unit_name) &&
      populationMatches(rule, office.population),
  );
  if (candidates.length === 0) return null;

  // Prefer more specific rules: name_pattern > district_function > population-bounded > official_text.
  const best = [...candidates].sort(compareRuleSpecificity)[0];

  if (best === undefined || best.set_by === null || best.source_url === null) {
    return null;
  }

  const meta = FieldMetaRowSchema.parse({
    source_url: best.source_url,
    quote: best.quote,
    confidence: best.verified === 'official_text' && best.quote !== null ? 'medium' : 'low',
    checked_at: now.toISOString(),
    rule_citation: best.citation,
  });

  return { rule: best, set_by: best.set_by, meta };
}

export type PayAuthorityStructuredPay =
  | {
      readonly kind: 'unpaid';
      readonly rule: PayAuthorityRule;
      readonly meta: FieldMetaRow;
    }
  | {
      readonly kind: 'max';
      readonly amount_cents: number;
      readonly period: PayAuthorityPeriod;
      readonly annual_cap_cents: number | null;
      readonly rule: PayAuthorityRule;
      readonly meta: FieldMetaRow;
    }
  | {
      readonly kind: 'min';
      readonly amount_cents: number;
      readonly period: PayAuthorityPeriod;
      readonly annual_floor_cents: number | null;
      readonly rule: PayAuthorityRule;
      readonly meta: FieldMetaRow;
    };

/**
 * Resolves a verified official-text statutory cap, floor, or unpaid-by-law rule from
 * `data/pay/authority-rules.yaml` when an office matches its state, kind, function, name pattern,
 * and population bounds. Requires `verified: 'official_text'`, an official `https://` URL, and
 * a verbatim statutory `quote` so every emitted field carries grounded proof.
 */
export function findPayAuthorityStructuredPay(
  office: PayAuthorityOfficeInput,
  rules: readonly PayAuthorityRule[],
  now: Date = new Date(),
): PayAuthorityStructuredPay | null {
  if (office.placeholder) return null;
  if (
    office.special_district_function !== null &&
    EXCLUDED_LANDOWNER_FUNCTIONS.test(office.special_district_function)
  ) {
    return null;
  }
  const kind = payAuthorityKindOf(office);
  if (kind === null) return null;

  const candidates = rules.filter(
    (rule) =>
      rule.state === office.state &&
      rule.office_kind === kind &&
      rule.verified === 'official_text' &&
      rule.source_url !== null &&
      rule.quote !== null &&
      (rule.form === 'none' || rule.form === 'cap' || rule.form === 'min') &&
      rule.amount_cents !== undefined &&
      rule.amount_cents !== null &&
      districtFunctionMatches(rule.district_function, office.special_district_function) &&
      namePatternMatches(rule.name_pattern, office.unit_name) &&
      populationMatches(rule, office.population),
  );
  if (candidates.length === 0) return null;

  const best = [...candidates].sort(compareRuleSpecificity)[0];
  if (
    best === undefined ||
    best.source_url === null ||
    best.quote === null ||
    best.amount_cents === undefined ||
    best.amount_cents === null
  ) {
    return null;
  }

  const meta = FieldMetaRowSchema.parse({
    source_url: best.source_url,
    quote: best.quote,
    confidence: 'medium',
    checked_at: now.toISOString(),
    rule_citation: best.citation,
  });

  if (best.form === 'none' && best.amount_cents === 0) {
    return { kind: 'unpaid', rule: best, meta };
  }
  const period = best.period ?? null;
  if (period === null) return null;
  if (best.form === 'cap') {
    const annualCap =
      best.annual_limit_cents ??
      (period === 'year' ? best.amount_cents : period === 'month' ? best.amount_cents * 12 : null);
    return {
      kind: 'max',
      amount_cents: best.amount_cents,
      period,
      annual_cap_cents: annualCap,
      rule: best,
      meta,
    };
  }
  if (best.form === 'min') {
    const annualFloor =
      best.annual_limit_cents ??
      (period === 'year' ? best.amount_cents : period === 'month' ? best.amount_cents * 12 : null);
    return {
      kind: 'min',
      amount_cents: best.amount_cents,
      period,
      annual_floor_cents: annualFloor,
      rule: best,
      meta,
    };
  }
  return null;
}

const PROPOSED_CUE_RE =
  /\b(?:propos(?:ed|al|ing)|recommend(?:ed|ation|ing)|draft\s+(?:resolution|ordinance|budget)|committee\s+(?:proposes?|recommends?|draft)|first\s+reading|referred\s+to\s+(?:the\s+)?(?:board|council|committee)|tabled|postponed|motion\s+failed|amendment\s+failed|vote\s+not\s+read|divided\s+and\s+amended|preliminary\s+(?:budget|salary)|for\s+consideration)\b/iu;

const PAID_CUE_RE =
  /\b(?:6-1-10|sdcl\s*6-1-10|published\s+(?:annual\s+)?salar(?:y|ies)|payroll|gross\s+wages|wages\s+paid|actual\s+compensation\s+paid|list\s+of\s+salaries\s+(?:paid|for\s+the\s+fiscal\s+year))\b/iu;

const DECIDED_CUE_RE =
  /\b(?:adopted|enacted|approved|passed|carried|as\s+amended\s+(?:and\s+)?adopted|resolved\s+by\s+the\s+(?:county\s+)?board|be\s+it\s+resolved|roll\s+call\s*:\s*\d+\s*ayes|motion\s+carried|resolution\s+(?:no\.?\s*)?[a-z0-9-]+.*\b(?:adopted|passed|approved))\b/iu;

/**
 * Classifies whether a salary document or notice text states a `proposed`, `decided`, or `paid`
 * compensation figure. Only `decided` and `paid` figures may be displayed as an office's pay.
 * Ambiguous or committee-proposal text fails closed to `'proposed'`.
 */
export function classifyPayDecisionStage(rawText: string): PayStage {
  const normalized = rawText.replace(/\s+/gu, ' ').trim();
  if (normalized === '') return 'proposed';
  if (PAID_CUE_RE.test(normalized) && !PROPOSED_CUE_RE.test(normalized)) {
    return 'paid';
  }
  const hasDecided = DECIDED_CUE_RE.test(normalized);
  const hasProposed = PROPOSED_CUE_RE.test(normalized);
  if (hasDecided && !hasProposed) {
    return 'decided';
  }
  // If a resolution explicitly says "as amended and adopted" or "adopted" after an earlier failed
  // amendment, treat as decided only when adoption of the final text is explicit and not tabled.
  if (
    hasDecided &&
    /\b(?:adopted|enacted|passed|carried)\b/iu.test(normalized) &&
    !/\b(?:tabled|postponed|first\s+reading|draft\s+resolution|committee\s+(?:proposes?|recommends?)|referred\s+to\s+(?:the\s+)?board|final\s+text\s+(?:was\s+)?not\s+seen|vote\s+not\s+read)\b/iu.test(
      normalized,
    )
  ) {
    return 'decided';
  }
  return 'proposed';
}

/** True when a pay stage is safe to display as an office's pay (`decided` or `paid`). */
export function isDisplayablePayStage(stage: PayStage | undefined): boolean {
  return stage === undefined || stage === 'decided' || stage === 'paid';
}

export type PayAuthorityCoverageSummary = {
  readonly totalRules: number;
  readonly activeFallbackRules: number;
  readonly officialTextRules: number;
  readonly lawNamesNoPayRules: number;
  readonly activeOpenOfficesCovered: number;
  readonly allVerifiedOpenOfficesCovered: number;
};

/** Summarizes verified fallback rule counts and open offices covered. */
export function summarizePayAuthorityCoverage(
  rules: readonly PayAuthorityRule[],
): PayAuthorityCoverageSummary {
  let activeFallbackRules = 0;
  let officialTextRules = 0;
  let lawNamesNoPayRules = 0;
  let activeOpenOfficesCovered = 0;
  let allVerifiedOpenOfficesCovered = 0;
  for (const r of rules) {
    if (r.verified === 'official_text') officialTextRules += 1;
    if (r.form === 'law_names_no_pay') lawNamesNoPayRules += 1;
    if (r.verified !== 'unverified') {
      allVerifiedOpenOfficesCovered += r.open_offices_answered;
      if (r.set_by !== null && r.source_url !== null && r.form !== 'law_names_no_pay') {
        activeFallbackRules += 1;
        activeOpenOfficesCovered += r.open_offices_answered;
      }
    }
  }
  return {
    totalRules: rules.length,
    activeFallbackRules,
    officialTextRules,
    lawNamesNoPayRules,
    activeOpenOfficesCovered,
    allVerifiedOpenOfficesCovered,
  };
}
