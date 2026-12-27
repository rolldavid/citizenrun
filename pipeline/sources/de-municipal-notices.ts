// Parser for Delaware Department of Elections municipal election tables, Candidate Solicitation
// Notices, and Election Cancellation Notices (https://elections.delaware.gov/municipality/,
// posted under 15 Del. C. § 7555(a)). All personal phone numbers and email addresses are stripped.
import { load } from 'cheerio';
import { extractText, getDocumentProxy } from 'unpdf';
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

export type DeMunicipalTableStatus = 'held' | 'cancelled' | 'no_election';

export type DeMunicipalTableRow = {
  readonly municipality: string;
  readonly slug: string;
  readonly counties: readonly string[];
  readonly electionDate: string | null;
  readonly rawDateText: string;
  readonly status: DeMunicipalTableStatus;
  readonly solicitationUrl: string | null;
  readonly cancellationUrl: string | null;
  readonly noticeLinks: readonly DeNoticeLink[];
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

const WEEKDAYS: Readonly<Record<string, number>> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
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
  eleven: 11,
  twelve: 12,
};

const COUNTY_BY_TABLE_INDEX = ['New Castle', 'Kent', 'Sussex'] as const;

function stripHtmlComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/gu, '');
}

function squash(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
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

function weekdayUtc(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)).getUTCDay();
}

function dayDiff(laterIso: string, earlierIso: string): number {
  const a = Date.parse(`${laterIso}T00:00:00Z`);
  const b = Date.parse(`${earlierIso}T00:00:00Z`);
  return Math.round((a - b) / 86_400_000);
}

type ParsedDateMatch = {
  readonly iso: string;
  readonly weekday: number | null;
};

function parseDateMatch(text: string): ParsedDateMatch | null {
  const named =
    /(?:\b(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday),?\s+)?\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (named !== null) {
    const month = MONTHS[(named[2] ?? '').toLowerCase()];
    if (month !== undefined) {
      const iso = toIsoDate(Number(named[4]), month, Number(named[3]));
      if (iso !== null) {
        const wd = named[1] !== undefined ? (WEEKDAYS[named[1].toLowerCase()] ?? null) : null;
        return { iso, weekday: wd };
      }
    }
  }
  const numeric = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(text);
  if (numeric !== null) {
    const iso = toIsoDate(Number(numeric[3]), Number(numeric[1]), Number(numeric[2]));
    if (iso !== null) return { iso, weekday: null };
  }
  const isoMatch = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(text);
  if (isoMatch !== null) {
    const iso = toIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (iso !== null) return { iso, weekday: null };
  }
  return null;
}

function parseDateFromText(text: string): string | null {
  return parseDateMatch(text)?.iso ?? null;
}

/**
 * Corrects a year typo on a filing deadline line (e.g., Bethel's 2027 notice prints
 * "Wednesday, January 13, 2026" for the February 20, 2027 election, where Jan 13, 2026 was a
 * Tuesday and Jan 13, 2027 is a Wednesday). Only adjusts when the printed weekday contradicts the
 * printed year, matches year + 1, and year + 1 falls within 120 days before the election date.
 */
function reconcileClosingDateTypo(match: ParsedDateMatch, electionDate: string | null): string {
  if (electionDate === null || match.weekday === null) return match.iso;
  if (weekdayUtc(match.iso) === match.weekday) return match.iso;
  const nextYear = Number(match.iso.slice(0, 4)) + 1;
  const candidate = toIsoDate(
    nextYear,
    Number(match.iso.slice(5, 7)),
    Number(match.iso.slice(8, 10)),
  );
  if (candidate === null) return match.iso;
  const gap = dayDiff(electionDate, candidate);
  if (weekdayUtc(candidate) === match.weekday && gap >= 0 && gap <= 120) {
    return candidate;
  }
  return match.iso;
}

