// General-purpose zero-PII extractor for elected officials published on official ArcGIS
// FeatureServer (`query?f=json`) and GeoJSON district boundary layers.
// Enforces a strict column-name PII firewall BEFORE reading any attribute values, validates
// payload structure with Zod, filters vacant and non-person placeholders, and returns
// deterministically sorted, deduplicated official records. Pure.
import { hasOrganisationWord, looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import {
  hasUnsafeComma,
  holderName,
  officialUrl,
  words,
} from '../../../sources/state-local-rosters/types.ts';
import type { HolderName } from '../../../sources/state-local-rosters/types.ts';

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Validates that attributes/properties is a plain object without iterating or reading any
// property values, guaranteeing forbidden PII columns are never accessed during schema validation.
const AttributeRecordSchema = z.custom<Readonly<Record<string, unknown>>>(isPlainRecord, {
  message: 'Expected feature attributes object',
});

const ArcgisFeatureSchema = z.object({
  attributes: AttributeRecordSchema,
});

const GeoJsonFeatureSchema = z.object({
  properties: AttributeRecordSchema,
});

const FeatureSchema = z.union([ArcgisFeatureSchema, GeoJsonFeatureSchema]);

/**
 * Strict Zod schema accepting standard ArcGIS REST (`{ features: [{ attributes }] }`)
 * and GeoJSON (`{ features: [{ properties }] }`) responses while rejecting ArcGIS error
 * envelopes and malformed feature records.
 */
export const ArcgisOfficialsPayloadSchema = z.object({
  error: z.undefined().optional(),
  features: z.array(FeatureSchema),
});

export type ArcgisOfficialsPayload = z.infer<typeof ArcgisOfficialsPayloadSchema>;

export type ParseArcgisOfficialsOptions = {
  /** Explicit full-name attribute key (still blocked if matching the PII firewall). */
  readonly nameField?: string;
  /** Explicit first-name attribute key for split-name layers. */
  readonly firstNameField?: string;
  /** Explicit last-name attribute key for split-name layers. */
  readonly lastNameField?: string;
  /** Explicit district/seat attribute key. */
  readonly districtField?: string;
  /** Explicit official URL attribute key. */
  readonly urlField?: string;
  /** Optional unit label prefix for bare numeric/letter districts (e.g. 'District', 'Ward'). */
  readonly districtPrefix?: string;
  /** When true (default), retains only official `.gov` URLs. */
  readonly requireGovUrl?: boolean;
};

export type ArcgisOfficial = {
  readonly name: HolderName;
  readonly normalizedName: string;
  readonly district: string | null;
  readonly officialUrl: string | null;
  readonly sourceFields: {
    readonly name: readonly string[];
    readonly district: string | null;
    readonly url: string | null;
  };
};

export type ArcgisOfficialsResult = {
  readonly officials: readonly ArcgisOfficial[];
  readonly skippedVacant: number;
  readonly droppedNonPerson: number;
  readonly droppedPiiFields: readonly string[];
};

const FORBIDDEN_FIELD_TOKENS: ReadonlySet<string> = new Set([
  'email',
  'mail',
  'mailto',
  'phone',
  'tel',
  'telephone',
  'cell',
  'mobile',
  'voicemail',
  'pager',
  'fax',
  'facsimile',
  'address',
  'addr',
  'street',
  'mailing',
  'pobox',
  'suite',
  'apt',
  'zip',
  'zipcode',
  'postal',
  'home',
  'residence',
  'residential',
  'personal',
  'private',
  'contact',
  'dob',
  'birth',
  'ssn',
  'salary',
  'staff',
  'assistant',
  'asst',
  'aide',
  'clerk',
  'secretary',
  'manager',
  'coordinator',
  'liaison',
  'analyst',
  'scheduler',
  'admin',
  'administrator',
]);

const FORBIDDEN_FIELD_SUBSTRINGS =
  /(?:e_?mail|phone|fax|addr|street|zip_?code|po_?box|chief_of_staff|staff_|_staff|assistant|aide_|_aide|personal|private|home_|_home)/u;

const ROLE_NAME_ALLOWLIST: readonly string[] = [
  'councilmember',
  'council_member',
  'councilmember_name',
  'council_member_name',
  'council_mem',
  'council_rep',
  'councilperson',
  'council_person',
  'alderman',
  'alderwoman',
  'alderperson',
  'supervisor',
  'supervisor_name',
  'sup_name',
  'commissioner',
  'commissioner_name',
  'comm_name',
  'board_member',
  'board_member_name',
  'trustee',
  'trustee_name',
  'selectman',
  'selectperson',
  'representative',
  'representative_name',
  'rep_name',
  'district_rep',
  'dist_rep',
  'official',
  'official_name',
  'elected_official',
  'incumbent',
  'incumbent_name',
  'member',
  'member_name',
  'holder',
  'holder_name',
  'mayor',
  'judge',
  'justice',
  'chair',
  'chairperson',
  'full_name',
  'fullname',
  'person_name',
];

const GENERIC_NAME_ALLOWLIST: readonly string[] = ['name'];

const FIRST_NAME_ALLOWLIST: readonly string[] = [
  'first_name',
  'firstname',
  'fname',
  'first',
  'given_name',
  'councilmember_first',
  'supervisor_first',
  'commissioner_first',
  'member_first',
  'official_first',
  'rep_first',
];

const MIDDLE_NAME_ALLOWLIST: readonly string[] = [
  'middle_name',
  'middlename',
  'middle_initial',
  'middle',
  'mname',
  'mi',
];

const LAST_NAME_ALLOWLIST: readonly string[] = [
  'last_name',
  'lastname',
  'lname',
  'last',
  'surname',
  'family_name',
  'councilmember_last',
  'supervisor_last',
  'commissioner_last',
  'member_last',
  'official_last',
  'rep_last',
];

const SUFFIX_NAME_ALLOWLIST: readonly string[] = ['suffix', 'name_suffix'];

const DISTRICT_ALLOWLIST: readonly string[] = [
  'district',
  'district_id',
  'district_no',
  'district_num',
  'district_number',
  'district_name',
  'council_district',
  'council_dist',
  'supervisor_district',
  'sup_dist',
  'commission_district',
  'comm_dist',
  'dist',
  'dist_id',
  'dist_no',
  'dist_num',
  'dist_name',
  'cd',
  'cd_num',
  'ward',
  'ward_no',
  'ward_num',
  'ward_name',
  'precinct',
  'precinct_no',
  'precinct_num',
  'precinct_name',
  'seat',
  'seat_no',
  'seat_num',
  'seat_name',
  'zone',
  'zone_no',
  'zone_num',
  'division',
  'division_no',
  'division_num',
  'div',
  'subdistrict',
  'post',
  'place',
  'area',
];

const URL_ALLOWLIST: readonly string[] = [
  'official_url',
  'official_website',
  'member_url',
  'member_page',
  'council_url',
  'district_url',
  'profile_url',
  'bio_url',
  'website',
  'web_site',
  'web_link',
  'weblink',
  'webpage',
  'web_page',
  'url',
  'web',
  'link',
  'more_info',
];

const LEADING_HONORIFIC =
  /^(?:(?:hon\.?|honorable|mayor|council\s*member|councilperson|councilman|councilwoman|supervisor|commissioner|alderman|alderwoman|alderperson|trustee|selectman|selectperson|judge|justice|chair(?:man|woman|person)?|dr\.?)\s+)+/iu;

const VACANT_EXACT =
  /^(?:vacant|vacancy|open|open\s+seat|unfilled|tbd|to\s+be\s+determined|pending|none|n\/a|na|unknown|unoccupied|no\s+incumbent|unassigned|-+|—+)$/iu;

const VACANT_TOKEN = /\b(?:vacan(?:t|cy)|open\s+seat|unfilled|tbd|to\s+be\s+determined)\b/iu;

const NON_PERSON_TOKEN =
  /\b(?:district|ward|precinct|seat|zone|division|council|board|commission|county|city|town|township|village|borough|municipality|office|department|interim|acting|former|past|previous|retired|emerit(?:us|a)|candidate|nominee|staff|assistant|aide|clerk|manager|administrator|director|attorney|counsel|engineer|coordinator|liaison)\b/iu;

const GENERATION_SUFFIX = /^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/u;
const BARE_DISTRICT_VALUE = /^[A-Za-z0-9]{1,4}(?:-[A-Za-z0-9]{1,3})?$/u;
const LABELED_DISTRICT_VALUE =
  /^(?:district|dist\.?|ward|precinct|seat|zone|division|subdistrict|post|place|area|at[- ]large)\b/iu;
const NATURAL_DISTRICT = /^([A-Za-z][A-Za-z ]*?)\s+(\d+)([A-Za-z]*)$/u;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes camelCase, hyphens, and punctuation in GIS attribute names to snake_case. */
export function normalizeArcgisFieldName(fieldName: string): string {
  return fieldName
    .trim()
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/gu, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_+|_+$/gu, '');
}

