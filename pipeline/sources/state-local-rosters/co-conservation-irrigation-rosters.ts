// Nationwide restricted-electorate special district classifier and Colorado Soil Conservation,
// Groundwater Management, Irrigation, and Drainage district roster parsers.
//
// Critical scope and statutory classification rules:
// - Separates restricted-electorate elected boards (landowner, taxpaying elector, acreage-weighted
//   landowner) from universal resident-electorate contests AND from genuinely appointed/ex-officio
//   boards (cemetery, library, county pest control, urban drainage/flood control).
// - Colorado statutory rules (2026 C.R.S.):
//   - Soil Conservation Districts (C.R.S. §§ 35-70-104..107): landowner-elected 5–11 staggered
//     4-year supervisors; drops appointed associate supervisors, district managers, employees,
//     and ex-officio members; preserves explicit vacancies without inferring size when fewer than
//     five supervisors are printed.
//   - Groundwater Management Districts (C.R.S. §§ 37-90-103(18), 121, 124..127): taxpaying-elector
//     division elections for 4-year terms; statutory nomination petition lead is 35 days before the
//     first Tuesday in February (e.g. 2026-12-29 for 2027-02-02), with 15% division-voter minimum.
//   - Irrigation Districts (C.R.S. §§ 37-41-104/106/112, 37-42-108/112, 37-43-102/105): landowner
//     or acreage-weighted elections (1905 Act Dec cycle / 1921 Act Jan cycle); 3 or 5 directors.
//   - Ordinary Drainage Districts (C.R.S. §§ 37-20-110/112/116, 37-21-105/115/125): conditional
//     landowner vote unless county commissioners exercise board powers directly.
//   - Grand Valley Drainage District (C.R.S. §§ 37-31-104/106/109/114/125, census:143878, LG 39017):
//     3 resident-elected divisions rotating annually in May for 3-year terms; reconciles Division 2
//     cancellation/filing updates and flags repealed C.R.S. § 32-1-804.1 citations.
//   - Statutory appointed exclusions: Cemetery Districts (C.R.S. §§ 30-20-802..805), Library
//     Districts (C.R.S. §§ 24-90-107..108), County Pest Control Districts (C.R.S. §§ 35-5-105..106),
//     and Urban Drainage & Flood Control / MHFD (census:143591, C.R.S. § 32-11-204).
// - Enforces `isTermEndBeyondReaderFloor` and `cleanRows` on all emitted roster rows.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { cleanRows, directoryRow, holderName, isTermEndBeyondReaderFloor, words } from './types.ts';
import type { DirectoryRow } from './types.ts';

export type ElectorateFranchise =
  'resident' | 'landowner' | 'taxpaying_elector' | 'acreage_landowner' | 'appointed_excluded';

export type SpecialDistrictFranchiseRule = {
  readonly state: string;
  readonly districtKind:
    | 'soil_conservation'
    | 'groundwater_management'
    | 'irrigation'
    | 'ordinary_drainage'
    | 'resident_drainage'
    | 'cemetery'
    | 'library'
    | 'county_pest'
    | 'urban_drainage_ex_officio';
  readonly elected: boolean;
  readonly franchise: ElectorateFranchise;
  readonly includeInGeneralResidentInventory: boolean;
  readonly defaultTermYears: number | null;
  readonly minSeats: number | null;
  readonly maxSeats: number | null;
  readonly citation: string;
  readonly notes: string;
};

/**
 * Nationwide restricted-electorate and statutory-exclusion reference rules for conservation,
 * groundwater, irrigation, drainage, cemetery, library, and pest special districts.
 */
