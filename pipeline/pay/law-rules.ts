// Statutory pay authority, caps, floors, schedules, and unpaid rules under `data/pay/law-rules.yaml`.
// Keeps statutory rules (who sets pay, caps, floors, unpaid status) strictly separate from actual
// dollar pay amounts, refuses to promote unverified entries (`verification: 'needs_statute_open'`)
// to live status, and computes coverage reports that print amounts and rules apart.
import { join } from 'node:path';
import { LocalSetBySchema, SafeUrlSchema, text } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import { DataFileError, readYamlFile } from '../lib/yaml.ts';

export const PAY_LAW_RULES_FILE = 'law-rules.yaml';

export const PayLawOfficeKindSchema = z.enum([
  'city',
  'township',
  'county_officers',
  'county_board',
  'courts',
  'school',
  'special_district',
]);
export type PayLawOfficeKind = z.infer<typeof PayLawOfficeKindSchema>;

export const PayLawFormSchema = z.enum([
  'rule',
  'cap',
  'floor',
  'range',
  'schedule',
  'none',
  'local',
  'fixed',
  'amount_or_rule',
]);
export type PayLawForm = z.infer<typeof PayLawFormSchema>;

export const PayLawVerificationSchema = z.enum([
  'official_text',
  'plan_cited',
  'needs_statute_open',
]);
export type PayLawVerification = z.infer<typeof PayLawVerificationSchema>;

export const PayLawRuleEntrySchema = z
  .strictObject({
    key: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/u),
    state: z.string().regex(/^[A-Z]{2}$/u),
    office_kind: PayLawOfficeKindSchema,
    district_function: text(120).nullable(),
    form: PayLawFormSchema,
    set_by: LocalSetBySchema.nullable(),
    summary: text(500),
    citation: text(300),
    source_url: SafeUrlSchema.nullable(),
    verification: PayLawVerificationSchema,
    live: z.boolean(),
    offices_covered: z.int().min(0),
  })
  .refine((entry) => entry.verification !== 'needs_statute_open' || !entry.live, {
    message: 'an entry needing direct statute inspection cannot be marked live',
  })
  .refine((entry) => entry.office_kind === 'special_district' || entry.district_function === null, {
    message: 'district_function belongs only to special_district pay law rules',
  });
export type PayLawRuleEntry = z.infer<typeof PayLawRuleEntrySchema>;

export const PayLawRulesFileSchema = z.strictObject({
  schema_version: z.literal(1),
  entries: z.array(PayLawRuleEntrySchema).max(1000),
});
export type PayLawRulesFile = z.infer<typeof PayLawRulesFileSchema>;

export type PayCoverageSummary = {
  readonly totalOffices: number;
  readonly officesWithAmount: number;
  readonly officesWithRuleOnly: number;
  readonly officesWithLimitOrSchedule: number;
  readonly officesUnpaidByStatute: number;
  readonly officesAnsweredTotal: number;
  readonly officesHeldUnverified: number;
  readonly amountPct: number;
  readonly combinedAnsweredPct: number;
  readonly liveRuleLines: number;
  readonly heldRuleLines: number;
};

/** True when a statutory pay form states who sets pay (never a dollar amount). */
export function isRuleOnlyPayForm(form: PayLawForm): boolean {
  return form === 'rule' || form === 'local' || form === 'amount_or_rule';
}

/** True when a statutory pay form states a statutory cap, floor, range, schedule, or fixed amount. */
export function isStatutoryLimitOrScheduleForm(form: PayLawForm): boolean {
  return (
    form === 'cap' ||
    form === 'floor' ||
    form === 'range' ||
    form === 'schedule' ||
    form === 'fixed'
  );
}

