// Massachusetts Office of Campaign and Political Finance (OCPF) candidate registrations adapter
// (`ma-ocpf-finance`):
//
// Reconciles public OCPF candidate committee registrations across three public OCPF API endpoints
// strictly in memory (`transientStream: true`):
//   1. `https://api.ocpf.us/filers/listings/C?Category=C&ExcludeClosed=true&MaxCount=5000`
//      (active candidate register index; absence of a previously-active committee triggers a
//      `/filer/{cpfId}` detail check to record `closedDate` / `isActive: false` without erasing
//      history).
//   2. `https://api.ocpf.us/filers/changesOfPurpose`
//      (resolves same-day multi-hop purpose chains via linked endpoints + authoritative
//      `/filer/{cpfId}` rather than array position; never creates an intermediate race; uses the
//      latest change date on the current-office relation without backdating; preserves original
//      `organizationDate`; never transfers an old office's ballot tag to the new office).
//   3. `https://api.ocpf.us/filer/{cpfId}`
//      (projects ONLY public fields: `cpfId`, candidate label, `organizationDate`, `isActive`,
//      `closedDate`, `officeSought.*`, and role-matched `tags`).
//
// Strips all private contact, address, phone, email, depository bank, reimbursee, and vendor
// fields before persisting a contact-free v1 JSON snapshot, never fabricates fallback election
// dates for untagged state rows, holds split-body municipal council codes (Boston, Worcester,
// Somerville, Lowell) for local nomination papers while matching body-wide Cambridge cleanly, and
// emits `committee_registered` with actual register/detail/purpose `source_url`.
import { createHash } from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import { maOcpfGovernorsCouncilDistrict, resolveMaOcpfOffice } from '../../../sources/ma-ocpf.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const MA_OCPF_FINANCE_SOURCE_ID = 'ma-ocpf-finance';
export const MA_OCPF_FINANCE_STATE = 'MA';

export const MA_OCPF_HOME_URL = 'https://www.ocpf.us/Home/Index';
export const MA_OCPF_CANDIDATES_FEED_URL =
  'https://api.ocpf.us/filers/recentlyOrganized/C?category=C';
export const MA_OCPF_ACTIVE_LISTINGS_URL =
  'https://api.ocpf.us/filers/listings/C?Category=C&ExcludeClosed=true&MaxCount=5000';
export const MA_OCPF_CHANGES_OF_PURPOSE_URL = 'https://api.ocpf.us/filers/changesOfPurpose';

export function maOcpfFilerDetailUrl(cpfId: string): string {
  return `https://api.ocpf.us/filer/${encodeURIComponent(cpfId)}`;
}

/** Private contact, bank, vendor, and officer columns stripped in memory and never stored. */
export const MA_OCPF_FORBIDDEN_COLUMNS: readonly string[] = [
  'Street_Address',
  'Address',
  'City',
  'State',
  'Zip',
  'Phone',
  'Email',
  'Treasurer_Name',
  'Treasurer_Address',
  'Chair_Name',
  'OCPF_Depository_Bank_Name',
  'Reimbursee',
  'Vendor_Name',
  'Account_Name',
];

const MAX_BYTES = 48_000_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/u;
const MDY_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const YEAR_RE = /\b(20\d{2})\b/u;
const MA_LOCAL_OFFICE_RE =
  /\b(?:mayor(?:al)?|city\s+council|town\s+council|council(?:or|lor|member)?|alderman|selectman|selectmen|select\s+board|board\s+of\s+selectmen|municipal|town|village|school\s+(?:board|committee)|county|sheriff|district\s+attorney|register\s+of\s+(?:deeds|probate)|clerk\s+of\s+courts|assessor|moderator|constable|library|water|fire|housing)\b/iu;
const MA_MUNICIPAL_OFFICE_RE =
  /\b(?:mayor(?:al)?|city\s+council(?:or|lor|member)?|town\s+council(?:or|lor|member)?|council(?:or|lor|member)?|alderman|selectman|selectmen|select\s+board|board\s+of\s+selectmen|school\s+(?:board|committee)|municipal|city\s+clerk|town\s+clerk|town\s+meeting|moderator|constable|assessor|library\s+trustee|housing\s+authority)\b/iu;
const MA_STATE_OR_FEDERAL_OFFICE_RE =
  /\b(?:statewide|governor|lieutenant\s+governor|lt\.?\s+governor|attorney\s+general|secretary\s+of\s+(?:state|the\s+commonwealth)|treasurer|auditor|governor'?s\s+councill?o?r?|state\s+senat(?:e|or)|state\s+rep(?:resentative)?|state\s+house|u\.?s\.?\s+(?:senat(?:e|or)|rep(?:resentative)?|house|congress)|representative\s+in\s+congress|united\s+states)\b|^(?:senate|senator|house|representative)$/iu;
const SEAT_OR_DISTRICT_PART_RE =
  /^(?:at[\s-]large|district\s+\w+|ward\s+\w+(?:\s+precinct\s+\w+)?|precinct\s+\w+|seat\s+\w+|pos(?:ition)?\.?\s+\w+)$/iu;

/**
 * Massachusetts municipalities with split-body city councils (at-large + district/ward seats
 * sharing a single generic OCPF council office code). Generic city council registrations for these
 * cities are held for local nomination papers instead of fanning out across wards. Body-wide
 * Cambridge (9 seats at-large) is NOT in this set and matches cleanly.
 */
export const MA_SPLIT_BODY_COUNCIL_CITIES: ReadonlySet<string> = new Set([
  'boston',
  'worcester',
  'somerville',
  'lowell',
]);

/** Canonical statewide executive office labels mapped to `MA_OCPF_STATEWIDE` district names. */
const STATEWIDE_ROLE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  governor: 'Governor',
  'governor of massachusetts': 'Governor',
  'lieutenant governor': 'Lieutenant Governor',
  'lt governor': 'Lieutenant Governor',
  'lieutenant governor of massachusetts': 'Lieutenant Governor',
  'secretary of state': 'Secretary of State',
  'secretary of the commonwealth': 'Secretary of State',
  'secretary of the commonwealth of massachusetts': 'Secretary of State',
  'state secretary': 'Secretary of State',
  'attorney general': 'Attorney General',
  'attorney general of massachusetts': 'Attorney General',
  treasurer: 'Treasurer of the Commonwealth',
  'state treasurer': 'Treasurer of the Commonwealth',
  'treasurer of the commonwealth': 'Treasurer of the Commonwealth',
  'treasurer and receiver general': 'Treasurer of the Commonwealth',
  'treasurer and receiver general of massachusetts': 'Treasurer of the Commonwealth',
  auditor: 'Auditor',
  'state auditor': 'Auditor',
  'state auditor of massachusetts': 'Auditor',
});

/**
 * Verified Massachusetts municipalities whose regular biennial municipal elections fall on the
 * Tuesday next following the first Monday in November of odd-numbered years (M.G.L. c. 43, § 15
 * and city charters, matching `data/local-cycles/ma.yaml`).
 */
const MA_ODD_YEAR_NOV_CITIES: ReadonlySet<string> = new Set([
  'agawam',
  'amesbury',
  'amherst',
  'attleboro',
  'barnstable',
  'beverly',
  'boston',
  'braintree',
  'brockton',
  'cambridge',
  'chelsea',
  'chicopee',
  'easthampton',
  'everett',
  'fall river',
  'fitchburg',
  'framingham',
  'franklin',
  'gardner',
  'gloucester',
  'greenfield',
  'haverhill',
  'holyoke',
  'lawrence',
  'leominster',
  'lowell',
  'lynn',
  'malden',
  'marlborough',
  'medford',
  'melrose',
  'methuen',
  'new bedford',
  'newburyport',
  'newton',
  'north adams',
  'northampton',
  'peabody',
  'pittsfield',
  'quincy',
  'randolph',
  'revere',
  'salem',
  'somerville',
  'springfield',
  'taunton',
  'waltham',
  'watertown',
  'west springfield',
  'westfield',
  'weymouth',
  'winthrop',
  'woburn',
  'worcester',
]);

/** Confirmed Massachusetts annual town election dates from `data/local-cycles/ma.yaml`. */
const MA_CONFIRMED_TOWN_DATES: Readonly<Record<string, readonly string[]>> = {
  bedford: ['2027-03-13'],
  burlington: ['2027-04-03'],
  freetown: ['2027-04-05'],
  needham: ['2027-04-13'],
  'north attleboro': ['2027-04-06'],
  'north attleborough': ['2027-04-06'],
};

/** Public nested officeSought shape returned by OCPF JSON endpoints. */
export type MaOcpfNestedOfficeSought = {
  readonly officeDescription?: string | null;
  readonly districtDescription?: string | null;
  readonly districtCode?: string | number | null;
};

/** One contact-free Massachusetts OCPF candidate registration record stored in the sanitized snapshot. */
export type MaOcpfCandidateRecord = {
  readonly cpfId: string;
  readonly candidateName: string;
  readonly office: string;
  readonly district: string | null;
  readonly districtCode?: string | null;
  readonly municipality: string | null;
  readonly party: string | null;
  readonly electionYear: number | null;
  /** Original committee `organizationDate` (preserved across purpose changes). */
  readonly registeredOn: string | null;
  /** Latest change-of-purpose date on the current-office relation (never backdated). */
  readonly officeChangedOn?: string | null;
  readonly isActive?: boolean;
  readonly closedDate?: string | null;
  readonly tags?: readonly string[];
  readonly episodeKey?: string;
  readonly sourceUrl?: string;
};

