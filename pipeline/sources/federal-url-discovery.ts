// Federal dead-URL and unlisted-unit website discovery engine.
// Adapts SAM.gov Entity Management API v3, EPA SDWIS Envirofacts local water systems, and
// FAC General CSV domain extraction to discover official website candidates for BOTH unlisted
// Census units AND dead-listed Census units.
//
// Strict invariants:
// 1. NEVER seats SAM/EPA/FAC points of contact as elected officials (strictly URL discovery + corroboration).
// 2. ZERO PII stored: POC names, personal emails, phone numbers, and street addresses are stripped
//    immediately in memory; SAM physical addresses are converted into ephemeral in-memory matchers
//    solely for homepage site-identity confirmation and never serialized on emitted candidates.
import { Readable } from 'node:stream';
import { looksPersonal, parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { isSuspiciousDomain, isSuspiciousPage } from '../crawlers/domain-guard.ts';
import { canonicalDistrictKey, namesUnit, unitNameKey } from '../crawlers/website-confirm.ts';
import { readDelimited } from '../lib/csv.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import type { UnitKind } from '../stages/base/listing.ts';
import { officialUrl, words } from './state-local-rosters/types.ts';

export const FEDERAL_URL_DISCOVERY_SOURCES = ['sam_gov', 'epa_sdwis', 'fac_general'] as const;
export type FederalDiscoverySource = (typeof FEDERAL_URL_DISCOVERY_SOURCES)[number];

export const SAM_ENTITIES_API_URL = 'https://api.sam.gov/entity-information/v3/entities';
export const EPA_SDWIS_LOCAL_BASE_URL =
  'https://data.epa.gov/efservice/WATER_SYSTEM/OWNER_TYPE_CODE/L';

const VALID_STATES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((s) => s.code));
const MAX_API_BYTES = 50_000_000;

/** Free webmail, ISP, social media, and generic aggregator hosts never treated as official government sites. */
const REJECTED_CANDIDATE_HOSTS: ReadonlySet<string> = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'aol.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'comcast.net',
  'att.net',
  'sbcglobal.net',
  'bellsouth.net',
  'verizon.net',
  'earthlink.net',
  'centurytel.net',
  'centurylink.net',
  'charter.net',
  'spectrum.net',
  'frontier.com',
  'frontiernet.net',
  'windstream.net',
  'cox.net',
  'juno.com',
  'netzero.net',
  'facebook.com',
  'fb.com',
  'instagram.com',
  'twitter.com',
  'x.com',
  'linkedin.com',
  'youtube.com',
  'tiktok.com',
  'wikipedia.org',
  'sam.gov',
  'fac.gov',
  'epa.gov',
  'census.gov',
  'grants.gov',
  'usaspending.gov',
  'google.com',
  'wixsite.com',
  'weebly.com',
]);

/** Accounting/CPA firm hostname hints excluded when extracting domains from FAC auditee emails. */
const CPA_OR_CONSULTANT_HOST_RE =
  /(?:^|[.-])(?:cpa|cpas|audit|accounting|accountants|bakertilly|claconnect|plantemoran|eidebailly|forvis|forvismazars|mossadams|wipfli|rehmann|sikich|mauldinjenkins|berrydunn|lumsdencpa|cohencpa|marcumllp|bdo|rsmus|crowe|kpmg|deloitte|pwc|ey)(?:$|[.-])/iu;

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return null;
  }
}

function isRejectedHost(host: string, rejectCpa = false): boolean {
  const bare = host.toLowerCase().replace(/^www\./u, '');
  if (bare === '' || !bare.includes('.')) return true;
  if (isSuspiciousDomain(bare)) return true;
  for (const blocked of REJECTED_CANDIDATE_HOSTS) {
    if (bare === blocked || bare.endsWith(`.${blocked}`)) return true;
  }
  if (rejectCpa && CPA_OR_CONSULTANT_HOST_RE.test(bare)) return true;
  return false;
}

/** Normalizes and validates a candidate government website URL, rejecting free/social/suspicious hosts. */
export function sanitizeCandidateWebsiteUrl(
  raw: string | null | undefined,
  opts?: { readonly rejectCpa?: boolean },
): string | null {
  const safe = officialUrl(raw);
  if (safe === null) return null;
  let normalized: string;
  try {
    normalized = new URL(safe).href;
  } catch {
    return null;
  }
  const host = hostnameOf(normalized);
  if (host === null || isRejectedHost(host, opts?.rejectCpa ?? false)) return null;
  if (looksPersonal(normalized)) return null;
  return normalized;
}

