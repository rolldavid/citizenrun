// Verified per-place municipal ballot partisan designations (e.g., Illinois April municipal
// election files where ballot party labels determine whether a municipality's offices are
// partisan or nonpartisan, while places with no ballot label at all remain unset).
import { SafeUrlSchema, text } from '@citizenrun/shared';
import { z } from 'zod';

export const MUNICIPAL_PARTISAN_FILE = 'municipal-partisan.yaml';

export const MunicipalPartisanEntrySchema = z.strictObject({
  unit_key: z.string().regex(/^census:\d+$/),
  state: z.string().regex(/^[A-Z]{2}$/),
  name: text(140),
  partisan: z.boolean(),
  confidence: z.enum(['high', 'medium']),
  citation: text(300),
  source_url: SafeUrlSchema,
  quote: text(1000),
});

export type MunicipalPartisanEntry = z.infer<typeof MunicipalPartisanEntrySchema>;

export const MunicipalPartisanFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    entries: z.array(MunicipalPartisanEntrySchema).max(5000),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.entries.forEach((entry, i) => {
      const id = `${entry.state}|${entry.unit_key}`;
      if (seen.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', i, 'unit_key'],
          message: `duplicate entry for ${entry.state} ${entry.unit_key}`,
        });
      }
      seen.add(id);
    });
  });

export type MunicipalPartisanFile = z.infer<typeof MunicipalPartisanFileSchema>;

/** Builds a unit_key -> entry lookup map for one state. */
export function buildMunicipalPartisanIndex(
  file: MunicipalPartisanFile,
  state: string,
): ReadonlyMap<string, MunicipalPartisanEntry> {
  const upper = state.toUpperCase();
  const map = new Map<string, MunicipalPartisanEntry>();
  for (const entry of file.entries) {
    if (entry.state === upper) {
      map.set(entry.unit_key, entry);
    }
  }
  return map;
}
