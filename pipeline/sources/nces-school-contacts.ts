// National Center for Education Statistics (NCES) Common Core of Data (CCD) Local Education Agency
// (LEA) official school district contact reader. Reads institutional PHONE and mailing/location
// address columns from the official CCD LEA directory CSV, joins strictly by LEAID -> Census PID6
// crosswalk (never fuzzy name matching), and emits schema-rev-35-compliant school district contacts.
import type { Readable } from 'node:stream';
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { PhoneObservation } from '../contacts/confirm.ts';
import {
  buildVerifiedPostalAddress,
  checkRowCountAlarm,
  cleanDirectoryField,
  contactFeedSnapshotKey,
  createContactFeedSnapshotSchema,
  createRefusalTally,
  normaliseZip5,
  sha256Digest,
} from '../contacts/feed-cache.ts';
import type { ContactFeedLoadResult } from '../contacts/feed-cache.ts';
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
import { openZipEntry } from '../lib/zip.ts';
import { DatasetUnavailableError, datasetTempFile, requireDatasetFile } from './dataset.ts';
import { CCD_LEA } from './nces-edge.ts';

export const NCES_SCHOOL_CONTACTS_SOURCE_ID = 'nces-ccd-lea';
export const SOURCE_IDS = ['nces-ccd-lea'] as const;

export const NCES_REQUIRED_CONTACT_COLUMNS = [
  'LEAID',
  'ST',
  'LEA_NAME',
  'PHONE',
  'SY_STATUS',
] as const;

export const NCES_MIN_ACTIVE_ROWS = 15_000;
export const NCES_MAX_DROP_FRACTION = 0.05;

/** Operational CCD LEA status codes (1=Open, 3=New, 4=Added, 8=Reopened). */
const ACTIVE_SY_STATUS: ReadonlySet<string> = new Set(['1', '3', '4', '8']);

/** NCES missing-value sentinel tokens. */
const NCES_MISSING = /^(?:|-1|-2|-9|M|N|N\/A|NULL)$/i;

export const NcesSchoolContactRowSchema = z.strictObject({
  leaid: z.string().regex(/^\d{7}$/),
  state: z.string().regex(/^[A-Z]{2}$/),
  lea_name: z.string().min(1).max(300),
  phone: z
    .string()
    .regex(/^\d{10}$/)
    .nullable(),
  mstreet1: z.string().min(1).max(300).nullable(),
  mcity: z.string().min(1).max(150).nullable(),
  mstate: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  mzip: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
  lstreet1: z.string().min(1).max(300).nullable(),
  lcity: z.string().min(1).max(150).nullable(),
  lstate: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  lzip: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
});
export type NcesSchoolContactRow = z.infer<typeof NcesSchoolContactRowSchema>;

export class NcesSchoolContactLayoutError extends Error {
  override readonly name = 'NcesSchoolContactLayoutError';
}

function cleanNcesCell(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = cleanDirectoryField(raw);
  if (trimmed === null || NCES_MISSING.test(trimmed)) return null;
  return trimmed;
}

function normaliseStateCode(raw: string | null): string | null {
  if (raw === null) return null;
  const upper = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(upper) ? upper : null;
}

/**
 * Streams the NCES CCD LEA directory CSV and reads institutional agency contact columns (`LEAID`,
 * `ST`, `LEA_NAME`, `PHONE`, mailing/location address fields) for operational agencies only.
 * Throws `NcesSchoolContactLayoutError` when any required column is missing.
 */
