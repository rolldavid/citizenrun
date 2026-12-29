// Shared helpers for dated official papers, newspaper legal notices, and signed public filings.
//
// Core invariants enforced here:
// 1. Always evaluate currency from the paper's own publication or issue date (`paperDate`),
//    never from the day the pipeline read or re-read the file (`readOn`).
// 2. A printed election notice lists candidates on the ballot, not certified winners. A sole
//    candidate may qualify only on or after the statutory handover date with explicit basis
//    `"only candidate on the ballot"`, never before handover, never in contested races, and never
//    when the candidate declined or withdrew.
// 3. Newspaper county is not always notice county (regional papers routinely print neighboring
//    counties' notices). Always resolve the authoritative county from the notice text itself and
//    never place a notice into the newspaper's county when the text disagrees or omits it.
// 4. A dated paper may fill an empty seat or confirm an incumbent, never remove a sitting holder
//    by date alone.

export const SOLE_CANDIDATE_BALLOT_BASIS = 'only candidate on the ballot' as const;

export const DEFAULT_DATED_PAPER_MAX_AGE_MONTHS = 15;

export type DatedPaperRole =
  'candidate_notice' | 'canvass_result' | 'signed_record' | 'annual_meeting_notice';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/u;

const MONTH_INDEX: Readonly<Record<string, number>> = {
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

/** Validates a real calendar `YYYY-MM-DD` date string (rejects invalid dates like `2026-02-30`). */
export function parseIsoDateStrict(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== trimmed) return null;
  return trimmed;
}

/** Parses an English calendar date such as `"October 1, 2026"`, `"Oct. 15, 2026"`, or `"26th day of February, 2026"`. */
export function parseWrittenCalendarDate(raw: string): string | null {
  const cleaned = raw.replace(/\s+/gu, ' ').trim();
  const iso = parseIsoDateStrict(cleaned);
  if (iso !== null) return iso;

  const mdySlash = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/u.exec(cleaned);
  if (mdySlash?.[1] && mdySlash[2] && mdySlash[3]) {
    const candidate = `${mdySlash[3]}-${String(Number(mdySlash[1])).padStart(2, '0')}-${String(Number(mdySlash[2])).padStart(2, '0')}`;
    return parseIsoDateStrict(candidate);
  }

  const monthFirst =
    /^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})$/iu.exec(
      cleaned,
    );
  if (monthFirst?.[1] && monthFirst[2] && monthFirst[3]) {
    const month = MONTH_INDEX[monthFirst[1].toLowerCase()];
    if (month === undefined) return null;
    const candidate = `${monthFirst[3]}-${String(month).padStart(2, '0')}-${String(Number(monthFirst[2])).padStart(2, '0')}`;
    return parseIsoDateStrict(candidate);
  }

  const dayOfMonth =
    /^(?:the\s+)?(\d{1,2})\s*(?:st|nd|rd|th)?\s+day\s+of\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?,?\s+(?:A\.?D\.?\s+)?(20\d{2})$/iu.exec(
      cleaned,
    );
  if (dayOfMonth?.[1] && dayOfMonth[2] && dayOfMonth[3]) {
    const month = MONTH_INDEX[dayOfMonth[2].toLowerCase()];
    if (month === undefined) return null;
    const candidate = `${dayOfMonth[3]}-${String(month).padStart(2, '0')}-${String(Number(dayOfMonth[1])).padStart(2, '0')}`;
    return parseIsoDateStrict(candidate);
  }

  return null;
}

/**
 * Extracts a paper publication date (`YYYY-MM-DD`) from a press-notice URL or filename such as
 * `https://kansaspublicnotices.com/KSLegals/2026/31549-2026-10-01_1001.pdf`.
 */
export function extractPaperDateFromUrl(urlOrFilename: string): string | null {
  const match = /(?:^|[/_-])(\d{4}-\d{2}-\d{2})(?:[_.-]|$)/u.exec(urlOrFilename);
  return match?.[1] ? parseIsoDateStrict(match[1]) : null;
}

