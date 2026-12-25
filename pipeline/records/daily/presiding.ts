// Presiding-officer table (`data/records/presiding.yaml`): maps legislative titles printed on roll
// calls (such as "Mr. Speaker" or "Mr. President") to the serving person by chamber and date range.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema, StateCodeSchema } from '@citizenrun/shared';
import { BodyKeySchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { parseDataFile } from '../../lib/data-files-yaml.ts';
import type { AliasEntry } from './parsers/common.ts';

export const PRESIDING_FILE = join('records', 'presiding.yaml');

const OpenStatesPersonKeySchema = z
  .string()
  .regex(/^openstates:ocd-person\/[0-9a-f-]+$/u, 'not an Open States person key');

export const PresidingOfficerEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    chamber: BodyKeySchema,
    title: z.enum(['speaker', 'president']).optional(),
    titles: z.array(z.string().min(1).max(100)).min(1).max(20).optional(),
    person: OpenStatesPersonKeySchema,
    from: IsoDateSchema,
    to: IsoDateSchema.nullable().optional(),
  })
  .superRefine((entry, ctx) => {
    const st = entry.state.toLowerCase();
    if (!entry.chamber.startsWith(`${st}-`)) {
      ctx.addIssue({
        code: 'custom',
        path: ['chamber'],
        message: 'chamber does not belong to state',
      });
    }
    if (entry.to !== undefined && entry.to !== null && entry.to < entry.from) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'end date precedes start date',
      });
    }
  });

export const PresidingOfficersFileSchema = z.array(PresidingOfficerEntrySchema);
export type PresidingOfficerEntry = z.infer<typeof PresidingOfficerEntrySchema>;

const SPEAKER_TITLES: readonly string[] = [
  'Speaker',
  'Mr. Speaker',
  'Mr Speaker',
  'Madam Speaker',
  'Speaker of the House',
  'Speaker of the Assembly',
];

const PRESIDENT_TITLES: readonly string[] = [
  'President',
  'Mr. President',
  'Mr President',
  'Madam President',
  'President of the Senate',
];

function defaultTitlesFor(entry: PresidingOfficerEntry): readonly string[] {
  if (entry.titles !== undefined) return entry.titles;
  if (entry.title === 'speaker') return SPEAKER_TITLES;
  if (entry.title === 'president') return PRESIDENT_TITLES;
  if (entry.chamber.endsWith('-senate')) return PRESIDENT_TITLES;
  return SPEAKER_TITLES;
}

/** Loads `data/records/presiding.yaml` under `repoRoot`; returns `[]` when the file is absent. */
export function loadPresidingOfficers(repoRoot: string): readonly PresidingOfficerEntry[] {
  const path = join(repoRoot, 'data', PRESIDING_FILE);
  if (!existsSync(path)) return [];
  return parseDataFile(readFileSync(path, 'utf8'), path, PresidingOfficersFileSchema);
}

/**
 * Expands a state's presiding-officer rows into chamber- and date-scoped alias entries for
 * `NameIndex`, using the dump's chamber organization id from `chambers`.
 */
export function presidingAliasesForState(
  entries: readonly PresidingOfficerEntry[],
  state: string,
  chambers: Readonly<Record<string, string>>,
): AliasEntry[] {
  const out: AliasEntry[] = [];
  for (const entry of entries) {
    if (entry.state !== state) continue;
    const orgId = chambers[entry.chamber];
    if (orgId === undefined || orgId === '') continue;
    for (const sourceName of defaultTitlesFor(entry)) {
      out.push({
        source_name: sourceName,
        person: entry.person,
        chamber: orgId,
        from: entry.from,
        to: entry.to ?? null,
        presiding: true,
      });
    }
  }
  return out;
}
