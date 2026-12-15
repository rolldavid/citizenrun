// data/registration/state-statistics.yaml: the states' published voter registration statistics
// files and how each is read (PIPE-registration, D-942 O-G). Counts only: a file of individual
// voter records is never a statistics source (D-084).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PartySchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import { parseYamlWith } from '../../lib/yaml.ts';

/** The district levels a state's statistics file can count by. */
export const REGISTRATION_LEVELS = ['county', 'cd', 'sldu', 'sldl'] as const;
export type RegistrationLevel = (typeof REGISTRATION_LEVELS)[number];

/** How many rows from the top of a sheet or file the header row is looked for in. */
export const HEADER_SEARCH_ROWS = 30;

/** A `template` source is tried for the run's month and this many months before it. */
export const TEMPLATE_MONTHS_BACK = 2;

/** The placeholders a `template` source may hold, each filled from the month tried. */
export const STATE_STATISTICS_PLACEHOLDERS = [
  '{yyyy}',
  '{mm}',
  '{m}',
  '{month}',
  '{Month}',
  '{MONTH}',
] as const;

function compiles(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

/** A regular expression as written in the register; it must compile. */
const PatternSchema = z.string().min(1).max(500).refine(compiles, 'not a regular expression');

/** A pattern whose first capture group holds the text it is read for. */
const CapturingPatternSchema = PatternSchema.refine(
  (pattern) => !compiles(pattern) || (new RegExp(`${pattern}|`).exec('') ?? []).length > 1,
  'the pattern has no capture group',
);

/** A link pattern: newest by its named groups `yyyy`, then `mm` and `dd` where present. */
const LinkPatternSchema = PatternSchema.refine(
  (pattern) => pattern.includes('(?<yyyy>'),
  'a link pattern names its year as the group (?<yyyy>...)',
);

const TemplateSchema = z
  .string()
  .min(1)
  .max(500)
  .refine(
    (value) =>
      (value.match(/\{[^}]*\}/g) ?? []).every((placeholder) =>
        (STATE_STATISTICS_PLACEHOLDERS as readonly string[]).includes(placeholder),
      ) && !value.replace(/\{[^}]*\}/g, '').includes('}'),
    `placeholders are only ${STATE_STATISTICS_PLACEHOLDERS.join(', ')}`,
  )
  .refine((value) => value.startsWith('https://'), 'a template is an https URL');

/**
 * Where the file is found. Absent: the URL of the entry's data/sources.yaml row. `listing`: the
 * newest link of a page (`page`, or the row's URL) that matches `link_pattern`, on the page's own
 * host only. `template`: the URL with the month's placeholders filled in, for the run's month and
 * then each earlier month up to TEMPLATE_MONTHS_BACK, the first that answers being read.
 */
const SourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('listing'),
    page: z
      .string()
      .max(500)
      .refine((value) => value.startsWith('https://'), 'a listing page is an https URL')
      .optional(),
    link_pattern: LinkPatternSchema,
  }),
  z.strictObject({ kind: z.literal('template'), template: TemplateSchema }),
]);

const LevelSchema = z.strictObject({
  level: z.enum(REGISTRATION_LEVELS),
  /**
   * The sheet of this level. Absent or null: the entry's `sheet`, and when that is null too, the
   * first sheet whose header row names the level's columns.
   */
  sheet: z.string().nullable().optional(),
  label_column: z.string(),
  /** The label's part that names the district: the first capture group, else the whole match. */
  label_pattern: PatternSchema.optional(),
  count_column: z.string(),
  active_column: z.string().nullable(),
  filter: z.strictObject({ column: z.string(), value: z.string() }).nullable(),
  /** With a `listing` source: this level's own file, the newest link this pattern matches. */
  link_pattern: LinkPatternSchema.optional(),
  /**
   * Several rows of one label: `sum` adds their counts (a finer level summed to the label's);
   * `repeated` takes the total every row repeats (rows that disagree are not read). Absent: one
   * row per label.
   */
  aggregate: z.enum(['sum', 'repeated']).optional(),
  /**
   * Registration by party: each party key's column of the file. A party cell that is not a count
   * leaves that party out of the row; the party counts are kept beside the total, never summed
   * into it.
   */
  party_columns: z
    .record(PartySchema, z.string().min(1).max(200))
    .refine((columns) => Object.keys(columns).length > 0, 'party_columns names at least one party')
    .optional(),
  /**
   * County-part subtotals: the file lists a district's parts (one row per county part, the
   * district's label on the first part only) and then the district's total on a row whose
   * `column` reads `value`. Only those rows are read, each under the last label above it; the part
   * rows are passed over.
   */
  subtotal: z.strictObject({ column: z.string(), value: z.string().min(1) }).optional(),
});

export const StateStatisticsFileSchema = z.strictObject({
  states: z
    .array(
      z
        .strictObject({
          id: z.string(),
          state: StateCodeSchema,
          // `pdf_file`: a PDF whose text layer is a table; each line of text is a row, and the
          // cells under the header are placed in the header's columns by their position.
          list_format: z.enum(['csv_file', 'xlsx_file', 'zip_csv', 'pdf_file']),
          sheet: z.string().nullable(),
          /**
           * With `sheet` null, which of the sheets whose header names a level's columns is read:
           * `first` (the default) or `last` (a workbook that adds one sheet per month, the newest
           * last).
           */
          sheet_pick: z.enum(['first', 'last']).optional(),
          source: SourceSchema.optional(),
          levels: z.array(LevelSchema).min(1).max(4),
          as_of: z.discriminatedUnion('kind', [
            z.strictObject({ kind: z.literal('column'), column: z.string() }),
            z.strictObject({ kind: z.literal('url_date'), pattern: CapturingPatternSchema }),
            z.strictObject({ kind: z.literal('page_text'), pattern: CapturingPatternSchema }),
          ]),
        })
        .refine(
          (entry) =>
            entry.source?.kind === 'listing' ||
            entry.levels.every((level) => level.link_pattern === undefined),
          'a level names a link_pattern only with a listing source',
        )
        .refine(
          (entry) =>
            entry.levels.every(
              (level) => level.subtotal === undefined || level.aggregate === undefined,
            ),
          'a level reads either its subtotal rows or an aggregate, not both',
        )
        .refine(
          (entry) =>
            entry.list_format !== 'pdf_file' ||
            entry.levels.every((level) => (level.sheet ?? entry.sheet) === null),
          'a PDF has no sheets',
        ),
    )
    .max(51),
});
export type StateStatisticsFile = z.infer<typeof StateStatisticsFileSchema>;
export type StateStatisticsEntry = StateStatisticsFile['states'][number];

/** The register's path under `data/`. */
export const STATE_STATISTICS_FILE = join('registration', 'state-statistics.yaml');

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/**
 * The register, validated with StateStatisticsFileSchema (DataFileError lists every problem); an
 * absent file is an empty list.
 */
export async function loadStateStatistics(dir: string = dataDir()): Promise<StateStatisticsFile> {
  let text: string;
  try {
    text = await readFile(join(dir, STATE_STATISTICS_FILE), 'utf8');
  } catch (error) {
    if (isMissingFile(error)) {
      return { states: [] };
    }
    throw error;
  }
  return parseYamlWith(text, `data/${STATE_STATISTICS_FILE}`, StateStatisticsFileSchema);
}
