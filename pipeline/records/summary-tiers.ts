// The position summary tiers of PIPE-ai-summary (D-943): per tier the input item limit, the output
// limit, the sentence limit, the days between regenerations and whether the tier is on, and the
// one switch `enabled`, which the measurement turns on only when tier 1 fits the cap. Read from
// and written to `data/records/summary-tiers.yaml`.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SUMMARY_ITEMS_MAX } from '@citizenrun/ai';
import type { SummaryTierNumber } from '@citizenrun/ai';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import { parseYamlWith } from '../lib/yaml.ts';

export const SUMMARY_TIERS: readonly SummaryTierNumber[] = [1, 2, 3, 4];
/** The most sentences a stored summary holds (T-position_summaries). */
export const SUMMARY_SENTENCES_MAX = 4;
/** The longest wait between two regenerations of one pair. */
export const SUMMARY_REGEN_DAYS_MAX = 30;
/** The tiers file under `data/`. */
export const SUMMARY_TIERS_FILE = join('records', 'summary-tiers.yaml');

const TierSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);

export const TierSettingsSchema = z.strictObject({
  tier: TierSchema,
  on: z.boolean(),
  max_items: z.int().min(1).max(SUMMARY_ITEMS_MAX),
  max_output_tokens: z.int().min(16).max(4000),
  max_sentences: z.int().min(1).max(SUMMARY_SENTENCES_MAX),
  min_regen_days: z.int().min(0).max(SUMMARY_REGEN_DAYS_MAX),
});
export type TierSettings = z.infer<typeof TierSettingsSchema>;

export const SummaryTiersFileSchema = z
  .strictObject({
    version: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,39}$/),
    enabled: z.boolean(),
    tiers: z.array(TierSettingsSchema).length(4),
  })
  .superRefine((file, ctx) => {
    file.tiers.forEach((row, index) => {
      if (row.tier !== index + 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['tiers', index, 'tier'],
          message: 'the tiers are listed once each, 1 to 4 in order',
        });
      }
    });
    if (file.enabled && file.tiers[0]?.on !== true) {
      ctx.addIssue({
        code: 'custom',
        path: ['enabled'],
        message: 'enabled needs tier 1 on',
      });
    }
  });
export type SummaryTiersFile = z.infer<typeof SummaryTiersFileSchema>;

/** One tier's settings. */
export function tierSettingsOf(file: SummaryTiersFile, tier: SummaryTierNumber): TierSettings {
  const row = file.tiers[tier - 1];
  if (row === undefined) throw new RangeError('no such summary tier');
  return row;
}

/** Whether pairs of a tier are summarised: the file is enabled and the tier is on. */
export function tierIsOn(file: SummaryTiersFile, tier: SummaryTierNumber): boolean {
  return file.enabled && tierSettingsOf(file, tier).on;
}

/** Parses the tiers file's text. */
export function parseSummaryTiers(text: string, label = SUMMARY_TIERS_FILE): SummaryTiersFile {
  return parseYamlWith(text, label, SummaryTiersFileSchema);
}

/** Reads `data/records/summary-tiers.yaml`. */
export async function loadSummaryTiers(dir: string = dataDir()): Promise<SummaryTiersFile> {
  const path = join(dir, SUMMARY_TIERS_FILE);
  return parseSummaryTiers(await readFile(path, 'utf8'));
}

/** The file's text: a fixed header, then one mapping per tier. */
export function formatSummaryTiers(file: SummaryTiersFile): string {
  const parsed = SummaryTiersFileSchema.parse(file);
  const lines = [
    '# PIPE-ai-summary: the position summary tiers (D-943). Tier 1 is federal and statewide offices, 2 the',
    '# state legislatures, 3 county offices, 4 every other office. Written by `summary-measure --report`;',
    '# enabled stays false until the measured projection of tier 1 fits AI_SUMMARY_BUDGET_USD.',
    `version: ${parsed.version}`,
    `enabled: ${String(parsed.enabled)}`,
    'tiers:',
    ...parsed.tiers.flatMap((row) => [
      `  - tier: ${String(row.tier)}`,
      `    on: ${String(row.on)}`,
      `    max_items: ${String(row.max_items)}`,
      `    max_output_tokens: ${String(row.max_output_tokens)}`,
      `    max_sentences: ${String(row.max_sentences)}`,
      `    min_regen_days: ${String(row.min_regen_days)}`,
    ]),
  ];
  return `${lines.join('\n')}\n`;
}

/** Writes the tiers file under `dir`. */
export async function writeSummaryTiers(
  file: SummaryTiersFile,
  dir: string = dataDir(),
): Promise<void> {
  await writeFile(join(dir, SUMMARY_TIERS_FILE), formatSummaryTiers(file));
}