export const CO_SPECIAL_DISTRICT_FRANCHISE_RULES: readonly SpecialDistrictFranchiseRule[] =
  Object.freeze([
    {
      state: 'CO',
      districtKind: 'soil_conservation',
      elected: true,
      franchise: 'landowner',
      includeInGeneralResidentInventory: false,
      defaultTermYears: 4,
      minSeats: 5,
      maxSeats: 11,
      citation: 'C.R.S. 35-70-104 to 35-70-107',
      notes:
        'Bylaws set 5 to 11 supervisors on staggered 4-year terms; voting requires a qualified Colorado elector owning district land (subject to renter/manager/corporate-agent rules).',
    },
    {
      state: 'CO',
      districtKind: 'groundwater_management',
      elected: true,
      franchise: 'taxpaying_elector',
      includeInGeneralResidentInventory: false,
      defaultTermYears: 4,
      minSeats: 5,
      maxSeats: 15,
      citation: 'C.R.S. 37-90-103(18), 37-90-121, 37-90-124 to 37-90-127',
      notes:
        'Division directors elected for 4-year terms by taxpaying electors meeting taxable-property and 20-month tax-payment rules; vacancy appointments run to next regular election under C.R.S. 1-12-207.',
    },
    {
      state: 'CO',
      districtKind: 'irrigation',
      elected: true,
      franchise: 'acreage_landowner',
      includeInGeneralResidentInventory: false,
      defaultTermYears: 3,
      minSeats: 3,
      maxSeats: 5,
      citation: 'C.R.S. 37-41-104/106/112; 37-42-108/112; 37-43-102/105',
      notes:
        '1905 Act (Dec cycle) and 1921 Act (Jan cycle) agricultural/horticultural landowner voting; acreage weighting requires district authorization.',
    },
    {
      state: 'CO',
      districtKind: 'ordinary_drainage',
      elected: true,
      franchise: 'landowner',
      includeInGeneralResidentInventory: false,
      defaultTermYears: 2,
      minSeats: 3,
      maxSeats: 3,
      citation: 'C.R.S. 37-20-110/112/116; 37-21-105/115/125',
      notes:
        'Conditional on county commissioners not exercising district powers directly under C.R.S. 37-20-110; three landowner-elected directors in alternate Januaries.',
    },
    {
      state: 'CO',
      districtKind: 'resident_drainage',
      elected: true,
      franchise: 'resident',
      includeInGeneralResidentInventory: true,
      defaultTermYears: 3,
      minSeats: 3,
      maxSeats: 3,
      citation: 'C.R.S. 37-31-104, 37-31-106, 37-31-109, 37-31-114, 37-31-125',
      notes:
        'Grand Valley Drainage District (census:143878, LG 39017): 3 resident-elected divisions rotating annually in May for 3-year terms.',
    },
    {
      state: 'CO',
      districtKind: 'cemetery',
      elected: false,
      franchise: 'appointed_excluded',
      includeInGeneralResidentInventory: false,
      defaultTermYears: 6,
      minSeats: 3,
      maxSeats: 3,
      citation: 'C.R.S. 30-20-802 to 30-20-805',
      notes:
        'County commissioners appoint directors and fill vacancies; levy elections do not establish an elected board.',
    },
    {
      state: 'CO',
      districtKind: 'library',
      elected: false,
      franchise: 'appointed_excluded',
      includeInGeneralResidentInventory: false,
      defaultTermYears: null,
      minSeats: 5,
      maxSeats: 7,
      citation: 'C.R.S. 24-90-107, 24-90-108',
      notes:
        'Trustees appointed with legislative-body ratification under the establishing agreement; regional service board votes belong to a membership council under C.R.S. 24-90-115.',
    },
    {
      state: 'CO',
      districtKind: 'county_pest',
      elected: false,
      franchise: 'appointed_excluded',
      includeInGeneralResidentInventory: false,
      defaultTermYears: null,
      minSeats: null,
      maxSeats: null,
      citation: 'C.R.S. 35-5-105, 35-5-106',
      notes:
        'Advisory committees and pest inspectors are appointed by boards of county commissioners.',
    },
    {
      state: 'CO',
      districtKind: 'urban_drainage_ex_officio',
      elected: false,
      franchise: 'appointed_excluded',
      includeInGeneralResidentInventory: false,
      defaultTermYears: null,
      minSeats: null,
      maxSeats: null,
      citation: 'C.R.S. 32-11-203, 32-11-204',
      notes:
        'Urban Drainage & Flood Control District / Mile High Flood District (census:143591, LG 64147) uses ex-officio and appointed directors.',
    },
  ]);

/**
 * Classifies a Colorado DOLA registration type string into its statutory franchise rule.
 * Returns null for unrecognized or standard Title 32 resident-elected special districts.
 */
