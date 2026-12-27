// Parser for Delaware Department of Elections municipal election notices
// (https://elections.delaware.gov/municipality/, posted under 15 Del. C. § 7555(a)):
//   1. Candidate Solicitation Notices: extracts municipality name, election date, filing closing
//      date and time, seats up for election, term lengths, eligibility, and filing location.
//   2. Election Cancellation Notices: discovers notices for canceled unopposed municipal elections
//      and extracts the declared winners, offices, term lengths, and oath / term-start dates or
//      months (never defaulting Delaware town term starts to January).
// All personal phone numbers and email addresses are stripped.
import { load } from 'cheerio';
import type {
  DeSolicitationNoticeInput,
  DeSolicitationSeat,
} from '@citizenrun/rules/states/de/charter-filing';
import { deMunicipalitySlug } from '@citizenrun/rules/states/de/charter-filing';

export const DE_MUNICIPALITY_INDEX_URL = 'https://elections.delaware.gov/municipality/index.html';

export type DeNoticeLink = {
  readonly municipality: string;
  readonly slug: string;
  readonly year: number | null;
  readonly title: string;
  readonly url: string;
};

export type DeCancellationLink = {
  readonly municipality: string;
  readonly slug: string;
  readonly year: number | null;
  readonly title: string;
  readonly url: string;
};

export type DeUnopposedWinner = {
  readonly name: string;
  readonly officeTitle: string;
  readonly termYears: number | null;
  /** Exact oath or term-start date (`YYYY-MM-DD`) when stated by the notice, else null. */
  readonly termStartsOn: string | null;
  /** Term-start month (`YYYY-MM`, e.g. `2027-02`) when stated by the notice, else null. */
  readonly termStartsMonth: string | null;
  readonly incumbent: boolean | null;
};

export type DeCancellationNotice = {
  readonly municipality: string;
  readonly slug: string;
  readonly sourceUrl: string;
  readonly canceled: boolean;
  readonly scheduledElectionDate: string | null;
  /** Exact oath / swearing-in date (`YYYY-MM-DD`) when stated by the notice, else null. */
  readonly oathDate: string | null;
  /** Term-start month (`YYYY-MM`, e.g. `2027-02`) when stated or derived from `oathDate`, else null. */
  readonly termStartsMonth: string | null;
  readonly winners: readonly DeUnopposedWinner[];
};

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const NUMBER_WORDS: Readonly<Record<string, number>> = {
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

function squash(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function stripContactPii(text: string): string {
  return squash(
    text
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu, '')
      .replace(/(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}/gu, ''),
  );
}

function toIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseDateFromText(text: string): string | null {
  const named = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(text);
  if (named !== null) {
    const month = MONTHS[(named[1] ?? '').toLowerCase()];
    if (month !== undefined) {
      return toIsoDate(Number(named[3]), month, Number(named[2]));
    }
  }
  const numeric = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(text);
  if (numeric !== null) {
    return toIsoDate(Number(numeric[3]), Number(numeric[1]), Number(numeric[2]));
  }
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(text);
  if (iso !== null) {
    return toIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  return null;
}

function parseTimeFromText(text: string): string | null {
  if (/\bclose of business\b/iu.test(text)) return 'close of business';
  const match = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?|noon)\b/iu.exec(text);
  if (match === null) return null;
  const meridiem = (match[3] ?? '').replace(/[^a-z]/giu, '').toLowerCase();
  if (meridiem === 'noon') return '12:00';
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? '0');
  if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return null;
  if (meridiem === 'pm' && hour !== 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function parseSmallCount(raw: string): number | null {
  const clean = raw.trim().toLowerCase();
  if (/^\d+$/u.test(clean)) return Number(clean);
  return NUMBER_WORDS[clean] ?? null;
}

/**
 * Discovers Candidate Solicitation Notice links from the Delaware Department of Elections
 * municipality portal (`https://elections.delaware.gov/municipality/index.html`).
 */
export function parseDeMunicipalityIndex(
  html: string,
  baseUrl: string = DE_MUNICIPALITY_INDEX_URL,
): DeNoticeLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: DeNoticeLink[] = [];

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || href.startsWith('mailto:')) return;
    let url: string;
    try {
      url = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const title = squash($(el).text());
    const combined = `${url} ${title}`;
    if (!/(?:solicitation|candidate\s+notice|notice\s+of\s+solicitation)/iu.test(combined)) {
      return;
    }
    if (seen.has(url)) return;
    seen.add(url);

    const yearMatch = /\b(20\d{2})\b/u.exec(combined);
    const year = yearMatch === null ? null : Number(yearMatch[1]);
    let municipality = '';
    const pathMatch = /\/municipality\/([a-z0-9_-]+)\//iu.exec(url);
    if (pathMatch !== null && (pathMatch[1] ?? '').toLowerCase() !== 'pdfs') {
      municipality = pathMatch[1] ?? '';
    } else {
      const titleMatch =
        /\b(?:Town|City|Village)\s+of\s+([A-Z][A-Za-z\s.'-]+?)(?:\s+[-–—,:]|\s+20\d{2}|\s+Candidate|\s+Notice|$)/u.exec(
          title,
        );
      municipality = titleMatch?.[1] ?? title.replace(/\b20\d{2}\b.*$/u, '');
    }
    municipality = squash(municipality);
    const slug = deMunicipalitySlug(municipality);
    if (slug === '') return;

    out.push({ municipality, slug, year, title, url });
  });

  return out;
}