/**
 * Extracts ONLY the institutional root website (`https://<domain>/`) from an email address,
 * immediately discarding the local-part (`user@`) in memory so no email PII is ever retained.
 * Returns null for free webmail, ISP, social, CPA/audit firm, or suspicious domains.
 */
export function domainUrlFromEmail(
  rawEmail: string | null | undefined,
  opts?: { readonly rejectCpa?: boolean },
): string | null {
  if (rawEmail === null || rawEmail === undefined) return null;
  const trimmed = rawEmail.trim();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return null;
  const domain = trimmed
    .slice(at + 1)
    .toLowerCase()
    .replace(/[),.;>\s]+$/gu, '');
  if (domain === '' || domain.includes('@') || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(domain)) {
    return null;
  }
  if (isRejectedHost(domain, opts?.rejectCpa ?? false)) return null;
  const parsed = parseSafeUrl(`https://${domain}/`, SOURCE_URL_MAX);
  return parsed?.url ?? null;
}

/**
 * Ephemeral in-memory site-identity matcher derived from SAM postal fields.
 * Never exposes or serializes raw street addresses; holds only city, state, ZIP5, and a pure
 * matcher function for homepage verification.
 */
export type InMemorySiteIdentityHint = {
  readonly city: string | null;
  readonly state: string;
  readonly zip5: string | null;
  /** Checks whether normalized page text corroborates the SAM entity's street number and street name. */
  readonly matchesAddressText: (pageText: string) => boolean;
};

/** One federal URL lead extracted from SAM.gov, EPA SDWIS, or FAC General CSV. */
export type FederalUrlLead = {
  readonly source: FederalDiscoverySource;
  readonly sourceRecordId: string;
  readonly entityName: string;
  readonly state: string;
  readonly county: string | null;
  readonly unitKindHint: UnitKind | null;
  readonly candidateUrl: string;
  readonly candidateHost: string;
  /** Present only in memory for SAM leads to support homepage site-identity confirmation. */
  readonly inMemoryIdentity: InMemorySiteIdentityHint | null;
  /** Literal compile-time marker guaranteeing federal URL leads are never seated as officials. */
  readonly seatingAllowed: false;
};

