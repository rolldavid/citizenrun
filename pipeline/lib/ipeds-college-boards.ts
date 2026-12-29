// Curated NCES IPEDS HD2024 crosswalk for public college and community-college governing boards.
// Maps Census GUS college board units (`census:<pid6>`) to their IPEDS UNITID, official federal
// institution name (`INSTNM`), multi-word alternate names (`IALIAS`, strictly 2+ words), and
// official website (`WEBADDR`, preferring SECTOR 0 district offices and excluding member-college
// or separated-district hosts). Loaded synchronously on demand from `data/ipeds-college-boards.json`.
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FieldMetaRow } from '@citizenrun/shared';
import { SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

export const IPEDS_COLLEGE_BOARDS_FILE = 'ipeds-college-boards.json';
export const IPEDS_HD_DATASET = 'nces-ipeds-hd';
export const IPEDS_HD_EDITION = '2024';
export const IPEDS_HD_URL = 'https://nces.ed.gov/ipeds/datacenter/data/HD2024.zip';

const CensusUnitKeySchema = z.string().regex(/^census:\d{6}$/, 'not a census:<pid6> unit key');
const IpedsUnitIdSchema = z.string().regex(/^\d{6}$/, 'not a six-digit IPEDS UNITID');

export const IpedsCollegeBoardEntrySchema = z.strictObject({
  unit: CensusUnitKeySchema,
  state: StateCodeSchema,
  unitid: IpedsUnitIdSchema,
  sector: z.union([z.literal(0), z.literal(1), z.literal(4)]),
  officialName: z.string().min(1).max(200),
  alternateNames: z.array(z.string().min(1).max(200)).max(20),
  website: SafeUrlSchema.nullable(),
  /** True when IPEDS holds only a member college rather than the governing district. */
  memberCollege: z.literal(true).optional(),
});

export type IpedsCollegeBoardEntry = z.infer<typeof IpedsCollegeBoardEntrySchema>;

export const IpedsCollegeBoardsFileSchema = z
  .strictObject({
    version: z.literal(1),
    dataset: z.literal(IPEDS_HD_DATASET),
    edition: z.string().min(4).max(20),
    sourceUrl: SafeUrlSchema,
    entries: z.array(IpedsCollegeBoardEntrySchema).min(1),
  })
  .superRefine((data, ctx) => {
    const seenUnits = new Set<string>();
    data.entries.forEach((entry, idx) => {
      if (seenUnits.has(entry.unit)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', idx, 'unit'],
          message: `duplicate college board unit ${entry.unit}`,
        });
      }
      seenUnits.add(entry.unit);
      if (entry.memberCollege === true && entry.website !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', idx, 'website'],
          message: `member-college entry ${entry.unit} must not carry a district website`,
        });
      }
    });
  });

export type IpedsCollegeBoardsFile = z.infer<typeof IpedsCollegeBoardsFileSchema>;

type CollegeBoardIndex = {
  readonly data: IpedsCollegeBoardsFile;
  readonly byPid6: ReadonlyMap<string, IpedsCollegeBoardEntry>;
  readonly byState: ReadonlyMap<string, readonly IpedsCollegeBoardEntry[]>;
};

let cachedIndex: CollegeBoardIndex | null = null;

function normalizePid6(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const pid6 = trimmed.startsWith('census:') ? trimmed.slice('census:'.length) : trimmed;
  return /^\d{6}$/.test(pid6) ? pid6 : null;
}

function buildIndex(data: IpedsCollegeBoardsFile): CollegeBoardIndex {
  const byPid6 = new Map<string, IpedsCollegeBoardEntry>();
  const byStateMutable = new Map<string, IpedsCollegeBoardEntry[]>();
  for (const entry of data.entries) {
    const pid6 = entry.unit.slice('census:'.length);
    byPid6.set(pid6, entry);
    const list = byStateMutable.get(entry.state) ?? [];
    list.push(entry);
    byStateMutable.set(entry.state, list);
  }
  const byState = new Map<string, readonly IpedsCollegeBoardEntry[]>();
  for (const [state, list] of byStateMutable) {
    byState.set(state, Object.freeze(list));
  }
  return { data, byPid6, byState };
}

function loadIndex(dir: string = dataDir()): CollegeBoardIndex {
  if (cachedIndex !== null && dir === dataDir()) return cachedIndex;
  const raw = readFileSync(join(dir, IPEDS_COLLEGE_BOARDS_FILE), 'utf8');
  const data = IpedsCollegeBoardsFileSchema.parse(JSON.parse(raw));
  const index = buildIndex(data);
  if (dir === dataDir()) cachedIndex = index;
  return index;
}

