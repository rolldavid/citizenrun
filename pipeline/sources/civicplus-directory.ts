// CivicPlus `/m/directory` single-page directory parser and reader.
//
// CivicPlus serves a government's entire directory at `https://<host>/m/directory` (HTML list
// cards inside `#nav-people`) or via structured JSON payloads. Every official's name, title,
// seat label, term dates, and department badges are extracted while contact details (emails,
// phones, street addresses) are stripped immediately on parse and verified through `cleanRows`.
//
// Acceptance rules:
// - Accept an exact elected governing-body title (Mayor, Councilmember, Alderman, Selectperson,
//   County Commissioner, Township Trustee, etc.) in ANY department, since many officials sit
//   under "Administration", "General Government", or no department rather than "City Council".
// - Accept generic member titles (Chair, Member, Commissioner, Trustee, Supervisor, Ward/District)
//   only when listed under a governing-body department that is not an excluded advisory/appointed
//   board.
// - Reject staff, administrative, non-voting, alternate, youth/student, and vacant titles.
// - Cap governing-body rows at `seatCount` when known, or withhold boards listing more than 11
//   un-seated rows when the seat count is unknown.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { termFromText } from '../crawlers/parsers/bodies/terms.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './state-local-rosters/types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectoryUnit,
  HolderName,
} from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['civicplus-directory'] as const;

export const CIVICPLUS_DIRECTORY_KEY = 'civicplus-directory';

/** Maximum un-seated governing-body rows accepted when the board's seat count is unknown. */
export const CIVICPLUS_MAX_UNSEATED_ROWS = 11;

const MAX_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

const CivicPlusEntrySchema = z.object({
  host: z.string().min(1),
  state: z.string().length(2),
  censusPid6: z.string(),
  unit: z.string().min(1),
  governingBodyMembers: z.number().int().nonnegative(),
  untitledMembers: z.number().int().nonnegative(),
});

const CivicPlusRegistrySchema = z.object({
  entries: z.array(CivicPlusEntrySchema),
});

export type CivicPlusDirectoryEntry = z.infer<typeof CivicPlusEntrySchema>;

/**
 * Verified special-district hosts whose domain names also include a county/city word
 * (e.g. `richlandcountyrecreation.com` is genuinely Richland County Recreation Commission).
 */
export const CIVICPLUS_SPECIAL_DISTRICT_HOST_EXCEPTIONS: ReadonlySet<string> = new Set([
  'richlandcountyrecreation.com',
]);

const SPECIAL_DISTRICT_UNIT_RE =
  /\b(?:AUTHORITY|DISTRICT|COMMISSION|CORPORATION|TRUST|AGENCY|BUREAU|UTILITY|UTILITIES|TRANSIT|HOUSING|REDEVELOPMENT|CONSERVATION|WATERSHED|CEMETERY|FIRE|PARK\s+AUTHORITY|RECREATION|MOSQUITO|SOLID\s+WASTE|STORMWATER|SEWER|WATER|SANITATION|HOSPITAL|LIBRARY|AIRPORT|PORT\b|TELEVISION|E911)\b/iu;

const SPECIAL_DISTRICT_HOST_RE =
  /(?:water|fire|rec(?:reation)?|transit|mud|pud|csd|ws[ad]?|wd|sd|housing|port|hospital|library|sewer|stormwater|cleanair|pool|jail|bus|parks?|health|habitat|waste|sanit|solid|drain|levee|conserv|mosquito|cemetery|utility|utilities|airport|e911|authority|district|dam|river|fd(?:[a-z]{2})?\.|gettysburgma\.|rta|cta|mta|ctc|wra|hra|cda|cab|fpd|rpd|rcd|esd|fwsd|lid|jipsd|fipsd|bjwsa|lcrac|msank|tawcbus|rvra|wvarj|hrtac|gowata|netchd|swssd|wciapool|cprd|tvfr|bbrd|ecua|fkaa|ccwa|dmmwra|apcha|acwd|hdwd|mswd|mvwd|rvsd|sfid|sid|slvwd|swalco|mycmpd|ntmwd|msd\.|mhaks|mtclib|cfpua|avrrdd|sbrsa|mybrary)/iu;

const GENERAL_GOV_UNIT_RE = /^(?:CITY|TOWN|VILLAGE|BOROUGH|COUNTY|TOWNSHIP|PARISH)\s+OF\b/iu;

