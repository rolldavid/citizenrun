// Institute of Museum and Library Services (IMLS) Public Libraries Survey (PLS) FY2024
// administrative entity reader. Reads LIBNAME, STABR, ZIP, and PHONE from the PLS_FY24_AE CSV
// inside the official zip archive and matches exclusively against active Census library special
// districts (never municipal or city libraries).
import type { Readable } from 'node:stream';
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { PhoneObservation } from '../contacts/confirm.ts';
import {
  buildContactPoint,
  formatUsPhone,
  isWithheldContactRole,
  normaliseUsPhone,
  privateOrCampaignProblem,
} from '../contacts/schema.ts';
import type { ContactPoint } from '../contacts/schema.ts';
import { readDelimited } from '../lib/csv.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import { DatasetUnavailableError, datasetTempFile, requireDatasetFile } from './dataset.ts';
import type { CensusUnitSummary } from './hud-housing-authorities.ts';

export const IMLS_PLS_SOURCE_ID = 'imls-library-districts';
export const SOURCE_IDS = ['imls-library-districts'] as const;

export const IMLS_PLS = Object.freeze({
  dataset: IMLS_PLS_SOURCE_ID,
  edition: 'fy2024',
  url: 'https://www.imls.gov/sites/default/files/2026-06/pls_fy2024_csv.zip',
  file: 'pls_fy2024_csv.zip',
  entryPattern: /^PLS_FY\d{2}_AE[^/]*\.csv$/i,
} as const);

export const IMLS_REQUIRED_COLUMNS = ['LIBNAME', 'STABR', 'ZIP', 'PHONE'] as const;

export const ImlsLibraryRowSchema = z.strictObject({
  fscskey: z.string().min(1).max(32).nullable(),
  libname: z.string().min(1).max(300),
  stabr: z.string().regex(/^[A-Z]{2}$/),
  zip: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
  phone: z
    .string()
    .regex(/^\d{10}$/)
    .nullable(),
  c_legbas: z.string().min(1).max(16).nullable(),
});
export type ImlsLibraryRow = z.infer<typeof ImlsLibraryRowSchema>;

export class ImlsLayoutError extends Error {
  override readonly name = 'ImlsLayoutError';
}

const MISSING_IMLS_MARK = /^(?:|-1|-3|-4|-9|M|N\/?A|NULL)$/i;

function cleanCell(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  if (MISSING_IMLS_MARK.test(trimmed)) return null;
  return trimmed;
}

function normaliseZip5(raw: string | null): string | null {
  if (raw === null) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 0) return null;
  if (digits.length >= 5) return digits.slice(0, 5);
  return digits.padStart(5, '0');
}

/**
 * Streams the IMLS `PLS_FY24_AE` CSV and reads only `LIBNAME`, `STABR`, `ZIP`, `PHONE` (plus
 * optional `FSCSKEY` and `C_LEGBAS` metadata). Throws `ImlsLayoutError` if any required column is
 * absent from the header.
 */
