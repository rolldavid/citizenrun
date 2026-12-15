// The donor category measurement, rules part (D-946; `spike-donors --part rules`). One stream of a
// cycle's `indiv` file through the fetcher, never stored: each row is classified in memory by the
// draft rules and only per-category cents and row counts are kept. On a 5% committee sample
// (fnv1a32(CMTE_ID) % 20 = 0) the distinct employer and occupation texts are also held in memory,
// each with its distinct contributors counted up to five by a salted hash of name and ZIP code
// (D-946); the salt is drawn per run and never written. What is written holds no text, no name and
// no count of contributors: cents, row counts and counts of texts only (INV-75).
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { fnv1a32 } from '../../crawl/watch.ts';
import { loadSources } from '../../lib/data-files.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readYamlFile } from '../../lib/yaml.ts';
import { readZipSequential } from '../../lib/zip-stream.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import {
  FEC_INDIV_DATASET,
  INDIV_MAX_BYTES,
  IndivFieldListError,
  IndivStreamError,
  indivUrl,
} from '../../sources/fec/indiv-stream.ts';

export const SPIKE_DIR = join('pipeline', 'spike', 'donor-categories');
export const DRAFT_RULES_FILE = join(SPIKE_DIR, 'draft-rules.yaml');
/** Where the measurement's figures go: git-ignored, no text in them. */
export const EVIDENCE_DIR = join('.review-evidence', 'donor-categories');

/** The committee sample: one committee in twenty (L-hash). */
export const SAMPLE_MOD = 20;
/** Distinct contributors per text are counted up to this many (D-946, SMALL_GROUP_MIN). */
export const FIVE = 5;
/** More bad lines than this share fail the measurement (as the bulk readers do). */
export const BAD_LINE_LIMIT = 0.001;
/** The classification memo of a field is cleared when it holds this many texts. */
const MEMO_LIMIT = 1_000_000;

const CODE = /^(naics-[0-9]{2,6}(-[0-9]{2})?|ig-[a-z]+(-[a-z]+)*|st-[a-z]+(-[a-z]+)*)$/;
const WORDS = z.string().regex(/^[A-Z0-9]+( [A-Z0-9]+)*$/);
const DAY = z.iso.date();

const BasisSchema = z.union([
  z.strictObject({ source: z.literal('fec-indiv'), field: z.literal('OCCUPATION'), read_on: DAY }),
  z.strictObject({
    source: z.literal('census-naics-index-2022'),
    naics: z.string().regex(/^\d{2,6}$/),
    index_entry: z.string().min(1).max(300).nullable(),
    read_on: DAY.nullable(),
  }),
]);

const PhraseRuleSchema = z.strictObject({
  id: z.string().regex(/^[eo]-[a-z]+(-[a-z]+)*$/),
  phrases: z.array(WORDS).min(1).max(40),
  code: z.string().regex(CODE),
  basis: BasisSchema,
});

const TypeSchema = z.strictObject({
  code: z.string().regex(/^[0-9]{2}[A-Z]?$/),
  description: z.string().min(1).max(400),
});

