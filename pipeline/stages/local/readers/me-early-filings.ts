// Maine early town nomination-paper filing notices & sending-town school seat parser (CR-82).
//
// Captures printed pickup/return dates, exact local closing times (never fabricating an omitted
// hour), weekend cutoff exceptions (Penobscot Saturday 2027-01-02 — NEVER rolled to Monday!),
// signature thresholds, delivery restrictions (e.g., Clifton no fax/email + signed consent),
// combined municipal offices (Selectperson + Assessor + Overseer as ONE contest), distinct
// sending-town regional school seats (`(district, sendingTown, termYears, election)`), and
// guards against unrelated dollar amounts (e.g., Palermo $2 transfer-station pass != filing fee)
// and unverified water districts (Jay water district held).
import { words } from '../../../sources/state-local-rosters/types.ts';

export type MeFilingOpeningMode =
  'published' | 'new_body_review' | 'identity_review' | 'role_review' | 'hold';

export type MeTownOpening = {
  readonly town: string;
  readonly position: string;
  readonly openings: number | null;
  readonly termYears: number | null;
  readonly sendingTown: string | null;
  readonly regionalDistrict: string | null;
  readonly isCombinedRole: boolean;
  readonly mode: MeFilingOpeningMode;
  readonly slugOrReview: string;
};

export type MeEarlyTownFilingNotice = {
  readonly town: string;
  readonly sourceUrl: string;
  readonly papersAvailableDate: string | null;
  readonly returnDeadlineDate: string | null;
  readonly returnDeadlineTime24: string | null;
  readonly isWeekendCutoff: boolean;
  readonly autoRolledToMonday: false;
  readonly requiresImmediateClerkHoursCheck: boolean;
  readonly electionDate: string | null;
  readonly ballotsAvailableDate: string | null;
  readonly minCertifiedSignatures: number | null;
  readonly maxCertifiedSignatures: number | null;
  readonly requiresSignedConsent: boolean;
  readonly faxAndEmailExcluded: boolean;
  readonly writeInAllowed: boolean;
  readonly filingFeeUsd: number | null;
  readonly feeStatus: 'known' | 'unknown';
  readonly openings: readonly MeTownOpening[];
  readonly explicitOpeningCount: number;
  readonly guards: readonly string[];
};

const ME_MONTHS: Readonly<Record<string, string>> = {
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
};

const WORD_INT: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

function parseMeDate(raw: string | undefined, defaultYear = 2027): string | null {
  if (!raw) return null;
  const s = words(raw);
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(s);
  if (iso?.[0]) return iso[0];
  const full =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      s,
    );
  if (full?.[1] && full[2] && full[3]) {
    const mm = ME_MONTHS[full[1].toLowerCase()];
    if (mm) return `${full[3]}-${mm}-${full[2].padStart(2, '0')}`;
  }
  const noYear =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/iu.exec(
      s,
    );
  if (noYear?.[1] && noYear[2]) {
    const mm = ME_MONTHS[noYear[1].toLowerCase()];
    if (mm) {
      const year = mm === '12' ? defaultYear - 1 : defaultYear;
      return `${String(year)}-${mm}-${noYear[2].padStart(2, '0')}`;
    }
  }
  return null;
}

function parseMeTime24(raw: string | undefined): string | null {
  if (!raw) return null;
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/iu.exec(raw);
  if (!m?.[1] || !m[3]) return null;
  let hr = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (!Number.isInteger(hr) || hr < 1 || hr > 12 || min < 0 || min > 59) return null;
  const pm = m[3].toLowerCase().startsWith('p');
  if (pm && hr < 12) hr += 12;
  if (!pm && hr === 12) hr = 0;
  return `${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** True if an ISO `YYYY-MM-DD` date falls on Saturday (6) or Sunday (0) in UTC. */
export function isWeekendIsoDate(isoDate: string | null): boolean {
  if (!isoDate) return false;
  const ms = Date.parse(`${isoDate}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return false;
  const dow = new Date(ms).getUTCDay();
  return dow === 0 || dow === 6;
}

