// The facts of the governing bodies' own pages (D-1016 ruling 3; D-1017 B1, B2, B4): the members
// with their seats, term dates and member pages, the meeting times, regular hours, pay, benefits
// and next pay change the pages state, and the body's page and contact page links. Code reads the
// pages stage 6 fetched (their raw bodies, by the state's page index); a page code did not read is
// extracted by stage 6's AI passes instead. Every value carries its page URL, its quote and the
// page's `checked_at`. A member is placed on an office only by a seat label that names exactly one
// of the body's offices, or on an at-large body's one office; any other member is listed, never
// placed by guess. No contact detail reaches a row (D-084). The readers are pure; the two loaders
// read the bucket.
import { createHash } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import { load } from 'cheerio';
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  looksPersonal,
  nameKey,
  namesShareKey,
  text,
} from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { z } from 'zod';
import {
  GoverningBodyRowSchema,
  REGISTRY_PAGES_MAX,
  loadGoverningBodies,
} from '../../crawl/registry-schema.ts';
import { discoveredBodiesForState, loadExcludedDiscoveredHosts } from './discovered-bodies.ts';
import type {
  GoverningBodyEntry,
  GoverningBodyPage,
  GoverningBodyRole,
  GoverningBodyRow,
} from '../../crawl/registry-schema.ts';
import { readPageIndex } from '../../crawlers/page-index.ts';
import {
  AT_LARGE_LABEL,
  MEMBER_FAMILIES,
  memberName,
  readBodyPage,
  readByCode,
  seatKey,
  seatLabelOf,
} from '../../crawlers/parsers/bodies/index.ts';
import type {
  BoardGovernmentKind,
  BodyFinding,
  BodyMember,
  BodyPageRead,
} from '../../crawlers/parsers/bodies/index.ts';
import { decodeHtml } from '../../crawlers/text-decode.ts';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import { OFFICE_COLUMN } from '../../extract/canonical.ts';
import type { PageIndexRow } from '../../extract/stage6-files.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { Evidence } from '../../lib/confidence.ts';
import { canonicalJson } from '../../lib/confidence.ts';
import type { Fact } from '../../lib/facts.ts';
import { checkHours, checkPay, checkSeats } from '../../lib/plausibility.ts';
import type { RunContext, StageId } from '../../lib/runner.ts';
import { isWithheldContactRole } from '../../contacts/schema.ts';
import {
  extractUnitHomePageContacts,
  sortUnitsByPopulationDesc,
} from '../../crawl/unit-contact.ts';
import { loadStoredBodies } from '../../crawl/stored-bodies.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { officeLabel } from './match.ts';
import { verifySameNameCountyPage, type SameNameCountyIndex } from './same-name-county-guard.ts';
import {
  assignDualWardPair,
  dualWardOfficeMap,
  proveDualWardRosterPage,
} from './ward-pair-proof.ts';
import { extractVerifiedPageRouterMembers } from './page-router-seating.ts';

/** The stage the facts are written by unless the caller names another. */
export const BODY_FACTS_ORIGIN: StageId = 's09-local';

/** Multi-member local governing-body types whose unsized placeholders can hold a directory roster. */
export const PLACEHOLDER_BODY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'county-commission',
  'city-council',
  'school-board',
  'community-college-board',
  'township-board',
  'soil-water-conservation-board',
  'water-district-board',
  'fire-district-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'special-district-other',
]);

/**
 * General-purpose and school-board office types whose unsized placeholders may accept a single-page
 * official web roster. Special districts stay excluded until their district type is proven elected.
 */
export const PLACEHOLDER_PAGE_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'county-commission',
  'city-council',
  'school-board',
  'community-college-board',
  'township-board',
]);

const PAST_OR_FORMER_HEADING =
  /\b(?:past|former|previous|prior|retired|archived?|historical|emerit(?:us|a))\b/iu;

const NON_GOVERNING_BOARD_HEADING =
  /\b(?:library|planning|zoning|parks?(?:\s+(?:and|&)\s+recreation)?|recreation|advisory|ethics|appeals?|adjustment|housing|historic(?:al)?\s+preservation|arts?|beautification|board\s+of\s+review|human\s+relations|economic\s+development|redevelopment|airport|cemetery|joint\s+powers|foundation)\s+(?:board|commission|committee|authority|council|trustees)\b/iu;

const GOVERNING_BODY_HEADING_BY_TYPE: Readonly<Record<string, RegExp>> = {
  'city-council':
    /\b(?:(?:city|town|village|borough|common|municipal|metro(?:politan)?)\s+(?:council|board|commission|trustees|alder(?:m[ae]n|wom[ae]n|persons?))|board\s+of\s+(?:alder(?:m[ae]n|wom[ae]n|persons?)|trustees|commissioners|select(?:m[ae]n|wom[ae]n|persons?)|representatives|mayor\s+(?:and|&)\s+alder(?:m[ae]n|wom[ae]n|persons?))|select\s?board|governing\s+body|mayor\s*(?:and|&|\/)\s*council|council\s+members?|city\s+commissioners?|elected\s+officials?)\b/iu,
  'county-commission':
    /\b(?:(?:county|parish)\s+(?:board|commission|commissioners?|council|legislature|supervisors?)|board\s+of\s+(?:(?:county\s+)?(?:commissioners?|supervisors?)|freeholders|legislators)|commissioners'?\s+court|fiscal\s+court|quorum\s+court|police\s+jury|elected\s+officials?)\b/iu,
  'township-board':
    /\b(?:(?:township|town)\s+(?:board|committee|council|trustees|supervisors?)|board\s+of\s+(?:trustees|supervisors|select(?:m[ae]n|wom[ae]n|persons?))|select\s?board|elected\s+officials?)\b/iu,
  'school-board':
    /\b(?:school\s+(?:board|committee|directors|trustees)|board\s+of\s+(?:education|school\s+(?:directors|trustees|commissioners)|trustees|directors)|(?:central|union\s+free|city|common|public|unified|independent)\s+school\s+district\b[^|]*\b(?:board(?:\s+members?)?|boe|trustees)\b)\b/iu,
};

/**
 * Verifies that an official page's primary headings/title name the target elected governing body
 * and do not indicate past/former members or a non-governing/appointed board.
 */
export function isSafePlaceholderRosterPage(html: string, officeTypeId: string): boolean {
  const expected = GOVERNING_BODY_HEADING_BY_TYPE[officeTypeId];
  if (expected === undefined) return false;
  const $ = load(html);
  const headings: string[] = [];
  const titleText = $('title').first().text().replace(/\s+/gu, ' ').trim();
  if (titleText !== '') headings.push(titleText);
  $('h1, h2').each((_, el) => {
    const node = $(el);
    if (
      node.closest('nav,header,footer,aside,[role=navigation],[hidden],[aria-hidden="true"]')
        .length > 0
    ) {
      return;
    }
    const hText = node.text().replace(/\s+/gu, ' ').trim();
    if (hText !== '') headings.push(hText);
  });
  if (headings.length === 0) return false;
  if (headings.some((h) => PAST_OR_FORMER_HEADING.test(h) || NON_GOVERNING_BOARD_HEADING.test(h))) {
    return false;
  }
  return headings.some((h) => expected.test(h));
}

/** Upper bound on sitting members accepted onto an unsized placeholder governing body. */
export const PLACEHOLDER_BODY_MAX_SEATS = 45;

/** Recognizable district, ward, division, position, or at-large seat label on a placeholder or unlabeled body. */
export const PLACEHOLDER_SEAT_LABEL =
  /^(?:(?:council(?:manic)?|commission(?:er)?|supervisor(?:ial|y)?|election|aldermanic|magisterial|director|trustee|single[-\s]member|residency|school(?:\s+board)?|police\s+jury|parish|county|city|board|metro(?:politan)?|super)\s+)*(?:(?:1st|2nd|3rd|[4-9]th|1\dth|20th|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|north|south|east|west|central)\s+)?(?:district|dist\.?|ward|wd\.?|division|div\.?|position|pos\.?|seat|place|pl\.?|post|zone|area|sub-?dist(?:rict)?\.?|precinct|pct\.?|section|sect?\.?|group|region|beat|at[-\s]large)\b|^[A-Za-z][A-Za-z.'-]*(?:[\s-]+[A-Za-z][A-Za-z.'-]*){0,4}\s+(?:(?:magisterial|election|supervisory|supervisor(?:ial)?|council(?:manic)?|school|board)\s+)?(?:district|residency\s+(?:seat|area)|sub-?district)$/iu;

/** The seat office type of a mayor and of a county executive (PIPE-local-bodies step 3). */
const ROLE_OFFICE_TYPES = { mayor: 'mayor', executive: 'county-executive' } as const;

/** Elected judicial and prosecutorial office types excluded from general government contact links. */
const CONTACT_EXCLUDED_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'state-appellate-judge',
  'trial-judge',
  'justice-of-the-peace',
  'district-attorney',
]);

/** Matches body names or page links that explicitly combine the mayor with the council or board. */
const MAYOR_AND_BODY =
  /\bmayor\s*(?:and|&|\/)\s*(?:(?:city|town|village|borough|common|municipal)\s+)?(?:council|board|commission(?:ers)?|alder(?:m[ae]n|wom[ae]n|persons?)|trustees|burgesses)\b/i;

/**
 * Mutually disjoint governing-board families used ONLY when a discovered body's heuristic
 * `office_type_ids` matches zero offices on its unit, while the unit's offices hold governing
 * boards of exactly one type in the same family (e.g., a Soil and Water Conservation District
 * discovered as `water-district-board` whose unit holds `soil-water-conservation-board`, or a
 * Community Services / Municipal Utility District discovered under a different special-district
 * board type). Never crosses families and never matches non-governing row/officer/judicial types.
 */
const GOVERNING_BOARD_FAMILIES: readonly ReadonlySet<string>[] = [
  new Set([
    'water-district-board',
    'soil-water-conservation-board',
    'hospital-district-board',
    'transit-board',
    'public-power-board',
    'fire-district-board',
    'special-district-other',
  ]),
  new Set(['school-board', 'community-college-board', 'state-education-board']),
  new Set(['city-council', 'township-board', 'county-commission']),
];

const GOVERNING_BOARD_OFFICE_TYPES: ReadonlySet<string> = new Set(
  GOVERNING_BOARD_FAMILIES.flatMap((group) => [...group]),
);

/**
 * The unit's offices for a discovered governing body: exact match on `body.office_type_ids` first,
 * else the unit's governing-board offices when every requested type belongs to one board family
 * and the unit holds offices of exactly one type in that same family.
 */
export function resolveBodyOffices<
  T extends { readonly slug: string; readonly officeTypeId: string },
>(
  body: Pick<GoverningBodyRow, 'office_type_ids'>,
  unitOffices: readonly T[],
): { readonly offices: readonly T[]; readonly resolved: boolean } {
  const types = new Set(body.office_type_ids);
  const exact = unitOffices
    .filter((o) => types.has(o.officeTypeId))
    .sort((a, b) => byString(a.slug, b.slug));
  if (exact.length > 0) return { offices: exact, resolved: false };
  if (unitOffices.length === 0 || body.office_type_ids.length === 0) {
    return { offices: [], resolved: false };
  }
  const family = GOVERNING_BOARD_FAMILIES.find((group) =>
    body.office_type_ids.every((id) => group.has(id)),
  );
  if (family === undefined) return { offices: [], resolved: false };
  const candidates = unitOffices
    .filter((o) => family.has(o.officeTypeId))
    .sort((a, b) => byString(a.slug, b.slug));
  const candidateTypes = new Set(candidates.map((o) => o.officeTypeId));
  if (candidateTypes.size === 1) {
    return { offices: candidates, resolved: true };
  }
  return { offices: [], resolved: false };
}

/** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, as precise as the page writes it. */
const WrittenDateSchema = z
  .string()
  .regex(/^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/);

/** Currency status for a body member placed from a live board page. */
export const MemberCurrencyStatusSchema = z.enum(['current', 'seen_on_day']);
export type MemberCurrencyStatus = z.infer<typeof MemberCurrencyStatusSchema>;

/** The four proofs establishing that a board-page member is currently serving. */
export const MemberCurrencyProofSchema = z.enum([
  'future_term_end',
  'election_year_match',
  'recent_minutes_60d',
  'certified_or_state_list',
]);
export type MemberCurrencyProof = z.infer<typeof MemberCurrencyProofSchema>;

/** One member a body page names, placed on one office of the body. */
export const BodyMemberRowSchema = z.strictObject({
  office_key: SlugSchema,
  unit_key: SourceKeySchema,
  name: text(200),
  first_name: text(100).nullable(),
  middle_name: text(100).nullable(),
  last_name: text(100).nullable(),
  suffix: z.enum(['jr', 'sr', 'ii', 'iii', 'iv', 'v', 'vi']).nullable(),
  nickname: text(100).nullable(),
  role: z.enum(['member', 'mayor', 'executive']),
  title: text(200).nullable(),
  seat_label: text(60).nullable(),
  /** The term's start as written (B4 `since`). */
  since: WrittenDateSchema.nullable(),
  term_end: WrittenDateSchema.nullable(),
  /** The member's own page on the body's site, for `people.website` (B4). */
  member_page: SafeUrlSchema.nullable(),
  source_url: SafeUrlSchema,
  quote: text(2000),
  /** The text stating `since` and `term_end`; null when neither is stated. */
  term_quote: text(2000).nullable(),
  family: z.enum(MEMBER_FAMILIES),
  checked_at: IsoInstantSchema,
  /** `current` when backed by one of the 4 currency proofs; otherwise `seen_on_day`. */
  currency_status: MemberCurrencyStatusSchema.optional(),
  /** Which of the 4 currency proofs verified the member, or null for `seen_on_day`. */
  currency_proof: MemberCurrencyProofSchema.nullable().optional(),
  /** The ISO day (`YYYY-MM-DD`) the member was seen on the page when lacking a currency proof. */
  seen_on: IsoDateSchema.nullable().optional(),
});
export type BodyMemberRow = z.infer<typeof BodyMemberRowSchema>;

/** Why a member was listed and not placed. */
export const LISTED_REASONS = [
  'seat_unknown',
  'no_office',
  'over_seats',
  'awaiting_page_update',
  'unparsed_term',
] as const;
export type ListedReason = (typeof LISTED_REASONS)[number];

/** One member a body page names that no office takes unambiguously: counted and listed. */
export const ListedMemberRowSchema = z.strictObject({
  unit_key: SourceKeySchema,
  name: text(200),
  title: text(200).nullable(),
  seat_label: text(60).nullable(),
  reason: z.enum(LISTED_REASONS),
  source_url: SafeUrlSchema,
  checked_at: IsoInstantSchema,
});
export type ListedMemberRow = z.infer<typeof ListedMemberRowSchema>;

/** An office as the body facts read it. */
export type BodyOffice = {
  /** The single district named by an eligible metropolitan board template. */
  readonly districtBoard?: string;
  /** Active, district-wide office with its published capacity cross-checked. */
  readonly schoolBoard?: true;
  readonly slug: string;
  readonly jurisdictionKey: string;
  readonly officeTypeId: string;
  readonly seats: number;
  /** The seat label of its title (`District 3`, `Division 2`, `At Large`) or of its ward key; null for none. */
  readonly label: string | null;
  /** True when `label` came solely from a numbered jurisdiction name (`School District 1`, `Fire Protection District 2`) rather than a seat/district subdivision. */
  readonly jurisdictionDistrictLabel?: true;
  /** Optional full office title, used to disambiguate multi-office bodies when a member has no seat label. */
  readonly title?: string;
  /** True when the office is an unsized placeholder stub (`seats === 1`, board size unknown). */
  readonly placeholder?: true;
};