function titleCaseIfAllCaps(text: string): string {
  if (text !== text.toUpperCase() || !/[A-Z]/u.test(text)) return text;
  return text.toLowerCase().replace(/\b([a-z])/gu, (_, ch: string) => ch.toUpperCase());
}

function extractMunicipality(text: string, sourceUrl: string): string {
  const heading =
    /\b(?:Town|City|Village)[ \t]+of[ \t]+([A-Za-z.'-]+(?:[ \t]+[A-Za-z.'-]+){0,2})\b/iu.exec(text);
  if (heading !== null && heading[1] !== undefined) {
    return titleCaseIfAllCaps(squash(heading[1]));
  }
  const pathMatch = /\/municipality\/([a-z0-9_-]+)\//iu.exec(sourceUrl);
  if (pathMatch !== null && pathMatch[1] !== undefined) {
    return pathMatch[1];
  }
  return '';
}

function extractSeats(text: string): DeSolicitationSeat[] {
  const out: DeSolicitationSeat[] = [];
  const seen = new Set<string>();
  const lines = text
    .split(/\r?\n/u)
    .map((l) => squash(l))
    .filter(Boolean);

  for (const line of lines) {
    // Pattern 1: "Two (2) Council seats for a two (2) year term" / "3 Town Council members - 2-year term"
    const countFirst =
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s*(?:\(\d+\)\s*)?(Mayor|Alderman|Aldermen|Commissioner|Commissioners|Council(?:\s*(?:member|members|person|persons|man|men|seat|seats))?|Town\s+Council(?:\s*(?:member|members|seat|seats))?|City\s+Council(?:\s*(?:member|members|seat|seats))?)\b/giu;
    for (const match of line.matchAll(countFirst)) {
      const seatCount = parseSmallCount(match[1] ?? '');
      const officeTitle = squash(match[2] ?? '');
      if (seatCount === null || officeTitle === '') continue;
      const tail = line.slice(match.index + match[0].length);
      const termMatch =
        /\b(one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?[- ]?year\s+term/iu.exec(tail) ??
        /\b(one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?[- ]?year\s+term/iu.exec(line);
      const termYears = termMatch === null ? null : parseSmallCount(termMatch[1] ?? '');
      const key = `${officeTitle.toLowerCase()}|${String(seatCount)}|${String(termYears)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ officeTitle, seatCount, termYears });
    }

    // Pattern 2: "Mayor: 1 seat, 2-year term" or "Mayor (two-year term)"
    const officeFirst =
      /\b(Mayor|Town\s+Council|City\s+Council|Commissioner|Alderman)\s*(?:[-–—:]|\()\s*(?:(one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?seats?,?\s*)?(?:(one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?[- ]?year\s+term)/giu;
    for (const match of line.matchAll(officeFirst)) {
      const officeTitle = squash(match[1] ?? '');
      const seatCount = parseSmallCount(match[2] ?? '1') ?? 1;
      const termYears = parseSmallCount(match[3] ?? '');
      const key = `${officeTitle.toLowerCase()}|${String(seatCount)}|${String(termYears)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ officeTitle, seatCount, termYears });
    }
  }

  return out;
}

function extractEligibility(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (item: string) => {
    const clean = stripContactPii(item).replace(/^[-•*\d.)\s]+/u, '');
    if (clean.length < 8) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  const lines = text
    .split(/\r?\n/u)
    .map((l) => squash(l))
    .filter(Boolean);
  let inQualifications = false;
  for (const line of lines) {
    if (
      /^(?:qualifications|eligibility|candidate\s+qualifications|who\s+may\s+run)\b/iu.test(line)
    ) {
      inQualifications = true;
      const afterColon = line.replace(/^[^:]+:\s*/u, '');
      if (afterColon !== line && afterColon.length >= 8) add(afterColon);
      continue;
    }
    if (
      inQualifications &&
      /^(?:filing\s+deadline|how\s+to\s+file|where\s+to\s+file|election\s+date|voting\s+hours|absentee)/iu.test(
        line,
      )
    ) {
      inQualifications = false;
      continue;
    }
    if (inQualifications) {
      add(line);
      continue;
    }
    if (
      /\b(?:years?\s+of\s+age|citizen\s+of\s+the\s+United\s+States|resident\s+of\s+the\s+(?:Town|City)|qualified\s+(?:voter|elector)|registered\s+voter|convicted\s+of\s+a\s+felony)\b/iu.test(
        line,
      )
    ) {
      add(line);
    }
  }
  return out;
}

/**
 * Parses the text layer of a Delaware municipal Candidate Solicitation Notice PDF/HTML page.
 */
export function parseDeSolicitationNotice(
  text: string,
  sourceUrl: string,
): DeSolicitationNoticeInput {
  const lines = text
    .split(/\r?\n/u)
    .map((l) => squash(l))
    .filter(Boolean);
  let electionDate: string | null = null;
  let closesOn: string | null = null;
  let closesTime: string | null = null;
  let whereToFile: string | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const pair = `${line} ${lines[i + 1] ?? ''}`;

    if (
      electionDate === null &&
      /\b(?:election\s+date|annual\s+(?:municipal\s+)?election|date\s+of\s+election|will\s+be\s+held\s+on)\b/iu.test(
        line,
      )
    ) {
      electionDate = parseDateFromText(line) ?? parseDateFromText(pair);
    }

    if (
      closesOn === null &&
      /\b(?:filing\s+deadline|deadline\s+to\s+file|must\s+be\s+(?:filed|received)\s+(?:no\s+later\s+than|by|on\s+or\s+before)|no\s+later\s+than|closing\s+date)\b/iu.test(
        line,
      )
    ) {
      const date = parseDateFromText(line) ?? parseDateFromText(pair);
      if (date !== null) {
        closesOn = date;
        closesTime = parseTimeFromText(line) ?? parseTimeFromText(pair);
      }
    }

    if (
      whereToFile === null &&
      /\b(?:where\s+to\s+file|file\s+(?:with|at)|submitted\s+to|delivered\s+to)\b/iu.test(line)
    ) {
      const cleaned = stripContactPii(line.replace(/^.*?\b(?:where\s+to\s+file\s*:?)\s*/iu, ''));
      if (cleaned !== '') whereToFile = cleaned;
    }
  }

  return {
    municipality: extractMunicipality(text, sourceUrl),
    sourceUrl,
    electionDate,
    closesOn,
    closesTime,
    seats: extractSeats(text),
    eligibility: extractEligibility(text),
    whereToFile,
  };
}