/** Loads and validates `data/pay/law-rules.yaml`, enforcing unique keys and `(state, office_kind, district_function)` tuples. */
export async function loadPayLawRules(dir: string = dataDir()): Promise<PayLawRulesFile> {
  const path = join(dir, 'pay', PAY_LAW_RULES_FILE);
  const file = await readYamlFile(path, PayLawRulesFileSchema);
  const problems: string[] = [];
  const seenKeys = new Set<string>();
  const seenScopes = new Set<string>();
  file.entries.forEach((entry, index) => {
    if (seenKeys.has(entry.key)) {
      problems.push(`${PAY_LAW_RULES_FILE}: entries[${String(index)}].key is repeated`);
    }
    seenKeys.add(entry.key);
    const scope = `${entry.state}|${entry.office_kind}|${(entry.district_function ?? '').toUpperCase()}`;
    if (seenScopes.has(scope)) {
      problems.push(`${PAY_LAW_RULES_FILE}: entries[${String(index)}] duplicates scope ${scope}`);
    }
    seenScopes.add(scope);
  });
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  return file;
}

function normalizeDistrictFunction(value: string): string {
  return value
    .toUpperCase()
    .replace(/^\d+\s*-\s*/u, '')
    .replace(/[^A-Z0-9]+/gu, ' ')
    .trim();
}

/**
 * Resolves a live statutory pay rule for `(state, officeKind, districtFunction?)`.
 * Never returns an unverified (`live: false`) entry. For special districts, matches exact
 * normalized function name or prefix match (e.g. `LOCAL FIRE PROTECTION` matches `LOCAL FIRE`).
 */
export function resolvePayLawRule(
  entries: readonly PayLawRuleEntry[],
  query: {
    readonly state: string;
    readonly officeKind: PayLawOfficeKind;
    readonly districtFunction?: string | null;
  },
): PayLawRuleEntry | null {
  const st = query.state.toUpperCase();
  const candidates = entries.filter(
    (entry) => entry.live && entry.state === st && entry.office_kind === query.officeKind,
  );
  if (candidates.length === 0) return null;
  if (query.officeKind !== 'special_district') {
    return candidates[0] ?? null;
  }
  const rawFn = query.districtFunction ?? '';
  if (rawFn.trim() === '') return null;
  const norm = normalizeDistrictFunction(rawFn);
  const exact = candidates.find(
    (entry) =>
      entry.district_function !== null &&
      normalizeDistrictFunction(entry.district_function) === norm,
  );
  if (exact !== undefined) return exact;
  return (
    candidates.find((entry) => {
      if (entry.district_function === null) return false;
      const key = normalizeDistrictFunction(entry.district_function);
      return key.length >= 4 && norm.includes(key);
    }) ?? null
  );
}

/**
 * Summarizes pay coverage with actual amounts and statutory rules reported strictly apart.
 * Unverified rules (`live: false`) are counted separately in `officesHeldUnverified` and never
 * added to `officesAnsweredTotal`.
 */
export function summarizePayCoverage(
  entries: readonly PayLawRuleEntry[],
  opts: {
    readonly totalOffices: number;
    readonly officesWithAmount: number;
  },
): PayCoverageSummary {
  let officesWithRuleOnly = 0;
  let officesWithLimitOrSchedule = 0;
  let officesUnpaidByStatute = 0;
  let officesHeldUnverified = 0;
  let liveRuleLines = 0;
  let heldRuleLines = 0;

  for (const entry of entries) {
    if (!entry.live) {
      heldRuleLines += 1;
      officesHeldUnverified += entry.offices_covered;
      continue;
    }
    liveRuleLines += 1;
    if (entry.form === 'none') {
      officesUnpaidByStatute += entry.offices_covered;
    } else if (isRuleOnlyPayForm(entry.form)) {
      officesWithRuleOnly += entry.offices_covered;
    } else {
      officesWithLimitOrSchedule += entry.offices_covered;
    }
  }

  const officesAnsweredTotal = Math.min(
    opts.totalOffices,
    opts.officesWithAmount +
      officesWithRuleOnly +
      officesWithLimitOrSchedule +
      officesUnpaidByStatute,
  );
  const total = Math.max(1, opts.totalOffices);
  return {
    totalOffices: opts.totalOffices,
    officesWithAmount: opts.officesWithAmount,
    officesWithRuleOnly,
    officesWithLimitOrSchedule,
    officesUnpaidByStatute,
    officesAnsweredTotal,
    officesHeldUnverified,
    amountPct: Number(((opts.officesWithAmount / total) * 100).toFixed(1)),
    combinedAnsweredPct: Number(((officesAnsweredTotal / total) * 100).toFixed(1)),
    liveRuleLines,
    heldRuleLines,
  };
}
