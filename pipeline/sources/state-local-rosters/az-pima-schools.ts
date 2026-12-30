// Pima County, Arizona school district and Pima Community College governing board reader:
//   1. Cancelled November 2026 uncontested elections (`https://www.schools.pima.gov/elections/canceled-elections`),
//      where candidates are appointed as if elected under A.R.S. § 15-424 / § 15-1442 for terms
//      starting January 1, 2027 (never seated early before 2027-01-01; emitted as incoming winners
//      and `UnopposedWinnerRecord` rows until handover, plus explicit vacancy signals where no
//      candidate filed).
//   2. Governing board members and terms PDF (`https://www.schools.pima.gov/elections/governing-board-members-and-terms`),
//      retaining continuing 2028/2030 terms while filtering out expired 2026-12-31 terms (and
//      vacancy appointees whose seats went on the 2026 ballot) on or after January 1, 2027.
//
// Streams both pages and the PDF transiently in memory so office/footer contact info is never
// stored, and strips all address/phone tokens at parse time.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { isPdfBytes, pdfPageLines, streamTransient } from './batch23-shared.ts';
import type { PdfLine } from './batch23-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  SelectionMethod,
} from './types.ts';
import { containsPii } from './unopposed-winners.ts';
import type { UnopposedWinnerRecord, VacancySignal } from './unopposed-winners.ts';

export const SOURCE_IDS = ['az-pima-schools'] as const;

export const PIMA_CANCELED_ELECTIONS_URL =
  'https://www.schools.pima.gov/elections/canceled-elections';
export const PIMA_TERMS_PAGE_URL =
  'https://www.schools.pima.gov/elections/governing-board-members-and-terms';
export const PIMA_DEFAULT_TERMS_PDF_URL =
  'https://www.schools.pima.gov/?ACT=25&fid=5&d=45&f=board_member_terms_2024-2028_updated_october_2025.pdf';

export const AZ_PIMA_SCHOOLS: DirectorySource = {
  key: 'az-pima-schools',
  state: 'AZ',
  publisher: 'Pima County School Superintendent',
  name: 'Pima County School District Governing Boards (Canceled Elections & Terms)',
  url: PIMA_CANCELED_ELECTIONS_URL,
  hosts: ['www.schools.pima.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: PIMA_CANCELED_ELECTIONS_URL,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'termStart',
    'termEnd',
    'termYears',
    'selection',
    'electionMethod',
    'electionYears',
    'asOf',
  ],
  notes:
    'Reads Pima County School Superintendent cancelled uncontested election appointments (A.R.S. § 15-424 / § 15-1442, terms starting 2027-01-01, held as incoming until January 1) and the county governing board member terms PDF (2028/2030 continuing terms, excluding terms expired 2026-12-31).',
};

const ISO_DATE_RE = /^20\d\d-\d\d-\d\d$/u;
const MAX_HTML_BYTES = 1_500_000;
const MAX_PDF_BYTES = 8_000_000;

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const ELECTION_DATE_RE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(20\d\d)\b/iu;
const THROUGH_DATE_RE =
  /\bthrough\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(20\d\d)\b/iu;
const POSITIONS_RE = /\(\s*(\d+)\s+positions?\s*\)/iu;
const DISTRICT_SEAT_RE = /\(\s*(District\s+\d+[A-Za-z]?)\s*\)/iu;
const VACANCY_LINE_RE = /\bvacanc(?:y|ies)\b|\bvacant\b|\bno\s+candidate\b/iu;
const VACANCY_COUNT_RE = /\(\s*(\d+)\s*\)/u;
const TWO_YEAR_RE = /(?:\s*[–—-]\s*|\(\s*)(?:two|2)[\s-]*year\s+term\)?/iu;
const SIX_YEAR_RE = /\(\s*(?:\d+\s+seat\s*\/\s*)?(?:six|6)[\s-]*year\s+term\s*\)/iu;
const WRITE_IN_RE = /\(\s*write[\s-]*in\s*\)/giu;
const SHORT_DATE_RE =
  /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2}),\s*(20\d\d)\b/iu;
const FOOTER_OR_BOILERPLATE_RE =
  /\b(?:leadership\s*\|\s*service|schools\.pima\.gov|200\s+north\s+stone|contact\s+info)\b/iu;
