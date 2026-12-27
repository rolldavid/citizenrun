// Authoritative registry of Iowa townships whose trustees and clerk are appointed by the
// county board of supervisors under Iowa Code § 39.22(1) rather than elected.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, text } from '@citizenrun/shared';
import { parse } from 'yaml';
import { z } from 'zod';
import { repoRoot } from './paths.ts';

export const IA_APPOINTED_TOWNSHIPS_FILE = 'ia-appointed-townships.yaml';

export const IowaAppointedCountySchema = z
  .strictObject({
    county_geoid: z.string().regex(/^19\d{3}$/),
    county: text(80),
    officers_are: z.literal('appointed'),
    all_townships: z.literal(true).optional(),
    citation: text(200),
    source_url: SafeUrlSchema,
    quote: text(2000).optional(),
    effective_from: IsoDateSchema.optional(),
    townships: z.array(text(120)).min(1).optional(),
  })
  .refine((entry) => entry.all_townships === true || (entry.townships?.length ?? 0) > 0, {
    message: 'appointed Iowa county entry must set all_townships: true or list townships',
  });

export const IowaAppointedTownshipsFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    state: z.literal('IA'),
    counties: z.array(IowaAppointedCountySchema),
  })
  .superRefine((file, ctx) => {
    const seenCounties = new Set<string>();
    file.counties.forEach((county, i) => {
      if (seenCounties.has(county.county_geoid)) {
        ctx.addIssue({
          code: 'custom',
          path: ['counties', i, 'county_geoid'],
          message: `duplicate county_geoid ${county.county_geoid}`,
        });
      }
      seenCounties.add(county.county_geoid);
      const seenTownships = new Set<string>();
      (county.townships ?? []).forEach((township, j) => {
        const key = normalizeIowaTownshipName(township);
        if (seenTownships.has(key)) {
          ctx.addIssue({
            code: 'custom',
            path: ['counties', i, 'townships', j],
            message: `duplicate township ${township} in ${county.county_geoid}`,
          });
        }
        seenTownships.add(key);
      });
    });
  });

export type IowaAppointedTownshipsFile = z.infer<typeof IowaAppointedTownshipsFileSchema>;

/** Normalizes an Iowa township name for county-scoped matching (`Mt. Vernon` == `Mount Vernon township`). */
export function normalizeIowaTownshipName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/\b(?:township|twp\.?)\s*$/iu, '')
    .replace(/\bmt\.?(?=\s|$)/giu, 'mount')
    .replace(/\bst\.?(?=\s|$)/giu, 'saint')
    .replace(/\s+/gu, ' ')
    .trim();
}

type AppointedIndex = {
  readonly allTownshipCounties: ReadonlySet<string>;
  readonly townshipKeys: ReadonlySet<string>;
};

let cachedIndex: AppointedIndex | null = null;

function buildAppointedIndex(file: IowaAppointedTownshipsFile): AppointedIndex {
  const allTownshipCounties = new Set<string>();
  const townshipKeys = new Set<string>();
  for (const county of file.counties) {
    if (county.all_townships === true) {
      allTownshipCounties.add(county.county_geoid);
    }
    for (const township of county.townships ?? []) {
      townshipKeys.add(`${county.county_geoid}|${normalizeIowaTownshipName(township)}`);
    }
  }
  return { allTownshipCounties, townshipKeys };
}

function loadAppointedIndexSync(): AppointedIndex {
  if (cachedIndex !== null) return cachedIndex;
  const path = join(repoRoot(), 'data', IA_APPOINTED_TOWNSHIPS_FILE);
  if (!existsSync(path)) {
    cachedIndex = { allTownshipCounties: new Set<string>(), townshipKeys: new Set<string>() };
    return cachedIndex;
  }
  const parsed = IowaAppointedTownshipsFileSchema.parse(parse(readFileSync(path, 'utf8')));
  cachedIndex = buildAppointedIndex(parsed);
  return cachedIndex;
}

/** True when Iowa township `name` in `countyGeoid` (e.g. `19001` or `19143`) appoints its officers. */
export function isIowaAppointedTownship(
  countyGeoid: string | null | undefined,
  townshipName: string,
): boolean {
  if (countyGeoid === null || countyGeoid === undefined || !/^19\d{3}$/.test(countyGeoid)) {
    return false;
  }
  const index = loadAppointedIndexSync();
  if (index.allTownshipCounties.has(countyGeoid)) {
    return true;
  }
  const normalized = normalizeIowaTownshipName(townshipName);
  if (normalized === '') return false;
  return index.townshipKeys.has(`${countyGeoid}|${normalized}`);
}

/** Clears the in-process cache; intended for tests. */
export function resetIowaAppointedTownshipsCache(): void {
  cachedIndex = null;
}
