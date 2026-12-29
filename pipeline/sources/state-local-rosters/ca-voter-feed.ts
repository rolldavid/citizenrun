// California county voter-system JSON / JSONP elected-officials feed reader driven by
// `data/county-local-directories.yaml` (`shape: 'ca_voter_feed'`).
//
// Supports Contra Costa County (`getelectedofficials?lang=en-US&callback=cb`) and Shasta County
// (`getelectedofficials?lang=en`). Enforces strict local-jurisdiction filtering, appointed-office
// exclusion, per-row next-election / CA statutory term-end freshness filtering (refusing expired
// 2024 and November 2026 terms), and zero-PII streaming (`rowCarriesContact` + `withoutContact`).
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { resolveBareYearTermEndIso } from '../../stages/local/roster-retention.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  normalizeCase,
  streamTransient,
} from './batch23-shared.ts';
import {
  cleanRows,
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
  isTermEndBeyondReaderFloor,
} from './types.ts';

type RawJurisdictionLevel = string | { readonly name?: unknown } | null | undefined;

type RawOfficeHolder = {
  readonly ballotDisplay?: unknown;
  readonly title?: unknown;
  readonly politicalParty?: { readonly name?: unknown } | null;
};

type RawOffice = {
  readonly title?: unknown;
  readonly internalDisplay?: unknown;
  readonly designationName?: unknown;
  readonly officeHolder?: RawOfficeHolder | null;
  readonly termLength?: unknown;
  readonly nextElectionDate?: unknown;
  readonly website?: unknown;
  readonly effectiveAtLarge?: unknown;
  readonly postAtVacant?: unknown;
  readonly hideOnWebpage?: unknown;
};

type RawDistrict = {
  readonly name?: unknown;
  readonly website?: unknown;
  readonly jurisdictionLevel?: RawJurisdictionLevel;
  readonly offices?: readonly RawOffice[] | null;
  readonly displayDistrict?: unknown;
};

type RawVoterFeedPayload = {
  readonly districts?: readonly RawDistrict[] | null;
};

const LOCAL_LEVEL_KIND: Readonly<Record<string, DirectoryUnitKind>> = {
  city: 'city',
  municipal: 'city',
  school: 'school_district',
  schools: 'school_district',
  special: 'special_district',
  'special district': 'special_district',
  'community services district': 'special_district',
};

const VACANT_RE =
  /^(?:vacant|vacancy|open(?:\s+seat|\s+position)?|none|n\/a|tbd|unfilled|pending|no\s+incumbent|to\s+be\s+appointed)$/iu;

const APPOINTED_RE = /\b(?:appointed|city\s+manager|county\s+superintendent\s+of\s+schools)\b/iu;

const SHASTA_CATEGORY_DISTRICT_RE =
  /^(?:unified\s+school\s+districts?|elementary\s+school\s+districts?|high\s+school\s+districts?|community\s+college\s+districts?|school\s+districts?\s+outside\s+shasta\s+county|community\s+service\s+districts?|fire\s+districts?|hospital\s+districts?|irrigation\s+districts?|water\s+districts?|special\s+districts?)$/iu;

const SHASTA_CITY_GROUP_RE =
  /^([A-Za-z][A-Za-z .'-]+?)\s+(?:Council\s+Members?|Elected\s+Department\s+Heads?)$/iu;

const MONTH_MAP: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const CA_LEAD_COUNTY_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/\bAlameda\s+County\s+Board\s+of\s+Education\b/iu, 'Alameda'],
  [/\bChabot[- ]Las\s+Positas\s+Community\s+College\b/iu, 'Alameda'],
  [/\bLivermore\s+Valley\s+Joint\s+Unified\b/iu, 'Alameda'],
  [/\bSiskiyou\s+(?:County\s+Board\s+of\s+Education|Joint\s+Community\s+College)\b/iu, 'Siskiyou'],
];

