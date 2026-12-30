// Texas Emergency Services District (ESD) and Groundwater Conservation District (GCD) roster,
// cancellation, and transition-tracking parsers.
//
// Enforces critical data-integrity and scope gates:
// - Panhandle Groundwater Conservation District (`census:135353`): 9 directors, May 1, 2027
//   Precincts 2/4/6/8 (filing Jan 13 – Feb 12, 2027); never infers precinct numbers from portrait
//   display order.
// - Rolling V Ranch WCID 3 (Comptroller `103228207`) & Harris County ESD 60 (Comptroller
//   `103227479`): provisional entities anchored on Comptroller public IDs until Census keys are
//   confirmed; holds expired 2026 terms pending canvass/oath and separates midterm appointments
//   from overall board election status.
// - Orange County ESDs 1–4 (`census:135682`, `census:247108`, `census:158195`, `census:158193`):
//   20 commissioner seats with explicit qualification/swearing-in tracking (Jan 12, 2027 for ESD 3)
//   and Dec 31 expiry holds (ESD 4).
// - Harris County ESDs 9 (`census:140400`), 11 (`census:140401`), and 48 (`census:157616`):
//   November uniform-date resolution support for ESD 11 (Nov 2027 / Nov 2029 cohorts) and unopposed
//   cancellation tracking for ESD 48.
// - Smith County ESD 1 (`census:195700`) & ESD 2 (`census:247117`): tracks the Dec 31, 2026 Vice
//   President service-conclusion resolution cleanly without letting a proposed 2027 holiday
//   calendar letterhead override it, and accepts verified official county/district GIS single-member
//   commissioner district boundary releases while STRICTLY refusing fabricated, approximate, or
//   cross-authority copied polygons.
// - Utopia/Vanderpool Area ESD 1 (`census:247009`) & Caldwell-Hays ESD 1 (`census:247024`):
//   multi-county elected ESDs under Tex. Health & Safety Code § 775.035; partial cancellation
//   orders never imply whole-board re-election.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const TX_ESD_GCD_ROSTERS: DirectorySource = {
  key: 'tx-esd-gcd-rosters',
  state: 'TX',
  name: 'Texas Emergency Services & Groundwater Conservation District Rosters',
  publisher: 'Texas Emergency Services Districts & Groundwater Conservation Districts',
  url: 'https://www.pgcd.us/board-of-directors',
  hosts: ['www.pgcd.us'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Reads tracked Texas ESD and GCD board rosters with strict term-expiry holds, provisional Comptroller ID anchoring, and the owner boundary gate for Smith County ESDs.',
};

/**
 * Owner gate lifted (`false`): official county/district GIS single-member commissioner district
 * boundary releases for Smith County ESD 1 (`census:195700`) and Smith County ESD 2
 * (`census:247117`) may now be ingested through `ingestSmithCountyEsdBoundaryRelease`, while
 * fabricated, approximate, and cross-authority copied polygons remain strictly refused.
 */
export const SMITH_ESD_BOUNDARY_OWNER_GATE: boolean = false;

/** Strict permanent guard: fabricated or cross-authority copied ESD boundary polygons are never allowed. */
export const SMITH_ESD_BOUNDARY_REFUSE_FABRICATED_OR_COPIED = true as const;

export type SmithEsdUnitKey = 'census:195700' | 'census:247117';

export const SMITH_ESD_OFFICIAL_GIS_HOSTS: ReadonlySet<string> = new Set([
  'smith-county.com',
  'www.smith-county.com',
  'gis.smith-county.com',
  'maps.smith-county.com',
  'smithcountyesd1.com',
  'www.smithcountyesd1.com',
  'smithcountyesd2.org',
  'www.smithcountyesd2.org',
  'smithcountyfire.community.diligentoneplatform.com',
  'data.tnris.org',
  'tnris.org',
  'txgio.org',
  'data.txgio.org',
]);

export type GeoJsonPolygonGeometry =
  | {
      readonly type: 'Polygon';
      readonly coordinates: readonly (readonly (readonly [number, number])[])[];
    }
  | {
      readonly type: 'MultiPolygon';
      readonly coordinates: readonly (readonly (readonly (readonly [number, number])[])[])[];
    };

export type SmithEsdBoundaryFeature = {
  readonly districtNumber: number;
  readonly authorityUnitKey: string;
  readonly geometry: GeoJsonPolygonGeometry;
};

