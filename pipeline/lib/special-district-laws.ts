// Schema and loaders for `data/special-district-laws.yaml`: verified statutory citations in force
// for special-district kinds (fixed sizes, statutory size choices, appointed defaults, own-act
// districts, and landowner-elected kinds held under the restricted-electorate hold).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SafeUrlSchema, StateCodeSchema, looksPersonal, text } from '@citizenrun/shared';
import { z } from 'zod';
import { dataFileLabel, deepFreeze } from './data-files-yaml.ts';
import { dataDir } from './paths.ts';
import { parseYamlWith, readYamlFile } from './yaml.ts';

export const SPECIAL_DISTRICT_LAWS_FILE = 'special-district-laws.yaml';

const REPEALED_MONTANA_EDITION_RE = /\/bills\/(?:19\d\d|200[0-7])\/mca\//iu;
const NON_OFFICIAL_STATUTE_HOST_RE = /(?:^|\.)exa\.ai$/iu;

const StatuteUrlSchema = SafeUrlSchema.superRefine((url, ctx) => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      ctx.addIssue({ code: 'custom', message: 'statute source_url must use https' });
    }
    if (NON_OFFICIAL_STATUTE_HOST_RE.test(parsed.hostname)) {
      ctx.addIssue({ code: 'custom', message: 'statute source_url must not point to exa.ai' });
    }
    if (REPEALED_MONTANA_EDITION_RE.test(parsed.pathname)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'statute source_url must cite the current Montana code in force, not a 1995-2007 edition',
      });
    }
  } catch {
    ctx.addIssue({ code: 'custom', message: 'invalid statute source_url' });
  }
});

const CleanTextSchema = text(800).refine(
  (value) => !looksPersonal(value),
  'must not contain personal contact data',
);

export const SpecialDistrictLawEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    kind: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, 'must be a lowercase slug'),
    group: z.enum(['fixed_size', 'choice_of_sizes', 'appointed', 'own_act']),
    citation: text(200),
    source_url: StatuteUrlSchema,
    summary: CleanTextSchema,
    fixed_size: z.int().min(1).max(30).nullable(),
    size_choices: z.array(z.int().min(1).max(30)).min(1).max(12).nullable(),
    selection: z.enum([
      'elected',
      'appointed',
      'appointed_unless_referendum',
      'elected_or_appointed',
      'by_charter',
      'landowner_hold',
    ]),
    electorate_hold: z.literal('landowner').nullable(),
    vote_rule: CleanTextSchema,
    offices_covered: z.int().min(1).max(10_000),
    in_force_verified: z.boolean(),
  })
  .superRefine((row, ctx) => {
    if (row.electorate_hold === 'landowner') {
      if (row.selection !== 'landowner_hold' || row.fixed_size !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['electorate_hold'],
          message:
            'landowner-held district kinds must use selection=landowner_hold and fixed_size=null',
        });
      }
    }
    if (row.selection === 'landowner_hold' && row.electorate_hold !== 'landowner') {
      ctx.addIssue({
        code: 'custom',
        path: ['selection'],
        message: 'selection=landowner_hold requires electorate_hold=landowner',
      });
    }
    if (row.group === 'appointed' && row.fixed_size !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['fixed_size'],
        message: 'appointed district kinds must not set a voter-elected fixed_size',
      });
    }
    if (row.group === 'fixed_size' && row.electorate_hold === null && row.fixed_size === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['fixed_size'],
        message: 'non-held fixed_size district kinds require fixed_size',
      });
    }
  });
export type SpecialDistrictLawEntry = z.infer<typeof SpecialDistrictLawEntrySchema>;

export const SpecialDistrictLawsFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    laws: z.array(SpecialDistrictLawEntrySchema).max(500),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.laws.forEach((entry, i) => {
      const key = `${entry.state}:${entry.kind}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['laws', i, 'kind'],
          message: `duplicate special-district law entry ${key}`,
        });
      }
      seen.add(key);
    });
  });
export type SpecialDistrictLawsFile = z.infer<typeof SpecialDistrictLawsFileSchema>;

let cachedDefault: SpecialDistrictLawsFile | null = null;

/** Loads and validates `data/special-district-laws.yaml` (returns null when absent in a synthetic dir). */
export async function loadSpecialDistrictLaws(
  dir: string = dataDir(),
): Promise<SpecialDistrictLawsFile | null> {
  const path = join(dir, SPECIAL_DISTRICT_LAWS_FILE);
  if (!existsSync(path)) return null;
  return deepFreeze(await readYamlFile(path, SpecialDistrictLawsFileSchema));
}

/** Synchronously loads and validates `data/special-district-laws.yaml` (cached for default `data/`). */
export function loadSpecialDistrictLawsSync(
  dir: string = dataDir(),
): SpecialDistrictLawsFile | null {
  if (dir === dataDir() && cachedDefault !== null) {
    return cachedDefault;
  }
  const path = join(dir, SPECIAL_DISTRICT_LAWS_FILE);
  if (!existsSync(path)) return null;
  const parsed = deepFreeze(
    parseYamlWith(
      readFileSync(path, 'utf8'),
      dataFileLabel(SPECIAL_DISTRICT_LAWS_FILE),
      SpecialDistrictLawsFileSchema,
    ),
  );
  if (dir === dataDir()) {
    cachedDefault = parsed;
  }
  return parsed;
}

/** Looks up the verified statutory district law for `(state, kind)`, or null if absent. */
export function lookupSpecialDistrictLaw(
  state: string,
  kind: string,
  file: SpecialDistrictLawsFile | null = loadSpecialDistrictLawsSync(),
): SpecialDistrictLawEntry | null {
  if (file === null) return null;
  const st = state.trim().toUpperCase();
  const slug = kind.trim().toLowerCase();
  return file.laws.find((entry) => entry.state === st && entry.kind === slug) ?? null;
}