export function classifyCoSpecialDistrictFranchise(
  dolaTypeName: string,
  unitKey?: string | null,
): SpecialDistrictFranchiseRule | null {
  const norm = words(dolaTypeName).toLowerCase();
  if (unitKey === 'census:143878' || norm.includes('grand valley drainage')) {
    return (
      CO_SPECIAL_DISTRICT_FRANCHISE_RULES.find((r) => r.districtKind === 'resident_drainage') ??
      null
    );
  }
  if (unitKey === 'census:143591' || norm.includes('urban drainage')) {
    return (
      CO_SPECIAL_DISTRICT_FRANCHISE_RULES.find(
        (r) => r.districtKind === 'urban_drainage_ex_officio',
      ) ?? null
    );
  }
  if (norm.includes('soil') || norm.includes('conservation district')) {
    if (!norm.includes('water conservancy')) {
      return (
        CO_SPECIAL_DISTRICT_FRANCHISE_RULES.find((r) => r.districtKind === 'soil_conservation') ??
        null
      );
    }
  }
  if (norm.includes('ground water') || norm.includes('groundwater')) {
    return (
      CO_SPECIAL_DISTRICT_FRANCHISE_RULES.find(
        (r) => r.districtKind === 'groundwater_management',
      ) ?? null
    );
  }
  if (norm.includes('irrigation')) {
    return CO_SPECIAL_DISTRICT_FRANCHISE_RULES.find((r) => r.districtKind === 'irrigation') ?? null;
  }
  if (norm.includes('drainage')) {
    return (
      CO_SPECIAL_DISTRICT_FRANCHISE_RULES.find((r) => r.districtKind === 'ordinary_drainage') ??
      null
    );
  }
  if (norm.includes('cemetery')) {
    return CO_SPECIAL_DISTRICT_FRANCHISE_RULES.find((r) => r.districtKind === 'cemetery') ?? null;
  }
  if (norm.includes('library')) {
    return CO_SPECIAL_DISTRICT_FRANCHISE_RULES.find((r) => r.districtKind === 'library') ?? null;
  }
  if (norm.includes('pest')) {
    return (
      CO_SPECIAL_DISTRICT_FRANCHISE_RULES.find((r) => r.districtKind === 'county_pest') ?? null
    );
  }
  return null;
}

/**
 * Computes the Colorado Groundwater Management District regular election date (first Tuesday
 * in February) and statutory 35-day nomination petition watch date (C.R.S. § 37-90-121/127).
 */
export function coGroundwaterElectionCalendar(year: number): {
  readonly electionDate: string;
  readonly petitionLeadDate: string;
  readonly petitionMinPercentOfLastDivisionVote: 15;
} {
  // First Tuesday in February of `year`.
  const feb1 = new Date(Date.UTC(year, 1, 1));
  const offset = (2 - feb1.getUTCDay() + 7) % 7;
  const election = new Date(Date.UTC(year, 1, 1 + offset));
  const petitionLead = new Date(election.getTime() - 35 * 86_400_000);
  const fmt = (d: Date): string => d.toISOString().slice(0, 10);
  return {
    electionDate: fmt(election),
    petitionLeadDate: fmt(petitionLead),
    petitionMinPercentOfLastDivisionVote: 15,
  };
}

// ---------------------------------------------------------------------------------------------
// Non-elected role exclusion & restricted-electorate board roster parsing

const EXCLUDED_NON_ELECTED_ROLE_RE =
  /\b(?:associate\s+supervisor|district\s+manager|office\s+manager|conservation\s+technician|executive\s+director|ex[- ]?officio|employee|staff|administrator|coordinator|bookkeeper|consultant|attorney|counsel|engineer|clerk\s+to\s+the\s+board|nrcs|extension\s+agent)\b/iu;

const VACANT_BOARD_SLOT_RE =
  /^(?:open\s+position!?|open\s+supervisor\s+seat|vacan(?:t|cy)(?:\s+(?:seat|position|division))?|open(?:\s+seat)?|unfilled|tbd)$/iu;

const ALLOWED_BOARD_ROLE_RE =
  /^(?:(?:board\s+)?(?:president(?:\s+and\s+chair)?|vice[- ]?president|chair(?:man|woman|person)?|secretary(?:\s*[,/&]\s*treasurer)?|sec\.?\s*\/\s*treas\.?|treasurer|member|supervisor|director))$/iu;

