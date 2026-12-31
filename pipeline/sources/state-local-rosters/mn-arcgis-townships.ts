// Minnesota county ArcGIS FeatureServer township officer readers:
//
// 1. `mn-goodhue-townships`: Goodhue County Township Election Management layer
//    (`Township_Election_Management/FeatureServer/0`). Explicitly requests ONLY the town name,
//    edit timestamp, officer name, and term-expiration fields in `outFields` — NEVER requests
//    home addresses, city/zip, phone numbers, email addresses, or deputy fields. Skips the empty
//    Red Wing row, drops expired terms (e.g. Holden and Kenyon printing 2021-2025), and preserves
//    appointed clerk/treasurer designations as `selection: 'appointed'`.
// 2. `mn-st-louis-townships`: St. Louis County Auditor Township and City Officers layer
//    (`Township_and_City_Officers/FeatureServer/0`). Explicitly requests ONLY jurisdiction and
//    elected township officer name fields (`Supervisor`..`Supervisor5`, `Clerk`, `Treasurer`),
//    drops unorganized territories (`Unorganized = Yes`), skips `N/A`/`Vacant` placeholders, and
//    stops gracefully with a `blocked` read whenever the layer requires sign-in or returns an
//    ArcGIS auth error (HTTP 401/403 or error codes 498/499).
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  isTermCurrentForElection,
  normalizeTermEndIso,
} from '../../stages/local/roster-retention.ts';
import { streamTransient } from './batch23-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['mn-goodhue-townships', 'mn-st-louis-townships'] as const;

export const MN_GOODHUE_LAYER_URL =
  'https://services5.arcgis.com/zCDVc272xQCnwjzc/arcgis/rest/services/Township_Election_Management/FeatureServer/0';
export const MN_ST_LOUIS_LAYER_URL =
  'https://services3.arcgis.com/PBz5hDp35DPCX9Xs/arcgis/rest/services/Township_and_City_Officers/FeatureServer/0';

/** Strict non-PII allowlist of Goodhue County FeatureServer attributes (no address, phone, or email). */
export const GOODHUE_OUT_FIELDS = [
  'TOWNSHIP',
  'EditDate',
  'chairperson_name',
  'chairperson_term_expires',
  'supervisor_1_name',
  'supervisor_1_term_expires',
  'supervisor_2_name',
  'supervisor_2_term_expires',
  'treasurer_name',
  'treasurer_term_expires',
  'Clerk_Name',
  'clerk_term_expires',
] as const;

/** Strict non-PII allowlist of St. Louis County FeatureServer attributes (no address, phone, or email). */
export const ST_LOUIS_OUT_FIELDS = [
  'MCD_NAME',
  'TSHIP_NAME',
  'CVT',
  'Unorganized',
  'last_edited_date',
  'Supervisor',
  'Supervisor2',
  'Supervisor3',
  'Supervisor4',
  'Supervisor5',
  'Clerk',
  'Treasurer',
] as const;

export const MN_GOODHUE_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MN',
  name: 'Goodhue County Township Officers Map Layer',
  publisher: 'Goodhue County Auditor-Treasurer',
  url: MN_GOODHUE_LAYER_URL,
  hosts: ['services5.arcgis.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'role', 'holder', 'termEnd', 'selection'],
  notes:
    'Queries only town name, officer name, and term expiration fields from the Goodhue County Township Election Management ArcGIS layer (excluding all home addresses, phones, and emails); skips Red Wing and drops expired terms.',
};

export const MN_ST_LOUIS_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MN',
  name: 'St. Louis County Township Officers Map Layer',
  publisher: 'St. Louis County Auditor',
  url: MN_ST_LOUIS_LAYER_URL,
  hosts: ['services3.arcgis.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Queries only jurisdiction and elected township officer name fields from the St. Louis County Auditor ArcGIS layer (excluding all addresses, phones, emails, and unorganized territories); stops gracefully if sign-in is required.',
};

const MAX_JSON_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();
const MN_MARCH_2026_ELECTION = '2026-03-10';
const MN_MARCH_2027_HOLD = '2027-03-09';

