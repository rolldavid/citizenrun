// The donor category files (DATA-funding-donor-categories, DATA-funding-donor-category-rules,
// DATA-funding-employers, DATA-funding-committee-categories; D-946): strict schemas, one loader and
// the checks across the four files. Problems name the file and the path, never a value.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { scanDisplayName } from '@citizenrun/shared/record';
import { z } from 'zod';
import { loadSources, sourceHosts } from './data-files.ts';
import type { SourceEntry } from './data-files.ts';
import { dataFileLabel, deepFreeze, parseDataFile } from './data-files-yaml.ts';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

export const DONOR_CATEGORIES_FILE = 'funding/donor-categories.yaml';
export const DONOR_CATEGORY_RULES_FILE = 'funding/donor-category-rules.yaml';
export const EMPLOYERS_FILE = 'funding/employers.yaml';
export const COMMITTEE_CATEGORIES_FILE = 'funding/committee-categories.yaml';

/** A scheme code (T-donor_categories `donor_categories_code_check`). */
export const DONOR_CATEGORY_CODE =
  /^(naics-[0-9]{2,6}(-[0-9]{2})?|ig-[a-z]+(-[a-z]+)*|st-[a-z]+(-[a-z]+)*)$/;
/** The 20 sectors of NAICS 2022, each a category of the scheme. */
export const NAICS_SECTORS: readonly string[] = [
  '11',
  '21',
  '22',
  '23',
  '31-33',
  '42',
  '44-45',
  '48-49',
  '51',
  '52',
  '53',
  '54',
  '55',
  '56',
  '61',
  '62',
  '71',
  '72',
  '81',
  '92',
];
export const MAX_SUBSECTORS = 12;
/** At most this many lines in one breakdown (`money_category_breakdowns_lines_check`). */
export const MAX_CATEGORIES = 64;

export const DONOR_CATEGORY_KINDS = ['industry', 'interest_group', 'status'] as const;
export type DonorCategoryKind = (typeof DONOR_CATEGORY_KINDS)[number];

const SourceIdSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const CodeSchema = z.string().regex(DONOR_CATEGORY_CODE, 'not a scheme code');
const QuoteSchema = z.string().trim().min(3).max(500);
const NAICS_DIGITS = /^[0-9]{2,6}$/;
/** A word of a normalised text: upper-case letters and digits (employer-key `normaliseText`). */
const NORMALISED = /^[\p{Lu}\p{N}]+( [\p{Lu}\p{N}]+)*$/u;
const NormalisedSchema = z.string().max(200).regex(NORMALISED, 'not a normalised text');
/**
 * A rule pattern: alternatives split by `|`, each a run of words of upper-case letters and digits
 * split by one space; a word may end in `?`, which makes its last character optional. It matches
 * whole words only and has no nested quantifier, so it runs in linear time.
 */
export const RULE_PATTERN = /^[A-Z0-9]+\??( [A-Z0-9]+\??)*(\|[A-Z0-9]+\??( [A-Z0-9]+\??)*)*$/;

const NaicsBasisSchema = z.strictObject({
  source: SourceIdSchema,
  naics: z.string().regex(NAICS_DIGITS),
  quote: QuoteSchema,
  read_on: IsoDateSchema,
  /** The page or file of `source` that holds the quote, when it is not the source's `url`. */
  url: SafeUrlSchema.optional(),
});
const FecBasisSchema = z.strictObject({
  source: SourceIdSchema,
  fec_code: z.string().regex(/^[A-Z0-9_]{1,20}$/),
  quote: QuoteSchema,
  read_on: IsoDateSchema,
  url: SafeUrlSchema.optional(),
});
const RuleBasisSchema = z.union([NaicsBasisSchema, FecBasisSchema]);
export type RuleBasis = z.infer<typeof RuleBasisSchema>;

const PageBasisSchema = z.strictObject({
  url: SafeUrlSchema,
  quote: QuoteSchema,
  read_on: IsoDateSchema,
});
export type PageBasis = z.infer<typeof PageBasisSchema>;

// --- data/funding/donor-categories.yaml (DATA-funding-donor-categories) ---

