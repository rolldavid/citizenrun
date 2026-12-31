// Typed catalog and snapshot-projection helper for Missouri April 6, 2027 live candidate-filing
// lists (`data/mo-filing-saves.yaml`).
//
// Keeps `data/year-end-saves.yaml` conflict-free while projecting fetchable entries directly into
// the exact `YearEndSaveEntry` shape (`entry`, `state`, `windows`, `holds_home_addresses`, `recipe`)
// so the year-end snapshot archiver can load them without schema translation.
//
// Statutory rule: RSMo 115.127.5 sets filing close on Tuesday, January 5, 2027 at 17:00 CT
// (overriding outdated December 31 dates still printed on individual county pages like Daviess).
// Charter exceptions (Raymore Dec 29 17:00 CT, Kansas City Jan 12 17:00 CT, Springfield Jan 19)
// are tracked explicitly alongside the January 26 certification follow-up (RSMo 115.125).
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, SlugSchema, StateCodeSchema } from '@citizenrun/shared';
import { parse } from 'yaml';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';

export const SOURCE_IDS = [
  'mo-april-2027-filing-lists',
  'mo-laclede-filing-list',
  'mo-jefferson-filing-list',
  'mo-stlouis-city-filing-list',
  'mo-boone-filing-list',
  'mo-daviess-filing-list',
  'mo-kceb-filing-list',
] as const;

export const MO_FILING_SAVES_FILE = 'mo-filing-saves.yaml';

export const MO_APRIL_2027_ELECTION_DATE = '2027-04-06' as const;

/** Statutory Missouri filing deadline under RSMo 115.127.5 (2026 law & 2027 SOS calendar). */
export const MO_APRIL_2027_STATUTORY_CLOSE = Object.freeze({
  date: '2027-01-05',
  time: '17:00',
  timezone: 'America/Chicago',
  statute: 'RSMo 115.127.5',
});

/** Statutory deadline for subdivisions to certify candidate lists to county election authorities. */
export const MO_APRIL_2027_CERTIFICATION_DEADLINE = Object.freeze({
  date: '2027-01-26',
  statute: 'RSMo 115.125',
});

function compilesRegex(pattern: string): boolean {
  try {
    new RegExp(pattern, 'iu');
    return true;
  } catch {
    return false;
  }
}

export const MoSaveRecipeSchema = z.strictObject({
  kind: z.literal('get_list'),
  urls: z.array(SafeUrlSchema).min(1).max(200),
  follow: z
    .string()
    .min(1)
    .max(300)
    .refine(compilesRegex, 'follow must be a valid regular expression')
    .optional(),
  max_follow: z.int().min(1).max(1000).optional(),
});
export type MoSaveRecipe = z.infer<typeof MoSaveRecipeSchema>;

export const MoFilingSaveEntrySchema = z
  .strictObject({
    entry: SlugSchema,
    state: StateCodeSchema,
    jurisdiction: z.string().min(1).max(200),
    census_key: z
      .string()
      .regex(/^census:\d{1,12}$/u)
      .nullable(),
    election_date: IsoDateSchema,
    filing_closes_on: IsoDateSchema,
    filing_closes_time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/u)
      .nullable(),
    filing_closes_tz: z.literal('America/Chicago'),
    filing_close_basis: z.enum(['statutory', 'charter']),
    printed_close_date: IsoDateSchema.nullable(),
    /** Distinct local office hours on closing day when narrower than the statutory 17:00 cutoff (e.g. Phelps #1 09:00-15:00). */
    local_hours_note: z.string().min(1).max(300).optional(),
    /** Operational local closing time (HH:MM) when earlier than `filing_closes_time`; never overwrites statutory deadline. */
    local_close_time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/u)
      .nullable()
      .optional(),
    /** Dates the filing office is closed during the filing window (e.g. 2026-12-31, 2027-01-01). */
    holiday_closures: z.array(IsoDateSchema).max(20).optional(),
    /** Conflicting or unverified conditions printed on the notice that must stay quarantined (e.g. stale eligibility year). */
    quarantined_conditions: z.array(z.string().min(1).max(300)).max(10).optional(),
    cadence_tier: z.enum(['daily_live', 'charter_live', 'charter_clerk', 'post_close_batch']),
    online_list_available: z.boolean(),
    holds_home_addresses: z.boolean().optional(),
    windows: z
      .array(z.strictObject({ from: IsoDateSchema, to: IsoDateSchema }))
      .min(1)
      .max(20),
    recipe: MoSaveRecipeSchema.nullable(),
    notes: z.string().min(1).max(1000),
  })
  .superRefine((item, ctx) => {
    item.windows.forEach((win, i) => {
      if (win.from > win.to) {
        ctx.addIssue({
          code: 'custom',
          path: ['windows', i],
          message: 'a window ends before it starts',
        });
      }
    });
    if (item.online_list_available && item.recipe === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['recipe'],
        message: 'online_list_available entries must provide a recipe',
      });
    }
    if (!item.online_list_available && item.recipe !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['recipe'],
        message: 'offline clerk-only entries must have recipe: null',
      });
    }
    if (
      item.filing_close_basis === 'statutory' &&
      item.filing_closes_on !== MO_APRIL_2027_STATUTORY_CLOSE.date
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['filing_closes_on'],
        message: `statutory April 2027 filing close must be ${MO_APRIL_2027_STATUTORY_CLOSE.date} (${MO_APRIL_2027_STATUTORY_CLOSE.statute})`,
      });
    }
  });