const ADDRESS_OR_PHONE_RE =
  /^(?:\(\d{3}\)\s*\d{3}-\d{4}|P\.?\s*O\.?\s*Box\b|HCR\s+\d|\d{1,6}\s+[NSEW]\.?\s|\d{1,6}\s+[A-Z][a-z]+.*(?:Rd|St|Ave|Blvd|Dr|Highway|Hwy|Loop|Way)\b|[A-Za-z .]+,\s*AZ\s+\d{5})/iu;
const FOOTNOTE_LINE_RE = /^\s*(\d+)\.\s+(.+)$/u;
const UPDATED_MONTH_RE =
  /updated[_ -]*(january|february|march|april|may|june|july|august|september|october|november|december)[_ -]*(20\d\d)/iu;

export type PimaCanceledParseResult =
  | {
      readonly kind: 'ok';
      readonly electionDate: string;
      readonly termStart: string;
      /** Seated rows (only populated when `day >= termStart`; empty before Jan 1, 2027). */
      readonly seated: readonly DirectoryRow[];
      /** Incoming winners (only populated when `day < termStart`; never seated early). */
      readonly incoming: readonly DirectoryRow[];
      readonly unopposedWinners: readonly UnopposedWinnerRecord[];
      readonly vacancies: readonly VacancySignal[];
      readonly droppedContact: number;
      readonly unreadLines: readonly string[];
    }
  | { readonly kind: 'format'; readonly directory: string; readonly url: string };

export type PimaTermsParseResult =
  | {
      readonly kind: 'ok';
      readonly rows: readonly DirectoryRow[];
      readonly expiredDropped: number;
      readonly vacantSkipped: number;
      readonly droppedContact: number;
      readonly unreadLines: readonly string[];
    }
  | { readonly kind: 'format'; readonly directory: string; readonly url: string };

export type PimaSchoolBoardsRead = {
  readonly directoryRead: DirectoryRead;
  /** Incoming winners whose term starts on or after 2027-01-01 when read before that date. */
  readonly incoming: readonly DirectoryRow[];
  readonly unopposedWinners: readonly UnopposedWinnerRecord[];
  readonly vacancies: readonly VacancySignal[];
  readonly expiredDropped: number;
};

function parseMonthDayYear(monthRaw: string, dayRaw: string, yearRaw: string): string | null {
  const month = MONTHS[monthRaw.toLowerCase().replace(/\.$/u, '')];
  if (!month) return null;
  const dayNum = Number(dayRaw);
  if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) return null;
  return `${yearRaw}-${month}-${String(dayNum).padStart(2, '0')}`;
}

function unitForDistrict(rawDistrict: string): {
  readonly unit: DirectoryUnit;
  readonly seat: string | null;
  readonly isCollege: boolean;
} {
  let seat: string | null = null;
  const seatMatch = DISTRICT_SEAT_RE.exec(rawDistrict);
  if (seatMatch?.[1]) {
    seat = words(seatMatch[1]);
  }
  const cleaned = words(rawDistrict.replace(DISTRICT_SEAT_RE, ''));
  const isCollege = /\bcommunity\s+college\b/iu.test(cleaned);
  return {
    unit: {
      state: 'AZ',
      name: cleaned,
      kind: isCollege ? 'special_district' : 'school_district',
      county: 'Pima',
    },
    seat,
    isCollege,
  };
}

function addYearsDec31(termStart: string, years: number): string {
  const startYear = Number(termStart.slice(0, 4));
  return `${String(startYear + years - 1)}-12-31`;
}

/**
 * Parses Pima County School Superintendent's cancelled uncontested elections HTML page.
 * Candidates appointed as if elected under A.R.S. § 15-424 / § 15-1442 take office on January 1
 * following the November general election (`2027-01-01` for the November 3, 2026 election).
 * Before `termStart`, winners are returned strictly in `incoming` and `unopposedWinners` and
 * NEVER in `seated`.
 */