function stripHtmlAndSpace(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return words(
    raw
      .replace(/<[^>]+>/gu, ' ')
      .replace(/&amp;/giu, '&')
      .replace(/&nbsp;/giu, ' ')
      .replace(/&#39;|&apos;/giu, "'")
      .replace(/&quot;/giu, '"')
      .replace(/(?:\u200b|\u200c|\u200d|\ufeff)/gu, ''),
  );
}

function levelName(level: RawJurisdictionLevel): string {
  if (typeof level === 'string') return stripHtmlAndSpace(level).toLowerCase();
  if (level !== null && level !== undefined && typeof level === 'object') {
    return stripHtmlAndSpace(level.name).toLowerCase();
  }
  return '';
}

/** Unwraps JSONP (`cb({...})`) or parses plain JSON into the feed payload. */
export function unwrapCaVoterFeedJson(raw: string): RawVoterFeedPayload {
  const trimmed = raw.trim();
  const jsonp = /^[A-Za-z_$][\w$]*\(([\s\S]*)\);?\s*$/u.exec(trimmed);
  const body = jsonp?.[1] ?? trimmed;
  const parsed: unknown = JSON.parse(body);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('voter feed payload is not a JSON object');
  }
  return parsed;
}

/** Parses voter-feed `nextElectionDate` values like `"Nov 7, 2028 12:00:00 AM"` into ISO date + month + year. */
export function parseVoterFeedElectionDate(
  raw: unknown,
): { readonly iso: string; readonly year: number; readonly month: number } | null {
  const text = stripHtmlAndSpace(raw);
  if (text === '') return null;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/u.exec(text);
  if (isoMatch?.[1] && isoMatch[2] && isoMatch[3]) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { iso: `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`, year, month };
    }
  }

  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(text);
  if (slashMatch?.[1] && slashMatch[2] && slashMatch[3]) {
    const month = Number(slashMatch[1]);
    const day = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        iso: `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        year,
        month,
      };
    }
  }

  const namedMatch = /^([A-Za-z]+)\.?\s+(\d{1,2}),\s*(\d{4})\b/u.exec(text);
  if (namedMatch?.[1] && namedMatch[2] && namedMatch[3]) {
    const month = MONTH_MAP[namedMatch[1].toLowerCase()];
    const day = Number(namedMatch[2]);
    const year = Number(namedMatch[3]);
    if (month !== undefined && day >= 1 && day <= 31) {
      return {
        iso: `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        year,
        month,
      };
    }
  }

  return null;
}

function cleanFeedHolder(raw: unknown): HolderName | null {
  let text = stripHtmlAndSpace(raw)
    .replace(/\s*[-–—]\s*(?:short\s+term|incumbent)\s*$/iu, '')
    .replace(/^(?:Hon\.|Honorable|Dr\.)\s+/iu, '')
    .trim();
  if (text === '' || VACANT_RE.test(text)) return null;
  if (/\d|@|https?:\/\/|www\./iu.test(text)) return null;
  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  const holder = cleanHolder(text) ?? holderName(text);
  if (holder === null || holder.first === null || holder.last === null) return null;
  return holder;
}

function extractSeat(text: string): { readonly seat: string | null; readonly stripped: string } {
  const m =
    /(?:^|,|\s+-\s+|\s+)(?:[Tt]rustee\s+[Aa]rea|[Ss]ub-?[Aa]rea|[Aa]rea|[Dd]ivision|[Dd]istrict|[Ww]ard|[Zz]one|[Ss]eat|[Tt]rustee)\s+(\d+[A-Za-z]?|[A-H](?![A-Za-z]))\b/u.exec(
      text,
    );
  if (m?.[0] === undefined || m[1] === undefined) {
    return { seat: null, stripped: text };
  }
  const rawLabel = m[0].replace(/^[\s,-]+/u, '').trim();
  const normalizedLabel = rawLabel.replace(/^Trustee\s+(\d+)$/iu, 'Trustee Area $1');
  const stripped = words(
    `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`.replace(/,\s*,/gu, ','),
  )
    .replace(/^[\s,-]+|[\s,-]+$/gu, '')
    .trim();
  return { seat: normalizedLabel, stripped };
}