export async function readImlsPlsAdministrativeEntities(
  body: Readable,
): Promise<readonly ImlsLibraryRow[]> {
  let headerIdx: Readonly<Record<string, number>> | null = null;
  const rows: ImlsLibraryRow[] = [];

  for await (const { record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (headerIdx === null) {
      const map: Record<string, number> = {};
      record.forEach((col, idx) => {
        const key = col.trim().toUpperCase();
        if (key !== '' && map[key] === undefined) {
          map[key] = idx;
        }
      });
      for (const required of IMLS_REQUIRED_COLUMNS) {
        if (map[required] === undefined) {
          throw new ImlsLayoutError(`IMLS PLS AE header is missing required column ${required}`);
        }
      }
      headerIdx = map;
      continue;
    }

    const get = (name: string): string | null => {
      const idx = headerIdx?.[name];
      return idx === undefined ? null : cleanCell(record[idx]);
    };

    const libname = get('LIBNAME');
    const stabrRaw = get('STABR');
    if (libname === null || stabrRaw === null) continue;
    const stabr = stabrRaw.toUpperCase();
    if (!/^[A-Z]{2}$/.test(stabr)) continue;

    const rawPhone = get('PHONE');
    const phone = rawPhone === null ? null : normaliseUsPhone(rawPhone);
    const zip = normaliseZip5(get('ZIP'));

    rows.push({
      fscskey: get('FSCSKEY'),
      libname,
      stabr,
      zip,
      phone,
      c_legbas: get('C_LEGBAS')?.toUpperCase() ?? null,
    });
  }

  return rows;
}

/**
 * Downloads (or confirms cached) `pls_fy2024_csv.zip` and reads its `PLS_FY24_AE` CSV entry.
 * Returns null if the dataset is unavailable in this run.
 */
export async function loadImlsLibraryRows(
  ctx: RunContext,
): Promise<readonly ImlsLibraryRow[] | null> {
  let key: string;
  try {
    key = await requireDatasetFile(ctx, {
      dataset: IMLS_PLS.dataset,
      edition: IMLS_PLS.edition,
      url: IMLS_PLS.url,
      file: IMLS_PLS.file,
      expectContentType: /zip/i,
    });
  } catch (error) {
    if (error instanceof DatasetUnavailableError) {
      ctx.log.warn('imls.unavailable', { dataset: IMLS_PLS.dataset, reason: error.reason });
      return null;
    }
    throw error;
  }
  const temp = await datasetTempFile(ctx, key, '.zip');
  try {
    const entries = await listZip(temp.path);
    const aeEntry = entries.find((entry) =>
      IMLS_PLS.entryPattern.test(entry.name.split('/').pop() ?? ''),
    );
    if (aeEntry === undefined) {
      throw new ImlsLayoutError('IMLS PLS zip archive contains no PLS_FY*_AE CSV entry');
    }
    const stream = await openZipEntry(temp.path, aeEntry.name);
    return await readImlsPlsAdministrativeEntities(stream);
  } finally {
    await temp.remove();
  }
}

/**
 * True strictly for active Census special districts that are library districts. Excludes general
 * purpose cities, counties, townships, and school districts so municipal libraries never match.
 */
export function isCensusLibraryDistrict(unit: CensusUnitSummary): boolean {
  if (unit.active === false) return false;
  if (unit.tab !== undefined && unit.tab !== 'Special District') return false;
  if (unit.function_name !== undefined && unit.function_name !== null) {
    if (/\blibrar/i.test(unit.function_name)) return true;
  }
  return /\blibrary\s+(?:district|system|authority|board)\b/i.test(unit.unit_name);
}

function normaliseLibraryName(raw: string): string {
  return raw
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019,]/g, '')
    .replace(/\b(?:the|of)\b/g, ' ')
    .replace(/\bdist\.?\b/g, 'district')
    .replace(/\bpub\.?\b/g, 'public')
    .replace(/\blib\.?\b/g, 'library')
    .replace(/\bco\.?\b/g, 'county')
    .replace(/\bst\.?\b/g, 'saint')
    .replace(/\b(?:free\s+)?public\s+library\s+district\b/g, 'library district')
    .replace(/\bcommunity\s+library\s+district\b/g, 'library district')
    .replace(/\bmemorial\s+library\s+district\b/g, 'library district')
    .replace(/\b(?:free\s+)?public\s+library\b/g, 'library')
    .replace(/\blibrary\s+district\b/g, 'library')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type ImlsLibraryMatchResult = {
  readonly contacts: readonly ContactPoint[];
  readonly phoneObservations: readonly PhoneObservation[];
  readonly matchedDistricts: number;
  readonly skippedNonDistricts: number;
};

/**
 * Matches IMLS PLS administrative entities exclusively against active Census library districts.
 * City, county, and municipal libraries that do not correspond to a Census library special
 * district are skipped.
 */