/** Bind only a single Colorado metropolitan district to its five-seat template. */
export function metropolitanDistrict(
  state: string,
  ref: Pick<
    OfficeRefRow,
    'slug' | 'template_key' | 'office_type_id' | 'jurisdiction_kind' | 'jurisdiction_key' | 'seats'
  >,
  row:
    | Pick<
        BOffice,
        'source_key' | 'jurisdiction_key' | 'placeholder' | 'office_type_id' | 'seats' | 'title'
      >
    | undefined,
): string | undefined {
  return state === 'CO' &&
    ref.template_key === 'metropolitan-district-board' &&
    ref.jurisdiction_kind === 'special_district' &&
    ref.office_type_id === 'special-district-other' &&
    ref.seats === 5 &&
    row?.source_key === ref.slug &&
    row.jurisdiction_key === ref.jurisdiction_key &&
    !row.placeholder &&
    row.office_type_id === ref.office_type_id &&
    row.seats === ref.seats
    ? /^(.+ Metropolitan District) Board of Directors$/i.exec(row.title)?.[1]
    : undefined;
}

const JURISDICTION_DISTRICT_NUMBER =
  /\b(?:(?:public|unified|independent|consolidated|community|union|joint|elementary|high|special|rural|regional|local)\s+){0,2}(?:school|fire(?:\s+protection)?|community\s+development|water\s+supply|watershed|water(?:\s*(?:and|&|-)\s*(?:sewer|sanitation))?|sewer|sanitation|sanitary|hospital|health(?:\s+care)?|public\s+utility|utility|metropolitan|metro|soil\s+(?:and|&)\s+water\s+conservation|conservation|library|cemetery|port|transit|irrigation|drainage|park(?:\s*(?:and|&)\s*recreation)?|recreation|improvement|development|management|road|street|levee|reclamation|mosquito(?:\s+control)?|flood(?:\s+control)?|emergency\s+services?|services?|service|special|judicial)\s+district\s+(?:no\.?\s*|number\s*|#\s*)?(?:[0-9]{1,4}(?:-[0-9a-z]{1,4}|[a-z])?|[a-z]{1,2}-?\d{1,3}(?:-[0-9a-z]{1,4}|[a-z])?)\b/giu;

const NAMED_SEAT_SUFFIX =
  /^([A-Za-z][A-Za-z.'-]*(?:[\s-]+[A-Za-z][A-Za-z.'-]*){0,4}?)\s+(?:(?:magisterial|election|supervisory|supervisor(?:ial)?|council(?:manic)?|school|board)\s+)?(?:district|residency\s+(?:seat|area)|sub-?district|ward|precinct|beat)$/iu;

const NAMED_SEAT_QUALIFIER =
  /\s+(?:magisterial|election|supervisory|supervisor(?:ial)?|council(?:manic)?|school|board)$/iu;

const GENERIC_NAMED_SEAT_STEM =
  /^(?:county|city|town|village|borough|parish|state|school|public|special|water|fire|hospital|conservation|at[- ]large|single[- ]member|super|election|magisterial|supervisor|council|board|member|seat|district|ward|precinct)$/iu;

const JURISDICTION_UNIT_SUFFIX =
  /\b(?:school|village|water|fire(?:\s+protection)?|park(?:\s*(?:and|&)\s*recreation)?|recreation|lighting|sewer|sanitation|sanitary|hospital|utility|public\s+utility|conservation|improvement|library|cemetery|metropolitan|metro|transit|port|irrigation|drainage|levee|flood|reclamation|mosquito|road|highway|bridge|airport|housing|regional|unified|independent|consolidated|elementary|high|community\s+unit)\s+(?:district|precinct)$/iu;

