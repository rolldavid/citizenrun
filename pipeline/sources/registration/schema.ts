// data/registration/state-statistics.yaml: the states' published voter registration statistics
// files and how each is read (PIPE-registration, D-942 O-G). Counts only: a file of individual
// voter records is never a statistics source (D-084).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import { parseYamlWith } from '../../lib/yaml.ts';

/** The district levels a state's statistics file can count by. */
export const REGISTRATION_LEVELS = ['county', 'cd', 'sldu', 'sldl'] as const;
export type RegistrationLevel = (typeof REGISTRATION_LEVELS)[number];

export const StateStatisticsFileSchema = z.strictObject({
  states: z
    .array(
      z.strictObject({
        id: z.string(),
        state: StateCodeSchema,
        list_format: z.enum(['csv_file', 'xlsx_file', 'zip_csv']),
        sheet: z.string().nullable(),
        levels: z
          .array(
            z.strictObject({
              level: z.enum(REGISTRATION_LEVELS),
              label_column: z.string(),
              count_column: z.string(),
              active_column: z.string().nullable(),
              filter: z.strictObject({ column: z.string(), value: z.string() }).nullable(),
            }),
          )
          .min(1)
          .max(4),
        as_of: z.discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('column'), column: z.string() }),
          z.strictObject({ kind: z.literal('url_date'), pattern: z.string() }),
          z.strictObject({ kind: z.literal('page_text'), pattern: z.string() }),
        ]),
      }),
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