export const DraftRulesSchema = z
  .strictObject({
    draft_version: z.string().min(1).max(40),
    categories: z
      .array(
        z.strictObject({
          code: z.string().regex(CODE),
          kind: z.enum(['industry', 'interest_group', 'status']),
          label: z.string().min(1).max(200),
        }),
      )
      .min(1)
      .max(64),
    uninformative: z.array(WORDS).min(1),
    legal_forms: z.array(WORDS).min(1),
    stop_words: z.array(WORDS).min(1),
    status_rules: z
      .array(
        z.strictObject({
          code: z.string().regex(/^st-[a-z]+(-[a-z]+)*$/),
          occupation_exact: z.array(WORDS).min(1),
          employer_exact: z.array(WORDS),
          basis: BasisSchema,
        }),
      )
      .min(1),
    employer_rules: z.array(PhraseRuleSchema),
    occupation_rules: z.array(PhraseRuleSchema),
    indiv_transaction_types: z.strictObject({
      include: z.array(TypeSchema).min(1),
      exclude: z.array(TypeSchema),
    }),
  })
  .superRefine((rules, ctx) => {
    const codes = new Set(rules.categories.map((category) => category.code));
    if (codes.size !== rules.categories.length) {
      ctx.addIssue({ code: 'custom', message: 'a category code is listed twice' });
    }
    const used = [
      ...rules.status_rules.map((rule) => rule.code),
      ...rules.employer_rules.map((rule) => rule.code),
      ...rules.occupation_rules.map((rule) => rule.code),
    ];
    for (const code of used) {
      if (!codes.has(code)) {
        ctx.addIssue({ code: 'custom', message: `a rule names ${code}, which is not a category` });
      }
    }
    const ids = [...rules.employer_rules, ...rules.occupation_rules].map((rule) => rule.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', message: 'a rule id is used twice' });
    }
    const types = [
      ...rules.indiv_transaction_types.include,
      ...rules.indiv_transaction_types.exclude,
    ];
    if (new Set(types.map((type) => type.code)).size !== types.length) {
      ctx.addIssue({ code: 'custom', message: 'a transaction type is both included and excluded' });
    }
  });
export type DraftRules = z.infer<typeof DraftRulesSchema>;

export async function loadDraftRules(
  path: string = join(repoRoot(), DRAFT_RULES_FILE),
): Promise<DraftRules> {
  return readYamlFile(path, DraftRulesSchema);
}

/** Upper case, every character but a letter or digit to a space, spaces collapsed. */
export function normaliseText(raw: string, drop: ReadonlySet<string> | null = null): string {
  const words = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((word) => word !== '' && (drop === null || !drop.has(word)));
  return words.join(' ');
}

/** What the rules say of one text of one field. */
export type TextRule =
  | { readonly kind: 'empty' }
  | { readonly kind: 'uninformative' }
  | { readonly kind: 'status'; readonly code: string }
  | { readonly kind: 'rule'; readonly code: string; readonly ruleId: string }
  | { readonly kind: 'none' };

export type Method = 'status' | 'employer' | 'occupation';
export type RowClass =
  | { readonly code: string; readonly method: Method; readonly ruleId: string | null }
  | { readonly code: null; readonly bothUninformative: boolean };

export type Field = 'employer' | 'occupation';

/** The compiled draft rules: a text's rule per field, and a row's category in the order of D-946: status, employer, occupation. */
export type Classifier = {
  readonly normalise: (field: Field, raw: string) => string;
  readonly textRule: (field: Field, normalised: string) => TextRule;
  readonly classifyRow: (employerRaw: string, occupationRaw: string) => RowClass;
};

function phraseMatch(
  rules: DraftRules['employer_rules'],
): (text: string) => { code: string; ruleId: string } | null {
  const compiled = rules.map((rule) => ({
    code: rule.code,
    ruleId: rule.id,
    phrases: rule.phrases.map((phrase) => ` ${phrase} `),
  }));
  return (text) => {
    const padded = ` ${text} `;
    for (const rule of compiled) {
      if (rule.phrases.some((phrase) => padded.includes(phrase))) {
        return { code: rule.code, ruleId: rule.ruleId };
      }
    }
    return null;
  };
}