/** Builds an ephemeral address matcher without storing or returning the raw street string. */
function buildEphemeralAddressMatcher(
  rawStreet: string | null | undefined,
): (pageText: string) => boolean {
  if (rawStreet === null || rawStreet === undefined) return () => false;
  const normalized = words(rawStreet)
    .toLowerCase()
    .replace(/[^a-z0-9 ]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const match = /^(\d{1,6})\s+(?:(?:north|south|east|west|[nsew])\s+)?([a-z0-9]{2,})/u.exec(
    normalized,
  );
  if (match?.[1] === undefined || match[2] === undefined) return () => false;
  const houseNumber = match[1];
  const primaryStreetToken = match[2];
  return (pageText: string): boolean => {
    const cleanPage = pageText
      .toLowerCase()
      .replace(/[^a-z0-9 ]/gu, ' ')
      .replace(/\s+/gu, ' ');
    return new RegExp(`\\b${houseNumber}\\b[^\\n]{0,30}\\b${primaryStreetToken}\\b`, 'u').test(
      cleanPage,
    );
  };
}

function inferUnitKindHint(name: string, extra?: string): UnitKind | null {
  const combined = `${name} ${extra ?? ''}`.toLowerCase();
  if (
    /\b(?:school\s+district|public\s+schools|unified\s+school|independent\s+school|board\s+of\s+education|isd|usd)\b/u.test(
      combined,
    )
  ) {
    return 'school_district';
  }
  if (
    /\b(?:water\s+(?:district|supply|authority|system)|fire\s+(?:protection\s+)?district|sewer\s+district|sanitary\s+district|cemetery\s+district|ambulance\s+district|road\s+district|hospital\s+district|library\s+district|park\s+district|conservation\s+district|utility\s+district|special\s+district|transit\s+(?:district|authority)|metropolitan\s+district|911)\b/u.test(
      combined,
    )
  ) {
    return 'special_district';
  }
  if (/\b(?:county|parish)\b/u.test(combined)) return 'county';
  if (/\btownship\b/u.test(combined)) return 'township';
  if (/\b(?:city|town|village|borough|municipality)\b/u.test(combined)) return 'city';
  return null;
}

// ---------------------------------------------------------------------------
// 1. SAM.gov Entity Management API v3
// ---------------------------------------------------------------------------

/** Local-government business type codes in SAM.gov Entity Management v3. */
export const SAM_LOCAL_GOV_CODES: ReadonlySet<string> = new Set([
  '2A', // U.S. Local Government
  'C6', // Municipality
  'C7', // Township
  'C8', // County
  'H6', // School District
  'MG', // Local Government Owned
  'VW', // Special District / Local Government Authority (paired with local gov desc)
]);

const SAM_LOCAL_GOV_DESC_RE =
  /\b(?:u\.?s\.?\s+local\s+government|municipality|municipal\s+government|city\s+government|town\s+government|village\s+government|township|county\s+government|school\s+district|special\s+district|local\s+government)\b/iu;

export function samEntitiesUrl(params: {
  readonly state: string;
  readonly page?: number;
  readonly size?: number;
  readonly apiKey?: string | null;
}): string {
  const upper = params.state.trim().toUpperCase();
  if (!VALID_STATES.has(upper)) {
    throw new Error(`unknown state code ${params.state}`);
  }
  const query = new URLSearchParams();
  query.set('samRegistered', 'Yes');
  query.set('registrationStatus', 'A');
  query.set('physicalAddressProvinceOrStateCode', upper);
  query.set('includeSections', 'entityRegistration,coreData');
  query.set('page', String(Math.max(0, params.page ?? 0)));
  query.set('size', String(Math.max(1, Math.min(100, params.size ?? 100))));
  if (params.apiKey !== undefined && params.apiKey !== null && params.apiKey !== '') {
    query.set('api_key', params.apiKey);
  }
  return `${SAM_ENTITIES_API_URL}?${query.toString()}`;
}

const SamBusinessTypeSchema = z.object({
  businessTypeCode: z.string().nullable().optional(),
  businessTypeDesc: z.string().nullable().optional(),
});

const SamEntitySchema = z.object({
  entityRegistration: z
    .object({
      ueiSAM: z.string().nullable().optional(),
      legalBusinessName: z.string().nullable().optional(),
      dbaName: z.string().nullable().optional(),
      registrationStatus: z.string().nullable().optional(),
    })
    .optional(),
  coreData: z
    .object({
      entityInformation: z
        .object({
          entityURL: z.string().nullable().optional(),
        })
        .optional(),
      physicalAddress: z
        .object({
          addressLine1: z.string().nullable().optional(),
          city: z.string().nullable().optional(),
          stateOrProvinceCode: z.string().nullable().optional(),
          zipCode: z.string().nullable().optional(),
        })
        .optional(),
      businessTypes: z
        .object({
          businessTypeList: z.array(SamBusinessTypeSchema).optional(),
          sbaBusinessTypeList: z.array(SamBusinessTypeSchema).optional(),
        })
        .optional(),
    })
    .optional(),
});

const SamResponseSchema = z.object({
  totalRecords: z.number().int().nonnegative().optional(),
  entityData: z.array(SamEntitySchema),
});

function isSamLocalGovernment(
  entityName: string,
  businessTypes: readonly z.infer<typeof SamBusinessTypeSchema>[],
): boolean {
  for (const bt of businessTypes) {
    const code = (bt.businessTypeCode ?? '').trim().toUpperCase();
    const desc = bt.businessTypeDesc ?? '';
    if (SAM_LOCAL_GOV_CODES.has(code) && code !== 'VW') return true;
    if (SAM_LOCAL_GOV_DESC_RE.test(desc)) return true;
  }
  return /\b(?:city\s+of|town\s+of|village\s+of|township\s+of|borough\s+of|county\s+of|fire\s+(?:protection\s+)?district|water\s+(?:and\s+(?:sewer|sanitation)\s+)?district|school\s+district|sanitary\s+district|cemetery\s+district|ambulance\s+district|road\s+district)\b/iu.test(
    entityName,
  );
}

/**
 * Parses a SAM.gov Entity Management API v3 response into URL discovery leads.
 * Ignores and drops all `pointsOfContact` immediately; converts `physicalAddress.addressLine1`
 * solely into an ephemeral in-memory matcher so ZERO PII or street addresses are stored.
 */
export function parseSamEntitiesResponse(json: unknown): readonly FederalUrlLead[] {
  const parsed = SamResponseSchema.safeParse(json);
  if (!parsed.success) return [];

  const leads: FederalUrlLead[] = [];
  for (const entity of parsed.data.entityData) {
    const reg = entity.entityRegistration;
    const core = entity.coreData;
    if (reg === undefined || core === undefined) continue;

    const status = (reg.registrationStatus ?? 'Active').toLowerCase();
    if (status !== 'active' && status !== 'a') continue;

    const legalName = words(reg.legalBusinessName ?? reg.dbaName ?? '');
    if (legalName === '' || looksPersonal(legalName)) continue;

    const businessTypes = core.businessTypes?.businessTypeList ?? [];
    if (!isSamLocalGovernment(legalName, businessTypes)) continue;

    const state = (core.physicalAddress?.stateOrProvinceCode ?? '').trim().toUpperCase();
    if (!VALID_STATES.has(state)) continue;

    const candidateUrl = sanitizeCandidateWebsiteUrl(core.entityInformation?.entityURL);
    if (candidateUrl === null) continue;
    const candidateHost = hostnameOf(candidateUrl);
    if (candidateHost === null) continue;

    const rawCity = words(core.physicalAddress?.city ?? '');
    const city = rawCity !== '' && !looksPersonal(rawCity) ? rawCity : null;
    const zipMatch = /^(\d{5})/.exec((core.physicalAddress?.zipCode ?? '').trim());
    const zip5 = zipMatch?.[1] ?? null;

    const uei = (reg.ueiSAM ?? '').trim().toUpperCase() || legalName;
    const btDesc = businessTypes.map((bt) => bt.businessTypeDesc ?? '').join(' ');

    leads.push({
      source: 'sam_gov',
      sourceRecordId: uei,
      entityName: legalName,
      state,
      county: null,
      unitKindHint: inferUnitKindHint(legalName, btDesc),
      candidateUrl,
      candidateHost,
      inMemoryIdentity: {
        city,
        state,
        zip5,
        matchesAddressText: buildEphemeralAddressMatcher(core.physicalAddress?.addressLine1),
      },
      seatingAllowed: false,
    });
  }

  return leads;
}

// ---------------------------------------------------------------------------
// 2. EPA SDWIS Envirofacts REST API
// ---------------------------------------------------------------------------

/** Builds an EPA SDWIS Envirofacts URL for local-government-owned (`OWNER_TYPE_CODE=L`) water systems. */
export function epaSdwisLocalUrl(opts?: {
  readonly state?: string;
  readonly startRow?: number;
  readonly endRow?: number;
}): string {
  let url = EPA_SDWIS_LOCAL_BASE_URL;
  if (opts?.state !== undefined) {
    const upper = opts.state.trim().toUpperCase();
    if (!VALID_STATES.has(upper)) {
      throw new Error(`unknown state code ${opts.state}`);
    }
    url += `/STATE_CODE/${upper}`;
  }
  if (opts?.startRow !== undefined && opts.endRow !== undefined) {
    url += `/ROWS/${String(Math.max(0, opts.startRow))}:${String(Math.max(opts.startRow, opts.endRow))}`;
  }
  return `${url}/JSON`;
}

const EpaSdwisRowSchema = z.object({
  PWSID: z.string().nullable().optional(),
  PWS_NAME: z.string().nullable().optional(),
  OWNER_TYPE_CODE: z.string().nullable().optional(),
  PWS_ACTIVITY_CODE: z.string().nullable().optional(),
  STATE_CODE: z.string().nullable().optional(),
  PRIMACY_AGENCY_CODE: z.string().nullable().optional(),
  CITY_NAME: z.string().nullable().optional(),
  ZIP_CODE: z.string().nullable().optional(),
  COUNTIES_SERVED: z.string().nullable().optional(),
  ORG_WEB_URL: z.string().nullable().optional(),
  WEB_URL: z.string().nullable().optional(),
  WEBSITE: z.string().nullable().optional(),
  EMAIL_ADDR: z.string().nullable().optional(),
});

const EpaSdwisResponseSchema = z.array(EpaSdwisRowSchema);

/**
 * Parses EPA SDWIS Envirofacts JSON (`WATER_SYSTEM/OWNER_TYPE_CODE/L/JSON`) into URL leads.
 * Strictly strips `ADMIN_NAME`, `PHONE_NUMBER`, `FAX_NUMBER`, `EMAIL_ADDR`, and street addresses
 * immediately in memory; extracts ONLY non-free-webmail domains when an institutional email is present.
 */
export function parseEpaSdwisResponse(json: unknown): readonly FederalUrlLead[] {
  const parsed = EpaSdwisResponseSchema.safeParse(json);
  if (!parsed.success) return [];

  const leads: FederalUrlLead[] = [];
  for (const row of parsed.data) {
    const ownerType = (row.OWNER_TYPE_CODE ?? '').trim().toUpperCase();
    if (ownerType !== 'L') continue;

    const activity = (row.PWS_ACTIVITY_CODE ?? 'A').trim().toUpperCase();
    if (activity !== '' && activity !== 'A') continue;

    const state = (row.STATE_CODE ?? row.PRIMACY_AGENCY_CODE ?? '').trim().toUpperCase();
    if (!VALID_STATES.has(state)) continue;

    const pwsName = words(row.PWS_NAME ?? '');
    if (pwsName === '' || looksPersonal(pwsName)) continue;

    const candidateUrl =
      sanitizeCandidateWebsiteUrl(row.ORG_WEB_URL ?? row.WEB_URL ?? row.WEBSITE) ??
      domainUrlFromEmail(row.EMAIL_ADDR);
    if (candidateUrl === null) continue;
    const candidateHost = hostnameOf(candidateUrl);
    if (candidateHost === null) continue;

    const rawCounty = words((row.COUNTIES_SERVED ?? '').split(',')[0] ?? '');
    const county = rawCounty !== '' && !looksPersonal(rawCounty) ? rawCounty : null;
    const rawCity = words(row.CITY_NAME ?? '');
    const city = rawCity !== '' && !looksPersonal(rawCity) ? rawCity : null;
    const zipMatch = /^(\d{5})/.exec((row.ZIP_CODE ?? '').trim());
    const zip5 = zipMatch?.[1] ?? null;

    leads.push({
      source: 'epa_sdwis',
      sourceRecordId: (row.PWSID ?? pwsName).trim(),
      entityName: pwsName,
      state,
      county,
      unitKindHint: inferUnitKindHint(pwsName, 'water district'),
      candidateUrl,
      candidateHost,
      inMemoryIdentity:
        city !== null || zip5 !== null
          ? { city, state, zip5, matchesAddressText: () => false }
          : null,
      seatingAllowed: false,
    });
  }

  return leads;
}

// ---------------------------------------------------------------------------
// 3. FAC General CSV Domain Extraction
// ---------------------------------------------------------------------------

/**
 * Extracts official government URL leads from FAC General CSV (`<year>-ay-general.csv`) for
 * local government entities. Uses explicit website columns or institutional `auditee_email`
 * domains ONLY (discarding the local-part immediately in memory, never using `auditor_email`,
 * and rejecting free webmail / ISP / CPA firm domains).
 */
export async function extractFacDomainLeads(
  input: string | Readable,
): Promise<readonly FederalUrlLead[]> {
  const stream = typeof input === 'string' ? Readable.from([input]) : input;
  const leads: FederalUrlLead[] = [];
  let headerMap: Map<string, number> | null = null;

  for await (const { record } of readDelimited(stream, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (headerMap === null) {
      headerMap = new Map(record.map((col, idx) => [col.trim().toLowerCase(), idx]));
      continue;
    }

    const get = (...names: readonly string[]): string | null => {
      for (const name of names) {
        const idx = headerMap?.get(name);
        if (idx !== undefined) {
          const val = record[idx];
          if (val !== undefined && val.trim() !== '') return val;
        }
      }
      return null;
    };

    const entityType = words(get('entity_type', 'auditee_entity_type') ?? '').toLowerCase();
    if (entityType !== 'local' && entityType !== 'local government') continue;

    const state = (get('auditee_state', 'state') ?? '').trim().toUpperCase();
    if (!VALID_STATES.has(state)) continue;

    const auditeeName = words(get('auditee_name') ?? '');
    if (auditeeName === '' || looksPersonal(auditeeName)) continue;

    const candidateUrl =
      sanitizeCandidateWebsiteUrl(get('auditee_website', 'website', 'entity_url'), {
        rejectCpa: true,
      }) ?? domainUrlFromEmail(get('auditee_email', 'auditee_contact_email'), { rejectCpa: true });
    if (candidateUrl === null) continue;
    const candidateHost = hostnameOf(candidateUrl);
    if (candidateHost === null) continue;

    const reportId = (get('report_id', 'dbkey') ?? auditeeName).trim();
    const rawCity = words(get('auditee_city', 'city') ?? '');
    const city = rawCity !== '' && !looksPersonal(rawCity) ? rawCity : null;
    const rawCounty = words(get('auditee_county', 'county') ?? '');
    const county = rawCounty !== '' && !looksPersonal(rawCounty) ? rawCounty : null;
    const zipMatch = /^(\d{5})/.exec((get('auditee_zip', 'zip') ?? '').trim());
    const zip5 = zipMatch?.[1] ?? null;

    leads.push({
      source: 'fac_general',
      sourceRecordId: reportId,
      entityName: auditeeName,
      state,
      county,
      unitKindHint: inferUnitKindHint(auditeeName),
      candidateUrl,
      candidateHost,
      inMemoryIdentity:
        city !== null || zip5 !== null
          ? { city, state, zip5, matchesAddressText: () => false }
          : null,
      seatingAllowed: false,
    });
  }

  return leads;
}

// ---------------------------------------------------------------------------
// Unit Matching for BOTH Unlisted Units AND Dead-Listed Census Units
// ---------------------------------------------------------------------------

export type UnitWebsiteStatus = 'unlisted' | 'dead' | 'live';

export type FederalDiscoveryUnit = {
  readonly pid6: string;
  readonly name: string;
  readonly state: string;
  readonly kind: UnitKind;
  readonly county: string | null;
  readonly listedWebsite: string | null;
  readonly websiteStatus: UnitWebsiteStatus;
};

export type CandidateTargetReason = 'unlisted_unit' | 'dead_listed_unit' | 'corroboration_only';

/**
 * Persisted/serializable federal URL discovery candidate.
 * Strictly carries ZERO PII (no street address, no email, no phone, no POC name) and
 * `seatingAllowed: false` so it can NEVER seat officials directly.
 */
export type FederalUrlCandidate = {
  readonly pid6: string;
  readonly unitName: string;
  readonly state: string;
  readonly unitKind: UnitKind;
  readonly candidateUrl: string;
  readonly candidateHost: string;
  readonly targetReason: CandidateTargetReason;
  readonly previousDeadUrl: string | null;
  readonly sources: readonly FederalDiscoverySource[];
  readonly sourceRecordIds: readonly string[];
  readonly corroboratedByMultiSource: boolean;
  readonly purpose: 'url_discovery_and_corroboration';
  readonly seatingAllowed: false;
};

export type MatchFederalCandidatesOptions = {
  /** Include corroboration candidates for live-listed units (default false). */
  readonly includeLiveCorroboration?: boolean;
};

const SOURCE_PRIORITY: Readonly<Record<FederalDiscoverySource, number>> = {
  sam_gov: 0,
  fac_general: 1,
  epa_sdwis: 2,
};

function normalizeCountyName(county: string | null | undefined): string {
  if (county === null || county === undefined) return '';
  return words(county)
    .toLowerCase()
    .replace(/\b(?:county|parish|borough)\b/gu, '')
    .replace(/[^a-z0-9 ]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Matches federal leads (SAM.gov, EPA SDWIS, FAC General) against Census units, explicitly
 * outputting URL candidates for BOTH unlisted units (`websiteStatus === 'unlisted'`) AND
 * dead-listed Census units (`websiteStatus === 'dead'`, skipping the known-dead host).
 */
export function matchFederalUrlCandidates(
  units: readonly FederalDiscoveryUnit[],
  leads: readonly FederalUrlLead[],
  options: MatchFederalCandidatesOptions = {},
): readonly FederalUrlCandidate[] {
  const byStateAndKey = new Map<string, FederalDiscoveryUnit[]>();
  const byStateAndDistKey = new Map<string, FederalDiscoveryUnit[]>();

  const push = (
    map: Map<string, FederalDiscoveryUnit[]>,
    k: string,
    u: FederalDiscoveryUnit,
  ): void => {
    const list = map.get(k);
    if (list === undefined) map.set(k, [u]);
    else list.push(u);
  };

  for (const unit of units) {
    const state = unit.state.toUpperCase();
    const key = unitNameKey(unit.name);
    if (key !== '') push(byStateAndKey, `${state}|${key}`, unit);
    const distKey = canonicalDistrictKey(key);
    if (distKey !== null) push(byStateAndDistKey, `${state}|${distKey}`, unit);
  }

  const resolveUnit = (lead: FederalUrlLead): FederalDiscoveryUnit | null => {
    const state = lead.state.toUpperCase();
    const key = unitNameKey(lead.entityName);
    if (key === '') return null;
    let matches = byStateAndKey.get(`${state}|${key}`);
    if (matches === undefined || matches.length === 0) {
      const distKey = canonicalDistrictKey(key);
      if (distKey !== null) {
        matches = byStateAndDistKey.get(`${state}|${distKey}`);
      }
    }
    if (matches === undefined || matches.length === 0) return null;
    if (matches.length === 1) return matches[0] ?? null;

    const leadCounty = normalizeCountyName(lead.county);
    if (leadCounty !== '') {
      const byCounty = matches.filter((u) => normalizeCountyName(u.county) === leadCounty);
      if (byCounty.length === 1) return byCounty[0] ?? null;
      if (byCounty.length > 1) matches = byCounty;
    }

    if (lead.unitKindHint !== null) {
      const byKind = matches.filter((u) => u.kind === lead.unitKindHint);
      if (byKind.length === 1) return byKind[0] ?? null;
    }

    return null;
  };

  type Aggregated = {
    readonly unit: FederalDiscoveryUnit;
    readonly candidateUrl: string;
    readonly candidateHost: string;
    readonly targetReason: CandidateTargetReason;
    readonly previousDeadUrl: string | null;
    readonly sources: Set<FederalDiscoverySource>;
    readonly sourceRecordIds: Set<string>;
    bestPriority: number;
  };

  const merged = new Map<string, Aggregated>();

  for (const lead of leads) {
    const unit = resolveUnit(lead);
    if (unit === null) continue;

    let targetReason: CandidateTargetReason;
    let previousDeadUrl: string | null = null;
    if (unit.websiteStatus === 'unlisted' || unit.listedWebsite === null) {
      targetReason = 'unlisted_unit';
    } else if (unit.websiteStatus === 'dead') {
      const deadHost = hostnameOf(unit.listedWebsite);
      if (deadHost !== null && deadHost === lead.candidateHost) {
        // Never re-emit the exact host already known to be dead.
        continue;
      }
      targetReason = 'dead_listed_unit';
      previousDeadUrl = unit.listedWebsite;
    } else {
      if (options.includeLiveCorroboration !== true) continue;
      targetReason = 'corroboration_only';
    }

    const mergeKey = `${unit.pid6}|${lead.candidateHost}`;
    const priority = SOURCE_PRIORITY[lead.source];
    const existing = merged.get(mergeKey);
    if (existing === undefined) {
      merged.set(mergeKey, {
        unit,
        candidateUrl: lead.candidateUrl,
        candidateHost: lead.candidateHost,
        targetReason,
        previousDeadUrl,
        sources: new Set([lead.source]),
        sourceRecordIds: new Set([lead.sourceRecordId]),
        bestPriority: priority,
      });
    } else {
      existing.sources.add(lead.source);
      existing.sourceRecordIds.add(lead.sourceRecordId);
      if (priority < existing.bestPriority) {
        existing.bestPriority = priority;
      }
    }
  }

  return [...merged.values()]
    .map((agg): FederalUrlCandidate => {
      const sources = [...agg.sources].sort((a, b) => SOURCE_PRIORITY[a] - SOURCE_PRIORITY[b]);
      return {
        pid6: agg.unit.pid6,
        unitName: agg.unit.name,
        state: agg.unit.state,
        unitKind: agg.unit.kind,
        candidateUrl: agg.candidateUrl,
        candidateHost: agg.candidateHost,
        targetReason: agg.targetReason,
        previousDeadUrl: agg.previousDeadUrl,
        sources,
        sourceRecordIds: [...agg.sourceRecordIds].sort(byText),
        corroboratedByMultiSource: sources.length >= 2,
        purpose: 'url_discovery_and_corroboration',
        seatingAllowed: false,
      };
    })
    .sort((a, b) => {
      if (a.pid6 !== b.pid6) return byText(a.pid6, b.pid6);
      if (a.corroboratedByMultiSource !== b.corroboratedByMultiSource) {
        return a.corroboratedByMultiSource ? -1 : 1;
      }
      const pa = SOURCE_PRIORITY[a.sources[0] ?? 'epa_sdwis'];
      const pb = SOURCE_PRIORITY[b.sources[0] ?? 'epa_sdwis'];
      if (pa !== pb) return pa - pb;
      return byText(a.candidateHost, b.candidateHost);
    });
}

// ---------------------------------------------------------------------------
// In-Memory Site-Identity Corroboration
// ---------------------------------------------------------------------------

export type SiteIdentityCorroboration = {
  readonly confirmed: boolean;
  readonly suspicious: boolean;
  readonly nameMatched: boolean;
  readonly postalCorroborated: boolean;
  readonly cityStateMatched: boolean;
  readonly zipMatched: boolean;
  readonly addressMatched: boolean;
};

/**
 * Verifies a candidate website's homepage HTML against the target unit name and optional ephemeral
 * SAM/EPA/FAC in-memory postal identity hint without persisting any postal address or PII.
 */
export function corroborateSiteIdentity(
  html: string,
  unitName: string,
  identityHint: InMemorySiteIdentityHint | null = null,
  options?: { readonly requirePostalMatch?: boolean },
): SiteIdentityCorroboration {
  if (isSuspiciousPage(html)) {
    return {
      confirmed: false,
      suspicious: true,
      nameMatched: false,
      postalCorroborated: false,
      cityStateMatched: false,
      zipMatched: false,
      addressMatched: false,
    };
  }

  const nameMatched = namesUnit(html, unitName);
  const $ = load(html);
  const pageText = words($('body').text() || html);

  let cityStateMatched = false;
  let zipMatched = false;
  let addressMatched = false;

  if (identityHint !== null) {
    if (identityHint.city !== null && identityHint.city !== '') {
      const escapedCity = identityHint.city.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      const cityStateRe = new RegExp(`\\b${escapedCity}\\s*,?\\s+${identityHint.state}\\b`, 'iu');
      cityStateMatched = cityStateRe.test(pageText);
    }
    if (identityHint.zip5 !== null) {
      zipMatched = new RegExp(`\\b${identityHint.zip5}(?:-\\d{4})?\\b`, 'u').test(pageText);
    }
    addressMatched = identityHint.matchesAddressText(pageText);
  }

  const postalCorroborated = cityStateMatched || zipMatched || addressMatched;
  const requirePostal = options?.requirePostalMatch === true && identityHint !== null;
  const confirmed = nameMatched && (!requirePostal || postalCorroborated);

  return {
    confirmed,
    suspicious: false,
    nameMatched,
    postalCorroborated,
    cityStateMatched,
    zipMatched,
    addressMatched,
  };
}

/** Verifies that no emitted FederalUrlCandidate contains any PII or permits official seating. */
export function assertCandidatesClean(
  candidates: readonly (Omit<FederalUrlCandidate, 'seatingAllowed' | 'purpose'> & {
    readonly seatingAllowed: boolean;
    readonly purpose: string;
  })[],
): boolean {
  for (const candidate of candidates) {
    if (candidate.seatingAllowed) return false;
    if (candidate.purpose !== 'url_discovery_and_corroboration') return false;
    const fields = [
      candidate.unitName,
      candidate.candidateUrl,
      candidate.candidateHost,
      candidate.previousDeadUrl ?? '',
      ...candidate.sourceRecordIds,
    ];
    if (fields.some((f) => f !== '' && looksPersonal(f))) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Async Fetch Adapters via RunContext
// ---------------------------------------------------------------------------

/** Fetches one state page from SAM.gov Entity Management API v3 through `ctx.fetcher`. */
export async function fetchSamLocalEntities(
  ctx: RunContext,
  opts: {
    readonly state: string;
    readonly page?: number;
    readonly size?: number;
    readonly apiKey?: string | null;
  },
): Promise<readonly FederalUrlLead[] | null> {
  const url = samEntitiesUrl(opts);
  const res = await ctx.fetcher.fetch({
    url,
    class: 'api',
    state: opts.state.toUpperCase(),
    headers: { Accept: 'application/json' },
    maxBytes: MAX_API_BYTES,
  });
  if (res.kind !== 'ok') return null;
  const bytes = await ctx.bucket.getBytes(res.cacheKey);
  if (bytes === null) return null;
  try {
    const json: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
    return parseSamEntitiesResponse(json);
  } catch {
    return null;
  }
}

/** Fetches local-government-owned water systems from EPA SDWIS Envirofacts through `ctx.fetcher`. */
export async function fetchEpaSdwisLocalSystems(
  ctx: RunContext,
  opts: {
    readonly state?: string;
    readonly startRow?: number;
    readonly endRow?: number;
  } = {},
): Promise<readonly FederalUrlLead[] | null> {
  const url = epaSdwisLocalUrl(opts);
  const res = await ctx.fetcher.fetch({
    url,
    class: 'api',
    ...(opts.state !== undefined ? { state: opts.state.toUpperCase() } : {}),
    headers: { Accept: 'application/json' },
    maxBytes: MAX_API_BYTES,
  });
  if (res.kind !== 'ok') return null;
  const bytes = await ctx.bucket.getBytes(res.cacheKey);
  if (bytes === null) return null;
  try {
    const json: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
    return parseEpaSdwisResponse(json);
  } catch {
    return null;
  }
}