function slugPart(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/**
 * Parses a Maine town nomination-papers / early filing notice into structured deadlines,
 * filing-requirement controls, and explicit openings (preserving weekend cutoffs verbatim,
 * separating sending-town regional school seats, keeping combined Select/Assessor/Overseer
 * offices as one contest, and rejecting unrelated dollar amounts such as transfer-station fees).
 */
export function parseMeEarlyTownFilingNotice(input: {
  readonly town: string;
  readonly sourceUrl: string;
  readonly text: string;
  readonly targetCycleYear?: number;
}): MeEarlyTownFilingNotice {
  const targetYear = input.targetCycleYear ?? 2027;
  const town = words(input.town);
  const townSlug = slugPart(town);
  const text = input.text;
  const cleaned = words(text);
  const guards: string[] = [];

  // Dates & exact local times
  const availMatch =
    /\b(?:papers?\s+(?:are\s+)?available|obtain\s+papers?|pickup\s+begins?|available\s+(?:at\s+the\s+town\s+(?:office|clerk)\s+)?(?:starting|beginning|on|as\s+of))\s*[^.;\n]{0,40}?((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.]*\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+20\d{2})?)/iu.exec(
      cleaned,
    );
  const returnMatch =
    /\b(?:return(?:ed)?|file(?:d)?|submit(?:ted)?|due)[^.;\n]{0,45}?\b(?:no\s+later\s+than|by|on\s+or\s+before)\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.]*\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+20\d{2})?)(?:[^.;\n]{0,25}?(?:at|by)\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)))?/iu.exec(
      cleaned,
    );
  const electionMatch =
    /\b(?:secret\s+ballot\s+election|municipal\s+election|town\s+meeting\s+vote|annual\s+town\s+election)\b[^.;\n]{0,50}?\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.]*\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2})/iu.exec(
      cleaned,
    );
  const ballotsMatch =
    /\bballots?\s+available\b[^.;\n]{0,40}?\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.]*\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+20\d{2})?)/iu.exec(
      cleaned,
    );

  const papersAvailableDate = parseMeDate(availMatch?.[1], targetYear);
  const returnDeadlineDate = parseMeDate(returnMatch?.[1], targetYear);
  const returnDeadlineTime24 = parseMeTime24(returnMatch?.[2]);
  const isWeekendCutoff = isWeekendIsoDate(returnDeadlineDate);
  if (isWeekendCutoff) {
    guards.push('weekend_cutoff_preserved_no_auto_monday_roll');
  }
  if (returnDeadlineDate !== null && returnDeadlineTime24 === null) {
    guards.push('closing_hour_not_printed');
  }

  // Signature thresholds (range "25-100" / "at least 25" / "minimum of 25")
  let minCertifiedSignatures: number | null = null;
  let maxCertifiedSignatures: number | null = null;
  const sigRange =
    /\b(\d{2,3})\s*(?:-|–|to)\s*(\d{2,4})\s+(?:certified\s+|registered\s+|local\s+|qualified\s+)*signatures?\b|\b(?:between|from)\s+(\d{2,3})\s+(?:and|to)\s+(\d{2,4})\s+(?:certified\s+|registered\s+|local\s+|qualified\s+)*signatures?\b/iu.exec(
      cleaned,
    );
  if (sigRange) {
    minCertifiedSignatures = Number(sigRange[1] ?? sigRange[3]);
    maxCertifiedSignatures = Number(sigRange[2] ?? sigRange[4]);
  } else {
    const sigMin =
      /\b(?:at\s+least\s+|minimum\s+(?:of\s+)?|require[sd]?\s+)(\d{2,3})\s+(?:certified\s+|registered\s+|local\s+|qualified\s+)*signatures?\b/iu.exec(
        cleaned,
      );
    if (sigMin?.[1]) {
      minCertifiedSignatures = Number(sigMin[1]);
    }
  }

  const requiresSignedConsent = /\bsigned\s+(?:candidate\s+)?consent\b|\bconsent\s+form\b/iu.test(
    cleaned,
  );
  const faxAndEmailExcluded =
    /\bno\s+(?:fax|email|e-?mail|electronic)\b|\bfax\s+and\s+e-?mail\s+(?:are\s+)?(?:not\s+accepted|excluded)\b/iu.test(
      cleaned,
    );
  const writeInAllowed = /\bwrite-?in\b/iu.test(cleaned);

  // Never mistake nearby municipal fees (e.g. Palermo "$2 transfer station pass") for a filing fee!
  const feeMatch =
    /\b(?:nomination|filing|candidate)\s+fee\s*(?:of|is|:)?\s*\$\s*(\d+(?:\.\d{2})?)\b/iu.exec(
      cleaned,
    );
  const filingFeeUsd = feeMatch?.[1] ? Number(feeMatch[1]) : null;
  if (/\btransfer\s+station\b/iu.test(cleaned)) {
    guards.push('unrelated_transfer_station_price_excluded');
  }

  // Extract openings line-by-line / clause-by-clause
  const openings: MeTownOpening[] = [];
  const clauses = text
    .split(/\r?\n|[;•·]/u)
    .map((c) => words(c))
    .filter(Boolean);

  for (const clause of clauses) {
    // Water district guard (Jay): hold pending identity & voter franchise verification
    if (/\bwater\s+district\b/iu.test(clause)) {
      openings.push({
        town,
        position: 'Water District',
        openings: null,
        termYears: null,
        sendingTown: null,
        regionalDistrict: null,
        isCombinedRole: false,
        mode: 'hold',
        slugOrReview: `hold:${townSlug}-water`,
      });
      guards.push('water_district_held_pending_franchise_and_identity');
      continue;
    }

    const countMatch = /\b(one|two|three|four|five|six|[1-6])\s*(?:\(\s*\d\s*\))?\b/iu.exec(clause);
    const termMatch =
      /\b(one|two|three|four|five|six|[1-6])\s*(?:\(\s*\d\s*\))?[-\s]*year\b/iu.exec(clause);
    const termYears = termMatch?.[1]
      ? (WORD_INT[termMatch[1].toLowerCase()] ?? Number(termMatch[1]))
      : null;

    // Make sure the count isn't actually the term-years token itself!
    let count: number | null = null;
    if (countMatch?.[1]) {
      const idxAfter = countMatch.index + countMatch[0].length;
      const tail = clause.slice(idxAfter);
      if (!/^[-\s]*years?\b/iu.test(tail)) {
        count = WORD_INT[countMatch[1].toLowerCase()] ?? Number(countMatch[1]);
      }
    }

    // 1. Combined Selectperson + Assessor + Overseer (Penobscot, Limington) -> ONE contest
    if (
      /\bselect(?:person|man|board|men)?\b/iu.test(clause) &&
      (/\bassessor\b/iu.test(clause) || /\boverseer/iu.test(clause))
    ) {
      openings.push({
        town,
        position: 'Selectperson + Assessor + Overseer',
        openings: count,
        termYears,
        sendingTown: null,
        regionalDistrict: null,
        isCombinedRole: true,
        mode: 'published',
        slugOrReview: `me-${townSlug}-town-select-board`,
      });
      continue;
    }

    // 2. Regional school unit / MSAD sending-town seat (RSU 12, RSU 63 / MSAD 63, MSAD 41, RSU 73)
    const rsuMatch = /\b(RSU|MSAD|SAD)\s*#?\s*(\d+)\b/iu.exec(clause);
    if (rsuMatch?.[1] && rsuMatch[2]) {
      const prefix = rsuMatch[1].toUpperCase();
      const num = rsuMatch[2];
      const districtLabel = `${prefix} ${num}`;
      const isIdentityReview =
        (townSlug === 'clifton' && num === '63') || (townSlug === 'jay' && num === '73');
      const slug =
        prefix === 'RSU' && num !== '63'
          ? `me-regional-school-unit-${num}-board-of-directors`
          : `me-school-administrative-district-${num}-board-of-directors`;
      openings.push({
        town,
        position: `${districtLabel} Director`,
        openings: count,
        termYears,
        sendingTown: town,
        regionalDistrict: districtLabel,
        isCombinedRole: false,
        mode: isIdentityReview ? 'identity_review' : 'published',
        slugOrReview: slug,
      });
      continue;
    }

    // 3. Local Select Board / Selectpersons
    if (/\b(?:select\s+board|selectpersons?|selectmen|board\s+of\s+selectmen)\b/iu.test(clause)) {
      openings.push({
        town,
        position: 'Select Board',
        openings: count,
        termYears,
        sendingTown: null,
        regionalDistrict: null,
        isCombinedRole: false,
        mode: 'published',
        slugOrReview: `me-${townSlug}-town-select-board`,
      });
      continue;
    }

    // 4. Local School Committee / School Board
    if (/\bschool\s+(?:committee|board)\b/iu.test(clause)) {
      openings.push({
        town,
        position: 'School Committee',
        openings: count,
        termYears,
        sendingTown: null,
        regionalDistrict: null,
        isCombinedRole: false,
        mode: 'published',
        slugOrReview: `me-${townSlug}-town-schools-school-committee`,
      });
      continue;
    }

    // 5. Planning Board (new body review — never conflate appointed/alternate seats)
    if (/\bplanning\s+board\b/iu.test(clause) && !/\b(?:appointed|alternate)\b/iu.test(clause)) {
      openings.push({
        town,
        position: 'Planning Board',
        openings: count,
        termYears,
        sendingTown: null,
        regionalDistrict: null,
        isCombinedRole: false,
        mode: 'new_body_review',
        slugOrReview: `review:me-${townSlug}-town-select-board/planning-board`,
      });
      continue;
    }

    // 6. Finance Committee (Penobscot new body review)
    if (/\bfinance\s+committee\b/iu.test(clause)) {
      openings.push({
        town,
        position: 'Finance Committee',
        openings: count,
        termYears,
        sendingTown: null,
        regionalDistrict: null,
        isCombinedRole: false,
        mode: 'new_body_review',
        slugOrReview: `review:me-${townSlug}-town-select-board/finance-committee`,
      });
      continue;
    }

    // 7. Library Trustee (Limington Davis Memorial Library Trustee — new body review)
    if (/\blibrary\s+trustee\b/iu.test(clause)) {
      openings.push({
        town,
        position: 'Davis Memorial Library Trustee',
        openings: count,
        termYears,
        sendingTown: null,
        regionalDistrict: null,
        isCombinedRole: false,
        mode: 'new_body_review',
        slugOrReview: `review:me-${townSlug}-town-select-board/davis-memorial-library-trustee`,
      });
      continue;
    }

    // 8. Standalone Assessor / General Assistance (Palermo reviews)
    if (/\bassessors?\b/iu.test(clause)) {
      openings.push({
        town,
        position: 'Assessor',
        openings: count,
        termYears,
        sendingTown: null,
        regionalDistrict: null,
        isCombinedRole: false,
        mode: 'new_body_review',
        slugOrReview: `review:me-${townSlug}-town-select-board/assessors`,
      });
      continue;
    }
    if (/\bgeneral\s+assistance\b/iu.test(clause)) {
      openings.push({
        town,
        position: 'General Assistance Administrator',
        openings: count,
        termYears,
        sendingTown: null,
        regionalDistrict: null,
        isCombinedRole: false,
        mode: 'role_review',
        slugOrReview: `review:me-${townSlug}-town-select-board/general-assistance`,
      });
    }
  }

  const explicitOpeningCount = openings.reduce(
    (sum, o) => sum + (o.mode !== 'hold' && o.openings !== null ? o.openings : 0),
    0,
  );

  return {
    town,
    sourceUrl: input.sourceUrl,
    papersAvailableDate,
    returnDeadlineDate,
    returnDeadlineTime24,
    isWeekendCutoff,
    autoRolledToMonday: false,
    requiresImmediateClerkHoursCheck: isWeekendCutoff || returnDeadlineTime24 === null,
    electionDate: parseMeDate(electionMatch?.[1], targetYear),
    ballotsAvailableDate: parseMeDate(ballotsMatch?.[1], targetYear),
    minCertifiedSignatures,
    maxCertifiedSignatures,
    requiresSignedConsent,
    faxAndEmailExcluded,
    writeInAllowed,
    filingFeeUsd,
    feeStatus: filingFeeUsd !== null ? 'known' : 'unknown',
    openings,
    explicitOpeningCount,
    guards,
  };
}