export function compileRules(rules: DraftRules): Classifier {
  const legalForms = new Set(rules.legal_forms);
  const uninformative = new Set(rules.uninformative);
  const status: Record<Field, Map<string, string>> = { employer: new Map(), occupation: new Map() };
  for (const rule of rules.status_rules) {
    for (const text of rule.occupation_exact) status.occupation.set(text, rule.code);
    for (const text of rule.employer_exact) status.employer.set(text, rule.code);
  }
  const phrase: Record<Field, ReturnType<typeof phraseMatch>> = {
    employer: phraseMatch(rules.employer_rules),
    occupation: phraseMatch(rules.occupation_rules),
  };
  const normalise = (field: Field, raw: string): string =>
    normaliseText(raw, field === 'employer' ? legalForms : null);
  const textRule = (field: Field, text: string): TextRule => {
    if (text === '') return { kind: 'empty' };
    const statusCode = status[field].get(text);
    if (statusCode !== undefined) return { kind: 'status', code: statusCode };
    if (uninformative.has(text)) return { kind: 'uninformative' };
    const match = phrase[field](text);
    return match === null ? { kind: 'none' } : { kind: 'rule', ...match };
  };
  const memo: Record<Field, Map<string, TextRule>> = { employer: new Map(), occupation: new Map() };
  const ruleOfRaw = (field: Field, raw: string): TextRule => {
    const map = memo[field];
    const known = map.get(raw);
    if (known !== undefined) return known;
    const rule = textRule(field, normalise(field, raw));
    if (map.size >= MEMO_LIMIT) map.clear();
    map.set(raw, rule);
    return rule;
  };
  const classifyRow = (employerRaw: string, occupationRaw: string): RowClass => {
    const occupation = ruleOfRaw('occupation', occupationRaw);
    const employer = ruleOfRaw('employer', employerRaw);
    if (occupation.kind === 'status') {
      return { code: occupation.code, method: 'status', ruleId: null };
    }
    if (employer.kind === 'status') {
      return { code: employer.code, method: 'status', ruleId: null };
    }
    if (employer.kind === 'rule') {
      return { code: employer.code, method: 'employer', ruleId: employer.ruleId };
    }
    if (occupation.kind === 'rule') {
      return { code: occupation.code, method: 'occupation', ruleId: occupation.ruleId };
    }
    const silent = (rule: TextRule): boolean =>
      rule.kind === 'empty' || rule.kind === 'uninformative';
    return { code: null, bothUninformative: silent(employer) && silent(occupation) };
  };
  return { normalise, textRule, classifyRow };
}

const COLUMNS = [
  'CMTE_ID',
  'TRANSACTION_TP',
  'ENTITY_TP',
  'NAME',
  'ZIP_CODE',
  'EMPLOYER',
  'OCCUPATION',
  'TRANSACTION_DT',
  'TRANSACTION_AMT',
  'MEMO_CD',
] as const;
export type DonorFieldIndex = { readonly count: number } & {
  readonly [K in (typeof COLUMNS)[number]]: number;
};

/** The positions of the columns the measurement reads, from the verified `fec-indiv` fields. */
export function donorFieldIndex(fields: readonly string[]): DonorFieldIndex {
  const index: Record<string, number> = { count: fields.length };
  for (const column of COLUMNS) {
    const at = fields.indexOf(column);
    if (at < 0) throw new IndivFieldListError(`the fec-indiv field list lacks ${column}`);
    index[column] = at;
  }
  return index as DonorFieldIndex;
}

type Sum = { cents: number; rows: number };
type TextStat = {
  /** Salted contributor hashes until five are seen; null from then on. */
  hashes: Set<string> | null;
  cents: number;
  /** The earliest month the text was used, as yyyymm; 0 when no date was read. */
  first: number;
  readonly rule: TextRule;
};

export type MeasureState = {
  readonly classifier: Classifier;
  readonly include: ReadonlySet<string>;
  readonly salt: Buffer;
  readonly lines: { total: number; bad: number; memo: number; entity: number; amount: number };
  readonly excludedTypes: Map<string, number>;
  readonly kept: Sum;
  readonly categories: Map<string, Sum & { byMethod: Record<Method, Sum> }>;
  readonly rules: Map<string, Sum>;
  readonly notClassified: Sum & { bothUninformativeRows: number };
  readonly sample: {
    committees: Set<string>;
    readonly kept: Sum;
    readonly texts: Record<Field, Map<string, TextStat>>;
  };
  readonly sampleOf: Map<string, boolean>;
};

export function newMeasureState(rules: DraftRules, salt: Buffer = randomBytes(16)): MeasureState {
  return {
    classifier: compileRules(rules),
    include: new Set(rules.indiv_transaction_types.include.map((type) => type.code)),
    salt,
    lines: { total: 0, bad: 0, memo: 0, entity: 0, amount: 0 },
    excludedTypes: new Map(),
    kept: { cents: 0, rows: 0 },
    categories: new Map(),
    rules: new Map(),
    notClassified: { cents: 0, rows: 0, bothUninformativeRows: 0 },
    sample: {
      committees: new Set(),
      kept: { cents: 0, rows: 0 },
      texts: { employer: new Map(), occupation: new Map() },
    },
    sampleOf: new Map(),
  };
}