export function matchImlsToCensusLibraryDistricts(
  rows: readonly ImlsLibraryRow[],
  censusUnits: readonly CensusUnitSummary[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): ImlsLibraryMatchResult {
  if (!IsoDateSchema.safeParse(options.checkedAt).success) {
    throw new RangeError('checkedAt must be an ISO date (YYYY-MM-DD)');
  }
  const sourceUrl = options.sourceUrl ?? IMLS_PLS.url;
  if (!SafeUrlSchema.safeParse(sourceUrl).success) {
    throw new RangeError('sourceUrl must be a safe https URL');
  }

  const byStateAndName = new Map<string, CensusUnitSummary[]>();
  for (const unit of censusUnits) {
    if (!isCensusLibraryDistrict(unit) || unit.state === null) continue;
    const key = `${unit.state}|${normaliseLibraryName(unit.unit_name)}`;
    const list = byStateAndName.get(key) ?? [];
    list.push(unit);
    byStateAndName.set(key, list);
  }

  const contacts: ContactPoint[] = [];
  const phoneObservations: PhoneObservation[] = [];
  const matchedPids = new Set<string>();
  let skippedNonDistricts = 0;

  for (const row of rows) {
    if (row.phone === null) {
      skippedNonDistricts += 1;
      continue;
    }
    const candidates = byStateAndName.get(`${row.stabr}|${normaliseLibraryName(row.libname)}`);
    if (candidates === undefined || candidates.length === 0) {
      skippedNonDistricts += 1;
      continue;
    }

    let unit: CensusUnitSummary | undefined;
    if (candidates.length === 1) {
      const only = candidates[0];
      // If the IMLS row is not explicitly coded as a library district (LD) and does not say
      // "district" in its name, require ZIP3 alignment to avoid matching a municipal library of
      // the same name in a different part of the state.
      const explicitlyDistrict = row.c_legbas === 'LD' || /\bdistrict\b/i.test(row.libname);
      if (
        only !== undefined &&
        (explicitlyDistrict ||
          row.zip === null ||
          only.zip === null ||
          row.zip.slice(0, 3) === only.zip.slice(0, 3))
      ) {
        unit = only;
      }
    } else if (row.zip !== null) {
      const exactZip = candidates.filter((c) => c.zip === row.zip);
      if (exactZip.length === 1) {
        unit = exactZip[0];
      } else {
        const zip3 = candidates.filter(
          (c) => c.zip !== null && c.zip.slice(0, 3) === row.zip?.slice(0, 3),
        );
        if (zip3.length === 1) unit = zip3[0];
      }
    }

    if (unit === undefined || matchedPids.has(unit.pid6)) {
      skippedNonDistricts += 1;
      continue;
    }
    matchedPids.add(unit.pid6);

    const ownerKey = `census:${unit.pid6}`;
    if (
      isWithheldContactRole(row.libname, unit.unit_name) ||
      privateOrCampaignProblem(row.libname, unit.unit_name) !== null
    ) {
      continue;
    }
    const formatted = formatUsPhone(row.phone);
    const quote = `${row.libname}, ${formatted}`.trim();

    contacts.push(
      buildContactPoint({
        owner_kind: 'unit',
        owner_key: ownerKey,
        official_role: null,
        kind: 'phone',
        value: formatted,
        label: 'public library',
        source_id: IMLS_PLS_SOURCE_ID,
        source_url: sourceUrl,
        quote,
        checked_at: options.checkedAt,
        confirmation: 'single_source',
        agreeing_sources: [IMLS_PLS_SOURCE_ID],
        recipient_title: null,
      }),
    );
    phoneObservations.push({
      owner_kind: 'unit',
      owner_key: ownerKey,
      raw_phone: row.phone,
      source_id: IMLS_PLS_SOURCE_ID,
      source_url: sourceUrl,
      quote,
      checked_at: options.checkedAt,
      label: 'public library',
      source_tier: 'federal_register',
      unit_name: unit.unit_name,
    });
  }

  return {
    contacts,
    phoneObservations,
    matchedDistricts: matchedPids.size,
    skippedNonDistricts,
  };
}
