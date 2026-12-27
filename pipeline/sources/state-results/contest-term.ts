// Pure extractor for explicit term metadata printed in election contest ballot titles across
// US states (for example `2-Year Term`, `4 Year Unexpired Term`, `Full Term Commencing 1/1/2027`,
// `FTC 1-2-27`, `Unexpired Term Ending 01/03/2029`, `UTE 12-31-2029`, `Term Ending 12/31/2028`,
// `Term Ending 2028`, `Short Term`, `Partial Term`, `To Fill a Vacancy`, `TFV`).
//
// Refuses ballot measures, levies, millages, bonds, and non-term cycle labels (such as Indiana's
// `Midterm Cycle`) while accepting office titles like `Tax Collector`, `Bond County`, and
// `Levy County`. Returns `null` when a title prints no term details; never guesses.

export type ContestTermKind = 'full' | 'short';

export type ContestTerm = {
  readonly kind: ContestTermKind;
  readonly years: number | null;
  readonly start: string | null;
  readonly end: string | null;
  /** Explicit four-digit end year (e.g. `Term Ending 2028`) or the year of `end`, else `null`. */
  readonly endYear: number | null;
};

export type ParseContestTermOptions = {
  /** Election date (`YYYY-MM-DD`) used to validate bare term start/end dates printed without keywords. */
  readonly electionDate?: string | null;
};

const TERM_NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const MONTH_NUMBERS: Readonly<Record<string, number>> = {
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

const MONTH_NAME_GROUP =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

const NUMERIC_DATE_GROUP = String.raw`(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})`;

/** Ballot-measure and tax/levy/bond question markers that never represent an office term. */
const MEASURE_HARD_REJECT_RE =
  /\b(?:millage|mills|referendum|amendment|proposition|ballot\s+(?:measure|question|proposal)|shall\s+(?:the|a)\b|(?:proposal|question|state\s+issue|issue)\s+\d|local\s+liquor)\b/iu;

const MEASURE_TAX_LEVY_BOND_RE =
  /\b(?:tax\s+(?:levy|renewal|rate|increase|extension|override|question|measure|proposition)|(?:levy|bond)\s+(?:renewal|issue|extension|measure|proposition|question|override|for|of)|(?:renewal|additional|replacement|continuing|operating|property|school|road|fire|park|library|general|special|city|county|township|village|district)\s+(?:tax|levy|bond)(?!\s+(?:collector|assessor|commissioner|receiver|clerk|treasurer|county|township|city|village|district|parish|borough)))\b/iu;

/** Spaces erroneously inserted inside numeric dates (e.g. `12-31- 2025` or `12 / 31 / 2025`). */
const BROKEN_NUMERIC_DATE_RE = /\b(\d{1,2})\s*([/-])\s*(\d{1,2})\s*\2\s*(\d{4}|\d{2})\b/gu;

const TERM_YEARS_RE =
  /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)[- ]*(?:\(\d{1,2}\)[- ]*)?(?:year|yr)s?\b/iu;

const FULL_TERM_LABEL_RE = /\bfull\s+term\b|(?<![A-Za-z])FTC(?![A-Za-z])/iu;
const UPPERCASE_FTC_RE = /(?<![A-Za-z])FTC(?![A-Za-z])/u;