function add(sum: Sum, cents: number): void {
  sum.cents += cents;
  sum.rows += 1;
}

function inSample(state: MeasureState, committee: string): boolean {
  let known = state.sampleOf.get(committee);
  if (known === undefined) {
    known = fnv1a32(committee) % SAMPLE_MOD === 0;
    state.sampleOf.set(committee, known);
  }
  return known;
}

/** yyyymm of an MMDDYYYY date, or 0. */
function monthOf(raw: string): number {
  if (!/^\d{8}$/.test(raw)) return 0;
  const month = Number(raw.slice(0, 2));
  const year = Number(raw.slice(4, 8));
  return month >= 1 && month <= 12 ? year * 100 + month : 0;
}

function noteText(
  state: MeasureState,
  field: Field,
  raw: string,
  contributor: string,
  cents: number,
  month: number,
): void {
  const classifier = state.classifier;
  const text = classifier.normalise(field, raw);
  if (text === '') return;
  const map = state.sample.texts[field];
  let stat = map.get(text);
  if (stat === undefined) {
    stat = { hashes: new Set(), cents: 0, first: month, rule: classifier.textRule(field, text) };
    map.set(text, stat);
  }
  stat.cents += cents;
  if (month !== 0 && (stat.first === 0 || month < stat.first)) stat.first = month;
  if (stat.hashes !== null) {
    stat.hashes.add(contributor);
    if (stat.hashes.size >= FIVE) stat.hashes = null;
  }
}

/** Folds one line, split on `|`. Nothing of the line is kept but sums, counts and the sample's texts. */
export function foldDonorLine(
  state: MeasureState,
  fields: readonly string[],
  index: DonorFieldIndex,
): void {
  state.lines.total += 1;
  if (fields.length !== index.count) {
    state.lines.bad += 1;
    return;
  }
  const cell = (at: number): string => (fields[at] ?? '').trim();
  if (cell(index.MEMO_CD) === 'X') {
    state.lines.memo += 1;
    return;
  }
  const type = cell(index.TRANSACTION_TP);
  if (!state.include.has(type)) {
    state.excludedTypes.set(type, (state.excludedTypes.get(type) ?? 0) + 1);
    return;
  }
  if (cell(index.ENTITY_TP) !== 'IND') {
    state.lines.entity += 1;
    return;
  }
  let cents: number;
  try {
    cents = parseCents(cell(index.TRANSACTION_AMT));
  } catch (error) {
    if (!(error instanceof AmountFormatError)) throw error;
    state.lines.amount += 1;
    return;
  }
  const employer = cell(index.EMPLOYER);
  const occupation = cell(index.OCCUPATION);
  add(state.kept, cents);
  const found = state.classifier.classifyRow(employer, occupation);
  if (found.code === null) {
    add(state.notClassified, cents);
    if (found.bothUninformative) state.notClassified.bothUninformativeRows += 1;
  } else {
    let category = state.categories.get(found.code);
    if (category === undefined) {
      const zero = (): Sum => ({ cents: 0, rows: 0 });
      category = {
        cents: 0,
        rows: 0,
        byMethod: { status: zero(), employer: zero(), occupation: zero() },
      };
      state.categories.set(found.code, category);
    }
    add(category, cents);
    add(category.byMethod[found.method], cents);
    if (found.ruleId !== null) {
      let rule = state.rules.get(found.ruleId);
      if (rule === undefined) {
        rule = { cents: 0, rows: 0 };
        state.rules.set(found.ruleId, rule);
      }
      add(rule, cents);
    }
  }
  const committee = cell(index.CMTE_ID);
  if (!inSample(state, committee)) return;
  state.sample.committees.add(committee);
  add(state.sample.kept, cents);
  const contributor = createHash('sha256')
    .update(state.salt)
    .update(`${cell(index.NAME).toUpperCase()}|${cell(index.ZIP_CODE).slice(0, 5)}`)
    .digest('hex')
    .slice(0, 16);
  const month = monthOf(cell(index.TRANSACTION_DT));
  noteText(state, 'employer', employer, contributor, cents, month);
  noteText(state, 'occupation', occupation, contributor, cents, month);
}

