// The record reference files (12a section 8; 12b 1.9): the motion rules, the rubric, the screen
// keywords, the fec-mapping source, the body registry, the label overrides, the corrections, the
// audits, the fairness signatures, the own-words sources, the aliases, the local salience list,
// the Legistar clients and the earlier offices. Strict schemas and one loader each; problems are
// reported by file and path, never by value.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ISSUE_IDS,
  IsoDateSchema,
  RefIdSchema,
  SafeUrlSchema,
  StateCodeSchema,
  text,
} from '@citizenrun/shared';
import { BodyKeySchema, HostPatternSchema, RecordScopeSchema } from '@citizenrun/shared/kinds';
import {
  FAST_TRACK_STATUTES,
  LABEL_STATUSES,
  MEASURE_TYPES,
  MEMBER_VOTE_OPTIONS,
  ROLL_CALL_KINDS,
  YES_MEANS,
  parseBodyKey,
  parseClaimKey,
  parseFamilyKey,
  parseMeasureKey,
  parseMeasureLabelKey,
  parseMemberVoteKey,
  parsePersonQuoteKey,
  scanRubricPhrase,
} from '@citizenrun/shared/record';
import type { FastTrackStatute } from '@citizenrun/shared/record';
import { z } from 'zod';
import {
  collectProblems,
  dataFileLabel,
  deepFreeze,
  isPlaceholder,
  parseDataFile,
  parseDataYaml,
  placeholderPaths,
  readIfPresentSync,
  yamlFilesSync,
} from './data-files-yaml.ts';
import { PersonKeySchema } from './data-files-funding.ts';
import { dataDir } from './paths.ts';
import { DataFileError, parseYamlWith } from './yaml.ts';

export { isPlaceholder, parseDataYaml, placeholderPaths };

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

/** The issues whose families the fairness signatures cover (O-43). */
export const FAIRNESS_ISSUES: readonly string[] = ['defund-israel', 'medicare-for-all'];

/** Scan terms whose subject is guns, abortion or crypto (L-34; DATA-rubric). */
export const FORBIDDEN_SCAN_TERMS =
  /\b(GUN|GUNS|FIREARM|FIREARMS|RIFLE|RIFLES|HANDGUN|HANDGUNS|AMMUNITION|NRA|SECOND AMENDMENT|ABORTION|ABORTIONS|PRO LIFE|PROLIFE|PRO CHOICE|PROCHOICE|REPRODUCTIVE|CRYPTO|CRYPTOCURRENCY|CRYPTOCURRENCIES|BITCOIN|BLOCKCHAIN|DIGITAL ASSET|DIGITAL ASSETS|STABLECOIN|STABLECOINS)\b/;

const MOTION_RULES_DIR = join('records', 'motion-rules');
const RUBRIC_DIR = 'rubric';
const SCREEN_KEYWORDS_FILE = join('records', 'screen-keywords.yaml');
const FEC_MAPPING_DIR = join('funding', 'fec-mapping');
const BODIES_FILE = join('records', 'bodies.yaml');
const LABEL_OVERRIDES_FILE = join('records', 'label-overrides.yaml');
const CORRECTIONS_FILE = join('records', 'corrections.yaml');
const AUDITS_DIR = join('records', 'audits');
const FAIRNESS_FILE = join('records', 'fairness.yaml');
const OWN_WORDS_SOURCES_FILE = join('records', 'own-words-sources.yaml');
const OFFICE_TYPES_FILE = 'office-types.yaml';
const ALIASES_DIR = join('records', 'aliases');
const LOCAL_SALIENCE_FILE = join('records', 'local-salience.yaml');
const LEGISTAR_CLIENTS_FILE = join('records', 'legistar-clients.yaml');
const PRIOR_OFFICE_FILE = join('records', 'prior-office.yaml');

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
const UuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'not a lower-case uuid');
const FamilyKeySchema = z
  .string()
  .max(120)
  .refine((key) => parseFamilyKey(key) !== null, 'not a family key');
const MeasureKeySchema = z
  .string()
  .max(600)
  .refine((key) => parseMeasureKey(key) !== null, 'not a measure key');

function issue(ctx: z.RefinementCtx, path: PropertyKey[], message: string): void {
  ctx.addIssue({ code: 'custom', path, message });
}

/** Adds an issue at `[i, ...field]` for each row whose key was seen on an earlier row. */
function onePer<T>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  ctx: z.RefinementCtx,
  field: PropertyKey[],
  message: string,
): void {
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    const key = keyOf(row);
    if (seen.has(key)) issue(ctx, [i, ...field], message);
    seen.add(key);
  });
}

function readFile(path: string): string {
  return readFileSync(path, 'utf8');
}

/** One file under `dataDir`, parsed and validated; null when it is absent. */
function loadOptional<T>(dir: string, file: string, schema: z.ZodType<T>): T | null {
  const path = join(dir, file);
  const textValue = readIfPresentSync(path);
  return textValue === null ? null : deepFreeze(parseDataFile(textValue, path, schema));
}

// --- data/records/motion-rules/<body>.yaml (DATA-records-motion-rules) ---

const MatchSchema = z
  .strictObject({
    question: z.string().min(1).max(300).optional(),
    question_pattern: PatternSchema.optional(),
    measure_title_pattern: PatternSchema.optional(),
    procedure: PatternSchema.optional(),
    measure_types: z.array(z.enum(MEASURE_TYPES)).min(1).optional(),
    statute: z.enum(FAST_TRACK_STATUTES).optional(),
  })
  .refine(
    (match) => Object.values(match).some((value) => value !== undefined),
    'a match holds at least one key',
  )
  .refine(
    (match) =>
      match.measure_title_pattern === undefined ||
      match.question !== undefined ||
      match.question_pattern !== undefined,
    'a title pattern must qualify a question',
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
      issue(
        ctx,
        ['fast_track_statute'],
        'fast_track_statute is given exactly when the kind is fast_track',
      );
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
        issue(ctx, ['rules', i, 'id'], 'duplicate rule id');
      }
      ids.add(rule.id);
      for (const [key, code] of [
        ['match', rule.match.statute],
        ['fast_track_statute', rule.fast_track_statute],
      ] as const) {
        if (code === undefined) continue;
        named.add(code);
        if (file.statutes?.[code] === undefined) {
          issue(
            ctx,
            key === 'match' ? ['rules', i, 'match', 'statute'] : ['rules', i, key],
            'the statute has no entry in statutes',
          );
        }
      }
    });
    if (named.size === 0 && file.statutes !== undefined) {
      issue(ctx, ['statutes'], 'a file whose rules name no statute has no statutes block');
    }
  });
