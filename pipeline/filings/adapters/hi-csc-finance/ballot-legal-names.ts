// Hawaii Campaign Spending Commission / Office of Elections final ballot and legal names
// table parser and contest crosswalk (CR-12).
//
// Source: https://ags.hawaii.gov/campaign/ballot-legal-name/
// Allowlists strictly the 4 published columns: Contests, Party, Ballot Name, Legal Name.
// Never executes client-side scripts, never exposes Legal Name as the default public display name,
// never copies editionDate (e.g. September 4) into filed_on, and never infers personal party
// affiliation from ballot designations.
import { load } from 'cheerio';
import { FilingFetchError, FilingFormatError } from '../../types.ts';

export const HI_BALLOT_LEGAL_NAMES_URL = 'https://ags.hawaii.gov/campaign/ballot-legal-name/';

export const HI_BALLOT_LEGAL_NAMES_ALLOWED_COLUMNS = [
  'Contests',
  'Party',
  'Ballot Name',
  'Legal Name',
] as const;

export type HiBallotPartyKind =
  'explicit_partisan' | 'nonpartisan_on_partisan_office' | 'nonpartisan_special' | 'unknown';

export type HiContestScope = 'state' | 'county' | 'city' | 'oha' | 'federal' | 'unknown';

export type HiBallotContestTrack = {
  readonly rawContest: string;
  readonly cycle: number;
  readonly scope: HiContestScope;
  readonly county: 'Honolulu' | 'Hawaii' | 'Maui' | 'Kauai' | null;
  readonly officeKind: string;
  readonly district: string | null;
  readonly residenceSeat: string | null;
  readonly electorateScope:
    | 'statewide'
    | 'district'
    | 'countywide'
    | 'countywide_residency_seat'
    | 'oha_at_large_cohort'
    | 'oha_residency'
    | 'federal_excluded'
    | 'unknown';
  readonly termTrack: 'regular' | 'unexpired';
  readonly isVacancyTrack: boolean;
  readonly templateKey: string | null;
  readonly cohortSeats: number | null;
  readonly excludedCohortKeys: readonly string[];
  readonly modeledPartisan: boolean;
  readonly isFederal: boolean;
  readonly excludedFromCoverage: boolean;
  readonly contestKey: string;
};

export type HiBallotLegalNameEntry = {
  readonly contest: string;
  readonly cycle: number;
  readonly contestTrack: HiBallotContestTrack;
  /** Default public display name is ALWAYS the ballot name, never the legal alias. */
  readonly publicDisplayName: string;
  readonly ballotName: string;
  readonly legalName: string;
  readonly legalNamePublicByDefault: false;
  readonly aliasTokensDiffer: boolean;
  readonly ballotNameTokenKey: string;
  readonly legalNameTokenKey: string;
  readonly aliasScope: {
    readonly contestKey: string;
    readonly cycle: number;
    readonly termTrack: 'regular' | 'unexpired';
  };
  /** Preserves raw printed ballot designation (including NONPARTISAN and NONPARTISAN SPECIAL). */
  readonly rawBallotParty: string;
  readonly ballotPartyKind: HiBallotPartyKind;
  /** Ballot designations never invent personal affiliation. */
  readonly inferredPersonalAffiliation: null;
  /** Never inferred from the table's editionDate (e.g. September 4). */
  readonly filedOn: null;
  readonly editionDate: string | null;
  readonly sourceUrl: string;
};

export type HiBallotLegalNamesParseResult = {
  readonly cycle: number;
  readonly editionDate: string | null;
  readonly sourceUrl: string;
  readonly rows: readonly HiBallotLegalNameEntry[];
  readonly footerChallengeMarkerIgnored: boolean;
};

const ROMAN_TO_DISTRICT: Readonly<Record<string, string>> = {
  I: '1',
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
  VI: '6',
  VII: '7',
  VIII: '8',
  IX: '9',
};

