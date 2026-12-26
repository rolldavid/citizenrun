// Parser for Delaware Department of Elections municipal Candidate Solicitation Notices
// (https://elections.delaware.gov/municipality/, posted under 15 Del. C. § 7555(a)).
// Extracts the municipality name, election date, filing closing date and time, seats up for
// election, term lengths, eligibility ("who may run"), and filing location while stripping any
// personal phone numbers or email addresses.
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

function extractMunicipality(text: string, sourceUrl: string): string {
  const heading =
    /\b(?:Town|City|Village)\s+of\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,2})\b/u.exec(text);
  if (heading !== null && heading[1] !== undefined) {
    return squash(heading[1]);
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