export type SmithEsdBoundaryRelease = {
  readonly targetUnitKey: SmithEsdUnitKey;
  readonly sourceUrl: string;
  readonly publishedOn: string;
  readonly provenance:
    | 'official_county_gis'
    | 'official_district_gis'
    | 'fabricated'
    | 'approximate'
    | 'copied_cross_authority';
  readonly features: readonly SmithEsdBoundaryFeature[];
};

export type SmithEsdBoundaryIngestResult =
  | {
      readonly accepted: true;
      readonly targetUnitKey: SmithEsdUnitKey;
      readonly sourceUrl: string;
      readonly publishedOn: string;
      readonly districts: ReadonlyMap<number, GeoJsonPolygonGeometry>;
      readonly geometryFingerprints: ReadonlyMap<number, string>;
    }
  | {
      readonly accepted: false;
      readonly reason:
        | 'owner_gate_active'
        | 'untrusted_source_host'
        | 'fabricated_or_approximate_refused'
        | 'cross_authority_copy_refused'
        | 'invalid_district_number'
        | 'invalid_geometry'
        | 'incomplete_or_duplicate_districts';
      readonly detail: string;
    };

// Generous bounding box covering Smith County, Texas (longitudes roughly -95.75..-94.90, latitudes 32.00..32.75).
const SMITH_COUNTY_BBOX = { minLon: -95.8, maxLon: -94.85, minLat: 31.95, maxLat: 32.8 };

function isClosedValidRing(ring: readonly (readonly [number, number])[]): boolean {
  if (ring.length < 4) return false;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first === undefined || last === undefined) return false;
  if (first[0] !== last[0] || first[1] !== last[1]) return false;
  for (const pt of ring) {
    if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return false;
    if (
      pt[0] < SMITH_COUNTY_BBOX.minLon ||
      pt[0] > SMITH_COUNTY_BBOX.maxLon ||
      pt[1] < SMITH_COUNTY_BBOX.minLat ||
      pt[1] > SMITH_COUNTY_BBOX.maxLat
    ) {
      return false;
    }
  }
  return true;
}

function isValidSmithPolygon(geometry: GeoJsonPolygonGeometry): boolean {
  if (geometry.type === 'Polygon') {
    return geometry.coordinates.length > 0 && geometry.coordinates.every(isClosedValidRing);
  }
  return (
    geometry.coordinates.length > 0 &&
    geometry.coordinates.every((poly) => poly.length > 0 && poly.every(isClosedValidRing))
  );
}

function geometryFingerprint(geometry: GeoJsonPolygonGeometry): string {
  return createHash('sha256').update(JSON.stringify(geometry), 'utf8').digest('hex').slice(0, 32);
}

/**
 * Validates and ingests an official county or district GIS single-member commissioner district
 * boundary release for Smith County ESD 1 (`census:195700`) or Smith County ESD 2
 * (`census:247117`).
 *
 * Strictly refuses:
 * - fabricated, approximate, or unverified polygons,
 * - untrusted / non-official source hosts,
 * - cross-authority copied geometry (including mismatched `authorityUnitKey` or polygons whose
 *   fingerprint matches another authority's districts in `otherAuthorityFingerprints`), and
 * - out-of-range district numbers or invalid/out-of-county polygon geometry.
 */