function parseTimeFromText(text: string): string | null {
  if (/\bclose of business\b/iu.test(text)) return 'close of business';
  const match = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?|noon)\b/iu.exec(text);
  if (match !== null) {
    const meridiem = (match[3] ?? '').replace(/[^a-z]/giu, '').toLowerCase();
    if (meridiem === 'noon') return '12:00';
    let hour = Number(match[1]);
    const minute = Number(match[2] ?? '0');
    if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return null;
    if (meridiem === 'pm' && hour !== 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }
  const spoken =
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+o['’]clock\s+in\s+the\s+(morning|afternoon|evening)\b/iu.exec(
      text,
    );
  if (spoken !== null) {
    let hour = NUMBER_WORDS[(spoken[1] ?? '').toLowerCase()] ?? 0;
    const period = (spoken[2] ?? '').toLowerCase();
    if (hour >= 1 && hour <= 12) {
      if ((period === 'afternoon' || period === 'evening') && hour !== 12) hour += 12;
      if (period === 'morning' && hour === 12) hour = 0;
      return `${String(hour).padStart(2, '0')}:00`;
    }
  }
  return null;
}

function parseSmallCount(raw: string): number | null {
  const clean = raw.trim().toLowerCase();
  if (/^\d+$/u.test(clean)) return Number(clean);
  return NUMBER_WORDS[clean] ?? null;
}

function isSolicitationLink(url: string, title: string): boolean {
  return /(?:solicitation|candidate\s+notice|notice\s+of\s+solicitation)/iu.test(`${url} ${title}`);
}

function isCancellationLink(url: string, title: string): boolean {
  return /(?:cancel(?:l)?ation|canceled|cancelled)/iu.test(`${url} ${title}`);
}

/**
 * Parses the 3 county municipal election tables on the Delaware Department of Elections
 * municipality portal (`https://elections.delaware.gov/municipality/index.html`).
 * Strips HTML comments first so archived commented-out rows are never emitted, and deduplicates
 * dual-county municipalities (Smyrna and Milford).
 */