const GENERAL_GOV_HOST_RE =
  /(?:\.(?:gov|us)$|city|town|village|borough|boro|county|^co\.|co[a-z]{2}\.(?:us|gov|org)$|twp|gov\.)/iu;

const COUNTY_HOST_RE = /(?:^co\.|county|co[a-z]{2}\.(?:us|gov|org)$)/iu;
const TOWNSHIP_UNIT_RE = /^TOWNSHIP\s+OF\b/iu;

function hostMatchesSpecialDistrictPlacePrefix(host: string, unit: string): boolean {
  const rootLabel = (host.split('.')[0] ?? '').replace(/[^a-z0-9]/gu, '');
  if (rootLabel.length < 5) return false;
  const placePrefix = unit
    .replace(
      /\s+(?:HOUSING|REDEVELOPMENT|COMMUNITY\s+DEVELOPMENT|STORMWATER|MUNICIPAL|NEW\s+COMMUNITY|PUBLIC\s+PARK|SOLID\s+WASTE|CONSERVATION|CEMETERY|FIRE|MOSQUITO|WATERSHED|TELEVISION|TRANSIT|E911|REFUSE|BOROUGH\s+REDEVELOPMENT)\b.*$/iu,
      '',
    )
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '');
  return (
    placePrefix.length >= 5 && (rootLabel === placePrefix || rootLabel.startsWith(placePrefix))
  );
}

/**
 * Returns a mismatch reason when a CivicPlus registry entry binds a general-purpose city, town,
 * or county host to a special district, housing/redevelopment authority, or unrelated township;
 * returns `null` when the entry is aligned or explicitly listed in
 * `CIVICPLUS_SPECIAL_DISTRICT_HOST_EXCEPTIONS`.
 */
export function civicPlusUnitMismatchReason(entry: {
  readonly host: string;
  readonly unit: string;
}): string | null {
  const host = entry.host
    .trim()
    .toLowerCase()
    .replace(/^www\./u, '');
  if (CIVICPLUS_SPECIAL_DISTRICT_HOST_EXCEPTIONS.has(host)) return null;
  const unit = entry.unit.trim();
  const isGeneralGovUnit = GENERAL_GOV_UNIT_RE.test(unit);
  if (!isGeneralGovUnit && SPECIAL_DISTRICT_UNIT_RE.test(unit)) {
    if (
      !SPECIAL_DISTRICT_HOST_RE.test(host) &&
      (GENERAL_GOV_HOST_RE.test(host) || hostMatchesSpecialDistrictPlacePrefix(host, unit))
    ) {
      return `general-purpose host ${host} is bound to special district/authority unit "${unit}"`;
    }
  }
  if (COUNTY_HOST_RE.test(host) && TOWNSHIP_UNIT_RE.test(unit)) {
    return `county host ${host} is bound to township unit "${unit}"`;
  }
  return null;
}

/** Loads the verified CivicPlus `/m/directory` host registry from `data/civicplus-directories.json`. */
export async function loadCivicPlusDirectories(): Promise<readonly CivicPlusDirectoryEntry[]> {
  const raw = await readFile(join(dataDir(), 'civicplus-directories.json'), 'utf8');
  const entries = CivicPlusRegistrySchema.parse(JSON.parse(raw)).entries;
  for (const entry of entries) {
    const mismatch = civicPlusUnitMismatchReason(entry);
    if (mismatch !== null) {
      throw new Error(`CivicPlus registry mismatch: ${mismatch}`);
    }
  }
  return entries;
}

/** Normalizes a host or URL into its canonical CivicPlus `/m/directory` HTTPS URL. */
export function civicplusDirectoryUrl(hostOrUrl: string): string {
  const trimmed = hostOrUrl.trim();
  const parsed = /^https?:\/\//i.test(trimmed) ? new URL(trimmed) : new URL(`https://${trimmed}`);
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '' || !host.includes('.')) {
    throw new Error(`Invalid CivicPlus directory host: ${hostOrUrl}`);
  }
  return `https://${host}/m/directory`;
}

/** True when a URL points at a CivicPlus `/m/directory` endpoint. */
export function isCivicPlusDirectoryUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && /^\/m\/directory(?:\/|$)/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

export type CivicPlusParseOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly unit: DirectoryUnit;
  readonly bodyName?: string | undefined;
  /** Known seat count of the governing body (excluding a separate executive Mayor), or null. */
  readonly seatCount?: number | null | undefined;
};