const MONTH_NUMBER: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
});

export type RestrictedBoardMemberInput = {
  readonly rawName: string;
  readonly rawRole?: string | null;
  readonly divisionOrRegion?: string | null;
  readonly termText?: string | null;
  readonly fillingUnexpiredTerm?: boolean;
};

export type RestrictedBoardObservation = {
  readonly name: string | null;
  readonly role: string | null;
  readonly seatLabel: string | null;
  readonly termEnd: string | null;
  readonly status: 'listed' | 'vacancy';
  readonly fillingUnexpiredTerm: boolean;
};

export type RestrictedBoardExclusion = {
  readonly rawText: string;
  readonly reason: 'appointed_associate' | 'staff_or_manager' | 'ex_officio' | 'personal_contact';
};

export type ParsedRestrictedBoardResult = {
  readonly franchise: ElectorateFranchise;
  readonly includeInGeneralResidentInventory: boolean;
  readonly districtName: string;
  readonly state: string;
  readonly rows: readonly DirectoryRow[];
  readonly observations: readonly RestrictedBoardObservation[];
  readonly exclusions: readonly RestrictedBoardExclusion[];
  readonly vacancies: number;
  readonly sizeOpen: boolean;
};

/** Parses a month-year or year term-expiration string into `YYYY-MM` or `YYYY`, or null. */
export function parseRestrictedTermEnd(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const clean = words(raw);
  const monthYear =
    /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\.?,?\s+(20\d{2})\b/iu.exec(
      clean,
    );
  if (monthYear?.[1] !== undefined && monthYear[2] !== undefined) {
    const mm = MONTH_NUMBER[monthYear[1].toLowerCase()];
    if (mm !== undefined) return `${monthYear[2]}-${mm}`;
  }
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(clean);
  if (iso?.[1] !== undefined) return iso[1];
  const bareYear = /\b(20\d{2})\b/u.exec(clean);
  if (bareYear?.[1] !== undefined) return bareYear[1];
  return null;
}

/**
 * Classifies and filters structured board entries for restricted-electorate special districts
 * (soil conservation, groundwater management, irrigation, drainage) across any state.
 * Drops appointed associates, managers, employees, ex-officio entries, and contact-bearing text;
 * preserves explicit vacancies; marks `sizeOpen: true` when observed count is below `minExpectedSeats`.
 */