export function parseDeMunicipalElectionTables(
  html: string,
  baseUrl: string = DE_MUNICIPALITY_INDEX_URL,
): DeMunicipalTableRow[] {
  const cleaned = stripHtmlComments(html);
  const $ = load(cleaned);
  const bySlug = new Map<
    string,
    {
      municipality: string;
      slug: string;
      counties: string[];
      electionDate: string | null;
      rawDateText: string;
      status: DeMunicipalTableStatus;
      solicitationUrl: string | null;
      cancellationUrl: string | null;
      noticeLinks: DeNoticeLink[];
      seenNoticeUrls: Set<string>;
    }
  >();

  $('table').each((tableIndex, tableEl) => {
    const county = COUNTY_BY_TABLE_INDEX[tableIndex] ?? `County ${String(tableIndex + 1)}`;
    $(tableEl)
      .find('tr')
      .each((rowIndex, rowEl) => {
        if (rowIndex === 0) return;
        const cells = $(rowEl).find('td');
        if (cells.length < 3) return;
        const rawTown = squash($(cells[0]).text());
        if (rawTown === '' || /^city\/town$/iu.test(rawTown)) return;
        const municipality = rawTown.replace(/\*+$/u, '').trim();
        const slug = deMunicipalitySlug(municipality);
        if (slug === '') return;

        const rawDateText = squash($(cells[2]).text());
        const isCancelled = /\belection\s+cancel(?:l)?ed\b/iu.test(rawDateText);
        const isNoElection = /\bno\s+election\b/iu.test(rawDateText);
        const electionDate = isNoElection ? null : parseDateFromText(rawDateText);
        const status: DeMunicipalTableStatus = isNoElection
          ? 'no_election'
          : isCancelled
            ? 'cancelled'
            : 'held';

        const noticeCell = cells[3];
        const links: DeNoticeLink[] = [];

        if (noticeCell !== undefined) {
          $(noticeCell)
            .find('a[href]')
            .each((_, aEl) => {
              const href = ($(aEl).attr('href') ?? '').trim();
              if (href === '' || href.startsWith('#') || href.startsWith('mailto:')) return;
              let url: string;
              try {
                url = new URL(href, baseUrl).toString();
              } catch {
                return;
              }
              const title = squash($(aEl).text());
              const yearMatch = /\b(20\d{2})\b/u.exec(`${url} ${title}`);
              const year = yearMatch === null ? null : Number(yearMatch[1]);
              links.push({ municipality, slug, year, title, url });
            });
        }

        const solicitationUrl = links.find((l) => isSolicitationLink(l.url, l.title))?.url ?? null;
        const cancellationUrl = links.find((l) => isCancellationLink(l.url, l.title))?.url ?? null;

        const existing = bySlug.get(slug);
        if (existing !== undefined) {
          if (!existing.counties.includes(county)) existing.counties.push(county);
          if (existing.electionDate === null && electionDate !== null) {
            existing.electionDate = electionDate;
          }
          if (existing.solicitationUrl === null && solicitationUrl !== null) {
            existing.solicitationUrl = solicitationUrl;
          }
          if (existing.cancellationUrl === null && cancellationUrl !== null) {
            existing.cancellationUrl = cancellationUrl;
          }
          for (const link of links) {
            if (!existing.seenNoticeUrls.has(link.url)) {
              existing.seenNoticeUrls.add(link.url);
              existing.noticeLinks.push(link);
            }
          }
          return;
        }

        bySlug.set(slug, {
          municipality,
          slug,
          counties: [county],
          electionDate,
          rawDateText,
          status,
          solicitationUrl,
          cancellationUrl,
          noticeLinks: links,
          seenNoticeUrls: new Set(links.map((l) => l.url)),
        });
      });
  });

  return [...bySlug.values()].map((entry) => ({
    municipality: entry.municipality,
    slug: entry.slug,
    counties: entry.counties,
    electionDate: entry.electionDate,
    rawDateText: entry.rawDateText,
    status: entry.status,
    solicitationUrl: entry.solicitationUrl,
    cancellationUrl: entry.cancellationUrl,
    noticeLinks: entry.noticeLinks,
  }));
}

/**
 * Discovers Candidate Solicitation Notice links from the Delaware Department of Elections
 * municipality portal (`https://elections.delaware.gov/municipality/index.html`).
 */
export function parseDeMunicipalityIndex(
  html: string,
  baseUrl: string = DE_MUNICIPALITY_INDEX_URL,
): DeNoticeLink[] {
  const $ = load(stripHtmlComments(html));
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
    if (!isSolicitationLink(url, title)) {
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
    const candidate = squash(heading[1]).replace(
      /\s+(?:Election|Town|Council|Board|Municipal|Solicitation|Public).*$/iu,
      '',
    );
    if (candidate !== '') return titleCaseIfAllCaps(candidate);
  }
  const pathMatch = /\/municipality\/([a-z0-9_-]+)\//iu.exec(sourceUrl);
  if (pathMatch !== null && pathMatch[1] !== undefined) {
    return pathMatch[1];
  }
  return '';
}