/** One projected public `/filer/{cpfId}` detail profile (zero private contact or bank fields). */
export type MaOcpfFilerDetail = {
  readonly cpfId: string;
  readonly candidateName: string;
  readonly organizationDate: string | null;
  readonly isActive: boolean;
  readonly closedDate: string | null;
  readonly office: string;
  readonly district: string | null;
  readonly districtCode: string | null;
  readonly municipality: string | null;
  readonly party: string | null;
  readonly tags: readonly string[];
  readonly sourceUrl: string;
};

/** One raw change-of-purpose transition parsed from `/filers/changesOfPurpose`. */
export type MaOcpfPurposeChangeEvent = {
  readonly cpfId: string;
  readonly candidateName: string | null;
  readonly changeDate: string | null;
  readonly previousOffice: string;
  readonly previousDistrict: string | null;
  readonly previousDistrictCode: string | null;
  readonly previousMunicipality: string | null;
  readonly newOffice: string;
  readonly newDistrict: string | null;
  readonly newDistrictCode: string | null;
  readonly newMunicipality: string | null;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly records: readonly MaOcpfCandidateRecord[];
};

const PARTY_MAP: Readonly<Record<string, string | null>> = {
  d: 'democratic',
  dem: 'democratic',
  democrat: 'democratic',
  democratic: 'democratic',
  r: 'republican',
  rep: 'republican',
  republican: 'republican',
  l: 'libertarian',
  lib: 'libertarian',
  libertarian: 'libertarian',
  g: 'green',
  green: 'green',
  'green-rainbow': 'green',
  u: 'independent',
  unenrolled: 'independent',
  independent: 'independent',
  nonpartisan: 'nonpartisan',
  'non-partisan': 'nonpartisan',
  '': null,
};

function clean(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/gu, ' ').trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function normaliseHeader(name: string): string {
  return name
    .trim()
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_|_$/gu, '');
}

function pickCell(row: Readonly<Record<string, string>>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = row[key];
    if (val !== undefined && val.trim() !== '') {
      return clean(val);
    }
  }
  return '';
}

function pickJsonString(obj: Readonly<Record<string, unknown>>, keys: readonly string[]): string {
  for (const key of keys) {
    if (!Object.hasOwn(obj, key)) continue;
    const val = clean(obj[key]);
    if (val !== '') return val;
  }
  // Case-insensitive / snake-case fallback
  const byNorm = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    byNorm.set(normaliseHeader(k), v);
  }
  for (const key of keys) {
    const val = clean(byNorm.get(normaliseHeader(key)));
    if (val !== '') return val;
  }
  return '';
}

function pickJsonBool(
  obj: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): boolean | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
      const lower = val.trim().toLowerCase();
      if (lower === 'true' || lower === 'active' || lower === 'open') return true;
      if (lower === 'false' || lower === 'closed' || lower === 'inactive') return false;
    }
  }
  return undefined;
}