// --- Election Cancellation Notices (unopposed winners) ----------------------------------------------

const CANCELLATION_LINK_PATTERN = /\bcancell?(?:ed|ation)\b/iu;

function parseMonthYearFromText(text: string): string | null {
  const exact = parseDateFromText(text);
  if (exact !== null) return exact.slice(0, 7);
  const named = /\b([A-Za-z]{3,9})\.?\s*,?\s*(20\d{2})\b/iu.exec(text);
  if (named !== null) {
    const month = MONTHS[(named[1] ?? '').toLowerCase()];
    if (month !== undefined) {
      return `${named[2] ?? ''}-${String(month).padStart(2, '0')}`;
    }
  }
  return null;
}

/**
 * Discovers municipal Election Cancellation Notice links (naming unopposed winners) from the
 * Delaware Department of Elections municipality portal.
 */
export function parseDeCancellationIndex(
  html: string,
  baseUrl: string = DE_MUNICIPALITY_INDEX_URL,
): DeCancellationLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: DeCancellationLink[] = [];

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || href.startsWith('mailto:')) return;
    let url: string;
    try {
      url = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const title = squash($(el).text());
    const combined = `${url} ${title}`;
    if (!CANCELLATION_LINK_PATTERN.test(combined)) return;
    if (seen.has(url)) return;
    seen.add(url);

    const yearMatch = /\b(20\d{2})\b/u.exec(combined);
    const year = yearMatch === null ? null : Number(yearMatch[1]);
    let municipality = '';
    const pathMatch = /\/municipality\/([a-z0-9_-]+)\//iu.exec(url);
    if (pathMatch !== null && (pathMatch[1] ?? '').toLowerCase() !== 'pdfs') {
      municipality = pathMatch[1] ?? '';
    } else {
      const titleMatch =
        /\b(?:Town|City|Village)\s+of\s+([A-Z][A-Za-z\s.'-]+?)(?:\s+[-–—,:]|\s+20\d{2}|\s+Election|\s+Notice|\s+Cancel|$)/u.exec(
          title,
        );
      municipality =
        titleMatch?.[1] ?? title.replace(/\b(?:20\d{2}|Election|Notice|Cancel\w*)\b.*$/iu, '');
    }
    municipality = squash(municipality);
    const slug = deMunicipalitySlug(municipality);
    if (slug === '') return;

    out.push({ municipality, slug, year, title, url });
  });

  return out;
}