export const DonorCategorySchema = z.strictObject({
  code: CodeSchema,
  kind: z.enum(DONOR_CATEGORY_KINDS),
  name: z.string().trim().min(1).max(120),
  sort: z.int().min(1).max(100_000),
  basis: z.strictObject({
    source: SourceIdSchema,
    /** The NAICS code, FEC code or occupation value the category rests on. */
    code: z.string().trim().min(1).max(60),
    quote: QuoteSchema,
    url: SafeUrlSchema.optional(),
  }),
});
export type DonorCategory = z.infer<typeof DonorCategorySchema>;

export const DonorCategoriesFileSchema = z.strictObject({
  scheme_version: z.string().regex(/^\d{4}-\d{2}$/),
  published_on: IsoDateSchema,
  sources: z.array(SourceIdSchema).min(1).max(20),
  categories: z.array(DonorCategorySchema).min(1).max(MAX_CATEGORIES),
});
export type DonorCategoriesFile = z.infer<typeof DonorCategoriesFileSchema>;

// --- data/funding/donor-category-rules.yaml (DATA-funding-donor-category-rules) ---

const PatternRuleSchema = z.strictObject({
  id: z.string().regex(/^[a-z]-[a-z0-9]+(-[a-z0-9]+)*$/),
  pattern: z.string().max(500).regex(RULE_PATTERN, 'not a rule pattern'),
  code: CodeSchema,
  basis: RuleBasisSchema,
});
export type PatternRule = z.infer<typeof PatternRuleSchema>;

const TransactionTypeSchema = z.strictObject({
  code: z.string().regex(/^[0-9]{2}[A-Z]?$/),
  description: z.string().trim().min(3).max(400),
});

export const DonorCategoryRulesFileSchema = z.strictObject({
  scheme_version: z.string().regex(/^\d{4}-\d{2}$/),
  uninformative: z.array(NormalisedSchema).max(200),
  legal_forms: z.array(NormalisedSchema).max(100),
  stop_words: z.array(NormalisedSchema).max(200),
  status_rules: z
    .array(
      z.strictObject({
        code: CodeSchema,
        occupation_exact: z.array(NormalisedSchema).max(100),
        employer_exact: z.array(NormalisedSchema).max(100),
        basis: RuleBasisSchema,
      }),
    )
    .max(10),
  employer_rules: z.array(PatternRuleSchema).max(500),
  occupation_rules: z.array(PatternRuleSchema).max(500),
  indiv_transaction_types: z.strictObject({
    include: z.array(TransactionTypeSchema).min(1).max(120),
    exclude: z.array(TransactionTypeSchema).max(120),
  }),
});
export type DonorCategoryRulesFile = z.infer<typeof DonorCategoryRulesFileSchema>;

// --- data/funding/employers.yaml (DATA-funding-employers) ---

export const EMPLOYER_KEY = /^emp:[a-z0-9]+(-[a-z0-9]+)*$/;

export const EmployerEntrySchema = z.strictObject({
  key: z.string().max(120).regex(EMPLOYER_KEY),
  spellings: z.array(NormalisedSchema).min(1).max(50),
  code: CodeSchema.nullable(),
  basis: PageBasisSchema.nullable(),
  parent: z.string().max(120).regex(EMPLOYER_KEY).nullable(),
  parent_basis: PageBasisSchema.nullable(),
});
export type EmployerEntry = z.infer<typeof EmployerEntrySchema>;

export const EmployersFileSchema = z.strictObject({
  employers: z.array(EmployerEntrySchema).max(20_000),
});
export type EmployersFile = z.infer<typeof EmployersFileSchema>;

// --- data/funding/committee-categories.yaml (DATA-funding-committee-categories) ---

export const CommitteeCategoriesFileSchema = z.strictObject({
  reviewed_on: IsoDateSchema.nullable(),
  decisions: z
    .array(
      z.strictObject({
        entity: z.string().regex(/^fec:C[0-9]{8}$/),
        code: CodeSchema,
        basis: z.enum(['name', 'connected_org']),
        quote: QuoteSchema,
        decided_on: IsoDateSchema,
      }),
    )
    .max(20_000),
});
export type CommitteeCategoriesFile = z.infer<typeof CommitteeCategoriesFileSchema>;

