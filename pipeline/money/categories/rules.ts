// PIPE-money-categories: the rules of the contributor classifier (D-946), read from the data files.
// A contributor's employer and occupation are read in memory and only a category code comes back.
import { RULE_PATTERN } from '../../lib/data-files-categories.ts';
import type { CategoryFiles, EmployerEntry, PatternRule } from '../../lib/data-files-categories.ts';
import { employerKey, normaliseText, occupationKey } from './employer-key.ts';

export type RuleInput = { readonly employer: string | null; readonly occupation: string | null };
export type RuleMatch = { readonly code: string; readonly ruleId: string };

type Compiled = {
  readonly status: readonly {
    readonly code: string;
    readonly occupation: ReadonlySet<string>;
    readonly employer: ReadonlySet<string>;
  }[];
  readonly bySpelling: ReadonlyMap<string, EmployerEntry>;
  readonly byKey: ReadonlyMap<string, EmployerEntry>;
  readonly employerRules: readonly {
    readonly id: string;
    readonly code: string;
    readonly re: RegExp;
  }[];
  readonly occupationRules: readonly {
    readonly id: string;
    readonly code: string;
    readonly re: RegExp;
  }[];
};

/**
 * A rule pattern as a regular expression over normalised text: the alternatives match whole words
 * only (a space or an end on each side), and `X?` makes the last character of a word optional.
 */
export function compilePattern(pattern: string): RegExp {
  if (!RULE_PATTERN.test(pattern)) {
    throw new Error('not a rule pattern');
  }
  // RULE_PATTERN admits only letters, digits, single spaces, `?` after a word and `|`.
  return new RegExp(`(?:^| )(?:${pattern})(?= |$)`);
}

const compiledFiles = new WeakMap<object, Compiled>();

function compileRules(rules: readonly PatternRule[]) {
  return rules.map((rule) => ({ id: rule.id, code: rule.code, re: compilePattern(rule.pattern) }));
}

function compiled(files: CategoryFiles): Compiled {
  let found = compiledFiles.get(files);
  if (found !== undefined) return found;
  const bySpelling = new Map<string, EmployerEntry>();
  for (const entry of files.employers.employers) {
    for (const spelling of entry.spellings) bySpelling.set(spelling, entry);
  }
  found = {
    status: files.rules.status_rules.map((rule) => ({
      code: rule.code,
      occupation: new Set(rule.occupation_exact),
      employer: new Set(rule.employer_exact),
    })),
    bySpelling,
    byKey: new Map(files.employers.employers.map((entry) => [entry.key, entry])),
    employerRules: compileRules(files.rules.employer_rules),
    occupationRules: compileRules(files.rules.occupation_rules),
  };
  compiledFiles.set(files, found);
  return found;
}

/** An employer entry's code, or its parent's when it has none (one level deep). */
function employerCode(entry: EmployerEntry, c: Compiled): string | null {
  if (entry.code !== null) return entry.code;
  return entry.parent === null ? null : (c.byKey.get(entry.parent)?.code ?? null);
}

/**
 * The rules' category of one contributor's row, first match wins (R6's order): a status rule on
 * either field; then the employer table by employer key (a child without a code takes its
 * parent's); then the employer patterns in file order; then, only when the employer is uninformative
 * or self-employed, the occupation patterns in file order. Null when no rule decides.
 */
export function ruleCategory(input: RuleInput, files: CategoryFiles): RuleMatch | null {
  const c = compiled(files);
  const occupation = input.occupation === null ? '' : normaliseText(input.occupation);
  const employer = input.employer === null ? '' : normaliseText(input.employer);
  for (const rule of c.status) {
    if (rule.occupation.has(occupation) || rule.employer.has(employer)) {
      return { code: rule.code, ruleId: rule.code };
    }
  }
  const key = employerKey(input.employer, files);
  if (key !== null) {
    const entry = c.bySpelling.get(key);
    const code = entry === undefined ? null : employerCode(entry, c);
    if (entry !== undefined && code !== null) return { code, ruleId: entry.key };
    for (const rule of c.employerRules) {
      if (rule.re.test(key)) return { code: rule.code, ruleId: rule.id };
    }
    return null;
  }
  const job = occupationKey(input.occupation, files);
  if (job === null) return null;
  for (const rule of c.occupationRules) {
    if (rule.re.test(job)) return { code: rule.code, ruleId: rule.id };
  }
  return null;
}

/** An organisation's filed FEC codes (the committee master file, fec-cm). */
export type OrganisationInput = {
  readonly committeeType: string | null;
  readonly designation: string | null;
  readonly orgType: string | null;
  readonly hasConnectedOrg: boolean;
};

const PARTY_TYPES: ReadonlySet<string> = new Set(['X', 'Y', 'Z']);
const CANDIDATE_TYPES: ReadonlySet<string> = new Set(['H', 'S', 'P']);
const CANDIDATE_DESIGNATIONS: ReadonlySet<string> = new Set(['P', 'A']);
const NONCONNECTED_TYPES: ReadonlySet<string> = new Set(['N', 'Q', 'O', 'U', 'V', 'W']);

/** The scheme codes the filed codes decide (R3). */
export const ORGANISATION_CODES = [
  'ig-party',
  'ig-candidate',
  'ig-leadership-pac',
  'ig-labor',
  'ig-business-assoc',
  'ig-nonconnected',
] as const;

/**
 * The category an organisation's filed FEC codes decide (R3), or null when they decide none (a
 * corporate or membership organisation's separate segregated fund, a joint fundraiser): party
 * committee types X, Y, Z; candidate committee types H, S, P or designations P, A; leadership PAC
 * designation D; connected organisation type L (labor) or T (trade association); committee types N,
 * Q, O, U, V, W with no connected organisation.
 */
export function organisationRule(input: OrganisationInput): RuleMatch | null {
  const type = input.committeeType ?? '';
  const designation = input.designation ?? '';
  if (PARTY_TYPES.has(type)) return { code: 'ig-party', ruleId: `filed-type-${type}` };
  if (CANDIDATE_TYPES.has(type)) return { code: 'ig-candidate', ruleId: `filed-type-${type}` };
  if (CANDIDATE_DESIGNATIONS.has(designation)) {
    return { code: 'ig-candidate', ruleId: `filed-designation-${designation}` };
  }
  if (designation === 'D') return { code: 'ig-leadership-pac', ruleId: 'filed-designation-D' };
  if (input.orgType === 'L') return { code: 'ig-labor', ruleId: 'filed-org-type-L' };
  if (input.orgType === 'T') return { code: 'ig-business-assoc', ruleId: 'filed-org-type-T' };
  if (NONCONNECTED_TYPES.has(type) && !input.hasConnectedOrg) {
    return { code: 'ig-nonconnected', ruleId: `filed-type-${type}-nonconnected` };
  }
  return null;
}