/** Case-insensitive short/unexpired/vacancy markers (including common ballot typos and truncations). */
const SHORT_TERM_WORDS_RE =
  /\b(?:unexp[a-z]*|unepired|unexpried|uexp|remainder|balance\s+of|to\s+fill\s+(?:a\s+|the\s+)?vacancy|(?:partial|short)\s+term|(?:partial|short)\s+(?:ending|expir\w*|ends))\b|(?:^|[\s(\-,])(?:partial|short)\s*$/iu;

/** Case-sensitive uppercase statutory abbreviations (`UTE`, `TFV`, or `UT` paired with a date/parens). */
const SHORT_TERM_UPPER_ABBREV_RE =
  /(?<![A-Za-z])(?:UTE(?![A-Za-z])|TFV(?![A-Za-z]))|\(\s*UT(?:\s+\d|\s*\))|(?<![A-Za-z])UT\s+\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/u;

const SPECIAL_ELECTION_TITLE_RE = /\bspecial\s+election\b/iu;
const SPECIAL_PRIMARY_TITLE_RE = /\bspecial\s+primary\b/iu;

const START_NUMERIC_DATE_RE = new RegExp(
  String.raw`(?:(?:full\s+)?term\s+)?(?:commencing|beginning|starting|effective)\s*(?:on\s*)?\(?\s*${NUMERIC_DATE_GROUP}\b`,
  'iu',
);

const START_FTC_NUMERIC_DATE_RE = new RegExp(
  String.raw`(?<![A-Za-z])FTC\s*(?:on\s*)?\(?\s*${NUMERIC_DATE_GROUP}\b`,
  'u',
);

const START_NAMED_DATE_RE = new RegExp(
  String.raw`(?:(?:full\s+)?term\s+)?(?:commencing|beginning|starting|effective|(?<![A-Za-z])FTC)\s*(?:on\s*)?${MONTH_NAME_GROUP}\.?\s+(\d{1,2}),?\s+(\d{4})\b`,
  'iu',
);

const END_NUMERIC_DATE_RE = new RegExp(
  String.raw`(?:(?:(?:unexp[a-z]*|unepired|unexpried|uexp|partial|short)\s+)?term\s+)?(?:ending|expir(?:ing|es|ed)?|ends)\s*(?:on\s*)?\(?\s*${NUMERIC_DATE_GROUP}\b`,
  'iu',
);

const END_UTE_NUMERIC_DATE_RE = new RegExp(
  String.raw`(?<![A-Za-z])UTE\s*(?:on\s*)?\(?\s*${NUMERIC_DATE_GROUP}\b`,
  'u',
);

const END_NAMED_DATE_RE = new RegExp(
  String.raw`(?:ending|expir(?:ing|es|ed)?|ends|(?<![A-Za-z])UTE)\s*(?:on\s*)?${MONTH_NAME_GROUP}\.?\s+(\d{1,2}),?\s+(\d{4})\b`,
  'iu',
);

/** Short-term qualifier followed directly by a date without the word `ending` (e.g. `Partial Term 12/01/2028`, `UNEX (12-31-2027)`, `UT 12-31-25`). */
const SHORT_IMPLIED_END_NUMERIC_RE = new RegExp(
  String.raw`(?:\b(?:unexp[a-z]*|unepired|unexpried|uexp|partial|short)(?:\s+term)?|(?<![A-Za-z])UT(?![A-Za-z]))[\s.,:-]*\(?\s*${NUMERIC_DATE_GROUP}\b`,
  'iu',
);

const SHORT_IMPLIED_END_NAMED_RE = new RegExp(
  String.raw`(?:\b(?:unexp[a-z]*|unepired|unexpried|uexp|partial|short)(?:\s+term)?|(?<![A-Za-z])UT(?![A-Za-z]))[\s.,:-]*\(?\s*${MONTH_NAME_GROUP}\.?\s+(\d{1,2}),?\s+(\d{4})\b`,
  'iu',
);

/** Explicit year-only end clause (e.g. `Term Ending 2028`, `Unexpired Term Ending 2028`). */
const END_YEAR_ONLY_RE =
  /(?:(?:(?:unexp[a-z]*|unepired|unexpried|uexp|partial|short)\s+)?term\s+(?:ending|expir(?:ing|es|ed)?|ends)|(?:unexp[a-z]*|partial|short)\s+(?:ending|expir(?:ing|es|ed)?|ends))\s*(?:in\s+)?(20\d{2})\b/iu;

const BARE_NUMERIC_DATE_RE = new RegExp(String.raw`\b${NUMERIC_DATE_GROUP}\b`, 'gu');
const ELECTION_DATE_PREFIX_RE = /\b(?:election|primary|general|runoff|vote)\s*(?:on\s*)?$/iu;

const TERM_WORD_DIAGNOSTIC_RE =
  /\b(?:term|unexp\w*|unepired|unexpried|uexp|partial|short|commencing|ending|expir\w*|vacancy|year|yr)\b|(?<![A-Za-z])(?:FTC|UTE|TFV)(?![A-Za-z])/iu;

function toValidIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseNumericDateMatch(match: RegExpExecArray | null): string | null {
  if (match === null || !match[1] || !match[2] || !match[3]) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const yearRaw = Number(match[3]);
  const year = match[3].length === 2 ? 2000 + yearRaw : yearRaw;
  return toValidIsoDate(year, month, day);
}

function parseNamedDateMatch(match: RegExpExecArray | null): string | null {
  if (match === null || !match[1] || !match[2] || !match[3]) return null;
  const month = MONTH_NUMBERS[match[1].toLowerCase()];
  if (month === undefined) return null;
  return toValidIsoDate(Number(match[3]), month, Number(match[2]));
}

function normalizeTitle(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[\u2013\u2014]/gu, '-')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(BROKEN_NUMERIC_DATE_RE, '$1$2$3$2$4');
}

function isBallotMeasureTitle(cleaned: string): boolean {
  return MEASURE_HARD_REJECT_RE.test(cleaned) || MEASURE_TAX_LEVY_BOND_RE.test(cleaned);
}

/** True when a contest title contains a term-related word or statutory term abbreviation. */
export function hasTermWord(title: string): boolean {
  const cleaned = normalizeTitle(title);
  if (cleaned === '' || isBallotMeasureTitle(cleaned)) return false;
  return TERM_WORD_DIAGNOSTIC_RE.test(cleaned);
}

