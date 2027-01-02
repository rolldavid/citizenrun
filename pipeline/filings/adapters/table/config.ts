// The configuration of a table-shaped candidate list (the configured table adapter): one YAML file
// per source under data/filings/table-adapters/<source>.yaml, reviewed like code. The schema refuses
// a configuration that could read a column it does not name, guess a column, or place an office by
// a rule no fixture case proves (D-084, PIPE-filings).
import { readFile, readdir } from 'node:fs/promises';
import { basename, join, posix } from 'node:path';
import {
  CandidacyStatusFromFilingSchema,
  ElectionKindSchema,
  IsoDateSchema,
  RefIdSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import { z } from 'zod';
import { DataFileError, parseYamlWith, readYamlFile } from '../../../lib/yaml.ts';
import { dataDir } from '../../../lib/paths.ts';
import { PIPELINE_STATES } from '../../../lib/states.ts';
import { firstRuleMatch } from './contest.ts';

/** The folder of the configuration files, under data/. */
export const TABLE_ADAPTERS_DIR = join('filings', 'table-adapters');

/** The fields of the allow-listed row a column may be mapped to; nothing else of a row is read. */
export const TABLE_FIELDS = [
  'name',
  'first_name',
  'middle_name',
  'last_name',
  'suffix',
  'office',
  'district',
  'jurisdiction',
  'party',
  'filed_on',
  'status',
  'election_date',
] as const;
export type TableField = (typeof TABLE_FIELDS)[number];

/** A column heading that names contact data: never mapped, whatever field it is mapped to (D-084). */
const CONTACT_HEADING =
  /address|street|residence|mailing|\bzip\b|postal|phone|\bfax\b|e-?mail|\bcell\b/iu;

/** Presence on a list with no status column (PIPE-filings): the stage the list represents. */
const PresenceStatusSchema = z.enum(['committee_registered', 'filed', 'qualified', 'on_ballot']);

/** A heading or label as compared: NFKC, whitespace collapsed, trimmed, lower-cased. */
export function foldHeading(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();
}

/** True when `source` compiles as a regular expression with the `u` flag. */
function compiles(source: string): boolean {
  try {
    new RegExp(source, 'u');
    return true;
  } catch {
    return false;
  }
}

const PatternSchema = z.string().min(1).max(500).refine(compiles, 'not a regular expression');

const ColumnNameSchema = z
  .string()
  .max(200)
  .refine((name) => name.trim() !== '', 'empty');

/** One contest rule: office text (and optionally district text) to a template office key. */
export const ContestRuleSchema = z.strictObject({
  id: RefIdSchema.max(60),
  /** Matched against the office text normalised (NFKC, lower case, single spaces). */
  office_text: PatternSchema,
  /** When set, the district text normalised the same way must match too; a missing district text is ''. */
  district_text: PatternSchema.optional(),
  /** The office type id of data/office-types.yaml the rule places. */
  office_key: RefIdSchema.max(60),
  /** Where the office's jurisdiction comes from: the list's own (`list`) or the row's named place (`row`). */
  jurisdiction: z.enum(['list', 'row']).default('list'),
  /** The fixture case that proves the rule: these texts are placed by this rule, as `office_key`. */
  case: z.strictObject({
    office_text: z.string().min(1).max(300),
    district_text: z.string().min(1).max(200).nullable().default(null),
    office_key: RefIdSchema.max(60),
  }),
});
export type ContestRuleConfig = z.infer<typeof ContestRuleSchema>;

const ElectionSchema = z.discriminatedUnion('from', [
  /** Each row's election date is its `election_date` column; `kind` is used when the placed office does not settle it. */
  z.strictObject({ from: z.literal('column'), kind: ElectionKindSchema }),
  /** The list is for one election: its date and kind. */
  z.strictObject({ from: z.literal('fixed'), date: IsoDateSchema, kind: ElectionKindSchema }),
]);

const ColumnsSchema = z.strictObject(
  Object.fromEntries(TABLE_FIELDS.map((field) => [field, ColumnNameSchema.optional()])) as Record<
    TableField,
    z.ZodOptional<typeof ColumnNameSchema>
  >,
);

/** Supported list formats for configured candidate-list adapters. */
export const TABLE_FORMATS = ['html', 'csv', 'xlsx', 'pdf', 'free_list'] as const;
export type TableFormat = (typeof TABLE_FORMATS)[number];

const BaseSchema = z.strictObject({
  source: SlugSchema,
  state: StateCodeSchema,
  /** The jurisdiction the list is for; null for a state-wide list. */
  jurisdiction_key: SourceKeySchema.nullable(),
  url: SafeUrlSchema.optional(),
  page: SafeUrlSchema.optional(),
  link_pattern: PatternSchema.optional(),
  format: z.enum(TABLE_FORMATS),
  /** True when a PDF or text list uses office-header / vote-for / candidate-name lines instead of a column header. */
  free_list: z.boolean().default(false),
  /** The source answers ETag or Last-Modified. */
  conditional: z.boolean(),
  header: z.array(ColumnNameSchema).max(200).default([]),
  columns: ColumnsSchema.default({}),
  /** Optional office/ward matrix column headings whose marked cells (`X`, `✓`, `Yes`) select the candidate's office. */
  office_matrix_columns: z.array(ColumnNameSchema).min(1).max(50).optional(),
  name_format: z.enum(['last_first', 'first_last']),
  presence_status: PresenceStatusSchema.nullable().default(null),
  status_map: z.record(z.string().min(1).max(200), CandidacyStatusFromFilingSchema).default({}),
  contest_rules: z.array(ContestRuleSchema).max(200),
  election: ElectionSchema,
  /** Earliest ISO date (`YYYY-MM-DD`) when this election's candidate filing list is expected to open. */
  opens_on: IsoDateSchema.optional(),
});

/** A configured table adapter (PIPE-filings): every check that needs more than one field is here. */
export const TableAdapterConfigSchema = BaseSchema.superRefine((config, ctx) => {
  const issue = (path: (string | number)[], message: string): void => {
    ctx.addIssue({ code: 'custom', path, message });
  };
  const isFreeList = config.format === 'free_list' || config.free_list;
  // Where the list is.
  if ((config.url === undefined) === (config.page === undefined)) {
    issue(['url'], 'exactly one of url and page');
  }
  if ((config.page === undefined) !== (config.link_pattern === undefined)) {
    issue(['link_pattern'], 'link_pattern goes with page, and only with page');
  }
  // The header: required for tabular lists, every heading once.
  const folded = config.header.map(foldHeading);
  if (!isFreeList && config.header.length === 0) {
    issue(['header'], 'at least one column heading is required for tabular formats');
  }
  if (new Set(folded).size !== folded.length) {
    issue(['header'], 'a heading is listed twice');
  }
  // The columns: each mapped to a heading of the header, each heading at most once, none of contact data.
  const used = new Map<string, TableField>();
  for (const field of TABLE_FIELDS) {
    const column = config.columns[field];
    if (column === undefined) {
      continue;
    }
    const heading = foldHeading(column);
    if (!isFreeList && !folded.includes(heading)) {
      issue(['columns', field], 'not a heading of the header');
    }
    if (CONTACT_HEADING.test(heading)) {
      issue(['columns', field], 'a contact column is never mapped');
    }
    if (used.has(heading)) {
      issue(['columns', field], 'a heading is mapped twice');
    }
    used.set(heading, field);
  }
  // The required fields for tabular lists: office (or office_matrix_columns) and name (or parts with last_name).
  const { columns } = config;
  const matrixCols = config.office_matrix_columns;
  if (matrixCols !== undefined) {
    if (isFreeList) {
      issue(['office_matrix_columns'], 'not used with free-list formats');
    }
    if (columns.office !== undefined) {
      issue(['office_matrix_columns'], 'cannot be combined with columns.office');
    }
    const matrixSeen = new Set<string>();
    matrixCols.forEach((col, index) => {
      const heading = foldHeading(col);
      if (!isFreeList && !folded.includes(heading)) {
        issue(['office_matrix_columns', index], 'not a heading of the header');
      }
      if (CONTACT_HEADING.test(heading)) {
        issue(['office_matrix_columns', index], 'a contact column is never mapped');
      }
      if (used.has(heading) || matrixSeen.has(heading)) {
        issue(['office_matrix_columns', index], 'a heading is mapped twice');
      }
      matrixSeen.add(heading);
    });
  }
  if (!isFreeList) {
    if (columns.office === undefined && matrixCols === undefined) {
      issue(['columns', 'office'], 'required');
    }
    const parts = [columns.first_name, columns.middle_name, columns.last_name, columns.suffix];
    const hasParts = parts.some((part) => part !== undefined);
    if (columns.name === undefined && columns.last_name === undefined) {
      issue(['columns', 'name'], 'required: name, or last_name with the other parts');
    }
    if (columns.name !== undefined && hasParts) {
      issue(['columns', 'name'], 'map the full name or its parts, not both');
    }
    if (columns.name === undefined && hasParts && config.name_format !== 'last_first') {
      // Separate parts are joined as `<last>, <first> <middle> <suffix>` (PIPE-filings name parts).
      issue(['name_format'], 'last_first when the name is given in parts');
    }
  }
  // The status: a mapped column with its labels, or the list's presence status.
  const labels = Object.keys(config.status_map).map(foldHeading);
  if (new Set(labels).size !== labels.length) {
    issue(['status_map'], 'a label is listed twice');
  }
  if (isFreeList || columns.status === undefined) {
    if (config.presence_status === null) {
      issue(['presence_status'], 'required when no status column is mapped');
    }
    if (labels.length > 0) {
      issue(['status_map'], 'only with a status column');
    }
  } else if (labels.length === 0) {
    issue(['status_map'], 'required with a status column');
  }
  // The election.
  if (isFreeList && config.election.from !== 'fixed') {
    issue(['election'], 'fixed election is required for free-list formats');
  }
  if (!isFreeList && config.election.from === 'column' && columns.election_date === undefined) {
    issue(['columns', 'election_date'], 'required when the election comes from a column');
  }
  if (!isFreeList && config.election.from === 'fixed' && columns.election_date !== undefined) {
    issue(['columns', 'election_date'], 'not read when the election is fixed');
  }
  if (
    config.opens_on !== undefined &&
    config.election.from === 'fixed' &&
    config.opens_on > config.election.date
  ) {
    issue(['opens_on'], 'must be on or before the fixed election date');
  }
  // The jurisdiction: the state's own, another unit, or none.
  if (
    config.jurisdiction_key?.startsWith('state:') === true &&
    config.jurisdiction_key !== `state:${config.state}`
  ) {
    issue(['jurisdiction_key'], 'the state key of another state');
  }
  // The contest rules: unique ids, and each case placed by its own rule as its key, in order.
  const ids = config.contest_rules.map((rule) => rule.id);
  if (new Set(ids).size !== ids.length) {
    issue(['contest_rules'], 'a rule id is listed twice');
  }
  const patterns = config.contest_rules.flatMap((rule) => [
    rule.office_text,
    ...(rule.district_text === undefined ? [] : [rule.district_text]),
  ]);
  if (!patterns.every(compiles)) {
    // Each pattern that does not compile is already reported; the cases cannot be run.
    return;
  }
  config.contest_rules.forEach((rule, index) => {
    const found = firstRuleMatch(
      config.contest_rules,
      rule.case.office_text,
      rule.case.district_text,
    );
    if (found?.rule !== rule) {
      issue(['contest_rules', index, 'case'], 'the case is not placed by this rule');
    } else if (rule.office_key !== rule.case.office_key) {
      issue(['contest_rules', index, 'case', 'office_key'], 'the rule gives another key');
    }
  });
});
export type TableAdapterConfig = z.infer<typeof TableAdapterConfigSchema>;

/** Parses one configuration file's text; throws DataFileError naming every problem. */
export function parseTableAdapterConfig(text: string, fileLabel: string): TableAdapterConfig {
  return parseYamlWith(text, fileLabel, TableAdapterConfigSchema);
}

const OfficeTypeIdsSchema = z.array(z.looseObject({ id: RefIdSchema }));
const PIPELINE_STATE_CODES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((row) => row.code));