export async function foldDonorLines(
  state: MeasureState,
  body: Readable,
  index: DonorFieldIndex,
): Promise<void> {
  const lines = createInterface({ input: body, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (line !== '') foldDonorLine(state, line.split('|'), index);
    }
  } finally {
    lines.close();
  }
}

/** A text the model would be asked about: unclassified by the rules and used by five or more. */
export type EligibleText = {
  readonly field: Field;
  readonly text: string;
  readonly cents: number;
  readonly first: number;
};

function eligible(stat: TextStat): boolean {
  return stat.hashes === null;
}

function unclassified(stat: TextStat): boolean {
  return stat.rule.kind === 'none';
}

/** The sample's eligible unclassified texts, in memory only (the cost probe's population). */
export function eligibleTexts(state: MeasureState): EligibleText[] {
  const out: EligibleText[] = [];
  for (const field of ['employer', 'occupation'] as const) {
    for (const [text, stat] of state.sample.texts[field]) {
      if (eligible(stat) && unclassified(stat)) {
        out.push({ field, text, cents: stat.cents, first: stat.first });
      }
    }
  }
  return out;
}

/** Basis points of a part of a whole, rounded down; 0 for an empty whole. */
export function bp(part: number, whole: number): number {
  return whole <= 0 ? 0 : Math.floor((part * 10_000) / whole);
}

const SumOut = z.strictObject({ cents: z.int(), rows: z.int().min(0) });
const TextCounts = z.strictObject({
  distinct: z.int().min(0),
  eligible: z.int().min(0),
  eligible_unclassified: z.int().min(0),
  classified_by_rules: z.int().min(0),
});

/** `rules.json`: cents, rows and counts of texts; never a text, a name or a contributor count. */
export const RulesMeasurementSchema = z.strictObject({
  version: z.literal(1),
  cycle: z.int(),
  measured_at: z.iso.datetime(),
  draft_version: z.string(),
  edition: z.strictObject({
    url: z.string(),
    last_modified: z.string().nullable(),
    bytes: z.int().min(0),
  }),
  transaction_types: z.strictObject({
    include: z.array(z.string()),
    exclude: z.array(z.string()),
  }),
  lines: z.strictObject({
    total: z.int().min(0),
    bad: z.int().min(0),
    memo: z.int().min(0),
    other_entity: z.int().min(0),
    bad_amount: z.int().min(0),
    excluded_type: z.int().min(0),
  }),
  excluded_types: z.array(z.strictObject({ code: z.string(), rows: z.int().min(0) })),
  kept: SumOut,
  classified: SumOut.extend({ cents_bp: z.int(), rows_bp: z.int() }),
  by_method: z.strictObject({ status: SumOut, employer: SumOut, occupation: SumOut }),
  by_category: z.array(
    SumOut.extend({
      code: z.string(),
      cents_bp: z.int(),
      rows_bp: z.int(),
      by_method: z.strictObject({ status: SumOut, employer: SumOut, occupation: SumOut }),
    }),
  ),
  by_rule: z.array(SumOut.extend({ id: z.string() })),
  not_classified: SumOut.extend({ both_uninformative_rows: z.int().min(0) }),
  sample: z.strictObject({
    rule: z.literal('fnv1a32(CMTE_ID) % 20 = 0'),
    scale: z.literal(SAMPLE_MOD),
    committees: z.int().min(0),
    kept: SumOut,
    employer: TextCounts,
    occupation: TextCounts,
    eligible_unclassified_first_month: z.array(
      z.strictObject({
        month: z.string().regex(/^\d{4}-\d{2}$|^unknown$/),
        employer: z.int().min(0),
        occupation: z.int().min(0),
      }),
    ),
  }),
});
export type RulesMeasurement = z.infer<typeof RulesMeasurementSchema>;

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function textCounts(map: ReadonlyMap<string, TextStat>): z.infer<typeof TextCounts> {
  let eligibleCount = 0;
  let eligibleUnclassified = 0;
  let classified = 0;
  for (const stat of map.values()) {
    if (eligible(stat)) eligibleCount += 1;
    if (eligible(stat) && unclassified(stat)) eligibleUnclassified += 1;
    if (stat.rule.kind === 'status' || stat.rule.kind === 'rule') classified += 1;
  }
  return {
    distinct: map.size,
    eligible: eligibleCount,
    eligible_unclassified: eligibleUnclassified,
    classified_by_rules: classified,
  };
}