export type CivicPlusWithheldReason = 'over_seat_count' | 'over_unseated_cap';

export type CivicPlusDirectoryResult = {
  readonly rows: readonly DirectoryRow[];
  readonly mayorRows: readonly DirectoryRow[];
  readonly bodyRows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedStaff: number;
  readonly skippedExcludedDept: number;
  readonly skippedExpired: number;
  readonly skippedUntitled: number;
  readonly withheldReason: CivicPlusWithheldReason | null;
  readonly withheldCount: number;
  readonly unread: readonly string[];
};

export type CivicPlusDirectoryRead = DirectoryRead & {
  readonly withheldReason?: CivicPlusWithheldReason | null;
  readonly withheldCount?: number;
};

type RawDirectoryPerson = {
  readonly rawName: string;
  readonly rawTitle: string;
  readonly departments: readonly string[];
};

const HONORIFIC_RE = /^(?:Hon\.?|Honorable|Dr\.?|Rev\.?|Prof\.?|Mr\.?|Mrs\.?|Ms\.?|Miss)\s+/iu;
const CREDENTIAL_RE =
  /(?:,?\s+(?:Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|CPA|CFE|MBA|MPA|PE|P\.E\.|AICP|CMC|MMC))+$/iu;

const PLACEHOLDER_NAME_RE =
  /^(?:john\s+doe|jane\s+doe|test\s+user|sample\s+(?:user|employee|person|name)|admin\s+user|staff\s+member|city\s+staff|town\s+staff|vacant\s+seat|open\s+seat|to\s+be\s+determined|tbd\s+tbd)$/iu;

const VACANT_OR_NON_NAME_RE =
  /\b(?:vacan(?:t|cy)|unfilled|open\s+seat|tbd|to\s+be\s+(?:announced|determined|elected|filled)|none|n\/a|department|office\s+of|city\s+hall|town\s+hall|general\s+inquiries)\b/iu;

const STAFF_OR_NON_SITTING_TITLE_RE =
  /\b(?:clerk|manager|administrator|attorney|counsel|solicitor|assistant|aide|liaison|alternate|staff|secretary|recording|coordinator|specialist|analyst|engineer|planner|inspector|chief|superintendent|police|firefighter|captain|sergeant|lieutenant|interim|acting|former|past|previous|retired|emerit(?:us|a)|vacan(?:t|cy)|unfilled|open\s+seat|tbd|student|youth|junior|ex[- ]?officio|non[- ]?voting|intern|volunteer|receptionist|technician|operator|maintenance|dispatcher|paralegal|accountant|bookkeeper|consultant|advisor|architect|auditor|treasurer|assessor|collector|sheriff|coroner|recorder|register|prosecutor|ombudsman|librarian|curator|director\s+of|executive\s+director|finance\s+director|public\s+works\s+director|planning\s+director|parks\s+director|recreation\s+director|library\s+director|communications\s+director|hr\s+director|human\s+resources|it\s+director|utilities\s+director|community\s+development)\b|\bdeputy\s+(?!mayor\b)\w+/iu;

const EXCLUDED_BOARD_DEPT_RE =
  /\b(?:planning|zoning|appeals?|adjustment|library|parks?|recreation|health|aging|senior|advisory|youth|student|historic(?:al)?|heritage|arts?|ethics|human\s+rights|housing|redevelopment|airport|transit|cemetery|museum|golf|tourism|economic\s+development|beautification|sustainability|tree|bicycle|pedestrian|charter\s+review|civil\s+service|pension|retirement|merit|licensing|liquor|architectural|design\s+review|code\s+enforcement|parking|downtown|main\s+street|cable|broadband|conservation|environmental|open\s+space|trails?|animal|welfare|diversity|equity|inclusion)\b|\b(?:(?!(?:township|school)\s+committee\b)[a-z]+\s+committee|committee\s+on)\b/iu;