export function parseRestrictedDistrictRosterEntries(
  entries: readonly RestrictedBoardMemberInput[],
  meta: {
    readonly directory: string;
    readonly state: string;
    readonly districtName: string;
    readonly county: string | null;
    readonly franchise: ElectorateFranchise;
    readonly minExpectedSeats?: number;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): ParsedRestrictedBoardResult {
  const observations: RestrictedBoardObservation[] = [];
  const exclusions: RestrictedBoardExclusion[] = [];
  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let vacancies = 0;

  for (const entry of entries) {
    const rawName = words(entry.rawName);
    const rawRole = words(entry.rawRole ?? '');
    const combined = `${rawName} ${rawRole}`.trim();
    if (combined === '') continue;

    if (/\bassociate\s+supervisor\b/iu.test(combined)) {
      exclusions.push({ rawText: rawRole || rawName, reason: 'appointed_associate' });
      continue;
    }
    if (/\bex[- ]?officio\b/iu.test(combined)) {
      exclusions.push({ rawText: rawRole || rawName, reason: 'ex_officio' });
      continue;
    }
    if (EXCLUDED_NON_ELECTED_ROLE_RE.test(combined)) {
      exclusions.push({ rawText: rawRole || rawName, reason: 'staff_or_manager' });
      continue;
    }

    const seatLabel = entry.divisionOrRegion ? words(entry.divisionOrRegion) : null;
    const termEnd = parseRestrictedTermEnd(entry.termText);

    if (VACANT_BOARD_SLOT_RE.test(rawName)) {
      vacancies++;
      observations.push({
        name: null,
        role: null,
        seatLabel,
        termEnd,
        status: 'vacancy',
        fillingUnexpiredTerm: Boolean(entry.fillingUnexpiredTerm),
      });
      continue;
    }

    if (looksPersonal(rawName) || /[@\d]|https?:/iu.test(rawName)) {
      exclusions.push({ rawText: '[redacted contact text]', reason: 'personal_contact' });
      continue;
    }

    const parsed = holderName(rawName);
    if (parsed === null) continue;
    const dedupeKey = `${parsed.full.toLowerCase()}|${seatLabel?.toLowerCase() ?? ''}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const role = rawRole !== '' && ALLOWED_BOARD_ROLE_RE.test(rawRole) ? rawRole : null;
    observations.push({
      name: parsed.full,
      role,
      seatLabel,
      termEnd,
      status: 'listed',
      fillingUnexpiredTerm: Boolean(entry.fillingUnexpiredTerm),
    });

    if (meta.franchise === 'appointed_excluded') continue;
    if (isTermEndBeyondReaderFloor(termEnd, meta.readOn)) continue;

    const defaultRole = /\bconservation\b/iu.test(meta.districtName) ? 'Supervisor' : 'Director';
    rawRows.push(
      directoryRow({
        directory: meta.directory,
        unit: {
          state: meta.state,
          name: meta.districtName,
          kind: 'special_district',
          county: meta.county,
        },
        officeTitle: defaultRole,
        bodyName: 'Board of Directors',
        role: role ?? defaultRole,
        holder: parsed,
        seat: seatLabel,
        termEnd,
        sourceUrl: meta.sourceUrl,
        quote: `${meta.districtName} [${meta.franchise}]${seatLabel ? ` ${seatLabel}` : ''}: ${parsed.full}${termEnd ? ` (term ${termEnd})` : ''}`,
        readOn: meta.readOn,
      }),
    );
  }

  const clean = cleanRows(rawRows);
  const totalObserved = observations.length;
  const minExpected = meta.minExpectedSeats ?? 0;
  return {
    franchise: meta.franchise,
    includeInGeneralResidentInventory: meta.franchise === 'resident',
    districtName: meta.districtName,
    state: meta.state,
    rows: clean.rows,
    observations,
    exclusions,
    vacancies,
    sizeOpen: minExpected > 0 && totalObserved < minExpected,
  };
}

/**
 * Parses a Groundwater Management District HTML board page with division cards (such as
 * Upper Black Squirrel Creek Groundwater Management District: `Division N`,
 * `Term Expires: February, YYYY`, and explicit `Vacant` slots).
 */
export function parseGroundwaterDivisionBoardHtml(
  html: string,
  meta: {
    readonly state: string;
    readonly districtName: string;
    readonly county: string | null;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): ParsedRestrictedBoardResult {
  const $ = load(html);
  const entries: RestrictedBoardMemberInput[] = [];
  const cards = $('div, li, tr, article, section').filter((_, el) => {
    const text = words($(el).text());
    const divMatches = text.match(/\bDivision\s+\d+\b/giu);
    return divMatches !== null && divMatches.length === 1 && /\bTerm\s+Expires:/iu.test(text);
  });

  const seenDivisions = new Set<string>();
  for (const el of cards.toArray()) {
    const text = words($(el).text());
    const divMatch = /\bDivision\s+(\d+)\b/iu.exec(text);
    const termMatch = /\bTerm\s+Expires:\s*([A-Za-z]+,?\s+20\d{2}|20\d{2})\b/iu.exec(text);
    if (!divMatch?.[1] || !termMatch?.[1]) continue;
    const divLabel = `Division ${divMatch[1]}`;
    if (seenDivisions.has(divLabel)) continue;
    seenDivisions.add(divLabel);

    const beforeDiv = words(text.slice(0, divMatch.index).replace(/[,–—\s-]+$/u, ''));
    const roleMatch =
      /(Board\s+President|Vice[- ]?President|President|Secretary(?:\s*\/\s*Treasurer)?|Treasurer|Director|Member)$/iu.exec(
        beforeDiv,
      );
    const rawRole = roleMatch?.[1] ?? null;
    const rawName = words(
      roleMatch ? beforeDiv.slice(0, roleMatch.index).replace(/[,–—\s-]+$/u, '') : beforeDiv,
    );
    entries.push({
      rawName: rawName || 'Vacant',
      rawRole,
      divisionOrRegion: divLabel,
      termText: termMatch[1],
    });
  }

  return parseRestrictedDistrictRosterEntries(entries, {
    directory: 'co-groundwater-rosters',
    state: meta.state,
    districtName: meta.districtName,
    county: meta.county,
    franchise: 'taxpaying_elector',
    minExpectedSeats: 5,
    sourceUrl: meta.sourceUrl,
    readOn: meta.readOn,
  });
}

// ---------------------------------------------------------------------------------------------
// Grand Valley Drainage District (census:143878, LG 39017) reconciliation & repealed-statute guard

export type GrandValleyDivisionRecord = {
  readonly division: 1 | 2 | 3;
  readonly name: string;
  readonly termEndMonth: string; // e.g. '2028-05'
  readonly sourceKind: 'board_page' | 'cancellation_declaration' | 'transparency_filing';
};

export type GrandValleyReconciliationResult = {
  readonly division: 1 | 2 | 3;
  readonly currentName: string;
  readonly predecessorName: string | null;
  readonly termEndMonth: string;
  readonly requiresOathVerification: boolean;
  readonly status: 'agreed' | 'superseded_by_declaration_and_filing' | 'conflict';
};

const REPEALED_CO_CANCELLATION_SECTION_RE = /\b32-1-804\.1\b/u;

/** Flags a Grand Valley Drainage call/notice citing repealed C.R.S. § 32-1-804.1. */
export function detectRepealedDrainageCitation(text: string): boolean {
  return REPEALED_CO_CANCELLATION_SECTION_RE.test(text);
}

function outerNameTokens(name: string): string {
  const parts = words(name)
    .toLowerCase()
    .replace(/[^a-z\s]/gu, '')
    .split(/\s+/u)
    .filter(Boolean);
  if (parts.length < 2) return parts.join(' ');
  return `${parts[0] ?? ''} ${parts[parts.length - 1] ?? ''}`;
}

/**
 * Reconciles Grand Valley Drainage District division observations across the board page,
 * election cancellation declaration (C.R.S. § 1-13.5-513), and annual transparency filing.
 * When a newer cancellation declaration and transparency filing agree on first/last name for a
 * division whose board page still lists an expiring term, retains the board page name as
 * predecessor evidence and promotes the new winner with `requiresOathVerification: true`.
 */
export function reconcileGrandValleyDivision(
  boardPage: GrandValleyDivisionRecord | null,
  declaration: GrandValleyDivisionRecord | null,
  filing: GrandValleyDivisionRecord | null,
): GrandValleyReconciliationResult | null {
  const division = filing?.division ?? declaration?.division ?? boardPage?.division;
  if (division === undefined) return null;

  if (declaration !== null && filing !== null) {
    if (outerNameTokens(declaration.name) === outerNameTokens(filing.name)) {
      const boardDiffers =
        boardPage !== null && outerNameTokens(boardPage.name) !== outerNameTokens(filing.name);
      return {
        division,
        currentName: declaration.name,
        predecessorName: boardDiffers ? boardPage.name : null,
        termEndMonth: filing.termEndMonth,
        requiresOathVerification: true,
        status: 'superseded_by_declaration_and_filing',
      };
    }
    return {
      division,
      currentName: filing.name,
      predecessorName: boardPage?.name ?? null,
      termEndMonth: filing.termEndMonth,
      requiresOathVerification: true,
      status: 'conflict',
    };
  }

  if (boardPage !== null && filing !== null) {
    if (outerNameTokens(boardPage.name) === outerNameTokens(filing.name)) {
      return {
        division,
        currentName: filing.name,
        predecessorName: null,
        termEndMonth: filing.termEndMonth,
        requiresOathVerification: false,
        status: 'agreed',
      };
    }
    return {
      division,
      currentName: filing.name,
      predecessorName: boardPage.name,
      termEndMonth: filing.termEndMonth,
      requiresOathVerification: true,
      status: 'conflict',
    };
  }

  const sole = filing ?? declaration ?? boardPage;
  if (sole === null) return null;
  return {
    division,
    currentName: sole.name,
    predecessorName: null,
    termEndMonth: sole.termEndMonth,
    requiresOathVerification: sole.sourceKind === 'cancellation_declaration',
    status: 'agreed',
  };
}
