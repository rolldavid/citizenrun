// DATA-funding-spending-purposes: the reviewed purpose map of a campaign's own spending (D-942 O-O).
// Each entry places one normalised purpose text, as filed by at least 20 committees, under one of
// the FEC's twelve disbursement purposes. Only the orchestrator writes the file, from the owner's
// approved draft; it starts empty, and then every uncoded payment counts as `not_categorised`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { SPENDING_PURPOSES } from '@citizenrun/shared/funding';
import type { SpendingPurpose } from '@citizenrun/shared/funding';
import { z } from 'zod';
import { parseDataFile } from './data-files-yaml.ts';

export const SPENDING_PURPOSES_FILE = join('funding', 'spending-purposes.yaml');

/**
 * A purpose text as the map and the draft key it: NFKD without combining marks, upper case, every
 * character outside A-Z and 0-9 a space, runs of spaces one, trimmed (as the donor draft key
 * normalises spellings).
 */
export function normalisePurposeText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** The purposes a map entry may name: every SPENDING_PURPOSES value but `not_categorised`. */
export const MAPPED_PURPOSES = SPENDING_PURPOSES.filter(
  (purpose): purpose is Exclude<SpendingPurpose, 'not_categorised'> =>
    purpose !== 'not_categorised',
);

const SpendingPurposeEntrySchema = z
  .strictObject({
    text: z.string().min(1).max(200),
    purpose: z.enum(MAPPED_PURPOSES),
    decided_on: IsoDateSchema,
  })
  .superRefine((entry, ctx) => {
    if (normalisePurposeText(entry.text) !== entry.text) {
      ctx.addIssue({ code: 'custom', path: ['text'], message: 'text must be normalised' });
    }
    if (looksPersonal(entry.text)) {
      ctx.addIssue({ code: 'custom', path: ['text'], message: 'text must hold no personal data' });
    }
  });

/** `data/funding/spending-purposes.yaml`: one entry per normalised text. */
export const SpendingPurposesSchema = z
  .array(SpendingPurposeEntrySchema)
  .max(5000)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, i) => {
      if (seen.has(entry.text)) {
        ctx.addIssue({ code: 'custom', path: [i, 'text'], message: 'one entry per text' });
      }
      seen.add(entry.text);
    });
  });
export type SpendingPurposeEntry = z.infer<typeof SpendingPurposeEntrySchema>;

/** The reviewed map, normalised text to purpose. */
export type SpendingPurposeMap = ReadonlyMap<string, Exclude<SpendingPurpose, 'not_categorised'>>;

/** The map of a parsed file. */
export function spendingPurposeMap(entries: readonly SpendingPurposeEntry[]): SpendingPurposeMap {
  return new Map(entries.map((entry) => [entry.text, entry.purpose] as const));
}

/** Reads and checks `<dataDir>/funding/spending-purposes.yaml`; a DataFileError names the paths. */
export function loadSpendingPurposes(dataDir: string): SpendingPurposeMap {
  const path = join(dataDir, SPENDING_PURPOSES_FILE);
  return spendingPurposeMap(
    parseDataFile(readFileSync(path, 'utf8'), path, SpendingPurposesSchema),
  );
}