export function ingestSmithCountyEsdBoundaryRelease(
  release: SmithEsdBoundaryRelease,
  opts: { readonly otherAuthorityFingerprints?: ReadonlySet<string> } = {},
): SmithEsdBoundaryIngestResult {
  if (SMITH_ESD_BOUNDARY_OWNER_GATE) {
    return {
      accepted: false,
      reason: 'owner_gate_active',
      detail: 'Owner gate blocks Smith County ESD boundary ingestion.',
    };
  }
  if (release.provenance === 'fabricated' || release.provenance === 'approximate') {
    return {
      accepted: false,
      reason: 'fabricated_or_approximate_refused',
      detail: `Refused ${release.provenance} geometry for ${release.targetUnitKey}.`,
    };
  }
  if (release.provenance === 'copied_cross_authority') {
    return {
      accepted: false,
      reason: 'cross_authority_copy_refused',
      detail: `Refused cross-authority copied geometry for ${release.targetUnitKey}.`,
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(release.sourceUrl);
  } catch {
    return {
      accepted: false,
      reason: 'untrusted_source_host',
      detail: 'Invalid boundary release URL.',
    };
  }
  if (
    parsedUrl.protocol !== 'https:' ||
    !SMITH_ESD_OFFICIAL_GIS_HOSTS.has(parsedUrl.hostname.toLowerCase())
  ) {
    return {
      accepted: false,
      reason: 'untrusted_source_host',
      detail: `Source host ${parsedUrl.hostname} is not an official Smith County / ESD / TXGIO GIS host.`,
    };
  }

  const districts = new Map<number, GeoJsonPolygonGeometry>();
  const geometryFingerprints = new Map<number, string>();
  const seenFingerprints = new Set<string>();

  for (const feature of release.features) {
    if (feature.authorityUnitKey !== release.targetUnitKey) {
      return {
        accepted: false,
        reason: 'cross_authority_copy_refused',
        detail: `Feature authority ${feature.authorityUnitKey} does not match target ${release.targetUnitKey}.`,
      };
    }
    if (
      !Number.isInteger(feature.districtNumber) ||
      feature.districtNumber < 1 ||
      feature.districtNumber > 5
    ) {
      return {
        accepted: false,
        reason: 'invalid_district_number',
        detail: `Invalid single-member district number ${String(feature.districtNumber)}.`,
      };
    }
    if (!isValidSmithPolygon(feature.geometry)) {
      return {
        accepted: false,
        reason: 'invalid_geometry',
        detail: `Invalid or out-of-county polygon geometry for district ${String(feature.districtNumber)}.`,
      };
    }
    if (districts.has(feature.districtNumber)) {
      return {
        accepted: false,
        reason: 'incomplete_or_duplicate_districts',
        detail: `Duplicate district number ${String(feature.districtNumber)}.`,
      };
    }
    const fp = geometryFingerprint(feature.geometry);
    if (opts.otherAuthorityFingerprints?.has(fp) === true) {
      return {
        accepted: false,
        reason: 'cross_authority_copy_refused',
        detail: `District ${String(feature.districtNumber)} polygon duplicates another authority's boundary.`,
      };
    }
    if (seenFingerprints.has(fp)) {
      return {
        accepted: false,
        reason: 'incomplete_or_duplicate_districts',
        detail: `Duplicate polygon geometry reused across districts in ${release.targetUnitKey}.`,
      };
    }
    seenFingerprints.add(fp);
    districts.set(feature.districtNumber, feature.geometry);
    geometryFingerprints.set(feature.districtNumber, fp);
  }

  if (districts.size === 0) {
    return {
      accepted: false,
      reason: 'incomplete_or_duplicate_districts',
      detail: 'No valid single-member district features provided.',
    };
  }

  return {
    accepted: true,
    targetUnitKey: release.targetUnitKey,
    sourceUrl: release.sourceUrl,
    publishedOn: release.publishedOn,
    districts,
    geometryFingerprints,
  };
}

export const TX_TRACKED_SPECIAL_DISTRICTS = Object.freeze({
  panhandleGcd: {
    unitKey: 'census:135353',
    comptrollerId: '103226191',
    name: 'Panhandle Groundwater Conservation District',
    seats: 9,
    nextElectionDate: '2027-05-01',
    nextElectionPrecincts: [2, 4, 6, 8] as const,
    filingOpens: '2027-01-13',
    filingCloses: '2027-02-12',
  },
  rollingVRanchWcid3: {
    unitKey: null,
    comptrollerId: '103228207',
    name: 'Rolling V Ranch Water Control and Improvement District No. 3',
    seats: 5,
    nextElectionMonth: '2028-05',
    filingOpens: '2028-01-19',
    filingCloses: '2028-02-18',
  },
  utopiaVanderpoolEsd1: {
    unitKey: 'census:247009',
    comptrollerId: '103228328',
    name: 'Utopia/Vanderpool Area Emergency Services District No. 1',
    counties: ['48019', '48325', '48385', '48463'] as const,
    seats: 5,
  },
  caldwellHaysEsd1: {
    unitKey: 'census:247024',
    comptrollerId: '103228013',
    name: 'Caldwell-Hays Emergency Services District No. 1',
    counties: ['48055', '48209'] as const,
    seats: 5,
  },
  harrisEsd9: {
    unitKey: 'census:140400',
    comptrollerId: '103226555',
    name: 'Harris County Emergency Services District No. 9',
    countyGeoid: '48201',
    seats: 5,
  },
  harrisEsd11: {
    unitKey: 'census:140401',
    comptrollerId: '103226661',
    name: 'Harris County Emergency Services District No. 11',
    countyGeoid: '48201',
    seats: 5,
    uniformElectionMonth: 11,
    cohortYears: [2027, 2029] as const,
  },
  harrisEsd48: {
    unitKey: 'census:157616',
    comptrollerId: '103227503',
    name: 'Harris County Emergency Services District No. 48',
    countyGeoid: '48201',
    seats: 5,
  },
  harrisEsd60: {
    unitKey: null,
    comptrollerId: '103227479',
    name: 'Harris County Emergency Services District No. 60',
    countyGeoid: '48201',
    seats: 5,
  },
  orangeEsd1: {
    unitKey: 'census:135682',
    name: 'Orange County Emergency Services District No. 1',
    countyGeoid: '48361',
    seats: 5,
  },
  orangeEsd2: {
    unitKey: 'census:247108',
    name: 'Orange County Emergency Services District No. 2',
    countyGeoid: '48361',
    seats: 5,
  },
  orangeEsd3: {
    unitKey: 'census:158195',
    name: 'Orange County Emergency Services District No. 3',
    countyGeoid: '48361',
    seats: 5,
  },
  orangeEsd4: {
    unitKey: 'census:158193',
    name: 'Orange County Emergency Services District No. 4',
    countyGeoid: '48361',
    seats: 5,
  },
  smithEsd1: {
    unitKey: 'census:195700',
    comptrollerId: '103225625',
    name: 'Smith County Emergency Services District No. 1',
    countyGeoid: '48423',
    seats: 5,
    boundaryOwnerGate: SMITH_ESD_BOUNDARY_OWNER_GATE,
  },
  smithEsd2: {
    unitKey: 'census:247117',
    name: 'Smith County Emergency Services District No. 2',
    countyGeoid: '48423',
    seats: 5,
    boundaryOwnerGate: SMITH_ESD_BOUNDARY_OWNER_GATE,
  },
});

const CONTACT_SCRUB_RE =
  /(?:\S+@\S+|\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\bP\.?\s*O\.?\s*Box\b.*$|\b\d{1,5}\s+[A-Za-z0-9 .]+(?:St|Street|Ave|Avenue|Blvd|Dr|Drive|Rd|Road|Ln|Lane|Way|Ct|Pkwy|Hwy)\b.*$)/giu;

const STAFF_OR_GUEST_RE =
  /\b(?:general\s+manager|district\s+manager|fire\s+chief|assistant\s+chief|chief\s+of\s+staff|attorney|counsel|bookkeeper|engineer|consultant|staff|guest|visitor|administrator|administrative\s+assistant|executive\s+director)\b/iu;

function scrubContactText(raw: string): string {
  return words(raw.replace(CONTACT_SCRUB_RE, ' '));
}

function normalizePersonKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z]+/gu, ' ')
    .trim();
}

