// Franklin County, Ohio 2027 General Election Schedule surname confirmation parser.
//
// Reads the Franklin County Board of Elections 2027 General Election Schedule PDF
// (`https://vote.franklincountyohio.gov/getmedia/1d97d096-1d6c-4d47-83b6-92e41fcbd186/2027-GENERAL-SCHEDULE`),
// which lists every municipal, village, township, and school-board seat up on November 2, 2027
// with the sitting holder's last name in brackets (e.g. `Member of Council .... [Carter, Vance]`,
// or empty brackets `[]` / no name when vacant or an unexpired term).
//
// STRICT SURNAME-CONFIRMATION POLICY:
// - This parser NEVER emits standalone officeholders because the schedule prints surnames only.
// - Use it solely to confirm (or flag a mismatch/possible appointment/vacancy for) a full-name
//   winner already established from certified 2023 results, and to verify which local offices exist.
import { getDocumentProxy } from 'unpdf';

export const OH_FRANKLIN_2027_SCHEDULE_URL =
  'https://vote.franklincountyohio.gov/getmedia/1d97d096-1d6c-4d47-83b6-92e41fcbd186/2027-GENERAL-SCHEDULE';

export const OH_FRANKLIN_2027_ELECTION_DATE = '2027-11-02';

export type FranklinScheduleOfficeKind =
  | 'mayor'
  | 'city-council'
  | 'city-officer'
  | 'township-board'
  | 'township-officer'
  | 'school-board'
  | 'other';

export type FranklinScheduleEntry = {
  readonly place: string;
  readonly officeTitle: string;
  readonly officeKind: FranklinScheduleOfficeKind;
  readonly seatsUp: number;
  /** Normalized holder surnames printed in brackets (never full names). */
  readonly holderSurnames: readonly string[];
  /** True when the schedule prints an empty bracket or explicit vacant/unexpired marker. */
  readonly hasBlankBracket: boolean;
  readonly electionDate: string;
  readonly sourceUrl: string;
};

export type FranklinWinnerConfirmationStatus =
  | 'confirmed'
  | 'surname_mismatch'
  | 'blank_bracket_possible_vacancy_or_appointment'
  | 'not_in_schedule';

export type FranklinWinnerConfirmation = {
  readonly status: FranklinWinnerConfirmationStatus;
  readonly confirmed: boolean;
  readonly winnerSurname: string | null;
  readonly expectedSurnames: readonly string[];
  readonly matchedEntry: FranklinScheduleEntry | null;
};

const SKIP_SCHEDULE_LINE_RE =
  /^(?:franklin\s+county\s+board\s+of\s+elections|2027\s+general\s+election|general\s+election\s+schedule|november\s+2,?\s+2027|page\s+\d+(?:\s+of\s+\d+)?|revised\b|updated\b|as\s+of\b|filing\s+deadline|note:|subject\s+to\s+change|offices?\s+to\s+be\s+elected)/iu;

const PLACE_HEADING_RE =
  /^(?:(?:CITY|VILLAGE|TOWNSHIP)\s+OF\s+[A-Z0-9 .'-]+|[A-Z][A-Za-z0-9 .'-]+\s+(?:CITY|VILLAGE|TOWNSHIP|LOCAL\s+SCHOOL\s+DISTRICT|CITY\s+SCHOOL\s+DISTRICT|EXEMPTED\s+VILLAGE\s+SCHOOL\s+DISTRICT|SCHOOL\s+DISTRICT))$/u;

// Matches dotted-leader or bracketed office lines such as:
//   "Member of Council (3 to be elected) .......... [Carter, Vance, Brooks]"
//   "Township Trustee (1) ........ [Miller]"
//   "Mayor ........... []"
//   "Member of Council, Ward 2 ........ (Vacant)"
const OFFICE_BRACKET_LINE_RE =
  /^(?<title>.+?)(?:\s*\.{2,}\s*|\s+)(?:\[(?<sq>[^\]]*)\]|\((?<paren>[^)]*)\))\s*$/u;

const SEATS_IN_TITLE_RE =
  /\(\s*(?:vote\s+for\s+)?(\d{1,2})(?:\s+(?:to\s+be\s+elected|seats?|members?))?\s*\)|(?:\s+-\s+|\s+)(\d{1,2})\s+to\s+be\s+elected\b/iu;