function parseMaRegistrationDate(raw: string): string | null {
  const value = raw.trim();
  if (value === '') return null;
  const isoMatch = ISO_DATE_RE.exec(value);
  if (isoMatch !== null) {
    const iso = `${isoMatch[1] ?? ''}-${isoMatch[2] ?? ''}-${isoMatch[3] ?? ''}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  const mdy = MDY_DATE_RE.exec(value);
  if (mdy !== null) {
    const iso = `${mdy[3] ?? ''}-${(mdy[1] ?? '').padStart(2, '0')}-${(mdy[2] ?? '').padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  return null;
}

/** True only for even-year Massachusetts state or federal offices; never for local/county offices. */
function isMaStateOrFederalOffice(office: string, municipality: string | null): boolean {
  const norm = normaliseOfficeText(office);
  if (/\bgovernor'?s\s+councill?o?r?\b/iu.test(norm)) return true;
  if (municipality !== null) return false;
  if (MA_LOCAL_OFFICE_RE.test(norm)) return false;
  return MA_STATE_OR_FEDERAL_OFFICE_RE.test(norm);
}

function cleanPlaceName(raw: string): string {
  return clean(raw)
    .replace(/^(?:city|town)\s+of\s+/iu, '')
    .replace(/\s+(?:city|town)$/iu, '')
    .trim();
}

function normaliseMunicipalityKey(raw: string): string {
  return normaliseOfficeText(cleanPlaceName(raw));
}

function canonicalStatewideDistrict(raw: string): string | null {
  const norm = normaliseOfficeText(raw);
  return Object.hasOwn(STATEWIDE_ROLE_ALIASES, norm)
    ? (STATEWIDE_ROLE_ALIASES[norm] ?? null)
    : null;
}

function nextOddYearNovemberDate(afterIso: string): string {
  let year = Number(afterIso.slice(0, 4));
  if (year % 2 === 0) year += 1;
  while (novemberElectionDay(year) < afterIso) {
    year += 2;
  }
  return novemberElectionDay(year);
}

/**
 * Returns the next verified municipal election date on or after `afterIso` for a Massachusetts
 * municipality with a known calendar, or `null` when no municipal election calendar is known.
 */
export function nextMaMunicipalElectionDate(
  municipality: string | null,
  afterIso: string,
): string | null {
  if (municipality === null) return null;
  const key = normaliseMunicipalityKey(municipality);
  if (key === '') return null;
  if (MA_ODD_YEAR_NOV_CITIES.has(key)) {
    return nextOddYearNovemberDate(afterIso);
  }
  const confirmed = Object.hasOwn(MA_CONFIRMED_TOWN_DATES, key)
    ? MA_CONFIRMED_TOWN_DATES[key]
    : undefined;
  if (confirmed !== undefined) {
    const next = confirmed.find((d) => d >= afterIso);
    if (next !== undefined) return next;
  }
  return null;
}

function normaliseStateRoleHead(head: string): string {
  const norm = normaliseOfficeText(head);
  if (
    norm === 'governor s council' ||
    norm === 'governor s councillor' ||
    norm === 'governors council'
  ) {
    return "Governor's Council";
  }
  if (norm === 'statewide') return 'Statewide';
  return head;
}

/**
 * Splits combined Massachusetts OCPF office labels into separate `office`, `district`,
 * `districtCode`, and `municipality` fields:
 * - Prefers nested `officeSought.{officeDescription, districtDescription, districtCode}` when given.
 * - Normalizes statewide detail profiles without a `Statewide,` prefix (e.g. `Governor`,
 *   `Attorney General`, `State Auditor`) into `{ office: 'Statewide', district: ... }`.
 * - When falling back to a flat `officeSoughtDescription` string, splits on ONLY the **first**
 *   comma after an allowlisted role so multi-comma districts (`Senate, Norfolk, Worcester and
 *   Middlesex`) stay intact.
 */
export function splitMaOfficeAndMunicipality(
  rawOffice: string,
  rawDistrict: string | null,
  rawMunicipality: string | null,
  nestedOfficeSought?: MaOcpfNestedOfficeSought | null,
): {
  readonly office: string;
  readonly district: string | null;
  readonly districtCode: string | null;
  readonly municipality: string | null;
} {
  const nestedDesc = clean(nestedOfficeSought?.officeDescription);
  const nestedDist = clean(nestedOfficeSought?.districtDescription);
  const nestedCode = clean(nestedOfficeSought?.districtCode) || null;

  let office = nestedDesc !== '' ? nestedDesc : clean(rawOffice);
  let district =
    nestedDist !== '' ? nestedDist : rawDistrict !== null ? clean(rawDistrict) || null : null;
  let municipality = rawMunicipality !== null ? cleanPlaceName(rawMunicipality) || null : null;

  // Handle statewide detail profiles without a `Statewide,` prefix (e.g. "Attorney General").
  const standaloneStatewide = canonicalStatewideDistrict(office);
  if (
    standaloneStatewide !== null &&
    municipality === null &&
    (district === null || /^statewide$/iu.test(district))
  ) {
    return {
      office: 'Statewide',
      district: standaloneStatewide,
      districtCode: nestedCode,
      municipality: null,
    };
  }

  // Handle Governor's Council passed directly with or without nested district.
  if (/^governor'?s\s+councill?o?r?$/iu.test(office)) {
    return {
      office: "Governor's Council",
      district,
      districtCode: nestedCode,
      municipality: null,
    };
  }

  // Fallback string split: split on ONLY the first comma after an allowlisted role so multi-comma
  // legislative districts (`Senate, Norfolk, Worcester and Middlesex`) remain intact.
  if (nestedDesc === '' && municipality === null && office.includes(',')) {
    const firstComma = office.indexOf(',');
    const head = clean(office.slice(0, firstComma));
    const tail = clean(office.slice(firstComma + 1));

    if (head !== '' && tail !== '') {
      if (isMaStateOrFederalOffice(head, null)) {
        const canonicalHead = normaliseStateRoleHead(head);
        const statewideFromHead = canonicalStatewideDistrict(canonicalHead);
        if (statewideFromHead !== null) {
          office = 'Statewide';
          district = statewideFromHead;
        } else {
          office = canonicalHead;
          if (canonicalHead === 'Statewide') {
            district = canonicalStatewideDistrict(tail) ?? tail;
          } else {
            district = district ?? tail;
          }
        }
      } else if (MA_MUNICIPAL_OFFICE_RE.test(head)) {
        office = head;
        if (tail.includes(',')) {
          const tailParts = tail
            .split(',')
            .map((part) => clean(part))
            .filter((part) => part !== '');
          const last = tailParts[tailParts.length - 1] ?? '';
          const first = tailParts[0] ?? '';
          if (!SEAT_OR_DISTRICT_PART_RE.test(last)) {
            municipality = cleanPlaceName(last) || null;
            const middle = tailParts.slice(0, -1).join(', ');
            if (middle !== '') district = district ?? middle;
          } else if (!SEAT_OR_DISTRICT_PART_RE.test(first)) {
            municipality = cleanPlaceName(first) || null;
            const rest = tailParts.slice(1).join(', ');
            if (rest !== '') district = district ?? rest;
          } else {
            district = district ?? tail;
          }
        } else if (SEAT_OR_DISTRICT_PART_RE.test(tail)) {
          district = district ?? tail;
        } else {
          municipality = cleanPlaceName(tail) || null;
        }
      }
    }
  }

  // Handle nested or pre-split `Statewide` whose district uses an alias (e.g. "State Auditor").
  if (/^statewide$/iu.test(office) && district !== null) {
    office = 'Statewide';
    district = canonicalStatewideDistrict(district) ?? district;
  }

  // Extract municipality from district for municipal roles (e.g. nested officeDescription:
  // "Mayoral" / "City Councilor", districtDescription: "Boston" or "District 4, Boston").
  if (
    municipality === null &&
    district !== null &&
    MA_MUNICIPAL_OFFICE_RE.test(office) &&
    !isMaStateOrFederalOffice(office, null) &&
    !/\bcounty\b/iu.test(district)
  ) {
    if (district.includes(',')) {
      const parts = district
        .split(',')
        .map((part) => clean(part))
        .filter((part) => part !== '');
      const last = parts[parts.length - 1] ?? '';
      const first = parts[0] ?? '';
      if (parts.length >= 2 && !SEAT_OR_DISTRICT_PART_RE.test(last)) {
        municipality = cleanPlaceName(last) || null;
        district = parts.slice(0, -1).join(', ') || null;
      } else if (parts.length >= 2 && !SEAT_OR_DISTRICT_PART_RE.test(first)) {
        municipality = cleanPlaceName(first) || null;
        district = parts.slice(1).join(', ') || null;
      }
    } else if (!SEAT_OR_DISTRICT_PART_RE.test(district)) {
      municipality = cleanPlaceName(district) || null;
      district = null;
    }
  }

  return { office, district, districtCode: nestedCode, municipality };
}

function mapMaParty(raw: string | null): string | null {
  if (raw === null) return null;
  const key = raw.trim().toLowerCase();
  return Object.hasOwn(PARTY_MAP, key) ? (PARTY_MAP[key] ?? null) : null;
}

function localOfficeTypeOf(normOffice: string): string | null {
  if (/\bmayor(?:al)?\b/iu.test(normOffice)) return 'mayor';
  if (/\b(?:city|town)\s+council|councilor|councillor|alderman\b/iu.test(normOffice)) {
    return 'city-council';
  }
  if (/\bschool\s+(?:committee|board)\b/iu.test(normOffice)) return 'school-board';
  if (/\bselect\s*board|selectm[ae]n|board\s+of\s+selectmen\b/iu.test(normOffice)) {
    return 'township-board';
  }
  return null;
}

/**
 * True when a record is a generic (seat-unspecified) municipal council registration in a
 * split-body city (`Boston`, `Worcester`, `Somerville`, `Lowell`) that must be held for local
 * nomination papers instead of fanning out across wards.
 */
export function isSplitBodyMunicipalCouncilHeld(
  record: Pick<MaOcpfCandidateRecord, 'office' | 'district' | 'municipality'>,
): boolean {
  if (record.municipality === null) return false;
  const normMuni = normaliseMunicipalityKey(record.municipality);
  if (!MA_SPLIT_BODY_COUNCIL_CITIES.has(normMuni)) return false;
  const normOffice = normaliseOfficeText(record.office);
  if (localOfficeTypeOf(normOffice) !== 'city-council') return false;
  const hasExplicitSeat =
    (record.district !== null && clean(record.district) !== '') ||
    /\b(?:at\s*large|district\s+\w+|ward\s+\w+)\b/iu.test(normOffice);
  return !hasExplicitSeat;
}

function matchingMunicipalityJurisdictionKeys(
  municipality: string,
  parse: ParseContext,
): ReadonlySet<string> {
  const normMuni = normaliseMunicipalityKey(municipality);
  return new Set(
    parse.jurisdictions
      .filter((j) => normaliseMunicipalityKey(j.name) === normMuni)
      .map((j) => j.key),
  );
}

function normaliseOfficeForMaOcpfResolve(office: string): string {
  const norm = normaliseOfficeText(office);
  if (
    norm === 'state senate' ||
    norm === 'state senator' ||
    norm === 'senator' ||
    norm === 'senate'
  ) {
    return 'Senate';
  }
  if (
    norm === 'state house' ||
    norm === 'state representative' ||
    norm === 'representative' ||
    norm === 'house'
  ) {
    return 'House';
  }
  if (
    norm === 'governor s council' ||
    norm === 'governor s councillor' ||
    norm === 'governors council'
  ) {
    return "Governor's Council";
  }
  if (norm === 'statewide') return 'Statewide';
  return office;
}

/** Resolves a Massachusetts OCPF candidate record to a single `ParseContext` office slug, or null. */
export function resolveMaOcpfCandidateOffice(
  record: Pick<MaOcpfCandidateRecord, 'office' | 'district' | 'districtCode' | 'municipality'>,
  parse: ParseContext,
): string | null {
  const resolvedOfficeName = normaliseOfficeForMaOcpfResolve(record.office);
  const statewideAlias = canonicalStatewideDistrict(record.office);
  const lookupOffice = statewideAlias !== null ? 'Statewide' : resolvedOfficeName;
  const lookupDistrict = statewideAlias !== null ? statewideAlias : (record.district ?? '');
  const lookupCode = record.districtCode ?? '';

  const direct = resolveMaOcpfOffice(
    `${lookupOffice}|${lookupDistrict}|${lookupCode}`,
    parse.offices,
  );
  if (direct !== null) return direct;

  // Hold split-body municipal council codes (Boston, Worcester, Somerville, Lowell) for local
  // nomination papers instead of matching a single ward or fanning out across wards.
  if (isSplitBodyMunicipalCouncilHeld(record)) {
    return null;
  }

  // Also resolve local/municipal offices when municipality is present.
  const normOffice = normaliseOfficeText(record.office);
  const active = parse.offices.filter((o) => !o.placeholder);

  if (record.municipality !== null) {
    const jurKeys = matchingMunicipalityJurisdictionKeys(record.municipality, parse);
    if (jurKeys.size > 0) {
      const localType = localOfficeTypeOf(normOffice);
      if (localType !== null) {
        const matches = active.filter(
          (o) => o.officeTypeId === localType && jurKeys.has(o.jurisdictionKey),
        );
        if (matches.length === 1) return matches[0]?.slug ?? null;
        if (matches.length > 1) {
          const districtHint =
            record.district !== null
              ? normaliseOfficeText(record.district)
              : /\bat[\s-]large\b/iu.test(normOffice)
                ? 'at large'
                : null;
          if (districtHint !== null) {
            const districtNameByKey = new Map(
              parse.districts.map((d) => [d.key, normaliseOfficeText(d.name)]),
            );
            const narrowed = matches.filter((o) => {
              const titleNorm = normaliseOfficeText(o.title);
              const distNorm = districtNameByKey.get(o.districtKey) ?? '';
              return titleNorm.includes(districtHint) || distNorm.includes(districtHint);
            });
            if (narrowed.length === 1) return narrowed[0]?.slug ?? null;
          }
        }
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------------------------
// Role-matched tag filtering & campaign episode helpers (CR-92)

type OfficeRoleCategory =
  | 'governor'
  | 'lieutenant_governor'
  | 'attorney_general'
  | 'secretary'
  | 'treasurer'
  | 'auditor'
  | 'governors_council'
  | 'senate'
  | 'house'
  | 'mayor'
  | 'city_council'
  | 'school_committee'
  | 'select_board'
  | 'county'
  | 'other';

function roleCategoryOf(office: string, district: string | null): OfficeRoleCategory {
  const combined = normaliseOfficeText(
    office === 'Statewide' && district !== null ? district : office,
  );
  if (/\bgovernor\s*s?\s+councill?o?r?\b/u.test(combined)) return 'governors_council';
  if (/\blieutenant\s+governor|\blt\s+governor\b/u.test(combined)) return 'lieutenant_governor';
  if (/\bgovernor\b/u.test(combined)) return 'governor';
  if (/\battorney\s+general\b/u.test(combined)) return 'attorney_general';
  if (/\bsecretary\b/u.test(combined)) return 'secretary';
  if (/\btreasurer\b/u.test(combined)) return 'treasurer';
  if (/\bauditor\b/u.test(combined)) return 'auditor';
  if (/\bsenate|\bsenator\b/u.test(combined)) return 'senate';
  if (/\bhouse|\brepresentative\b/u.test(combined)) return 'house';
  if (/\bmayor(?:al)?\b/u.test(combined)) return 'mayor';
  if (/\b(?:city|town)\s+council|councill?or|alderman\b/u.test(combined)) return 'city_council';
  if (/\bschool\s+(?:committee|board)\b/u.test(combined)) return 'school_committee';
  if (/\bselect\s*board|selectm[ae]n\b/u.test(combined)) return 'select_board';
  if (/\bsheriff|district\s+attorney|register\s+of|county\b/u.test(combined)) return 'county';
  return 'other';
}

function tagMentionedRole(tagText: string): OfficeRoleCategory | null {
  const norm = normaliseOfficeText(tagText);
  if (/\bgovernor\s*s?\s+councill?o?r?\b/u.test(norm)) return 'governors_council';
  if (/\blieutenant\s+governor|\blt\s+governor\b/u.test(norm)) return 'lieutenant_governor';
  if (/\bgovernor\b/u.test(norm)) return 'governor';
  if (/\battorney\s+general\b/u.test(norm)) return 'attorney_general';
  if (/\bsecretary\b/u.test(norm)) return 'secretary';
  if (/\btreasurer\b/u.test(norm)) return 'treasurer';
  if (/\bauditor\b/u.test(norm)) return 'auditor';
  if (/\bsenate|\bsenator\b/u.test(norm)) return 'senate';
  if (/\bhouse|\brepresentative\b/u.test(norm)) return 'house';
  if (/\bmayor(?:al)?\b/u.test(norm)) return 'mayor';
  if (/\b(?:city|town)\s+council|councill?or|alderman\b/u.test(norm)) return 'city_council';
  if (/\bschool\s+(?:committee|board)\b/u.test(norm)) return 'school_committee';
  if (/\bselect\s*board|selectm[ae]n\b/u.test(norm)) return 'select_board';
  if (/\bsheriff|district\s+attorney|register\s+of|county\b/u.test(norm)) return 'county';
  return null;
}

/**
 * Projects and filters public OCPF campaign tags so ONLY tags matching the current office role
 * (and never an old office's ballot tag after a purpose change) are retained.
 */
export function filterRoleMatchedMaTags(
  rawTags: unknown,
  current: {
    readonly office: string;
    readonly district: string | null;
    readonly districtCode?: string | null;
    readonly municipality?: string | null;
  },
  options?: {
    readonly changedOn?: string | null;
    readonly priorOffices?: readonly {
      readonly office: string;
      readonly district: string | null;
      readonly districtCode?: string | null;
    }[];
  },
): string[] {
  if (!Array.isArray(rawTags)) return [];
  const currentRole = roleCategoryOf(current.office, current.district);
  const currentCode = clean(current.districtCode);
  const priorRoles = new Set(
    (options?.priorOffices ?? []).map((p) => roleCategoryOf(p.office, p.district)),
  );
  const priorCodes = new Set(
    (options?.priorOffices ?? []).map((p) => clean(p.districtCode)).filter((c) => c !== ''),
  );
  const changeDate = options?.changedOn ?? null;

  const out: string[] = [];
  const seen = new Set<string>();

  for (const entry of rawTags) {
    let tagLabel = '';
    let tagOffice = '';
    let tagCode = '';
    let tagDate: string | null = null;

    if (typeof entry === 'string') {
      tagLabel = clean(entry);
    } else {
      const obj = asRecord(entry);
      if (obj === null) continue;
      tagLabel = pickJsonString(obj, ['tag', 'tagName', 'name', 'description', 'label', 'title']);
      tagOffice = pickJsonString(obj, ['officeDescription', 'office', 'officeSought']);
      tagCode = pickJsonString(obj, ['districtCode']);
      tagDate = parseMaRegistrationDate(
        pickJsonString(obj, ['taggedOn', 'date', 'createdDate', 'effectiveDate']),
      );
    }

    if (tagLabel === '' || looksPersonal(tagLabel)) continue;

    // Drop tags explicitly bound to a different district code or prior office code.
    if (tagCode !== '' && currentCode !== '' && tagCode !== currentCode) continue;
    if (tagCode !== '' && priorCodes.has(tagCode) && tagCode !== currentCode) continue;

    // Drop tags mentioning a different office role (never transfer old office's ballot tag).
    const explicitRole =
      tagOffice !== '' ? roleCategoryOf(tagOffice, null) : tagMentionedRole(tagLabel);
    if (explicitRole !== null && explicitRole !== currentRole) continue;

    // After a purpose change, drop generic/unscoped ballot tags dated strictly before the change
    // (or carrying a cycle year already completed before the purpose change) so an old office's
    // ballot tag is never transferred to the new office.
    if (changeDate !== null) {
      if (tagDate !== null && tagDate < changeDate) continue;
      const tagYearMatch = YEAR_RE.exec(tagLabel);
      if (tagYearMatch !== null) {
        const tagYear = Number(tagYearMatch[1]);
        const changeYear = Number(changeDate.slice(0, 4));
        if (tagYear < changeYear) continue;
        if (tagYear === changeYear && changeDate > novemberElectionDay(tagYear)) continue;
      }
      // If the committee changed from another role and the tag is a generic "Ballot" tag with no
      // explicit current-role cue and no post-change date, refuse to transfer it blindly.
      if (
        explicitRole === null &&
        priorRoles.size > 0 &&
        /\bballot\b/iu.test(tagLabel) &&
        tagDate === null
      ) {
        continue;
      }
    }

    if (!seen.has(tagLabel)) {
      seen.add(tagLabel);
      out.push(tagLabel);
    }
  }

  return out.sort(byteOrder);
}

function electionYearFromTags(tags: readonly string[]): number | null {
  for (const tag of tags) {
    const match = YEAR_RE.exec(tag);
    if (match !== null) {
      const year = Number(match[1]);
      if (year >= 2000 && year <= 2099) return year;
    }
  }
  return null;
}

export function maOcpfEpisodeKey(rec: {
  readonly cpfId: string;
  readonly office: string;
  readonly district: string | null;
  readonly districtCode?: string | null;
  readonly municipality: string | null;
  readonly officeChangedOn?: string | null;
  readonly registeredOn?: string | null;
}): string {
  return [
    rec.cpfId,
    normaliseOfficeText(rec.office),
    clean(rec.districtCode) || normaliseOfficeText(rec.district ?? ''),
    normaliseMunicipalityKey(rec.municipality ?? ''),
    rec.officeChangedOn ?? rec.registeredOn ?? '',
  ].join('|');
}

function officeEndpointSignature(input: {
  readonly office: string;
  readonly district: string | null;
  readonly districtCode?: string | null;
  readonly municipality: string | null;
}): string {
  const code = clean(input.districtCode);
  if (code !== '') return `code:${code}`;
  const normOffice = normaliseOfficeText(normaliseOfficeForMaOcpfResolve(input.office));
  const normDist = normaliseOfficeText(
    normOffice === 'governor s council'
      ? (maOcpfGovernorsCouncilDistrict(input.district ?? '') ?? input.district ?? '')
      : (input.district ?? ''),
  );
  const normMuni = normaliseMunicipalityKey(input.municipality ?? '');
  return `${normOffice}|${normDist}|${normMuni}`;
}

/**
 * Projects ONLY public fields from a `/filer/{cpfId}` JSON payload. Strips all private address,
 * phone, email, treasurer, chair, bank, vendor, and account fields immediately.
 */
export function projectMaOcpfFilerDetail(
  raw: unknown,
  fallbackCpfId?: string,
): MaOcpfFilerDetail | null {
  const obj = asRecord(raw);
  if (obj === null) return null;

  const cpfId = pickJsonString(obj, ['cpfId', 'filerCpfId', 'id']) || clean(fallbackCpfId);
  if (cpfId === '') return null;

  const first = pickJsonString(obj, ['firstName', 'candidateFirstName', 'ocpfCandidateFirstName']);
  const last = pickJsonString(obj, ['lastName', 'candidateLastName', 'ocpfCandidateLastName']);
  const candidateName =
    first !== '' && last !== ''
      ? `${first} ${last}`
      : pickJsonString(obj, [
          'fullName',
          'candidateName',
          'fullNameReverse',
          'ocpfFullName',
          'filerName',
          'name',
        ]);
  if (candidateName === '' || looksPersonal(candidateName)) return null;

  const nestedRaw = asRecord(obj['officeSought']);
  const nested: MaOcpfNestedOfficeSought | null =
    nestedRaw === null
      ? null
      : {
          officeDescription: pickJsonString(nestedRaw, [
            'officeDescription',
            'office',
            'description',
          ]),
          districtDescription: pickJsonString(nestedRaw, [
            'districtDescription',
            'district',
            'districtName',
          ]),
          districtCode: pickJsonString(nestedRaw, ['districtCode', 'code']),
        };

  const rawOffice = pickJsonString(obj, [
    'officeSoughtDescription',
    'officeDescription',
    'officeSought',
    'ocpfOffice',
    'office',
  ]);
  const rawDistrict =
    pickJsonString(obj, ['districtDescription', 'districtName', 'ocpfDistrict', 'district']) ||
    null;
  const rawMunicipality =
    pickJsonString(obj, ['municipality', 'cityTown', 'cityOrTown', 'jurisdiction']) || null;
  const split = splitMaOfficeAndMunicipality(rawOffice, rawDistrict, rawMunicipality, nested);
  if (split.office === '') return null;

  const organizationDate = parseMaRegistrationDate(
    pickJsonString(obj, ['organizationDate', 'registrationDate', 'dateOrganized', 'organizedDate']),
  );
  const closedDate = parseMaRegistrationDate(
    pickJsonString(obj, ['closedDate', 'dateClosed', 'dissolutionDate', 'terminatedDate']),
  );
  const statusStr = pickJsonString(obj, ['status', 'committeeStatus', 'filerStatus']).toLowerCase();
  const explicitActive = pickJsonBool(obj, ['isActive', 'active']);
  const isActive =
    explicitActive !== undefined
      ? explicitActive
      : closedDate === null &&
        !statusStr.includes('closed') &&
        !statusStr.includes('dissolved') &&
        !statusStr.includes('terminated');

  const party = pickJsonString(obj, ['party', 'partyAffiliation']) || null;
  const tags = filterRoleMatchedMaTags(obj['tags'] ?? obj['campaignTags'], {
    office: split.office,
    district: split.district,
    districtCode: split.districtCode,
    municipality: split.municipality,
  });

  return {
    cpfId,
    candidateName,
    organizationDate,
    isActive,
    closedDate,
    office: split.office,
    district: split.district,
    districtCode: split.districtCode,
    municipality: split.municipality,
    party,
    tags,
    sourceUrl: maOcpfFilerDetailUrl(cpfId),
  };
}

function parsePurposeOfficeSide(
  obj: Readonly<Record<string, unknown>>,
  nestedKey: string,
  officeKeys: readonly string[],
  districtKeys: readonly string[],
  codeKeys: readonly string[],
  muniKeys: readonly string[],
): {
  readonly office: string;
  readonly district: string | null;
  readonly districtCode: string | null;
  readonly municipality: string | null;
} {
  const nestedRaw = asRecord(obj[nestedKey]);
  const nested: MaOcpfNestedOfficeSought | null =
    nestedRaw === null
      ? null
      : {
          officeDescription: pickJsonString(nestedRaw, [
            'officeDescription',
            'office',
            'description',
          ]),
          districtDescription: pickJsonString(nestedRaw, [
            'districtDescription',
            'district',
            'districtName',
          ]),
          districtCode: pickJsonString(nestedRaw, ['districtCode', 'code']),
        };
  const rawOffice = pickJsonString(obj, officeKeys);
  const rawDistrict = pickJsonString(obj, districtKeys) || null;
  const rawCode = pickJsonString(obj, codeKeys) || null;
  const rawMuni = pickJsonString(obj, muniKeys) || null;
  const split = splitMaOfficeAndMunicipality(rawOffice, rawDistrict, rawMuni, nested);
  return {
    ...split,
    districtCode: split.districtCode ?? rawCode,
  };
}

/** Parses raw `/filers/changesOfPurpose` JSON into normalized transition events. */
export function parseMaOcpfPurposeChanges(bodyText: string): MaOcpfPurposeChangeEvent[] {
  const trimmed = bodyText.trim();
  if (trimmed === '') return [];
  if (trimmed.startsWith('<')) {
    throw new FilingFormatError('expected MA OCPF changesOfPurpose JSON, received HTML');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new FilingFormatError('MA OCPF changesOfPurpose response is not valid JSON');
  }
  const items = Array.isArray(parsed)
    ? parsed
    : asRecord(parsed) !== null &&
        Array.isArray(
          (parsed as { items?: unknown; data?: unknown }).items ??
            (parsed as { data?: unknown }).data,
        )
      ? ((parsed as { items?: unknown[]; data?: unknown[] }).items ??
        (parsed as { data?: unknown[] }).data ??
        [])
      : null;
  if (items === null) {
    throw new FilingFormatError('MA OCPF changesOfPurpose JSON has no array');
  }

  const out: MaOcpfPurposeChangeEvent[] = [];
  for (const item of items) {
    const obj = asRecord(item);
    if (obj === null) continue;
    const cpfId = pickJsonString(obj, ['cpfId', 'filerCpfId', 'id']);
    if (cpfId === '') continue;

    const first = pickJsonString(obj, ['firstName', 'candidateFirstName']);
    const last = pickJsonString(obj, ['lastName', 'candidateLastName']);
    const candidateName =
      first !== '' && last !== ''
        ? `${first} ${last}`
        : pickJsonString(obj, ['fullName', 'candidateName', 'fullNameReverse', 'name']) || null;
    const changeDate = parseMaRegistrationDate(
      pickJsonString(obj, [
        'changeDate',
        'dateOfChange',
        'effectiveDate',
        'filedDate',
        'filingDate',
        'date',
      ]),
    );

    const prev = parsePurposeOfficeSide(
      obj,
      'previousOfficeSought',
      ['previousOffice', 'oldOffice', 'fromOffice', 'priorOffice', 'previousOfficeDescription'],
      ['previousDistrict', 'oldDistrict', 'fromDistrict', 'previousDistrictDescription'],
      ['previousDistrictCode', 'oldDistrictCode', 'fromDistrictCode'],
      ['previousMunicipality', 'oldMunicipality'],
    );
    const next = parsePurposeOfficeSide(
      obj,
      'newOfficeSought',
      ['newOffice', 'toOffice', 'currentOffice', 'newOfficeDescription', 'officeSoughtDescription'],
      ['newDistrict', 'toDistrict', 'currentDistrict', 'newDistrictDescription'],
      ['newDistrictCode', 'toDistrictCode', 'currentDistrictCode', 'districtCode'],
      ['newMunicipality', 'toMunicipality', 'municipality'],
    );
    if (next.office === '') continue;

    out.push({
      cpfId,
      candidateName,
      changeDate,
      previousOffice: prev.office,
      previousDistrict: prev.district,
      previousDistrictCode: prev.districtCode,
      previousMunicipality: prev.municipality,
      newOffice: next.office,
      newDistrict: next.district,
      newDistrictCode: next.districtCode,
      newMunicipality: next.municipality,
    });
  }
  return out;
}

/**
 * Resolves a committee's (potentially same-day multi-hop) change-of-purpose chain by linking
 * `previousOffice -> newOffice` endpoints anchored at the authoritative current office from
 * `/filer/{cpfId}` — NEVER relying on JSON array position and NEVER emitting intermediate races.
 *
 * Returns the latest change date on the current-office relation (without backdating) and all prior
 * offices traversed so old-office ballot tags are never transferred to the new office.
 */
export function resolveMaOcpfPurposeChain(
  events: readonly MaOcpfPurposeChangeEvent[],
  currentDetail: MaOcpfFilerDetail,
): {
  readonly latestChangeDate: string | null;
  readonly priorOffices: readonly {
    readonly office: string;
    readonly district: string | null;
    readonly districtCode: string | null;
  }[];
} {
  const currentSig = officeEndpointSignature({
    office: currentDetail.office,
    district: currentDetail.district,
    districtCode: currentDetail.districtCode,
    municipality: currentDetail.municipality,
  });

  // Find all events whose destination matches the authoritative current office.
  const incomingToCurrent = events.filter(
    (ev) =>
      officeEndpointSignature({
        office: ev.newOffice,
        district: ev.newDistrict,
        districtCode: ev.newDistrictCode,
        municipality: ev.newMunicipality,
      }) === currentSig,
  );

  // Use the latest change date among transitions arriving at the current office (never backdate).
  let latestChangeDate: string | null = null;
  for (const ev of incomingToCurrent) {
    if (ev.changeDate !== null && (latestChangeDate === null || ev.changeDate > latestChangeDate)) {
      latestChangeDate = ev.changeDate;
    }
  }
  if (latestChangeDate === null) {
    // Fallback if endpoint spelling differed slightly: use the chronologically latest event date.
    for (const ev of events) {
      if (
        ev.changeDate !== null &&
        (latestChangeDate === null || ev.changeDate > latestChangeDate)
      ) {
        latestChangeDate = ev.changeDate;
      }
    }
  }

  // Walk backwards through linked endpoints (`previous -> new`) from `currentSig` to collect every
  // prior and intermediate office traversed, independent of JSON array order.
  const visitedSigs = new Set<string>([currentSig]);
  const frontier: string[] = [currentSig];
  const priorOffices: {
    readonly office: string;
    readonly district: string | null;
    readonly districtCode: string | null;
  }[] = [];

  while (frontier.length > 0) {
    const targetSig = frontier.pop();
    if (targetSig === undefined) break;
    for (const ev of events) {
      const toSig = officeEndpointSignature({
        office: ev.newOffice,
        district: ev.newDistrict,
        districtCode: ev.newDistrictCode,
        municipality: ev.newMunicipality,
      });
      if (toSig !== targetSig) continue;
      if (ev.previousOffice === '') continue;
      const fromSig = officeEndpointSignature({
        office: ev.previousOffice,
        district: ev.previousDistrict,
        districtCode: ev.previousDistrictCode,
        municipality: ev.previousMunicipality,
      });
      if (!visitedSigs.has(fromSig)) {
        visitedSigs.add(fromSig);
        frontier.push(fromSig);
        priorOffices.push({
          office: ev.previousOffice,
          district: ev.previousDistrict,
          districtCode: ev.previousDistrictCode,
        });
      }
    }
  }

  return { latestChangeDate, priorOffices };
}

// ---------------------------------------------------------------------------------------------
// Extraction from JSON / CSV / TSV payloads (preserves nested fields, closed committees, no
// fabricated state election years)

function buildCandidateRecordFromFields(input: {
  readonly cpfId: string;
  readonly candidateName: string;
  readonly office: string;
  readonly district: string | null;
  readonly districtCode: string | null;
  readonly municipality: string | null;
  readonly party: string | null;
  readonly explicitYearRaw: string;
  readonly registeredOn: string | null;
  readonly officeChangedOn: string | null;
  readonly isActive: boolean;
  readonly closedDate: string | null;
  readonly tags: readonly string[];
  readonly minYear: number;
  readonly sourceUrl: string;
}): MaOcpfCandidateRecord | null {
  const {
    cpfId,
    candidateName,
    office,
    district,
    districtCode,
    municipality,
    party,
    explicitYearRaw,
    registeredOn,
    officeChangedOn,
    isActive,
    closedDate,
    tags,
    minYear,
    sourceUrl,
  } = input;

  if (office === '' || candidateName === '' || looksPersonal(candidateName)) return null;

  const explicitYearMatch = YEAR_RE.exec(explicitYearRaw);
  const tagYear = electionYearFromTags(tags);
  let electionYear: number | null;

  if (explicitYearMatch !== null) {
    const parsedYear = Number(explicitYearMatch[1]);
    electionYear =
      parsedYear % 2 === 0
        ? parsedYear
        : isMaStateOrFederalOffice(office, municipality)
          ? parsedYear + 1
          : parsedYear;
    // Retain closed/historical records even when their election year is older than minYear.
    if (isActive && closedDate === null && electionYear < minYear) {
      return null;
    }
  } else if (tagYear !== null) {
    electionYear = tagYear;
  } else if (!isMaStateOrFederalOffice(office, municipality)) {
    // Municipal offices with a verified statutory calendar (odd-year Nov cities / confirmed towns).
    const anchor = officeChangedOn ?? registeredOn;
    const nextCityDate = anchor !== null ? nextMaMunicipalElectionDate(municipality, anchor) : null;
    electionYear = nextCityDate !== null ? Number(nextCityDate.slice(0, 4)) : null;
  } else {
    // Untagged state rows NEVER get a fabricated 2028 date via nextEvenYearNovemberDate.
    electionYear = null;
  }

  const episodeKey = maOcpfEpisodeKey({
    cpfId,
    office,
    district,
    districtCode,
    municipality,
    officeChangedOn,
    registeredOn,
  });

  return {
    cpfId,
    candidateName,
    office,
    district,
    ...(districtCode !== null ? { districtCode } : {}),
    municipality,
    party,
    electionYear,
    registeredOn,
    ...(officeChangedOn !== null ? { officeChangedOn } : {}),
    isActive,
    closedDate,
    ...(tags.length > 0 ? { tags } : {}),
    episodeKey,
    sourceUrl,
  };
}

function normaliseFlatRows(
  rawRows: readonly Record<string, string>[],
  minYear: number,
  sourceUrl: string,
): MaOcpfCandidateRecord[] {
  const byKey = new Map<string, MaOcpfCandidateRecord>();

  for (const raw of rawRows) {
    const status = pickCell(raw, ['status', 'committee_status', 'filer_status']).toLowerCase();
    const closedDate = parseMaRegistrationDate(
      pickCell(raw, ['closed_date', 'date_closed', 'dissolution_date', 'terminated_date']),
    );
    const isActive =
      closedDate === null &&
      !status.includes('dissolved') &&
      !status.includes('terminated') &&
      !status.includes('closed');

    const rawOffice = pickCell(raw, [
      'ocpf_office',
      'office_sought_description',
      'office_description',
      'office_sought',
      'office_type',
      'office',
    ]);
    if (rawOffice === '') continue;

    const first = pickCell(raw, [
      'ocpf_candidate_first_name',
      'candidate_first_name',
      'first_name',
    ]);
    const last = pickCell(raw, ['ocpf_candidate_last_name', 'candidate_last_name', 'last_name']);
    const candidateName =
      first !== '' && last !== ''
        ? `${first} ${last}`
        : pickCell(raw, [
            'ocpf_full_name',
            'candidate_name',
            'full_name',
            'full_name_reverse',
            'filer_name',
            'name',
          ]);
    if (candidateName === '' || looksPersonal(candidateName)) continue;

    const cpfId =
      pickCell(raw, ['cpf_id', 'filer_cpf_id', 'filer_id', 'candidate_id', 'id']) ||
      `MA-${candidateName.toLowerCase()}`;
    const rawDistrict =
      pickCell(raw, [
        'ocpf_district',
        'district_description',
        'district_name',
        'district_sought',
        'district',
      ]) || null;
    const rawCode = pickCell(raw, ['ocpf_district_code', 'district_code']) || null;
    const rawMunicipality =
      pickCell(raw, ['municipality', 'city_town', 'city_or_town', 'jurisdiction']) || null;
    const split = splitMaOfficeAndMunicipality(rawOffice, rawDistrict, rawMunicipality);
    const districtCode = split.districtCode ?? rawCode;

    const party = pickCell(raw, ['party', 'party_affiliation']) || null;
    const registeredOn = parseMaRegistrationDate(
      pickCell(raw, [
        'organization_date',
        'registration_date',
        'filing_date',
        'date_organized',
        'organized_date',
      ]),
    );
    const explicitYearRaw = pickCell(raw, [
      'election_year',
      'report_year',
      'election_cycle',
      'year',
    ]);

    const rec = buildCandidateRecordFromFields({
      cpfId,
      candidateName,
      office: split.office,
      district: split.district,
      districtCode,
      municipality: split.municipality,
      party,
      explicitYearRaw,
      registeredOn,
      officeChangedOn: null,
      isActive,
      closedDate,
      tags: [],
      minYear,
      sourceUrl,
    });
    if (rec === null) continue;

    const key = rec.episodeKey ?? `${rec.cpfId}|${rec.office.toUpperCase()}`;
    if (!byKey.has(key)) {
      byKey.set(key, rec);
    }
  }

  return sortCandidateRecords([...byKey.values()]);
}

function normaliseJsonObjects(
  items: readonly unknown[],
  minYear: number,
  sourceUrl: string,
): MaOcpfCandidateRecord[] {
  const byKey = new Map<string, MaOcpfCandidateRecord>();

  for (const item of items) {
    const obj = asRecord(item);
    if (obj === null) continue;

    const status = pickJsonString(obj, ['status', 'committeeStatus', 'filerStatus']).toLowerCase();
    const closedDate = parseMaRegistrationDate(
      pickJsonString(obj, ['closedDate', 'dateClosed', 'dissolutionDate', 'terminatedDate']),
    );
    const explicitActive = pickJsonBool(obj, ['isActive', 'active']);
    const isActive =
      explicitActive !== undefined
        ? explicitActive
        : closedDate === null &&
          !status.includes('dissolved') &&
          !status.includes('terminated') &&
          !status.includes('closed');

    // Preserve nested `officeSought.{officeDescription, districtDescription, districtCode}`.
    const nestedRaw = asRecord(obj['officeSought']);
    const nested: MaOcpfNestedOfficeSought | null =
      nestedRaw === null
        ? null
        : {
            officeDescription: pickJsonString(nestedRaw, [
              'officeDescription',
              'office',
              'description',
            ]),
            districtDescription: pickJsonString(nestedRaw, [
              'districtDescription',
              'district',
              'districtName',
            ]),
            districtCode: pickJsonString(nestedRaw, ['districtCode', 'code']),
          };

    const rawOffice = pickJsonString(obj, [
      'ocpfOffice',
      'officeSoughtDescription',
      'officeDescription',
      'officeSought',
      'officeType',
      'office',
    ]);
    const rawDistrict =
      pickJsonString(obj, [
        'ocpfDistrict',
        'districtDescription',
        'districtName',
        'districtSought',
        'district',
      ]) || null;
    const rawCode = pickJsonString(obj, ['ocpfDistrictCode', 'districtCode']) || null;
    const rawMunicipality =
      pickJsonString(obj, ['municipality', 'cityTown', 'cityOrTown', 'jurisdiction']) || null;

    const split = splitMaOfficeAndMunicipality(rawOffice, rawDistrict, rawMunicipality, nested);
    const districtCode = split.districtCode ?? rawCode;
    if (split.office === '') continue;

    const first = pickJsonString(obj, [
      'ocpfCandidateFirstName',
      'candidateFirstName',
      'firstName',
    ]);
    const last = pickJsonString(obj, ['ocpfCandidateLastName', 'candidateLastName', 'lastName']);
    const candidateName =
      first !== '' && last !== ''
        ? `${first} ${last}`
        : pickJsonString(obj, [
            'ocpfFullName',
            'candidateName',
            'fullName',
            'fullNameReverse',
            'filerName',
            'name',
          ]);
    if (candidateName === '' || looksPersonal(candidateName)) continue;

    const cpfId =
      pickJsonString(obj, ['cpfId', 'filerCpfId', 'filerId', 'candidateId', 'id']) ||
      `MA-${candidateName.toLowerCase()}`;
    const party = pickJsonString(obj, ['party', 'partyAffiliation']) || null;
    const registeredOn = parseMaRegistrationDate(
      pickJsonString(obj, [
        'organizationDate',
        'registrationDate',
        'filingDate',
        'dateOrganized',
        'organizedDate',
      ]),
    );
    const explicitYearRaw = pickJsonString(obj, [
      'electionYear',
      'reportYear',
      'electionCycle',
      'year',
    ]);
    const tags = filterRoleMatchedMaTags(obj['tags'] ?? obj['campaignTags'], {
      office: split.office,
      district: split.district,
      districtCode,
      municipality: split.municipality,
    });

    const rec = buildCandidateRecordFromFields({
      cpfId,
      candidateName,
      office: split.office,
      district: split.district,
      districtCode,
      municipality: split.municipality,
      party,
      explicitYearRaw,
      registeredOn,
      officeChangedOn: null,
      isActive,
      closedDate,
      tags,
      minYear,
      sourceUrl,
    });
    if (rec === null) continue;

    const key = rec.episodeKey ?? `${rec.cpfId}|${rec.office.toUpperCase()}`;
    if (!byKey.has(key)) {
      byKey.set(key, rec);
    }
  }

  return sortCandidateRecords([...byKey.values()]);
}

function sortCandidateRecords(records: MaOcpfCandidateRecord[]): MaOcpfCandidateRecord[] {
  return records.sort(
    (a, b) =>
      (a.electionYear ?? Number.MAX_SAFE_INTEGER) - (b.electionYear ?? Number.MAX_SAFE_INTEGER) ||
      byteOrder(a.cpfId, b.cpfId) ||
      byteOrder(a.episodeKey ?? '', b.episodeKey ?? '') ||
      byteOrder(a.candidateName, b.candidateName),
  );
}

/**
 * Extracts contact-free candidate registrations from Massachusetts OCPF public JSON, CSV, or TSV
 * (`reports.txt`) payloads strictly in memory, preserving nested `officeSought.*`, `isActive`,
 * `closedDate`, and role-matched `tags`, while stripping all address/phone/email/bank columns.
 */
export function extractMaOcpfCandidates(
  bodyText: string,
  minYear: number,
  sourceUrl: string = MA_OCPF_ACTIVE_LISTINGS_URL,
): MaOcpfCandidateRecord[] {
  const trimmed = bodyText.trim();
  if (trimmed === '') {
    throw new FilingFormatError('empty MA OCPF candidate feed');
  }
  if (trimmed.startsWith('<')) {
    throw new FilingFormatError('expected MA OCPF JSON/CSV/TSV, received HTML');
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new FilingFormatError('MA OCPF JSON feed is not valid JSON');
    }
    const items: unknown[] | null = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' &&
          parsed !== null &&
          Array.isArray(
            (parsed as { items?: unknown; data?: unknown }).items ??
              (parsed as { data?: unknown }).data,
          )
        ? ((parsed as { items?: unknown[]; data?: unknown[] }).items ??
          (parsed as { data?: unknown[] }).data ??
          null)
        : null;
    if (items === null) {
      throw new FilingFormatError('MA OCPF JSON feed has no candidate array');
    }
    return normaliseJsonObjects(items, minYear, sourceUrl);
  }

  const firstLine = trimmed.split(/\r?\n/u, 1)[0] ?? '';
  const delimiter = firstLine.includes('\t') ? '\t' : ',';
  let records: Record<string, string>[];
  try {
    records = parseCsv<Record<string, string>>(bodyText, {
      delimiter,
      columns: (header: string[]) => header.map(normaliseHeader),
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
  } catch {
    throw new FilingFormatError('MA OCPF feed is not valid CSV/TSV');
  }
  return normaliseFlatRows(records, minYear, sourceUrl);
}

// ---------------------------------------------------------------------------------------------
// Snapshot parsing into allow-listed ParsedFiling rows

function findContextElectionDate(
  record: MaOcpfCandidateRecord,
  officeHint: string | null,
  parse: ParseContext,
  afterIso: string,
  requiredYear: number | null,
): string | null {
  const yearPrefix = requiredYear !== null ? String(requiredYear) : null;
  const pickEarliest = (slugs: ReadonlySet<string>): string | null => {
    const dates = parse.elections
      .filter(
        (e) =>
          slugs.has(e.officeSlug) &&
          e.kind === 'general' &&
          e.date >= afterIso &&
          (yearPrefix === null || e.date.startsWith(yearPrefix)),
      )
      .map((e) => e.date)
      .sort(byteOrder);
    return dates[0] ?? null;
  };

  if (officeHint !== null) {
    const found = pickEarliest(new Set([officeHint]));
    if (found !== null) return found;
  }
  if (record.municipality !== null) {
    const jurKeys = matchingMunicipalityJurisdictionKeys(record.municipality, parse);
    if (jurKeys.size > 0) {
      const localType = localOfficeTypeOf(normaliseOfficeText(record.office));
      const slugs = new Set(
        parse.offices
          .filter(
            (o) =>
              !o.placeholder &&
              jurKeys.has(o.jurisdictionKey) &&
              (localType === null || o.officeTypeId === localType),
          )
          .map((o) => o.slug),
      );
      if (slugs.size > 0) {
        const found = pickEarliest(slugs);
        if (found !== null) return found;
      }
    }
  }
  return null;
}

/** Parses sanitized Massachusetts OCPF candidate records into allow-listed `ParsedFiling` rows. */
export function parseMaOcpfRecords(
  records: readonly MaOcpfCandidateRecord[],
  parse: ParseContext,
): ParseResult {
  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  let errors = 0;
  let withheld = 0;

  for (const rec of records) {
    if (rec.office.trim() === '') {
      withheld += 1;
      continue;
    }
    // Historical/closed committees stay preserved in the snapshot (`isActive: false` / `closedDate`)
    // without emitting an active upcoming candidacy row.
    if (rec.isActive === false || (rec.closedDate !== undefined && rec.closedDate !== null)) {
      withheld += 1;
      continue;
    }

    const officeHint = resolveMaOcpfCandidateOffice(rec, parse);
    const relationDate = rec.officeChangedOn ?? rec.registeredOn;
    const anchor = relationDate !== null && relationDate > parse.today ? relationDate : parse.today;

    let electionDate: string | null = null;
    if (rec.electionYear !== null) {
      const yearStart = `${String(rec.electionYear)}-01-01`;
      const fromContext = findContextElectionDate(
        rec,
        officeHint,
        parse,
        yearStart,
        rec.electionYear,
      );
      const fromCalendar =
        fromContext === null && rec.municipality !== null
          ? nextMaMunicipalElectionDate(rec.municipality, yearStart)
          : null;
      electionDate =
        fromContext ??
        (fromCalendar !== null && fromCalendar.startsWith(String(rec.electionYear))
          ? fromCalendar
          : novemberElectionDay(rec.electionYear));
      if (electionDate < parse.today) {
        withheld += 1;
        continue;
      }
    } else if (!isMaStateOrFederalOffice(rec.office, rec.municipality)) {
      // Municipal offices without explicit electionYear use ONLY verified context or municipal
      // calendar dates — never `nextUpcomingNovemberDate`.
      const fromContext = findContextElectionDate(rec, officeHint, parse, anchor, null);
      const fromCalendar =
        fromContext === null && rec.municipality !== null
          ? nextMaMunicipalElectionDate(rec.municipality, anchor)
          : null;
      electionDate = fromContext ?? fromCalendar;
    } else {
      // Untagged state rows NEVER get a fabricated 2028 election date.
      electionDate = null;
    }

    if (electionDate === null) {
      withheld += 1;
      continue;
    }

    if (rec.party !== null && rec.party !== '') {
      partyLabels.add(rec.party);
    }
    statusLabels.add('committee_registered');

    const nameFormat: 'last_first' | 'first_last' = rec.candidateName.includes(',')
      ? 'last_first'
      : 'first_last';
    const officeText =
      rec.office === 'Statewide' && rec.district !== null
        ? rec.district
        : [
            rec.office.trim(),
            rec.district !== null ? rec.district : null,
            rec.municipality !== null ? rec.municipality : null,
          ]
            .filter((part): part is string => part !== null)
            .join(', ');

    // Use latest change date on the current-office relation without backdating when a purpose
    // change occurred; otherwise use original organization date.
    const filedOn =
      relationDate !== null && IsoDateSchema.safeParse(relationDate).success ? relationDate : null;

    // Emit actual register/detail/purpose URL (never hardcoded Downloads page).
    const sourceUrl =
      typeof rec.sourceUrl === 'string' && rec.sourceUrl.trim() !== ''
        ? rec.sourceUrl.trim()
        : MA_OCPF_ACTIVE_LISTINGS_URL;

    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, nameFormat),
      office_text: officeText,
      district_text: rec.office === 'Statewide' ? null : rec.district,
      jurisdiction_text: rec.municipality,
      party: mapMaParty(rec.party),
      filed_on: filedOn,
      status: 'committee_registered',
      election_date: electionDate,
      source_url: sourceUrl,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const electionKind: ElectionKind = 'general';
    const key = filingKey({
      state: MA_OCPF_FINANCE_STATE,
      source: MA_OCPF_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { row, electionKind, officeHint, facts: [] });
    } else if (JSON.stringify(seen.row) !== JSON.stringify(row)) {
      errors += 1;
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    withheld,
  };
}

/** Parses the sanitized v1 JSON snapshot written by `fetchMaOcpfFinance`. */
export function parseMaOcpfFinance(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('MA OCPF finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('MA OCPF finance snapshot does not match version 1 schema');
  }
  return parseMaOcpfRecords((parsed as SanitizedSnapshot).records, parse);
}

// ---------------------------------------------------------------------------------------------
// Live fetch across OCPF listings/C, changesOfPurpose, and /filer/{cpfId}

function streamError(result: Exclude<StreamResult, { kind: 'streamed' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

async function fetchOcpfText(fetcher: Fetcher, url: string, purpose: string): Promise<string> {
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  const result = await fetcher.stream(
    {
      url,
      class: 'api',
      state: MA_OCPF_FINANCE_STATE,
      purpose,
      maxBytes: MAX_BYTES,
      transientStream: true,
    },
    async (body, meta) => {
      responseMeta = meta;
      if (meta.status !== 200) return 'abort';
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw streamError(result);
  }
  if (result.aborted || (responseMeta as StreamMeta | null)?.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readPreviousRecords(ctx: AdapterContext): Promise<readonly MaOcpfCandidateRecord[]> {
  if (ctx.previous === null) return [];
  const bytes = await ctx.run.bucket.getBytes(ctx.previous.rawKey);
  if (bytes === null) return [];
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as Partial<SanitizedSnapshot>;
    return parsed.version === 1 && Array.isArray(parsed.records)
      ? (parsed.records as readonly MaOcpfCandidateRecord[])
      : [];
  } catch {
    return [];
  }
}

/**
 * Fetches Massachusetts OCPF active candidate listings, change-of-purpose events, and targeted
 * `/filer/{cpfId}` detail profiles strictly in memory:
 *
 * 1. Fetches `listings/C?Category=C&ExcludeClosed=true&MaxCount=5000` (active index) and
 *    `changesOfPurpose`.
 * 2. For every `cpfId` with purpose changes, fetches `/filer/{cpfId}` to resolve same-day
 *    multi-hop chains via linked endpoints + authoritative current office (never array position,
 *    never emitting intermediate races, preserving original `organizationDate`, using latest change
 *    date without backdating, and filtering out old-office ballot tags).
 * 3. For every previously-active `cpfId` absent from the active index, fetches `/filer/{cpfId}` to
 *    record `closedDate` / `isActive: false` without erasing campaign history.
 * 4. Keys records on `cpfId` + campaign episode (`episodeKey`) and emits actual register/detail/
 *    purpose `sourceUrl` values.
 */
export async function fetchMaOcpfFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const minYear = Number(ctx.parse.today.slice(0, 4));
  const previousRecords = await readPreviousRecords(ctx);

  const [listingsText, purposeText] = await Promise.all([
    fetchOcpfText(fetcher, MA_OCPF_ACTIVE_LISTINGS_URL, `listings:${MA_OCPF_FINANCE_SOURCE_ID}`),
    fetchOcpfText(fetcher, MA_OCPF_CHANGES_OF_PURPOSE_URL, `purpose:${MA_OCPF_FINANCE_SOURCE_ID}`),
  ]);

  const activeRecords = extractMaOcpfCandidates(listingsText, minYear, MA_OCPF_ACTIVE_LISTINGS_URL);
  const purposeEvents = parseMaOcpfPurposeChanges(purposeText);

  const activeCpfIds = new Set(activeRecords.map((r) => r.cpfId));
  const purposeByCpfId = new Map<string, MaOcpfPurposeChangeEvent[]>();
  for (const ev of purposeEvents) {
    const list = purposeByCpfId.get(ev.cpfId) ?? [];
    list.push(ev);
    purposeByCpfId.set(ev.cpfId, list);
  }

  // Previously-active committees absent from active listings trigger `/filer/{cpfId}` closure check.
  const absentCpfIds = new Set<string>();
  for (const prev of previousRecords) {
    if (prev.isActive !== false && (prev.closedDate === undefined || prev.closedDate === null)) {
      if (!activeCpfIds.has(prev.cpfId)) {
        absentCpfIds.add(prev.cpfId);
      }
    }
  }

  // Fetch `/filer/{cpfId}` details for purpose-change committees and absent committees.
  const detailTargets = new Set<string>([...purposeByCpfId.keys(), ...absentCpfIds]);
  const detailByCpfId = new Map<
    string,
    { readonly detail: MaOcpfFilerDetail; readonly rawTags: unknown }
  >();
  const parts: string[] = [MA_OCPF_ACTIVE_LISTINGS_URL, MA_OCPF_CHANGES_OF_PURPOSE_URL];

  for (const cpfId of [...detailTargets].sort(byteOrder)) {
    const detailUrl = maOcpfFilerDetailUrl(cpfId);
    const detailText = await fetchOcpfText(
      fetcher,
      detailUrl,
      `detail:${MA_OCPF_FINANCE_SOURCE_ID}:${cpfId}`,
    );
    parts.push(detailUrl);
    let parsedDetailJson: unknown;
    try {
      parsedDetailJson = JSON.parse(detailText);
    } catch {
      throw new FilingFormatError(`MA OCPF /filer/${cpfId} response is not valid JSON`);
    }
    const detail = projectMaOcpfFilerDetail(parsedDetailJson, cpfId);
    if (detail !== null) {
      const obj = asRecord(parsedDetailJson);
      detailByCpfId.set(cpfId, {
        detail,
        rawTags: obj?.['tags'] ?? obj?.['campaignTags'] ?? [],
      });
    }
  }

  // Reconcile into episode-keyed map (preserving historical/closed episodes without erasing them).
  const byEpisode = new Map<string, MaOcpfCandidateRecord>();

  // 1. Seed preserved closed/historical episodes from the previous snapshot.
  for (const prev of previousRecords) {
    const key = prev.episodeKey ?? maOcpfEpisodeKey(prev);
    if (prev.isActive === false || (prev.closedDate !== undefined && prev.closedDate !== null)) {
      byEpisode.set(key, { ...prev, episodeKey: key });
    }
  }

  // 2. Reconcile active listings (for committees without purpose changes, use listing record directly).
  for (const rec of activeRecords) {
    if (purposeByCpfId.has(rec.cpfId)) continue;
    const key = rec.episodeKey ?? maOcpfEpisodeKey(rec);
    byEpisode.set(key, { ...rec, episodeKey: key });
  }

  // 3. Apply change-of-purpose resolution anchored at authoritative `/filer/{cpfId}` detail.
  for (const [cpfId, events] of purposeByCpfId) {
    const fetched = detailByCpfId.get(cpfId);
    if (fetched === undefined) continue;
    const { detail, rawTags } = fetched;
    const { latestChangeDate, priorOffices } = resolveMaOcpfPurposeChain(events, detail);

    // Filter tags strictly against current office + prior offices + latest change date so old
    // office ballot tags are NEVER transferred to the new office.
    const safeTags = filterRoleMatchedMaTags(
      rawTags,
      {
        office: detail.office,
        district: detail.district,
        districtCode: detail.districtCode,
        municipality: detail.municipality,
      },
      {
        changedOn: latestChangeDate,
        priorOffices,
      },
    );

    // Retain any previously-stored active episode for a prior office as closed history without
    // erasing it, while emitting ONLY the final current office as the active episode.
    for (const prev of previousRecords) {
      if (prev.cpfId !== cpfId) continue;
      const prevSig = officeEndpointSignature({
        office: prev.office,
        district: prev.district,
        districtCode: prev.districtCode ?? null,
        municipality: prev.municipality,
      });
      const curSig = officeEndpointSignature({
        office: detail.office,
        district: detail.district,
        districtCode: detail.districtCode,
        municipality: detail.municipality,
      });
      if (prevSig !== curSig) {
        const prevKey = prev.episodeKey ?? maOcpfEpisodeKey(prev);
        byEpisode.set(prevKey, {
          ...prev,
          isActive: false,
          closedDate: prev.closedDate ?? latestChangeDate,
          episodeKey: prevKey,
        });
      }
    }

    const reconciled = buildCandidateRecordFromFields({
      cpfId: detail.cpfId,
      candidateName: detail.candidateName,
      office: detail.office,
      district: detail.district,
      districtCode: detail.districtCode,
      municipality: detail.municipality,
      party: detail.party,
      explicitYearRaw: '',
      // Preserve original `organizationDate` AND store `officeChangedOn` separately.
      registeredOn: detail.organizationDate,
      officeChangedOn: latestChangeDate,
      isActive: detail.isActive,
      closedDate: detail.closedDate,
      tags: safeTags,
      minYear,
      sourceUrl: detail.sourceUrl,
    });
    if (reconciled !== null) {
      const key = reconciled.episodeKey ?? maOcpfEpisodeKey(reconciled);
      byEpisode.set(key, { ...reconciled, episodeKey: key });
    }
  }

  // 4. Record `closedDate` / `isActive: false` for previously-active committees absent from listings.
  for (const cpfId of absentCpfIds) {
    if (purposeByCpfId.has(cpfId)) continue;
    const fetched = detailByCpfId.get(cpfId);
    const priorForCpf = previousRecords.filter((r) => r.cpfId === cpfId);

    if (fetched !== undefined) {
      const { detail } = fetched;
      for (const prev of priorForCpf) {
        const prevKey = prev.episodeKey ?? maOcpfEpisodeKey(prev);
        byEpisode.set(prevKey, {
          ...prev,
          registeredOn: detail.organizationDate ?? prev.registeredOn,
          isActive: detail.isActive,
          closedDate: detail.closedDate,
          sourceUrl: detail.sourceUrl,
          episodeKey: prevKey,
        });
      }
    } else {
      for (const prev of priorForCpf) {
        const prevKey = prev.episodeKey ?? maOcpfEpisodeKey(prev);
        byEpisode.set(prevKey, {
          ...prev,
          isActive: false,
          closedDate: prev.closedDate ?? null,
          episodeKey: prevKey,
        });
      }
    }
  }

  const records = sortCandidateRecords([...byEpisode.values()]);
  const payload: SanitizedSnapshot = { version: 1, records };
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: MA_OCPF_FINANCE_STATE,
    source: MA_OCPF_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: MA_OCPF_ACTIVE_LISTINGS_URL,
    status: 200,
    parts,
  });
}

export function createMaOcpfFinance(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MA_OCPF_FINANCE_SOURCE_ID,
    state: MA_OCPF_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchMaOcpfFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseMaOcpfFinance,
  };
}

export const maOcpfFinance: FilingAdapter = createMaOcpfFinance({ fetcher: null });