function monthLabel(yyyymm: number): string {
  return yyyymm === 0
    ? 'unknown'
    : `${String(Math.floor(yyyymm / 100))}-${String(yyyymm % 100).padStart(2, '0')}`;
}

/** The figures of a finished stream; validated so no field outside the schema can be written. */
export function rulesMeasurement(
  state: MeasureState,
  meta: {
    readonly cycle: number;
    readonly now: Date;
    readonly draftVersion: string;
    readonly excludeTypes: readonly string[];
    readonly edition: { url: string; lastModified: string | null; bytes: number };
  },
): RulesMeasurement {
  const methods = {
    status: { cents: 0, rows: 0 },
    employer: { cents: 0, rows: 0 },
    occupation: { cents: 0, rows: 0 },
  };
  const classified = { cents: 0, rows: 0 };
  const byCategory: RulesMeasurement['by_category'] = [];
  for (const [code, sum] of [...state.categories].sort(([a], [b]) => byText(a, b))) {
    classified.cents += sum.cents;
    classified.rows += sum.rows;
    for (const method of ['status', 'employer', 'occupation'] as const) {
      methods[method].cents += sum.byMethod[method].cents;
      methods[method].rows += sum.byMethod[method].rows;
    }
    byCategory.push({
      code,
      cents: sum.cents,
      rows: sum.rows,
      cents_bp: bp(sum.cents, state.kept.cents),
      rows_bp: bp(sum.rows, state.kept.rows),
      by_method: {
        status: { ...sum.byMethod.status },
        employer: { ...sum.byMethod.employer },
        occupation: { ...sum.byMethod.occupation },
      },
    });
  }
  const firstMonths = new Map<number, { employer: number; occupation: number }>();
  for (const text of eligibleTexts(state)) {
    const row = firstMonths.get(text.first) ?? { employer: 0, occupation: 0 };
    row[text.field] += 1;
    firstMonths.set(text.first, row);
  }
  const excludedType = [...state.excludedTypes.values()].reduce((sum, rows) => sum + rows, 0);
  return RulesMeasurementSchema.parse({
    version: 1,
    cycle: meta.cycle,
    measured_at: meta.now.toISOString(),
    draft_version: meta.draftVersion,
    edition: {
      url: meta.edition.url,
      last_modified: meta.edition.lastModified,
      bytes: meta.edition.bytes,
    },
    transaction_types: {
      include: [...state.include].sort(byText),
      exclude: [...meta.excludeTypes],
    },
    lines: {
      total: state.lines.total,
      bad: state.lines.bad,
      memo: state.lines.memo,
      other_entity: state.lines.entity,
      bad_amount: state.lines.amount,
      excluded_type: excludedType,
    },
    excluded_types: [...state.excludedTypes]
      .map(([code, rows]) => ({ code, rows }))
      .sort((a, b) => byText(a.code, b.code)),
    kept: { ...state.kept },
    classified: {
      ...classified,
      cents_bp: bp(classified.cents, state.kept.cents),
      rows_bp: bp(classified.rows, state.kept.rows),
    },
    by_method: methods,
    by_category: byCategory,
    by_rule: [...state.rules]
      .map(([id, sum]) => ({ id, cents: sum.cents, rows: sum.rows }))
      .sort((a, b) => b.cents - a.cents || byText(a.id, b.id)),
    not_classified: {
      cents: state.notClassified.cents,
      rows: state.notClassified.rows,
      both_uninformative_rows: state.notClassified.bothUninformativeRows,
    },
    sample: {
      rule: 'fnv1a32(CMTE_ID) % 20 = 0',
      scale: SAMPLE_MOD,
      committees: state.sample.committees.size,
      kept: { ...state.sample.kept },
      employer: textCounts(state.sample.texts.employer),
      occupation: textCounts(state.sample.texts.occupation),
      eligible_unclassified_first_month: [...firstMonths]
        .sort(([a], [b]) => a - b)
        .map(([month, row]) => ({ month: monthLabel(month), ...row })),
    },
  });
}

