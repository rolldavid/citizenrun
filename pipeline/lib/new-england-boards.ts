// Typed Zod schema, sync/async loaders, and discovery-candidate builders for
// `data/discovered/new-england-board-pages.json` (address-only, zero PII):
//   - NH, VT, and ME school board pages (own sites, school unions, and Maine town pages)
//   - NH, VT, and ME town officer pages
//   - MA, CT, NH, VT, ME, and NY town elected-board pages (strictly bound to verified elected kinds)
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { StateCodeSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { isSuspiciousDomain } from '../crawlers/domain-guard.ts';
import { isKnownParkedHost } from '../crawlers/website-hygiene.ts';
import { normalizeElectedBoardKind } from '../ops/collection/site-vendor.ts';
import { DISCOVERED_DIR } from './held-discoveries.ts';
import { dataDir } from './paths.ts';

export const NEW_ENGLAND_BOARD_PAGES_FILE = 'new-england-board-pages.json';

function isSafeOfficialPageUrl(raw: string): boolean {
  if (raw.length < 8 || raw.length > 2000 || /\s/u.test(raw)) return false;
  if (/@|\b(?:mailto|tel):/iu.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username !== '' || parsed.password !== '') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host.includes('.')) return false;
    if (isSuspiciousDomain(host) || isKnownParkedHost(host)) return false;
    return true;
  } catch {
    return false;
  }
}

const OfficialPageUrlSchema = z
  .string()
  .min(8)
  .max(2000)
  .refine(isSafeOfficialPageUrl, 'must be a safe, non-parked official http/https URL');

const CleanTextSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => !looksPersonal(v), 'must not contain personal contact data');

const CensusKeySchema = z.string().regex(/^census:\d{6}$/u);

export const NewEnglandSchoolBoardPageSchema = z.strictObject({
  state: StateCodeSchema,
  unit_key: CensusKeySchema,
  body: CleanTextSchema,
  url: OfficialPageUrlSchema,
  page_kind: z.enum(['own_page', 'union_page', 'town_page', 'result_paper']),
  multi_board_page: z.boolean(),
  end_years_printed: z.boolean(),
  has_stale_2026_terms: z.boolean(),
  has_split_year_digits: z.boolean(),
  seats_seen: z.int().min(0).max(50),
});
export type NewEnglandSchoolBoardPage = z.infer<typeof NewEnglandSchoolBoardPageSchema>;

export const NewEnglandTownOfficerPageSchema = z.strictObject({
  state: StateCodeSchema,
  unit_key: CensusKeySchema,
  town: CleanTextSchema,
  url: OfficialPageUrlSchema,
  how_known: z.enum(['page_opened', 'search_text']),
  has_stale_2026_terms: z.boolean(),
  votes_in_november: z.boolean(),
});
export type NewEnglandTownOfficerPage = z.infer<typeof NewEnglandTownOfficerPageSchema>;

export const NewEnglandElectedBoardPageSchema = z.strictObject({
  state: StateCodeSchema,
  unit_key: CensusKeySchema.optional(),
  town: CleanTextSchema,
  board_kind: CleanTextSchema,
  url: OfficialPageUrlSchema,
  source_batch: z.enum(['ma_ct_boards', 'ne_ny_town_sitemaps']),
  has_stale_2026_terms: z.boolean(),
});
export type NewEnglandElectedBoardPage = z.infer<typeof NewEnglandElectedBoardPageSchema>;

export const NewEnglandBoardPagesFileSchema = z.strictObject({
  schema_version: z.literal(1),
  maine_town_school_headings: z.array(CleanTextSchema).min(1).max(20),
  school_boards: z.array(NewEnglandSchoolBoardPageSchema).max(5000),
  town_officer_pages: z.array(NewEnglandTownOfficerPageSchema).max(5000),
  elected_board_pages: z.array(NewEnglandElectedBoardPageSchema).max(10_000),
});
export type NewEnglandBoardPagesFile = z.infer<typeof NewEnglandBoardPagesFileSchema>;

let cachedDefault: NewEnglandBoardPagesFile | null = null;

function filePath(dir: string = dataDir()): string {
  return join(dir, DISCOVERED_DIR, NEW_ENGLAND_BOARD_PAGES_FILE);
}

/** Loads and validates `data/discovered/new-england-board-pages.json` asynchronously. */
export async function loadNewEnglandBoardPages(
  dir: string = dataDir(),
): Promise<NewEnglandBoardPagesFile> {
  const raw: unknown = JSON.parse(await readFile(filePath(dir), 'utf8'));
  return NewEnglandBoardPagesFileSchema.parse(raw);
}

/** Loads and validates `data/discovered/new-england-board-pages.json` synchronously (cached). */
export function loadNewEnglandBoardPagesSync(dir: string = dataDir()): NewEnglandBoardPagesFile {
  if (dir === dataDir() && cachedDefault !== null) {
    return cachedDefault;
  }
  const raw: unknown = JSON.parse(readFileSync(filePath(dir), 'utf8'));
  const parsed = NewEnglandBoardPagesFileSchema.parse(raw);
  if (dir === dataDir()) {
    cachedDefault = parsed;
  }
  return parsed;
}

/**
 * Returns verified elected board kinds per census `unit_key` for `state` from
 * `data/discovered/new-england-board-pages.json`, strictly excluding unverified or appointed boards.
 */
export function newEnglandElectedBoardKindsForState(
  state: string,
  data: NewEnglandBoardPagesFile = loadNewEnglandBoardPagesSync(),
): ReadonlyMap<string, readonly string[]> {
  const upper = state.trim().toUpperCase();
  const byUnit = new Map<string, Set<string>>();
  const addKind = (unitKey: string, rawKind: string) => {
    const normalized = normalizeElectedBoardKind(rawKind);
    if (normalized === null) return;
    let set = byUnit.get(unitKey);
    if (set === undefined) {
      set = new Set<string>();
      byUnit.set(unitKey, set);
    }
    set.add(normalized);
  };

  for (const row of data.elected_board_pages) {
    if (row.state === upper && row.unit_key !== undefined) {
      addKind(row.unit_key, row.board_kind);
    }
  }
  for (const row of data.town_officer_pages) {
    if (row.state === upper) {
      addKind(row.unit_key, 'select-board');
      addKind(row.unit_key, 'all-elected-officers');
    }
  }
  for (const row of data.school_boards) {
    if (row.state === upper) {
      addKind(row.unit_key, 'school-board');
    }
  }

  const out = new Map<string, readonly string[]>();
  for (const [k, set] of byUnit) {
    out.set(k, [...set].sort());
  }
  return out;
}