const EMPTY_VALUE_RE = /^(?:n\/?a|none|vacant|open|tbd|unfilled|-|--|\?)$/iu;

const ArcGisErrorSchema = z.object({
  error: z.object({
    code: z.number().optional(),
    message: z.string().optional(),
  }),
});

const GoodhueAttributesSchema = z.object({
  TOWNSHIP: z.string().nullable().optional(),
  EditDate: z.number().nullable().optional(),
  chairperson_name: z.string().nullable().optional(),
  chairperson_term_expires: z.union([z.string(), z.number()]).nullable().optional(),
  supervisor_1_name: z.string().nullable().optional(),
  supervisor_1_term_expires: z.union([z.string(), z.number()]).nullable().optional(),
  supervisor_2_name: z.string().nullable().optional(),
  supervisor_2_term_expires: z.union([z.string(), z.number()]).nullable().optional(),
  treasurer_name: z.string().nullable().optional(),
  treasurer_term_expires: z.union([z.string(), z.number()]).nullable().optional(),
  Clerk_Name: z.string().nullable().optional(),
  clerk_term_expires: z.union([z.string(), z.number()]).nullable().optional(),
});

const GoodhueLayerSchema = z.object({
  exceededTransferLimit: z.literal(false).optional(),
  features: z
    .array(z.object({ attributes: GoodhueAttributesSchema }))
    .min(1)
    .max(500),
});

const StLouisAttributesSchema = z.object({
  MCD_NAME: z.string().nullable().optional(),
  TSHIP_NAME: z.string().nullable().optional(),
  CVT: z.union([z.string(), z.number()]).nullable().optional(),
  Unorganized: z.union([z.string(), z.boolean(), z.number()]).nullable().optional(),
  last_edited_date: z.number().nullable().optional(),
  Supervisor: z.string().nullable().optional(),
  Supervisor2: z.string().nullable().optional(),
  Supervisor3: z.string().nullable().optional(),
  Supervisor4: z.string().nullable().optional(),
  Supervisor5: z.string().nullable().optional(),
  Clerk: z.string().nullable().optional(),
  Treasurer: z.string().nullable().optional(),
});

const StLouisLayerSchema = z.object({
  exceededTransferLimit: z.literal(false).optional(),
  features: z
    .array(z.object({ attributes: StLouisAttributesSchema }))
    .min(1)
    .max(1000),
});

function isArcGisSignInError(data: unknown): boolean {
  const parsed = ArcGisErrorSchema.safeParse(data);
  if (!parsed.success) return false;
  const code = parsed.data.error.code;
  const msg = parsed.data.error.message ?? '';
  return (
    code === 498 ||
    code === 499 ||
    code === 401 ||
    code === 403 ||
    /\b(?:token|sign\s*in|login|auth(?:entication|orization)?|permission|denied)\b/iu.test(msg)
  );
}

function cleanTownshipName(raw: string): string {
  return words(raw)
    .replace(/^(?:town(?:ship)?\s+of)\s+/iu, '')
    .replace(/\s+(?:township|twp\.?)$/iu, '')
    .trim();
}

function titleCaseTown(raw: string): string {
  const cleaned = cleanTownshipName(raw);
  if (cleaned === '') return '';
  if (cleaned !== cleaned.toUpperCase()) return cleaned;
  return cleaned.toLowerCase().replace(/(?:^|[\s-])([a-z])/gu, (m) => m.toUpperCase());
}

