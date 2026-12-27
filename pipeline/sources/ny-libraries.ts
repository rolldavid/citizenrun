// Verified New York school-district and special-legislative-district library directory table
// (`data/ny-libraries.json`) derived from the New York State Library public library directory
// (`nysl.nysed.gov/find-your-public-library`) and verified official library trustee pages.
//
// Emits zero-PII `special_district` `DirectoryRow` records carrying each elected library's
// official website (`unitSite`), verified board-of-trustees page (`bodyPage`), and verified
// board size (`bodySize`) so local body discovery jumps directly to verified library board pages
// instead of searching the open web. Excludes appointed boards (such as Clifton Park Library
// District) and libraries whose hosts refuse automated reading.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SafeUrlSchema, SourceKeySchema } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  officialUrl,
  words,
} from './state-local-rosters/types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['ny-state-library-districts'] as const;

export const NY_STATE_LIBRARY_SCHOOL_URL =
  'https://nysl.nysed.gov/find-your-public-library?field_library_type_target_id=24';
export const NY_STATE_LIBRARY_SPECIAL_URL =
  'https://nysl.nysed.gov/find-your-public-library?field_library_type_target_id=98';

export const NY_STATE_LIBRARY_DISTRICTS: DirectorySource = {
  key: 'ny-state-library-districts',
  state: 'NY',
  name: 'New York State Library Public School-District and Special-District Library Directory',
  publisher: 'New York State Library (New York State Education Department)',
  url: NY_STATE_LIBRARY_SCHOOL_URL,
  hosts: ['nysl.nysed.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nysed.gov/terms-of-use',
    sentence: 'Official New York State Education Department public library directory.',
    readOn: '2026-12-26',
  },
  fields: ['unitSite', 'bodyPage', 'bodySize'],
  notes:
    'Verified table of 207 New York library special districts (school district and special legislative district libraries) with directory type, official website, verified board-of-trustees page, and verified board size; zero personal contact data.',
};

export const NyLibraryDirectoryTypeSchema = z.enum([
  'public_school_district',
  'public_special_legislative_district',
  'public_town',
  'public_joint_town',
  'public_other',
  'not_in_directory',
]);

export const NyLibrarySiteStatusSchema = z.enum([
  'opens',
  'refuses',
  'no_answer',
  'no_address',
  'unknown',
]);

export const NyLibraryPageSourceSchema = z.enum(['board_page', 'minutes', 'host_only', 'none']);

export const NyLibraryEntrySchema = z.strictObject({
  censusKey: SourceKeySchema,
  name: z.string().min(1).max(200),
  county: z.string().min(1).max(100),
  directoryType: NyLibraryDirectoryTypeSchema,
  elected: z.boolean(),
  siteStatus: NyLibrarySiteStatusSchema,
  siteUrl: SafeUrlSchema.nullable(),
  trusteePageUrl: SafeUrlSchema.nullable(),
  trusteesChecked: z.number().int().min(1).max(50).nullable(),
  boardSizeVerified: z.boolean(),
  pageSource: NyLibraryPageSourceSchema,
});

export const NyLibrariesFileSchema = z.strictObject({
  libraries: z.array(NyLibraryEntrySchema).min(1),
});

export type NyLibraryEntry = z.infer<typeof NyLibraryEntrySchema>;
export type NyLibrariesFile = z.infer<typeof NyLibrariesFileSchema>;

const IsoDateSchema = z.iso.date();

const DIRECTORY_TYPE_LABEL: Readonly<Record<NyLibraryEntry['directoryType'], string>> = {
  public_school_district: 'Public School District',
  public_special_legislative_district: 'Public Special Legislative District',
  public_town: 'Public Town',
  public_joint_town: 'Public Joint Town',
  public_other: 'Public Other',
  not_in_directory: 'Unlisted',
};

/** Loads and validates the 207-row New York library table from `data/ny-libraries.json`. */
export async function loadNyLibraries(dir: string = dataDir()): Promise<readonly NyLibraryEntry[]> {
  const raw = await readFile(join(dir, 'ny-libraries.json'), 'utf8');
  const parsed = NyLibrariesFileSchema.parse(JSON.parse(raw));
  const seen = new Set<string>();
  for (const entry of parsed.libraries) {
    if (seen.has(entry.censusKey)) {
      throw new Error(`data/ny-libraries.json: duplicate censusKey ${entry.censusKey}`);
    }
    seen.add(entry.censusKey);
  }
  return parsed.libraries;
}

function sameHost(a: string, b: string): boolean {
  try {
    return (
      new URL(a).hostname.toLowerCase().replace(/^www\./u, '') ===
      new URL(b).hostname.toLowerCase().replace(/^www\./u, '')
    );
  } catch {
    return false;
  }
}

/**
 * Converts verified New York library entries into zero-PII `DirectoryRow` discovery/size records.
 * Skips appointed boards (`elected: false`), hosts that refuse automated reading, and rows with
 * neither a verified site nor a verified board size.
 */
export function buildNyLibraryDirectoryRows(
  entries: readonly NyLibraryEntry[],
  readOn: string,
): readonly DirectoryRow[] {
  if (!IsoDateSchema.safeParse(readOn).success) return [];
  const rows: DirectoryRow[] = [];

  for (const entry of entries) {
    if (!entry.elected) continue;
    if (entry.siteStatus === 'refuses') continue;

    const site = entry.siteUrl === null ? null : officialUrl(entry.siteUrl);
    const page = entry.trusteePageUrl === null ? null : officialUrl(entry.trusteePageUrl);
    const bodyPage = page !== null && (site === null || sameHost(site, page)) ? page : null;
    const bodySize = entry.boardSizeVerified ? entry.trusteesChecked : null;

    if (site === null && bodyPage === null && bodySize === null) continue;

    const sourceUrl =
      bodyPage ??
      site ??
      (entry.directoryType === 'public_special_legislative_district'
        ? NY_STATE_LIBRARY_SPECIAL_URL
        : NY_STATE_LIBRARY_SCHOOL_URL);
    const quoteParts = [
      entry.name,
      entry.county,
      DIRECTORY_TYPE_LABEL[entry.directoryType],
      bodySize !== null ? `${String(bodySize)} trustees` : null,
      bodyPage ?? site,
    ].filter((part): part is string => part !== null && part.trim() !== '');

    rows.push(
      directoryRow({
        directory: NY_STATE_LIBRARY_DISTRICTS.key,
        unit: {
          state: 'NY',
          name: entry.name,
          kind: 'special_district',
          county: entry.county,
        },
        selection: 'elected',
        bodySize,
        unitSite: site,
        bodyPage,
        sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn,
      }),
    );
  }

  return rows;
}

/** Reads the verified New York library discovery/size table into Stage 9 local directories. */
export async function readNyStateLibraryDistricts(
  ctx: Pick<RunContext, 'today'>,
  dir: string = dataDir(),
): Promise<DirectoryRead> {
  const entries = await loadNyLibraries(dir);
  const rawRows = buildNyLibraryDirectoryRows(entries, ctx.today);
  const clean = cleanRows(rawRows);
  return {
    kind: 'ok',
    directory: NY_STATE_LIBRARY_DISTRICTS.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