export function parsePimaCanceledElections(
  html: string,
  day: string,
  sourceUrl: string = PIMA_CANCELED_ELECTIONS_URL,
): PimaCanceledParseResult {
  const directory = AZ_PIMA_SCHOOLS.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!ISO_DATE_RE.test(day)) return invalid;

  const $ = load(html);
  const root = $('div.cms').first().length > 0 ? $('div.cms').first() : $('body');
  const fullText = words(root.text());
  if (!/canceled\s+elections/iu.test(fullText) && !/election\s+cancellations/iu.test(fullText)) {
    return invalid;
  }

  // Extract election date (e.g. "November 3, 2026") and default term end ("December 31, 2030").
  const elecMatch = ELECTION_DATE_RE.exec(fullText);
  const electionDate =
    elecMatch?.[1] && elecMatch[2] && elecMatch[3]
      ? parseMonthDayYear(elecMatch[1], elecMatch[2], elecMatch[3])
      : null;
  if (electionDate === null) return invalid;

  const electionYear = Number(electionDate.slice(0, 4));
  // A.R.S. § 15-424(B) and § 15-1442: new governing board terms begin January 1 after the November election.
  const termStart = `${String(electionYear + 1)}-01-01`;

  const throughMatch = THROUGH_DATE_RE.exec(fullText);
  const defaultTermEnd =
    throughMatch?.[1] && throughMatch[2] && throughMatch[3]
      ? (parseMonthDayYear(throughMatch[1], throughMatch[2], throughMatch[3]) ??
        addYearsDec31(termStart, 4))
      : addYearsDec31(termStart, 4);
  const defaultTermYears = Math.max(
    1,
    Number(defaultTermEnd.slice(0, 4)) - Number(termStart.slice(0, 4)) + 1,
  );

  const candidates: DirectoryRow[] = [];
  const unopposedWinners: UnopposedWinnerRecord[] = [];
  const vacancies: VacancySignal[] = [];
  const unreadLines: string[] = [];

  type CurrentSection = {
    readonly rawDistrict: string;
    readonly unit: DirectoryUnit;
    readonly seat: string | null;
    readonly isCollege: boolean;
    readonly magnitude: number;
  };
  let current: CurrentSection | null = null;

  for (const child of root.children().toArray()) {
    const tag = 'name' in child ? child.name.toLowerCase() : '';
    if (tag === 'p') {
      const strong = $(child).find('strong').first();
      if (strong.length > 0) {
        const strongText = words(strong.text());
        const posMatch = POSITIONS_RE.exec(strongText);
        if (posMatch?.[1]) {
          const magnitude = Number(posMatch[1]);
          const districtLabel = words(strongText.replace(POSITIONS_RE, ''));
          if (districtLabel && magnitude >= 1) {
            const parsedUnit = unitForDistrict(districtLabel);
            current = {
              rawDistrict: districtLabel,
              ...parsedUnit,
              magnitude,
            };
          }
          continue;
        }
      }

      if (current !== null) {
        const pText = words($(child).text());
        if (pText && VACANCY_LINE_RE.test(pText)) {
          const countMatch = VACANCY_COUNT_RE.exec(pText);
          const unfilled = countMatch?.[1] ? Number(countMatch[1]) : current.magnitude;
          vacancies.push({
            state: 'AZ',
            jurisdiction: current.unit.name,
            officeTitle: current.isCollege
              ? 'Community College Governing Board Member'
              : 'School District Governing Board Member',
            seat: current.seat,
            electionDate,
            magnitude: current.magnitude,
            qualifiedCount: 0,
            unfilledSeats: Math.max(1, unfilled),
            reason: 'no_qualified_candidates',
            sourceFormat: 'az-cancellation',
            sourceUrl,
          });
        }
      }
      continue;
    }

    if (tag === 'ul' && current !== null) {
      const section = current;
      const items = $(child).find('li').toArray();
      for (const li of items) {
        const rawItem = words($(li).text());
        if (!rawItem) continue;
        if (VACANCY_LINE_RE.test(rawItem)) {
          vacancies.push({
            state: 'AZ',
            jurisdiction: section.unit.name,
            officeTitle: section.isCollege
              ? 'Community College Governing Board Member'
              : 'School District Governing Board Member',
            seat: section.seat,
            electionDate,
            magnitude: section.magnitude,
            qualifiedCount: 0,
            unfilledSeats: 1,
            reason: 'no_qualified_candidates',
            sourceFormat: 'az-cancellation',
            sourceUrl,
          });
          continue;
        }

        const isWriteIn = WRITE_IN_RE.test(rawItem);
        WRITE_IN_RE.lastIndex = 0;

        let termYears = section.isCollege ? 6 : defaultTermYears;
        let termEnd = section.isCollege ? addYearsDec31(termStart, 6) : defaultTermEnd;
        let namePart = rawItem.replace(WRITE_IN_RE, '');
        if (TWO_YEAR_RE.test(namePart)) {
          termYears = 2;
          termEnd = addYearsDec31(termStart, 2);
          namePart = namePart.replace(TWO_YEAR_RE, '');
        } else if (SIX_YEAR_RE.test(namePart)) {
          termYears = 6;
          termEnd = addYearsDec31(termStart, 6);
          namePart = namePart.replace(SIX_YEAR_RE, '');
        }
        namePart = words(namePart)
          .replace(/[–—-]+$/u, '')
          .trim();

        const holder = holderName(namePart);
        if (holder === null || containsPii(holder.full)) {
          unreadLines.push(rawItem);
          continue;
        }

        const officeTitle = section.isCollege
          ? 'Community College Governing Board Member'
          : 'School District Governing Board Member';
        const bodyName = 'Governing Board';
        const statutoryBasis = section.isCollege ? 'A.R.S. § 15-1442' : 'A.R.S. § 15-424';
        const seatPart = section.seat ? ` (${section.seat})` : '';
        const writeInNote = isWriteIn ? ', write-in' : '';
        const quote = `${section.unit.name}${seatPart} — ${holder.full} (unopposed, ${String(termYears)}-year term ${termStart} to ${termEnd}${writeInNote})`;
        if (containsPii(quote)) {
          unreadLines.push(rawItem);
          continue;
        }

        candidates.push(
          directoryRow({
            directory,
            unit: section.unit,
            officeTitle,
            bodyName,
            seat: section.seat,
            holder,
            termStart,
            termEnd,
            termYears,
            selection: 'elected',
            electionMethod: 'unopposed',
            electionYears: [electionYear],
            sourceUrl,
            quote,
            readOn: day,
          }),
        );

        unopposedWinners.push({
          path: 'cancellation_notice',
          state: 'AZ',
          jurisdiction: section.unit.name,
          officeTitle,
          seat: section.seat,
          electionDate,
          candidateName: holder.full,
          holder,
          party: null,
          magnitude: section.magnitude,
          statusFlag: 'unopposed',
          sourceFormat: 'az-cancellation',
          statutoryBasis,
          sourceUrl,
          quote,
        });
      }
    }
  }

  if (candidates.length === 0 && vacancies.length === 0) return invalid;
  const { rows: cleaned, droppedContact } = cleanRows(candidates);
  const isActive = day >= termStart;

  return {
    kind: 'ok',
    electionDate,
    termStart,
    seated: isActive ? cleaned : [],
    incoming: isActive ? [] : cleaned,
    unopposedWinners,
    vacancies,
    droppedContact,
    unreadLines: withoutContact(unreadLines),
  };
}