function parseGoodhueTerm(raw: string | number | null | undefined):
  | {
      readonly kind: 'term';
      readonly iso: string;
      readonly display: string;
    }
  | {
      readonly kind: 'appointed';
    }
  | {
      readonly kind: 'unknown';
    } {
  if (raw === null || raw === undefined) return { kind: 'unknown' };
  const str = words(String(raw));
  if (str === '' || EMPTY_VALUE_RE.test(str)) return { kind: 'unknown' };
  if (/\b(?:appointed|appt\.?)\b/iu.test(str)) return { kind: 'appointed' };

  const yearOnly = /^(20\d{2})$/u.exec(str);
  if (yearOnly?.[1] !== undefined) {
    // Minnesota March townships end their term in March; November townships end first Monday in January.
    // Using March 31 for bare year ensures expired 2021-2026 terms drop cleanly after March 2026.
    return { kind: 'term', iso: `${yearOnly[1]}-03-31`, display: yearOnly[1] };
  }

  const mY = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/u.exec(str);
  if (mY?.[1] !== undefined && mY[2] !== undefined && mY[3] !== undefined) {
    const iso = `${mY[3]}-${mY[1].padStart(2, '0')}-${mY[2].padStart(2, '0')}`;
    const norm = normalizeTermEndIso(iso);
    if (norm !== null) return { kind: 'term', iso: norm, display: norm };
  }

  const monthYear =
    /^(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)(20\d{2})$/iu.exec(str);
  if (monthYear?.[1] !== undefined && monthYear[2] !== undefined) {
    const monthMap: Record<string, string> = {
      jan: '01-31',
      feb: '02-28',
      mar: '03-31',
      apr: '04-30',
      may: '05-31',
      jun: '06-30',
      jul: '07-31',
      aug: '08-31',
      sep: '09-30',
      oct: '10-31',
      nov: '11-30',
      dec: '12-31',
    };
    const md = monthMap[monthYear[1].toLowerCase()];
    if (md !== undefined) {
      const iso = `${monthYear[2]}-${md}`;
      return { kind: 'term', iso, display: monthYear[2] };
    }
  }

  const embeddedYear = /\b(20\d{2})\b/u.exec(str);
  if (embeddedYear?.[1] !== undefined) {
    return { kind: 'term', iso: `${embeddedYear[1]}-03-31`, display: embeddedYear[1] };
  }
  return { kind: 'unknown' };
}

function epochToIso(ms: number | null | undefined, day: string): string | null {
  if (
    ms === null ||
    ms === undefined ||
    !Number.isFinite(ms) ||
    ms < Date.parse('2020-01-01T00:00:00Z')
  ) {
    return null;
  }
  const iso = new Date(ms).toISOString().slice(0, 10);
  if (!IsoDateSchema.safeParse(iso).success || iso > day) return null;
  return iso;
}

/**
 * Parses Goodhue County ArcGIS FeatureServer JSON into `DirectoryRow` entries.
 * Only reads township name, officer name, and term expiration fields; drops Red Wing,
 * expired terms (e.g. 2021-2026), and any row carrying accidental contact text.
 */
