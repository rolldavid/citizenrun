// Registry of documented vacant Illinois township assessor seats reported by official county
// assessment offices so collection sweeps stop searching for non-existent officeholders.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, text } from '@citizenrun/shared';
import { parse } from 'yaml';
import { z } from 'zod';
import { repoRoot } from './paths.ts';

export const IL_VACANT_TOWNSHIP_ASSESSORS_FILE = 'il-vacant-township-assessors.yaml';

export const IllinoisVacantAssessorCountySchema = z
  .strictObject({
    county_geoid: z.string().regex(/^17\d{3}$/),
    county: text(80),
    open_assessor_offices: z.int().min(1).max(60),
    named_count: z.int().min(0).max(60),
    vacant_count: z.int().min(1).max(60),
    status_note: text(400),
    citation: text(200),
    source_url: SafeUrlSchema,
  })
  .superRefine((entry, ctx) => {
    if (entry.named_count + entry.vacant_count > entry.open_assessor_offices) {
      ctx.addIssue({
        code: 'custom',
        path: ['vacant_count'],
        message: `named_count (${String(entry.named_count)}) + vacant_count (${String(entry.vacant_count)}) exceeds open_assessor_offices (${String(entry.open_assessor_offices)})`,
      });
    }
  });

export const IllinoisVacantTownshipAssessorsFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    state: z.literal('IL'),
    verified_on: IsoDateSchema,
    next_look: IsoDateSchema,
    counties: z.array(IllinoisVacantAssessorCountySchema).min(1),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.counties.forEach((county, i) => {
      if (seen.has(county.county_geoid)) {
        ctx.addIssue({
          code: 'custom',
          path: ['counties', i, 'county_geoid'],
          message: `duplicate county_geoid ${county.county_geoid}`,
        });
      }
      seen.add(county.county_geoid);
    });
  });

export type IllinoisVacantAssessorCounty = z.infer<typeof IllinoisVacantAssessorCountySchema>;
export type IllinoisVacantTownshipAssessorsFile = z.infer<
  typeof IllinoisVacantTownshipAssessorsFileSchema
>;

let cachedFile: IllinoisVacantTownshipAssessorsFile | null | undefined;

export function loadIlVacantTownshipAssessorsSync(
  dir: string = join(repoRoot(), 'data'),
): IllinoisVacantTownshipAssessorsFile | null {
  if (dir === join(repoRoot(), 'data') && cachedFile !== undefined) {
    return cachedFile;
  }
  const path = join(dir, IL_VACANT_TOWNSHIP_ASSESSORS_FILE);
  if (!existsSync(path)) {
    if (dir === join(repoRoot(), 'data')) cachedFile = null;
    return null;
  }
  const parsed = IllinoisVacantTownshipAssessorsFileSchema.parse(parse(readFileSync(path, 'utf8')));
  if (dir === join(repoRoot(), 'data')) cachedFile = parsed;
  return parsed;
}

export function totalIlVacantAssessorSeats(
  file: IllinoisVacantTownshipAssessorsFile | null = loadIlVacantTownshipAssessorsSync(),
): number {
  if (file === null) return 0;
  return file.counties.reduce((sum, county) => sum + county.vacant_count, 0);
}

export function ilVacantAssessorCountyByGeoid(
  countyGeoid: string,
  file: IllinoisVacantTownshipAssessorsFile | null = loadIlVacantTownshipAssessorsSync(),
): IllinoisVacantAssessorCounty | null {
  if (file === null) return null;
  return file.counties.find((c) => c.county_geoid === countyGeoid) ?? null;
}

/** Clears the in-process cache; intended for tests. */
export function resetIlVacantTownshipAssessorsCache(): void {
  cachedFile = undefined;
}