function resolveUnitCounty(unitName: string, defaultCounty: string): string {
  for (const [pattern, county] of CA_LEAD_COUNTY_PATTERNS) {
    if (pattern.test(unitName)) return county;
  }
  return defaultCounty;
}

function expandKnownUnitAliases(name: string, kind: DirectoryUnitKind): string {
  const cleaned = words(name.replace(/\bCommmunity\b/giu, 'Community'));
  if (/^ACID$/iu.test(cleaned)) return 'Anderson-Cottonwood Irrigation District';
  if (/^A\.?\s*C\.?\s*Transit\s+District$/iu.test(cleaned)) {
    return 'Alameda-Contra Costa Transit District';
  }
  if (/^Shasta\s+College$/iu.test(cleaned)) {
    return 'Shasta-Tehama-Trinity Joint Community College District';
  }
  if (kind === 'special_district') {
    return cleaned.replace(/\bDist\.?$/u, 'District');
  }
  return cleaned;
}

function parseDistrictAndOffice(
  districtName: string,
  officeTitleRaw: string,
  designationRaw: string,
  baseKind: DirectoryUnitKind,
): {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly seat: string | null;
} | null {
  const cleanDist = words(districtName.replace(/\bCommmunity\b/giu, 'Community'));
  const cleanOffice = words(
    officeTitleRaw
      .replace(/\bCommmunity\b/giu, 'Community')
      .replace(/\s*[-–—]\s*Short\s+Term\s*$/iu, '')
      .replace(/\s*\(Short\s+Term\)\s*$/iu, ''),
  );
  if (cleanDist === '' && cleanOffice === '') return null;

  let unitName = cleanDist;
  let unitKind: DirectoryUnitKind = baseKind;
  let officeTitle = cleanOffice;
  let seat: string | null = null;

  // Case 1: Shasta city groupings like "Anderson Council Members" / "Redding Elected Department Heads"
  const shastaCity = SHASTA_CITY_GROUP_RE.exec(cleanDist);
  if (shastaCity?.[1] !== undefined) {
    unitName = words(shastaCity[1]);
    unitKind = 'city';
    const seatSplit = extractSeat(cleanOffice);
    seat = seatSplit.seat;
    let roleTitle = seatSplit.stripped;
    const prefixRe = new RegExp(`^${unitName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\s+`, 'iu');
    roleTitle = words(roleTitle.replace(prefixRe, ''));
    if (/^Treasurer$/iu.test(roleTitle)) roleTitle = 'City Treasurer';
    else if (/^Clerk$/iu.test(roleTitle)) roleTitle = 'City Clerk';
    else if (roleTitle === '') roleTitle = 'City Council Member';
    officeTitle = roleTitle;
  } else if (SHASTA_CATEGORY_DISTRICT_RE.test(cleanDist)) {
    // Case 2: Shasta category-grouped school or special district ("Unified School Districts", "Fire District", etc.)
    const seatSplit = extractSeat(cleanOffice);
    seat = seatSplit.seat;
    const remainder = seatSplit.stripped;

    // Split patterns like "ACID - Director" or "Centerville Community Services Dist Director"
    const dashRole =
      /^(.+?)\s+-\s+(Director|Board\s+Member|Governing\s+Board\s+Member|Trustee|Commissioner)$/iu.exec(
        remainder,
      );
    const tailRole =
      /^(.+?)(?:,|\s+)(Governing\s+Board\s+Member|Board\s+of\s+Education\s+Member|Board\s+Member|Director|Trustee|Commissioner|Member)$/iu.exec(
        remainder,
      );
    if (dashRole?.[1] && dashRole[2]) {
      unitName = expandKnownUnitAliases(dashRole[1], baseKind);
      officeTitle = words(dashRole[2]);
    } else if (tailRole?.[1] && tailRole[2]) {
      unitName = expandKnownUnitAliases(tailRole[1], baseKind);
      officeTitle = words(tailRole[2]);
    } else {
      unitName = expandKnownUnitAliases(remainder, baseKind);
      officeTitle = baseKind === 'school_district' ? 'Board Member' : 'Director';
    }
  } else {
    // Case 3: Direct unit name in `district.name` (Contra Costa and Shasta County Board of Education)
    const distSeatSplit = extractSeat(cleanDist);
    unitName = distSeatSplit.stripped;
    seat = distSeatSplit.seat;

    if (/^Town\s+of\s+/iu.test(unitName)) {
      unitKind = 'town';
      unitName = words(unitName.replace(/^Town\s+of\s+/iu, ''));
    } else if (/^City\s+of\s+/iu.test(unitName)) {
      unitKind = 'city';
      unitName = words(unitName.replace(/^City\s+of\s+/iu, ''));
    } else {
      unitName = expandKnownUnitAliases(unitName, baseKind);
    }

    // Strip redundant leading unit name from `office.title`
    const escapedDist = cleanDist.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const escapedUnit = unitName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    let rest = cleanOffice
      .replace(new RegExp(`^${escapedDist}\\s*[,:-]?\\s*`, 'iu'), '')
      .replace(new RegExp(`^(?:City|Town)\\s+of\\s+${escapedUnit}\\s*[,:-]?\\s*`, 'iu'), '')
      .replace(new RegExp(`^${escapedUnit}\\s*[,:-]?\\s*`, 'iu'), '')
      .replace(/^A\.?\s*C\.?\s*Transit\s+District\s*[,:-]?\s*/iu, '')
      .replace(/^Ambrose\s+Recreation\s+and\s+Park\s+District\s*[,:-]?\s*/iu, '')
      .trim();

    const officeSeatSplit = extractSeat(rest);
    if (seat === null && officeSeatSplit.seat !== null) {
      seat = officeSeatSplit.seat;
    }
    rest = officeSeatSplit.stripped;

    if (rest === '' || /^Council$/iu.test(rest)) {
      officeTitle =
        unitKind === 'city' || unitKind === 'town'
          ? 'Council Member'
          : unitKind === 'school_district'
            ? 'Board Member'
            : 'Director';
    } else {
      officeTitle = words(rest);
    }
  }

  // Fallback seat from designationName when numeric/letter area is provided there
  const cleanDesig = words(designationRaw);
  if (seat === null && /^[A-Z0-9]{1,3}$/u.test(cleanDesig)) {
    seat = unitKind === 'school_district' ? `Area ${cleanDesig}` : `Division ${cleanDesig}`;
  }

  if (unitName === '' || officeTitle === '') return null;
  return { unitName, unitKind, officeTitle, seat };
}