/** Clears the in-memory cache; intended for tests. */
export function clearIpedsCollegeBoardsCache(): void {
  cachedIndex = null;
}

/** Synchronously loads the validated `data/ipeds-college-boards.json` table. */
export function loadIpedsCollegeBoards(dir: string = dataDir()): IpedsCollegeBoardsFile {
  return loadIndex(dir).data;
}

/** Asynchronously validates `data/ipeds-college-boards.json` for `validateDataFiles()`. */
export async function validateIpedsCollegeBoardsFile(
  dir: string = dataDir(),
): Promise<IpedsCollegeBoardsFile | null> {
  const path = join(dir, IPEDS_COLLEGE_BOARDS_FILE);
  if (!existsSync(path)) return null;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    throw new DataFileError([
      `${IPEDS_COLLEGE_BOARDS_FILE}: invalid JSON (${error instanceof Error ? error.message : String(error)})`,
    ]);
  }
  const result = IpedsCollegeBoardsFileSchema.safeParse(parsedJson);
  if (!result.success) {
    throw new DataFileError(
      result.error.issues.map(
        (issue) => `${IPEDS_COLLEGE_BOARDS_FILE} ${issue.path.join('.')}: ${issue.message}`,
      ),
    );
  }
  return result.data;
}

/** Looks up one college board crosswalk row by 6-digit PID6 or `census:<pid6>` key. */
export function ipedsCollegeBoardByPid6(
  pid6OrKey: string | null | undefined,
): IpedsCollegeBoardEntry | null {
  const pid6 = normalizePid6(pid6OrKey);
  if (pid6 === null) return null;
  return loadIndex().byPid6.get(pid6) ?? null;
}

/** Returns all curated IPEDS college board entries in `state`. */
export function ipedsCollegeBoardsForState(state: string): readonly IpedsCollegeBoardEntry[] {
  return loadIndex().byState.get(state.trim().toUpperCase()) ?? [];
}

/**
 * Returns the federal institution name and multi-word alternate names a college board's website
 * may carry during site-identity checks. Member-college-only rows return an empty list so a
 * member campus page can never pass for its multi-college district.
 */
export function ipedsAlternateNamesForEntry(entry: IpedsCollegeBoardEntry): readonly string[] {
  if (entry.memberCollege === true) return [];
  return [entry.officialName, ...entry.alternateNames];
}

/**
 * Looks up the federal college names (`INSTNM` and multi-word `IALIAS`) for a unit by PID6 or
 * `census:<pid6>` key, optionally verifying the state code matches.
 */
export function ipedsAlternateNamesForUnit(
  pid6OrKey: string | null | undefined,
  state?: string | null,
): readonly string[] {
  const entry = ipedsCollegeBoardByPid6(pid6OrKey);
  if (entry === null) return [];
  if (state !== undefined && state !== null && state.trim().toUpperCase() !== entry.state) {
    return [];
  }
  return ipedsAlternateNamesForEntry(entry);
}

export type IpedsWebsiteOffer = {
  readonly address: string;
  readonly sector: 0 | 1 | 4;
  readonly entry: IpedsCollegeBoardEntry;
  readonly meta: FieldMetaRow;
};

/** Builds the `FieldMetaRow` proving an official website from NCES IPEDS HD2024. */
export function ipedsWebsiteMeta(entry: IpedsCollegeBoardEntry, checkedAt: string): FieldMetaRow {
  return {
    source_url: IPEDS_HD_URL,
    quote: `IPEDS HD2024 UNITID ${entry.unitid} | ${entry.officialName} | ${entry.state} | ${entry.website ?? ''}`,
    confidence: 'medium',
    checked_at: checkedAt,
  };
}

/**
 * Returns the IPEDS HD2024 website offer for a college board unit, or null when the unit is not
 * in the crosswalk or its IPEDS row is a member college / separated district without a district URL.
 */
export function ipedsWebsiteForUnit(
  pid6OrKey: string | null | undefined,
  checkedAt: string,
  state?: string | null,
): IpedsWebsiteOffer | null {
  const entry = ipedsCollegeBoardByPid6(pid6OrKey);
  if (entry === null || entry.website === null || entry.memberCollege === true) return null;
  if (state !== undefined && state !== null && state.trim().toUpperCase() !== entry.state) {
    return null;
  }
  return {
    address: entry.website,
    sector: entry.sector,
    entry,
    meta: ipedsWebsiteMeta(entry, checkedAt),
  };
}