export function parseGoodhueTownshipLayer(
  data: unknown,
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MN_GOODHUE_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }
  if (isArcGisSignInError(data)) {
    return { kind: 'refused', directory, url: source.sourceUrl, status: 403 };
  }
  const parsed = GoodhueLayerSchema.safeParse(data);
  if (!parsed.success) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const feature of parsed.data.features) {
    const a = feature.attributes;
    const town = titleCaseTown(a.TOWNSHIP ?? '');
    if (town === '' || /^red\s+wing$/iu.test(town)) continue;

    const asOf = epochToIso(a.EditDate, source.readOn);
    const unit: DirectoryUnit = {
      state: 'MN',
      name: town,
      kind: 'township',
      county: 'Goodhue County',
    };

    const slots: readonly {
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly role: string | null;
      readonly rawName: string | null | undefined;
      readonly rawTerm: string | number | null | undefined;
    }[] = [
      {
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        role: 'Chair',
        rawName: a.chairperson_name,
        rawTerm: a.chairperson_term_expires,
      },
      {
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        role: null,
        rawName: a.supervisor_1_name,
        rawTerm: a.supervisor_1_term_expires,
      },
      {
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        role: null,
        rawName: a.supervisor_2_name,
        rawTerm: a.supervisor_2_term_expires,
      },
      {
        officeTitle: 'Clerk',
        bodyName: null,
        role: null,
        rawName: a.Clerk_Name,
        rawTerm: a.clerk_term_expires,
      },
      {
        officeTitle: 'Treasurer',
        bodyName: null,
        role: null,
        rawName: a.treasurer_name,
        rawTerm: a.treasurer_term_expires,
      },
    ];

    for (const slot of slots) {
      const cleanedName = words(slot.rawName ?? '');
      if (cleanedName === '' || EMPTY_VALUE_RE.test(cleanedName)) continue;
      const holder = holderName(cleanedName);
      if (holder === null) {
        unread.push(`${town} ${slot.officeTitle}: ${cleanedName}`);
        continue;
      }

      const term = parseGoodhueTerm(slot.rawTerm);
      if (term.kind === 'term') {
        if (!isTermCurrentForElection(term.iso, MN_MARCH_2026_ELECTION, source.readOn)) {
          continue;
        }
      } else if (term.kind === 'unknown') {
        // Hold undated rows past the March 2027 election unless updated after the election.
        if (source.readOn >= MN_MARCH_2027_HOLD && (asOf === null || asOf < MN_MARCH_2027_HOLD)) {
          continue;
        }
      }

      const selection = term.kind === 'appointed' ? 'appointed' : 'elected';
      const termEnd = term.kind === 'term' ? term.display : null;

      const row = directoryRow({
        directory,
        sourceUrl: source.sourceUrl,
        readOn: source.readOn,
        asOf,
        unit,
        officeTitle: slot.officeTitle,
        bodyName: slot.bodyName,
        role: slot.role,
        holder,
        termEnd,
        selection,
        quote: words(
          [
            `${town} Township`,
            slot.role ? `${slot.officeTitle} (${slot.role})` : slot.officeTitle,
            holder.full,
            termEnd ?? (selection === 'appointed' ? 'appointed' : null),
          ]
            .filter((p): p is string => p !== null && p !== '')
            .join(' — '),
        ),
      });
      if (!rowCarriesContact(row)) {
        rows.push(row);
      }
    }
  }

  if (rows.length === 0) return { kind: 'format', directory, url: source.sourceUrl };
  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

/**
 * Parses St. Louis County Auditor ArcGIS FeatureServer JSON into township `DirectoryRow` entries.
 * Drops unorganized territories (`Unorganized = Yes`), skips `N/A`/`Vacant` placeholders, and
 * returns `blocked` if the service requires sign-in.
 */