/**
 * Extracts the newest Governing Board Members & Terms PDF URL from the Pima County terms page,
 * normalizing `http://` links to `https://`. Returns `null` when no matching PDF link exists.
 */
export function extractPimaTermsPdfUrl(
  html: string,
  pageUrl: string = PIMA_TERMS_PAGE_URL,
): string | null {
  const $ = load(html);
  const candidates: { readonly url: string; readonly endYear: number }[] = [];
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href')?.trim();
    if (!href || !/board_member_terms.*\.pdf/iu.test(href)) continue;
    let resolved: string;
    try {
      resolved = new URL(href, pageUrl).toString();
    } catch {
      continue;
    }
    const safe = officialUrl(resolved);
    if (!safe) continue;
    const years = [...safe.matchAll(/(20\d\d)/gu)].map((m) => Number(m[1]));
    const endYear = years.length > 0 ? Math.max(...years) : 0;
    candidates.push({ url: safe, endYear });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.endYear - a.endYear);
  return candidates[0]?.url ?? null;
}

function asOfFromPdfUrl(sourceUrl: string): string | null {
  const m = UPDATED_MONTH_RE.exec(sourceUrl);
  if (!m?.[1] || !m[2]) return null;
  const month = MONTHS[m[1].toLowerCase()];
  return month ? `${m[2]}-${month}` : null;
}

function lineText(line: PdfLine): string {
  return words(line.map((it) => it.str).join(' '));
}

function rangeText(line: PdfLine, minX: number, maxX: number): string {
  return words(
    line
      .filter((it) => it.x >= minX && it.x <= maxX)
      .map((it) => it.str)
      .join(' '),
  );
}