const CANCELLATION_OFFICE_PATTERN =
  /\b(Mayor|Alderman|Aldermen|Town\s+Council(?:\s+(?:Member|Seat)s?)?|City\s+Council(?:\s+(?:Member|Seat)s?)?|Council(?:\s+(?:Member|Person|Man|Seat)s?)?|Town\s+Commissioner(?:s)?|Commissioner(?:s)?)\b/iu;

const TERM_YEARS_IN_LINE =
  /\b(one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?[- ]?year\s+terms?\b/iu;

const NON_CANDIDATE_LINE =
  /\b(?:board\s+of\s+elections|town\s+clerk|city\s+clerk|town\s+hall|city\s+hall|for\s+more\s+information|contact\s+the|posted\s+on|pursuant\s+to|del\.\s*c\.|notice\s+of\s+cancellation|election\s+cancell?ed|no\s+election\s+(?:will|shall)\s+be\s+held|annual\s+municipal\s+election)\b/iu;

const PERSON_TOKEN = /^[A-Z][A-Za-z'.-]+$/u;
const PERSON_SUFFIX = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/u;

function cleanWinnerName(raw: string): {
  readonly name: string;
  readonly incumbent: boolean | null;
} {
  const hasIncumbent = /\b(?:incumbent|sitting\s+member|re-?elected)\b/iu.test(raw);
  const cleaned = squash(
    stripContactPii(raw)
      .replace(/^[-•*\d.)\s]+/u, '')
      .replace(/\((?:incumbent|re-?elected|unopposed|sitting)\)/giu, '')
      .replace(/\b(?:incumbent|sitting\s+member)\b\s*[:-]?\s*/giu, '')
      .replace(/\b(?:Mr\.|Mrs\.|Ms\.|Dr\.|Hon\.)\s+/gu, '')
      .replace(/[,;:\s]+$/u, ''),
  );
  return { name: cleaned, incumbent: hasIncumbent ? true : null };
}

function looksLikeWinnerName(text: string): boolean {
  const cleaned = text.replace(/,\s*(Jr\.?|Sr\.?|II|III|IV|V)$/iu, ' $1').trim();
  if (cleaned === '' || /\d/u.test(cleaned)) return false;
  if (NON_CANDIDATE_LINE.test(cleaned) || CANCELLATION_OFFICE_PATTERN.test(cleaned)) return false;
  const tokens = cleaned.split(/\s+/u).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 5) return false;
  return tokens.every((token, index) =>
    index === tokens.length - 1
      ? PERSON_TOKEN.test(token) || PERSON_SUFFIX.test(token)
      : PERSON_TOKEN.test(token),
  );
}