/** Drops every text, hash and memo the state holds. */
export function dropTexts(state: MeasureState): void {
  for (const field of ['employer', 'occupation'] as const) {
    for (const stat of state.sample.texts[field].values()) stat.hashes?.clear();
    state.sample.texts[field].clear();
  }
  state.sample.committees.clear();
  state.sampleOf.clear();
  state.salt.fill(0);
}

/** The `fec-indiv` URL pattern and the measurement's column index, from data/sources.yaml. */
export async function donorSource(): Promise<{ url: string; index: DonorFieldIndex }> {
  const entry = (await loadSources()).find((candidate) => candidate.id === FEC_INDIV_DATASET);
  if (entry?.fields === undefined) {
    throw new IndivFieldListError('data/sources.yaml has no verified field list for fec-indiv');
  }
  return { url: entry.url, index: donorFieldIndex(entry.fields) };
}

export type Edition = { url: string; lastModified: string | null; bytes: number };

/** Streams one cycle's `indiv<yy>.zip` once and folds its one entry into the state. */
export async function streamDonorCycle(
  ctx: RunContext,
  cycle: number,
  state: MeasureState,
): Promise<Edition> {
  const source = await donorSource();
  const url = indivUrl(source.url, cycle);
  let entries = 0;
  let lastModified: string | null = null;
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', maxBytes: INDIV_MAX_BYTES },
    async (body, meta) => {
      lastModified = meta.lastModified;
      await readZipSequential(body, async (_name, open) => {
        if (entries > 0) return 'stop';
        entries += 1;
        await foldDonorLines(state, open(), source.index);
        return 'consume';
      });
      return 'done';
    },
  );
  if (result.kind !== 'streamed') throw new IndivStreamError(result.kind);
  if (entries === 0) throw new IndivStreamError('no_entry');
  if (state.lines.bad > state.lines.total * BAD_LINE_LIMIT) {
    throw new IndivStreamError('bad_lines');
  }
  return { url, lastModified, bytes: result.bytes };
}

export async function writeEvidence(root: string, name: string, value: unknown): Promise<string> {
  const path = join(root, EVIDENCE_DIR, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
  return path;
}

/** `spike-donors --part rules --cycle <yyyy>`: one stream, then `rules.json`. */
export async function runRulesPart(
  ctx: RunContext,
  opts: { readonly cycle: number; readonly root?: string; readonly rules?: DraftRules },
): Promise<number> {
  const root = opts.root ?? repoRoot();
  const rules = opts.rules ?? (await loadDraftRules(join(root, DRAFT_RULES_FILE)));
  const state = newMeasureState(rules);
  ctx.log.info('spike_donors.stream_start', { cycle: opts.cycle });
  try {
    const edition = await streamDonorCycle(ctx, opts.cycle, state);
    const measurement = rulesMeasurement(state, {
      cycle: opts.cycle,
      now: ctx.now,
      draftVersion: rules.draft_version,
      excludeTypes: rules.indiv_transaction_types.exclude.map((type) => type.code),
      edition,
    });
    await writeEvidence(root, 'rules.json', measurement);
    ctx.log.info('spike_donors.rules_done', {
      cycle: opts.cycle,
      lines: measurement.lines.total,
      keptRows: measurement.kept.rows,
      classifiedCentsBp: measurement.classified.cents_bp,
      classifiedRowsBp: measurement.classified.rows_bp,
    });
    return 0;
  } finally {
    dropTexts(state);
  }
}