/**
 * Parses lines extracted from Pima County's Governing Board Members & Terms PDF.
 * - Drops all district street addresses, phone numbers, and footer contact info.
 * - Distinguishes `Appointed as if Elected` (`selection: 'elected'`, `electionMethod: 'unopposed'`)
 *   from vacancy `Appointed` seats (`selection: 'appointed'`).
 * - Applies footnote corrections when a vacancy appointee's seat is explicitly noted as going
 *   on the 2026 ballot (capping their effective term at `2026-12-31`).
 * - Drops any member whose effective `termEnd < day` so no Dec 31, 2026 term is emitted as
 *   current on or after January 1, 2027.
 */
export function parsePimaBoardTermsLines(
  pages: readonly (readonly PdfLine[])[],
  day: string,
  sourceUrl: string = PIMA_DEFAULT_TERMS_PDF_URL,
): PimaTermsParseResult {
  const directory = AZ_PIMA_SCHOOLS.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!ISO_DATE_RE.test(day) || pages.length === 0) return invalid;

  const asOf = asOfFromPdfUrl(sourceUrl);
  const candidates: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let expiredDropped = 0;
  let vacantSkipped = 0;
  let tablesFound = 0;

  for (const page of pages) {
    const headerIdx = page.findIndex((line) => {
      const text = lineText(line);
      return /Governing\s+Board\s+Member/iu.test(text) && /Term\s+Expires/iu.test(text);
    });
    if (headerIdx < 0) continue;
    tablesFound += 1;

    // District heading is the first non-boilerplate, non-address line above the table header.
    let districtHeading: string | null = null;
    for (let i = 0; i < headerIdx; i++) {
      const text = lineText(page[i] ?? []);
      if (!text || FOOTER_OR_BOILERPLATE_RE.test(text) || ADDRESS_OR_PHONE_RE.test(text)) continue;
      if (/\b(?:school\s+district|education\s+district|community\s+college)\b/iu.test(text)) {
        districtHeading = text;
        break;
      }
    }
    if (districtHeading === null) continue;
    const { unit, isCollege } = unitForDistrict(districtHeading);

    // Collect footnotes below the table so we catch 2025 vacancy appointees whose seats went on the 2026 ballot.
    const footnoteTexts: string[] = [];
    for (let i = headerIdx + 1; i < page.length; i++) {
      const text = lineText(page[i] ?? []);
      if (!text || FOOTER_OR_BOILERPLATE_RE.test(text)) continue;
      if (FOOTNOTE_LINE_RE.test(text)) {
        footnoteTexts.push(text);
      } else if (footnoteTexts.length > 0 && !SHORT_DATE_RE.test(text)) {
        const last = footnoteTexts.at(-1);
        if (last !== undefined) {
          footnoteTexts[footnoteTexts.length - 1] = `${last} ${text}`;
        }
      }
    }
    const ballot2026Notes = footnoteTexts.filter((note) =>
      /\bon\s+the\s+ballot\s+in\s+2026\b/iu.test(note),
    );

    // Scan member rows between headerIdx+1 and footnotes/footer.
    for (let i = headerIdx + 1; i < page.length; i++) {
      const line = page[i] ?? [];
      const text = lineText(line);
      if (!text || FOOTER_OR_BOILERPLATE_RE.test(text)) continue;
      if (FOOTNOTE_LINE_RE.test(text) || /^[•-]\s/u.test(text)) break;

      const dateText = rangeText(line, 330, 515);
      const dateMatch = SHORT_DATE_RE.exec(dateText);
      if (!dateMatch?.[1] || !dateMatch[2] || !dateMatch[3]) continue;

      const parsedTermEnd = parseMonthDayYear(dateMatch[1], dateMatch[2], dateMatch[3]);
      if (parsedTermEnd === null) continue;

      const leftText = rangeText(line, 0, 335);
      if (!leftText) continue;
      if (/^vacant$/iu.test(leftText)) {
        vacantSkipped += 1;
        continue;
      }

      let seat: string | null = null;
      const seatMatch = DISTRICT_SEAT_RE.exec(leftText);
      if (seatMatch?.[1]) {
        seat = words(seatMatch[1]);
      }
      const rawName = words(leftText.replace(DISTRICT_SEAT_RE, ''));
      const holder = holderName(rawName);
      if (holder === null) {
        unreadLines.push(leftText);
        continue;
      }

      const yearText = rangeText(line, 515, 625);
      const yearMatch = /\b(20\d\d)\b/u.exec(yearText);
      const electionYear = yearMatch?.[1] ? Number(yearMatch[1]) : null;

      // Election Type can wrap onto the line immediately above ("Appointed") and/or below ("as if Elected").
      const typeParts: string[] = [];
      const prevLine = page[i - 1];
      if (prevLine && i - 1 > headerIdx && !SHORT_DATE_RE.test(rangeText(prevLine, 330, 515))) {
        const prevType = rangeText(prevLine, 620, 900);
        if (prevType && /^appointed$/iu.test(prevType)) {
          typeParts.push(prevType);
        }
      }
      const sameType = rangeText(line, 620, 900);
      if (sameType) typeParts.push(sameType);
      const nextLine = page[i + 1];
      if (nextLine && !SHORT_DATE_RE.test(rangeText(nextLine, 330, 515))) {
        const nextType = rangeText(nextLine, 620, 900);
        if (nextType && /^as\s+if\s+elected$/iu.test(nextType)) {
          typeParts.push(nextType);
        }
      }
      const electionType = words(typeParts.join(' '));

      let selection: SelectionMethod | null = null;
      let electionMethod: string | null = null;
      if (/appointed\s+as\s+if\s+elected/iu.test(electionType)) {
        selection = 'elected';
        electionMethod = 'unopposed';
      } else if (/^elected$/iu.test(electionType)) {
        selection = 'elected';
      } else if (/^appointed$/iu.test(electionType)) {
        selection = 'appointed';
      }

      // If a vacancy appointee has a footnote placing their seat on the 2026 ballot,
      // their appointment ended 2026-12-31 rather than running through 2028-12-31.
      let effectiveTermEnd = parsedTermEnd;
      if (
        selection === 'appointed' &&
        ballot2026Notes.some((note) => note.toLowerCase().includes(holder.full.toLowerCase()))
      ) {
        effectiveTermEnd = '2026-12-31';
      }

      // Never emit expired terms (e.g., all 37 Dec. 31, 2026 terms on or after 2027-01-01).
      if (effectiveTermEnd < day) {
        expiredDropped += 1;
        continue;
      }

      const officeTitle = isCollege
        ? 'Community College Governing Board Member'
        : 'School District Governing Board Member';
      const seatPart = seat ? ` (${seat})` : '';
      const typeNote = electionType ? `, ${electionType}` : '';
      const quote = `${unit.name}${seatPart} — ${holder.full} (term expires ${effectiveTermEnd}${typeNote})`;

      candidates.push(
        directoryRow({
          directory,
          unit,
          officeTitle,
          bodyName: 'Governing Board',
          seat,
          holder,
          termEnd: effectiveTermEnd,
          termYears: isCollege ? 6 : 4,
          selection,
          electionMethod,
          electionYears: electionYear !== null ? [electionYear] : [],
          sourceUrl,
          quote,
          readOn: day,
          asOf,
        }),
      );
    }
  }

  if (tablesFound === 0) return invalid;
  const { rows, droppedContact } = cleanRows(candidates);
  return {
    kind: 'ok',
    rows,
    expiredDropped,
    vacantSkipped,
    droppedContact,
    unreadLines: withoutContact(unreadLines),
  };
}