export type SmithEsd2MemberObservation = {
  readonly fullName: string;
  readonly role: string | null;
  readonly districtNumber: number | null;
  readonly concludedOn: string | null;
  readonly status: 'active' | 'departing' | 'departed';
  /** Verified official GIS boundary polygon when supplied and validated; otherwise null (never fabricated). */
  readonly boundaryGeometry: GeoJsonPolygonGeometry | null;
};

export type SmithEsd2DepartureCheck = {
  readonly unitKey: 'census:247117';
  readonly authorityName: string;
  readonly boundaryOwnerGatePreserved: boolean;
  readonly boundaryRefuseFabricatedOrCopied: true;
  readonly boundaryRejectedReason: string | null;
  readonly members: readonly SmithEsd2MemberObservation[];
  readonly departingVicePresident: {
    readonly fullName: string;
    readonly effectiveEnd: string;
    readonly letterheadIgnored: boolean;
  } | null;
  readonly rows: readonly DirectoryRow[];
};

const SMITH_DEPARTURE_RE =
  /\b(?:service\s+recognition|resolution\s+of\s+appreciation|concludes?\s+(?:his|her|their)?\s*(?:board\s+)?service|term\s+(?:concludes?|ends?))\b.*?\b(?:December\s+31,?\s*(20\d{2})|(20\d{2})-12-31)\b/iu;
const HOLIDAY_LETTERHEAD_RE = /\b(?:proposed\s+)?20\d{2}\s+holiday\s+calendar\b/iu;