function extractTermYears(context: string): number | null {
  const direct = /\b(one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?[- ]?year\s+terms?\b/iu.exec(
    context,
  );
  if (direct !== null) return parseSmallCount(direct[1] ?? '');
  const period =
    /\bperiod\s+of\s+(one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?years?\b/iu.exec(context);
  if (period !== null) return parseSmallCount(period[1] ?? '');
  return null;
}

function extractSeats(text: string): DeSolicitationSeat[] {
  const out: DeSolicitationSeat[] = [];
  const seen = new Set<string>();
  const lines = text
    .split(/[\r\n\f]+/u)
    .map((l) => squash(l))
    .filter(Boolean);

  const pushSeat = (officeTitle: string, seatCount: number, termYears: number | null) => {
    const title = squash(officeTitle);
    const key = `${title.toLowerCase()}|${String(seatCount)}|${String(termYears)}`;
    if (title === '' || seen.has(key)) return;
    seen.add(key);
    out.push({ officeTitle: title, seatCount, termYears });
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const windowText = `${line} ${lines[i + 1] ?? ''}`;

    // Pattern 1: "TWO (2) SEATS FOR COUNCIL PERSONS" / "TWO (2) SEATS FOR COUNCILPERSON."
    const seatsFor =
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s*(?:\(\d+\)\s*)?seats?\s+for\s+(Mayor|Alderm[ae]n|Commissioners?|Town\s+Council(?:\s*(?:members?|persons?))?|City\s+Council(?:\s*(?:members?|persons?))?|Council\s*(?:members?|persons?|man|men)?)\b/giu;
    for (const match of line.matchAll(seatsFor)) {
      const seatCount = parseSmallCount(match[1] ?? '');
      const officeTitle = match[2] ?? '';
      if (seatCount === null) continue;
      pushSeat(officeTitle, seatCount, extractTermYears(windowText));
    }

    // Pattern 2: "Two (2) Town Council Members..." / "One (1) council seat with a three (3) year term"
    const countFirst =
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s*(?:\(\d+\)\s*)?(Mayor|Alderm[ae]n|Commissioners?|Town\s+Council(?:\s*(?:members?|persons?|seats?))?|City\s+Council(?:\s*(?:members?|persons?|seats?))?|Council(?:\s*(?:members?|persons?|man|men|seats?))?)\b/giu;
    for (const match of line.matchAll(countFirst)) {
      const seatCount = parseSmallCount(match[1] ?? '');
      const officeTitle = match[2] ?? '';
      if (seatCount === null) continue;
      const tail = windowText.slice(match.index + match[0].length);
      pushSeat(officeTitle, seatCount, extractTermYears(tail) ?? extractTermYears(windowText));
    }

    // Pattern 3: "Mayor: 1 seat, 2-year term" or "Mayor (two-year term)"
    const officeFirst =
      /\b(Mayor|Town\s+Council|City\s+Council|Commissioner|Alderman)\s*(?:[-–—:]|\()\s*(?:(one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?seats?,?\s*)?(?:(one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?[- ]?year\s+term)/giu;
    for (const match of line.matchAll(officeFirst)) {
      const officeTitle = match[1] ?? '';
      const seatCount = parseSmallCount(match[2] ?? '1') ?? 1;
      const termYears = parseSmallCount(match[3] ?? '');
      pushSeat(officeTitle, seatCount, termYears);
    }

    // Pattern 4: "Two seats with two-year terms each are to be filled." (Magnolia)
    if (out.length === 0) {
      const genericSeats =
        /\b(one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?seats?\s+(?:with|for)\s+(?:a\s+)?(one|two|three|four|five|six|\d+)\s*(?:\(\d+\)\s*)?[- ]?year\s+terms?/iu.exec(
          line,
        );
      if (genericSeats !== null) {
        const seatCount = parseSmallCount(genericSeats[1] ?? '');
        const termYears = parseSmallCount(genericSeats[2] ?? '');
        if (seatCount !== null) {
          pushSeat('Town Council seats', seatCount, termYears);
        }
      }
    }
  }

  return out;
}

function isQualificationHeading(line: string): boolean {
  return /^(?:(?:\d+(?:\.\d+)*\.?\s+)?(?:candidate\s+)?qualifications(?:\s+of\s+candidates|\s+for\s+(?:candidate|members?))?|candidate\s+eligibility|eligibility|who\s+may\s+run)\b/iu.test(
    line,
  );
}

function isQualificationStopLine(line: string): boolean {
  return /^(?:(?:\d+(?:\.\d+)*\.?\s+)?(?:voter\s+qualifications|qualifications\s+to\s+vote|voter\s+registration|voter\s+requirements)|procedure\s+for\s+filing|filing\s+deadline|how\s+to\s+file|where\s+to\s+file|election\s+date|voting\s+hours|affidavits\s+and\s+absentee|request\s+for\s+absentee|anyone\s+(?:wishing|intending)\s+to\s+(?:file|run)|each\s+person\s+(?:who\s+meets|meeting)\s+the\s+criteria|applications\s+may\s+be\s+obtained)/iu.test(
    line,
  );
}

function extractEligibility(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (item: string) => {
    const clean = stripContactPii(item).replace(/^[-•*\d.)\s]+/u, '');
    if (clean.length < 8) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  const lines = text
    .split(/[\r\n\f]+/u)
    .map((l) => squash(l))
    .filter(Boolean);
  let inQualifications = false;
  let seenVoterSection = false;
  let buffer = '';

  const flush = () => {
    if (buffer !== '') {
      add(buffer);
      buffer = '';
    }
  };

  for (const line of lines) {
    if (isQualificationStopLine(line)) {
      flush();
      inQualifications = false;
      if (/voter|vote/iu.test(line)) seenVoterSection = true;
      continue;
    }
    if (isQualificationHeading(line)) {
      flush();
      inQualifications = true;
      const afterColon = line.replace(/^[^:]+:\s*/u, '');
      if (afterColon !== line && afterColon.length >= 8 && !/^must\s+meet/iu.test(afterColon)) {
        add(afterColon);
      }
      continue;
    }
    if (inQualifications) {
      if (/^(?:any\s+person\s+shall\s+be\s+eligible|residents\s+who\s+have)/iu.test(line)) {
        continue;
      }
      const startsNewItem = /^(?:[-•*]|\d+[.)])\s+/u.test(line);
      if (startsNewItem) {
        flush();
        buffer = line;
      } else if (buffer !== '') {
        buffer = `${buffer} ${line}`;
      } else {
        buffer = line;
      }
      continue;
    }
    if (
      !seenVoterSection &&
      /\b(?:years?\s+of\s+age|citizen\s+of\s+the\s+United\s+States|resident\s+of\s+the\s+(?:Town|City)|qualified\s+(?:voter|elector)|registered\s+voter|convicted\s+of\s+a\s+felony)\b/iu.test(
        line,
      )
    ) {
      add(line);
    }
  }
  flush();
  return out;
}

/** Extracts clean LF-normalized text from a Delaware Candidate Solicitation Notice PDF buffer. */
export async function extractDeSolicitationPdfText(bytes: Uint8Array): Promise<string> {
  const doc = await getDocumentProxy(bytes);
  const { text } = await extractText(doc, { mergePages: false });
  const joined = Array.isArray(text) ? text.join('\f') : text;
  return joined.normalize('NFKC').replace(/\r\n?/gu, '\n');
}

/**
 * Parses the text layer of a Delaware municipal Candidate Solicitation Notice PDF/HTML page.
 */
export function parseDeSolicitationNotice(
  rawText: string,
  sourceUrl: string,
): DeSolicitationNoticeInput {
  const text = rawText.normalize('NFKC');
  const lines = text
    .split(/[\r\n\f]+/u)
    .map((l) => squash(l))
    .filter(Boolean);
  let electionDate: string | null = null;
  let closingMatch: ParsedDateMatch | null = null;
  let closesTime: string | null = null;
  let whereToFile: string | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const pair = `${line} ${lines[i + 1] ?? ''}`;
    const triple = `${pair} ${lines[i + 2] ?? ''}`;

    if (
      electionDate === null &&
      /\b(?:election\s+date|annual\s+(?:municipal\s+|town\s+)?election|date\s+of\s+election|municipal\s+election\s+to\s+be\s+held|soliciting\s+candidates\s+for|notice\s+of\s+intent\s+to\s+hold\s+election|will\s+(?:be\s+held|take\s+place)|shall\s+be\s+held)\b/iu.test(
        line,
      )
    ) {
      electionDate =
        parseDateFromText(line) ?? parseDateFromText(pair) ?? parseDateFromText(triple);
    }

    if (
      closingMatch === null &&
      !/\b(?:voter\s+registration|absentee\s+ballot|affidavit)\b/iu.test(line) &&
      /\b(?:filing\s+deadline|deadline\s+to\s+file|must\s+be\s+(?:filed|received)\s+(?:no\s+later\s+than|not\s+later\s+than|prior\s+to|by|on\s+or\s+before)|shall\s+be\s+filed\b.*?\b(?:not|no)\s+later\s+than|no\s+later\s+than|not\s+later\s+than|received\s+prior\s+to|closing\s+date)\b/iu.test(
        line,
      )
    ) {
      // Skip campaign-finance 7-day rule lines unless the line also names an explicit deadline date.
      const match = parseDateMatch(line) ?? parseDateMatch(pair) ?? parseDateMatch(triple);
      if (match !== null) {
        closingMatch = match;
        closesTime =
          parseTimeFromText(line) ?? parseTimeFromText(pair) ?? parseTimeFromText(triple);
      }
    }

    if (
      whereToFile === null &&
      !/\babsentee\b/iu.test(line) &&
      /\b(?:where\s+to\s+file|mail\s+or\s+drop\s+off\s+forms\s+to|file\s+(?:a\s+written\s+notice\s+of\s+intention\s+at|with|at)|submitted\s+to|submit\s+a\s+candidate\s+filing\s+form.*?to|delivered\s+to|notify\s+the\s+town\s+(?:manager|clerk)|filed\s+with\s+the\s+town\s+(?:manager|clerk))\b/iu.test(
        line,
      )
    ) {
      if (/^mail\s+or\s+drop\s+off\s+forms\s+to:?$/iu.test(line)) {
        const addr = stripContactPii(
          [lines[i + 1], lines[i + 2], lines[i + 3], lines[i + 4]]
            .filter((part): part is string => part !== undefined && !/^or\s+email/iu.test(part))
            .join(', '),
        );
        if (addr !== '') whereToFile = addr;
      } else {
        const cleaned = stripContactPii(line.replace(/^.*?\b(?:where\s+to\s+file\s*:?)\s*/iu, ''));
        if (cleaned !== '') whereToFile = cleaned;
      }
    }
  }

  const closesOn =
    closingMatch === null ? null : reconcileClosingDateTypo(closingMatch, electionDate);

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

/** Parses a Delaware Candidate Solicitation Notice directly from PDF bytes. */
export async function parseDeSolicitationPdf(
  bytes: Uint8Array,
  sourceUrl: string,
): Promise<DeSolicitationNoticeInput> {
  const text = await extractDeSolicitationPdfText(bytes);
  return parseDeSolicitationNotice(text, sourceUrl);
}

/**
 * Live-verified 2027 Candidate Solicitation Notices published on
 * `https://elections.delaware.gov/municipality/index.html` (verified 2026-12-27; zero contact PII).
 * Supplied to Stage 5 deadlines so posted notices override charter defaults (e.g. Frankford
 * closing 2027-01-15 at 16:30 and Ellendale closing 2026-12-10 at 14:00).
 */
export const VERIFIED_DE_SOLICITATION_NOTICES_2027: readonly DeSolicitationNoticeInput[] = [
  {
    municipality: 'Bethel',
    sourceUrl:
      'https://elections.delaware.gov/municipality/bethel/2027_BethelSolicitationofCandidates.pdf',
    electionDate: '2027-02-20',
    closesOn: '2027-01-13',
    closesTime: '15:00',
    seats: [{ officeTitle: 'council seat', seatCount: 1, termYears: 3 }],
    eligibility: [
      'A citizen of the State of Delaware; citizenship being recognized as claiming Delaware as home of record for federal tax purposes',
      'Holds Bethel as a primary residence',
      'Is 18 years of age or older',
      'Has not been convicted of a felony',
    ],
    whereToFile: 'Town of Bethel Board of Elections, PO Box 310, 7769 Main St, Bethel, DE 19931',
  },
  {
    municipality: 'Ellendale',
    sourceUrl:
      'https://elections.delaware.gov/municipality/ellendale/2027_EllendaleCandidateSolicitationNotice.pdf',
    electionDate: '2027-01-02',
    closesOn: '2026-12-10',
    closesTime: '14:00',
    seats: [{ officeTitle: 'Council persons', seatCount: 2, termYears: null }],
    eligibility: [
      'At least 21 years of age on or before the annual municipal election and a bona fide resident of the Town of Ellendale for 12 months immediately preceding the election',
      'Cannot have been convicted of any felony',
    ],
    whereToFile: 'Secretary of the Council',
  },
  {
    municipality: 'Frankford',
    sourceUrl:
      'https://elections.delaware.gov/municipality/frankford/2027_FrankfordCandidateSolicitationNotice.pdf',
    electionDate: '2027-02-06',
    closesOn: '2027-01-15',
    closesTime: '16:30',
    seats: [{ officeTitle: 'Town Council Members', seatCount: 2, termYears: 2 }],
    eligibility: [
      'At least 18 years of age',
      'Resided in the Town of Frankford for at least one year immediately preceding the date of election',
      'Qualified voter in the Town of Frankford',
      'Has not been convicted of a felony',
    ],
    whereToFile: 'Frankford Town Hall, written Notice of Intention',
  },
  {
    municipality: 'Greenwood',
    sourceUrl:
      'https://elections.delaware.gov/municipality/greenwood/2027_GreenwoodCandidateSolicitation.pdf',
    electionDate: '2027-01-16',
    closesOn: '2026-12-11',
    closesTime: '17:00',
    seats: [{ officeTitle: 'Town Council seats', seatCount: 2, termYears: 2 }],
    eligibility: [
      'At least 21 years of age',
      'Citizen of the United States and of the State of Delaware and a bona fide Town of Greenwood resident for at least 30 days',
    ],
    whereToFile: 'Town Manager, P.O. Box 216, Greenwood, DE 19950',
  },
  {
    municipality: 'Magnolia',
    sourceUrl:
      'https://elections.delaware.gov/municipality/magnolia/2027_MagnoliaCandidateSolicitationNotice.pdf',
    electionDate: '2027-01-11',
    closesOn: '2026-11-09',
    closesTime: '18:00',
    seats: [{ officeTitle: 'Town Council seats', seatCount: 2, termYears: 2 }],
    eligibility: [
      'At least 21 years of age',
      'Has not been convicted of a felony',
      'Bona-fide domiciliary of the Town for at least one year prior to the date of the election',
    ],
    whereToFile: 'Town of Magnolia, Election Committee, PO Box 233, Magnolia, DE 19962',
  },
  {
    municipality: 'Milton',
    sourceUrl:
      'https://elections.delaware.gov/municipality/Milton/2027_MiltonCandidateSolicitationNotice.pdf',
    electionDate: '2027-03-06',
    closesOn: '2027-01-05',
    closesTime: '17:00',
    seats: [{ officeTitle: 'Councilperson', seatCount: 2, termYears: 3 }],
    eligibility: [
      'Citizen of the United States of America and a primary legal resident of the Town of Milton for at least one year preceding the 2027 Annual Municipal Election',
      'At least 21 years of age on or before the date of the election',
      'Non-delinquent in taxes, utilities, or any debt to the Town',
      'Has not been convicted of a felony',
      'Has not been adjudged mentally incompetent',
    ],
    whereToFile: 'Town Manager or Town Clerk, with Ethics Form and background check consent',
  },
];