/**
 * Extracts explicit term metadata printed in a contest ballot title: full vs short/unexpired kind,
 * term length in years, explicit start date, explicit end date, and explicit end year. Returns
 * `null` for ballot measures or titles stating no term details; never guesses.
 */
export function parseContestTerm(
  title: string,
  options?: ParseContestTermOptions,
): ContestTerm | null {
  const cleaned = normalizeTitle(title);
  if (cleaned === '' || isBallotMeasureTitle(cleaned)) return null;

  const yearsMatch = TERM_YEARS_RE.exec(cleaned);
  let years: number | null = null;
  if (yearsMatch?.[1]) {
    const raw = yearsMatch[1].toLowerCase();
    years = TERM_NUMBER_WORDS[raw] ?? Number(raw);
    if (!Number.isInteger(years) || years < 1 || years > 15) return null;
  }

  let start =
    parseNumericDateMatch(START_FTC_NUMERIC_DATE_RE.exec(cleaned)) ??
    parseNumericDateMatch(START_NUMERIC_DATE_RE.exec(cleaned)) ??
    parseNamedDateMatch(START_NAMED_DATE_RE.exec(cleaned));

  let end =
    parseNumericDateMatch(END_UTE_NUMERIC_DATE_RE.exec(cleaned)) ??
    parseNumericDateMatch(END_NUMERIC_DATE_RE.exec(cleaned)) ??
    parseNamedDateMatch(END_NAMED_DATE_RE.exec(cleaned));

  let isShort =
    SHORT_TERM_WORDS_RE.test(cleaned) ||
    SHORT_TERM_UPPER_ABBREV_RE.test(cleaned) ||
    (SPECIAL_ELECTION_TITLE_RE.test(cleaned) && !SPECIAL_PRIMARY_TITLE_RE.test(cleaned));

  const isFullLabel = /\bfull\s+term\b/iu.test(cleaned) || UPPERCASE_FTC_RE.test(cleaned);

  if (end === null && isShort) {
    end =
      parseNumericDateMatch(SHORT_IMPLIED_END_NUMERIC_RE.exec(cleaned)) ??
      parseNamedDateMatch(SHORT_IMPLIED_END_NAMED_RE.exec(cleaned));
  }

  let endYear: number | null = end !== null ? Number(end.slice(0, 4)) : null;
  if (end === null) {
    const yearOnly = END_YEAR_ONLY_RE.exec(cleaned);
    if (yearOnly?.[1]) {
      endYear = Number(yearOnly[1]);
    }
  }

  // Bare Ohio-style dates printed without keywords:
  // - 1–31 January or 1 April (of the year after the election, when electionDate is supplied) = start of a full term.
  // - 31 December or 31 March (after electionDate, when supplied) = last day of a short term.
  if (start === null && end === null) {
    const electionDate = options?.electionDate ?? null;
    const electionYear =
      electionDate !== null && /^\d{4}-\d{2}-\d{2}$/u.test(electionDate)
        ? Number(electionDate.slice(0, 4))
        : null;
    BARE_NUMERIC_DATE_RE.lastIndex = 0;
    let bareMatch: RegExpExecArray | null;
    while ((bareMatch = BARE_NUMERIC_DATE_RE.exec(cleaned)) !== null) {
      const prefix = cleaned.slice(Math.max(0, bareMatch.index - 24), bareMatch.index);
      if (ELECTION_DATE_PREFIX_RE.test(prefix)) continue;
      const iso = parseNumericDateMatch(bareMatch);
      if (iso === null) continue;
      const year = Number(iso.slice(0, 4));
      const month = Number(iso.slice(5, 7));
      const day = Number(iso.slice(8, 10));
      if ((month === 12 && day === 31) || (month === 3 && day === 31)) {
        if (electionDate === null || iso > electionDate) {
          end = iso;
          endYear = year;
          isShort = true;
          break;
        }
      } else if (month === 1 || (month === 4 && day === 1)) {
        if (electionYear === null || year === electionYear + 1) {
          start = iso;
          break;
        }
      }
    }
  }

  // An explicit `Term Ending <date|year>` without a `Full Term` / `FTC` / `Commencing` clause
  // denotes the remainder of an existing term (a short term).
  if (!isShort && (end !== null || endYear !== null) && !isFullLabel && start === null) {
    isShort = true;
  }

  if (
    years === null &&
    start === null &&
    end === null &&
    endYear === null &&
    !isShort &&
    !isFullLabel &&
    !FULL_TERM_LABEL_RE.test(cleaned)
  ) {
    return null;
  }

  return {
    kind: isShort ? 'short' : 'full',
    years,
    start,
    end,
    endYear,
  };
}