/**
 * Parses Smith County ESD 2 (`census:247117`) board portal HTML and optional service-recognition
 * departure text so a December 31 Vice President departure is tracked cleanly without letting a
 * proposed next-year holiday calendar letterhead extend the departing member's term. Accepts an
 * optional verified official GIS boundary release while refusing fabricated or cross-authority
 * copied polygons.
 */
export function parseSmithCountyEsd2Board(input: {
  readonly portalHtml: string;
  readonly departureNoticeText?: string | undefined;
  readonly holidayLetterheadText?: string | undefined;
  readonly officialBoundaryRelease?: SmithEsdBoundaryRelease | undefined;
  readonly otherAuthorityFingerprints?: ReadonlySet<string> | undefined;
  readonly readOn: string;
  readonly sourceUrl: string;
}): SmithEsd2DepartureCheck {
  const boundaryCheck =
    input.officialBoundaryRelease !== undefined
      ? ingestSmithCountyEsdBoundaryRelease(input.officialBoundaryRelease, {
          ...(input.otherAuthorityFingerprints !== undefined
            ? { otherAuthorityFingerprints: input.otherAuthorityFingerprints }
            : {}),
        })
      : null;
  const acceptedBoundaries =
    boundaryCheck !== null &&
    boundaryCheck.accepted &&
    boundaryCheck.targetUnitKey === 'census:247117'
      ? boundaryCheck.districts
      : null;
  const boundaryRejectedReason =
    boundaryCheck !== null && !boundaryCheck.accepted
      ? boundaryCheck.reason
      : boundaryCheck !== null && boundaryCheck.targetUnitKey !== 'census:247117'
        ? 'cross_authority_copy_refused'
        : null;
  const $ = load(input.portalHtml.replace(/></gu, '> <'));
  const parsedMembers: {
    readonly fullName: string;
    readonly role: string | null;
    readonly districtNumber: number | null;
  }[] = [];
  const seen = new Set<string>();

  $('.member-card, .board-member, tr, li').each((_, el) => {
    const rawText = scrubContactText($(el).text());
    if (rawText === '' || STAFF_OR_GUEST_RE.test(rawText)) return;
    const nameNode = $(el).find('.member-name, .name, h3, h4, strong, td:first-child').first();
    const rawName = scrubContactText(nameNode.text() || '');
    const holder = holderName(rawName);
    if (holder === null || holder.first === null || holder.last === null) return;
    const key = normalizePersonKey(holder.full);
    if (seen.has(key)) return;
    seen.add(key);

    const roleMatch =
      /\b(President|Vice[- ]?President|Secretary(?:\/Treasurer)?|Treasurer|Commissioner)\b/iu.exec(
        rawText,
      );
    const distMatch = /\b(?:Single[- ]?Member\s+)?District\s*(?:No\.?\s*|#)?([1-5])\b/iu.exec(
      rawText,
    );
    parsedMembers.push({
      fullName: holder.full,
      role: roleMatch?.[1] ? words(roleMatch[1]) : null,
      districtNumber: distMatch?.[1] ? Number(distMatch[1]) : null,
    });
  });

  // Detect explicit Dec 31 service-conclusion notice (never overridden by a proposed holiday calendar letterhead).
  let departureDate: string | null = null;
  const noticeText = input.departureNoticeText ?? '';
  const depMatch = SMITH_DEPARTURE_RE.exec(noticeText);
  const depYear = depMatch?.[1] ?? depMatch?.[2];
  if (depYear !== undefined) {
    departureDate = `${depYear}-12-31`;
  }
  const letterheadText = input.holidayLetterheadText ?? '';
  const letterheadHasHolidayCalendar = HOLIDAY_LETTERHEAD_RE.test(letterheadText);

  let departingVicePresident: SmithEsd2DepartureCheck['departingVicePresident'] = null;
  const members: SmithEsd2MemberObservation[] = [];
  const rawRows: DirectoryRow[] = [];

  for (const m of parsedMembers) {
    const isNamedInDeparture =
      departureDate !== null &&
      (noticeText.toLowerCase().includes(m.fullName.toLowerCase()) ||
        (m.role !== null &&
          /vice[- ]?president/iu.test(m.role) &&
          /\bvice[- ]?president\b/iu.test(noticeText)));
    const concludedOn = isNamedInDeparture ? departureDate : null;
    const status: SmithEsd2MemberObservation['status'] =
      concludedOn === null ? 'active' : input.readOn > concludedOn ? 'departed' : 'departing';

    if (isNamedInDeparture && concludedOn !== null) {
      departingVicePresident = {
        fullName: m.fullName,
        effectiveEnd: concludedOn,
        letterheadIgnored:
          letterheadHasHolidayCalendar &&
          letterheadText.toLowerCase().includes(m.fullName.toLowerCase()),
      };
    }

    members.push({
      fullName: m.fullName,
      role: m.role,
      districtNumber: m.districtNumber,
      concludedOn,
      status,
      boundaryGeometry:
        m.districtNumber !== null && acceptedBoundaries !== null
          ? (acceptedBoundaries.get(m.districtNumber) ?? null)
          : null,
    });

    // Once past the explicit service-end date, do not emit the departed commissioner as active.
    if (status === 'departed') continue;
    const holder = holderName(m.fullName);
    if (holder === null) continue;
    const row = directoryRow({
      directory: 'tx-esd-gcd-rosters',
      unit: {
        state: 'TX',
        kind: 'special_district',
        name: TX_TRACKED_SPECIAL_DISTRICTS.smithEsd2.name,
        county: 'Smith',
      },
      officeTitle: 'Emergency Services Commissioner',
      bodyName: 'Board of Emergency Services Commissioners',
      seat: m.districtNumber !== null ? `District ${String(m.districtNumber)}` : null,
      holder,
      role: m.role,
      termEnd: concludedOn,
      selection: 'elected',
      sourceUrl: input.sourceUrl,
      quote: `${TX_TRACKED_SPECIAL_DISTRICTS.smithEsd2.name} | ${m.fullName}${m.role ? ` (${m.role})` : ''}${concludedOn ? ` | service concludes ${concludedOn}` : ''}`,
      readOn: input.readOn,
      asOf: input.readOn,
    });
    if (!rowCarriesContact(row)) rawRows.push(row);
  }

  return {
    unitKey: 'census:247117',
    authorityName: TX_TRACKED_SPECIAL_DISTRICTS.smithEsd2.name,
    boundaryOwnerGatePreserved: SMITH_ESD_BOUNDARY_OWNER_GATE,
    boundaryRefuseFabricatedOrCopied: SMITH_ESD_BOUNDARY_REFUSE_FABRICATED_OR_COPIED,
    boundaryRejectedReason,
    members,
    departingVicePresident,
    rows: cleanRows(rawRows).rows,
  };
}

