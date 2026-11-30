// The record and funding reference files PIPE-spike-labels reads: the motion rules, the rubric, the screen
// keywords and the fec-mapping source (DATA-records-motion-rules, DATA-rubric,
// DATA-records-screen-keywords, DATA-funding-fec-mapping). Strict schemas and one loader each;
// problems are reported by file and path, never by value.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { ISSUE_IDS, IsoDateSchema } from '@citizenrun/shared';
import {
  FAST_TRACK_STATUTES,
  MEASURE_TYPES,
  ROLL_CALL_KINDS,
  parseBodyKey,
  parseFamilyKey,
  parseMeasureKey,
  scanRubricPhrase,
} from '@citizenrun/shared/record';
import type { FastTrackStatute } from '@citizenrun/shared/record';
import { z } from 'zod';
import { dataDir, repoRoot } from './paths.ts';
import { DataFileError, formatPath, parseYaml, parseYamlWith } from './yaml.ts';

/** An angle-bracketed word or phrase: the placeholder notation of the reference-file shapes (D-592). */
export const PLACEHOLDER = /<[A-Za-z][A-Za-z0-9 ._-]*>/;

/** The words that name a party; no rubric phrase holds one, as a whole word (PIPE-rubric). */
export const PARTY_WORDS: readonly string[] = [
  'democrat',
  'democrats',
  'democratic',
  'republican',
  'republicans',
  'gop',
  'libertarian',
  'green party',
];
const PARTY_PATTERN = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${PARTY_WORDS.map((word) => word.replace(' ', '\\s+')).join('|')})(?![\\p{L}\\p{N}])`,
  'iu',
);

/** The issues whose names carry a direction; their rubric heading must differ from it (L-25). */
const DIRECTED_ISSUES: ReadonlySet<string> = new Set(['defund-israel', 'medicare-for-all']);

/** Scan terms whose subject is guns, abortion or crypto (L-34; DATA-rubric). */
export const FORBIDDEN_SCAN_TERMS =
  /\b(GUN|GUNS|FIREARM|FIREARMS|RIFLE|RIFLES|HANDGUN|HANDGUNS|AMMUNITION|NRA|SECOND AMENDMENT|ABORTION|ABORTIONS|PRO LIFE|PROLIFE|PRO CHOICE|PROCHOICE|REPRODUCTIVE|CRYPTO|CRYPTOCURRENCY|CRYPTOCURRENCIES|BITCOIN|BLOCKCHAIN|DIGITAL ASSET|DIGITAL ASSETS|STABLECOIN|STABLECOINS)\b/;

const MOTION_RULES_DIR = join('records', 'motion-rules');
const RUBRIC_DIR = 'rubric';
const SCREEN_KEYWORDS_FILE = join('records', 'screen-keywords.yaml');
const FEC_MAPPING_DIR = join('funding', 'fec-mapping');
const YAML_FILE = /^[^.][^/]*\.yaml$/;

// --- shared pieces ---

function compiles(pattern: string): boolean {
  try {
    new RegExp(pattern, 'iu');
    return true;
  } catch {
    return false;
  }
}

const PatternSchema = z
  .string()
  .min(1)
  .max(500)
  .refine(compiles, 'not a regular expression that compiles with flags iu');
const VersionSchema = z.string().regex(/^\d{4}\.[1-9]\d*$/, 'not a version YYYY.n');
const KebabSchema = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'not a kebab-case id');
const IssueIdSchema = z.enum(ISSUE_IDS);

function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) {
      freeze(inner);
    }
    Object.freeze(value);
  }
  return value;
}

function labelFor(path: string): string {
  const fromRoot = relative(repoRoot(), path);
  return fromRoot.startsWith('..') || isAbsolute(fromRoot) ? path : fromRoot;
}

/** The paths of every string value that holds a placeholder. */
export function placeholderPaths(value: unknown, path: PropertyKey[] = []): string[] {
  if (typeof value === 'string') {
    return PLACEHOLDER.test(value) ? [formatPath(path)] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item: unknown, i) => placeholderPaths(item, [...path, i]));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, item]) => placeholderPaths(item, [...path, key]));
  }
  return [];
}

/** Parses and validates one file's text; a placeholder anywhere fails it first, by path. */
function parseChecked<T>(text: string, label: string, schema: z.ZodType<T>): T {
  const placeholders = placeholderPaths(parseYaml(text, label));
  if (placeholders.length > 0) {
    throw new DataFileError(placeholders.map((path) => `${label}: ${path}: placeholder`));
  }
  return parseYamlWith(text, label, schema);
}

async function readIfPresent(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

/** The `.yaml` files directly in `dir`, sorted; none when the folder is absent. */
async function yamlFiles(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && YAML_FILE.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

/** Runs `each` on every file, collecting every file's problems into one DataFileError. */
async function loadEach(files: readonly string[], each: (file: string) => Promise<void>) {
  const problems: string[] = [];
  for (const file of files) {
    try {
      await each(file);
    } catch (error) {
      if (!(error instanceof DataFileError)) {
        throw error;
      }
      problems.push(...error.problems);
    }
  }
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
}

// --- data/records/motion-rules/<body>.yaml (DATA-records-motion-rules) ---

const MatchSchema = z
  .strictObject({
    question: z.string().min(1).max(300).optional(),
    question_pattern: PatternSchema.optional(),
    procedure: PatternSchema.optional(),
    measure_types: z.array(z.enum(MEASURE_TYPES)).min(1).optional(),
    statute: z.enum(FAST_TRACK_STATUTES).optional(),
  })
  .refine(
    (match) => Object.values(match).some((value) => value !== undefined),
    'a match holds at least one key',
  );

const MotionRuleSchema = z
  .strictObject({
    id: KebabSchema,
    match: MatchSchema,
    kind: z.enum(ROLL_CALL_KINDS),
    fast_track_statute: z.enum(FAST_TRACK_STATUTES).optional(),
  })
  .superRefine((rule, ctx) => {
    if ((rule.kind === 'fast_track') !== (rule.fast_track_statute !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['fast_track_statute'],
        message: 'fast_track_statute is given exactly when the kind is fast_track',
      });
    }
  });

const StatutesSchema = z.strictObject(
  Object.fromEntries(
    FAST_TRACK_STATUTES.map((code) => [code, z.array(PatternSchema).min(1).optional()]),
  ) as Record<FastTrackStatute, z.ZodOptional<z.ZodArray<typeof PatternSchema>>>,
);

export const MotionRulesFileSchema = z
  .strictObject({
    body: z.string().refine((key) => parseBodyKey(key) !== null, 'not a body key'),
    version: VersionSchema,
    statutes: StatutesSchema.optional(),
    rules: z.array(MotionRuleSchema).min(1).max(200),
    default: z.literal('unknown'),
  })
  .superRefine((file, ctx) => {
    const ids = new Set<string>();
    const named = new Set<FastTrackStatute>();
    file.rules.forEach((rule, i) => {
      if (ids.has(rule.id)) {
        ctx.addIssue({ code: 'custom', path: ['rules', i, 'id'], message: 'duplicate rule id' });
      }
      ids.add(rule.id);
      for (const [key, code] of [
        ['match', rule.match.statute],
        ['fast_track_statute', rule.fast_track_statute],
      ] as const) {
        if (code === undefined) continue;
        named.add(code);
        if (file.statutes?.[code] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: key === 'match' ? ['rules', i, 'match', 'statute'] : ['rules', i, key],
            message: 'the statute has no entry in statutes',
          });
        }
      }
    });
    if (named.size === 0 && file.statutes !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['statutes'],
        message: 'a file whose rules name no statute has no statutes block',
      });
    }
  });
export type MotionRulesFile = z.infer<typeof MotionRulesFileSchema>;

/** Every `data/records/motion-rules/<body>.yaml` by body key; `__fixtures__/` is never read. */
export async function loadMotionRules(
  dir: string = dataDir(),
): Promise<ReadonlyMap<string, MotionRulesFile>> {
  const folder = join(dir, MOTION_RULES_DIR);
  const out = new Map<string, MotionRulesFile>();
  await loadEach(await yamlFiles(folder), async (name) => {
    const path = join(folder, name);
    const label = labelFor(path);
    const file = parseChecked(await readFile(path, 'utf8'), label, MotionRulesFileSchema);
    if (name !== `${file.body}.yaml`) {
      throw new DataFileError([`${label}: body: the file is not named after its body`]);
    }
    out.set(file.body, freeze(file));
  });
  return out;
}

// --- data/rubric/<issue id>.yaml (DATA-rubric) ---

const PhraseSchema = (max: number) => z.string().min(1).max(max);
const NullablePhrase = (max: number) => PhraseSchema(max).nullable();
const ScanTermSchema = z
  .string()
  .max(60)
  .regex(/^[A-Z0-9]+(?: [A-Z0-9]+)*$/, 'not upper-case whole words with single spaces')
  .refine(
    (term) => !FORBIDDEN_SCAN_TERMS.test(term.toUpperCase().replace(/[^\p{L}\p{N} ]/gu, '')),
    'a gun, abortion or crypto term is on no list',
  );

const FamilySchema = z.strictObject({
  id: z.string().refine((key) => parseFamilyKey(key) !== null, 'not a family key'),
  topic_name: PhraseSchema(80),
  effect_phrase: PhraseSchema(120),
  reverse_phrase: PhraseSchema(120),
  outcome_name: PhraseSchema(120),
  topic_name_es: NullablePhrase(80),
  effect_phrase_es: NullablePhrase(120),
  reverse_phrase_es: NullablePhrase(120),
  outcome_name_es: NullablePhrase(120),
  exclusions: z.array(z.string().min(1).max(300)).max(10),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/, 'not an ISO 3166-1 alpha-2 code')
    .nullable(),
  audit_full: z.boolean(),
  sort: z.int().min(1).max(99),
  version: VersionSchema,
  examples: z.strictObject({
    counted: z
      .array(z.string().refine((key) => parseMeasureKey(key) !== null, 'not a measure key'))
      .max(20),
    not_counted: z
      .array(z.string().refine((key) => parseMeasureKey(key) !== null, 'not a measure key'))
      .max(20),
  }),
});

const MoneySchema = z
  .strictObject({
    subject: z.string().min(1).max(300),
    scan_terms: z.array(ScanTermSchema).max(200),
    exclusions: z.array(ScanTermSchema).max(200),
    approved_on: IsoDateSchema.nullable(),
  })
  .refine(
    (money) => money.approved_on === null || money.scan_terms.length > 0,
    'an approved money block has at least one scan term',
  );

/** Every rule a phrase breaks: L-never-used's scan and the party words. */
function phraseProblems(text: string, locale: 'en' | 'es'): string[] {
  const rules = scanRubricPhrase(text, locale).map((finding) => finding.rule);
  if (PARTY_PATTERN.test(text)) {
    rules.push('party');
  }
  return [...new Set(rules)];
}

export const RubricFileSchema = z
  .strictObject({
    issue: IssueIdSchema,
    version: VersionSchema,
    topic_name: PhraseSchema(80),
    topic_name_es: NullablePhrase(80),
    families: z.array(FamilySchema).min(1).max(99),
    money: MoneySchema.optional(),
  })
  .superRefine((file, ctx) => {
    const phrase = (path: PropertyKey[], text: string | null, locale: 'en' | 'es') => {
      if (text === null) return;
      for (const rule of phraseProblems(text, locale)) {
        ctx.addIssue({ code: 'custom', path, message: `rubric phrase rule ${rule}` });
      }
    };
    phrase(['topic_name'], file.topic_name, 'en');
    phrase(['topic_name_es'], file.topic_name_es, 'es');
    const sorts = new Set<number>();
    const ids = new Set<string>();
    file.families.forEach((family, i) => {
      const at = (key: string): PropertyKey[] => ['families', i, key];
      if (parseFamilyKey(family.id)?.issueId !== file.issue) {
        ctx.addIssue({
          code: 'custom',
          path: at('id'),
          message: "not a family of the file's issue",
        });
      }
      if (ids.has(family.id)) {
        ctx.addIssue({ code: 'custom', path: at('id'), message: 'duplicate family id' });
      }
      ids.add(family.id);
      if (sorts.has(family.sort)) {
        ctx.addIssue({ code: 'custom', path: at('sort'), message: 'duplicate sort' });
      }
      sorts.add(family.sort);
      for (const key of [
        'topic_name',
        'effect_phrase',
        'reverse_phrase',
        'outcome_name',
      ] as const) {
        phrase(at(key), family[key], 'en');
        phrase(at(`${key}_es`), family[`${key}_es`], 'es');
      }
    });
  });
export type RubricFile = z.infer<typeof RubricFileSchema>;

/** Problems a rubric file has against data/issues.yaml: a directed issue's heading is its goal name. */
export function checkRubricFile(
  file: RubricFile,
  issueNames: ReadonlyMap<string, string>,
): readonly string[] {
  const name = issueNames.get(file.issue);
  if (
    DIRECTED_ISSUES.has(file.issue) &&
    name !== undefined &&
    name.trim().toLowerCase() === file.topic_name.trim().toLowerCase()
  ) {
    return ["topic_name: the topic name is the issue's goal name, not a neutral topic name"];
  }
  return [];
}

const IssueNamesSchema = z.array(z.looseObject({ id: z.string(), name: z.string() }));

async function loadIssueNames(dir: string): Promise<ReadonlyMap<string, string>> {
  const path = join(dir, 'issues.yaml');
  const rows = parseYamlWith(await readFile(path, 'utf8'), labelFor(path), IssueNamesSchema);
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** Every `data/rubric/<issue id>.yaml` by issue id; an absent folder is an empty map. */
export async function loadRubricFiles(
  dir: string = dataDir(),
): Promise<ReadonlyMap<string, RubricFile>> {
  const folder = join(dir, RUBRIC_DIR);
  const files = await yamlFiles(folder);
  const out = new Map<string, RubricFile>();
  if (files.length === 0) {
    return out;
  }
  const issueNames = await loadIssueNames(dir);
  await loadEach(files, async (name) => {
    const path = join(folder, name);
    const label = labelFor(path);
    const file = parseChecked(await readFile(path, 'utf8'), label, RubricFileSchema);
    const problems = [...checkRubricFile(file, issueNames)];
    if (name !== `${file.issue}.yaml`) {
      problems.push('issue: the file is not named after its issue');
    }
    if (problems.length > 0) {
      throw new DataFileError(problems.map((problem) => `${label}: ${problem}`));
    }
    out.set(file.issue, freeze(file));
  });
  return out;
}

// --- data/records/screen-keywords.yaml (DATA-records-screen-keywords) ---

export const ScreenKeywordsFileSchema = z
  .array(
    z.strictObject({
      issue: IssueIdSchema,
      keywords: z.array(PatternSchema).min(1).max(200),
      negatives: z.array(PatternSchema).max(200),
    }),
  )
  .max(ISSUE_IDS.length)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.issue)) {
        ctx.addIssue({ code: 'custom', path: [i, 'issue'], message: 'duplicate issue' });
      }
      seen.add(row.issue);
    });
  });
export type ScreenKeywordsFile = z.infer<typeof ScreenKeywordsFileSchema>;

/** The screen keywords; null when the file is absent. */
export async function loadScreenKeywords(
  dir: string = dataDir(),
): Promise<ScreenKeywordsFile | null> {
  const path = join(dir, SCREEN_KEYWORDS_FILE);
  const text = await readIfPresent(path);
  return text === null
    ? null
    : freeze(parseChecked(text, labelFor(path), ScreenKeywordsFileSchema));
}

// --- data/funding/fec-mapping/source.json (DATA-funding-fec-mapping) ---

export const FecMappingSourceSchema = z.strictObject({
  project: z.string().min(1).max(100),
  version: z.string().regex(/^[0-9a-f]{40}$/, 'not a 40-character commit id'),
  url: z.url({ protocol: /^https$/ }),
  licence: z.string().min(1).max(100),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'not a lower-case SHA-256'),
});
export type FecMappingSource = z.infer<typeof FecMappingSourceSchema>;

/** The mapping file's `source.json`, checked against `mapping.json`'s hash; null when absent. */
export async function loadFecMappingSource(
  dir: string = dataDir(),
): Promise<FecMappingSource | null> {
  const path = join(dir, FEC_MAPPING_DIR, 'source.json');
  const text = await readIfPresent(path);
  if (text === null) {
    return null;
  }
  const label = labelFor(path);
  const source = parseChecked(text, label, FecMappingSourceSchema);
  const mapping = await readFile(join(dir, FEC_MAPPING_DIR, 'mapping.json')).catch(
    (error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    },
  );
  if (mapping === null) {
    throw new DataFileError([`${label}: sha256: mapping.json is missing`]);
  }
  if (createHash('sha256').update(mapping).digest('hex') !== source.sha256) {
    throw new DataFileError([`${label}: sha256: mapping.json does not hash to it`]);
  }
  return freeze(source);
}