/**
 * Extracts an explicit publication date from notice text (`Published in ... Oct. 1, 2026`,
 * `First published ... October 09, 2026`, etc.). Never falls back to read date.
 */
export function extractPaperDateFromText(text: string): string | null {
  const collapsed = text.replace(/\s+/gu, ' ');
  const patterns = [
    /(?:First\s+)?Published\s+in\b[^.\n]{0,120}?\b((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2})\b/iu,
    /(?:First\s+)?Published\s+in\b[^.\n]{0,120}?\b(?:on\s+the\s+)?(?:\d{1,2}(?:st|nd|rd|th)?,\s+)*(\d{1,2}(?:st|nd|rd|th)?\s+days?\s+of\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?,?\s+20\d{2})\b/iu,
  ];
  for (const re of patterns) {
    const m = re.exec(collapsed);
    if (!m?.[1]) continue;
    const normalized = m[1].replace(/\bdays\s+of\b/iu, 'day of');
    const parsed = parseWrittenCalendarDate(normalized);
    if (parsed !== null) return parsed;
  }
  return null;
}

/**
 * Resolves a paper's publication date from an explicit date, notice URL/filename, or published
 * date line in text. Returns `null` when no paper date is proven; never substitutes `readOn`.
 */
export function resolvePaperDate(input: {
  readonly explicitPaperDate?: string | null;
  readonly url?: string | null;
  readonly text?: string | null;
}): string | null {
  const explicit = parseIsoDateStrict(input.explicitPaperDate);
  if (explicit !== null) return explicit;
  if (input.url) {
    const fromUrl = extractPaperDateFromUrl(input.url);
    if (fromUrl !== null) return fromUrl;
  }
  if (input.text) {
    const fromText = extractPaperDateFromText(input.text);
    if (fromText !== null) return fromText;
  }
  return null;
}

/** True when `paperDate`, `readOn`, and `today` are real ISO dates ordered `paperDate <= readOn <= today`. */
export function isValidPaperDate(paperDate: string, readOn: string, today: string): boolean {
  const p = parseIsoDateStrict(paperDate);
  const r = parseIsoDateStrict(readOn);
  const t = parseIsoDateStrict(today);
  return p !== null && r !== null && t !== null && p <= r && r <= t;
}