export type ParseCaVoterFeedOptions = {
  readonly directory: string;
  readonly county: string;
  readonly readOn: string;
  readonly sourceUrl: string;
};

/**
 * Parses a California county voter-system `getelectedofficials` JSON/JSONP response into
 * zero-PII `DirectoryRow` records, excluding non-local, appointed, vacant, and expired terms.
 */
export function parseCaVoterFeed(
  raw: string,
  opts: ParseCaVoterFeedOptions,
): readonly DirectoryRow[] {
  const payload = unwrapCaVoterFeedJson(raw);
  const districts: readonly RawDistrict[] = Array.isArray(payload.districts)
    ? (payload.districts as readonly RawDistrict[])
    : [];
  const rows: DirectoryRow[] = [];

  for (const district of districts) {
    if (district.displayDistrict === false) continue;
    const baseKind = LOCAL_LEVEL_KIND[levelName(district.jurisdictionLevel)];
    if (baseKind === undefined) continue;

    const districtName = stripHtmlAndSpace(district.name);
    if (districtName === '' || APPOINTED_RE.test(districtName)) continue;

    const districtSite = officialUrl(stripHtmlAndSpace(district.website));
    const offices: readonly RawOffice[] = Array.isArray(district.offices)
      ? (district.offices as readonly RawOffice[])
      : [];

    for (const office of offices) {
      if (office.hideOnWebpage === true || office.postAtVacant === true) continue;

      const officeTitleRaw = stripHtmlAndSpace(office.title ?? office.internalDisplay);
      const designationRaw = stripHtmlAndSpace(office.designationName);
      if (APPOINTED_RE.test(officeTitleRaw)) continue;

      const holder = cleanFeedHolder(office.officeHolder?.ballotDisplay);
      if (holder === null) continue;

      const nextElection = parseVoterFeedElectionDate(office.nextElectionDate);
      if (nextElection === null) continue;

      // Strictly refuse expired elections (e.g. 2024 or November 3, 2026) whose terms have ended.
      if (nextElection.iso <= opts.readOn) continue;

      const parsed = parseDistrictAndOffice(districtName, officeTitleRaw, designationRaw, baseKind);
      if (parsed === null) continue;

      const termEnd = resolveBareYearTermEndIso(nextElection.year, 'CA', parsed.unitKind);
      if (termEnd === null || isTermEndBeyondReaderFloor(termEnd, opts.readOn)) continue;

      const rawTermLen = office.termLength;
      const termYears =
        typeof rawTermLen === 'number' &&
        Number.isInteger(rawTermLen) &&
        rawTermLen >= 1 &&
        rawTermLen <= 12
          ? rawTermLen
          : null;

      const unitCounty = resolveUnitCounty(parsed.unitName, opts.county);
      const unitSite = officialUrl(stripHtmlAndSpace(office.website)) ?? districtSite;
      const electedFrom =
        office.effectiveAtLarge === true && parsed.seat === null ? 'At large' : null;
      const bodyName =
        parsed.unitKind === 'city'
          ? 'City Council'
          : parsed.unitKind === 'town'
            ? 'Town Council'
            : parsed.unitKind === 'school_district'
              ? 'Governing Board'
              : 'Board of Directors';

      const quote = words(
        `${districtName} | ${officeTitleRaw}${parsed.seat ? ` (${parsed.seat})` : ''} | ${holder.full} | Next Election: ${nextElection.iso}`,
      );

      const candidate = directoryRow({
        directory: opts.directory,
        unit: {
          state: 'CA',
          name: parsed.unitName,
          kind: parsed.unitKind,
          county: unitCounty,
        },
        officeTitle: parsed.officeTitle,
        bodyName,
        seat: parsed.seat,
        holder,
        termEnd,
        termYears,
        selection: 'elected',
        electionMonth: nextElection.month,
        electionYears: [nextElection.year],
        electedFrom,
        unitSite,
        sourceUrl: opts.sourceUrl,
        quote,
        readOn: opts.readOn,
      });

      if (!rowCarriesContact(candidate)) {
        rows.push(candidate);
      }
    }
  }

  return cleanRows(rows).rows;
}

/** Reads a California voter-system JSON/JSONP directory entry from `data/county-local-directories.yaml`. */
export async function readCaVoterFeedDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const targetUrl = entry.edition_link.direct_url;
  const fetched = await streamTransient(ctx, targetUrl, 'CA', entry.max_bytes ?? 5_000_000);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);

  const rawText = fetched.bytes.toString('utf8');
  const readOn = ctx.now.toISOString().slice(0, 10);

  let rows: readonly DirectoryRow[];
  try {
    rows = parseCaVoterFeed(rawText, {
      directory: entry.directory,
      county: entry.county,
      readOn,
      sourceUrl: fetched.finalUrl,
    });
  } catch {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1);
}
