// Authoritative registry of Iowa townships whose trustees and clerk are appointed by the
// county board of supervisors under Iowa Code § 39.22(1) rather than elected.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SafeUrlSchema, text } from '@citizenrun/shared';
import { parse } from 'yaml';
import { z } from 'zod';
import { repoRoot } from './paths.ts';

export const IA_APPOINTED_TOWNSHIPS_FILE = 'ia-appointed-townships.yaml';

export const IowaAppointedCountySchema = z.strictObject({
  county_geoid: z.string().regex(/^19\d{3}$/),
  county: text(80),
  officers_are: z.literal('appointed'),
  citation: text(200),
  source_url: SafeUrlSchema,
  townships: z.array(text(120)).min(1),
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
      county.townships.forEach((township, j) => {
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
    .replace(/[.-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

let cachedIndex: ReadonlyMap<string, ReadonlySet<string>> | null = null;
let cachedCount = 0;

/** Reads and validates `<dir>/ia-appointed-townships.yaml` synchronously, returning null when absent. */
export function readIowaAppointedTownshipsFile(
  dir: string = join(repoRoot(), 'data'),
): IowaAppointedTownshipsFile | null {
  const path = join(dir, IA_APPOINTED_TOWNSHIPS_FILE);
  if (!existsSync(path)) return null;
  const parsed: unknown = parse(readFileSync(path, 'utf8'));
  return IowaAppointedTownshipsFileSchema.parse(parsed);
}

function appointedIndex(): ReadonlyMap<string, ReadonlySet<string>> {
  if (cachedIndex !== null) return cachedIndex;
  const file = readIowaAppointedTownshipsFile();
  const map = new Map<string, Set<string>>();
  let count = 0;
  if (file !== null) {
    for (const entry of file.counties) {
      const set = new Set<string>();
      for (const name of entry.townships) {
        set.add(normalizeIowaTownshipName(name));
        count += 1;
      }
      map.set(entry.county_geoid, set);
    }
  }
  cachedIndex = map;
  cachedCount = count;
  return map;
}

/** True when the given Iowa township in `countyGeoid` appoints its officers under Iowa Code § 39.22(1). */
export function isIowaAppointedTownship(
  countyGeoid: string | null | undefined,
  townshipName: string,
): boolean {
  if (!countyGeoid || !/^19\d{3}$/u.test(countyGeoid)) return false;
  const set = appointedIndex().get(countyGeoid);
  if (set === undefined) return false;
  return set.has(normalizeIowaTownshipName(townshipName));
}

/** Total count of appointed Iowa townships in `data/ia-appointed-townships.yaml`. */
export function iowaAppointedTownshipCount(): number {
  appointedIndex();
  return cachedCount;
}