/** Adds calendar months to an ISO date, clamping day to the target month's last day. */
export function addCalendarMonths(isoDate: string, months: number): string | null {
  const valid = parseIsoDateStrict(isoDate);
  if (valid === null || !Number.isInteger(months)) return null;
  const year = Number(valid.slice(0, 4));
  const monthIndex = Number(valid.slice(5, 7)) - 1 + months;
  const day = Number(valid.slice(8, 10));
  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export type DatedPaperCurrencyDecision =
  | {
      readonly status: 'current';
      readonly paperDate: string;
      readonly proofValidUntil: string;
      readonly canFillEmptySeat: true;
      readonly canConfirmHolder: true;
      readonly canRemoveExisting: false;
    }
  | {
      readonly status: 'invalid_date' | 'before_term_start' | 'term_intervened' | 'expired_proof';
      readonly paperDate: string | null;
      readonly canFillEmptySeat: false;
      readonly canConfirmHolder: false;
      readonly canRemoveExisting: false;
    };

/**
 * Evaluates whether a dated official paper (signed budget notice, annual statement, or board
 * certificate) proves a sitting holder on `today`. Always judges by `paperDate`, never `readOn`.
 * A paper may fill an empty seat or confirm an incumbent, never remove a sitting holder.
 */
export function evaluateDatedPaperCurrency(input: {
  readonly paperDate: string | null | undefined;
  readonly readOn: string;
  readonly today: string;
  /** Start date of the current term (`YYYY-MM-DD`). Paper must be on/after this date. */
  readonly termStart: string;
  /** Optional next term start (`YYYY-MM-DD`). No new term may intervene between `paperDate` and `today`. */
  readonly nextTermStart?: string | null;
  /** Proof horizon in months (default 15). */
  readonly maxAgeMonths?: number;
}): DatedPaperCurrencyDecision {
  const paperDate = parseIsoDateStrict(input.paperDate);
  const termStart = parseIsoDateStrict(input.termStart);
  const nextTermStart = input.nextTermStart ? parseIsoDateStrict(input.nextTermStart) : null;
  if (
    paperDate === null ||
    termStart === null ||
    !isValidPaperDate(paperDate, input.readOn, input.today) ||
    (input.nextTermStart != null && nextTermStart === null)
  ) {
    return {
      status: 'invalid_date',
      paperDate,
      canFillEmptySeat: false,
      canConfirmHolder: false,
      canRemoveExisting: false,
    };
  }
  if (paperDate < termStart) {
    return {
      status: 'before_term_start',
      paperDate,
      canFillEmptySeat: false,
      canConfirmHolder: false,
      canRemoveExisting: false,
    };
  }
  if (nextTermStart !== null && paperDate < nextTermStart && input.today >= nextTermStart) {
    return {
      status: 'term_intervened',
      paperDate,
      canFillEmptySeat: false,
      canConfirmHolder: false,
      canRemoveExisting: false,
    };
  }
  const maxAgeMonths = input.maxAgeMonths ?? DEFAULT_DATED_PAPER_MAX_AGE_MONTHS;
  const ageLimit = addCalendarMonths(paperDate, maxAgeMonths);
  if (ageLimit === null || input.today > ageLimit) {
    return {
      status: 'expired_proof',
      paperDate,
      canFillEmptySeat: false,
      canConfirmHolder: false,
      canRemoveExisting: false,
    };
  }
  const proofValidUntil =
    nextTermStart !== null && nextTermStart < ageLimit ? nextTermStart : ageLimit;
  return {
    status: 'current',
    paperDate,
    proofValidUntil,
    canFillEmptySeat: true,
    canConfirmHolder: true,
    canRemoveExisting: false,
  };
}

export type BallotNoticeCandidateDecision =
  | {
      readonly status: 'qualified';
      readonly basis: typeof SOLE_CANDIDATE_BALLOT_BASIS;
      readonly paperDate: string;
      readonly termStart: string;
      readonly termEnd: string;
      readonly canRemoveExisting: false;
    }
  | {
      readonly status:
        | 'invalid_paper_date'
        | 'no_filing'
        | 'contested'
        | 'declined'
        | 'before_handover'
        | 'term_ended';
      readonly basis: typeof SOLE_CANDIDATE_BALLOT_BASIS | null;
      readonly paperDate: string | null;
      readonly effectiveOn: string | null;
      readonly canRemoveExisting: false;
    };

/**
 * Evaluates a printed general-election ballot notice for a single-seat office.
 *
 * A notice lists candidates, not certified winners:
 * - Zero candidates (`No Filing`) does not prove an empty seat (write-ins can still win).
 * - Two or more candidates (`contested`) must wait for certified canvass results.
 * - A sole candidate who declined or withdrew is refused.
 * - A sole candidate qualifies ONLY on or after `handoverDate`, with explicit basis
 *   `"only candidate on the ballot"` and `paperDate < electionDate`.
 */
export function evaluateBallotNoticeCandidate(input: {
  readonly paperDate: string | null | undefined;
  readonly readOn: string;
  readonly today: string;
  readonly electionDate: string;
  readonly handoverDate: string;
  readonly nextTermEnd: string;
  readonly candidateCount: number;
  readonly declined?: boolean;
}): BallotNoticeCandidateDecision {
  const paperDate = parseIsoDateStrict(input.paperDate);
  const electionDate = parseIsoDateStrict(input.electionDate);
  const handoverDate = parseIsoDateStrict(input.handoverDate);
  const nextTermEnd = parseIsoDateStrict(input.nextTermEnd);

  if (
    paperDate === null ||
    electionDate === null ||
    handoverDate === null ||
    nextTermEnd === null ||
    !isValidPaperDate(paperDate, input.readOn, input.today) ||
    paperDate >= electionDate ||
    handoverDate <= electionDate ||
    nextTermEnd <= handoverDate
  ) {
    return {
      status: 'invalid_paper_date',
      basis: null,
      paperDate,
      effectiveOn: null,
      canRemoveExisting: false,
    };
  }
  if (!Number.isInteger(input.candidateCount) || input.candidateCount <= 0) {
    return {
      status: 'no_filing',
      basis: null,
      paperDate,
      effectiveOn: null,
      canRemoveExisting: false,
    };
  }
  if (input.candidateCount > 1) {
    return {
      status: 'contested',
      basis: null,
      paperDate,
      effectiveOn: null,
      canRemoveExisting: false,
    };
  }
  if (input.declined === true) {
    return {
      status: 'declined',
      basis: null,
      paperDate,
      effectiveOn: null,
      canRemoveExisting: false,
    };
  }
  if (input.today < handoverDate) {
    return {
      status: 'before_handover',
      basis: SOLE_CANDIDATE_BALLOT_BASIS,
      paperDate,
      effectiveOn: handoverDate,
      canRemoveExisting: false,
    };
  }
  if (input.today > nextTermEnd) {
    return {
      status: 'term_ended',
      basis: SOLE_CANDIDATE_BALLOT_BASIS,
      paperDate,
      effectiveOn: handoverDate,
      canRemoveExisting: false,
    };
  }
  return {
    status: 'qualified',
    basis: SOLE_CANDIDATE_BALLOT_BASIS,
    paperDate,
    termStart: handoverDate,
    termEnd: nextTermEnd,
    canRemoveExisting: false,
  };
}

/** Complete 105 Kansas counties mapped to their 5-digit Census county FIPS codes. */
export const KS_COUNTY_FIPS: Readonly<Record<string, string>> = Object.freeze({
  Allen: '20001',
  Anderson: '20003',
  Atchison: '20005',
  Barber: '20007',
  Barton: '20009',
  Bourbon: '20011',
  Brown: '20013',
  Butler: '20015',
  Chase: '20017',
  Chautauqua: '20019',
  Cherokee: '20021',
  Cheyenne: '20023',
  Clark: '20025',
  Clay: '20027',
  Cloud: '20029',
  Coffey: '20031',
  Comanche: '20033',
  Cowley: '20035',
  Crawford: '20037',
  Decatur: '20039',
  Dickinson: '20041',
  Doniphan: '20043',
  Douglas: '20045',
  Edwards: '20047',
  Elk: '20049',
  Ellis: '20051',
  Ellsworth: '20053',
  Finney: '20055',
  Ford: '20057',
  Franklin: '20059',
  Geary: '20061',
  Gove: '20063',
  Graham: '20065',
  Grant: '20067',
  Gray: '20069',
  Greeley: '20071',
  Greenwood: '20073',
  Hamilton: '20075',
  Harper: '20077',
  Harvey: '20079',
  Haskell: '20081',
  Hodgeman: '20083',
  Jackson: '20085',
  Jefferson: '20087',
  Jewell: '20089',
  Johnson: '20091',
  Kearny: '20093',
  Kingman: '20095',
  Kiowa: '20097',
  Labette: '20099',
  Lane: '20101',
  Leavenworth: '20103',
  Lincoln: '20105',
  Linn: '20107',
  Logan: '20109',
  Lyon: '20111',
  Marion: '20115',
  Marshall: '20117',
  McPherson: '20113',
  Meade: '20119',
  Miami: '20121',
  Mitchell: '20123',
  Montgomery: '20125',
  Morris: '20127',
  Morton: '20129',
  Nemaha: '20131',
  Neosho: '20133',
  Ness: '20135',
  Norton: '20137',
  Osage: '20139',
  Osborne: '20141',
  Ottawa: '20143',
  Pawnee: '20145',
  Phillips: '20147',
  Pottawatomie: '20149',
  Pratt: '20151',
  Rawlins: '20153',
  Reno: '20155',
  Republic: '20157',
  Rice: '20159',
  Riley: '20161',
  Rooks: '20163',
  Rush: '20165',
  Russell: '20167',
  Saline: '20169',
  Scott: '20171',
  Sedgwick: '20173',
  Seward: '20175',
  Shawnee: '20177',
  Sheridan: '20179',
  Sherman: '20181',
  Smith: '20183',
  Stafford: '20185',
  Stanton: '20187',
  Stevens: '20189',
  Sumner: '20191',
  Thomas: '20193',
  Trego: '20195',
  Wabaunsee: '20197',
  Wallace: '20199',
  Washington: '20201',
  Wichita: '20203',
  Wilson: '20205',
  Woodson: '20207',
  Wyandotte: '20209',
});

/** Known press-portal spelling aliases for Kansas counties (e.g., `Kearney` -> `Kearny`). */
export const KS_COUNTY_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  kearney: 'Kearny',
  mcpherson: 'McPherson',
});