const GOVERNING_BODY_DEPT_RE =
  /\b(?:(?:city|town|village|borough|township|county|common|municipal|metro(?:politan)?|parish)\s+(?:council|commission|board|legislature)|mayor\s*(?:&|and|\/)\s*(?:(?:city|town|village)\s+)?(?:council|board\s+of\s+(?:alder(?:m[ae]n|persons?)|trustees|commissioners))|board\s*[-–—:]\s*village\s+president\s+and\s+trustees|village\s+president\s+and\s+(?:board\s+of\s+)?trustees|board\s+of\s+(?:mayor\s+and\s+alder(?:m[ae]n|persons?)|commissioners|supervisors|trustees|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|legislators|freeholders|education|school\s+(?:directors|trustees|commissioners))|county\s+(?:commissioners|supervisors)|select\s?board|township\s+(?:board|committee)|village\s+board|town\s+board|school\s+(?:board|committee)|commissioners'?\s+court|fiscal\s+court|police\s+jury|governing\s+body|elected\s+officials|alder(?:m[ae]n|persons?)|council\s*members?)\b/iu;

const EXACT_COUNCIL_TITLE_RE =
  /^(?:mayor|vice\s+mayor|deputy\s+mayor|mayor\s+pro\s+tem(?:pore)?|(?:(?:city|town|village|borough|county|common|municipal|metro(?:politan)?|parish)\s+)?council\s*(?:member|woman|man|person)|council(?:or|lor)|(?:(?:city|town|village|borough|county|common|municipal|metro(?:politan)?|parish)\s+)?council\s+(?:president|vice\s+president|pro\s+tem(?:pore)?)|(?:president|vice\s+president)\s+of\s+(?:the\s+)?(?:(?:city|town|village|borough|county|common|municipal)\s+)?(?:council|board\s+of\s+(?:trustees|alder(?:m[ae]n|persons?)|commissioners|supervisors))|sole\s+commissioner|alder(?:man|woman|person)|select(?:man|woman|person)|select\s?board\s+member|(?:county|parish)\s+(?:commissioner|supervisor|legislator)|township\s+(?:supervisor|trustee)|(?:village|town)\s+(?:trustee|president)|borough\s+(?:president|councilor|councilmember)|(?:school\s+board|board\s+of\s+education)\s+(?:member|president|vice\s+president|chair(?:man|woman|person)?|trustee|director)|police\s+juror|freeholder|burgess)$/iu;

const SEATED_GOVERNING_BODY_TITLE_RE =
  /^(?:(?:city|town|village|borough|county|common|municipal|metro(?:politan)?|parish|township)\s+(?:council|commission|board|legislature)|board\s+of\s+(?:commissioners|supervisors|trustees|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|education|directors|legislators)|select\s?board|school\s+(?:board|committee)|council)$/iu;

const DEPT_SCOPED_MEMBER_TITLE_RE =
  /^(?:commissioner|supervisor|trustee|member|board\s+member|chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?|president|vice\s+president|director|representative|legislator)$/iu;

const DEPT_SCOPED_PORTFOLIO_MEMBER_RE =
  /^[A-Za-z][A-Za-z\s&/-]{1,48}\s+(?:trustee|council\s*(?:member|woman|man|person)|alder(?:man|woman|person))$/iu;

const SEAT_PATTERN_RE =
  /\b(\d{1,2}(?:st|nd|rd|th)\s+(?:District|Ward|Precinct|Division)|(?:District|Ward|Seat|Position|Place|Post|Precinct|Zone|Area|Division|Sub-?district)\s*(?:No\.?\s*|#\s*)?(?:\d{1,4}[A-Za-z]?|[A-Z](?![a-z]))|At[- ]Large(?:\s+(?:Seat|Position|Place|Post)\s*(?:\d{1,4}[A-Za-z]?|[A-Z](?![a-z])))?)\b/iu;

const LEADERSHIP_ROLE_RE =
  /^(?:vice\s+mayor|deputy\s+mayor|mayor\s+pro\s+tem(?:pore)?|(?:(?:city|town|village|borough|county|common|municipal|metro(?:politan)?|parish)\s+)?council\s+(?:president|vice\s+president|pro\s+tem(?:pore)?)|(?:president|vice\s+president)\s+of\s+(?:the\s+)?(?:(?:city|town|village|borough|county|common|municipal)\s+)?(?:council|board\s+of\s+(?:trustees|alder(?:m[ae]n|persons?)|commissioners|supervisors))|president|vice\s+president|chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?)$/iu;

const INLINE_EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const INLINE_PHONE_RE =
  /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?:\s*(?:ext\.?|x)\s*\d{1,5})?/giu;

function stripInlineContacts(raw: string): string {
  return words(raw.replace(INLINE_EMAIL_RE, ' ').replace(INLINE_PHONE_RE, ' '));
}

function isTermExpired(termEnd: string | null, readOn: string): boolean {
  if (termEnd === null) return false;
  if (/^\d{4}$/.test(termEnd)) {
    return Number(termEnd) < Number(readOn.slice(0, 4));
  }
  const len = Math.min(termEnd.length, readOn.length);
  return termEnd.slice(0, len) < readOn.slice(0, len);
}

function extractSeatAndBaseTitle(rawTitle: string): {
  readonly baseTitle: string;
  readonly seat: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
} {
  const cleaned = words(rawTitle);
  const term = termFromText(cleaned);
  const seatMatch = SEAT_PATTERN_RE.exec(cleaned);
  const seat = seatMatch?.[1] === undefined ? null : words(seatMatch[1]);

  let stripped = cleaned
    .replace(/\([^)]*\)/gu, ' ')
    .replace(
      /\b(?:current\s+)?term(?:\s+of\s+office)?\s*(?:expires?|expiration(?:\s+date)?|exp\.?|ends?|ending|began|begins|starts?|started|:)?[^,;|•–—]*/giu,
      ' ',
    )
    .replace(/\b(?:19|20)\d{2}\s*(?:-|–|—|to|through|thru)\s*(?:19|20)\d{2}\b/giu, ' ')
    .replace(
      /(?:[,;|•–—]\s*)?(?:present\s+(?:through|thru|to)\s+\d{1,2}\/\d{1,2}\/\d{2,4}|\d{1,2}\/(?:\d{1,2}\/)?\d{2,4}\s*[-–—]\s*\d{1,2}\/(?:\d{1,2}\/)?\d{2,4})\b/giu,
      ' ',
    );
  if (seat !== null) {
    stripped = stripped.replace(SEAT_PATTERN_RE, ' ');
  }
  stripped = words(stripped.replace(/^[,;:|•–—/\s-]+|[,;:|•–—/\s-]+$/gu, ''));
  return {
    baseTitle: stripped,
    seat,
    termStart: term?.start ?? null,
    termEnd: term?.end ?? null,
  };
}

function canonicalMayorOnly(baseTitle: string): boolean {
  return /^mayor$/iu.test(baseTitle);
}

function canonicalMunicipalPresident(baseTitle: string): boolean {
  return /^(?:village|town)\s+president$/iu.test(baseTitle);
}

function canonicalRole(baseTitle: string): string | null {
  return LEADERSHIP_ROLE_RE.test(baseTitle) ? words(baseTitle) : null;
}

function pickGoverningDept(departments: readonly string[]): string | null {
  for (const dept of departments) {
    const cleaned = words(dept);
    if (cleaned === '') continue;
    if (EXCLUDED_BOARD_DEPT_RE.test(cleaned)) continue;
    if (GOVERNING_BODY_DEPT_RE.test(cleaned)) return cleaned;
  }
  return null;
}

function hasOnlyExcludedDepts(departments: readonly string[]): boolean {
  const nonEmpty = departments.map(words).filter((d) => d !== '');
  return nonEmpty.length > 0 && nonEmpty.every((d) => EXCLUDED_BOARD_DEPT_RE.test(d));
}

function parseCleanHolderName(rawName: string): HolderName | null {
  const cleaned = words(rawName).replace(HONORIFIC_RE, '').replace(CREDENTIAL_RE, '').trim();
  if (cleaned === '' || PLACEHOLDER_NAME_RE.test(cleaned) || VACANT_OR_NON_NAME_RE.test(cleaned)) {
    return null;
  }
  const parsed = holderName(cleaned);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  if (hasUnsafeComma(cleaned, parsed)) return null;
  return parsed;
}

function seatedBodyMemberTitle(baseTitle: string, unit: DirectoryUnit): string {
  if (/board\s+of\s+education|school\s+(?:board|committee)/iu.test(baseTitle)) {
    return 'School Board Member';
  }
  if (/board\s+of\s+supervisors/iu.test(baseTitle)) return 'Supervisor';
  if (/board\s+of\s+alder/iu.test(baseTitle)) return 'Alderman';
  if (/board\s+of\s+trustees/iu.test(baseTitle)) return 'Trustee';
  if (/select\s?board|board\s+of\s+select/iu.test(baseTitle)) return 'Selectboard Member';
  if (/county\s+(?:commission|board)|board\s+of\s+commissioners/iu.test(baseTitle)) {
    return 'County Commissioner';
  }
  if (/township\s+board/iu.test(baseTitle)) return 'Township Trustee';
  if (/common\s+council/iu.test(baseTitle)) return 'Councilmember';
  if (unit.kind === 'county') return 'County Commissioner';
  if (unit.kind === 'school_district') return 'School Board Member';
  return 'Councilmember';
}

function defaultBodyName(unit: DirectoryUnit): string {
  switch (unit.kind) {
    case 'county':
      return 'Board of Commissioners';
    case 'village':
      return 'Board of Trustees';
    case 'township':
      return 'Township Board';
    case 'town':
      return 'Town Council';
    case 'borough':
      return 'Borough Council';
    case 'school_district':
      return 'School Board';
    case 'special_district':
      return 'Board of Directors';
    case 'city':
    case 'municipality':
    case null:
      return 'City Council';
  }
}

function buildCivicPlusResult(
  people: readonly RawDirectoryPerson[],
  opts: CivicPlusParseOptions,
): CivicPlusDirectoryResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    throw new Error(`Invalid readOn date: ${opts.readOn}`);
  }

  const mayorRows: DirectoryRow[] = [];
  const bodyRows: DirectoryRow[] = [];
  const untitledCandidates: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenKeys = new Set<string>();

  let skippedStaff = 0;
  let skippedExcludedDept = 0;
  let skippedExpired = 0;
  let skippedUntitled = 0;
  let droppedContact = 0;

  for (const person of people) {
    const rawName = words(person.rawName);
    const rawTitle = words(person.rawTitle);
    const departments = person.departments.map(words).filter((d) => d !== '');

    if (looksPersonal(rawName)) {
      droppedContact += 1;
      continue;
    }

    const strippedTitle = stripInlineContacts(rawTitle);
    const titleHadContact = strippedTitle !== rawTitle && looksPersonal(rawTitle);
    const safeTitle = titleHadContact ? strippedTitle : rawTitle;
    if (looksPersonal(safeTitle)) {
      droppedContact += 1;
      continue;
    }

    const governingDept = pickGoverningDept(departments);
    const { baseTitle, seat, termStart, termEnd } = extractSeatAndBaseTitle(safeTitle);

    if (safeTitle !== '' && STAFF_OR_NON_SITTING_TITLE_RE.test(safeTitle)) {
      skippedStaff += 1;
      continue;
    }

    const isExactCouncilTitle = baseTitle !== '' && EXACT_COUNCIL_TITLE_RE.test(baseTitle);
    const isSeatedBodyTitle =
      seat !== null && baseTitle !== '' && SEATED_GOVERNING_BODY_TITLE_RE.test(baseTitle);
    const isDeptScopedMember =
      governingDept !== null &&
      ((baseTitle !== '' &&
        (DEPT_SCOPED_MEMBER_TITLE_RE.test(baseTitle) ||
          DEPT_SCOPED_PORTFOLIO_MEMBER_RE.test(baseTitle))) ||
        (baseTitle === '' && seat !== null));
    const isUntitledGoverningMember = governingDept !== null && safeTitle === '';

    if (
      !isExactCouncilTitle &&
      !isSeatedBodyTitle &&
      !isDeptScopedMember &&
      !isUntitledGoverningMember
    ) {
      if (hasOnlyExcludedDepts(departments)) {
        skippedExcludedDept += 1;
      } else if (safeTitle !== '') {
        skippedStaff += 1;
      }
      continue;
    }

    if (isTermExpired(termEnd, opts.readOn)) {
      skippedExpired += 1;
      continue;
    }

    const holder = parseCleanHolderName(rawName);
    if (holder === null) {
      if (rawName !== '' && !looksPersonal(rawName)) {
        unread.push(`${governingDept ?? 'Directory'} | ${safeTitle || '(untitled)'} | ${rawName}`);
      }
      continue;
    }

    const isMayor = canonicalMayorOnly(baseTitle);
    const isMunicipalPresident = canonicalMunicipalPresident(baseTitle);
    const isChiefExecutive = isMayor || isMunicipalPresident;

    const dedupKey = `${holder.full.toLowerCase()}|${(seat ?? '').toLowerCase()}|${isChiefExecutive ? 'mayor' : 'body'}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const resolvedBodyName = opts.bodyName ?? governingDept ?? defaultBodyName(opts.unit);
    const quoteParts = [holder.full, safeTitle || null, governingDept].filter(
      (part): part is string => part !== null && part !== '',
    );

    const resolvedOfficeTitle = isMayor
      ? 'Mayor'
      : isSeatedBodyTitle
        ? seatedBodyMemberTitle(baseTitle, opts.unit)
        : baseTitle !== ''
          ? baseTitle
          : null;

    const row = directoryRow({
      directory: CIVICPLUS_DIRECTORY_KEY,
      unit: opts.unit,
      officeTitle: resolvedOfficeTitle,
      bodyName: isChiefExecutive ? null : resolvedBodyName,
      seat,
      holder,
      role: isChiefExecutive ? null : canonicalRole(baseTitle),
      termStart,
      termEnd,
      selection: 'elected',
      sourceUrl: opts.sourceUrl,
      quote: quoteParts.join(' | '),
      readOn: opts.readOn,
    });

    if (isUntitledGoverningMember) {
      untitledCandidates.push(row);
    } else if (isChiefExecutive) {
      mayorRows.push(row);
    } else {
      bodyRows.push(row);
    }
  }

  const knownSeatCount =
    opts.seatCount !== undefined && opts.seatCount !== null && opts.seatCount > 0
      ? opts.seatCount
      : null;

  // Include untitled rows in the governing body only when they complete a known seat count.
  if (untitledCandidates.length > 0) {
    if (knownSeatCount !== null && bodyRows.length + untitledCandidates.length === knownSeatCount) {
      bodyRows.push(...untitledCandidates);
    } else {
      skippedUntitled += untitledCandidates.length;
    }
  }

  const cleanedMayors = cleanRows(mayorRows);
  const cleanedBody = cleanRows(bodyRows);
  droppedContact += cleanedMayors.droppedContact + cleanedBody.droppedContact;

  let finalBodyRows = cleanedBody.rows;
  let withheldReason: CivicPlusWithheldReason | null = null;
  let withheldCount = 0;

  if (knownSeatCount !== null) {
    if (finalBodyRows.length > knownSeatCount) {
      withheldReason = 'over_seat_count';
      withheldCount = finalBodyRows.length;
      finalBodyRows = [];
    }
  } else {
    const unseatedCount = finalBodyRows.filter((row) => row.seat === null).length;
    if (unseatedCount > CIVICPLUS_MAX_UNSEATED_ROWS) {
      withheldReason = 'over_unseated_cap';
      withheldCount = finalBodyRows.length;
      finalBodyRows = [];
    }
  }

  const rows = [...cleanedMayors.rows, ...finalBodyRows];
  return {
    rows,
    mayorRows: cleanedMayors.rows,
    bodyRows: finalBodyRows,
    droppedContact,
    skippedStaff,
    skippedExcludedDept,
    skippedExpired,
    skippedUntitled,
    withheldReason,
    withheldCount,
    unread,
  };
}

/**
 * Parses a CivicPlus `/m/directory` HTML page into structured `DirectoryRow` entries.
 * Contact elements (`mailto:`, `tel:`, phone/email/address blocks) are stripped before text read.
 */
export function parseCivicPlusDirectoryHtml(
  html: string,
  opts: CivicPlusParseOptions,
): CivicPlusDirectoryResult {
  const $ = load(html);
  $(
    'script, style, noscript, a[href^="mailto:"], a[href^="tel:"], a[href^="sms:"], .staff-contact, .contact-info, .contact, .phone, .email, .address',
  ).remove();

  const cards = (
    $('#nav-people').length > 0 ? $('#nav-people li.list-group-item') : $('li.list-group-item')
  ).toArray();
  const people: RawDirectoryPerson[] = [];

  for (const card of cards) {
    const $card = $(card);
    const nameLink = $card.find('a[href*="/m/directory/employee"]').first();
    const rawName =
      nameLink.length > 0
        ? words(nameLink.text())
        : words($card.find('.employee-name, .person-name, .name').first().text());
    if (rawName === '') continue;

    const titleNode = $card
      .find('div.d-sm-block.d-none, .d-sm-block, .employee-title, .job-title, .title')
      .first();
    const rawTitle = words(titleNode.text());

    const departments = $card
      .find('ul.departments a[href*="/m/directory/department"], ul.departments a, .departments a')
      .toArray()
      .map((anchor) => words($(anchor).text()))
      .filter((text) => text !== '');

    people.push({ rawName, rawTitle, departments });
  }

  return buildCivicPlusResult(people, opts);
}

const JsonDepartmentSchema = z.union([
  z.string(),
  z.object({
    name: z.string().optional(),
    title: z.string().optional(),
    departmentName: z.string().optional(),
  }),
]);

const JsonPersonSchema = z.object({
  name: z.string().nullish(),
  fullName: z.string().nullish(),
  displayName: z.string().nullish(),
  firstName: z.string().nullish(),
  lastName: z.string().nullish(),
  title: z.string().nullish(),
  jobTitle: z.string().nullish(),
  position: z.string().nullish(),
  role: z.string().nullish(),
  department: z.union([z.string(), JsonDepartmentSchema]).nullish(),
  departments: z.array(JsonDepartmentSchema).nullish(),
  boards: z.array(JsonDepartmentSchema).nullish(),
});

function extractDepartmentName(dept: z.infer<typeof JsonDepartmentSchema>): string {
  if (typeof dept === 'string') return words(dept);
  return words(dept.name ?? dept.departmentName ?? dept.title ?? '');
}

function unwrapJsonList(payload: unknown): readonly unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload !== null && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const key of ['employees', 'people', 'items', 'data', 'results']) {
      const candidate = obj[key];
      if (Array.isArray(candidate)) return candidate;
    }
  }
  return [];
}

/**
 * Parses a CivicPlus directory JSON payload, reading only name, title, and department/board
 * fields and ignoring any contact properties (`email`, `phone`, `address`, etc.).
 */
export function parseCivicPlusDirectoryJson(
  payload: unknown,
  opts: CivicPlusParseOptions,
): CivicPlusDirectoryResult {
  const list = unwrapJsonList(payload);
  const people: RawDirectoryPerson[] = [];

  for (const rawItem of list) {
    const parsed = JsonPersonSchema.safeParse(rawItem);
    if (!parsed.success) continue;
    const item = parsed.data;
    const rawName = words(
      item.name ??
        item.fullName ??
        item.displayName ??
        [item.firstName ?? '', item.lastName ?? ''].filter(Boolean).join(' '),
    );
    if (rawName === '') continue;

    const rawTitle = words(item.title ?? item.jobTitle ?? item.position ?? item.role ?? '');
    const departments: string[] = [];
    if (item.department !== null && item.department !== undefined) {
      const name = extractDepartmentName(item.department);
      if (name !== '') departments.push(name);
    }
    for (const entry of item.departments ?? []) {
      const name = extractDepartmentName(entry);
      if (name !== '') departments.push(name);
    }
    for (const entry of item.boards ?? []) {
      const name = extractDepartmentName(entry);
      if (name !== '') departments.push(name);
    }
    people.push({ rawName, rawTitle, departments });
  }

  return buildCivicPlusResult(people, opts);
}

/** Parses either a JSON or HTML CivicPlus `/m/directory` payload. */
export function parseCivicPlusDirectory(
  payload: string,
  opts: CivicPlusParseOptions,
): CivicPlusDirectoryResult {
  const trimmed = payload.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const json: unknown = JSON.parse(trimmed);
      return parseCivicPlusDirectoryJson(json, opts);
    } catch {
      // Fall through to HTML parser when the payload is not valid JSON.
    }
  }
  return parseCivicPlusDirectoryHtml(payload, opts);
}

/** Fetches and parses a government's CivicPlus `/m/directory` endpoint. */
export async function readCivicPlusDirectory(
  ctx: RunContext,
  opts: {
    readonly host: string;
    readonly unit: DirectoryUnit;
    readonly bodyName?: string;
    readonly seatCount?: number | null;
  },
): Promise<CivicPlusDirectoryRead> {
  const url = civicplusDirectoryUrl(opts.host);
  const page = await fetchBody(ctx, url, {
    class: 'crawl',
    maxBytes: MAX_BYTES,
    state: opts.unit.state,
  });
  if (page.kind !== 'ok') return readFailure(CIVICPLUS_DIRECTORY_KEY, page);

  const body = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseCivicPlusDirectory(body, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
    unit: opts.unit,
    bodyName: opts.bodyName,
    seatCount: opts.seatCount,
  });

  if (parsed.rows.length === 0 && parsed.withheldReason === null) {
    return { kind: 'format', directory: CIVICPLUS_DIRECTORY_KEY, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory: CIVICPLUS_DIRECTORY_KEY,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
    withheldReason: parsed.withheldReason,
    withheldCount: parsed.withheldCount,
  };
}