function splitNameList(raw: string): string[] {
  return raw
    .split(/\s*(?:,\s*and\s+|,\s*|\s+and\s+|;\s*)/u)
    .map((part) => squash(part))
    .filter(Boolean);
}

/**
 * Parses a Delaware municipal Election Cancellation Notice (PDF text or HTML text) that names
 * unopposed winners and their term start date or month. Never assumes a January start date:
 * Delaware town terms start when stated by the notice (commonly February), or null when unstated.
 */
export function parseDeCancellationNotice(text: string, sourceUrl: string): DeCancellationNotice {
  const sanitizedLines = text
    .split(/\r?\n/u)
    .map((line) => stripContactPii(line))
    .filter(Boolean);
  const fullText = sanitizedLines.join('\n');

  const municipality = extractMunicipality(fullText, sourceUrl);
  const slug = deMunicipalitySlug(municipality);
  const canceled =
    CANCELLATION_LINK_PATTERN.test(fullText) ||
    /\bno\s+election\s+(?:will|shall)\s+be\s+held\b/iu.test(fullText) ||
    /\bdeclared\s+(?:duly\s+)?(?:re-?)?elected\b/iu.test(fullText);

  let scheduledElectionDate: string | null = null;
  let oathDate: string | null = null;
  let termStartsMonth: string | null = null;
  let defaultOffice: string | null = null;
  let defaultTermYears: number | null = null;

  for (let i = 0; i < sanitizedLines.length; i += 1) {
    const line = sanitizedLines[i] ?? '';
    const pair = `${line} ${sanitizedLines[i + 1] ?? ''}`;

    if (defaultOffice === null) {
      const officeMatch = CANCELLATION_OFFICE_PATTERN.exec(line);
      if (officeMatch?.[1] !== undefined) defaultOffice = squash(officeMatch[1]);
    }
    if (defaultTermYears === null) {
      const termMatch = TERM_YEARS_IN_LINE.exec(line);
      if (termMatch?.[1] !== undefined) defaultTermYears = parseSmallCount(termMatch[1]);
    }

    if (
      scheduledElectionDate === null &&
      /\b(?:scheduled\s+for|election\s+(?:date|of|set\s+for)|annual\s+(?:municipal\s+)?election|no\s+election\s+(?:will|shall)\s+be\s+held)\b/iu.test(
        line,
      )
    ) {
      scheduledElectionDate = parseDateFromText(line) ?? parseDateFromText(pair);
    }

    if (
      /\b(?:oath\s+of\s+office|take\s+the\s+oath|sworn\s+in|swearing[- ]in|installed|reorganization\s+meeting|organizational\s+meeting|terms?\s+(?:shall\s+|will\s+)?(?:begin|commence|start)|beginning\s+in|starting\s+in|effective\s+in|take\s+office)\b/iu.test(
        line,
      )
    ) {
      const exact = parseDateFromText(line) ?? parseDateFromText(pair);
      if (exact !== null && oathDate === null) {
        oathDate = exact;
      }
      const monthYear =
        exact !== null
          ? exact.slice(0, 7)
          : (parseMonthYearFromText(line) ?? parseMonthYearFromText(pair));
      if (monthYear !== null && termStartsMonth === null) {
        termStartsMonth = monthYear;
      }
    }
  }

  if (termStartsMonth === null && oathDate !== null) {
    termStartsMonth = oathDate.slice(0, 7);
  }

  const winners: DeUnopposedWinner[] = [];
  const seenWinners = new Set<string>();
  const addWinner = (entry: {
    readonly rawName: string;
    readonly officeTitle: string;
    readonly termYears: number | null;
    readonly termStartsOn: string | null;
    readonly termStartsMonth: string | null;
    readonly forceIncumbent?: boolean;
  }) => {
    const { name, incumbent } = cleanWinnerName(entry.rawName);
    if (!looksLikeWinnerName(name)) return;
    const officeTitle = squash(entry.officeTitle).replace(/\s+seats?$/iu, '');
    const key = `${name.toLowerCase()}|${officeTitle.toLowerCase()}`;
    if (seenWinners.has(key)) return;
    seenWinners.add(key);
    winners.push({
      name,
      officeTitle,
      termYears: entry.termYears,
      termStartsOn: entry.termStartsOn,
      termStartsMonth: entry.termStartsMonth ?? entry.termStartsOn?.slice(0, 7) ?? null,
      incumbent: entry.forceIncumbent === true ? true : incumbent,
    });
  };

  let inWinnerSection = false;
  let sectionOffice = defaultOffice;
  let sectionTermYears = defaultTermYears;

  for (const line of sanitizedLines) {
    const lineTerm = TERM_YEARS_IN_LINE.exec(line);
    const termYears =
      lineTerm?.[1] !== undefined
        ? (parseSmallCount(lineTerm[1]) ?? sectionTermYears)
        : sectionTermYears;
    const lineExactOath = /\b(?:oath|sworn|begin|commence|start)\b/iu.test(line)
      ? parseDateFromText(line)
      : null;
    const lineStartMonth =
      lineExactOath?.slice(0, 7) ??
      (/\b(?:oath|sworn|begin|commence|start|office)\b/iu.test(line)
        ? parseMonthYearFromText(line)
        : null);

    // Heading that opens a list of unopposed / elected candidates.
    if (
      /\b(?:candidates?\s+(?:declared\s+)?(?:re-?)?elected|unopposed\s+candidates?|declared\s+(?:duly\s+)?(?:re-?)?elected|elected\s+unopposed|following\s+(?:unopposed\s+)?(?:candidates?|incumbents?|members?))\b/iu.test(
        line,
      )
    ) {
      inWinnerSection = true;
      const officeInLine = CANCELLATION_OFFICE_PATTERN.exec(line)?.[1];
      if (officeInLine !== undefined) sectionOffice = squash(officeInLine);
      if (lineTerm?.[1] !== undefined) sectionTermYears = parseSmallCount(lineTerm[1]);

      // Inline colon list on the same line: "... declared elected to Town Council: Jane Doe and John Smith."
      const colonIdx = line.indexOf(':');
      if (colonIdx !== -1) {
        const after = line
          .slice(colonIdx + 1)
          .replace(/\.$/u, '')
          .trim();
        const isInc = /\b(?:incumbents?|sitting\s+members?|re-?elected)\b/iu.test(line);
        for (const candidate of splitNameList(after)) {
          addWinner({
            rawName: candidate,
            officeTitle: sectionOffice ?? defaultOffice ?? 'Council',
            termYears,
            termStartsOn: lineExactOath ?? oathDate,
            termStartsMonth: lineStartMonth ?? termStartsMonth,
            forceIncumbent: isInc,
          });
        }
      }
      // Prose lead: "Incumbents Jane Doe and John Smith filed unopposed for..." or "... are declared elected..."
      const leadMatch =
        /^(?:Incumbents?|Sitting\s+members?|Candidates?)?\s*([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){1,3}(?:(?:\s*,\s*|\s+and\s+)[A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){1,3})*)\s+(?:filed\s+unopposed|were\s+the\s+only|are\s+declared|have\s+been\s+declared|will\s+(?:take|serve|begin))/u.exec(
          line,
        );
      if (leadMatch?.[1] !== undefined) {
        const isInc = /\b(?:incumbents?|sitting\s+members?|re-?elected)\b/iu.test(line);
        for (const candidate of splitNameList(leadMatch[1])) {
          addWinner({
            rawName: candidate,
            officeTitle: sectionOffice ?? defaultOffice ?? 'Council',
            termYears,
            termStartsOn: lineExactOath ?? oathDate,
            termStartsMonth: lineStartMonth ?? termStartsMonth,
            forceIncumbent: isInc,
          });
        }
      }
      continue;
    }

    // Prose sentence naming unopposed filers outside an explicit section heading.
    const proseMatch =
      /^(?:Incumbents?|Sitting\s+members?|Candidates?)?\s*([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){1,3}(?:(?:\s*,\s*|\s+and\s+)[A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){1,3})*)\s+(?:filed\s+unopposed|are\s+unopposed|will\s+take\s+(?:the\s+oath|new\s+\w+\s+terms?|office)|take\s+new)/u.exec(
        line,
      );
    if (proseMatch?.[1] !== undefined) {
      const office = squash(
        CANCELLATION_OFFICE_PATTERN.exec(line)?.[1] ?? sectionOffice ?? defaultOffice ?? 'Council',
      );
      const isInc = /\b(?:incumbents?|sitting\s+members?|re-?elected)\b/iu.test(line);
      for (const candidate of splitNameList(proseMatch[1])) {
        addWinner({
          rawName: candidate,
          officeTitle: office,
          termYears,
          termStartsOn: lineExactOath ?? oathDate,
          termStartsMonth: lineStartMonth ?? termStartsMonth,
          forceIncumbent: isInc,
        });
      }
      continue;
    }

    if (NON_CANDIDATE_LINE.test(line)) {
      if (/^(?:for\s+more\s+information|posted\s+on|town\s+clerk|city\s+clerk)/iu.test(line)) {
        inWinnerSection = false;
      }
      continue;
    }

    // Structured bullet / table row: "Jane Doe - Town Council (2-year term)" or "Mayor: Bob Jones (2-year term)"
    const officeColon =
      /^[-•*\s]*(Mayor|Town\s+Council(?:\s+Member)?|City\s+Council(?:\s+Member)?|Council(?:\s+Member)?|Town\s+Commissioner|Commissioner|Alderman)(?:\s*\([^)]*\))?\s*[-–—:]\s*(.+)$/iu.exec(
        line,
      );
    if (officeColon?.[1] !== undefined && officeColon[2] !== undefined) {
      const office = squash(officeColon[1]);
      const rest = officeColon[2]
        .replace(/\([^)]*year[^)]*\)/giu, '')
        .replace(
          /[-–—,]\s*(?:one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?[- ]?year\s+terms?.*$/iu,
          '',
        )
        .trim();
      for (const candidate of splitNameList(rest)) {
        addWinner({
          rawName: candidate,
          officeTitle: office,
          termYears,
          termStartsOn: lineExactOath ?? oathDate,
          termStartsMonth: lineStartMonth ?? termStartsMonth,
        });
      }
      continue;
    }

    const nameDashOffice =
      /^[-•*\d.)\s]*(.+?)\s*(?:[-–—]|,)\s*(Mayor|Town\s+Council(?:\s+(?:Member|Seat))?|City\s+Council(?:\s+(?:Member|Seat))?|Council(?:\s+(?:Member|Seat))?|Town\s+Commissioner|Commissioner|Alderman)\b/iu.exec(
        line,
      );
    if (nameDashOffice?.[1] !== undefined && nameDashOffice[2] !== undefined) {
      addWinner({
        rawName: nameDashOffice[1],
        officeTitle: squash(nameDashOffice[2]),
        termYears,
        termStartsOn: lineExactOath ?? oathDate,
        termStartsMonth: lineStartMonth ?? termStartsMonth,
      });
      continue;
    }

    if (inWinnerSection) {
      const bare = line
        .replace(/\([^)]*year[^)]*\)/giu, '')
        .replace(
          /[-–—,]\s*(?:one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?[- ]?year\s+terms?.*$/iu,
          '',
        )
        .trim();
      addWinner({
        rawName: bare,
        officeTitle: sectionOffice ?? defaultOffice ?? 'Council',
        termYears,
        termStartsOn: lineExactOath ?? oathDate,
        termStartsMonth: lineStartMonth ?? termStartsMonth,
      });
    }
  }

  return {
    municipality,
    slug,
    sourceUrl,
    canceled,
    scheduledElectionDate,
    oathDate,
    termStartsMonth,
    winners,
  };
}