export function parseStLouisTownshipLayer(
  data: unknown,
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MN_ST_LOUIS_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }
  if (isArcGisSignInError(data)) {
    return { kind: 'refused', directory, url: source.sourceUrl, status: 403 };
  }
  const parsed = StLouisLayerSchema.safeParse(data);
  if (!parsed.success) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const feature of parsed.data.features) {
    const a = feature.attributes;
    const unorg = String(a.Unorganized ?? '')
      .trim()
      .toLowerCase();
    if (unorg === 'yes' || unorg === 'true' || unorg === '1' || unorg === 'y') continue;

    const rawMcd = words(a.MCD_NAME ?? '');
    const rawTship = words(a.TSHIP_NAME ?? '');
    const hasSupervisors = [
      a.Supervisor,
      a.Supervisor2,
      a.Supervisor3,
      a.Supervisor4,
      a.Supervisor5,
    ].some((s) => {
      const clean = words(s ?? '');
      return clean !== '' && !EMPTY_VALUE_RE.test(clean);
    });
    const isTownship =
      rawTship !== '' ||
      /\b(?:township|twp\.?)\b/iu.test(rawMcd) ||
      (hasSupervisors && !/\bcity\b/iu.test(rawMcd));
    if (!isTownship) continue;

    const town = titleCaseTown(rawTship !== '' ? rawTship : rawMcd);
    if (town === '' || /\bunorganized\b/iu.test(town)) continue;

    const asOf = epochToIso(a.last_edited_date, source.readOn);
    const unit: DirectoryUnit = {
      state: 'MN',
      name: town,
      kind: 'township',
      county: 'St. Louis County',
    };

    const slots: readonly {
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly rawName: string | null | undefined;
    }[] = [
      { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors', rawName: a.Supervisor },
      { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors', rawName: a.Supervisor2 },
      { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors', rawName: a.Supervisor3 },
      { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors', rawName: a.Supervisor4 },
      { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors', rawName: a.Supervisor5 },
      { officeTitle: 'Clerk', bodyName: null, rawName: a.Clerk },
      { officeTitle: 'Treasurer', bodyName: null, rawName: a.Treasurer },
    ];

    const seenInTown = new Set<string>();
    for (const slot of slots) {
      const cleanedName = words(slot.rawName ?? '');
      if (cleanedName === '' || EMPTY_VALUE_RE.test(cleanedName)) continue;
      const holder = holderName(cleanedName);
      if (holder === null) {
        unread.push(`${town} ${slot.officeTitle}: ${cleanedName}`);
        continue;
      }
      const dedup = `${slot.officeTitle}|${holder.full.toLowerCase()}`;
      if (seenInTown.has(dedup)) continue;
      seenInTown.add(dedup);

      const row = directoryRow({
        directory,
        sourceUrl: source.sourceUrl,
        readOn: source.readOn,
        asOf,
        unit,
        officeTitle: slot.officeTitle,
        bodyName: slot.bodyName,
        holder,
        selection: 'elected',
        quote: words(`${town} Township — ${slot.officeTitle} — ${holder.full}`),
      });
      if (!rowCarriesContact(row)) {
        rows.push(row);
      }
    }
  }

  if (rows.length === 0) return { kind: 'format', directory, url: source.sourceUrl };
  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

function buildArcGisQueryUrl(layerUrl: string, outFields: readonly string[]): string {
  return (
    `${layerUrl}/query?` +
    new URLSearchParams({
      where: '1=1',
      outFields: outFields.join(','),
      returnGeometry: 'false',
      f: 'json',
    }).toString()
  );
}

/** Queries Goodhue County's ArcGIS FeatureServer once with strictly non-PII `outFields`. */
export async function readMnGoodhueTownships(ctx: RunContext): Promise<DirectoryRead> {
  const queryUrl = buildArcGisQueryUrl(MN_GOODHUE_LAYER_URL, GOODHUE_OUT_FIELDS);
  const res = await streamTransient(ctx, queryUrl, 'MN', MAX_JSON_BYTES);
  if (res.kind !== 'ok') {
    return readFailure(MN_GOODHUE_TOWNSHIPS.key, res);
  }
  try {
    const data: unknown = JSON.parse(res.bytes.toString('utf8'));
    return parseGoodhueTownshipLayer(data, {
      sourceUrl: MN_GOODHUE_LAYER_URL,
      readOn: ctx.today,
    });
  } catch {
    return { kind: 'format', directory: MN_GOODHUE_TOWNSHIPS.key, url: MN_GOODHUE_LAYER_URL };
  }
}

/** Queries St. Louis County's ArcGIS FeatureServer once with strictly non-PII `outFields`, stopping gracefully on sign-in. */
export async function readMnStLouisTownships(ctx: RunContext): Promise<DirectoryRead> {
  const queryUrl = buildArcGisQueryUrl(MN_ST_LOUIS_LAYER_URL, ST_LOUIS_OUT_FIELDS);
  const res = await streamTransient(ctx, queryUrl, 'MN', MAX_JSON_BYTES);
  if (res.kind !== 'ok') {
    return readFailure(MN_ST_LOUIS_TOWNSHIPS.key, res);
  }
  if (/sign\s*in|oauth|login|arcgis\.com\/sharing/iu.test(res.finalUrl)) {
    return {
      kind: 'refused',
      directory: MN_ST_LOUIS_TOWNSHIPS.key,
      url: MN_ST_LOUIS_LAYER_URL,
      status: 403,
    };
  }
  try {
    const data: unknown = JSON.parse(res.bytes.toString('utf8'));
    return parseStLouisTownshipLayer(data, {
      sourceUrl: MN_ST_LOUIS_LAYER_URL,
      readOn: ctx.today,
    });
  } catch {
    return { kind: 'format', directory: MN_ST_LOUIS_TOWNSHIPS.key, url: MN_ST_LOUIS_LAYER_URL };
  }
}