export type MotionRulesFile = z.infer<typeof MotionRulesFileSchema>;

/** Every `<dataDir>/records/motion-rules/<body>.yaml` by body key; `__fixtures__/` is never read. */
export function loadMotionRulesSync(dir: string): ReadonlyMap<string, MotionRulesFile> {
  const folder = join(dir, MOTION_RULES_DIR);
  const out = new Map<string, MotionRulesFile>();
  collectProblems(yamlFilesSync(folder), (name) => {
    const path = join(folder, name);
    const file = parseDataFile(readFile(path), path, MotionRulesFileSchema);
    if (name !== `${file.body}.yaml`) {
      throw new DataFileError([
        `${dataFileLabel(path)}: body: the file is not named after its body`,
      ]);
    }
    out.set(file.body, deepFreeze(file));
  });
  return out;
}

/** Every `data/records/motion-rules/<body>.yaml` by body key; `__fixtures__/` is never read. */
export function loadMotionRules(
  dir: string = dataDir(),
): Promise<ReadonlyMap<string, MotionRulesFile>> {
  return Promise.resolve().then(() => loadMotionRulesSync(dir));
}

// --- data/rubric/<issue id>.yaml (DATA-rubric) ---

const PhraseSchema = (max: number) => z.string().min(1).max(max);
const NullablePhrase = (max: number) => PhraseSchema(max).nullable();

/** Upper-case letters, digits and single spaces, at most 60 characters, never a gun, abortion or crypto term (L-34). */
export const ScanTermSchema = z
  .string()
  .max(60)
  .regex(/^[A-Z0-9]+( [A-Z0-9]+)*$/, 'not upper-case whole words with single spaces')
  .refine(
    (term) => !FORBIDDEN_SCAN_TERMS.test(term.toUpperCase().replace(/[^\p{L}\p{N} ]/gu, '')),
    'a gun, abortion or crypto term is on no list',
  );

const FamilySchema = z.strictObject({
  id: FamilyKeySchema,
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
    counted: z.array(MeasureKeySchema).max(20),
    not_counted: z.array(MeasureKeySchema).max(20),
  }),
});

/** The issue's money subject, scan terms and exclusions; `approved_on` null while it is a draft. */
export const RubricMoneyBlockSchema = z
  .strictObject({
    subject: text(300),
    scan_terms: z.array(ScanTermSchema).max(200),
    exclusions: z.array(ScanTermSchema).max(100),
    approved_on: IsoDateSchema.nullable(),
  })
  .refine(
    (money) => money.approved_on === null || money.scan_terms.length > 0,
    'an approved money block has at least one scan term',
  );