/**
 * Hard zero-PII column firewall: returns true for any attribute key matching contact,
 * address, personal, or staff/aide patterns. Checked BEFORE any attribute value is read.
 */
export function isForbiddenArcgisField(fieldName: string): boolean {
  const normalized = normalizeArcgisFieldName(fieldName);
  if (normalized === '') return true;
  if (FORBIDDEN_FIELD_SUBSTRINGS.test(normalized)) return true;
  const tokens = normalized.split('_').filter(Boolean);
  return tokens.some((token) => FORBIDDEN_FIELD_TOKENS.has(token));
}

function readScalarText(value: unknown): string | null {
  if (typeof value === 'string') {
    const cleaned = words(value);
    return cleaned === '' ? null : cleaned;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function findSafeField(
  safeEntries: ReadonlyMap<string, { readonly rawKey: string; readonly value: unknown }>,
  explicitKey: string | undefined,
  allowlist: readonly string[],
): { readonly rawKey: string; readonly value: unknown } | null {
  if (explicitKey !== undefined) {
    const norm = normalizeArcgisFieldName(explicitKey);
    if (norm === '' || isForbiddenArcgisField(explicitKey)) return null;
    return safeEntries.get(norm) ?? null;
  }
  for (const key of allowlist) {
    const hit = safeEntries.get(key);
    if (hit !== undefined) return hit;
  }
  return null;
}

function inferDistrictPrefix(normalizedFieldKey: string, override?: string): string {
  if (override !== undefined && words(override) !== '') return words(override);
  if (normalizedFieldKey.includes('ward')) return 'Ward';
  if (normalizedFieldKey.includes('precinct')) return 'Precinct';
  if (normalizedFieldKey.includes('seat')) return 'Seat';
  if (normalizedFieldKey.includes('zone')) return 'Zone';
  if (normalizedFieldKey.includes('division') || normalizedFieldKey === 'div') return 'Division';
  if (normalizedFieldKey.includes('post')) return 'Post';
  if (normalizedFieldKey.includes('place')) return 'Place';
  if (normalizedFieldKey.includes('area')) return 'Area';
  return 'District';
}

function formatDistrict(
  rawValue: unknown,
  normalizedFieldKey: string,
  districtPrefix?: string,
): string | null {
  const text = readScalarText(rawValue);
  if (text === null || text.length > 80 || text.includes('@') || looksPersonal(text)) return null;
  if (/^(?:n\/a|na|none|null|unknown|-+|—+)$/iu.test(text)) return null;
  if (/^at[- ]large$/iu.test(text)) return 'At Large';
  if (LABELED_DISTRICT_VALUE.test(text)) {
    return text.replace(/^dist\.?\s+/iu, 'District ');
  }
  if (BARE_DISTRICT_VALUE.test(text)) {
    const prefix = inferDistrictPrefix(normalizedFieldKey, districtPrefix);
    return `${prefix} ${text.toUpperCase()}`;
  }
  return text;
}

function extractOfficialGovUrl(rawValue: unknown, requireGovUrl: boolean): string | null {
  const text = readScalarText(rawValue);
  if (text === null || looksPersonal(text)) return null;
  const safe = officialUrl(text);
  if (safe === null || looksPersonal(safe)) return null;
  if (!requireGovUrl) return safe;
  try {
    const host = new URL(safe).hostname.toLowerCase();
    return host.endsWith('.gov') ? safe : null;
  } catch {
    return null;
  }
}

function normalizeNameText(raw: string): string {
  let text = words(raw)
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"')
    .replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
  text = text.replace(LEADING_HONORIFIC, '').trim();

  // Reorder unambiguous `LAST, FIRST [M.]` values while preserving `FIRST LAST, Jr.` suffixes.
  const commaParts = text.split(',');
  if (commaParts.length === 2) {
    const left = words(commaParts[0] ?? '');
    const right = words(commaParts[1] ?? '');
    if (
      left !== '' &&
      right !== '' &&
      !GENERATION_SUFFIX.test(right) &&
      !/\d|@/u.test(left) &&
      !/\d|@/u.test(right) &&
      !hasOrganisationWord(left) &&
      !hasOrganisationWord(right)
    ) {
      text = words(`${right} ${left}`);
    }
  }
  return text;
}

function classifyAndValidateName(
  rawName: string | null,
):
  | { readonly kind: 'ok'; readonly holder: HolderName; readonly normalizedName: string }
  | { readonly kind: 'vacant' }
  | { readonly kind: 'non_person' } {
  if (rawName === null) return { kind: 'vacant' };
  const rawTrimmed = words(rawName);
  if (rawTrimmed === '' || VACANT_EXACT.test(rawTrimmed) || VACANT_TOKEN.test(rawTrimmed)) {
    return { kind: 'vacant' };
  }
  if (looksPersonal(rawTrimmed) || /\d|@/u.test(rawTrimmed)) {
    return { kind: 'non_person' };
  }

  const cleaned = normalizeNameText(rawTrimmed);
  if (cleaned === '' || VACANT_EXACT.test(cleaned) || VACANT_TOKEN.test(cleaned)) {
    return { kind: 'vacant' };
  }
  if (
    looksPersonal(cleaned) ||
    /\d|@/u.test(cleaned) ||
    NON_PERSON_TOKEN.test(cleaned) ||
    hasOrganisationWord(cleaned)
  ) {
    return { kind: 'non_person' };
  }

  const holder = holderName(cleaned);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    holder.full !== cleaned ||
    hasUnsafeComma(cleaned, holder)
  ) {
    return { kind: 'non_person' };
  }

  const key = nameKey(holder.first, holder.last);
  if (key === null) return { kind: 'non_person' };
  return { kind: 'ok', holder, normalizedName: key };
}

function compareDistricts(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const ma = NATURAL_DISTRICT.exec(a);
  const mb = NATURAL_DISTRICT.exec(b);
  if (ma !== null && mb !== null) {
    const prefixCmp = byteOrder((ma[1] ?? '').toLowerCase(), (mb[1] ?? '').toLowerCase());
    if (prefixCmp !== 0) return prefixCmp;
    const numCmp = Number(ma[2]) - Number(mb[2]);
    if (numCmp !== 0) return numCmp;
    return byteOrder(ma[3] ?? '', mb[3] ?? '');
  }
  return byteOrder(a, b);
}

/**
 * Extracts sitting elected officials from an ArcGIS REST (`query?f=json`) or GeoJSON
 * FeatureCollection payload with strict Zod validation, a hard zero-PII column firewall,
 * vacant/non-person filtering, and deterministic deduplication.
 */
export function parseArcgisOfficials(
  payload: unknown,
  options: ParseArcgisOfficialsOptions = {},
): ArcgisOfficialsResult {
  const parsed = ArcgisOfficialsPayloadSchema.parse(payload);
  const requireGovUrl = options.requireGovUrl ?? true;
  const droppedPiiFields = new Set<string>();
  const deduped = new Map<string, ArcgisOfficial>();
  let skippedVacant = 0;
  let droppedNonPerson = 0;

  for (const feature of parsed.features) {
    const rawAttrs = 'attributes' in feature ? feature.attributes : feature.properties;

    // Hard zero-PII column firewall: strip forbidden attribute keys BEFORE reading any values.
    const safeEntries = new Map<string, { readonly rawKey: string; readonly value: unknown }>();
    for (const key of Object.keys(rawAttrs)) {
      if (isForbiddenArcgisField(key)) {
        droppedPiiFields.add(key);
        continue;
      }
      const norm = normalizeArcgisFieldName(key);
      if (norm !== '' && !safeEntries.has(norm)) {
        safeEntries.set(norm, { rawKey: key, value: rawAttrs[key] });
      }
    }

    // Resolve name from explicit options -> role-specific allowlist -> split first/last -> generic NAME.
    let rawName: string | null = null;
    let nameSourceFields: string[] = [];

    if (options.firstNameField !== undefined || options.lastNameField !== undefined) {
      const firstHit = findSafeField(safeEntries, options.firstNameField, FIRST_NAME_ALLOWLIST);
      const lastHit = findSafeField(safeEntries, options.lastNameField, LAST_NAME_ALLOWLIST);
      const middleHit = findSafeField(safeEntries, undefined, MIDDLE_NAME_ALLOWLIST);
      const suffixHit = findSafeField(safeEntries, undefined, SUFFIX_NAME_ALLOWLIST);
      const parts = [
        readScalarText(firstHit?.value),
        readScalarText(middleHit?.value),
        readScalarText(lastHit?.value),
        readScalarText(suffixHit?.value),
      ].filter((part): part is string => part !== null);
      if (parts.length > 0) rawName = parts.join(' ');
      nameSourceFields = [
        firstHit?.rawKey,
        middleHit?.rawKey,
        lastHit?.rawKey,
        suffixHit?.rawKey,
      ].filter((key): key is string => key !== undefined);
    } else {
      const roleNameHit = findSafeField(safeEntries, options.nameField, ROLE_NAME_ALLOWLIST);
      if (roleNameHit !== null) {
        rawName = readScalarText(roleNameHit.value);
        nameSourceFields = [roleNameHit.rawKey];
      } else {
        const firstHit = findSafeField(safeEntries, undefined, FIRST_NAME_ALLOWLIST);
        const lastHit = findSafeField(safeEntries, undefined, LAST_NAME_ALLOWLIST);
        if (firstHit !== null && lastHit !== null) {
          const middleHit = findSafeField(safeEntries, undefined, MIDDLE_NAME_ALLOWLIST);
          const suffixHit = findSafeField(safeEntries, undefined, SUFFIX_NAME_ALLOWLIST);
          const parts = [
            readScalarText(firstHit.value),
            readScalarText(middleHit?.value),
            readScalarText(lastHit.value),
            readScalarText(suffixHit?.value),
          ].filter((part): part is string => part !== null);
          if (parts.length > 0) rawName = parts.join(' ');
          nameSourceFields = [
            firstHit.rawKey,
            middleHit?.rawKey,
            lastHit.rawKey,
            suffixHit?.rawKey,
          ].filter((key): key is string => key !== undefined);
        } else {
          const genericHit = findSafeField(safeEntries, undefined, GENERIC_NAME_ALLOWLIST);
          if (genericHit !== null) {
            rawName = readScalarText(genericHit.value);
            nameSourceFields = [genericHit.rawKey];
          }
        }
      }
    }

    const validated = classifyAndValidateName(rawName);
    if (validated.kind === 'vacant') {
      skippedVacant += 1;
      continue;
    }
    if (validated.kind === 'non_person') {
      droppedNonPerson += 1;
      continue;
    }

    const districtHit = findSafeField(safeEntries, options.districtField, DISTRICT_ALLOWLIST);
    const district =
      districtHit !== null
        ? formatDistrict(
            districtHit.value,
            normalizeArcgisFieldName(districtHit.rawKey),
            options.districtPrefix,
          )
        : null;

    const urlHit = findSafeField(safeEntries, options.urlField, URL_ALLOWLIST);
    const resolvedUrl = urlHit !== null ? extractOfficialGovUrl(urlHit.value, requireGovUrl) : null;

    const dedupeKey = `${district?.toLowerCase() ?? ''}::${validated.normalizedName}`;
    const existing = deduped.get(dedupeKey);
    if (existing === undefined) {
      deduped.set(dedupeKey, {
        name: validated.holder,
        normalizedName: validated.normalizedName,
        district,
        officialUrl: resolvedUrl,
        sourceFields: {
          name: nameSourceFields,
          district: district !== null ? (districtHit?.rawKey ?? null) : null,
          url: resolvedUrl !== null ? (urlHit?.rawKey ?? null) : null,
        },
      });
    } else if (existing.officialUrl === null && resolvedUrl !== null) {
      deduped.set(dedupeKey, {
        ...existing,
        officialUrl: resolvedUrl,
        sourceFields: {
          ...existing.sourceFields,
          url: urlHit?.rawKey ?? null,
        },
      });
    }
  }

  const officials = [...deduped.values()].sort(
    (a, b) =>
      compareDistricts(a.district, b.district) ||
      byteOrder(a.normalizedName, b.normalizedName) ||
      byteOrder(a.name.full, b.name.full),
  );

  return {
    officials,
    skippedVacant,
    droppedNonPerson,
    droppedPiiFields: [...droppedPiiFields].sort(byteOrder),
  };
}