const MAUI_RESIDENCE_SEATS: readonly (readonly [RegExp, string])[] = [
  [/\beast\s+maui\b/iu, 'East Maui'],
  [/\bwest\s+maui\b/iu, 'West Maui'],
  [/\bwailuku[\s/-]+waih(?:e|ē)e[\s/-]+waikap(?:u|ū)\b/iu, 'Wailuku-Waihee-Waikapu'],
  [/\bkahului\b/iu, 'Kahului'],
  [/\bsouth\s+maui\b/iu, 'South Maui'],
  [/\bmakawao[\s/-]+haiku[\s/-]+paia\b/iu, 'Makawao-Haiku-Paia'],
  [/\bupcountry\b/iu, 'Upcountry'],
  [/\bl(?:a|ā)na['’`]?i\b/iu, 'Lanai'],
  [/\bmoloka['’`]?i\b/iu, 'Molokai'],
];

const CHALLENGE_INTERSTITIAL_RE =
  /\b(?:just\s+a\s+moment|checking\s+your\s+browser|attention\s+required|verify\s+you\s+are\s+human|cf-browser-verification|captcha|access\s+denied|request\s+blocked|enable\s+javascript\s+and\s+cookies)\b/iu;

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

function clean(value: string): string {
  return value
    .replace(/\u00a0/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Computes the sorted token multiset of a Hawaii ballot or legal name after uppercasing and
 * stripping punctuation/separators (preserving token multiplicity).
 */
export function hiNameTokenMultiset(raw: string): readonly string[] {
  const normalized = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, ' ')
    .trim();
  if (normalized === '') return [];
  return normalized.split(' ').sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Canonical string key for a sorted token multiset. */
export function hiNameTokenMultisetKey(raw: string): string {
  return hiNameTokenMultiset(raw).join(' ');
}

/** Canonical string key for a sorted unique token set (used for exact name-token-set joins). */
export function hiNameTokenSetKey(raw: string): string {
  return [...new Set(hiNameTokenMultiset(raw))].join(' ');
}

/** Returns true when ballot and legal names differ after uppercasing, separator stripping, and token sorting. */
export function hiAliasTokensDiffer(ballotName: string, legalName: string): boolean {
  return hiNameTokenMultisetKey(ballotName) !== hiNameTokenMultisetKey(legalName);
}

function parseEditionDate(text: string, fallbackYear: number): string | null {
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(text);
  if (iso?.[1]) return iso[1];

  const longWithYear =
    /\b(?:updated|revised|as\s+of|posted)?\s*(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (longWithYear?.[1] && longWithYear[2] && longWithYear[3]) {
    const mm = MONTHS[longWithYear[1].toLowerCase()];
    const dd = longWithYear[2].padStart(2, '0');
    if (mm !== undefined) return `${longWithYear[3]}-${mm}-${dd}`;
  }

  const longNoYear =
    /\b(?:updated|revised|as\s+of)\s+(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})\b/iu.exec(
      text,
    );
  if (longNoYear?.[1] && longNoYear[2]) {
    const mm = MONTHS[longNoYear[1].toLowerCase()];
    const dd = longNoYear[2].padStart(2, '0');
    if (mm !== undefined) return `${String(fallbackYear)}-${mm}-${dd}`;
  }
  return null;
}

/** Classifies Hawaii ballot party designations without inventing personal affiliation. */
export function classifyHiBallotParty(
  rawParty: string,
  modeledPartisan: boolean,
): HiBallotPartyKind {
  const upper = clean(rawParty).toUpperCase();
  if (upper === 'NONPARTISAN SPECIAL') {
    return 'nonpartisan_special';
  }
  if (upper === 'NONPARTISAN' || upper === 'NON-PARTISAN') {
    return modeledPartisan ? 'nonpartisan_on_partisan_office' : 'nonpartisan_special';
  }
  if (
    /^(?:DEMOCRATIC|DEMOCRAT|REPUBLICAN|GREEN|LIBERTARIAN|ALOHA\s+AINA|CONSTITUTION|WE\s+THE\s+PEOPLE|AMERICAN\s+SHOPPING|NO\s+LABELS)$/iu.test(
      upper,
    )
  ) {
    return 'explicit_partisan';
  }
  return 'unknown';
}

function slugPart(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/**
 * Crosswalks a Hawaii ballot contest string into its state/county scope, office kind, normalized
 * district or Maui residence seat, OHA 2026 cohort key, and regular vs unexpired/vacancy track.
 */
export function resolveHiBallotContestTrack(input: {
  readonly contest: string;
  readonly cycle: number;
}): HiBallotContestTrack {
  const rawContest = clean(input.contest);
  const upper = rawContest.toUpperCase();
  const isVacancyTrack =
    /\b(?:UNEXPIRED|VACANCY|VACANT\s+TERM|SHORT\s+TERM|2[-\s]?YEAR\s+UNEXPIRED|SPECIAL\s+UNEXPIRED)\b/iu.test(
      rawContest,
    ) ||
    (/\bSTATE\s+SENAT/iu.test(rawContest) && /\b2[-\s]?YEAR\b/iu.test(rawContest));
  const termTrack: 'regular' | 'unexpired' = isVacancyTrack ? 'unexpired' : 'regular';

  const build = (
    fields: Omit<
      HiBallotContestTrack,
      'rawContest' | 'cycle' | 'termTrack' | 'isVacancyTrack' | 'contestKey'
    >,
  ): HiBallotContestTrack => {
    const parts = [
      fields.officeKind,
      fields.county ? slugPart(fields.county) : null,
      fields.residenceSeat ? `res-${slugPart(fields.residenceSeat)}` : null,
      fields.district ? `d-${slugPart(fields.district)}` : null,
      termTrack,
      String(input.cycle),
    ].filter((p): p is string => p !== null);
    return {
      rawContest,
      cycle: input.cycle,
      termTrack,
      isVacancyTrack,
      ...fields,
      contestKey: parts.join('|'),
    };
  };

  // Federal contests: parsed for auditability, explicitly excluded from state/local coverage credit.
  if (/\b(?:U\.?\s*S\.?|UNITED\s+STATES)\s+(?:SENAT|REPRESENTATIVE|CONGRESS)/iu.test(rawContest)) {
    const distMatch = /\bDIST(?:RICT)?\.?\s*(\d{1,2})\b/iu.exec(rawContest);
    return build({
      scope: 'federal',
      county: null,
      officeKind: /SENAT/iu.test(rawContest) ? 'us-senate' : 'us-house',
      district: distMatch?.[1] ?? null,
      residenceSeat: null,
      electorateScope: 'federal_excluded',
      templateKey: null,
      cohortSeats: null,
      excludedCohortKeys: [],
      modeledPartisan: true,
      isFederal: true,
      excludedFromCoverage: true,
    });
  }

  // Office of Hawaiian Affairs (OHA).
  if (/\b(?:OHA|OFFICE\s+OF\s+HAWAIIAN\s+AFFAIRS)\b/iu.test(rawContest)) {
    if (/\bAT[-\s]?LARGE\b/iu.test(rawContest)) {
      return build({
        scope: 'oha',
        county: null,
        officeKind: 'oha-trustee-at-large',
        district: null,
        residenceSeat: null,
        electorateScope: 'oha_at_large_cohort',
        templateKey: 'oha-trustee-at-large',
        cohortSeats: input.cycle === 2026 ? 3 : null,
        excludedCohortKeys: input.cycle === 2026 ? ['oha-trustee-at-large-2024'] : [],
        modeledPartisan: false,
        isFederal: false,
        excludedFromCoverage: false,
      });
    }
    const islandMatch =
      /\b(HAWAI['’`]?I|MAUI|MOLOKA['’`]?I|L(?:A|Ā)NA['’`]?I|O['’`]?AHU|KAUA['’`]?I)\b/iu.exec(
        rawContest,
      );
    const island = islandMatch?.[1]
      ? islandMatch[1]
          .normalize('NFKD')
          .replace(/[\u0300-\u036f'’`]/gu, '')
          .replace(/^./u, (c) => c.toUpperCase())
          .replace(/(?<=.)[A-Z]+/gu, (s) => s.toLowerCase())
      : null;
    return build({
      scope: 'oha',
      county: null,
      officeKind: 'oha-trustee-residency',
      district: null,
      residenceSeat: island,
      electorateScope: 'oha_residency',
      templateKey: 'oha-trustee-residency',
      cohortSeats: 1,
      excludedCohortKeys: [],
      modeledPartisan: false,
      isFederal: false,
      excludedFromCoverage: false,
    });
  }

  // Statewide executive.
  if (/\b(?:LIEUTENANT|LT\.?)\s+GOVERNOR\b/iu.test(rawContest)) {
    return build({
      scope: 'state',
      county: null,
      officeKind: 'lieutenant-governor',
      district: null,
      residenceSeat: null,
      electorateScope: 'statewide',
      templateKey: 'hi-lieutenant-governor',
      cohortSeats: 1,
      excludedCohortKeys: [],
      modeledPartisan: true,
      isFederal: false,
      excludedFromCoverage: false,
    });
  }
  if (/\bGOVERNOR\b/iu.test(rawContest)) {
    return build({
      scope: 'state',
      county: null,
      officeKind: 'governor',
      district: null,
      residenceSeat: null,
      electorateScope: 'statewide',
      templateKey: 'hi-governor',
      cohortSeats: 1,
      excludedCohortKeys: [],
      modeledPartisan: true,
      isFederal: false,
      excludedFromCoverage: false,
    });
  }

  // State Legislature (Senate & House) — preserves Senate 18 & 19 unexpired tracks separately.
  if (/\b(?:STATE\s+)?SENAT(?:E|OR)\b/iu.test(rawContest)) {
    const distMatch = /\b(?:DIST(?:RICT)?\.?\s*|SENAT(?:E|OR)\s+)(\d{1,2})\b/iu.exec(rawContest);
    return build({
      scope: 'state',
      county: null,
      officeKind: 'state-senate',
      district: distMatch?.[1] ? String(Number(distMatch[1])) : null,
      residenceSeat: null,
      electorateScope: 'district',
      templateKey: 'state-senate',
      cohortSeats: 1,
      excludedCohortKeys: [],
      modeledPartisan: true,
      isFederal: false,
      excludedFromCoverage: false,
    });
  }
  if (/\b(?:STATE\s+)?(?:HOUSE|REPRESENTATIVE)\b/iu.test(rawContest)) {
    const distMatch = /\b(?:DIST(?:RICT)?\.?\s*|(?:HOUSE|REPRESENTATIVE)\s+)(\d{1,2})\b/iu.exec(
      rawContest,
    );
    return build({
      scope: 'state',
      county: null,
      officeKind: 'state-house',
      district: distMatch?.[1] ? String(Number(distMatch[1])) : null,
      residenceSeat: null,
      electorateScope: 'district',
      templateKey: 'state-house',
      cohortSeats: 1,
      excludedCohortKeys: [],
      modeledPartisan: true,
      isFederal: false,
      excludedFromCoverage: false,
    });
  }

  // Honolulu City Council — convert Roman numerals I..IX to numeric districts 1..9.
  if (/\bHONOLULU\b/iu.test(rawContest) && /\bCOUNCIL/iu.test(rawContest)) {
    const romanMatch = /\bDIST(?:RICT)?\.?\s*(IX|IV|V?I{1,3})\b/iu.exec(rawContest);
    const numMatch = /\bDIST(?:RICT)?\.?\s*([1-9])\b/iu.exec(rawContest);
    const romanKey = romanMatch?.[1]?.toUpperCase() ?? '';
    const district =
      (romanKey !== '' ? ROMAN_TO_DISTRICT[romanKey] : undefined) ?? numMatch?.[1] ?? null;
    return build({
      scope: 'city',
      county: 'Honolulu',
      officeKind: 'honolulu-city-council',
      district,
      residenceSeat: null,
      electorateScope: 'district',
      templateKey: 'honolulu-city-council',
      cohortSeats: 1,
      excludedCohortKeys: [],
      modeledPartisan: false,
      isFederal: false,
      excludedFromCoverage: false,
    });
  }

  // Maui County Council — exact residence seat, elected countywide (never separate geographical electorate).
  if (/\bMAUI\b/iu.test(rawContest) && /\bCOUNCIL/iu.test(rawContest)) {
    let residenceSeat: string | null = null;
    for (const [pattern, canonical] of MAUI_RESIDENCE_SEATS) {
      if (pattern.test(rawContest)) {
        residenceSeat = canonical;
        break;
      }
    }
    return build({
      scope: 'county',
      county: 'Maui',
      officeKind: 'maui-county-council',
      district: null,
      residenceSeat,
      electorateScope: 'countywide_residency_seat',
      templateKey: 'maui-county-council',
      cohortSeats: 1,
      excludedCohortKeys: [],
      modeledPartisan: false,
      isFederal: false,
      excludedFromCoverage: false,
    });
  }

  // Hawaii County Council.
  if (/\bHAWAI['’`]?I\b/iu.test(rawContest) && /\bCOUNCIL/iu.test(rawContest)) {
    const distMatch = /\bDIST(?:RICT)?\.?\s*([1-9])\b/iu.exec(rawContest);
    return build({
      scope: 'county',
      county: 'Hawaii',
      officeKind: 'hawaii-county-council',
      district: distMatch?.[1] ?? null,
      residenceSeat: null,
      electorateScope: 'district',
      templateKey: 'hawaii-county-council',
      cohortSeats: 1,
      excludedCohortKeys: [],
      modeledPartisan: false,
      isFederal: false,
      excludedFromCoverage: false,
    });
  }

  // Kauai County Council.
  if (/\bKAUA['’`]?I\b/iu.test(rawContest) && /\bCOUNCIL/iu.test(rawContest)) {
    return build({
      scope: 'county',
      county: 'Kauai',
      officeKind: 'kauai-county-council',
      district: null,
      residenceSeat: null,
      electorateScope: 'countywide',
      templateKey: 'kauai-county-council',
      cohortSeats: 7,
      excludedCohortKeys: [],
      modeledPartisan: false,
      isFederal: false,
      excludedFromCoverage: false,
    });
  }

  // County Mayors & Prosecuting Attorneys.
  const county: 'Honolulu' | 'Hawaii' | 'Maui' | 'Kauai' | null = upper.includes('HONOLULU')
    ? 'Honolulu'
    : upper.includes('MAUI')
      ? 'Maui'
      : upper.includes('KAUAI') || upper.includes("KAUA'I")
        ? 'Kauai'
        : upper.includes('HAWAII') || upper.includes("HAWAI'I")
          ? 'Hawaii'
          : null;

  if (/\bMAYOR\b/iu.test(rawContest)) {
    return build({
      scope: county === 'Honolulu' ? 'city' : 'county',
      county,
      officeKind: 'mayor',
      district: null,
      residenceSeat: null,
      electorateScope: 'countywide',
      templateKey: 'mayor',
      cohortSeats: 1,
      excludedCohortKeys: [],
      modeledPartisan: false,
      isFederal: false,
      excludedFromCoverage: false,
    });
  }
  if (/\bPROSECUTING\s+ATTORNEY\b/iu.test(rawContest)) {
    return build({
      scope: 'county',
      county,
      officeKind: 'prosecuting-attorney',
      district: null,
      residenceSeat: null,
      electorateScope: 'countywide',
      templateKey: 'prosecuting-attorney',
      cohortSeats: 1,
      excludedCohortKeys: [],
      modeledPartisan: false,
      isFederal: false,
      excludedFromCoverage: false,
    });
  }

  return build({
    scope: 'unknown',
    county,
    officeKind: slugPart(rawContest) || 'unknown',
    district: null,
    residenceSeat: null,
    electorateScope: 'unknown',
    templateKey: null,
    cohortSeats: null,
    excludedCohortKeys: [],
    modeledPartisan: false,
    isFederal: false,
    excludedFromCoverage: false,
  });
}

/**
 * Parses the Hawaii Campaign Spending Commission / Office of Elections 4-column HTML table
 * (`Contests`, `Party`, `Ballot Name`, `Legal Name`).
 *
 * - Never executes client-side scripts (ignores a benign footer challenge marker when the complete
 *   4-column table is already present, and rejects challenge/interstitial pages lacking the table).
 * - Rejects stale or missing year headings, missing or unexpected columns, and incomplete tables.
 * - Preserves both `ballotName` and `legalName` scoped strictly to `(contest, cycle, termTrack)`,
 *   never exposes `legalName` as default public display name, and never uses `editionDate` as `filedOn`.
 */
export function parseHiBallotLegalNamesHtml(
  html: string,
  options: {
    readonly expectedYear: number;
    readonly sourceUrl?: string;
  },
): HiBallotLegalNamesParseResult {
  const sourceUrl = options.sourceUrl ?? HI_BALLOT_LEGAL_NAMES_URL;
  const $ = load(html);

  const footerScripts = $('script')
    .toArray()
    .map((el) => `${$(el).attr('src') ?? ''} ${$(el).html() ?? ''}`)
    .join(' ');
  const footerChallengeMarkerIgnored = /challenge|cf_chl|turnstile|bot|interstitial/iu.test(
    footerScripts,
  );

  // Strip scripts/styles before reading visible text; never execute any script.
  $('script, style, noscript').remove();

  const tables = $('table').toArray();
  const visibleText = clean($('body').text() || $.text());

  if (tables.length === 0) {
    if (CHALLENGE_INTERSTITIAL_RE.test(visibleText)) {
      throw new FilingFetchError(
        'challenge',
        'HI ballot/legal names page returned a challenge interstitial',
      );
    }
    throw new FilingFormatError('HI ballot/legal names HTML contains no data table');
  }

  // Locate the table matching the exact allowlisted 4 columns.
  let matchedTable: (typeof tables)[number] | null = null;
  let headerRowIndex = -1;
  for (const table of tables) {
    const trs = $(table).find('tr').toArray();
    for (let i = 0; i < trs.length; i += 1) {
      const cells = $(trs[i])
        .find('th, td')
        .toArray()
        .map((c) => clean($(c).text()));
      if (
        cells.length === HI_BALLOT_LEGAL_NAMES_ALLOWED_COLUMNS.length &&
        HI_BALLOT_LEGAL_NAMES_ALLOWED_COLUMNS.every(
          (allowed, idx) => (cells[idx] ?? '').toLowerCase() === allowed.toLowerCase(),
        )
      ) {
        matchedTable = table;
        headerRowIndex = i;
        break;
      }
    }
    if (matchedTable !== null) break;
  }

  if (matchedTable === null) {
    if (CHALLENGE_INTERSTITIAL_RE.test(visibleText)) {
      throw new FilingFetchError(
        'challenge',
        'HI ballot/legal names page returned a challenge interstitial',
      );
    }
    throw new FilingFormatError(
      'HI ballot/legal names table must expose strictly the 4 allowlisted columns: Contests, Party, Ballot Name, Legal Name',
    );
  }

  // Verify the page heading matches expectedYear (reject stale or missing year heading).
  const headingText = $('title, h1, h2, h3, caption')
    .toArray()
    .map((el) => clean($(el).text()))
    .join(' ');
  const headingYears = [...headingText.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
  if (headingYears.length === 0 || !headingYears.includes(options.expectedYear)) {
    throw new FilingFormatError(
      `HI ballot/legal names heading year mismatch: expected ${String(options.expectedYear)}, saw [${headingYears.join(', ')}]`,
    );
  }

  const editionDate = parseEditionDate(visibleText, options.expectedYear);
  const trs = $(matchedTable).find('tr').toArray();
  const dataRows = trs.slice(headerRowIndex + 1);
  if (dataRows.length === 0) {
    throw new FilingFormatError('HI ballot/legal names table has header but zero candidate rows');
  }

  const rows: HiBallotLegalNameEntry[] = [];
  for (let i = 0; i < dataRows.length; i += 1) {
    const tr = dataRows[i];
    if (tr === undefined) continue;
    const cells = $(tr)
      .find('td, th')
      .toArray()
      .map((c) => clean($(c).text()));
    if (cells.length === 0 || cells.every((c) => c === '')) continue;
    if (cells.length !== HI_BALLOT_LEGAL_NAMES_ALLOWED_COLUMNS.length) {
      throw new FilingFormatError(
        `HI ballot/legal names row ${String(i + 1)} has ${String(cells.length)} cells (expected 4)`,
      );
    }
    const [contest, rawParty, ballotName, legalName] = cells as [string, string, string, string];
    if (contest === '' || ballotName === '' || legalName === '') {
      throw new FilingFormatError(
        `HI ballot/legal names row ${String(i + 1)} is incomplete (missing contest, ballot name, or legal name)`,
      );
    }
    const contestTrack = resolveHiBallotContestTrack({ contest, cycle: options.expectedYear });
    const ballotPartyKind = classifyHiBallotParty(rawParty, contestTrack.modeledPartisan);
    const ballotNameTokenKey = hiNameTokenMultisetKey(ballotName);
    const legalNameTokenKey = hiNameTokenMultisetKey(legalName);

    rows.push({
      contest,
      cycle: options.expectedYear,
      contestTrack,
      publicDisplayName: ballotName,
      ballotName,
      legalName,
      legalNamePublicByDefault: false,
      aliasTokensDiffer: ballotNameTokenKey !== legalNameTokenKey,
      ballotNameTokenKey,
      legalNameTokenKey,
      aliasScope: {
        contestKey: contestTrack.contestKey,
        cycle: options.expectedYear,
        termTrack: contestTrack.termTrack,
      },
      rawBallotParty: rawParty,
      ballotPartyKind,
      inferredPersonalAffiliation: null,
      filedOn: null,
      editionDate,
      sourceUrl,
    });
  }

  if (rows.length === 0) {
    throw new FilingFormatError('HI ballot/legal names table contained no complete candidate rows');
  }

  return {
    cycle: options.expectedYear,
    editionDate,
    sourceUrl,
    rows,
    footerChallengeMarkerIgnored,
  };
}