/** Every rule a phrase breaks: L-never-used's scan and the party words. */
function phraseProblems(phrase: string, locale: 'en' | 'es'): string[] {
  const rules = scanRubricPhrase(phrase, locale).map((finding) => finding.rule);
  if (PARTY_PATTERN.test(phrase)) {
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
    // Required in every file; an empty draft until the owner approves one (DATA-rubric).
    money: RubricMoneyBlockSchema,
  })
  .superRefine((file, ctx) => {
    const phrase = (path: PropertyKey[], value: string | null, locale: 'en' | 'es') => {
      if (value === null) return;
      for (const rule of phraseProblems(value, locale)) {
        issue(ctx, path, `rubric phrase rule ${rule}`);
      }
    };
    phrase(['topic_name'], file.topic_name, 'en');
    phrase(['topic_name_es'], file.topic_name_es, 'es');
    const sorts = new Set<number>();
    const ids = new Set<string>();
    file.families.forEach((family, i) => {
      const at = (key: string): PropertyKey[] => ['families', i, key];
      if (parseFamilyKey(family.id)?.issueId !== file.issue) {
        issue(ctx, at('id'), "not a family of the file's issue");
      }
      if (ids.has(family.id)) {
        issue(ctx, at('id'), 'duplicate family id');
      }
      ids.add(family.id);
      if (sorts.has(family.sort)) {
        issue(ctx, at('sort'), 'duplicate sort');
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

function loadIssueNames(dir: string): ReadonlyMap<string, string> {
  const path = join(dir, 'issues.yaml');
  const rows = parseYamlWith(readFile(path), dataFileLabel(path), IssueNamesSchema);
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** Every `<dataDir>/rubric/<issue id>.yaml` by issue id; an absent folder is an empty map. */
export function loadRubricFilesSync(dir: string): ReadonlyMap<string, RubricFile> {
  const folder = join(dir, RUBRIC_DIR);
  const files = yamlFilesSync(folder);
  const out = new Map<string, RubricFile>();
  if (files.length === 0) {
    return out;
  }
  const issueNames = loadIssueNames(dir);
  collectProblems(files, (name) => {
    const path = join(folder, name);
    const label = dataFileLabel(path);
    const file = parseDataFile(readFile(path), path, RubricFileSchema);
    const problems = [...checkRubricFile(file, issueNames)];
    if (name !== `${file.issue}.yaml`) {
      problems.push('issue: the file is not named after its issue');
    }
    if (problems.length > 0) {
      throw new DataFileError(problems.map((problem) => `${label}: ${problem}`));
    }
    out.set(file.issue, deepFreeze(file));
  });
  return out;
}

/** Every `data/rubric/<issue id>.yaml` by issue id; an absent folder is an empty map. */
export function loadRubricFiles(dir: string = dataDir()): Promise<ReadonlyMap<string, RubricFile>> {
  return Promise.resolve().then(() => loadRubricFilesSync(dir));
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
    onePer(rows, (row) => row.issue, ctx, ['issue'], 'duplicate issue');
  });
export type ScreenKeywordsFile = z.infer<typeof ScreenKeywordsFileSchema>;

/** The screen keywords under `dataDir`; null when the file is absent. */
export function loadScreenKeywordsSync(dir: string): ScreenKeywordsFile | null {
  return loadOptional(dir, SCREEN_KEYWORDS_FILE, ScreenKeywordsFileSchema);
}

/** The screen keywords; null when the file is absent. */
export function loadScreenKeywords(dir: string = dataDir()): Promise<ScreenKeywordsFile | null> {
  return Promise.resolve().then(() => loadScreenKeywordsSync(dir));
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
export function loadFecMappingSource(dir: string = dataDir()): Promise<FecMappingSource | null> {
  return Promise.resolve().then(() => {
    const path = join(dir, FEC_MAPPING_DIR, 'source.json');
    const textValue = readIfPresentSync(path);
    if (textValue === null) {
      return null;
    }
    const label = dataFileLabel(path);
    const source = parseDataFile(textValue, path, FecMappingSourceSchema);
    const mappingPath = join(dir, FEC_MAPPING_DIR, 'mapping.json');
    const mapping = readIfPresentSync(mappingPath) === null ? null : readFileSync(mappingPath);
    if (mapping === null) {
      throw new DataFileError([`${label}: sha256: mapping.json is missing`]);
    }
    if (createHash('sha256').update(mapping).digest('hex') !== source.sha256) {
      throw new DataFileError([`${label}: sha256: mapping.json does not hash to it`]);
    }
    return deepFreeze(source);
  });
}

// --- data/records/bodies.yaml (DATA-records-bodies) ---

const NullableHttpsSchema = SafeUrlSchema.nullable();

const RecordsBodyEntrySchema = z
  .strictObject({
    key: BodyKeySchema,
    name: text(200),
    tier: z.enum(['congress', 'state', 'local']),
    scope: RecordScopeSchema,
    state: StateCodeSchema.nullable(),
    office_type_ids: z.array(RefIdSchema).min(1).max(10),
    jurisdiction: text(200).nullable(),
    legistar_client: KebabSchema.nullable(),
    source: z.enum([
      'voteview',
      'openstates',
      'legistar',
      'civicclerk',
      'socrata',
      'chicago-elms',
      'montgomery-md-votes',
      'none',
    ]),
    screen: z.enum(['on', 'off']).nullable(),
    clerk_contact_url: NullableHttpsSchema,
    coverage: z.enum(['votes', 'no_vote_data', 'documents_only', 'no_recorded_votes']),
    coverage_reason: text(500).nullable(),
    stage_target: z.enum(['off', 'listed', 'directed']),
    window_from: IsoDateSchema.nullable(),
    minutes_url: NullableHttpsSchema,
    official_hosts: z.array(HostPatternSchema).min(1).max(20),
    sort: z.int().min(0).max(100_000),
  })
  .superRefine((entry, ctx) => {
    const chamber = parseBodyKey(entry.key);
    if (entry.tier === 'congress') {
      if (chamber?.scope !== 'US') issue(ctx, ['key'], 'not a body key of Congress');
      if (entry.scope !== 'US') issue(ctx, ['scope'], 'a Congress body has scope US');
    } else if (entry.tier === 'state') {
      if (chamber === null || chamber.scope === 'US') {
        issue(ctx, ['key'], 'not a body key of a state chamber');
      } else if (chamber.scope !== entry.scope) {
        issue(ctx, ['scope'], "the scope is not the body key's state");
      }
    } else if (!entry.key.startsWith('legistar:')) {
      issue(ctx, ['key'], 'not a body key of a local body');
    }
    if (entry.tier === 'state' && entry.source !== 'openstates' && entry.source !== 'none') {
      issue(ctx, ['source'], 'a state body is read from openstates or none');
    }
    if (entry.tier === 'local') {
      if (entry.jurisdiction === null) {
        issue(
          ctx,
          ['jurisdiction'],
          'a local body has its jurisdiction (record_bodies_scope_check)',
        );
      }
      if (entry.legistar_client === null) {
        issue(ctx, ['legistar_client'], 'a local body has its client (record_bodies_scope_check)');
      } else if (entry.key !== `legistar:${entry.legistar_client}`) {
        issue(ctx, ['key'], 'the key is legistar:<legistar_client> (record_bodies_scope_check)');
      }
      if (
        !['legistar', 'civicclerk', 'socrata', 'chicago-elms', 'montgomery-md-votes'].includes(
          entry.source,
        )
      ) {
        issue(
          ctx,
          ['source'],
          'a local body is read from legistar, civicclerk, socrata, chicago-elms or montgomery-md-votes',
        );
      }
    }
    if ((entry.state === null) !== (entry.tier === 'congress')) {
      issue(ctx, ['state'], 'state is null exactly when the tier is congress');
    } else if (entry.state !== null && entry.state !== entry.scope) {
      issue(ctx, ['state'], 'state equals the scope');
    }
    if (entry.tier !== 'local') {
      if (entry.jurisdiction !== null)
        issue(ctx, ['jurisdiction'], 'null unless the tier is local');
      if (entry.legistar_client !== null) {
        issue(ctx, ['legistar_client'], 'null unless the tier is local');
      }
    }
    if ((entry.screen !== null) !== (entry.tier === 'state')) {
      issue(ctx, ['screen'], 'screen is set for a state body and null otherwise');
    }
    if ((entry.coverage_reason === null) !== (entry.coverage === 'votes')) {
      issue(ctx, ['coverage_reason'], 'coverage_reason is null exactly when the coverage is votes');
    }
    if (entry.tier === 'local' && entry.stage_target === 'directed') {
      issue(ctx, ['stage_target'], 'a local body is never directed (record_bodies_local_check)');
    }
  });
export type RecordsBodyEntry = z.infer<typeof RecordsBodyEntrySchema>;

export const RecordsBodiesFileSchema = z
  .array(RecordsBodyEntrySchema)
  .max(1000)
  .superRefine((rows, ctx) => {
    onePer(rows, (row) => row.key, ctx, ['key'], 'duplicate body key');
    onePer(rows, (row) => String(row.sort), ctx, ['sort'], 'duplicate sort');
  });
export type RecordsBodiesFile = z.infer<typeof RecordsBodiesFileSchema>;

const OfficeTypeIdsSchema = z.array(z.looseObject({ id: RefIdSchema }));

/** The body registry; null when absent. Office type ids are checked when office-types.yaml exists. */
export function loadRecordsBodies(dir: string): readonly RecordsBodyEntry[] | null {
  const bodies = loadOptional(dir, BODIES_FILE, RecordsBodiesFileSchema);
  const typesPath = join(dir, OFFICE_TYPES_FILE);
  const typesText = readIfPresentSync(typesPath);
  if (bodies === null || typesText === null) {
    return bodies;
  }
  const known = new Set(
    parseYamlWith(typesText, dataFileLabel(typesPath), OfficeTypeIdsSchema).map((row) => row.id),
  );
  const label = dataFileLabel(join(dir, BODIES_FILE));
  const problems: string[] = [];
  bodies.forEach((entry, i) => {
    entry.office_type_ids.forEach((id, j) => {
      if (!known.has(id)) {
        problems.push(
          `${label}: [${String(i)}].office_type_ids[${String(j)}]: not an office type of data/office-types.yaml`,
        );
      }
    });
  });
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  return bodies;
}

// --- data/records/label-overrides.yaml (DATA-records-label-overrides) ---

/** The `label_changes` reasons a durable label correction may carry. */
export const LABEL_OVERRIDE_REASONS = [
  'rubric_edit',
  'new_text_version',
  'audit_correction',
  'dispute_upheld',
  'source_correction',
  'owner_review',
] as const;

const LabelOverrideEntrySchema = z
  .strictObject({
    label: z
      .string()
      .max(600)
      .refine((key) => parseMeasureLabelKey(key) !== null, 'not a measure-label key'),
    action: z.enum(['set', 'withdraw']),
    fields: z
      .strictObject({
        yes_means: z.enum(YES_MEANS).nullable().optional(),
        clean: z.enum(['clean', 'mixed']).optional(),
        status: z.enum(LABEL_STATUSES).optional(),
      })
      .nullable(),
    reason: z.enum(LABEL_OVERRIDE_REASONS),
    report_id: UuidSchema.nullable(),
    override_id: UuidSchema.nullable(),
    decided_on: IsoDateSchema,
  })
  .superRefine((entry, ctx) => {
    if (entry.action === 'set') {
      const named =
        entry.fields === null
          ? 0
          : Object.values(entry.fields).filter((value) => value !== undefined).length;
      if (named === 0) issue(ctx, ['fields'], 'set names at least one of yes_means, clean, status');
    } else if (entry.fields !== null) {
      issue(ctx, ['fields'], 'withdraw has fields null');
    }
  });
export type LabelOverrideEntry = z.infer<typeof LabelOverrideEntrySchema>;

export const LabelOverridesFileSchema = z
  .array(LabelOverrideEntrySchema)
  .max(10_000)
  .superRefine((rows, ctx) => {
    onePer(rows, (row) => row.label, ctx, ['label'], 'one entry per label');
  });
export type LabelOverridesFile = z.infer<typeof LabelOverridesFileSchema>;

// --- data/records/corrections.yaml (DATA-records-corrections) ---

const RecordsCorrectionEntrySchema = z
  .strictObject({
    target: z.enum(['member_vote', 'person_quote']),
    key: z.string().min(1).max(600),
    action: z.enum(['set', 'withdraw']),
    option: z.enum(MEMBER_VOTE_OPTIONS).nullable(),
    report_id: UuidSchema.nullable(),
    override_id: UuidSchema.nullable(),
    decided_on: IsoDateSchema,
  })
  .superRefine((entry, ctx) => {
    if (entry.target === 'member_vote') {
      if (parseMemberVoteKey(entry.key) === null) issue(ctx, ['key'], 'not a member-vote key');
      if (entry.action === 'set' && entry.option === null) {
        issue(ctx, ['option'], 'set gives the option');
      }
      if (entry.action === 'withdraw' && entry.option !== null) {
        issue(ctx, ['option'], 'withdraw has option null');
      }
    } else {
      if (parsePersonQuoteKey(entry.key) === null) issue(ctx, ['key'], 'not a person-quote key');
      if (entry.action !== 'withdraw') issue(ctx, ['action'], 'a quote is only withdrawn');
      if (entry.option !== null) issue(ctx, ['option'], 'a quote correction has option null');
    }
  });
export type RecordsCorrectionEntry = z.infer<typeof RecordsCorrectionEntrySchema>;

export const RecordsCorrectionsFileSchema = z
  .array(RecordsCorrectionEntrySchema)
  .max(10_000)
  .superRefine((rows, ctx) => {
    onePer(
      rows,
      (row) => `${row.target}\n${row.key}`,
      ctx,
      ['key'],
      'one entry per target and key',
    );
  });
export type RecordsCorrectionsFile = z.infer<typeof RecordsCorrectionsFileSchema>;

// --- data/records/audits/<body key>.yaml (DATA-records-audits) ---

const AuditLabelSchema = z.strictObject({
  label: z
    .string()
    .max(600)
    .refine((key) => parseMeasureLabelKey(key) !== null, 'not a measure-label key'),
  verdict: z.enum(['correct', 'error']),
});

const AuditRunSchema = z
  .strictObject({
    run_id: UuidSchema,
    drawn_on: IsoDateSchema,
    rubric_version: z.string().regex(/^\d{4}\.\d+$/, 'not a version YYYY.n'),
    recall_by: z.enum(['agent', 'owner']),
    labels: z.array(AuditLabelSchema).max(1000),
    lines: z
      .array(
        z.strictObject({
          claim: z
            .string()
            .max(600)
            .refine((key) => parseClaimKey(key) !== null, 'not a claim key'),
          verdict: z.boolean(),
        }),
      )
      .max(100),
    recall: z
      .array(
        z.strictObject({
          measure: MeasureKeySchema,
          belongs_under: IssueIdSchema.nullable(),
        }),
      )
      .max(30),
    composition_signed_on: IsoDateSchema.nullable(),
    result: z.enum(['passed', 'failed', 'in_progress']),
    monthly: z
      .array(
        z.strictObject({ drawn_on: IsoDateSchema, labels: z.array(AuditLabelSchema).max(1000) }),
      )
      .max(1000),
  })
  .superRefine((run, ctx) => {
    // PC12A-47: an agent's run is the recall check only and never passes.
    if (run.recall_by !== 'agent') return;
    if (run.labels.length > 0) issue(ctx, ['labels'], "an agent's run has no labels");
    if (run.lines.length > 0) issue(ctx, ['lines'], "an agent's run has no lines");
    if (run.monthly.length > 0) issue(ctx, ['monthly'], "an agent's run has no monthly draws");
    if (run.composition_signed_on !== null) {
      issue(ctx, ['composition_signed_on'], "an agent's run has composition_signed_on null");
    }
    if (run.result !== 'in_progress') {
      issue(ctx, ['result'], "an agent's run is in_progress and never passed or failed");
    }
  });

export const RecordsAuditsFileSchema = z
  .strictObject({
    body: BodyKeySchema,
    runs: z.array(AuditRunSchema).max(1000),
  })
  .superRefine((file, ctx) => {
    onePer(file.runs, (run) => run.run_id, ctx, ['runs'], 'duplicate run_id');
  });
export type RecordsAuditsFile = z.infer<typeof RecordsAuditsFileSchema>;

/** The body key an audit file's stem names: `:` is written `_` (`legistar_<client>`). */
export function auditBodyKeyOfStem(stem: string): string {
  return stem.startsWith('legistar_') ? `legistar:${stem.slice('legistar_'.length)}` : stem;
}

/** Every `<dataDir>/records/audits/<body>.yaml` by body key; an absent folder is an empty map. */
export function loadRecordsAudits(dir: string): ReadonlyMap<string, RecordsAuditsFile> {
  const folder = join(dir, AUDITS_DIR);
  const out = new Map<string, RecordsAuditsFile>();
  // A state's minutes draws (`minutes-<ST>.yaml`, DATA-records-minutes-audits) have their own loader.
  const bodyFiles = yamlFilesSync(folder).filter((name) => !/^minutes-[A-Z]{2}\.yaml$/.test(name));
  collectProblems(bodyFiles, (name) => {
    const path = join(folder, name);
    const file = parseDataFile(readFile(path), path, RecordsAuditsFileSchema);
    if (auditBodyKeyOfStem(name.slice(0, -'.yaml'.length)) !== file.body) {
      throw new DataFileError([
        `${dataFileLabel(path)}: body: the file is not named after its body`,
      ]);
    }
    out.set(file.body, deepFreeze(file));
  });
  return out;
}

// --- data/records/fairness.yaml (DATA-records-fairness) ---

export const RecordsFairnessFileSchema = z
  .array(z.strictObject({ family: FamilyKeySchema, signed_on: IsoDateSchema }))
  .max(1000)
  .superRefine((rows, ctx) => {
    onePer(rows, (row) => row.family, ctx, ['family'], 'one signature per family');
  });
export type RecordsFairnessFile = z.infer<typeof RecordsFairnessFileSchema>;

// --- data/records/own-words-sources.yaml (DATA-records-own-words-sources) ---

export const OwnWordsSourcesFileSchema = z
  .array(
    z.strictObject({
      person: PersonKeySchema,
      urls: z.array(SafeUrlSchema).min(1).max(10),
      source_kind: z.enum(['campaign_site', 'filed_questionnaire']),
      reviewed_on: IsoDateSchema,
    }),
  )
  .max(100_000)
  .superRefine((rows, ctx) => {
    onePer(
      rows,
      (row) => `${row.person}\n${row.source_kind}`,
      ctx,
      ['person'],
      'one entry per person and source kind',
    );
  });
export type OwnWordsSourcesFile = z.infer<typeof OwnWordsSourcesFileSchema>;
export type OwnWordsSourcesEntry = OwnWordsSourcesFile[number];

// --- data/records/aliases/<ST>.yaml (DATA-records-aliases) ---

const PEOPLE_KEY = /^(bioguide|openstates|wikidata|irs990|roster):\S/;

/** A people key (F9); never `filing:`. */
const PeopleKeySchema = z
  .string()
  .min(1)
  .max(600)
  .refine((key) => PEOPLE_KEY.test(key), 'not a people key');

/** How the readers match a source's name: NFC, trimmed, each run of whitespace one space. */
export function aliasNameKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

export const RecordsAliasesFileSchema = z
  .array(z.strictObject({ source_name: z.string().min(1).max(200), person: PeopleKeySchema }))
  .max(20_000)
  .superRefine((rows, ctx) => {
    onePer(
      rows,
      (row) => aliasNameKey(row.source_name),
      ctx,
      ['source_name'],
      'one entry per source name',
    );
  });
export type RecordsAliasesFile = z.infer<typeof RecordsAliasesFileSchema>;

/** Every `<dataDir>/records/aliases/<stem>.yaml` by file stem; `checkRecordsFiles` checks the stems. */
export function loadRecordsAliases(dir: string): ReadonlyMap<string, RecordsAliasesFile> {
  const folder = join(dir, ALIASES_DIR);
  const out = new Map<string, RecordsAliasesFile>();
  collectProblems(yamlFilesSync(folder), (name) => {
    const path = join(folder, name);
    out.set(
      name.slice(0, -'.yaml'.length),
      deepFreeze(parseDataFile(readFile(path), path, RecordsAliasesFileSchema)),
    );
  });
  return out;
}

// --- data/records/local-salience.yaml (DATA-records-local-salience) ---

export const LocalSalienceFileSchema = z
  .array(
    z.strictObject({
      family: FamilyKeySchema,
      patterns: z
        .array(
          z
            .string()
            .min(1)
            .max(300)
            .refine(compiles, 'not a regular expression that compiles with flags iu'),
        )
        .min(1)
        .max(50),
    }),
  )
  .max(100)
  .superRefine((rows, ctx) => {
    onePer(rows, (row) => row.family, ctx, ['family'], 'one entry per family');
  });
export type LocalSalienceFile = z.infer<typeof LocalSalienceFileSchema>;

// --- data/records/legistar-clients.yaml (DATA-records-legistar-clients) ---

/** A jurisdiction key in the forms of B-jurisdictions' `source_key`. */
const JurisdictionKeySchema = z
  .string()
  .max(600)
  .regex(
    /^(census:\d{6}|coop:\d{1,10}|party:[A-Z]{2}:\d{5}:[a-z][a-z0-9_]{0,39}|state:[A-Z]{2})$/,
    'not a jurisdiction key',
  );

/** A name list of the executive actions key: 1 to 20 distinct names, each as the client writes it. */
const LegistarNamesSchema = z
  .array(z.string().min(1).max(200))
  .min(1)
  .max(20)
  .superRefine((names, ctx) => {
    const seen = new Set<string>();
    names.forEach((name, i) => {
      if (name.trim() !== name) issue(ctx, [i], 'a name is written without surrounding spaces');
      if (seen.has(name)) issue(ctx, [i], 'names are distinct');
      seen.add(name);
    });
  });

/** The `executive_actions` key of a client: its verified veto statuses and action names. */
export const LegistarExecutiveActionsSchema = z.strictObject({
  veto_status_names: LegistarNamesSchema,
  veto_action_names: LegistarNamesSchema,
  verified_on: IsoDateSchema,
});
export type LegistarExecutiveActions = z.infer<typeof LegistarExecutiveActionsSchema>;

const LegistarClientSchema = z
  .strictObject({
    client: z
      .string()
      .max(63)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'not a client slug'),
    jurisdiction: JurisdictionKeySchema,
    body: BodyKeySchema,
    office_type_ids: z.array(RefIdSchema).min(1).max(10),
    // Only action names verified as final are listed; an unknown action is never final.
    action_rules: z
      .array(z.strictObject({ action_name: z.string().min(1).max(200), final: z.literal(true) }))
      .min(1)
      .max(100),
    from: IsoDateSchema,
    // PIPE-records-executive: the client's verified veto statuses and history action names, each
    // as the client writes it; absent for a client with none.
    executive_actions: LegistarExecutiveActionsSchema.optional(),
  })
  .superRefine((entry, ctx) => {
    if (entry.body !== `legistar:${entry.client}`) {
      issue(ctx, ['body'], 'body is legistar:<client>');
    }
    const ids = new Set<string>();
    entry.office_type_ids.forEach((id, i) => {
      if (ids.has(id)) issue(ctx, ['office_type_ids', i], 'office type ids are distinct');
      ids.add(id);
    });
    const actions = new Set<string>();
    entry.action_rules.forEach((rule, i) => {
      if (actions.has(rule.action_name)) {
        issue(ctx, ['action_rules', i, 'action_name'], 'one rule per action name');
      }
      actions.add(rule.action_name);
    });
  });

export const LegistarClientsFileSchema = z
  .array(LegistarClientSchema)
  .max(2000)
  .superRefine((rows, ctx) => {
    onePer(rows, (row) => row.client, ctx, ['client'], 'one entry per client');
  });
export type LegistarClientsFile = z.infer<typeof LegistarClientsFileSchema>;

// --- data/records/prior-office.yaml (DATA-records-prior-office) ---

export const PriorOfficeFileSchema = z
  .array(
    z
      .strictObject({
        person: PeopleKeySchema,
        earlier_person: PeopleKeySchema,
        body: BodyKeySchema,
        from: IsoDateSchema,
        to: IsoDateSchema,
        reviewed_on: IsoDateSchema,
      })
      .refine((entry) => entry.from <= entry.to, {
        message: 'from is on or before to',
        path: ['to'],
      }),
  )
  .max(20_000)
  .superRefine((rows, ctx) => {
    onePer(
      rows,
      (row) => `${row.person}\n${row.body}\n${row.from}`,
      ctx,
      ['from'],
      'one entry per person, body and from',
    );
  });
export type PriorOfficeFile = z.infer<typeof PriorOfficeFileSchema>;

// --- the records files together ---

export type RecordsFiles = {
  /** `data/records/bodies.yaml`; null until it exists (`records.bodies_missing` for the ingest stages). */
  readonly bodies: readonly RecordsBodyEntry[] | null;
  readonly motionRules: ReadonlyMap<string, MotionRulesFile>;
  readonly screenKeywords: ScreenKeywordsFile | null;
  readonly labelOverrides: LabelOverridesFile | null;
  readonly corrections: RecordsCorrectionsFile | null;
  readonly audits: ReadonlyMap<string, RecordsAuditsFile>;
  readonly fairness: RecordsFairnessFile | null;
  readonly ownWordsSources: OwnWordsSourcesFile | null;
} & Partial<RecordsLocalFiles>;

/** The aliases, salience, clients and earlier-office files; a caller that builds its own RecordsFiles may leave them out. */
export type RecordsLocalFiles = {
  /** `data/records/aliases/<stem>.yaml` by file stem; empty when the folder is absent. */
  readonly aliases: ReadonlyMap<string, RecordsAliasesFile>;
  /** `data/records/local-salience.yaml`; null when absent. */
  readonly localSalience: LocalSalienceFile | null;
  /** `data/records/legistar-clients.yaml`; null when absent. */
  readonly legistarClients: LegistarClientsFile | null;
  /** `data/records/prior-office.yaml`; null when absent. */
  readonly priorOffice: PriorOfficeFile | null;
};

/** What the loader returns: every records file, the aliases, salience, clients and earlier-office files included. */
export type LoadedRecordsFiles = RecordsFiles & RecordsLocalFiles;

/** `load()`, or `fallback` with its problems added to `problems` when it throws DataFileError. */
function attempt<T>(problems: string[], load: () => T, fallback: T): T {
  try {
    return load();
  } catch (error) {
    if (!(error instanceof DataFileError)) {
      throw error;
    }
    problems.push(...error.problems);
    return fallback;
  }
}

type OwnFiles = Omit<LoadedRecordsFiles, 'motionRules' | 'screenKeywords'>;

/** The files only this loader reads (the motion rules and screen keywords have their own). */
function loadRecordsOwnFiles(dir: string, problems: string[]): OwnFiles {
  return {
    bodies: attempt(problems, () => loadRecordsBodies(dir), null),
    labelOverrides: attempt(
      problems,
      () => loadOptional(dir, LABEL_OVERRIDES_FILE, LabelOverridesFileSchema),
      null,
    ),
    corrections: attempt(
      problems,
      () => loadOptional(dir, CORRECTIONS_FILE, RecordsCorrectionsFileSchema),
      null,
    ),
    audits: attempt(problems, () => loadRecordsAudits(dir), new Map()),
    fairness: attempt(
      problems,
      () => loadOptional(dir, FAIRNESS_FILE, RecordsFairnessFileSchema),
      null,
    ),
    ownWordsSources: attempt(
      problems,
      () => loadOptional(dir, OWN_WORDS_SOURCES_FILE, OwnWordsSourcesFileSchema),
      null,
    ),
    aliases: attempt(problems, () => loadRecordsAliases(dir), new Map()),
    localSalience: attempt(
      problems,
      () => loadOptional(dir, LOCAL_SALIENCE_FILE, LocalSalienceFileSchema),
      null,
    ),
    legistarClients: attempt(
      problems,
      () => loadOptional(dir, LEGISTAR_CLIENTS_FILE, LegistarClientsFileSchema),
      null,
    ),
    priorOffice: attempt(
      problems,
      () => loadOptional(dir, PRIOR_OFFICE_FILE, PriorOfficeFileSchema),
      null,
    ),
  };
}

/** The records files under `<dataDir>/records/`; one DataFileError lists every problem. */
export function loadRecordsDir(dir: string): LoadedRecordsFiles {
  const problems: string[] = [];
  const motionRules = attempt(problems, () => loadMotionRulesSync(dir), new Map());
  const screenKeywords = attempt(problems, () => loadScreenKeywordsSync(dir), null);
  const own = loadRecordsOwnFiles(dir, problems);
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  return { ...own, motionRules, screenKeywords };
}

/**
 * Reads and validates the records files under `<repoRoot>/data/`. An absent file is null and an
 * absent folder an empty map, so other stages' commands keep running. Every caller under
 * `pipeline/` passes `repoRoot()` of `pipeline/lib/paths.ts`, or a test's folder.
 */
export function loadRecordsFiles(repoRoot: string): LoadedRecordsFiles {
  return loadRecordsDir(join(repoRoot, 'data'));
}

/** A cross-file problem: the file, the path of the value inside it, and what is wrong; never a value. */
export type DataFileFinding = {
  readonly file: string;
  readonly path: string;
  readonly message: string;
};

export type RecordsCheckContext = {
  /** The rubric files by issue id (`loadRubricFiles`). */
  readonly rubric: ReadonlyMap<string, RubricFile>;
  /** The ids of `data/office-types.yaml`; the Legistar clients' office types are checked when given. */
  readonly officeTypeIds?: ReadonlySet<string>;
};

/** The finding of a Congress or state `votes` body with no motion-rule file. */
export const RULE_FILE_MISSING = 'a votes body of Congress or a state needs its motion-rule file';

/**
 * The cross-file rules of the records files: a motion-rule file's and an audit file's body is a
 * key of bodies.yaml; a label override's family is a family of its issue's rubric file; a
 * fairness family is a family of `defund-israel` or `medicare-for-all` in the rubric. Also: a
 * body has a motion-rule file exactly when its tier is congress or state and
 * its coverage is votes (a local body never has one); a local votes body has its Legistar clients
 * entry; a clients entry whose body bodies.yaml lists names a local body with that client; the
 * clients' office types are office types; no two local bodies (or clients) seat one office type of
 * one jurisdiction; an earlier office's body is a body; a salience family
 * is a rubric family; an aliases file is named after an upper-case state code.
 */
export function checkRecordsFiles(
  files: RecordsFiles,
  context: RecordsCheckContext,
): DataFileFinding[] {
  const findings: DataFileFinding[] = [];
  const bodyKeys = files.bodies === null ? null : new Set(files.bodies.map((entry) => entry.key));
  const families = new Map<string, string>();
  for (const [issueId, file] of context.rubric) {
    for (const family of file.families) families.set(family.id, issueId);
  }
  if (bodyKeys !== null) {
    for (const body of files.motionRules.keys()) {
      if (!bodyKeys.has(body)) {
        findings.push({
          file: `data/records/motion-rules/${body}.yaml`,
          path: 'body',
          message: 'not a key of data/records/bodies.yaml',
        });
      }
    }
  }
  for (const body of files.audits.keys()) {
    if (bodyKeys === null || !bodyKeys.has(body)) {
      findings.push({
        file: `data/records/audits/${body.replace(':', '_')}.yaml`,
        path: 'body',
        message: 'not a key of data/records/bodies.yaml',
      });
    }
  }
  (files.labelOverrides ?? []).forEach((entry, i) => {
    const familyId = parseMeasureLabelKey(entry.label)?.familyId ?? null;
    if (familyId !== null && !families.has(familyId)) {
      findings.push({
        file: 'data/records/label-overrides.yaml',
        path: `[${String(i)}].label`,
        message: "the family is not a family of its issue's rubric file",
      });
    }
  });
  (files.fairness ?? []).forEach((entry, i) => {
    const issueId = families.get(entry.family);
    if (issueId === undefined || !FAIRNESS_ISSUES.includes(issueId)) {
      findings.push({
        file: 'data/records/fairness.yaml',
        path: `[${String(i)}].family`,
        message: 'not a family of defund-israel or medicare-for-all in the rubric',
      });
    }
  });
  findings.push(...checkLocalFiles(files, context, families));
  return findings;
}

/** The cross-file rules of the bodies, clients, earlier-office, salience and aliases files. */
function checkLocalFiles(
  files: RecordsFiles,
  context: RecordsCheckContext,
  families: ReadonlyMap<string, string>,
): DataFileFinding[] {
  const findings: DataFileFinding[] = [];
  const at = (file: string, path: string, message: string) => {
    findings.push({ file, path, message });
  };
  const bodies = files.bodies ?? [];
  const bodyByKey = new Map(bodies.map((entry) => [entry.key, entry]));
  const clients = files.legistarClients ?? [];
  const clientBodies = new Set(clients.map((entry) => entry.body));
  bodies.forEach((entry, i) => {
    const path = `[${String(i)}]`;
    const hasRules = files.motionRules.has(entry.key);
    if (entry.tier === 'local') {
      if (hasRules)
        at('data/records/bodies.yaml', `${path}.key`, 'a local body has no motion-rule file');
      if (entry.coverage === 'votes' && !clientBodies.has(entry.key)) {
        at(
          'data/records/bodies.yaml',
          `${path}.coverage`,
          'a local votes body needs its data/records/legistar-clients.yaml entry',
        );
      }
      return;
    }
    if (entry.coverage === 'votes' && !hasRules) {
      at('data/records/bodies.yaml', `${path}.coverage`, RULE_FILE_MISSING);
    }
    if (entry.coverage !== 'votes' && hasRules) {
      at(
        'data/records/bodies.yaml',
        `${path}.coverage`,
        'only a votes body has a motion-rule file',
      );
    }
  });
  clients.forEach((entry, i) => {
    const path = `[${String(i)}]`;
    const body = bodyByKey.get(entry.body);
    if (body !== undefined && (body.tier !== 'local' || body.legistar_client !== entry.client)) {
      at(
        'data/records/legistar-clients.yaml',
        `${path}.body`,
        'the body is a local body of data/records/bodies.yaml with this client',
      );
    }
    const known = context.officeTypeIds;
    entry.office_type_ids.forEach((id, j) => {
      if (known !== undefined && !known.has(id)) {
        at(
          'data/records/legistar-clients.yaml',
          `${path}.office_type_ids[${String(j)}]`,
          'not an office type of data/office-types.yaml',
        );
      }
    });
  });
  // One local body per jurisdiction and office type: two would seat the same offices and list
  // each record twice (12a T-record_bodies, "Which offices sit in a body"). Where a city's own
  // vote set or CivicClerk tenant (12a 1.3) and a Legistar client read one council, the named
  // set's body stays and the Legistar client's is the finding; otherwise the later entry is.
  const sourceOf = (key: string, client: string | null): string =>
    bodyByKey.get(key)?.source ??
    (client !== null && /^(socrata|civicclerk)-/.test(client) ? 'other' : 'legistar');
  const twice = (
    entries: readonly {
      key: string;
      client: string | null;
      jurisdiction: string | null;
      types: readonly string[];
    }[],
  ): number[] => {
    const flagged = new Set<number>();
    entries.forEach((a, i) => {
      entries.forEach((b, j) => {
        if (j <= i || a.jurisdiction === null || a.jurisdiction !== b.jurisdiction) return;
        if (!a.types.some((type) => b.types.includes(type))) return;
        const aLegistar = sourceOf(a.key, a.client) === 'legistar';
        const bLegistar = sourceOf(b.key, b.client) === 'legistar';
        flagged.add(aLegistar && !bLegistar ? i : j);
      });
    });
    return [...flagged].sort((x, y) => x - y);
  };
  const localBodies = bodies.flatMap((entry, i) =>
    entry.tier === 'local'
      ? [
          {
            i,
            key: entry.key,
            client: entry.legistar_client,
            jurisdiction: entry.jurisdiction,
            types: entry.office_type_ids,
          },
        ]
      : [],
  );
  for (const k of twice(localBodies)) {
    at(
      'data/records/bodies.yaml',
      `[${String(localBodies[k]?.i ?? k)}].jurisdiction`,
      'another local body seats the same office type of this jurisdiction',
    );
  }
  const clientEntries = clients.map((entry) => ({
    key: entry.body,
    client: entry.client,
    jurisdiction: entry.jurisdiction,
    types: entry.office_type_ids,
  }));
  for (const k of twice(clientEntries)) {
    at(
      'data/records/legistar-clients.yaml',
      `[${String(k)}].jurisdiction`,
      'another client seats the same office type of this jurisdiction',
    );
  }
  (files.priorOffice ?? []).forEach((entry, i) => {
    if (!bodyByKey.has(entry.body)) {
      at(
        'data/records/prior-office.yaml',
        `[${String(i)}].body`,
        'not a key of data/records/bodies.yaml',
      );
    }
  });
  (files.localSalience ?? []).forEach((entry, i) => {
    if (!families.has(entry.family)) {
      at(
        'data/records/local-salience.yaml',
        `[${String(i)}].family`,
        'not a family of a file in data/rubric/',
      );
    }
  });
  for (const stem of (files.aliases ?? new Map<string, RecordsAliasesFile>()).keys()) {
    if (!/^[A-Z]{2}$/.test(stem)) {
      at(
        `data/records/aliases/${stem}.yaml`,
        'stem',
        'the file is not named after an upper-case state code',
      );
    }
  }
  return findings;
}

/** The ids of `<dir>/office-types.yaml`; undefined when the file is absent. */
function officeTypeIdsOf(dir: string): ReadonlySet<string> | undefined {
  const path = join(dir, OFFICE_TYPES_FILE);
  const textValue = readIfPresentSync(path);
  if (textValue === null) return undefined;
  return new Set(
    parseYamlWith(textValue, dataFileLabel(path), OfficeTypeIdsSchema).map((row) => row.id),
  );
}

/**
 * The start-of-command check of the records files this module adds (the motion rules, rubric and
 * screen keywords have their own entries): every file valid, then the cross-file rules once the
 * files they read are valid.
 */
export function validateRecordsDir(dir: string): Promise<null> {
  return Promise.resolve().then(() => {
    const problems: string[] = [];
    const own = loadRecordsOwnFiles(dir, problems);
    if (problems.length > 0) {
      throw new DataFileError(problems);
    }
    let motionRules: ReadonlyMap<string, MotionRulesFile>;
    let rubric: ReadonlyMap<string, RubricFile>;
    try {
      motionRules = loadMotionRulesSync(dir);
      rubric = loadRubricFilesSync(dir);
    } catch (error) {
      // Their own loaders report them; the cross-file rules wait until they are valid.
      if (error instanceof DataFileError) return null;
      throw error;
    }
    const officeTypeIds = officeTypeIdsOf(dir);
    const findings = checkRecordsFiles(
      { ...own, motionRules, screenKeywords: null },
      officeTypeIds === undefined ? { rubric } : { rubric, officeTypeIds },
    ).filter(
      // A votes chamber with no rule file is held off with reason no_rule_file by the records
      // stages; until every listed chamber's file is committed this finding does not stop a command.
      (finding) => finding.message !== RULE_FILE_MISSING,
    );
    if (findings.length > 0) {
      throw new DataFileError(
        findings.map((finding) => `${finding.file}: ${finding.path}: ${finding.message}`),
      );
    }
    return null;
  });
}