export async function readNcesSchoolContactRows(
  body: Readable,
): Promise<readonly NcesSchoolContactRow[]> {
  let headerIdx: Readonly<Record<string, number>> | null = null;
  const rows: NcesSchoolContactRow[] = [];

  for await (const { record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (headerIdx === null) {
      const map: Record<string, number> = {};
      record.forEach((col, idx) => {
        const key = col.trim().toUpperCase();
        if (key !== '' && map[key] === undefined) map[key] = idx;
      });
      for (const required of NCES_REQUIRED_CONTACT_COLUMNS) {
        if (map[required] === undefined) {
          throw new NcesSchoolContactLayoutError(
            `NCES CCD LEA header is missing required column ${required}`,
          );
        }
      }
      headerIdx = map;
      continue;
    }

    const get = (name: string): string | null => {
      const idx = headerIdx?.[name];
      return idx === undefined ? null : cleanNcesCell(record[idx]);
    };

    const status = get('UPDATED_STATUS') ?? get('SY_STATUS');
    if (status !== null && !ACTIVE_SY_STATUS.has(status)) continue;

    const rawLeaid = get('LEAID');
    if (rawLeaid === null) continue;
    const leaidDigits = rawLeaid.replace(/\D/g, '').padStart(7, '0');
    if (!/^\d{7}$/.test(leaidDigits)) continue;

    const state = normaliseStateCode(get('ST'));
    const leaName = get('LEA_NAME');
    if (state === null || leaName === null) continue;

    const rawPhone = get('PHONE');
    const phone = rawPhone === null ? null : normaliseUsPhone(rawPhone);

    rows.push({
      leaid: leaidDigits,
      state,
      lea_name: leaName,
      phone,
      mstreet1: get('MSTREET1'),
      mcity: get('MCITY'),
      mstate: normaliseStateCode(get('MSTATE')),
      mzip: normaliseZip5(get('MZIP')),
      lstreet1: get('LSTREET1'),
      lcity: get('LCITY'),
      lstate: normaliseStateCode(get('LSTATE')),
      lzip: normaliseZip5(get('LZIP')),
    });
  }

  return rows;
}

/**
 * Loads NCES CCD LEA school contact rows from the dataset archive with SHA-256 change detection,
 * row-count alarms, and last-good snapshot retention when the download fails or drops unexpectedly.
 */
export async function loadCachedNcesSchoolContacts(
  ctx: RunContext,
  opts: { readonly minRows?: number; readonly maxDropFraction?: number } = {},
): Promise<ContactFeedLoadResult<NcesSchoolContactRow>> {
  const minRows = opts.minRows ?? NCES_MIN_ACTIVE_ROWS;
  const maxDropFraction = opts.maxDropFraction ?? NCES_MAX_DROP_FRACTION;
  const snapshotKey = contactFeedSnapshotKey(`${NCES_SCHOOL_CONTACTS_SOURCE_ID}-contacts`);
  const snapshotSchema = createContactFeedSnapshotSchema(NcesSchoolContactRowSchema);
  const previous = await ctx.bucket.readIndexFile(snapshotKey, snapshotSchema);

  const retainError = (reason: string): ContactFeedLoadResult<NcesSchoolContactRow> => {
    ctx.log.warn('contacts.feed.retained_last_good', {
      source_id: NCES_SCHOOL_CONTACTS_SOURCE_ID,
      reason,
      has_last_good: previous !== null,
      previous_rows: previous?.row_count ?? 0,
    });
    if (previous !== null) {
      return {
        status: 'retained_on_error',
        rows: previous.rows,
        checkedAt: previous.checked_at,
        sha256: previous.sha256,
        etag: previous.etag,
        lastModified: previous.last_modified,
        alarmReason: reason,
      };
    }
    return {
      status: 'unavailable',
      rows: [],
      checkedAt: ctx.today,
      sha256: null,
      etag: null,
      lastModified: null,
      alarmReason: reason,
    };
  };

  let datasetKey: string;
  try {
    datasetKey = await requireDatasetFile(ctx, {
      dataset: CCD_LEA.dataset,
      edition: CCD_LEA.edition,
      url: CCD_LEA.url,
      file: CCD_LEA.file,
      expectContentType: /zip/i,
    });
  } catch (error) {
    if (error instanceof DatasetUnavailableError) {
      return retainError(error.reason);
    }
    throw error;
  }

  const rawBytes = await ctx.bucket.getBytes(datasetKey);
  if (rawBytes === null) {
    return retainError('dataset_missing');
  }
  const sha256 = sha256Digest(rawBytes);
  if (previous !== null && sha256 === previous.sha256) {
    return {
      status: 'unchanged',
      rows: previous.rows,
      checkedAt: previous.checked_at,
      sha256: previous.sha256,
      etag: previous.etag,
      lastModified: previous.last_modified,
      alarmReason: null,
    };
  }

  const temp = await datasetTempFile(ctx, datasetKey, '.zip');
  let rows: readonly NcesSchoolContactRow[];
  try {
    const stream = await openZipEntry(temp.path, CCD_LEA.entry);
    rows = await readNcesSchoolContactRows(stream);
  } catch {
    return retainError('parse_error');
  } finally {
    await temp.remove();
  }

  const alarmReason = checkRowCountAlarm(rows.length, previous?.row_count ?? null, {
    minRows,
    maxDropFraction,
  });
  if (alarmReason !== null) {
    ctx.log.warn('contacts.feed.row_drop_alarm', {
      source_id: NCES_SCHOOL_CONTACTS_SOURCE_ID,
      reason: alarmReason,
      observed_rows: rows.length,
      previous_rows: previous?.row_count ?? 0,
    });
    if (previous !== null) {
      return {
        status: 'retained_on_alarm',
        rows: previous.rows,
        checkedAt: previous.checked_at,
        sha256: previous.sha256,
        etag: previous.etag,
        lastModified: previous.last_modified,
        alarmReason,
      };
    }
    return {
      status: 'unavailable',
      rows: [],
      checkedAt: ctx.today,
      sha256: null,
      etag: null,
      lastModified: null,
      alarmReason,
    };
  }

  await ctx.bucket.putJson(
    snapshotKey,
    {
      source_id: NCES_SCHOOL_CONTACTS_SOURCE_ID,
      url: CCD_LEA.url,
      etag: null,
      last_modified: null,
      sha256,
      checked_at: ctx.today,
      row_count: rows.length,
      rows: [...rows],
    },
    snapshotSchema,
  );

  return {
    status: 'updated',
    rows,
    checkedAt: ctx.today,
    sha256,
    etag: null,
    lastModified: null,
    alarmReason: null,
  };
}

export type NcesCensusSchoolUnit = {
  readonly pid6: string;
  readonly leaid: string;
  readonly unit_name: string;
  readonly state: string | null;
  readonly website?: string | null;
  readonly active?: boolean;
};

export type NcesSchoolContactMatchResult = {
  readonly contacts: readonly ContactPoint[];
  readonly phoneObservations: readonly PhoneObservation[];
  readonly matchedDistricts: number;
  readonly unmatchedRows: number;
  readonly refusedByReason: Readonly<Record<string, number>>;
};

/**
 * Matches NCES CCD LEA contact rows strictly by exact `LEAID` crosswalk to active Census school
 * districts, emitting school-district office phones and verified PO-box/public-building addresses.
 */
export function matchNcesSchoolContacts(
  rows: readonly NcesSchoolContactRow[],
  schoolUnits: readonly NcesCensusSchoolUnit[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): NcesSchoolContactMatchResult {
  if (!IsoDateSchema.safeParse(options.checkedAt).success) {
    throw new RangeError('checkedAt must be an ISO date (YYYY-MM-DD)');
  }
  const sourceUrl = options.sourceUrl ?? CCD_LEA.url;
  if (!SafeUrlSchema.safeParse(sourceUrl).success) {
    throw new RangeError('sourceUrl must be a safe https URL');
  }

  const tally = createRefusalTally();
  const unitByLeaid = new Map<string, NcesCensusSchoolUnit>();
  for (const unit of schoolUnits) {
    if (unit.active === false) continue;
    const cleanId = unit.leaid.replace(/\D/g, '').padStart(7, '0');
    if (/^\d{7}$/.test(cleanId) && !unitByLeaid.has(cleanId)) {
      unitByLeaid.set(cleanId, unit);
    }
  }

  // First pass: resolve exact LEAID matches and detect any shared street addresses across districts.
  type MatchedSchool = {
    readonly row: NcesSchoolContactRow;
    readonly unit: NcesCensusSchoolUnit;
    readonly ownerKey: string;
  };
  const matched: MatchedSchool[] = [];
  const matchedPids = new Set<string>();
  const streetOwners = new Map<string, Set<string>>();
  let unmatchedRows = 0;

  for (const row of rows) {
    const unit = unitByLeaid.get(row.leaid);
    if (unit === undefined || (unit.state !== null && unit.state !== row.state)) {
      unmatchedRows += 1;
      tally.add('unmatched_leaid');
      continue;
    }
    if (matchedPids.has(unit.pid6)) {
      tally.add('duplicate_unit');
      continue;
    }
    matchedPids.add(unit.pid6);
    const ownerKey = `census:${unit.pid6}`;
    matched.push({ row, unit, ownerKey });

    const addrPreview = resolveSchoolAddress(row, unit);
    if (addrPreview?.streetDedupeKey !== null && addrPreview?.streetDedupeKey !== undefined) {
      const owners = streetOwners.get(addrPreview.streetDedupeKey) ?? new Set<string>();
      owners.add(ownerKey);
      streetOwners.set(addrPreview.streetDedupeKey, owners);
    }
  }

  const contacts: ContactPoint[] = [];
  const phoneObservations: PhoneObservation[] = [];

  for (const { row, unit, ownerKey } of matched) {
    if (isWithheldContactRole(row.lea_name) || isWithheldContactRole(unit.unit_name)) {
      tally.add('office_withheld');
      continue;
    }
    const privacyIssue =
      privateOrCampaignProblem(row.lea_name) ?? privateOrCampaignProblem(unit.unit_name);
    if (privacyIssue !== null) {
      tally.add(privacyIssue);
      continue;
    }

    if (row.phone !== null) {
      const formatted = formatUsPhone(row.phone);
      const quote = `${unit.unit_name}, School District Office ${formatted}`;
      contacts.push(
        buildContactPoint({
          owner_kind: 'unit',
          owner_key: ownerKey,
          official_role: null,
          kind: 'phone',
          value: formatted,
          label: 'school district office',
          source_id: NCES_SCHOOL_CONTACTS_SOURCE_ID,
          source_url: sourceUrl,
          quote,
          checked_at: options.checkedAt,
          confirmation: 'single_source',
          agreeing_sources: [NCES_SCHOOL_CONTACTS_SOURCE_ID],
          recipient_title: null,
        }),
      );
      phoneObservations.push({
        owner_kind: 'unit',
        owner_key: ownerKey,
        raw_phone: row.phone,
        source_id: NCES_SCHOOL_CONTACTS_SOURCE_ID,
        source_url: sourceUrl,
        quote,
        checked_at: options.checkedAt,
        label: 'school district office',
        source_tier: 'federal_register',
        unit_name: unit.unit_name,
        homepage_url: unit.website ?? null,
      });
    } else {
      tally.add('missing_phone');
    }

    const address = resolveSchoolAddress(row, unit);
    if (address !== null) {
      if (
        address.streetDedupeKey !== null &&
        (streetOwners.get(address.streetDedupeKey)?.size ?? 0) > 1
      ) {
        tally.add('shared_street');
      } else {
        contacts.push(
          buildContactPoint({
            owner_kind: 'unit',
            owner_key: ownerKey,
            official_role: null,
            kind: 'postal_address',
            value: address.value,
            label: address.kind === 'po_box' ? 'mailing address' : 'school district office',
            source_id: NCES_SCHOOL_CONTACTS_SOURCE_ID,
            source_url: sourceUrl,
            quote: address.quote,
            checked_at: options.checkedAt,
            confirmation: 'single_source',
            agreeing_sources: [NCES_SCHOOL_CONTACTS_SOURCE_ID],
            recipient_title: null,
          }),
        );
      }
    } else if (row.mstreet1 !== null || row.lstreet1 !== null) {
      tally.add('no_public_building');
    }
  }

  return {
    contacts,
    phoneObservations,
    matchedDistricts: matchedPids.size,
    unmatchedRows,
    refusedByReason: tally.snapshot(),
  };
}

function resolveSchoolAddress(row: NcesSchoolContactRow, unit: NcesCensusSchoolUnit) {
  // Prefer mailing PO Box first; fall back to mailing/location street only if a public building is named.
  const mailing = buildVerifiedPostalAddress({
    unitName: unit.unit_name,
    street: row.mstreet1,
    city: row.mcity,
    state: row.mstate ?? row.state,
    zip: row.mzip,
    allowStreet: unit.website !== undefined && unit.website !== null,
  });
  if (mailing !== null) return mailing;

  return buildVerifiedPostalAddress({
    unitName: unit.unit_name,
    street: row.lstreet1,
    city: row.lcity,
    state: row.lstate ?? row.state,
    zip: row.lzip,
    allowStreet: unit.website !== undefined && unit.website !== null,
  });
}