export type CategoryFiles = {
  readonly scheme: DonorCategoriesFile;
  readonly rules: DonorCategoryRulesFile;
  readonly employers: EmployersFile;
  readonly committees: CommitteeCategoriesFile;
};

// --- Checks across the files ---

/** The kind a code's prefix gives. */
export function kindOfCode(code: string): DonorCategoryKind {
  if (code.startsWith('naics-')) return 'industry';
  if (code.startsWith('ig-')) return 'interest_group';
  return 'status';
}

/** `naics-5411` gives `5411`, `naics-31-33` gives `31-33`; null for any other kind. */
export function naicsOfCode(code: string): string | null {
  return code.startsWith('naics-') ? code.slice('naics-'.length) : null;
}

/** True when the NAICS code `digits` lies inside the category `naics` (a code or a sector range). */
export function naicsWithin(digits: string, naics: string): boolean {
  const range = /^([0-9]{2})-([0-9]{2})$/.exec(naics);
  if (range !== null) {
    const two = Number(digits.slice(0, 2));
    return digits.length >= 2 && two >= Number(range[1]) && two <= Number(range[2]);
  }
  return digits.startsWith(naics);
}

/** The words of `text` in normalised form: what employer-key's `normaliseText` gives. */
function isNormalised(text: string): boolean {
  return NORMALISED.test(text);
}

function duplicates<T>(items: readonly T[], keyOf: (item: T) => string): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) twice.add(key);
    seen.add(key);
  }
  return [...twice];
}

function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

/** The basis of a rule or category: its source must be registered and its URL on that source's hosts. */
function sourceProblems(
  where: string,
  basis: { readonly source: string; readonly url?: string | undefined },
  sources: ReadonlyMap<string, SourceEntry>,
): string[] {
  const entry = sources.get(basis.source);
  if (entry === undefined) {
    return [`${where}.basis.source: not a data/sources.yaml id`];
  }
  if (basis.url !== undefined && !sourceHosts(entry).includes(hostOf(basis.url))) {
    return [`${where}.basis.url: not on a host of its source`];
  }
  return [];
}

function schemeProblems(
  scheme: DonorCategoriesFile,
  sources: ReadonlyMap<string, SourceEntry>,
): string[] {
  const at = DONOR_CATEGORIES_FILE;
  const problems: string[] = [];
  scheme.sources.forEach((id, i) => {
    if (!sources.has(id)) problems.push(`${at}: sources.${String(i)}: not a data/sources.yaml id`);
  });
  const listed = new Set(scheme.sources);
  for (const code of duplicates(scheme.categories, (c) => c.code)) {
    problems.push(`${at}: categories: ${code}: listed twice`);
  }
  if (duplicates(scheme.categories, (c) => String(c.sort)).length > 0) {
    problems.push(`${at}: categories: two categories share a sort`);
  }
  let previous = 0;
  const codes = new Set(scheme.categories.map((c) => c.code));
  let subsectors = 0;
  for (const category of scheme.categories) {
    const where = `${at}: categories.${category.code}`;
    if (category.sort <= previous) problems.push(`${where}.sort: not after the category above`);
    previous = category.sort;
    if (kindOfCode(category.code) !== category.kind) {
      problems.push(`${where}.kind: not the kind its code names`);
    }
    if (!listed.has(category.basis.source)) {
      problems.push(`${where}.basis.source: not in the file's sources`);
    }
    problems.push(...sourceProblems(where, category.basis, sources));
    const naics = naicsOfCode(category.code);
    if (naics === null) continue;
    if (category.basis.code !== naics)
      problems.push(`${where}.basis.code: not the code's NAICS code`);
    if (NAICS_SECTORS.includes(naics)) continue;
    subsectors += 1;
    const sector = NAICS_SECTORS.find((s) => naicsWithin(naics, s));
    if (sector === undefined || !codes.has(`naics-${sector}`)) {
      problems.push(`${where}: its sector is not a category`);
    }
  }
  for (const sector of NAICS_SECTORS) {
    if (!codes.has(`naics-${sector}`))
      problems.push(`${at}: categories: sector ${sector} is missing`);
  }
  if (subsectors > MAX_SUBSECTORS) {
    problems.push(`${at}: categories: more than ${String(MAX_SUBSECTORS)} subsectors`);
  }
  return problems;
}