export type MoFilingSaveEntry = z.infer<typeof MoFilingSaveEntrySchema>;

export const MoFilingSavesFileSchema = z
  .array(MoFilingSaveEntrySchema)
  .max(200)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((item, i) => {
      if (seen.has(item.entry)) {
        ctx.addIssue({ code: 'custom', path: [i, 'entry'], message: 'duplicate entry' });
      }
      seen.add(item.entry);
    });
  });

/** Exact `year-end-saves.yaml` entry shape so the snapshot archiver can consume projected entries directly. */
export type YearEndCompatibleSaveEntry = {
  readonly entry: string;
  readonly state: string;
  readonly windows: readonly { readonly from: string; readonly to: string }[];
  readonly holds_home_addresses?: boolean;
  readonly recipe: MoSaveRecipe;
};

export type MoClosingScheduleItem = {
  readonly entry: string;
  readonly jurisdiction: string;
  readonly filingClosesOn: string;
  readonly filingClosesTime: string | null;
  readonly basis: 'statutory' | 'charter';
  readonly onlineListAvailable: boolean;
  readonly printedCloseDate: string | null;
};

/** Loads and validates `<dir>/mo-filing-saves.yaml`. */
export async function loadMoFilingSaves(
  dir: string = dataDir(),
): Promise<readonly MoFilingSaveEntry[]> {
  const path = join(dir, MO_FILING_SAVES_FILE);
  if (!existsSync(path)) return [];
  const raw = await readFile(path, 'utf8');
  const parsed: unknown = parse(raw, { uniqueKeys: true });
  return MoFilingSavesFileSchema.parse(parsed);
}

/** Projects online fetchable Missouri filing entries into `YearEndSaveEntry`-compatible objects. */
export function toYearEndSaveEntries(
  entries: readonly MoFilingSaveEntry[],
): readonly YearEndCompatibleSaveEntry[] {
  const out: YearEndCompatibleSaveEntry[] = [];
  for (const item of entries) {
    if (!item.online_list_available || item.recipe === null) continue;
    out.push({
      entry: item.entry,
      state: item.state,
      windows: item.windows,
      ...(item.holds_home_addresses !== undefined
        ? { holds_home_addresses: item.holds_home_addresses }
        : {}),
      recipe: item.recipe,
    });
  }
  return out;
}

/** Returns entries whose save windows cover `todayUtc` (`YYYY-MM-DD`). */
export function activeMoFilingSaves(
  entries: readonly MoFilingSaveEntry[],
  todayUtc: string,
): readonly MoFilingSaveEntry[] {
  return entries.filter((item) =>
    item.windows.some((win) => todayUtc >= win.from && todayUtc <= win.to),
  );
}

/** Returns the closing schedule ordered by filing deadline (earliest charter close first). */
export function moClosingSchedule(
  entries: readonly MoFilingSaveEntry[],
): readonly MoClosingScheduleItem[] {
  return [...entries]
    .map((item) => ({
      entry: item.entry,
      jurisdiction: item.jurisdiction,
      filingClosesOn: item.filing_closes_on,
      filingClosesTime: item.filing_closes_time,
      basis: item.filing_close_basis,
      onlineListAvailable: item.online_list_available,
      printedCloseDate: item.printed_close_date,
    }))
    .sort(
      (a, b) => a.filingClosesOn.localeCompare(b.filingClosesOn) || a.entry.localeCompare(b.entry),
    );
}

/** Returns entries where an election office prints a closing date that conflicts with statutory law. */
export function moPrintedCloseDiscrepancies(
  entries: readonly MoFilingSaveEntry[],
): readonly MoFilingSaveEntry[] {
  return entries.filter(
    (item) => item.printed_close_date !== null && item.printed_close_date !== item.filing_closes_on,
  );
}