/**
 * Curated immediate-watch Maine early-filing targets for the 2027 town cycle (starting with
 * Penobscot's Saturday 2027-01-02 exception and Limington's 2027-01-04 return).
 */
export const ME_EARLY_TOWN_FILING_TARGETS = Object.freeze([
  {
    town: 'Penobscot',
    sourceUrl: 'https://penobscotmaine.org/news/town-of-penobscot-nomination-papers-available',
    returnDate: '2027-01-02',
    returnTime24: null,
    isWeekendException: true,
  },
  {
    town: 'Limington',
    sourceUrl: 'https://limingtonmaine.gov/news/info-for-limington-residents',
    returnDate: '2027-01-04',
    returnTime24: null,
    isWeekendException: false,
  },
  {
    town: 'Palermo',
    sourceUrl: 'https://www.townofpalermo.org/',
    returnDate: '2027-01-12',
    returnTime24: '12:30',
    isWeekendException: false,
  },
  {
    town: 'Clifton',
    sourceUrl: 'https://cliftonme.com/',
    returnDate: '2027-01-15',
    returnTime24: '16:00',
    isWeekendException: false,
  },
  {
    town: 'Brownville',
    sourceUrl: 'https://www.brownville.org/',
    returnDate: '2027-01-15',
    returnTime24: '14:00',
    isWeekendException: false,
  },
  {
    town: 'Whitefield',
    sourceUrl:
      'https://townofwhitefield.com/news-and-notices/nomination-papers-for-2027-municipal-election/',
    returnDate: '2027-01-19',
    returnTime24: null,
    isWeekendException: false,
  },
  {
    town: 'Blue Hill',
    sourceUrl: 'https://bluehillme.gov/2026/12/nomination-papers-now-available/',
    returnDate: '2027-02-01',
    returnTime24: null,
    isWeekendException: false,
  },
  {
    town: 'Jay',
    sourceUrl: 'https://www.jay-maine.org/2027-annual-town-meeting-timeline/',
    returnDate: '2027-02-25',
    returnTime24: null,
    isWeekendException: false,
  },
] as const);