function ruleProblems(
  file: DonorCategoryRulesFile,
  kinds: ReadonlyMap<string, DonorCategoryKind>,
  sources: ReadonlyMap<string, SourceEntry>,
): string[] {
  const at = DONOR_CATEGORY_RULES_FILE;
  const problems: string[] = [];
  file.status_rules.forEach((rule, i) => {
    const where = `${at}: status_rules.${String(i)}`;
    if (kinds.get(rule.code) !== 'status')
      problems.push(`${where}.code: not a status of the scheme`);
    problems.push(...sourceProblems(where, rule.basis, sources));
  });
  const patterns = [...file.employer_rules, ...file.occupation_rules];
  for (const id of duplicates(patterns, (r) => r.id)) {
    problems.push(`${at}: rule ${id}: listed twice`);
  }
  for (const [list, rules] of [
    ['employer_rules', file.employer_rules],
    ['occupation_rules', file.occupation_rules],
  ] as const) {
    for (const rule of rules) {
      const where = `${at}: ${list}.${rule.id}`;
      const kind = kinds.get(rule.code);
      if (kind === undefined) problems.push(`${where}.code: not a code of the scheme`);
      if (kind === 'status')
        problems.push(`${where}.code: a status is decided by status_rules only`);
      problems.push(...sourceProblems(where, rule.basis, sources));
      const naics = naicsOfCode(rule.code);
      if ('naics' in rule.basis && (naics === null || !naicsWithin(rule.basis.naics, naics))) {
        problems.push(`${where}.basis.naics: not inside the rule's category`);
      }
    }
  }
  const types = [...file.indiv_transaction_types.include, ...file.indiv_transaction_types.exclude];
  for (const code of duplicates(types, (t) => t.code)) {
    problems.push(`${at}: indiv_transaction_types: ${code} listed twice`);
  }
  return problems;
}

function employerProblems(
  file: EmployersFile,
  kinds: ReadonlyMap<string, DonorCategoryKind>,
  rules: DonorCategoryRulesFile,
): string[] {
  const at = EMPLOYERS_FILE;
  const uninformative = new Set(rules.uninformative);
  const legalForms = new Set(rules.legal_forms);
  // A spelling is in employer-key form: no leading THE and no trailing legal form (employer-key).
  const keyForm = (spelling: string): boolean => {
    const words = spelling.split(' ');
    return (
      !(words.length > 1 && words[0] === 'THE') &&
      !(words.length > 1 && legalForms.has(words[words.length - 1] ?? '')) &&
      !uninformative.has(spelling) &&
      !legalForms.has(spelling)
    );
  };
  const problems: string[] = [];
  const byKey = new Map(file.employers.map((entry) => [entry.key, entry]));
  for (const key of duplicates(file.employers, (e) => e.key)) {
    problems.push(`${at}: ${key}: listed twice`);
  }
  const owner = new Map<string, string>();
  for (const entry of file.employers) {
    const where = `${at}: ${entry.key}`;
    if (entry.code !== null) {
      const kind = kinds.get(entry.code);
      if (kind === undefined) problems.push(`${where}.code: not a code of the scheme`);
      if (kind === 'status')
        problems.push(`${where}.code: a status is decided by status_rules only`);
    }
    if ((entry.code === null) !== (entry.basis === null)) {
      problems.push(`${where}.basis: a code needs a basis, and a basis a code`);
    }
    if ((entry.parent === null) !== (entry.parent_basis === null)) {
      problems.push(`${where}.parent_basis: a parent needs a basis, and a basis a parent`);
    }
    if (entry.code === null && entry.parent === null) {
      problems.push(`${where}: neither a code nor a parent`);
    }
    if (entry.parent !== null) {
      const parent = byKey.get(entry.parent);
      if (entry.parent === entry.key) {
        problems.push(`${where}.parent: a parent cycle`);
      } else if (parent === undefined) {
        problems.push(`${where}.parent: not a key of the file`);
      } else if (parent.parent !== null) {
        problems.push(
          parent.parent === entry.key
            ? `${where}.parent: a parent cycle`
            : `${where}.parent: a parent has no parent of its own (one level deep)`,
        );
      }
    }
    entry.spellings.forEach((spelling, i) => {
      const path = `${where}.spellings.${String(i)}`;
      const earlier = owner.get(spelling);
      if (earlier !== undefined && earlier !== entry.key) {
        problems.push(`${path}: a spelling of two keys`);
      }
      owner.set(spelling, entry.key);
      if (!isNormalised(spelling) || !keyForm(spelling)) {
        problems.push(`${path}: not an employer key`);
      }
      if (looksPersonal(spelling) || scanDisplayName(spelling, '').length > 0) {
        problems.push(`${path}: refused by the personal-data or never-used scan`);
      }
    });
  }
  return problems;
}