const BLANK_OR_VACANT_TOKEN_RE =
  /^(?:vacant|open|none|unexpired(?:\s+term)?|short\s+term|to\s+be\s+filled|tbd|n\/a|-+|_+)$/iu;

const NAME_SUFFIX_RE = /^(?:jr\.?|sr\.?|ii|iii|iv|v)$/iu;

function cleanLine(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

function classifyOfficeKind(title: string): FranklinScheduleOfficeKind {
  const lower = title.toLowerCase();
  if (/\bmayor\b/u.test(lower)) return 'mayor';
  if (/\b(?:board\s+of\s+education|school\s+board)\b/u.test(lower)) return 'school-board';
  if (/\b(?:township\s+)?fiscal\s+officer\b/u.test(lower)) return 'township-officer';
  if (/\b(?:township\s+)?trustees?\b/u.test(lower)) return 'township-board';
  if (
    /\b(?:president\s+of\s+council|auditor|treasurer|clerk|city\s+attorney|law\s+director|director\s+of\s+law)\b/u.test(
      lower,
    )
  ) {
    return 'city-officer';
  }
  if (/\b(?:council|commission)\b/u.test(lower)) return 'city-council';
  return 'other';
}

function normalizeSurname(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[^a-zA-Z'-]/gu, '')
    .toLowerCase();
}

/** Extracts the last name from a full candidate/winner name (ignoring Jr./Sr./III suffixes). */
export function extractWinnerSurname(fullName: string): string | null {
  const parts = fullName
    .trim()
    .split(/\s+/u)
    .map((p) => p.replace(/,+$/u, '').trim())
    .filter((p) => p !== '' && !NAME_SUFFIX_RE.test(p));
  const last = parts.at(-1);
  if (last === undefined) return null;
  const norm = normalizeSurname(last);
  return norm === '' ? null : norm;
}

function parseBracketHolders(bracketText: string): {
  readonly surnames: readonly string[];
  readonly hasBlank: boolean;
} {
  const trimmed = cleanLine(bracketText);
  if (trimmed === '') {
    return { surnames: [], hasBlank: true };
  }
  const tokens = trimmed
    .split(/[,;/]+/u)
    .map((tok) => cleanLine(tok))
    .filter((tok) => tok !== '');
  if (tokens.length === 0) {
    return { surnames: [], hasBlank: true };
  }
  const surnames: string[] = [];
  let hasBlank = false;
  for (const tok of tokens) {
    if (BLANK_OR_VACANT_TOKEN_RE.test(tok)) {
      hasBlank = true;
      continue;
    }
    const clean = tok.replace(/[^A-Za-z' -]/gu, '').trim();
    if (clean === '') {
      hasBlank = true;
      continue;
    }
    // Preserve display casing for the surname only; never treat multi-word noise as full holders.
    const word = clean.split(/\s+/u).at(-1) ?? '';
    if (word !== '') surnames.push(word);
  }
  return { surnames, hasBlank };
}

function normalizePlaceName(place: string): string {
  return place
    .toLowerCase()
    .replace(/^(?:city|village|township)\s+of\s+/u, '')
    .replace(/\s+(?:city|village|township)\s*$/u, '')
    .replace(/[^a-z0-9\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Parses lines extracted from the Franklin County BOE 2027 General Election Schedule PDF.
 * Produces surname-only confirmation entries (never standalone officeholder records).
 */
export function parseFranklin2027ScheduleLines(
  rawLines: readonly string[],
  sourceUrl: string = OH_FRANKLIN_2027_SCHEDULE_URL,
): readonly FranklinScheduleEntry[] {
  const entries: FranklinScheduleEntry[] = [];
  let currentPlace: string | null = null;

  for (const rawLine of rawLines) {
    const line = cleanLine(rawLine);
    if (line === '' || SKIP_SCHEDULE_LINE_RE.test(line)) continue;

    if (!line.includes('..') && !line.includes('[') && PLACE_HEADING_RE.test(line)) {
      currentPlace = line;
      continue;
    }

    const officeMatch = OFFICE_BRACKET_LINE_RE.exec(line);
    if (officeMatch?.groups?.['title'] !== undefined && currentPlace !== null) {
      const rawTitle = cleanLine(officeMatch.groups['title']).replace(/\.+$/u, '').trim();
      const bracketRaw = officeMatch.groups['sq'] ?? officeMatch.groups['paren'] ?? '';
      // Avoid confusing a seat-count parenthetical like "Member of Council (3)" with a surname bracket.
      if (
        officeMatch.groups['sq'] === undefined &&
        /^\d+(?:\s+(?:to\s+be\s+elected|seats?|members?))?$/iu.test(bracketRaw.trim())
      ) {
        continue;
      }
      const { surnames, hasBlank } = parseBracketHolders(bracketRaw);
      const seatMatch = SEATS_IN_TITLE_RE.exec(rawTitle);
      const parsedSeats = Number(seatMatch?.[1] ?? seatMatch?.[2] ?? 0);
      const officeTitle = cleanLine(rawTitle.replace(SEATS_IN_TITLE_RE, ''));
      const seatsUp =
        parsedSeats > 0 ? parsedSeats : Math.max(1, surnames.length + (hasBlank ? 1 : 0));

      entries.push({
        place: currentPlace,
        officeTitle,
        officeKind: classifyOfficeKind(officeTitle),
        seatsUp,
        holderSurnames: surnames,
        hasBlankBracket: hasBlank,
        electionDate: OH_FRANKLIN_2027_ELECTION_DATE,
        sourceUrl,
      });
    }
  }

  return entries;
}

/** Extracts text lines from the Franklin County 2027 General Election Schedule PDF via `unpdf`. */
export async function parseFranklin2027SchedulePdf(
  rawPdf: Uint8Array,
  sourceUrl: string = OH_FRANKLIN_2027_SCHEDULE_URL,
): Promise<readonly FranklinScheduleEntry[]> {
  const doc = await getDocumentProxy(new Uint8Array(rawPdf), { verbosity: 0 });
  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows: { y: number; items: { x: number; str: string }[] }[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const str = cleanLine(item.str);
      if (str === '') continue;
      const existing = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (existing === undefined) {
        rows.push({ y, items: [{ x, str }] });
      } else {
        existing.items.push({ x, str });
      }
    }
    for (const row of rows.sort((a, b) => b.y - a.y)) {
      const joined = cleanLine(
        row.items
          .sort((a, b) => a.x - b.x)
          .map((i) => i.str)
          .join(' '),
      );
      if (joined !== '') lines.push(joined);
    }
  }
  return parseFranklin2027ScheduleLines(lines, sourceUrl);
}

/**
 * Confirms a certified 2023 winner's surname against the Franklin County 2027 General Election
 * Schedule. Never constructs or emits a holder from the schedule alone.
 */
export function confirmOh2023WinnerAgainstFranklinSchedule(
  winnerFullName: string,
  place: string,
  officeKind: FranklinScheduleOfficeKind,
  schedule: readonly FranklinScheduleEntry[],
): FranklinWinnerConfirmation {
  const surname = extractWinnerSurname(winnerFullName);
  const wantedPlace = normalizePlaceName(place);
  const matching = schedule.filter(
    (entry) => normalizePlaceName(entry.place) === wantedPlace && entry.officeKind === officeKind,
  );
  if (matching.length === 0) {
    return {
      status: 'not_in_schedule',
      confirmed: false,
      winnerSurname: surname,
      expectedSurnames: [],
      matchedEntry: null,
    };
  }
  const expectedSurnames = matching.flatMap((e) => e.holderSurnames);
  if (surname !== null) {
    for (const entry of matching) {
      if (entry.holderSurnames.some((s) => normalizeSurname(s) === surname)) {
        return {
          status: 'confirmed',
          confirmed: true,
          winnerSurname: surname,
          expectedSurnames,
          matchedEntry: entry,
        };
      }
    }
  }
  const blankEntry = matching.find((e) => e.hasBlankBracket);
  if (blankEntry !== undefined) {
    return {
      status: 'blank_bracket_possible_vacancy_or_appointment',
      confirmed: false,
      winnerSurname: surname,
      expectedSurnames,
      matchedEntry: blankEntry,
    };
  }
  return {
    status: 'surname_mismatch',
    confirmed: false,
    winnerSurname: surname,
    expectedSurnames,
    matchedEntry: matching[0] ?? null,
  };
}