function normalizeUnitCompare(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * Strips the unit's own name from an office title before seat-label extraction so numbers or
 * trailing named suffixes inside the unit name are never mistaken for a seat or district label.
 */
export function stripUnitNameFromTitle(title: string, unitName?: string | null): string {
  const normalizedUnit = typeof unitName === 'string' ? unitName.replace(/\s+/gu, ' ').trim() : '';
  if (normalizedUnit === '') return title;
  const escaped = escapeRegExp(normalizedUnit)
    .replace(/ /gu, '\\s+')
    .replace(/(?:No\\\.?|Number|#)\\s\+/giu, '(?:no\\.?\\s*|number\\s*|#\\s*)?');
  const pattern = new RegExp(`(?:^|(?<=[^\\p{L}\\p{N}]))${escaped}(?=$|[^\\p{L}\\p{N}])`, 'giu');
  return title
    .replace(pattern, ' ')
    .replace(/(?:^[\s,–—-]+|[\s,–—-]+$)/gu, '')
    .replace(/\s*,\s*,+\s*/gu, ', ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Extracts a trailing comma-delimited named district or residency seat (`Braddock District`,
 * `Mount Vernon District`, `East Maui Residency Seat`, `Makawao-Haiku-Paia Residency Seat`) from
 * a governing-body office title when no numeric/lettered or At-Large seat label is present.
 * Returns null when the trailing text is the jurisdiction's own name (e.g. `Board of Education,
 * Andover School District` or `Clerk, New Hampton Village Precinct`).
 */
export function namedSeatLabel(
  title: string | null,
  officeTypeId?: string,
  unitName?: string | null,
): string | null {
  if (title === null) return null;
  if (officeTypeId !== undefined && !GOVERNING_BOARD_OFFICE_TYPES.has(officeTypeId)) return null;
  const cleaned = stripUnitNameFromTitle(title, unitName);
  const commaIdx = cleaned.lastIndexOf(',');
  if (commaIdx === -1) return null;
  const suffix = cleaned.slice(commaIdx + 1).trim();
  if (
    typeof unitName === 'string' &&
    unitName.trim() !== '' &&
    normalizeUnitCompare(suffix) === normalizeUnitCompare(unitName)
  ) {
    return null;
  }
  if (JURISDICTION_UNIT_SUFFIX.test(suffix)) return null;
  const match = NAMED_SEAT_SUFFIX.exec(suffix);
  const stem = match?.[1]?.trim();
  if (stem === undefined || stem === '' || GENERIC_NAMED_SEAT_STEM.test(stem)) return null;
  return suffix;
}

function namedSeatKey(label: string): string | null {
  const match = NAMED_SEAT_SUFFIX.exec(label.trim());
  const rawStem = match?.[1]?.trim();
  if (rawStem === undefined || rawStem === '') return null;
  const stem = rawStem.replace(NAMED_SEAT_QUALIFIER, '').trim();
  if (stem === '' || GENERIC_NAMED_SEAT_STEM.test(stem)) return null;
  const key = stem
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return key === '' ? null : key;
}

/**
 * Extracts a seat label from an office title or district key after stripping the unit name first
 * (and falling back to numbered jurisdiction patterns when no unit name is supplied), so a number
 * in a unit's own name (`Village Community Development District No. 11`, `School District 1`) is
 * never mistaken for a seat while divided boards preserve their true district label.
 */
export function officeSeatLabel(
  title: string | null,
  districtKey: string,
  unitName?: string | null,
): string | null {
  const cleanedTitle =
    title === null
      ? null
      : stripUnitNameFromTitle(title, unitName)
          .replace(JURISDICTION_DISTRICT_NUMBER, ' ')
          .replace(/\s+/gu, ' ')
          .trim();
  return seatLabelOf(cleanedTitle) ?? officeLabel(cleanedTitle, districtKey);
}

/** The office as the body facts read it. */
export function bodyOfficeOf(
  office: Pick<
    BOffice,
    'slug' | 'jurisdiction_key' | 'office_type_id' | 'seats' | 'title' | 'district_key'
  > & { readonly placeholder?: boolean; readonly unit_name?: string | null },
  unitName?: string | null,
): BodyOffice;
/** Permits passing `bodyOfficeOf` directly to `Array.prototype.map` without treating the index as a unit name. */
export function bodyOfficeOf(
  office: Pick<
    BOffice,
    'slug' | 'jurisdiction_key' | 'office_type_id' | 'seats' | 'title' | 'district_key'
  > & { readonly placeholder?: boolean; readonly unit_name?: string | null },
  index: number,
  array?: readonly unknown[],
): BodyOffice;
export function bodyOfficeOf(
  office: Pick<
    BOffice,
    'slug' | 'jurisdiction_key' | 'office_type_id' | 'seats' | 'title' | 'district_key'
  > & { readonly placeholder?: boolean; readonly unit_name?: string | null },
  unitNameOrIndex?: string | number | null,
): BodyOffice {
  const unitName =
    typeof unitNameOrIndex === 'string' ? unitNameOrIndex : (office.unit_name ?? null);
  const rawLabel = seatLabelOf(office.title) ?? officeLabel(office.title, office.district_key);
  const seatLabel = officeSeatLabel(office.title, office.district_key, unitName);
  const named = namedSeatLabel(office.title, office.office_type_id, unitName);
  const effective = seatLabel ?? named;
  return {
    slug: office.slug,
    jurisdictionKey: office.jurisdiction_key,
    officeTypeId: office.office_type_id,
    seats: office.seats,
    label: effective ?? rawLabel,
    ...(office.title !== '' ? { title: office.title } : {}),
    ...(office.placeholder === true ? { placeholder: true as const } : {}),
    ...(rawLabel !== null && effective === null
      ? { jurisdictionDistrictLabel: true as const }
      : {}),
  };
}

function effectiveOfficeLabel(
  office: Pick<BodyOffice, 'label' | 'jurisdictionDistrictLabel'>,
): string | null {
  return office.jurisdictionDistrictLabel === true ? null : office.label;
}

/** A body page's stored HTML, check timestamp, and optional change-tracking metadata. */
export type StoredBodyPage = {
  /** Successful same-unit cache binding for a district roster. */
  readonly checkedUnit?: string;
  readonly url: string;
  readonly html: string;
  readonly checkedAt: string;
  /** Stored content hash (`text_sha256` or `raw_sha256`) from the current page index. */
  readonly contentSha256?: string | null;
  /** ISO instant or `YYYY-MM-DD` when the page's content last changed. */
  readonly lastChangedAt?: string | null;
  /** Prior content hash recorded before a term handover (e.g. from a pre-handover index snapshot). */
  readonly priorContentSha256?: string | null;
  /** ISO instant or `YYYY-MM-DD` when `priorContentSha256` was captured. */
  readonly priorCapturedAt?: string | null;
};

/** Post-election term handover context for an office that had a recent regular election. */
export type RecentOfficeTermStart = {
  /** `YYYY-MM-DD`: the recent regular election date. */
  readonly electionDate: string;
  /** `YYYY-MM-DD`: the day the new term began (or earliest handover day for a window). */
  readonly termStartsOn: string;
  /** `YYYY-MM-DD`: the day the guard activates (defaults to `termStartsOn`; latest day for windows). */
  readonly enforcedOn?: string;
  /** `YYYY-MM-DD`: earliest date on/after which a page text change proves a post-meeting update (defaults to `termStartsOn`). */
  readonly changeAfter?: string;
  /**
   * When true, holds undated post-handover page members even without a pre-handover baseline,
   * requiring either a page text change on/after `changeAfter` or a printed term running past
   * `termStartsOn` (unless certified winners/non-losing incumbents confirm them).
   */
  readonly requirePostMeetingChangeOrTerm?: boolean;
  /** Official certified winners for this office from that election, if known. */
  readonly certifiedWinners?: readonly string[];
  /** Official certified non-winners (losers) for this office from that election, if known. */
  readonly certifiedLosers?: readonly string[];
};

/** Known winners (and optional losers / departed holders) used to unlock winner-keyed board extraction. */
export type BodyWinnerKey = {
  readonly winners: readonly string[];
  readonly losers?: readonly string[];
  readonly left?: readonly string[];
};

/** County disambiguation context for body names that repeat across counties in one state. */
export type SameNameCountyGuardContext = {
  readonly state: string;
  readonly index: SameNameCountyIndex;
  readonly unitCounty: ReadonlyMap<string, string>;
  readonly provenHostsByUnit?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly stateCounties?: ReadonlySet<string>;
};

export type BodyFactsInput = {
  readonly bodies: readonly GoverningBodyRow[];
  /** Two-letter state code, used for four-check page-router verification. */
  readonly state?: string;
  /** The state's offices. */
  readonly offices: readonly BodyOffice[];
  /** The stored pages by URL: the bodies' pages and their sites' home pages. */
  readonly pages: ReadonlyMap<string, StoredBodyPage>;
  /** `YYYY-MM-DD`. */
  readonly today: string;
  readonly origin?: StageId;
  /** Unsized 1-seat placeholder governing-body slugs eligible for single-page roster seating. */
  readonly placeholderBodies?: ReadonlySet<string>;
  /** Known winners/holders keyed by `unit_key` or office `slug`, passed as `winnerKey` to `readBodyPage`. */
  readonly winnerKeys?: ReadonlyMap<string, BodyWinnerKey>;
  /**
   * Post-election term handovers keyed by office slug for offices that had a recent regular
   * election. Once `today >= (enforcedOn ?? termStartsOn)`, a page member without a printed term
   * running past `termStartsOn` is accepted only when the page changed on/after `termStartsOn` or
   * an official certified result for the office names the same person.
   */
  readonly recentTermStarts?: ReadonlyMap<string, RecentOfficeTermStart>;
  /**
   * Optional canonical `nameKey` of the current sitting holder keyed by office slug, used to keep
   * a sitting alderperson on the same office slug when a page proves a two-per-ward pair.
   */
  readonly existingHolderKeysByOffice?: ReadonlyMap<string, string>;
  /**
   * Optional same-name different-county guard context. When set, pages for bodies whose name
   * repeats in multiple counties within their state must mention the target county or reside on
   * a proven county/municipal host before extracted members are accepted.
   */
  readonly sameNameCounty?: SameNameCountyGuardContext;
  /** Optional last regular election year (`YYYY`) per office slug or unit key for currency proof #2. */
  readonly lastRegularElectionYearByOffice?: ReadonlyMap<string, number>;
  /** Optional latest meeting minutes ISO date (`YYYY-MM-DD`) per unit key for currency proof #3 (<= 60d). */
  readonly latestMinutesDateByUnit?: ReadonlyMap<string, string>;
  /** Optional verified names from certified results or state official lists per office slug or unit key for currency proof #4. */
  readonly certifiedOrStateListNamesByOffice?: ReadonlyMap<string, readonly string[]>;
};

/** Maps governing-body office types to the board government kind expected by `readBodyPage`'s winner key. */
export function boardGovernmentKindOf(
  officeTypeIds: readonly string[],
): BoardGovernmentKind | null {
  const kinds = new Set<BoardGovernmentKind>();
  for (const id of officeTypeIds) {
    if (id === 'city-council' || id === 'mayor') kinds.add('city');
    else if (id === 'county-commission' || id === 'county-executive') kinds.add('county');
    else if (id === 'township-board') kinds.add('township');
    else if (id === 'school-board' || id === 'community-college-board') kinds.add('school');
    else if (
      id === 'water-district-board' ||
      id === 'soil-water-conservation-board' ||
      id === 'hospital-district-board' ||
      id === 'transit-board' ||
      id === 'public-power-board' ||
      id === 'fire-district-board' ||
      id === 'special-district-other'
    ) {
      kinds.add('special');
    }
  }
  return kinds.size === 1 ? ([...kinds][0] ?? null) : null;
}

/** Resolves the `winnerKey` input for a governing body from unit-level or office-level known winners. */
export function winnerKeyForBody(
  body: Pick<GoverningBodyRow, 'unit_key' | 'office_type_ids'>,
  bodyOffices: readonly Pick<BodyOffice, 'slug' | 'officeTypeId'>[],
  winnerKeys?: ReadonlyMap<string, BodyWinnerKey>,
):
  | {
      readonly kind: BoardGovernmentKind;
      readonly winners: readonly string[];
      readonly losers?: readonly string[];
      readonly left?: readonly string[];
    }
  | undefined {
  if (!winnerKeys || winnerKeys.size === 0) return undefined;
  const kind = boardGovernmentKindOf(
    bodyOffices.length > 0 ? bodyOffices.map((o) => o.officeTypeId) : body.office_type_ids,
  );
  if (kind === null) return undefined;
  const winners = new Set<string>();
  const losers = new Set<string>();
  const left = new Set<string>();
  const collect = (entry: BodyWinnerKey | undefined) => {
    if (!entry) return;
    for (const w of entry.winners) {
      const trimmed = w.trim();
      if (trimmed !== '') winners.add(trimmed);
    }
    for (const l of entry.losers ?? []) {
      const trimmed = l.trim();
      if (trimmed !== '') losers.add(trimmed);
    }
    for (const d of entry.left ?? []) {
      const trimmed = d.trim();
      if (trimmed !== '') left.add(trimmed);
    }
  };
  collect(winnerKeys.get(body.unit_key));
  for (const office of bodyOffices) {
    collect(winnerKeys.get(office.slug));
  }
  if (winners.size === 0) return undefined;
  return {
    kind,
    winners: [...winners],
    ...(losers.size > 0 ? { losers: [...losers] } : {}),
    ...(left.size > 0 ? { left: [...left] } : {}),
  };
}

/** A fetched body page that yielded no verified roster or link proof for an office. */
export type BodyZeroYield = {
  readonly office: string;
  readonly field?: 'bodyPage' | 'contact';
  readonly checked: string;
  readonly cost: number;
};

export type BodyFactsOutput = {
  readonly facts: readonly Fact[];
  readonly members: readonly BodyMemberRow[];
  readonly listed: readonly ListedMemberRow[];
  /** Registered pages that were fetched but that code did not read: stage 6 extracts them. */
  readonly unread: readonly string[];
  /** Fetched body pages that produced zero verified placements or link proofs per office. */
  readonly zeroYields: readonly BodyZeroYield[];
  readonly counts: Readonly<Record<string, number>>;
};

// ---------------------------------------------------------------------------------------------
// Placement

export type Placement =
  | { readonly slug: string; readonly seat: string | null }
  | {
      readonly listed: Exclude<
        ListedReason,
        'over_seats' | 'awaiting_page_update' | 'unparsed_term'
      >;
    };

// The Maryland Manual prints "Dist. 2" or "Councilmanic District 2". In a seat's
// district key the same label can be "district-2" or "district-a". These additional
// forms must match both the kind and the identifier. Keep the written label on the holding.
const SEAT_QUALIFIER =
  /^(?:(?:councilmanic|commissioner|supervisorial|supervisory|election|aldermanic|magisterial|director|trustee|single[- ]member|residency|judicial|school|commission|council|board|super)\s+)+/i;

const AT_LARGE_POSITION_KINDS: ReadonlySet<string> = new Set([
  'position',
  'seat',
  'place',
  'post',
  'group',
]);

const SINGLE_LETTER_ROMAN: Readonly<Record<string, string>> = {
  i: '1',
  v: '5',
  x: '10',
};

const ALT_KIND_PREFIX: Readonly<Record<string, string>> = {
  dist: 'district',
  div: 'division',
  pct: 'precinct',
  pl: 'place',
  pos: 'position',
  sec: 'section',
  sect: 'section',
  subdist: 'subdistrict',
  'sub-dist': 'subdistrict',
  'sub-district': 'subdistrict',
  wd: 'ward',
};

const PLACEMENT_ORDINAL: Readonly<Record<string, string>> = {
  '1st': '1',
  '2nd': '2',
  '3rd': '3',
  '4th': '4',
  '5th': '5',
  '6th': '6',
  '7th': '7',
  '8th': '8',
  '9th': '9',
  '10th': '10',
  '11th': '11',
  '12th': '12',
  '13th': '13',
  '14th': '14',
  '15th': '15',
  '16th': '16',
  '17th': '17',
  '18th': '18',
  '19th': '19',
  '20th': '20',
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
  eleventh: '11',
  twelfth: '12',
  thirteenth: '13',
  fourteenth: '14',
  fifteenth: '15',
  sixteenth: '16',
  seventeenth: '17',
  eighteenth: '18',
  nineteenth: '19',
  twentieth: '20',
};

function placementKey(label: string): { id: string; kind: string; alternate: boolean } | null {
  const trimmed = label.trim().replace(SEAT_QUALIFIER, '');
  const ordinal =
    /^(1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|11th|12th|13th|14th|15th|16th|17th|18th|19th|20th|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)\s+(district|dist\.?|ward|wd\.?|position|pos\.?|seat|precinct|pct\.?|section|sect\.?|sec\.?|zone|area|sub-?dist(?:rict)?\.?|division|div\.?|post|place|pl\.?|region|group)$/i.exec(
      trimmed,
    );
  if (ordinal?.[1] !== undefined && ordinal[2] !== undefined) {
    const num = PLACEMENT_ORDINAL[ordinal[1].toLowerCase()];
    const rawKind = ordinal[2].toLowerCase().replace(/\.$/, '');
    const kind = ALT_KIND_PREFIX[rawKind] ?? rawKind;
    if (num !== undefined) {
      const id = kind === 'section' ? `section:${num}` : seatKey(`${kind} ${num}`);
      return id === null ? null : { id, kind, alternate: false };
    }
  }
  const original = seatKey(trimmed);
  if (original !== null) {
    // Extract canonical seat kind even when prefixed with `At-Large` (`At-Large Position 1`).
    const withoutAtLarge = trimmed
      .replace(/\bat[- ]large\b/gi, ' ')
      .replace(/^[\s,:-]+|[\s,:-]+$/g, '')
      .replace(/\s+/g, ' ');
    const rawKind = /^([a-z-]+)/i.exec(withoutAtLarge)?.[1]?.toLowerCase().replace(/\.$/, '') ?? '';
    const kind = ALT_KIND_PREFIX[rawKind] ?? rawKind;
    return {
      id: original,
      kind,
      alternate: false,
    };
  }
  const match =
    /^((?:dist|pos|pct|div|pl|wd|sec|sect|section|sub-?dist)\.?[ \t]+|[a-z]+-)([1-9]\d{0,2}[a-z]?|[a-z]|ii|iii|iv|vi|vii|viii|ix|xi|xii|xiii|xiv|xv|xvi|xvii|xviii|xix|xx)$/i.exec(
      trimmed,
    );
  if (!match) return null;
  const rawPrefix = (match[1] ?? '').toLowerCase();
  const prefixStem = rawPrefix.endsWith('-')
    ? rawPrefix.slice(0, -1)
    : rawPrefix.replace(/\.?\s+$/, '');
  const kind = ALT_KIND_PREFIX[prefixStem] ?? prefixStem;
  if (!kind || !match[2]) return null;
  const id =
    kind === 'section'
      ? (() => {
          const parsed = seatKey('district ' + match[2]);
          return parsed === null ? null : `section:${parsed}`;
        })()
      : seatKey(kind + ' ' + match[2]);
  return id === null ? null : { id, kind, alternate: true };
}

type BodyRoleTitleKey =
  | 'supervisor'
  | 'trustee'
  | 'first_selectman'
  | 'selectman'
  | 'alderman'
  | 'council'
  | 'commissioner';

const BODY_ROLE_TITLE_PATTERNS: readonly (readonly [RegExp, BodyRoleTitleKey])[] = [
  [/\bfirst\s+select(?:man|woman|person)\b/iu, 'first_selectman'],
  [/\b(?:board\s+of\s+)?select(?:m[ae]n|wom[ae]n|persons?)\b|\bselect\s?board\b/iu, 'selectman'],
  [/\bsupervisors?\b|\bsuper\.\s*\/\s*treas\.?/iu, 'supervisor'],
  [/\b(?:board\s+of\s+)?trustees?\b/iu, 'trustee'],
  [/\b(?:board\s+of\s+)?alder(?:m[ae]n|wom[ae]n|persons?)\b/iu, 'alderman'],
  [
    /\b(?:city|town|village|common|municipal)?\s*council(?:member|man|woman|person|lor|or)?s?\b/iu,
    'council',
  ],
  [/\b(?:board\s+of\s+)?commissioners?\b/iu, 'commissioner'],
];

const NON_EXECUTIVE_TITLE_QUALIFIER =
  /\b(?:deputy|assistant|asst\.?|acting|interim|former|past|vice|highway|highways|elections?|assessments?|checklist|conservation|water|sewer|drain)\b/iu;

function singleExecutiveTownshipRole(office: BodyOffice): 'first_selectman' | 'supervisor' | null {
  if (
    office.officeTypeId !== 'township-board' ||
    office.seats !== 1 ||
    office.placeholder === true
  ) {
    return null;
  }
  const title = office.title?.trim() ?? '';
  if (title === '') return null;
  if (/\bfirst\s+select(?:man|woman|person)\b/iu.test(title)) return 'first_selectman';
  if (
    /\bsupervisor\b/iu.test(title) &&
    !/\bsupervisors\b/iu.test(title) &&
    !/\bboard\s+of\b/iu.test(title)
  ) {
    return 'supervisor';
  }
  return null;
}

function memberMatchesExecutiveTownshipRole(
  title: string | null | undefined,
  required: 'first_selectman' | 'supervisor',
): boolean {
  const trimmed = title?.trim() ?? '';
  if (trimmed === '' || NON_EXECUTIVE_TITLE_QUALIFIER.test(trimmed)) return false;
  if (required === 'first_selectman') {
    return /\bfirst\s+select(?:man|woman|person)\b/iu.test(trimmed);
  }
  return (
    (/\bsupervisor\b/iu.test(trimmed) || /\bsuper\.\s*\/\s*treas\.?/iu.test(trimmed)) &&
    !/\bsupervisors\b/iu.test(trimmed) &&
    !/\bboard\s+of\b/iu.test(trimmed)
  );
}

function bodyRoleTitleKey(text: string | null | undefined): BodyRoleTitleKey | null {
  if (text === null || text === undefined) return null;
  const trimmed = text.trim();
  if (trimmed === '') return null;
  for (const [pattern, key] of BODY_ROLE_TITLE_PATTERNS) {
    if (pattern.test(trimmed)) return key;
  }
  return null;
}

/**
 * The office a member holds: the mayor or county executive the one office of that type in the
 * unit; a member with a seat label the one body office whose label is that seat (`At Large` or a
 * numbered at-large position/seat/place/post/group on a single multi-seat unlabeled/at-large body
 * office); a member with none the body's office when it is its only one and has no label, or the
 * single unlabeled/at-large office in a multi-office body (such as township Supervisor vs Board of
 * Trustees, or First Selectman vs Selectmen) whose role title uniquely matches `member.title`.
 * Anything else is listed.
 */
export function placeMember(
  member: Pick<BodyMember, 'role' | 'seat'> & { readonly title?: string | null },
  bodyOffices: readonly BodyOffice[],
  unitOffices: readonly BodyOffice[],
): Placement {
  const role = member.role;
  if (role !== 'member') {
    const held = unitOffices.filter((o) => o.officeTypeId === ROLE_OFFICE_TYPES[role]);
    const [only] = held;
    if (only === undefined) return { listed: 'no_office' };
    return held.length === 1 ? { slug: only.slug, seat: null } : { listed: 'seat_unknown' };
  }
  const [first] = bodyOffices;
  if (first === undefined) return { listed: 'no_office' };
  const firstLabel = effectiveOfficeLabel(first);
  const singleExecRole = bodyOffices.length === 1 ? singleExecutiveTownshipRole(first) : null;
  if (
    singleExecRole !== null &&
    !memberMatchesExecutiveTownshipRole(member.title, singleExecRole)
  ) {
    return { listed: 'no_office' };
  }
  if (member.seat === null) {
    if (bodyOffices.length === 1 && (firstLabel === null || seatKey(firstLabel) === 'at-large')) {
      return { slug: first.slug, seat: null };
    }
    // A person without a printed ward/district must never fall onto the at-large office of a
    // ward- or district-subdivided body.
    const hasSubdivisionOffices = bodyOffices.some((office) => {
      const lbl = effectiveOfficeLabel(office);
      return lbl !== null && seatKey(lbl) !== 'at-large';
    });
    const wantedRole = bodyRoleTitleKey(member.title);
    if (wantedRole !== null && !hasSubdivisionOffices) {
      const unlabeledMatches = bodyOffices.filter((office) => {
        const lbl = effectiveOfficeLabel(office);
        if (lbl !== null && seatKey(lbl) !== 'at-large') return false;
        return bodyRoleTitleKey(office.title) === wantedRole;
      });
      const [onlyMatch] = unlabeledMatches;
      if (unlabeledMatches.length === 1 && onlyMatch !== undefined) {
        return { slug: onlyMatch.slug, seat: null };
      }
    }
    return { listed: 'seat_unknown' };
  }
  const wanted = placementKey(member.seat);
  if (wanted === null) {
    const wantedNamed = namedSeatKey(member.seat);
    if (wantedNamed === null) return { listed: 'seat_unknown' };
    const namedMatches = bodyOffices.filter((o) => {
      const lbl = effectiveOfficeLabel(o);
      return lbl !== null && placementKey(lbl) === null && namedSeatKey(lbl) === wantedNamed;
    });
    const [namedMatch] = namedMatches;
    return namedMatches.length === 1 && namedMatch !== undefined
      ? { slug: namedMatch.slug, seat: member.seat }
      : { listed: 'seat_unknown' };
  }
  const explicitAtLargeSeat = /\bat[- ]large\b/i.test(member.seat) && wanted.id !== 'at-large';
  const explicitAtLargePosition =
    explicitAtLargeSeat &&
    (AT_LARGE_POSITION_KINDS.has(wanted.kind) || wanted.kind === '' || wanted.kind === wanted.id);
  let found =
    wanted.id === 'at-large'
      ? bodyOffices.filter((o) => {
          const lbl = effectiveOfficeLabel(o);
          return lbl === null || seatKey(lbl) === 'at-large';
        })
      : bodyOffices.filter((o) => {
          const lbl = effectiveOfficeLabel(o);
          if (lbl === null) return false;
          const parsed = placementKey(lbl);
          if (parsed?.id !== wanted.id) return false;
          // An explicit numbered/lettered at-large seat (`At-Large Group 1`, `At-Large 1`,
          // `At-Large A`) must never collide with a numbered geographic subdivision (`District 1`, `Ward 2`).
          if (
            explicitAtLargePosition &&
            !/\bat[- ]large\b/i.test(lbl) &&
            !AT_LARGE_POSITION_KINDS.has(parsed.kind)
          ) {
            return false;
          }
          return true;
        });

  if (explicitAtLargePosition && found.length === 0) {
    const pooledAtLarge = bodyOffices.filter((o) => {
      const lbl = effectiveOfficeLabel(o);
      return o.seats > 1 && (lbl === null || seatKey(lbl) === 'at-large');
    });
    if (pooledAtLarge.length === 1 && pooledAtLarge[0] !== undefined) {
      return { slug: pooledAtLarge[0].slug, seat: member.seat };
    }
  }

  // Single-letter Roman numerals (`I`, `V`, `X`) match numeric seats (`1`, `5`, `10`) ONLY when
  // the body has zero lettered offices (so lettered seats `District A..I` can never collide with
  // numeric `District 1..10`).
  if (found.length === 0 && wanted.id !== 'at-large') {
    const romanAsNum = SINGLE_LETTER_ROMAN[wanted.id];
    const hasLetteredOffice = bodyOffices.some((o) => {
      const lbl = effectiveOfficeLabel(o);
      const key = lbl === null ? null : placementKey(lbl)?.id;
      return key !== null && key !== undefined && /^[a-z]$/.test(key);
    });
    if (romanAsNum !== undefined && !hasLetteredOffice) {
      found = bodyOffices.filter((o) => {
        const lbl = effectiveOfficeLabel(o);
        return lbl !== null && placementKey(lbl)?.id === romanAsNum;
      });
    } else if (/^(?:1|5|10)$/.test(wanted.id)) {
      const hasNumericOffice = bodyOffices.some((o) => {
        const lbl = effectiveOfficeLabel(o);
        const key = lbl === null ? null : placementKey(lbl)?.id;
        return key !== null && key !== undefined && /^\d+$/.test(key);
      });
      if (!hasNumericOffice) {
        const targetRoman = wanted.id === '1' ? 'i' : wanted.id === '5' ? 'v' : 'x';
        found = bodyOffices.filter((o) => {
          const lbl = effectiveOfficeLabel(o);
          return lbl !== null && placementKey(lbl)?.id === targetRoman;
        });
      }
    }
  }

  const [match] = found;
  if (found.length === 1 && match) {
    const matchLabel = effectiveOfficeLabel(match);
    const target = matchLabel === null ? null : placementKey(matchLabel);
    if ((wanted.alternate || target?.alternate) && target?.kind !== wanted.kind)
      return { listed: 'seat_unknown' };
    return {
      slug: match.slug,
      seat: member.seat === AT_LARGE_LABEL ? AT_LARGE_LABEL : member.seat,
    };
  }
  if (
    found.length === 0 &&
    bodyOffices.length === 1 &&
    first.seats > 1 &&
    (firstLabel === null || seatKey(firstLabel) === 'at-large') &&
    AT_LARGE_POSITION_KINDS.has(wanted.kind)
  ) {
    return { slug: first.slug, seat: member.seat };
  }
  return { listed: 'seat_unknown' };
}

// ---------------------------------------------------------------------------------------------
// Links to the body's page and its contact page

/** A URL as links are compared: https, no www prefix, no fragment, no default index or trailing slash. */
function linkIdentity(url: string): string | null {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    parsed.pathname = parsed.pathname.replace(
      /\/(?:index\.(?:html?|php)|default\.(?:aspx?|html?))$/i,
      '/',
    );
    if (parsed.pathname.length > 1) parsed.pathname = parsed.pathname.replace(/\/+$/, '');
    return parsed.href;
  } catch {
    return null;
  }
}

const LINK_TEXT_MAX = 300;
const HEADING_EXCLUDED = 'nav, footer, [hidden], [aria-hidden="true"]';

function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function cleanLinkQuote(raw: string): string | null {
  const label = oneLine(raw);
  return label === '' || label.length > LINK_TEXT_MAX || looksPersonal(label) ? null : label;
}

/** The text of the first link on the page to `target`, or null. */
export function linkTextTo(page: StoredBodyPage, target: string): string | null {
  const want = linkIdentity(target);
  if (want === null) return null;
  const $ = load(page.html);
  $('script, style, noscript, template').remove();
  let found: string | null = null;
  $('a[href]').each((_, el) => {
    if (found !== null) return;
    const href = ($(el).attr('href') ?? '').trim();
    // A link to a place on the same page (`#`) or a script names no page.
    if (href === '' || href.startsWith('#') || /^(?:javascript|mailto|tel):/i.test(href)) return;
    let absolute: string;
    try {
      absolute = new URL(href, page.url).href;
    } catch {
      return;
    }
    if (linkIdentity(absolute) !== want) return;
    const node = $(el);
    const label =
      cleanLinkQuote(node.text()) ??
      cleanLinkQuote(node.attr('aria-label') ?? '') ??
      cleanLinkQuote(node.attr('title') ?? '') ??
      cleanLinkQuote(node.find('img[alt]').first().attr('alt') ?? '');
    if (label !== null) found = label;
  });
  return found;
}

/** The page's own heading, else its title or main subheading: the name it gives itself. */
function headingOf(page: StoredBodyPage): string | null {
  const $ = load(page.html);
  $('script, style, noscript, template').remove();
  const selectors = [
    'main h1, [role="main"] h1',
    'h1',
    'title',
    'main h2, [role="main"] h2, article h2',
    'h2',
  ] as const;
  for (const selector of selectors) {
    const nodes = $(selector).toArray();
    for (const node of nodes) {
      if (selector !== 'title' && $(node).closest(HEADING_EXCLUDED).length > 0) continue;
      const quote = cleanLinkQuote($(node).text());
      if (quote !== null) return quote;
    }
    if (selector === 'title') {
      for (const metaSelector of ['meta[property="og:title"]', 'meta[name="twitter:title"]']) {
        const quote = cleanLinkQuote($(metaSelector).first().attr('content') ?? '');
        if (quote !== null) return quote;
      }
    }
  }
  return null;
}

type LinkProof = {
  readonly sourceUrl: string;
  readonly quote: string;
  readonly checkedAt: string;
  /** True when no page links to the target and the quote is the target's own heading. */
  readonly fromHeading: boolean;
};

/**
 * The proof of a link to `target`: the first other page of the body, then the site's home
 * page, then the target itself, that links to it, with the link text as quote. When none does, the
 * target's own heading on the target page.
 */
export function linkProof(
  target: string,
  candidates: readonly StoredBodyPage[],
  targetPage: StoredBodyPage | undefined,
): LinkProof | null {
  const want = linkIdentity(target);
  const isTarget = (page: StoredBodyPage): boolean =>
    page.url === target || (want !== null && linkIdentity(page.url) === want);
  const ordered = [
    ...candidates.filter((p) => !isTarget(p)),
    ...candidates.filter((p) => isTarget(p)),
  ];
  for (const page of ordered) {
    const quote = linkTextTo(page, target);
    if (quote !== null) {
      return { sourceUrl: page.url, quote, checkedAt: page.checkedAt, fromHeading: false };
    }
  }
  const resolvedTarget = targetPage ?? candidates.find((p) => isTarget(p));
  if (resolvedTarget === undefined) return null;
  const heading = headingOf(resolvedTarget);
  return heading === null
    ? null
    : {
        sourceUrl: resolvedTarget.url,
        quote: heading,
        checkedAt: resolvedTarget.checkedAt,
        fromHeading: true,
      };
}

// ---------------------------------------------------------------------------------------------
// The facts of all bodies

/** `pay_kind` from the stated pay and its quote (7.2): derived, never asked. */
export function payKindOf(
  cents: number,
  period: string,
  quote: string,
): 'per_meeting' | 'none' | 'salary' | 'stipend' | null {
  if (period === 'meeting') return 'per_meeting';
  if (cents === 0) return 'none';
  if (/salary/i.test(quote)) return 'salary';
  if (/stipend/i.test(quote)) return 'stipend';
  return null;
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when a date written at any precision lies before `today` at that precision. */
function before(written: string, today: string): boolean {
  return written < today.slice(0, written.length);
}

/** True when a date written at any precision lies after `today` at that precision. */
function after(written: string, today: string): boolean {
  return written > today.slice(0, written.length);
}

const FOOTER_COPYRIGHT_LINE_RE =
  /(?:©|&copy;|\(c\)|\bcopyright\b|\ball\s+rights\s+reserved\b|\bpowered\s+by\b|\bsite\s+by\b|\blast\s+(?:updated|modified)\b)[^\n.;]{0,120}/giu;

const EXPLICIT_TERM_WORD_RE =
  /\b(?:term|expires?|exp\.?|ending|ends|through|thru|until|re-?elected|elected|appointed|sworn)\b/iu;

/** Removes footer copyright / site-update segments so footer years never serve as currency proof. */
function stripFooterCopyrightText(raw: string): string {
  return raw.replace(FOOTER_COPYRIGHT_LINE_RE, ' ').replace(/\s+/gu, ' ').trim();
}

function isPureFooterCopyrightQuote(quote: string | null | undefined): boolean {
  if (quote === null || quote === undefined || quote.trim() === '') return false;
  if (EXPLICIT_TERM_WORD_RE.test(quote)) return false;
  return FOOTER_COPYRIGHT_LINE_RE.test(quote);
}

function mentionsExplicitElectionYear(text: string, year: number): boolean {
  const cleaned = stripFooterCopyrightText(text);
  if (cleaned === '') return false;
  const y = String(year);
  const explicitPatterns = [
    new RegExp(
      `\\b(?:re-?elected|elected|election|general\\s+election|municipal\\s+election|primary\\s+election|sworn\\s+in|took\\s+office|assumed\\s+office|term\\s+(?:began|begins|start(?:s|ed)?|of))\\b[^.\\n]{0,40}\\b${y}\\b`,
      'iu',
    ),
    new RegExp(
      `\\b${y}\\b[^.\\n]{0,30}\\b(?:election|general\\s+election|municipal\\s+election|term|elected)\\b`,
      'iu',
    ),
    new RegExp(`\\b${y}\\s*[-–—]\\s*20\\d{2}\\b`, 'u'),
  ];
  return explicitPatterns.some((re) => re.test(cleaned));
}

export type MemberCurrencyInput = {
  readonly memberName: string;
  readonly termEnd: string | null;
  readonly termQuote?: string | null;
  readonly memberQuote?: string | null;
  readonly explicitElectionYear?: number | null;
  readonly lastRegularElectionYear?: number | null;
  readonly latestMinutesDate?: string | null;
  readonly certifiedOrStateListNames?: readonly string[] | null;
  readonly today: string;
  readonly checkedAt: string;
};

export type MemberCurrencyResult = {
  readonly currency_status: MemberCurrencyStatus;
  readonly currency_proof: MemberCurrencyProof | null;
  readonly seen_on: string | null;
};

const MINUTES_FRESHNESS_MAX_DAYS = 60;
const MS_PER_DAY = 86_400_000;

/**
 * Classifies a board-page member under the 4-proof currency rule:
 * 1. `future_term_end`: explicit term end date >= today (never a footer copyright year).
 * 2. `election_year_match`: explicit election year matching the body's last regular vote year (ignoring footer years).
 * 3. `recent_minutes_60d`: board appears in meeting minutes dated within the last 60 days (<= 60 days before today).
 * 4. `certified_or_state_list`: same normalized person name verified in a certified result or state official list.
 * Without any of the 4 proofs, marks the member `seen_on_day` with `currency_proof: null` and `seen_on: checkedAtDate`.
 */
export function classifyMemberCurrency(input: MemberCurrencyInput): MemberCurrencyResult {
  const today = IsoDateSchema.parse(input.today);
  const checkedAtDate = IsoDateSchema.safeParse(input.checkedAt.slice(0, 10)).success
    ? input.checkedAt.slice(0, 10)
    : today;

  // Proof 1: explicit future (or same-day) term end date, excluding footer copyright years.
  if (
    input.termEnd !== null &&
    WrittenDateSchema.safeParse(input.termEnd).success &&
    !before(input.termEnd, today) &&
    !isPureFooterCopyrightQuote(input.termQuote)
  ) {
    return {
      currency_status: 'current',
      currency_proof: 'future_term_end',
      seen_on: null,
    };
  }

  // Proof 2: explicit election year matching the body's last regular election year (ignoring footer years).
  if (
    input.lastRegularElectionYear !== undefined &&
    input.lastRegularElectionYear !== null &&
    Number.isInteger(input.lastRegularElectionYear)
  ) {
    const targetYear = input.lastRegularElectionYear;
    const explicitMatch = input.explicitElectionYear === targetYear;
    const quoteMatch =
      (input.termQuote != null && mentionsExplicitElectionYear(input.termQuote, targetYear)) ||
      (input.memberQuote != null && mentionsExplicitElectionYear(input.memberQuote, targetYear));
    if (explicitMatch || quoteMatch) {
      return {
        currency_status: 'current',
        currency_proof: 'election_year_match',
        seen_on: null,
      };
    }
  }

  // Proof 3: board appears in meeting minutes dated within the last 60 days.
  if (
    input.latestMinutesDate !== undefined &&
    input.latestMinutesDate !== null &&
    IsoDateSchema.safeParse(input.latestMinutesDate.slice(0, 10)).success
  ) {
    const minutesDay = input.latestMinutesDate.slice(0, 10);
    const diffDays = Math.floor(
      (Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${minutesDay}T00:00:00.000Z`)) /
        MS_PER_DAY,
    );
    if (diffDays >= 0 && diffDays <= MINUTES_FRESHNESS_MAX_DAYS) {
      return {
        currency_status: 'current',
        currency_proof: 'recent_minutes_60d',
        seen_on: null,
      };
    }
  }

  // Proof 4: same normalized person name verified in a certified result or state official list.
  const verifiedNames = input.certifiedOrStateListNames ?? [];
  if (verifiedNames.length > 0) {
    const parsedMember = memberName(input.memberName);
    if (parsedMember !== null && memberMatchesCertifiedWinner(parsedMember, verifiedNames)) {
      return {
        currency_status: 'current',
        currency_proof: 'certified_or_state_list',
        seen_on: null,
      };
    }
  }

  return {
    currency_status: 'seen_on_day',
    currency_proof: null,
    seen_on: checkedAtDate,
  };
}

/** True when a printed term end runs strictly past `termStartsOn` at its stated precision. */
export function termRunsPastStart(termEnd: string | null, termStartsOn: string): boolean {
  if (termEnd === null || termEnd === '') return false;
  return termEnd > termStartsOn.slice(0, termEnd.length);
}

function normalizedTextHash(html: string): string {
  const normalized = extractHtmlText(html).normalize('NFC').replace(/\s+/g, ' ').trim();
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

/**
 * True when `page` carries a pre-term-start baseline proving the page existed before `termStartsOn`:
 * - the page itself was last checked before `termStartsOn`, OR
 * - a saved pre-handover snapshot hash (`priorContentSha256`) captured before `termStartsOn` exists, OR
 * - explicit change tracking (`lastChangedAt`) places the last change before `termStartsOn`.
 *
 * Without a pre-term-start baseline, holding the page would blank out December-start boards or
 * newly crawled pages that have already been updated for the new term.
 */
export function hasPreTermStartBaseline(page: StoredBodyPage, termStartsOn: string): boolean {
  if (page.checkedAt.slice(0, 10) < termStartsOn) return true;
  const hasUsablePrior =
    page.priorContentSha256 !== undefined &&
    page.priorContentSha256 !== null &&
    (page.priorCapturedAt === undefined ||
      page.priorCapturedAt === null ||
      page.priorCapturedAt.slice(0, 10) < termStartsOn);
  if (hasUsablePrior) return true;
  if (
    page.lastChangedAt !== undefined &&
    page.lastChangedAt !== null &&
    page.lastChangedAt.slice(0, 10) < termStartsOn
  ) {
    return true;
  }
  return false;
}

/**
 * True when `page` carries proof that its content changed on or after `termStartsOn` (`YYYY-MM-DD`):
 * - checked on/after `termStartsOn`, AND
 * - either differs in content hash from a pre-handover snapshot (`priorContentSha256`), OR
 * - carries a `lastChangedAt` timestamp on/after `termStartsOn`.
 */
export function pageChangedAfterTermStart(page: StoredBodyPage, termStartsOn: string): boolean {
  if (page.checkedAt.slice(0, 10) < termStartsOn) return false;
  const hasUsablePrior =
    page.priorContentSha256 !== undefined &&
    page.priorContentSha256 !== null &&
    (page.priorCapturedAt === undefined ||
      page.priorCapturedAt === null ||
      page.priorCapturedAt.slice(0, 10) < termStartsOn);
  if (hasUsablePrior) {
    const currentHash = page.contentSha256 ?? normalizedTextHash(page.html);
    if (currentHash === page.priorContentSha256) return false;
    if (page.lastChangedAt !== undefined && page.lastChangedAt !== null) {
      return page.lastChangedAt.slice(0, 10) >= termStartsOn;
    }
    return true;
  }
  if (page.lastChangedAt !== undefined && page.lastChangedAt !== null) {
    return page.lastChangedAt.slice(0, 10) >= termStartsOn;
  }
  return false;
}

/** True when `member` names the same person as one of `certifiedWinners` (without conflicting suffixes). */
export function memberMatchesCertifiedWinner(
  member: Pick<BodyMember, 'name'>,
  certifiedWinners: readonly string[],
): boolean {
  for (const winner of certifiedWinners) {
    const parsed = memberName(winner);
    if (parsed === null) continue;
    if (
      member.name.suffix !== null &&
      parsed.name.suffix !== null &&
      member.name.suffix !== parsed.name.suffix
    ) {
      continue;
    }
    if (namesShareKey(member.name, parsed.name)) return true;
  }
  return false;
}

/**
 * True for a partial-turnover multi-seat board when sitting page members who did NOT lose in the
 * recent election, combined with the certified election winners, fit within the known board size
 * (`<= seats`). Keeps incumbents whose seats were not up while still holding defeated members.
 */
export function canKeepNonLosingIncumbents(input: {
  readonly members: readonly Pick<BodyMember, 'name' | 'termEnd'>[];
  readonly recentTermStart: RecentOfficeTermStart | undefined;
  readonly seats: number;
  readonly isPlaceholder?: boolean;
}): boolean {
  const { members, recentTermStart, seats, isPlaceholder } = input;
  if (recentTermStart === undefined) return false;
  if (isPlaceholder === true || seats <= 1) return false;
  const winners = recentTermStart.certifiedWinners;
  if (winners === undefined || winners.length === 0) return false;

  const losers = recentTermStart.certifiedLosers;
  const nonLosing = members.filter(
    (member) =>
      memberMatchesCertifiedWinner(member, winners) ||
      losers === undefined ||
      !memberMatchesCertifiedWinner(member, losers),
  );

  const uniqueWinners: NonNullable<ReturnType<typeof memberName>>[] = [];
  for (const winner of winners) {
    const parsed = memberName(winner);
    if (parsed === null) continue;
    const alreadyCounted = uniqueWinners.some(
      (existing) =>
        (existing.name.suffix === null ||
          parsed.name.suffix === null ||
          existing.name.suffix === parsed.name.suffix) &&
        namesShareKey(existing.name, parsed.name),
    );
    if (!alreadyCounted) uniqueWinners.push(parsed);
  }
  if (uniqueWinners.length === 0) return false;

  let unmatchedWinners = 0;
  for (const winner of uniqueWinners) {
    const onPage = nonLosing.some((member) =>
      memberMatchesCertifiedWinner(member, [winner.name.full]),
    );
    if (!onPage) unmatchedWinners += 1;
  }
  return nonLosing.length + unmatchedWinners <= seats;
}

/**
 * Post-election undated-page guard: for an office that had a recent regular election whose new term
 * has begun (`today >= (enforcedOn ?? termStartsOn)`), holds a page member without a printed term
 * running past `termStartsOn` ONLY when a pre-term-start baseline exists and the page has not
 * changed on/after `termStartsOn` (unless an official certified result names the person or
 * partial-turnover non-losing incumbents plus certified winners fit within the board size).
 */
export function shouldHoldPostElectionPageMember(input: {
  readonly member: Pick<BodyMember, 'name' | 'termEnd'>;
  readonly page: StoredBodyPage;
  readonly recentTermStart: RecentOfficeTermStart | undefined;
  readonly today: string;
  readonly keepNonLosingIncumbents?: boolean;
}): boolean {
  const { member, page, recentTermStart, today, keepNonLosingIncumbents } = input;
  if (recentTermStart === undefined) return false;
  if (recentTermStart.electionDate > today) return false;
  const enforcedOn = recentTermStart.enforcedOn ?? recentTermStart.termStartsOn;
  if (today < enforcedOn) return false;
  if (termRunsPastStart(member.termEnd, recentTermStart.termStartsOn)) return false;
  const changeCutoff = recentTermStart.changeAfter ?? recentTermStart.termStartsOn;
  if (recentTermStart.requirePostMeetingChangeOrTerm === true) {
    if (pageChangedAfterTermStart(page, changeCutoff)) return false;
  } else {
    if (!hasPreTermStartBaseline(page, recentTermStart.termStartsOn)) return false;
    if (pageChangedAfterTermStart(page, changeCutoff)) return false;
  }
  if (
    recentTermStart.certifiedWinners !== undefined &&
    memberMatchesCertifiedWinner(member, recentTermStart.certifiedWinners)
  ) {
    return false;
  }
  if (
    keepNonLosingIncumbents === true &&
    !(
      recentTermStart.certifiedLosers !== undefined &&
      memberMatchesCertifiedWinner(member, recentTermStart.certifiedLosers)
    )
  ) {
    return false;
  }
  return true;
}

function normalizedMemberSuffix(suffix: string | null | undefined): string | null {
  if (suffix === null || suffix === undefined) return null;
  const cleaned = suffix
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '');
  return cleaned === '' ? null : cleaned;
}

/** Trailing status/term words sometimes attached to parsed roster names (`Jane Doe Elected`). */
const TRAILING_NAME_STATUS_RE =
  /(?:\s*[-–—,:]\s*|\s+)(?:Elected|Appointed|Term\s+ends(?:\s*:?.*)?)$/iu;

/**
 * Member title glued directly to the end of a person's name with a lowercase-to-uppercase boundary
 * (`Jane SampleMayor`, `John DoeCouncilmember`, `Mary SmithBoard Member`). Never matches normal
 * surnames like `McDonald` or `DeVries`.
 */
const GLUED_MEMBER_TITLE_RE =
  /(?<=[\p{Ll}])(?:(?:Vice|Deputy|Acting|Interim)\s+)?(?:Mayor(?:\s+Pro[- ]?Tem(?:pore)?)?|Council[- ]?(?:Members?|M[ae]n|Wom[ae]n|Persons?|lors?|ors?)|Councilmembers?|Alder(?:m[ae]n|wom[ae]n|persons?)?|Select(?:m[ae]n|wom[ae]n|persons?)|Selectboard(?:\s+Member)?|Commissioners?|Supervisors?|Trustees?|Directors?|Board\s+Members?|Members?|Presidents?(?:\s+Pro[- ]?Tem(?:pore)?)?|Chair(?:man|woman|person)?(?:\s+Pro[- ]?Tem(?:pore)?)?|Secretary(?:\s*[-/&]\s*Treasurer)?|Treasurer|Clerk|Moderator|Regent|Freeholder|Elected|Appointed|Term\s+Ends?)$/u;

/**
 * Cleans trailing status words (`Elected`, `Appointed`, `Term ends`) and glued capitalized member
 * titles (`small letter` immediately followed by `Capital` title word) off a roster member name.
 */
export function cleanBodyMemberName(raw: string): string {
  let out = raw.replace(/\s+/gu, ' ').trim();
  for (let i = 0; i < 3; i += 1) {
    const afterGlued = out.replace(GLUED_MEMBER_TITLE_RE, '').trim();
    const candidate = afterGlued !== '' ? afterGlued : out;
    const afterStatus =
      candidate.split(/\s+/u).length >= 3
        ? candidate.replace(TRAILING_NAME_STATUS_RE, '').trim()
        : candidate;
    const next = afterStatus !== '' ? afterStatus : candidate;
    if (next === out) break;
    out = next;
  }
  return out;
}

const DIRECTION_PREFIX_RE =
  /^(?:north|south|east|west|central|northeast|northwest|southeast|southwest|northern|southern|eastern|western)\s+(.+)$/iu;

const GENERIC_UNIT_WORDS: ReadonlySet<string> = new Set([
  'city',
  'town',
  'village',
  'borough',
  'township',
  'county',
  'parish',
  'municipality',
  'municipal',
  'district',
  'public',
  'utility',
  'school',
  'schools',
  'unified',
  'independent',
  'consolidated',
  'community',
  'regional',
  'special',
  'water',
  'fire',
  'protection',
  'sanitation',
  'sewer',
  'hospital',
  'health',
  'park',
  'recreation',
  'library',
  'conservation',
  'soil',
  'flood',
  'control',
  'authority',
  'board',
  'council',
  'commission',
  'commissioner',
  'commissioners',
  'trustee',
  'trustees',
  'director',
  'directors',
  'supervisor',
  'supervisors',
  'member',
  'members',
  'mayor',
  'education',
  'governing',
  'body',
  'of',
  'the',
  'and',
  'for',
]);

function distinctiveUnitWords(names: readonly string[]): ReadonlySet<string> {
  const words = new Set<string>();
  for (const name of names) {
    for (const token of name.toLowerCase().match(/[a-z]+/gu) ?? []) {
      if (token.length >= 3 && !GENERIC_UNIT_WORDS.has(token)) {
        words.add(token);
      }
    }
  }
  return words;
}

/**
 * True when a parsed roster "name" is actually a geographic sub-area formed from a direction plus
 * distinctive word(s) of the unit's own name (e.g. `North Kitsap`, `South Kitsap`, `Central Kitsap`
 * on `Kitsap Public Utility District`).
 */
export function isUnitDirectionPlaceName(fullName: string, unitNames: readonly string[]): boolean {
  const match = DIRECTION_PREFIX_RE.exec(fullName.replace(/\s+/gu, ' ').trim());
  if (match?.[1] === undefined) return false;
  const restTokens = match[1].toLowerCase().match(/[a-z]+/gu) ?? [];
  if (restTokens.length === 0 || restTokens.length > 2) return false;
  const unitWords = distinctiveUnitWords(unitNames);
  if (unitWords.size === 0) return false;
  return restTokens.every((token) => unitWords.has(token));
}

function memberKey(member: BodyMember): string {
  return nameKey(member.name.first, member.name.last) ?? member.name.full.toLowerCase();
}

/** How much a reading of a member states: the one stating more is kept. */
function richness(member: BodyMember): number {
  return (
    (member.seat === null ? 0 : 4) +
    (member.termEnd === null ? 0 : 2) +
    (member.termStart === null ? 0 : 1) +
    (member.memberPage === null ? 0 : 1)
  );
}

const ROLE_ORDER: readonly GoverningBodyRole[] = [
  'members',
  'home',
  'meetings',
  'compensation',
  'contact',
];

class FactSink {
  readonly facts: Fact[] = [];
  readonly seen = new Set<string>();
  readonly origin: StageId;

  constructor(origin: StageId) {
    this.origin = origin;
  }

  add(
    office: string,
    field: string,
    value: Fact['value'],
    evidence: Omit<Evidence, 'kind' | 'value' | 'rule_citation'>,
  ) {
    const key = [office, field, canonicalJson(value), evidence.source_url, evidence.quote].join(
      '|',
    );
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.facts.push({
      table: 'offices',
      key: office,
      field,
      value,
      evidence: { kind: 'page', value, rule_citation: null, ...evidence },
      origin: this.origin,
    });
  }
}

function asFactValue(value: BodyFinding['value']): Fact['value'] {
  return Array.isArray(value) ? [...(value as readonly string[])] : (value as Fact['value']);
}

/**
 * Every body's facts, members and listed members, and the pages code did not read. Pages are read
 * in the order members, home, meetings, compensation, contact; a member read on two pages keeps the
 * reading that states more. A member whose term ended before today, or starts after it, is not a
 * current member and is counted only.
 */
export function bodyFacts(input: BodyFactsInput): BodyFactsOutput {
  const sink = new FactSink(input.origin ?? BODY_FACTS_ORIGIN);
  const members: BodyMemberRow[] = [];
  const listed: ListedMemberRow[] = [];
  const unread: string[] = [];
  const zeroYields: BodyZeroYield[] = [];
  const counts: Record<string, number> = {};
  const bump = (name: string, by = 1) => {
    counts[name] = (counts[name] ?? 0) + by;
  };
  const officesByUnit = new Map<string, BodyOffice[]>();
  for (const office of input.offices) {
    const list = officesByUnit.get(office.jurisdictionKey) ?? [];
    list.push(office);
    officesByUnit.set(office.jurisdictionKey, list);
  }
  const pagesByIdentity = new Map<string, StoredBodyPage>();
  for (const [url, page] of input.pages) {
    const id = linkIdentity(url);
    if (id !== null && !pagesByIdentity.has(id)) pagesByIdentity.set(id, page);
  }
  const storedPage = (url: string): StoredBodyPage | undefined => {
    const exact = input.pages.get(url);
    if (exact !== undefined) return exact;
    const id = linkIdentity(url);
    return id === null ? undefined : pagesByIdentity.get(id);
  };

  for (const body of [...input.bodies].sort((a, b) => byString(a.unit_key, b.unit_key))) {
    bump('bodies');
    const unitOffices = officesByUnit.get(body.unit_key) ?? [];
    const matched = resolveBodyOffices(body, unitOffices);
    const bodyOffices = matched.offices;
    const mayorOffices = unitOffices.filter((o) => o.officeTypeId === ROLE_OFFICE_TYPES.mayor);
    if (matched.resolved) bump('bodies_office_type_resolved');
    if (bodyOffices.length === 0) bump('bodies_no_offices');

    const pages = [...body.pages].sort(
      (a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role),
    );
    const reads: { read: BodyPageRead; stored: StoredBodyPage; role: GoverningBodyRole }[] = [];
    for (const page of pages) {
      const stored = storedPage(page.url);
      if (stored === undefined) {
        bump('pages_not_fetched');
        continue;
      }
      const [only] = bodyOffices;
      const age = Date.parse(input.today) - Date.parse(stored.checkedAt.slice(0, 10));
      const districtBoard =
        bodyOffices.length === 1 &&
        only?.officeTypeId === 'special-district-other' &&
        only.seats === 5 &&
        only.label === null &&
        stored.checkedUnit === body.unit_key &&
        stored.url === page.url &&
        page.role === 'members' &&
        page.page_kind === 'roster' &&
        age >= 0 &&
        age <= 30 * 86400000
          ? only.districtBoard
          : undefined;
      // Recheck the supported templates before the next spring turnover.
      const schoolBoard =
        bodyOffices.length === 1 &&
        only?.schoolBoard &&
        only.officeTypeId === 'school-board' &&
        body.office_type_ids.length === 1 &&
        [
          'unit_website',
          'census_listing',
          'registry',
          'nces',
          'state_directory',
          'dotgov',
        ].includes(body.found_via) &&
        (page.role === 'members' || page.role === 'home') &&
        stored.checkedUnit === body.unit_key &&
        stored.url === page.url &&
        age >= 0 &&
        age <= 7 * 86400000 &&
        input.today >= '2026-12-20' &&
        input.today < '2027-04-01' &&
        new URL(page.url).host.replace(/^www\./, '') ===
          new URL(body.site).host.replace(/^www\./, '') &&
        !/(?:archive|minutes|agenda|candidate|former|election|past|histor|foundation|alumni|pta|pto|booster|student|(?<!school[-_/ ])committee|\b20\d{2}\b)/i.test(
          new URL(page.url).pathname + new URL(page.url).search,
        )
          ? {
              seats: only.seats,
              districtNumber: only.label !== null && /^district \d+$/i.test(only.label),
            }
          : undefined;
      const winnerKey = winnerKeyForBody(body, bodyOffices, input.winnerKeys);
      const read = readBodyPage({
        ...(schoolBoard ? { schoolBoard } : {}),
        ...(districtBoard
          ? { districtBoard: { district: districtBoard, recent: age <= 7 * 86400000 } }
          : {}),
        ...(winnerKey ? { winnerKey } : {}),
        url: page.url,
        html: stored.html,
        role: page.role,
        today: input.today,
      });
      for (const [name, n] of Object.entries(read.counts)) bump(name, n);
      bump('pages_read');
      if (readByCode(read)) bump('pages_code');
      else {
        bump('pages_unread');
        unread.push(page.url);
      }
      reads.push({ read, stored, role: page.role });
    }

    // A second board list must agree before it can supplement an empty
    // office. Never merge fragments across pages into a new school board.
    const schoolLists = reads.filter((r) => r.read.family === 'school_board');
    const skipSchool =
      schoolLists.length > 0 &&
      (reads.some((r) => r.read.family !== 'school_board' && r.read.members.length > 0) ||
        new Set(
          schoolLists.map((r) =>
            JSON.stringify(
              r.read.members
                .map((m) => JSON.stringify([m.name.full, m.title, m.termEnd]))
                .sort(byString),
            ),
          ),
        ).size > 1);
    // Members, one reading per person. Within a single page, keep two people who share a
    // first+last key when they carry distinct generational suffixes (e.g. father and son Jr.).
    // Members, one reading per person.
    const unitNamePool = [body.name, ...unitOffices.map((o) => o.title)].filter(
      (s): s is string => s !== undefined,
    );
    const chosen = new Map<string, { member: BodyMember; stored: StoredBodyPage }>();
    const disambiguatedSuffixes = new Map<string, Set<string>>();
    for (const { read } of reads) {
      if (skipSchool && read.family === 'school_board') continue;
      const suffixesByBase = new Map<string, Set<string | null>>();
      for (const member of read.members) {
        const base = memberKey(member);
        const set = suffixesByBase.get(base) ?? new Set<string | null>();
        set.add(normalizedMemberSuffix(member.name.suffix));
        suffixesByBase.set(base, set);
      }
      for (const [base, suffixes] of suffixesByBase) {
        if (suffixes.size <= 1) continue;
        const ordered = [...suffixes].sort((a, b) =>
          a === null ? -1 : b === null ? 1 : a.localeCompare(b),
        );
        const extra = disambiguatedSuffixes.get(base) ?? new Set<string>();
        for (const suf of ordered.slice(1)) {
          if (suf !== null) extra.add(suf);
        }
        disambiguatedSuffixes.set(base, extra);
      }
    }
    const targetCountyForGuard = input.sameNameCounty?.unitCounty.get(body.unit_key);
    const guardProvenHosts = input.sameNameCounty?.provenHostsByUnit?.get(body.unit_key);
    for (const { read, stored } of reads) {
      if (skipSchool && read.family === 'school_board') continue;
      if (
        input.sameNameCounty !== undefined &&
        targetCountyForGuard !== undefined &&
        read.members.length > 0
      ) {
        const countyCheck = verifySameNameCountyPage({
          state: input.sameNameCounty.state,
          bodyName: body.name,
          targetCounty: targetCountyForGuard,
          pageUrl: stored.url,
          pageText: extractHtmlText(stored.html),
          sameNameIndex: input.sameNameCounty.index,
          ...(guardProvenHosts !== undefined ? { provenHosts: guardProvenHosts } : {}),
          ...(input.sameNameCounty.stateCounties !== undefined
            ? { stateCounties: input.sameNameCounty.stateCounties }
            : {}),
        });
        if (!countyCheck.accepted) {
          bump('same_name_county_rejected');
          continue;
        }
      }
      for (const rawMember of read.members) {
        bump('members_read');
        const cleanedFull = cleanBodyMemberName(rawMember.name.full);
        let member = rawMember;
        if (cleanedFull !== rawMember.name.full) {
          const reparsed = holderName(cleanedFull);
          if (reparsed === null) {
            bump('members_cleaned_unreadable');
            continue;
          }
          bump('members_name_cleaned');
          member = { ...rawMember, name: reparsed };
        }
        if (isUnitDirectionPlaceName(member.name.full, unitNamePool)) {
          bump('members_place_name_held');
          continue;
        }
        const base = memberKey(member);
        const suf = normalizedMemberSuffix(member.name.suffix);
        const key =
          suf !== null && disambiguatedSuffixes.get(base)?.has(suf) === true
            ? `${base}|${suf}`
            : base;
        const earlier = chosen.get(key);
        if (earlier === undefined || richness(member) > richness(earlier.member)) {
          chosen.set(key, { member, stored });
        }
      }
    }

    // Live promotion of four-check-verified `routeAndCheckPages` outputs for eligible
    // general-purpose and school-board bodies when template-specific `readBodyPage` extracted
    // zero members (or to corroborate known official lists without overwriting existing rows).
    const bodyState =
      input.state ??
      input.sameNameCounty?.state ??
      bodyOffices[0]?.slug.slice(0, 2).toUpperCase() ??
      unitOffices[0]?.slug.slice(0, 2).toUpperCase();
    const corroboratedForBody = [
      ...(input.winnerKeys?.get(body.unit_key)?.winners ?? []),
      ...(input.certifiedOrStateListNamesByOffice?.get(body.unit_key) ?? []),
      ...bodyOffices.flatMap((o) => [
        ...(input.winnerKeys?.get(o.slug)?.winners ?? []),
        ...(input.certifiedOrStateListNamesByOffice?.get(o.slug) ?? []),
      ]),
    ];
    if (
      !skipSchool &&
      bodyState !== undefined &&
      /^[A-Z]{2}$/u.test(bodyState) &&
      bodyOffices.length > 0 &&
      (chosen.size === 0 || corroboratedForBody.length > 0)
    ) {
      const storedBodyPages = pages
        .map((page) => {
          const stored = storedPage(page.url);
          return stored === undefined ? null : { page, stored };
        })
        .filter(
          (item): item is { page: GoverningBodyPage; stored: StoredBodyPage } => item !== null,
        );
      const onlyBodyOffice = bodyOffices.length === 1 ? bodyOffices[0] : undefined;
      const isPlaceholderBody =
        onlyBodyOffice !== undefined &&
        onlyBodyOffice.seats === 1 &&
        input.placeholderBodies?.has(onlyBodyOffice.slug) === true;
      const routerResult = extractVerifiedPageRouterMembers({
        body,
        state: bodyState,
        bodyOffices,
        unitOffices,
        storedPages: storedBodyPages,
        siteHomePage: storedPage(body.site),
        county: targetCountyForGuard ?? null,
        sameNameElsewhere: targetCountyForGuard !== undefined,
        corroboratedNames: corroboratedForBody,
        isPlaceholder: isPlaceholderBody,
        placeholderMaxSeats: PLACEHOLDER_BODY_MAX_SEATS,
        safePlaceholderHtml: isSafePlaceholderRosterPage,
      });
      if (routerResult.diagnostics.eligible && routerResult.diagnostics.pagesSent > 0) {
        bump('page_router_bodies_evaluated');
        if (routerResult.diagnostics.rowsKept > 0) {
          bump('page_router_rows_kept', routerResult.diagnostics.rowsKept);
        }
        if (routerResult.diagnostics.rejectedHost > 0) {
          bump('page_router_rejected_host', routerResult.diagnostics.rejectedHost);
        }
        if (routerResult.diagnostics.rejectedPii > 0) {
          bump('page_router_rejected_pii', routerResult.diagnostics.rejectedPii);
        }
        if (routerResult.diagnostics.rejectedMenu > 0) {
          bump('page_router_rejected_menu', routerResult.diagnostics.rejectedMenu);
        }
        if (routerResult.diagnostics.rejectedOverSeats > 0) {
          bump('page_router_rejected_over_seats', routerResult.diagnostics.rejectedOverSeats);
        }
        if (routerResult.diagnostics.rejectedUnconfirmed > 0) {
          bump('page_router_rejected_unconfirmed', routerResult.diagnostics.rejectedUnconfirmed);
        }
      }
      const hadExistingMembers = chosen.size > 0;
      for (const promoted of routerResult.members) {
        // Never overwrite template-specific `readBodyPage` rows; only add corroborated rows when
        // `readBodyPage` already populated the body, or seat open boards when `chosen` was empty.
        if (hadExistingMembers && !promoted.corroborated) continue;
        if (input.sameNameCounty !== undefined && targetCountyForGuard !== undefined) {
          const countyCheck = verifySameNameCountyPage({
            state: input.sameNameCounty.state,
            bodyName: body.name,
            targetCounty: targetCountyForGuard,
            pageUrl: promoted.stored.url,
            pageText: extractHtmlText(promoted.stored.html),
            sameNameIndex: input.sameNameCounty.index,
            ...(guardProvenHosts !== undefined ? { provenHosts: guardProvenHosts } : {}),
            ...(input.sameNameCounty.stateCounties !== undefined
              ? { stateCounties: input.sameNameCounty.stateCounties }
              : {}),
          });
          if (!countyCheck.accepted) {
            bump('same_name_county_rejected');
            continue;
          }
        }
        const cleanedFull = cleanBodyMemberName(promoted.member.name.full);
        let member = promoted.member;
        if (cleanedFull !== member.name.full) {
          const reparsed = holderName(cleanedFull);
          if (reparsed === null) {
            bump('members_cleaned_unreadable');
            continue;
          }
          member = { ...member, name: reparsed };
        }
        if (isUnitDirectionPlaceName(member.name.full, unitNamePool)) {
          bump('members_place_name_held');
          continue;
        }
        const key = memberKey(member);
        if (chosen.has(key)) continue;
        chosen.set(key, { member, stored: promoted.stored });
        bump('page_router_members_promoted');
      }
    }
    const officeCandidates = new Map<
      string,
      { member: BodyMember; stored: StoredBodyPage; seat: string | null }[]
    >();
    for (const { member, stored } of chosen.values()) {
      if (
        (member.termEnd !== null && before(member.termEnd, input.today)) ||
        (member.termStart !== null && after(member.termStart, input.today))
      ) {
        bump('members_not_current');
        continue;
      }
      if (member.unparsedTerm === true) {
        bump('members_unparsed_term');
        listed.push(listedRow(body.unit_key, member, stored, 'unparsed_term'));
        continue;
      }
      let placement: Placement =
        member.family === 'school_board' && bodyOffices.length === 1 && bodyOffices[0]?.schoolBoard
          ? { slug: bodyOffices[0].slug, seat: null }
          : member.family !== 'school_board' &&
              bodyOffices.length === 1 &&
              bodyOffices[0]?.schoolBoard &&
              bodyOffices[0].label !== null &&
              bodyOffices[0].jurisdictionDistrictLabel === true
            ? ({ listed: 'seat_unknown' } as const)
            : placeMember(member, bodyOffices, unitOffices);
      if (
        'listed' in placement &&
        placement.listed === 'seat_unknown' &&
        member.role === 'member' &&
        member.seat !== null &&
        bodyOffices.length === 1 &&
        bodyOffices[0] !== undefined &&
        effectiveOfficeLabel(bodyOffices[0]) === null &&
        PLACEHOLDER_SEAT_LABEL.test(member.seat.trim())
      ) {
        const onlyOffice = bodyOffices[0];
        const allowPlaceholder =
          onlyOffice.seats === 1 &&
          input.placeholderBodies?.has(onlyOffice.slug) === true &&
          PLACEHOLDER_PAGE_OFFICE_TYPES.has(onlyOffice.officeTypeId) &&
          isSafePlaceholderRosterPage(stored.html, onlyOffice.officeTypeId);
        const allowSizedUnlabeled =
          onlyOffice.seats > 1 && PLACEHOLDER_BODY_OFFICE_TYPES.has(onlyOffice.officeTypeId);
        if (allowPlaceholder || allowSizedUnlabeled) {
          placement = { slug: onlyOffice.slug, seat: member.seat };
        }
      }
      if ('listed' in placement) {
        listed.push(listedRow(body.unit_key, member, stored, placement.listed));
        continue;
      }
      const list = officeCandidates.get(placement.slug) ?? [];
      list.push({ member, stored, seat: placement.seat });
      officeCandidates.set(placement.slug, list);
    }

    // Two-per-ward councils (e.g. Illinois cities with 2 alderperson offices per ward):
    // seat each ward's pair ONLY when an official members/home page itself proves the ward
    // structure — every modeled ward printed with exactly 2 distinct names, no extra ward,
    // and no disagreement across structural readings or pages.
    const dualWards = dualWardOfficeMap(bodyOffices);
    const hasPlacedBoardMember = bodyOffices.some((o) => officeCandidates.has(o.slug));
    if (dualWards !== null && !hasPlacedBoardMember) {
      const rosterPages = reads.filter((r) => r.role === 'members' || r.role === 'home');
      const provenResults: {
        readonly stored: StoredBodyPage;
        readonly result: Extract<ReturnType<typeof proveDualWardRosterPage>, { kind: 'proven' }>;
      }[] = [];
      for (const { stored } of rosterPages) {
        const proof = proveDualWardRosterPage({
          html: stored.html,
          expectedWardCount: dualWards.size,
          today: input.today,
        });
        if (proof.kind === 'proven') {
          provenResults.push({ stored, result: proof });
        } else if (proof.kind === 'ward_count_mismatch') {
          bump('dual_ward_ward_count_mismatch');
        } else if (proof.kind === 'conflict') {
          bump('dual_ward_proof_conflict');
        }
      }
      if (provenResults.length > 0) {
        const pageSignatures = new Set(
          provenResults.map(({ result }) =>
            result.members
              .map((m) => `${String(m.ward)}:${m.nameKey}`)
              .sort(byString)
              .join(';'),
          ),
        );
        if (pageSignatures.size === 1) {
          const [firstProven] = provenResults;
          if (firstProven === undefined) continue;
          bump('dual_ward_pages_proven');
          const placedKeys = new Set<string>();
          for (const [ward, slugs] of dualWards) {
            const wardMembers = firstProven.result.members.filter((m) => m.ward === ward);
            const expiredCount = wardMembers.filter((m) => m.expired).length;
            if (expiredCount > 0) bump('members_not_current', expiredCount);
            const assigned = assignDualWardPair({
              slugs,
              members: wardMembers,
              ...(input.existingHolderKeysByOffice !== undefined
                ? { existingHolderKeysByOffice: input.existingHolderKeysByOffice }
                : {}),
            });
            for (const { slug, member: provenMember } of assigned) {
              placedKeys.add(provenMember.nameKey);
              const synthesized: BodyMember = {
                name: provenMember.name,
                role: 'member',
                title: `Ward ${String(ward)}`,
                seat: `Ward ${String(ward)}`,
                termStart: null,
                termEnd: provenMember.termEnd,
                memberPage: null,
                quote: provenMember.quote,
                termQuote: provenMember.termQuote,
                family: 'council_roster',
              };
              const list = officeCandidates.get(slug) ?? [];
              list.push({
                member: synthesized,
                stored: firstProven.stored,
                seat: `Ward ${String(ward)}`,
              });
              officeCandidates.set(slug, list);
            }
          }
          // Remove redundant `seat_unknown` listed entries for members just placed by ward proof.
          for (let i = listed.length - 1; i >= 0; i -= 1) {
            const row = listed[i];
            if (
              row === undefined ||
              row.unit_key !== body.unit_key ||
              row.reason !== 'seat_unknown'
            ) {
              continue;
            }
            const parsed = memberName(row.name);
            const key = parsed === null ? null : nameKey(parsed.name.first, parsed.name.last);
            if (key !== null && placedKeys.has(key)) {
              listed.splice(i, 1);
            }
          }
        } else {
          bump('dual_ward_proof_conflict');
        }
      }
    }

    const placed = new Map<string, BodyMemberRow[]>();
    for (const [slug, candidates] of officeCandidates) {
      const office = unitOffices.find((o) => o.slug === slug);
      const seats = office?.seats ?? 1;
      const isPlaceholder = seats === 1 && input.placeholderBodies?.has(slug) === true;
      const recentTermStart = input.recentTermStarts?.get(slug);
      const keepNonLosingIncumbents = canKeepNonLosingIncumbents({
        members: candidates.map((c) => c.member),
        recentTermStart,
        seats,
        isPlaceholder,
      });
      for (const { member, stored, seat } of candidates) {
        if (
          shouldHoldPostElectionPageMember({
            member,
            page: stored,
            recentTermStart,
            today: input.today,
            keepNonLosingIncumbents,
          })
        ) {
          bump('members_awaiting_page_update');
          listed.push(listedRow(body.unit_key, member, stored, 'awaiting_page_update'));
          continue;
        }
        const lastRegularElectionYear =
          input.lastRegularElectionYearByOffice?.get(slug) ??
          input.lastRegularElectionYearByOffice?.get(body.unit_key) ??
          (recentTermStart !== undefined
            ? Number.parseInt(recentTermStart.electionDate.slice(0, 4), 10)
            : null);
        const latestMinutesDate = input.latestMinutesDateByUnit?.get(body.unit_key) ?? null;
        const verifiedListNames = [
          ...(input.certifiedOrStateListNamesByOffice?.get(slug) ?? []),
          ...(input.certifiedOrStateListNamesByOffice?.get(body.unit_key) ?? []),
          ...(recentTermStart?.certifiedWinners ?? []),
          ...(input.winnerKeys?.get(slug)?.winners ?? []),
          ...(input.winnerKeys?.get(body.unit_key)?.winners ?? []),
        ];
        const currency = classifyMemberCurrency({
          memberName: member.name.full,
          termEnd: member.termEnd,
          termQuote: member.termQuote,
          memberQuote: member.quote,
          explicitElectionYear:
            member.termStart !== null ? Number.parseInt(member.termStart.slice(0, 4), 10) : null,
          lastRegularElectionYear: Number.isFinite(lastRegularElectionYear)
            ? lastRegularElectionYear
            : null,
          latestMinutesDate,
          certifiedOrStateListNames: verifiedListNames,
          today: input.today,
          checkedAt: stored.checkedAt,
        });
        bump(
          currency.currency_status === 'current'
            ? 'members_currency_current'
            : 'members_currency_seen_on_day',
        );
        const cleanName = cleanRowText(member.name.full, 200);
        if (cleanName === null) {
          bump('members_blank_name');
          continue;
        }
        const row = BodyMemberRowSchema.parse({
          office_key: slug,
          unit_key: body.unit_key,
          name: cleanName,
          first_name: cleanRowText(member.name.first, 100),
          middle_name: cleanRowText(member.name.middle, 100),
          last_name: cleanRowText(member.name.last, 100),
          suffix: member.name.suffix,
          nickname: cleanRowText(member.name.nickname, 100),
          role: member.role,
          title: cleanRowText(member.title, 200),
          seat_label: cleanRowText(seat, 60),
          since: member.termStart,
          term_end: member.termEnd,
          member_page: member.memberPage,
          source_url: stored.url,
          quote: cleanRowText(member.quote, 2000) ?? cleanName,
          term_quote: cleanRowText(member.termQuote, 2000),
          family: member.family,
          checked_at: stored.checkedAt,
          currency_status: currency.currency_status,
          currency_proof: currency.currency_proof,
          seen_on: currency.seen_on,
        });
        const list = placed.get(row.office_key) ?? [];
        list.push(row);
        placed.set(row.office_key, list);
      }
    }
    for (const [slug, rows] of placed) {
      const office = unitOffices.find((o) => o.slug === slug);
      const seats = office?.seats ?? 1;
      const sourceUrls = new Set(rows.map((r) => r.source_url));
      const onlyUrl = sourceUrls.size === 1 ? [...sourceUrls][0] : undefined;
      const onlyPage = onlyUrl === undefined ? undefined : input.pages.get(onlyUrl);
      const singlePagePlaceholder =
        seats === 1 &&
        office !== undefined &&
        onlyPage !== undefined &&
        input.placeholderBodies?.has(slug) === true &&
        PLACEHOLDER_PAGE_OFFICE_TYPES.has(office.officeTypeId) &&
        isSafePlaceholderRosterPage(onlyPage.html, office.officeTypeId) &&
        rows.length <= PLACEHOLDER_BODY_MAX_SEATS;
      if (rows.length <= seats || singlePagePlaceholder) {
        members.push(...rows);
        continue;
      }
      for (const row of rows) {
        listed.push(
          ListedMemberRowSchema.parse({
            unit_key: row.unit_key,
            name: row.name,
            title: row.title,
            seat_label: row.seat_label,
            reason: 'over_seats',
            source_url: row.source_url,
            checked_at: row.checked_at,
          }),
        );
      }
    }

    // Record zero-yield roster checks when a fetched members/home page yielded no placement.
    const rosterReads = reads.filter((r) => r.role === 'members' || r.role === 'home');
    let latestRosterChecked: string | null = null;
    for (const r of rosterReads) {
      if (latestRosterChecked === null || r.stored.checkedAt > latestRosterChecked) {
        latestRosterChecked = r.stored.checkedAt;
      }
    }
    if (latestRosterChecked !== null && bodyOffices.length > 0) {
      for (const office of bodyOffices) {
        if (!placed.has(office.slug)) {
          zeroYields.push({
            office: office.slug,
            checked: latestRosterChecked,
            cost: rosterReads.length,
          });
          bump('body_roster_zero_yield');
        }
      }
    }

    // Stated facts. When no governing-board office exists on the unit yet (already counted under
    // `bodies_no_offices`), a placed mayor or county executive from this body's own roster may
    // still receive `meeting_times`, while unmodeled board findings are not double-counted.
    const placedExecutives = unitOffices.filter(
      (o) =>
        (o.officeTypeId === ROLE_OFFICE_TYPES.mayor ||
          o.officeTypeId === ROLE_OFFICE_TYPES.executive) &&
        placed.has(o.slug),
    );
    const meetingOffices = bodyOffices.length > 0 ? bodyOffices : placedExecutives;
    for (const { read, stored } of reads) {
      addFindings(
        sink,
        read.findings,
        stored,
        { members: bodyOffices, mayor: mayorOffices, meetings: meetingOffices },
        bodyOffices.length > 0,
        bump,
      );
    }

    // The body's page and its contact page.
    const storedPages = reads.map((r) => r.stored);
    let latestPageChecked: string | null = null;
    for (const stored of storedPages) {
      if (latestPageChecked === null || stored.checkedAt > latestPageChecked) {
        latestPageChecked = stored.checkedAt;
      }
    }
    const site = storedPage(body.site);
    const candidates = site === undefined ? storedPages : [...storedPages, site];
    const homePages = [
      ...body.pages.filter((p) => p.role === 'home' && storedPage(p.url) !== undefined),
      ...body.pages.filter((p) => p.role === 'members' && storedPage(p.url) !== undefined),
      ...body.pages.filter((p) => p.role === 'home' && storedPage(p.url) === undefined),
      ...body.pages.filter((p) => p.role === 'members' && storedPage(p.url) === undefined),
    ];
    const contactPages = [
      ...body.pages.filter((p) => p.role === 'contact' && storedPage(p.url) !== undefined),
      ...body.pages.filter((p) => p.role === 'contact' && storedPage(p.url) === undefined),
    ];
    const contactOffices = unitOffices
      .filter((o) => !CONTACT_EXCLUDED_OFFICE_TYPES.has(o.officeTypeId))
      .sort((a, b) => byString(a.slug, b.slug));
    for (const [column, targets, baseOffices] of [
      ['body_page_url', homePages, bodyOffices],
      ['contact_url', contactPages, contactOffices],
    ] as const) {
      if (targets.length === 0 || baseOffices.length === 0 || candidates.length === 0) continue;
      let matchedPage: { readonly url: string; readonly proof: LinkProof } | null = null;
      for (const page of targets) {
        const proof = linkProof(page.url, candidates, storedPage(page.url));
        if (proof !== null) {
          matchedPage = { url: page.url, proof };
          break;
        }
      }
      if (matchedPage === null) {
        bump(`${column}_no_proof`);
        if (latestPageChecked !== null) {
          const field = column === 'body_page_url' ? 'bodyPage' : 'contact';
          for (const office of baseOffices) {
            zeroYields.push({
              office: office.slug,
              field,
              checked: latestPageChecked,
              cost: storedPages.length,
            });
          }
        }
        continue;
      }
      if (matchedPage.proof.fromHeading) bump(`${column}_heading_quote`);
      bump(column);
      let targetOffices = baseOffices;
      if (
        column === 'body_page_url' &&
        mayorOffices.length > 0 &&
        (MAYOR_AND_BODY.test(body.name) || MAYOR_AND_BODY.test(matchedPage.proof.quote))
      ) {
        const seen = new Set(baseOffices.map((o) => o.slug));
        targetOffices = [...baseOffices, ...mayorOffices.filter((o) => !seen.has(o.slug))].sort(
          (a, b) => byString(a.slug, b.slug),
        );
      }
      for (const office of targetOffices) {
        sink.add(office.slug, column, matchedPage.url, {
          source_url: matchedPage.proof.sourceUrl,
          quote: matchedPage.proof.quote,
          checked_at: matchedPage.proof.checkedAt,
        });
      }
    }
  }

  return {
    facts: sink.facts,
    members: members.sort(
      (a, b) => byString(a.office_key, b.office_key) || byString(a.name, b.name),
    ),
    listed,
    unread,
    zeroYields: zeroYields.sort(
      (a, b) =>
        byString(a.office, b.office) ||
        byString(a.field ?? '', b.field ?? '') ||
        byString(a.checked, b.checked),
    ),
    counts,
  };
}

/**
 * Strips ASCII control characters (replacing each run with a single space), trims surrounding
 * whitespace, caps at `max` characters, and returns null when empty so body member fields always
 * satisfy the shared `text(max)` schema.
 */
function cleanRowText(value: string | null, max: number): string | null {
  if (value === null) return null;
  let cleaned = '';
  let lastWasSpace = false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      if (!lastWasSpace) {
        cleaned += ' ';
        lastWasSpace = true;
      }
    } else {
      cleaned += value.charAt(i);
      lastWasSpace = code === 0x20;
    }
  }
  const trimmed = cleaned.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length <= max) return trimmed;
  const cut = trimmed.slice(0, max).trimEnd();
  return cut.length === 0 ? null : cut;
}

function listedRow(
  unitKey: string,
  member: BodyMember,
  stored: StoredBodyPage,
  reason: ListedReason,
): ListedMemberRow {
  return ListedMemberRowSchema.parse({
    unit_key: unitKey,
    name: cleanRowText(member.name.full, 200) ?? '(unnamed)',
    title: cleanRowText(member.title, 200),
    seat_label: cleanRowText(member.seat, 60),
    reason,
    source_url: stored.url,
    checked_at: stored.checkedAt,
  });
}

/** The page's grounded findings as office facts, after the plausibility checks. */
function addFindings(
  sink: FactSink,
  findings: readonly BodyFinding[],
  stored: StoredBodyPage,
  targets: {
    readonly members: readonly BodyOffice[];
    readonly mayor: readonly BodyOffice[];
    readonly meetings: readonly BodyOffice[];
  },
  bodyHasOffices: boolean,
  bump: (name: string, by?: number) => void,
): void {
  const proof = { source_url: stored.url, checked_at: stored.checkedAt };
  const groups = new Map<number, BodyFinding[]>();
  for (const finding of findings) {
    const offices =
      finding.field === 'meeting_times' && finding.target === 'members'
        ? targets.meetings
        : targets[finding.target];
    if (offices.length === 0) {
      if (finding.target !== 'members' || bodyHasOffices) {
        bump(`${finding.field}_no_office`);
      }
      continue;
    }
    if (finding.group !== null) {
      const list = groups.get(finding.group) ?? [];
      list.push(finding);
      groups.set(finding.group, list);
      continue;
    }
    if (finding.field === 'hours_per_week' && typeof finding.value === 'number') {
      if (checkHours(finding.value) !== null) {
        bump('hours_implausible');
        continue;
      }
    }
    if (finding.field === 'body_size' && typeof finding.value === 'number') {
      if (checkSeats({ seats: null, body_size: finding.value, seats_up_next: null }) !== null) {
        bump('body_size_implausible');
        continue;
      }
    }
    if (finding.field === 'term_years' && typeof finding.value === 'number') {
      if (finding.value < 1 || finding.value > 10) {
        bump('term_years_implausible');
        continue;
      }
    }
    const column = OFFICE_COLUMN[finding.field] ?? finding.field;
    bump(`fact_${column}`);
    for (const office of offices) {
      sink.add(office.slug, column, asFactValue(finding.value), { ...proof, quote: finding.quote });
    }
  }
  for (const group of groups.values()) {
    const [first] = group;
    if (first === undefined) continue;
    const valueOf = (field: string): BodyFinding['value'] | null =>
      group.find((f) => f.field === field)?.value ?? null;
    const amount = valueOf('pay_amount');
    const period = valueOf('pay_period');
    const annual = valueOf('pay_annual');
    if (
      typeof amount !== 'number' ||
      (period !== 'year' && period !== 'month' && period !== 'meeting')
    ) {
      continue;
    }
    if (
      checkPay(
        {
          pay_amount_cents: amount,
          pay_period: period,
          pay_annual_cents: typeof annual === 'number' ? annual : null,
        },
        null,
      ) !== null
    ) {
      bump('pay_implausible');
      continue;
    }
    bump('fact_pay');
    const kind = payKindOf(amount, period, first.quote);
    for (const office of targets[first.target]) {
      const evidence = { ...proof, quote: first.quote };
      sink.add(office.slug, 'pay_amount_cents', amount, evidence);
      sink.add(office.slug, 'pay_period', period, evidence);
      if (typeof annual === 'number') sink.add(office.slug, 'pay_annual_cents', annual, evidence);
      if (kind !== null) sink.add(office.slug, 'pay_kind', kind, evidence);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Loaders

/**
 * The state's governing bodies: the discovered bodies of `s09-bodies`, supplemented with verified
 * direct roster URLs from `data/discovered/` (for units not yet in `s09-bodies` or still lacking a
 * `members` page), each replaced by the verified entry of `governing-bodies.yaml` for its unit.
 * By unit key. When explicit `entries` are passed (tests), committed discovered registries are
 * skipped so callers control the exact body list.
 */
export async function loadStateBodies(
  ctx: RunContext,
  state: string,
  entries?: readonly GoverningBodyEntry[],
): Promise<readonly GoverningBodyRow[]> {
  const discovered = (await loadStoredBodies(ctx, state)) ?? [];
  const byUnit = new Map(discovered.map((body) => [body.unit_key, body]));
  if (entries === undefined) {
    const excludedHosts = await loadExcludedDiscoveredHosts();
    for (const extra of discoveredBodiesForState(state, { excludedHosts, readOn: ctx.today })) {
      const existing = byUnit.get(extra.unit_key);
      if (existing === undefined) {
        byUnit.set(extra.unit_key, extra);
        continue;
      }
      if (!existing.pages.some((page) => page.role === 'members')) {
        const seenUrls = new Set(existing.pages.map((page) => page.url));
        const additions = extra.pages.filter((page) => !seenUrls.has(page.url));
        if (additions.length > 0) {
          const mergedPages = [...existing.pages, ...additions].slice(0, REGISTRY_PAGES_MAX);
          const mergedTypes = [
            ...new Set([...existing.office_type_ids, ...extra.office_type_ids]),
          ].slice(0, 10);
          byUnit.set(existing.unit_key, {
            ...existing,
            office_type_ids: mergedTypes,
            pages: mergedPages,
          });
        }
      }
    }
  }
  for (const entry of entries ?? (await loadGoverningBodies())) {
    if (entry.state !== state) continue;
    // The entry less its `state` and `notes`: the strict row schema refuses both.
    const row = GoverningBodyRowSchema.parse(
      Object.fromEntries(
        Object.entries(entry).filter(([key]) => key !== 'state' && key !== 'notes'),
      ),
    );
    byUnit.set(row.unit_key, row);
  }
  return [...byUnit.values()].sort((a, b) => byString(a.unit_key, b.unit_key));
}

export type ReadBodyPagesOptions = {
  /** Pre-handover page index snapshot used to compare content hashes before and after term start. */
  readonly priorIndex?: ReadonlyMap<
    string,
    Pick<PageIndexRow, 'url' | 'text_sha256' | 'raw_sha256' | 'checked_at'>
  >;
  /** Optional last-changed timestamps keyed by URL (from crawl change tracking). */
  readonly lastChangedAtByUrl?: ReadonlyMap<string, string>;
};

/**
 * The stored HTML of the bodies' pages and of their sites' home pages that the state's page index
 * holds with a raw body, by URL, with the row's `checked_at` and optional change-tracking hashes.
 */
export async function readBodyPages(
  ctx: RunContext,
  state: string,
  bodies: readonly GoverningBodyRow[],
  options?: ReadBodyPagesOptions,
): Promise<ReadonlyMap<string, StoredBodyPage>> {
  const index = await readPageIndex(ctx.bucket, state);
  const urls = new Set<string>();
  const schoolPages = new Set<string>();
  for (const body of bodies) {
    urls.add(body.site);
    for (const page of body.pages) {
      urls.add(page.url);
      if (body.office_type_ids.includes('school-board')) schoolPages.add(page.url);
    }
  }
  const indexByIdentity = new Map<
    string,
    typeof index extends ReadonlyMap<string, infer V> ? V : never
  >();
  for (const row of index.values()) {
    if (row.kind !== 'html' || row.raw_sha256 === null || row.checked_at === null) continue;
    const id = linkIdentity(row.url);
    if (id !== null && !indexByIdentity.has(id)) indexByIdentity.set(id, row);
  }
  const priorByIdentity = new Map<
    string,
    Pick<PageIndexRow, 'url' | 'text_sha256' | 'raw_sha256' | 'checked_at'>
  >();
  if (options?.priorIndex !== undefined) {
    for (const row of options.priorIndex.values()) {
      const id = linkIdentity(row.url);
      if (id !== null && !priorByIdentity.has(id)) priorByIdentity.set(id, row);
    }
  }
  const changedByIdentity = new Map<string, string>();
  if (options?.lastChangedAtByUrl !== undefined) {
    for (const [url, changedAt] of options.lastChangedAtByUrl) {
      const id = linkIdentity(url);
      if (id !== null && !changedByIdentity.has(id)) changedByIdentity.set(id, changedAt);
    }
  }
  const pages = [...urls].sort(byString).flatMap((url) => {
    const id = linkIdentity(url);
    const row = index.get(url) ?? (id === null ? undefined : indexByIdentity.get(id));
    if (
      row === undefined ||
      row.kind !== 'html' ||
      row.raw_sha256 === null ||
      row.checked_at === null
    ) {
      return [];
    }
    const checkedUnit =
      (state === 'CO' || schoolPages.has(url)) && (row.status === 200 || row.status === 304)
        ? row.jurisdiction_key
        : undefined;
    const rawPrior =
      options?.priorIndex === undefined
        ? undefined
        : (options.priorIndex.get(url) ?? (id === null ? undefined : priorByIdentity.get(id)));
    const prior =
      rawPrior !== undefined && rawPrior.checked_at !== null && rawPrior.raw_sha256 !== null
        ? rawPrior
        : undefined;
    // Compare text hashes when both rows carry one, otherwise compare raw hashes apples-to-apples.
    const useTextHash = row.text_sha256 !== null && prior?.text_sha256 !== null;
    const contentSha256 =
      options?.priorIndex !== undefined
        ? useTextHash
          ? row.text_sha256
          : row.raw_sha256
        : undefined;
    const priorContentSha256 =
      prior !== undefined ? (useTextHash ? prior.text_sha256 : prior.raw_sha256) : undefined;
    const priorCapturedAt = prior?.checked_at ?? undefined;
    const lastChangedAt =
      options?.lastChangedAtByUrl === undefined
        ? undefined
        : (options.lastChangedAtByUrl.get(url) ??
          (id === null ? undefined : changedByIdentity.get(id)));
    return [
      {
        url,
        sha: row.raw_sha256,
        checkedAt: row.checked_at,
        checkedUnit,
        contentSha256,
        priorContentSha256,
        priorCapturedAt,
        lastChangedAt,
      },
    ];
  });

  // One GET supplies both the bytes and their charset. As in rawBodyKey, try .html before .bin.
  // Bound the live streams and decode each digest once, even for a shared site.
  const htmlBySha = new Map<string, string>();
  const hashes = [...new Set(pages.map((page) => page.sha))];
  const width = 8;
  for (let i = 0; i < hashes.length; i += width) {
    const batch = await Promise.allSettled(
      hashes.slice(i, i + width).map(async (sha) => {
        const found =
          (await ctx.bucket.getStream(bucketKeys.rawCache(sha, 'html'))) ??
          (await ctx.bucket.getStream(bucketKeys.rawCache(sha, 'bin')));
        if (found !== null) {
          htmlBySha.set(sha, decodeHtml(await buffer(found.body), found.contentType));
        }
      }),
    );
    // Drain the batch and propagate the first read error in URL order.
    for (const result of batch) {
      if (result.status === 'rejected') throw result.reason;
    }
  }

  const out = new Map<string, StoredBodyPage>();
  for (const {
    url,
    sha,
    checkedAt,
    checkedUnit,
    contentSha256,
    priorContentSha256,
    priorCapturedAt,
    lastChangedAt,
  } of pages) {
    const html = htmlBySha.get(sha);
    if (html !== undefined) {
      out.set(url, {
        url,
        html,
        checkedAt,
        ...(checkedUnit !== undefined ? { checkedUnit } : {}),
        ...(contentSha256 !== undefined ? { contentSha256 } : {}),
        ...(priorContentSha256 !== undefined ? { priorContentSha256 } : {}),
        ...(priorCapturedAt !== undefined ? { priorCapturedAt } : {}),
        ...(lastChangedAt !== undefined ? { lastChangedAt } : {}),
      });
    }
  }
  return out;
}

/** Jurisdiction metadata needed to copy stored home-page contact links onto unit offices. */
export type UnitHomePageJurisdiction = {
  readonly source_key: string;
  readonly name: string;
  readonly state: string;
  readonly kind: string;
  readonly website: string | null;
  readonly population: number | null;
  readonly census_active?: boolean | null;
};

/**
 * Loads stored home-page HTML for all units in `state` with an official website, reusing any pages
 * already loaded in `existingPages` and fetching zero additional HTTP requests.
 */
export async function readUnitHomePages(
  ctx: RunContext,
  state: string,
  jurisdictions: readonly UnitHomePageJurisdiction[],
  existingPages: ReadonlyMap<string, StoredBodyPage> = new Map(),
): Promise<ReadonlyMap<string, StoredBodyPage>> {
  const out = new Map<string, StoredBodyPage>(existingPages);
  const existingByIdentity = new Map<string, StoredBodyPage>();
  for (const page of existingPages.values()) {
    const id = linkIdentity(page.url);
    if (id !== null && !existingByIdentity.has(id)) existingByIdentity.set(id, page);
  }

  const missingSites: string[] = [];
  for (const unit of sortUnitsByPopulationDesc(jurisdictions)) {
    if (unit.website === null || unit.website.trim() === '' || unit.census_active === false) {
      continue;
    }
    if (out.has(unit.website)) continue;
    const id = linkIdentity(unit.website);
    if (id !== null && existingByIdentity.has(id)) continue;
    missingSites.push(unit.website);
  }
  if (missingSites.length === 0) return out;

  const index = await readPageIndex(ctx.bucket, state);
  if (index.size === 0) return out;

  const indexByIdentity = new Map<
    string,
    { readonly url: string; readonly sha: string; readonly checkedAt: string }
  >();
  for (const row of index.values()) {
    if (row.kind !== 'html' || row.raw_sha256 === null || row.checked_at === null) continue;
    const id = linkIdentity(row.url);
    if (id === null) continue;
    const prior = indexByIdentity.get(id);
    if (prior === undefined || row.checked_at > prior.checkedAt) {
      indexByIdentity.set(id, {
        url: row.url,
        sha: row.raw_sha256,
        checkedAt: row.checked_at,
      });
    }
  }

  const toFetch: { readonly url: string; readonly sha: string; readonly checkedAt: string }[] = [];
  for (const site of missingSites) {
    const direct = index.get(site);
    const hit =
      direct !== undefined &&
      direct.kind === 'html' &&
      direct.raw_sha256 !== null &&
      direct.checked_at !== null
        ? { url: direct.url, sha: direct.raw_sha256, checkedAt: direct.checked_at }
        : (() => {
            const id = linkIdentity(site);
            return id === null ? undefined : indexByIdentity.get(id);
          })();
    if (hit !== undefined) {
      toFetch.push({ url: site, sha: hit.sha, checkedAt: hit.checkedAt });
    }
  }
  if (toFetch.length === 0) return out;

  const htmlBySha = new Map<string, string>();
  const hashes = [...new Set(toFetch.map((item) => item.sha))];
  const width = 8;
  for (let i = 0; i < hashes.length; i += width) {
    const batch = await Promise.allSettled(
      hashes.slice(i, i + width).map(async (sha) => {
        const found =
          (await ctx.bucket.getStream(bucketKeys.rawCache(sha, 'html'))) ??
          (await ctx.bucket.getStream(bucketKeys.rawCache(sha, 'bin')));
        if (found !== null) {
          htmlBySha.set(sha, decodeHtml(await buffer(found.body), found.contentType));
        }
      }),
    );
    for (const result of batch) {
      if (result.status === 'rejected') throw result.reason;
    }
  }

  for (const item of toFetch) {
    const html = htmlBySha.get(item.sha);
    if (html !== undefined) {
      out.set(item.url, { url: item.url, html, checkedAt: item.checkedAt });
    }
  }
  return out;
}

/**
 * Copies clean, official own-site contact page URLs from stored unit home pages onto each unit's
 * offices that do not already have a `contact_url`, processing the largest places first.
 *
 * Guardrails:
 * - Any `contact_url` already found by `bodyFacts` (listed in `existingContactSlugs`) stays first.
 * - Judicial, prosecutorial, and other withheld contact roles never receive a `contact_url`.
 * - Side-department links, vendor hosts, query-string URLs, and personal/campaign links are
 *   refused by `extractUnitHomePageContacts`.
 */
export function unitHomePageContactFacts(input: {
  readonly jurisdictions: readonly UnitHomePageJurisdiction[];
  readonly offices: readonly BodyOffice[];
  readonly pages: ReadonlyMap<string, StoredBodyPage>;
  readonly existingContactSlugs: ReadonlySet<string>;
  readonly peopleByUnit?: ReadonlyMap<string, readonly string[]>;
}): {
  readonly facts: readonly Fact[];
  readonly counts: Readonly<Record<string, number>>;
} {
  const officesByUnit = new Map<string, BodyOffice[]>();
  for (const office of input.offices) {
    const list = officesByUnit.get(office.jurisdictionKey) ?? [];
    list.push(office);
    officesByUnit.set(office.jurisdictionKey, list);
  }

  const pagesByIdentity = new Map<string, StoredBodyPage>();
  for (const page of input.pages.values()) {
    const id = linkIdentity(page.url);
    if (id !== null && !pagesByIdentity.has(id)) pagesByIdentity.set(id, page);
  }

  const facts: Fact[] = [];
  const counts: Record<string, number> = {
    homepage_units_scanned: 0,
    homepage_contact_url_units: 0,
    homepage_contact_url_offices: 0,
  };

  const orderedUnits = sortUnitsByPopulationDesc(
    input.jurisdictions.filter(
      (u) =>
        u.website !== null &&
        u.website.trim() !== '' &&
        u.census_active !== false &&
        u.kind !== 'nation' &&
        u.kind !== 'party',
    ),
  );

  for (const unit of orderedUnits) {
    const unitOffices = officesByUnit.get(unit.source_key);
    if (unitOffices === undefined || unitOffices.length === 0) continue;

    const eligibleOffices = unitOffices
      .filter(
        (office) =>
          !input.existingContactSlugs.has(office.slug) &&
          !CONTACT_EXCLUDED_OFFICE_TYPES.has(office.officeTypeId) &&
          !isWithheldContactRole(office.title, unit.name),
      )
      .sort((a, b) => byString(a.slug, b.slug));
    if (eligibleOffices.length === 0) continue;

    const website = unit.website;
    if (website === null) continue;
    const id = linkIdentity(website);
    const stored = input.pages.get(website) ?? (id === null ? undefined : pagesByIdentity.get(id));
    if (stored === undefined) continue;

    counts['homepage_units_scanned'] = (counts['homepage_units_scanned'] ?? 0) + 1;
    const extracted = extractUnitHomePageContacts({
      html: stored.html,
      pageUrl: website,
      ownerKey: unit.source_key,
      unitName: unit.name,
      unitState: unit.state,
      checkedAt: stored.checkedAt.slice(0, 10),
      people: input.peopleByUnit?.get(unit.source_key) ?? [],
    });
    if (extracted.hijacked || extracted.contactPageUrl === null) continue;

    const contactPoint = extracted.contactPoints.find((point) => point.kind === 'contact_page');
    if (contactPoint === undefined) continue;

    counts['homepage_contact_url_units'] = (counts['homepage_contact_url_units'] ?? 0) + 1;
    for (const office of eligibleOffices) {
      facts.push({
        table: 'offices',
        key: office.slug,
        field: 'contact_url',
        value: contactPoint.value,
        evidence: {
          kind: 'page',
          value: contactPoint.value,
          source_url: stored.url,
          quote: contactPoint.quote,
          rule_citation: null,
          checked_at: stored.checkedAt,
        },
        origin: 's09-local',
      });
      counts['homepage_contact_url_offices'] = (counts['homepage_contact_url_offices'] ?? 0) + 1;
    }
  }

  return { facts, counts };
}