export const KS_COUNTIES: readonly string[] = Object.freeze(Object.keys(KS_COUNTY_FIPS));

function normalizeCountyToken(raw: string): string {
  return raw
    .replace(/\s+county$/iu, '')
    .replace(/[^A-Za-z ]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

/** Resolves a Kansas county name (with or without `"County"`, including `Kearney` typo) to canonical name. */
export function canonicalKsCounty(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const norm = normalizeCountyToken(raw);
  if (norm === '') return null;
  const alias = KS_COUNTY_ALIASES[norm];
  if (alias !== undefined) return alias;
  for (const name of KS_COUNTIES) {
    if (name.toLowerCase() === norm) return name;
  }
  return null;
}

/** Returns the 5-digit Census FIPS code for a Kansas county name, or `null` if unknown. */
export function ksCountyFips(raw: string | null | undefined): string | null {
  const canonical = canonicalKsCounty(raw);
  return canonical ? (KS_COUNTY_FIPS[canonical] ?? null) : null;
}

export type NoticeCountyResolution =
  | {
      readonly status: 'ok';
      readonly noticeCounty: string;
      readonly paperCounty: string | null;
      /** True when the newspaper's county differs from the county named inside the notice text. */
      readonly crossCountyPaper: boolean;
    }
  | {
      readonly status: 'missing' | 'ambiguous';
      readonly candidates: readonly string[];
      readonly paperCounty: string | null;
    };

const WEIGHTED_COUNTY_PATTERNS: readonly (readonly [RegExp, number])[] = [
  [
    /\b(?:Office\s+of\s+(?:the\s+)?(?:County\s+)?)?Election\s+Officer[,.\s]+([A-Z][A-Za-z]+)\s+County\b/giu,
    6,
  ],
  [/\b([A-Z][A-Za-z]+)\s+County\s+(?:Election\s+Officer|Election\s+Official)\b/giu, 6],
  [
    /\b(?:County\s+Clerk|Election\s+Officer|Election\s+Official)\s+(?:of|in\s+and\s+for)\s+(?:the\s+)?(?:County\s+of\s+)?([A-Z][A-Za-z]+)(?:\s+County)?\b/giu,
    5,
  ],
  [/\b([A-Z][A-Za-z]+)\s+County\s+Clerk\b/giu, 4],
  [/\bOfficial\s+(?:General\s+)?Ballot\s+(?:of|in)\s+([A-Z][A-Za-z]+)\s+County\b/giu, 5],
  [/\b([A-Z][A-Za-z]+)\s+County\s+General\s+Election\b/giu, 4],
  [/\b([A-Z][A-Za-z]+)\s+County\s+Conservation\s+District\b/giu, 5],
  [/\bAll\s+in\s+the\s+county\s+of\s+([A-Z][A-Za-z]+)\b/giu, 5],
  [
    /\bState\s+of\s+K(?:ansas|asnas)[,.\s]+(?:County\s+of\s+)?([A-Z][A-Za-z]+)(?:\s+County)?\b/giu,
    4,
  ],
  [/\bCounty\s+of\s+([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?)\b/giu, 2],
  [/\b([A-Z][A-Za-z]+)\s+County\s+(?:Election|Commissioner|Offices)\b/giu, 2],
  [/\bqualified\s+electors\s+(?:of|in)\s+([A-Z][A-Za-z]+)\s+County\b/giu, 3],
  [/\bin\s+and\s+for\s+(?:the\s+)?(?:County\s+of\s+)?([A-Z][A-Za-z]+)(?:\s+County)?\b/giu, 2],
  [/\b([A-Z][A-Za-z]+)\s+County\s*[-–—]\s*November\s+3,\s*2026\b/giu, 3],
  [/\b([A-Z][A-Za-z]+)\s+County,\s*Kansas\b/giu, 2],
];

/**
 * Resolves the authoritative county of a legal notice from the notice text itself, guarding
 * against cross-county newspaper publication (`newspaper county != notice county`).
 *
 * Never trusts `paperCounty` alone when the notice text names a different county or omits a
 * recognizable county. When multiple counties appear in high-signal notice headers (e.g., an
 * adjacent notice on the same broadsheet page), returns `ambiguous` unless one county clearly
 * dominates the notice's official clerk/election/district statements.
 */
export function resolveNoticeCounty(input: {
  readonly text: string;
  readonly paperCounty?: string | null;
  readonly validCounties?: readonly string[];
  readonly aliases?: Readonly<Record<string, string>>;
}): NoticeCountyResolution {
  const validList = input.validCounties ?? KS_COUNTIES;
  const aliases = input.aliases ?? KS_COUNTY_ALIASES;
  const byLower = new Map<string, string>();
  for (const name of validList) {
    byLower.set(name.toLowerCase(), name);
  }

  const lookup = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    const norm = normalizeCountyToken(raw);
    if (!norm) return null;
    const aliased = aliases[norm];
    if (aliased !== undefined) return byLower.get(aliased.toLowerCase()) ?? aliased;
    return byLower.get(norm) ?? null;
  };

  const paperCounty = lookup(input.paperCounty);
  const collapsed = input.text.replace(/-\s*\n\s*/gu, '').replace(/\s+/gu, ' ');

  const counts = new Map<string, number>();
  for (const [pattern, weight] of WEIGHTED_COUNTY_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(collapsed)) !== null) {
      const candidate = lookup(match[1]);
      if (candidate !== null) {
        counts.set(candidate, (counts.get(candidate) ?? 0) + weight);
      }
    }
  }

  if (counts.size === 0) {
    return { status: 'missing', candidates: [], paperCounty };
  }

  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const [top, second] = ranked;
  if (!top) {
    return { status: 'missing', candidates: [], paperCounty };
  }
  // If multiple counties appear in high-signal positions, require a clear winner (at least 2x
  // mentions over the runner-up); otherwise fail closed as ambiguous.
  if (second !== undefined && top[1] < second[1] * 2) {
    return {
      status: 'ambiguous',
      candidates: ranked.map(([name]) => name),
      paperCounty,
    };
  }

  const noticeCounty = top[0];
  return {
    status: 'ok',
    noticeCounty,
    paperCounty,
    crossCountyPaper: paperCounty !== null && paperCounty !== noticeCounty,
  };
}