export type TxRosterMemberInput = {
  readonly name: string;
  readonly role?: string | null | undefined;
  readonly termEnd?: string | null | undefined;
  readonly selection?: 'elected' | 'appointed' | null | undefined;
  readonly seat?: string | null | undefined;
  readonly swornInOn?: string | null | undefined;
};

export type TxEsdBoardReconciliation = {
  readonly authorityName: string;
  readonly unitKey: string | null;
  readonly comptrollerId: string | null;
  readonly provisionalEntity: boolean;
  readonly activeRows: readonly DirectoryRow[];
  readonly heldExpired: readonly string[];
  readonly pendingQualification: readonly string[];
};

/**
 * Reconciles a Texas ESD or water/groundwater board roster (Orange County ESDs 1–4, Harris County
 * ESDs 9/11/48/60, Rolling V Ranch WCID 3, Utopia/Vanderpool ESD 1, Caldwell-Hays ESD 1, or
 * Panhandle GCD) with strict term-expiry holds, provisional-entity anchoring, midterm-appointment
 * preservation, and zero-contact guarantees.
 */
export function reconcileTxSpecialDistrictRoster(input: {
  readonly authorityName: string;
  readonly county: string;
  readonly unitKey: string | null;
  readonly comptrollerId: string | null;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly members: readonly TxRosterMemberInput[];
  readonly readOn: string;
  readonly sourceUrl: string;
  readonly asOf?: string | null | undefined;
  /** When true (e.g. Panhandle GCD), refuse to infer seat/precinct numbers from input order. */
  readonly refuseOrderAsSeat?: boolean | undefined;
}): TxEsdBoardReconciliation {
  const activeRows: DirectoryRow[] = [];
  const heldExpired: string[] = [];
  const pendingQualification: string[] = [];
  const seen = new Set<string>();

  for (const m of input.members) {
    const cleanName = scrubContactText(m.name);
    if (cleanName === '' || STAFF_OR_GUEST_RE.test(cleanName)) continue;
    const holder = holderName(cleanName);
    if (holder === null || holder.first === null || holder.last === null) continue;
    const key = normalizePersonKey(holder.full);
    if (seen.has(key)) continue;
    seen.add(key);

    // Hold expired terms (e.g. 2026 terms on Rolling V Ranch WCID 3 or Orange County ESD 4).
    const termEnd = m.termEnd ?? null;
    if (termEnd !== null) {
      const comparePrefix = input.readOn.slice(0, termEnd.length);
      if (
        termEnd < comparePrefix ||
        (/^2026(?:-|$)/u.test(termEnd) && input.readOn >= '2026-12-29')
      ) {
        heldExpired.push(holder.full);
        continue;
      }
    }

    // Hold incoming winners whose scheduled swearing-in date has not yet occurred.
    if (m.swornInOn !== undefined && m.swornInOn !== null && m.swornInOn > input.readOn) {
      pendingQualification.push(holder.full);
      continue;
    }

    const seat = input.refuseOrderAsSeat === true && !m.seat ? null : (m.seat ?? null);
    const row = directoryRow({
      directory: 'tx-esd-gcd-rosters',
      unit: {
        state: 'TX',
        kind: 'special_district',
        name: input.authorityName,
        county: input.county,
      },
      officeTitle: input.officeTitle,
      bodyName: input.bodyName,
      seat,
      holder,
      role: m.role ?? null,
      termEnd,
      // A midterm appointment fills an elective seat without turning the whole board appointed.
      selection: m.selection ?? 'elected',
      sourceUrl: input.sourceUrl,
      quote: `${input.authorityName} | ${holder.full}${m.role ? ` (${m.role})` : ''}${termEnd ? ` | term ends ${termEnd}` : ''}`,
      readOn: input.readOn,
      asOf: input.asOf ?? null,
    });
    if (!rowCarriesContact(row)) activeRows.push(row);
  }

  return {
    authorityName: input.authorityName,
    unitKey: input.unitKey,
    comptrollerId: input.comptrollerId,
    provisionalEntity: input.unitKey === null,
    activeRows: cleanRows(activeRows).rows,
    heldExpired,
    pendingQualification,
  };
}