function committeeProblems(
  file: CommitteeCategoriesFile,
  kinds: ReadonlyMap<string, DonorCategoryKind>,
): string[] {
  const at = COMMITTEE_CATEGORIES_FILE;
  const problems: string[] = [];
  for (const entity of duplicates(file.decisions, (d) => d.entity)) {
    problems.push(`${at}: decisions: ${entity} decided twice`);
  }
  file.decisions.forEach((decision, i) => {
    const kind = kinds.get(decision.code);
    if (kind === undefined)
      problems.push(`${at}: decisions.${String(i)}.code: not a code of the scheme`);
    if (kind === 'status') {
      problems.push(`${at}: decisions.${String(i)}.code: a committee has no status category`);
    }
  });
  if (file.decisions.length > 0 && file.reviewed_on === null) {
    problems.push(`${at}: reviewed_on: decisions need the owner's review date (D-580)`);
  }
  return problems;
}

/** Every problem of the four files read together; `sources` is data/sources.yaml. */
export function categoryFileProblems(
  files: CategoryFiles,
  sources: readonly SourceEntry[],
): readonly string[] {
  const byId = new Map(sources.map((entry) => [entry.id, entry]));
  const kinds = new Map(files.scheme.categories.map((c) => [c.code, c.kind]));
  const problems = [
    ...schemeProblems(files.scheme, byId),
    ...ruleProblems(files.rules, kinds, byId),
    ...employerProblems(files.employers, kinds, files.rules),
    ...committeeProblems(files.committees, kinds),
  ];
  if (files.rules.scheme_version !== files.scheme.scheme_version) {
    problems.push(`${DONOR_CATEGORY_RULES_FILE}: scheme_version: not the scheme's version`);
  }
  return problems;
}

function readData<T>(dir: string, file: string, schema: z.ZodType<T>): T {
  const path = join(dir, file);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new DataFileError([`${dataFileLabel(path)}: missing`]);
  }
  return parseDataFile(text, path, schema);
}

/** The four files under `dir` (the data folder), parsed and checked together, then frozen. */
export function loadCategoryFilesSync(dir: string, sources: readonly SourceEntry[]): CategoryFiles {
  const problems: string[] = [];
  const read = <T>(file: string, schema: z.ZodType<T>): T | null => {
    try {
      return readData(dir, file, schema);
    } catch (error) {
      if (!(error instanceof DataFileError)) throw error;
      problems.push(...error.problems);
      return null;
    }
  };
  const scheme = read(DONOR_CATEGORIES_FILE, DonorCategoriesFileSchema);
  const rules = read(DONOR_CATEGORY_RULES_FILE, DonorCategoryRulesFileSchema);
  const employers = read(EMPLOYERS_FILE, EmployersFileSchema);
  const committees = read(COMMITTEE_CATEGORIES_FILE, CommitteeCategoriesFileSchema);
  if (scheme === null || rules === null || employers === null || committees === null) {
    throw new DataFileError(problems);
  }
  const files: CategoryFiles = { scheme, rules, employers, committees };
  const crossFile = categoryFileProblems(files, sources);
  if (crossFile.length > 0) {
    throw new DataFileError(crossFile);
  }
  return deepFreeze(files);
}

/** The four donor category files of the data folder `dir`, checked against its data/sources.yaml. */
export async function loadCategoryFiles(dir: string = dataDir()): Promise<CategoryFiles> {
  return loadCategoryFilesSync(dir, await loadSources(dir));
}