/**
 * Combines Pima County's cancelled-election winners and active terms PDF rows into one
 * deduplicated `PimaSchoolBoardsRead`. Before `2027-01-01`, cancelled-election winners stay
 * strictly in `incoming` and `unopposedWinners` (never seated early in `directoryRead.rows`).
 */
export function combinePimaSchoolBoards(
  canceled: Extract<PimaCanceledParseResult, { kind: 'ok' }>,
  terms: Extract<PimaTermsParseResult, { kind: 'ok' }>,
): PimaSchoolBoardsRead {
  const directory = AZ_PIMA_SCHOOLS.key;
  const merged: DirectoryRow[] = [];
  const seenKey = new Set<string>();

  // Prefer newly active cancelled-election rows (2027-01-01 start) over older terms PDF rows
  // if the same holder appears in both for the same unit + seat.
  for (const row of [...canceled.seated, ...terms.rows]) {
    const key = [
      row.unit.name.toLowerCase(),
      (row.seat ?? '').toLowerCase(),
      (row.holder?.full ?? '').toLowerCase(),
    ].join('|');
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    merged.push(row);
  }

  const droppedContact = canceled.droppedContact + terms.droppedContact;
  const unreadLines = [...canceled.unreadLines, ...terms.unreadLines];
  const directoryRead: DirectoryRead = {
    kind: 'ok',
    directory,
    rows: merged,
    counts: countsOf(merged, 2, droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };

  return {
    directoryRead,
    incoming: canceled.incoming,
    unopposedWinners: canceled.unopposedWinners,
    vacancies: canceled.vacancies,
    expiredDropped: terms.expiredDropped,
  };
}

export type PimaReaderDeps = {
  readonly pdfPageLines?: (
    bytes: Uint8Array,
    yTolerance?: number,
  ) => Promise<readonly (readonly PdfLine[])[]>;
};

/**
 * Reads both Pima County School Superintendent pages transiently and returns combined sitting rows,
 * incoming Jan 1, 2027 winners, `UnopposedWinnerRecord` items, and explicit vacancies.
 */
export async function readPimaCanceledAndTerms(
  ctx: RunContext,
  deps: PimaReaderDeps = {},
): Promise<PimaSchoolBoardsRead> {
  const directory = AZ_PIMA_SCHOOLS.key;
  const canceledRes = await streamTransient(ctx, PIMA_CANCELED_ELECTIONS_URL, 'AZ', MAX_HTML_BYTES);
  if (canceledRes.kind !== 'ok') {
    return {
      directoryRead: readFailure(directory, canceledRes),
      incoming: [],
      unopposedWinners: [],
      vacancies: [],
      expiredDropped: 0,
    };
  }
  const canceledParsed = parsePimaCanceledElections(
    new TextDecoder().decode(canceledRes.bytes),
    ctx.today,
    PIMA_CANCELED_ELECTIONS_URL,
  );
  if (canceledParsed.kind !== 'ok') {
    return {
      directoryRead: canceledParsed,
      incoming: [],
      unopposedWinners: [],
      vacancies: [],
      expiredDropped: 0,
    };
  }

  const termsIndexRes = await streamTransient(ctx, PIMA_TERMS_PAGE_URL, 'AZ', MAX_HTML_BYTES);
  if (termsIndexRes.kind !== 'ok') {
    return {
      directoryRead: readFailure(directory, termsIndexRes),
      incoming: canceledParsed.incoming,
      unopposedWinners: canceledParsed.unopposedWinners,
      vacancies: canceledParsed.vacancies,
      expiredDropped: 0,
    };
  }
  const termsPdfUrl =
    extractPimaTermsPdfUrl(new TextDecoder().decode(termsIndexRes.bytes), PIMA_TERMS_PAGE_URL) ??
    PIMA_DEFAULT_TERMS_PDF_URL;

  const pdfRes = await streamTransient(ctx, termsPdfUrl, 'AZ', MAX_PDF_BYTES);
  if (pdfRes.kind !== 'ok') {
    return {
      directoryRead: readFailure(directory, pdfRes),
      incoming: canceledParsed.incoming,
      unopposedWinners: canceledParsed.unopposedWinners,
      vacancies: canceledParsed.vacancies,
      expiredDropped: 0,
    };
  }
  if (!isPdfBytes(pdfRes.bytes)) {
    return {
      directoryRead: { kind: 'format', directory, url: termsPdfUrl },
      incoming: canceledParsed.incoming,
      unopposedWinners: canceledParsed.unopposedWinners,
      vacancies: canceledParsed.vacancies,
      expiredDropped: 0,
    };
  }

  const extractLines = deps.pdfPageLines ?? pdfPageLines;
  const pages = await extractLines(pdfRes.bytes, 2);
  const termsParsed = parsePimaBoardTermsLines(pages, ctx.today, termsPdfUrl);
  if (termsParsed.kind !== 'ok') {
    return {
      directoryRead: termsParsed,
      incoming: canceledParsed.incoming,
      unopposedWinners: canceledParsed.unopposedWinners,
      vacancies: canceledParsed.vacancies,
      expiredDropped: 0,
    };
  }

  return combinePimaSchoolBoards(canceledParsed, termsParsed);
}

/** Standard `DirectoryRead` entrypoint ready for wiring into `readers/az.ts`. */
export async function readPimaSchoolBoards(
  ctx: RunContext,
  deps: PimaReaderDeps = {},
): Promise<DirectoryRead> {
  return (await readPimaCanceledAndTerms(ctx, deps)).directoryRead;
}