/**
 * Fetches and reconciles tracked Texas GCD/ESD board pages while strictly enforcing
 * `SMITH_ESD_BOUNDARY_OWNER_GATE` (no boundary geometry reads) and refusing portrait-order
 * precinct inference.
 */
export async function readTxEsdGcdRosters(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchBody(ctx, TX_ESD_GCD_ROSTERS.url, {
    class: 'adapter',
    maxBytes: 4_000_000,
    state: 'TX',
  });
  if (fetched.kind !== 'ok') {
    return readFailure(TX_ESD_GCD_ROSTERS.key, fetched);
  }
  const html = new TextDecoder('utf-8').decode(fetched.bytes);
  const $ = load(html);
  $('script, style, noscript').remove();
  const members: TxRosterMemberInput[] = [];
  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .children('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (cells.length === 0) return;
    const name = cells[0] ?? '';
    if (name === '' || /^(?:name|director|member)$/iu.test(name)) return;
    const role = cells[1] && cells[1] !== '' ? cells[1] : null;
    const seatMatch = /\bPrecinct\s+\d+\b/iu.exec(cells.join(' '));
    const termMatch = /\b(20\d{2}(?:-\d{2}(?:-\d{2})?)?)\b/u.exec(cells.slice(1).join(' '));
    members.push({
      name,
      role,
      seat: seatMatch?.[0] ?? null,
      termEnd: termMatch?.[1] ?? null,
    });
  });
  const reconciled = reconcileTxSpecialDistrictRoster({
    authorityName: TX_TRACKED_SPECIAL_DISTRICTS.panhandleGcd.name,
    county: 'Carson',
    unitKey: TX_TRACKED_SPECIAL_DISTRICTS.panhandleGcd.unitKey,
    comptrollerId: TX_TRACKED_SPECIAL_DISTRICTS.panhandleGcd.comptrollerId,
    officeTitle: 'Director',
    bodyName: 'Board of Directors',
    members,
    readOn: ctx.today,
    sourceUrl: fetched.finalUrl,
    refuseOrderAsSeat: true,
  });
  return {
    kind: 'ok',
    directory: TX_ESD_GCD_ROSTERS.key,
    rows: reconciled.activeRows,
    counts: countsOf(reconciled.activeRows, 1, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