/** The problems of a configuration against the repository: its file name, its state and its office keys. */
export function checkTableAdapterConfig(
  config: TableAdapterConfig,
  fileName: string,
  officeTypeIds: ReadonlySet<string>,
): readonly string[] {
  const problems: string[] = [];
  if (basename(fileName) !== `${config.source}.yaml`) {
    problems.push(`${fileName}: the file is not named after its source`);
  }
  if (!PIPELINE_STATE_CODES.has(config.state)) {
    problems.push(`${fileName}: state is not one of the 50 states or DC`);
  }
  config.contest_rules.forEach((rule, index) => {
    if (!officeTypeIds.has(rule.office_key)) {
      problems.push(
        `${fileName}: contest_rules[${String(index)}].office_key is not an office type of data/office-types.yaml`,
      );
    }
  });
  return problems;
}

/** Recursively lists `.yaml` config paths relative to `folder`, skipping `__fixtures__`. */
async function listConfigFiles(folder: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (entry.name === '__fixtures__') continue;
      const nested = await listConfigFiles(
        join(folder, entry.name),
        prefix === '' ? entry.name : posix.join(prefix, entry.name),
      );
      found.push(...nested);
    } else if (entry.isFile() && entry.name.endsWith('.yaml')) {
      found.push(prefix === '' ? entry.name : posix.join(prefix, entry.name));
    }
  }
  return found.sort();
}

/** Every configuration under data/filings/table-adapters/ (including county subfolders), in path order; the folder may be absent. */
export async function loadTableAdapterConfigs(
  dir: string = dataDir(),
): Promise<readonly TableAdapterConfig[]> {
  const folder = join(dir, TABLE_ADAPTERS_DIR);
  let names: string[];
  try {
    names = await listConfigFiles(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const officeTypeIds = new Set(
    (await readYamlFile(join(dir, 'office-types.yaml'), OfficeTypeIdsSchema)).map((row) => row.id),
  );
  const configs: TableAdapterConfig[] = [];
  const problems: string[] = [];
  for (const name of names) {
    const label = `data/${TABLE_ADAPTERS_DIR}/${name}`;
    const config = parseTableAdapterConfig(await readFile(join(folder, name), 'utf8'), label);
    problems.push(
      ...checkTableAdapterConfig(config, name, officeTypeIds).map(
        (p) => `data/${TABLE_ADAPTERS_DIR}/${p}`,
      ),
    );
    configs.push(config);
  }
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  return configs;
}
