// Mohave County, Arizona school district governing board members from the Mohave County School
// Superintendent (`https://www.mohave.gov/departments/school-superintendent/documents/governing-board-members/`).
//
// Reads all 14 accordion tables (13 K-12 school districts plus Western Arizona Vocational
// Education (WAVE) #50). Explicitly ignores the `Official Email` column and any contact fields at
// parse time so personal or official contact details never enter rows or quotes.
//
// Drops vacant seats and any member whose term ends on or before 2026-12-31 (the class of 2022 and
// 2026-expiring open seats, including seats whose Term Expiration note says "open seat in the 2026
// election ...") or prior to `readOn`, so expired terms never load as current. Appointed members
// sitting on elected school board seats are kept with `selection: 'appointed'`, while both
// `Elected` and `Appointed as if Elected` (A.R.S. § 15-424(D)) map to `selection: 'elected'`.
import { load } from 'cheerio';
import { z } from 'zod';
import { isHtmlAtPdfUrl } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import { extractAzPdfLines } from './az-unopposed-boards.ts';
import type { AzPdfTextExtractor } from './az-unopposed-boards.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, SelectionMethod } from './types.ts';
import { containsPii, scrubPiiText } from './unopposed-winners.ts';

export const SOURCE_IDS = ['az-mohave-school-boards'] as const;

export const AZ_MOHAVE_SCHOOL_BOARDS_URL =
  'https://www.mohave.gov/departments/school-superintendent/documents/governing-board-members/';

export const AZ_MOHAVE_CANCELLATIONS_2026_URL =
  'https://www.mohave.gov/media/kpkjhqh3/2026-school-district-governing-board-election-cancellations-board-of-supervisors.pdf';

/** Class-of-2022 terms end on 2026-12-31 and must never load as current. */
export const AZ_MOHAVE_MIN_TERM_END = '2027-01-01';

export const AZ_MOHAVE_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AZ',
  name: 'Mohave County School Superintendent — Governing Board Members',
  publisher: 'Mohave County School Superintendent',
  url: AZ_MOHAVE_SCHOOL_BOARDS_URL,
  hosts: ['www.mohave.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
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
  ],
  notes:
    'Public county superintendent directory of Mohave County public school district and WAVE #50 governing boards. Drops email/contact columns at parse time, skips vacant seats, and excludes 2026-ending terms so only active post-2026 terms load.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 5_000_000;
const SNAPSHOT_KEY = 'state-local-rosters/az-mohave-school-boards/last-good.json';
const IsoDateSchema = z.iso.date();

const SnapshotSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  rows: z.array(z.custom<DirectoryRow>((val) => typeof val === 'object' && val !== null)),
});

const HONORIFIC_RE = /^(?:(?:The\s+)?Hon(?:orable)?\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|open|tbd|none|pending|superintendent)\b/iu;
const OPEN_SEAT_YEAR_RE = /\bopen\s+seat\s+in\s+the\s+(20\d\d)\s+election\b/iu;
const ORIGINAL_TERM_END_RE =
  /\b(?:original\s+\d+\s+year\s+term\s+that\s+)?ends?\s+in\s+(20\d\d)\b/iu;
const REMAINDER_YEARS_RE = /\bremaining\s+(\d)\s+years?\b/iu;
const YEAR_ONLY_RE = /^(20\d\d)$/u;

export type MohaveTermDetails = {
  /** Interim / open-seat term end (anchored on the next election year when an appointee fills an open seat). */
  readonly interimTermEnd: string | null;
  /** Original full-term end date when an unexpired remainder extends beyond `interimTermEnd`. */
  readonly originalTermEnd: string | null;
  /** Remainder duration in years (e.g. `2` for a 2-year remainder of a 4-year term). */
  readonly remainderYears: number | null;
  readonly isOpenInElection: boolean;
};

export type MohaveOutgoingObservation = {
  readonly unitName: string;
  readonly seat: string | null;
  readonly name: string | null;
  readonly isVacancy: boolean;
  readonly electionType: string | null;
  readonly selection: SelectionMethod | null;
  readonly termYears: number | null;
  readonly interimTermEnd: string;
  readonly originalTermEnd: string | null;
  readonly requiresRemainderContest: boolean;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes Mohave accordion headings into Census-matchable Arizona school district names. */
export function normalizeMohaveDistrictName(raw: string): string {
  const clean = words(raw);
  if (
    /^(?:Western\s+Arizona\s+Vocational\s+Education|WAVE(?:\s+District)?(?:\s*#?\s*50)?)\b/iu.test(
      clean,
    )
  ) {
    return 'Western Arizona Vocational Education District #50';
  }
  return clean;
}

/**
 * Parses Mohave's `Term Expiration` cell once, preserving both the interim/next-election end date
 * and any longer original term expiration (for example `"This open seat in the 2026 election to
 * fill remaining 2 years of original 4 year term that ends in 2028"` yields `interimTermEnd:
 * '2026-12-31'`, `originalTermEnd: '2028-12-31'`, `remainderYears: 2`).
 */
export function parseMohaveTermDetails(raw: string): MohaveTermDetails {
  const clean = words(raw);
  const openSeat = OPEN_SEAT_YEAR_RE.exec(clean);
  if (openSeat?.[1] !== undefined) {
    const interimTermEnd = `${openSeat[1]}-12-31`;
    const origMatch = ORIGINAL_TERM_END_RE.exec(clean);
    const originalTermEnd =
      origMatch?.[1] !== undefined && `${origMatch[1]}-12-31` > interimTermEnd
        ? `${origMatch[1]}-12-31`
        : null;
    const remMatch = REMAINDER_YEARS_RE.exec(clean);
    const remainderYears = remMatch?.[1] !== undefined ? Number(remMatch[1]) : null;
    return {
      interimTermEnd,
      originalTermEnd,
      remainderYears,
      isOpenInElection: true,
    };
  }
  const exactYear = YEAR_ONLY_RE.exec(clean);
  if (exactYear?.[1] !== undefined) {
    return {
      interimTermEnd: `${exactYear[1]}-12-31`,
      originalTermEnd: null,
      remainderYears: null,
      isOpenInElection: false,
    };
  }
  return {
    interimTermEnd: null,
    originalTermEnd: null,
    remainderYears: null,
    isOpenInElection: false,
  };
}

/**
 * Extracts the ISO `YYYY-12-31` term expiration date from Mohave's `Term Expiration` column.
 * Handles `"This open seat in the 2026 election ... ends in 2028"` by anchoring on the 2026
 * election year rather than the subsequent term's 2028 end year.
 */
export function parseMohaveTermEnd(raw: string): string | null {
  return parseMohaveTermDetails(raw).interimTermEnd;
}

function parseMohaveSelection(raw: string): SelectionMethod | null {
  const clean = words(raw).toLowerCase();
  if (clean === 'elected' || clean === 'appointed as if elected') return 'elected';
  if (clean === 'appointed') return 'appointed';
  return null;
}

function isActiveTermEnd(termEnd: string, readOn: string): boolean {
  return termEnd >= AZ_MOHAVE_MIN_TERM_END && termEnd >= readOn;
}

/**
 * Parses the Mohave County School Superintendent Governing Board Members page into active
 * `DirectoryRow` entries while preserving outgoing (2026-ending) observations, printed vacancies,
 * colspan-expanded expiration notes, and original-vs-interim term end dates.
 */
export function parseAzMohaveSchoolBoardsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly outgoing: readonly MohaveOutgoingObservation[];
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const tables = $('table').toArray();
  if (tables.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const outgoing: MohaveOutgoingObservation[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let recognizedTables = 0;

  for (const tbl of tables) {
    const accordionBody = $(tbl).closest('.info.repeatable-content');
    const rawHeading =
      accordionBody.length > 0
        ? words(accordionBody.prev().text())
        : words($(tbl).prev('h2, h3, h4, p, strong').text());
    if (rawHeading === '') continue;

    const trs = $(tbl).find('tr').toArray();
    if (trs.length < 2) continue;

    const headers = $(trs[0])
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());

    const nameIdx = headers.findIndex((h) => h === 'name');
    const electionTypeIdx = headers.findIndex((h) => h === 'election type');
    const termLengthIdx = headers.findIndex((h) => h === 'term length');
    const termExpIdx = headers.findIndex((h) => h === 'term expiration');
    const yearElectedIdx = headers.findIndex((h) => h === 'year elected');
    const seatIdx = headers.findIndex((h) => h === 'school district' || h === 'seat');

    if (nameIdx < 0 || termExpIdx < 0) continue;
    recognizedTables += 1;

    const unitName = normalizeMohaveDistrictName(rawHeading);

    for (const tr of trs.slice(1)) {
      // Expand colspan cells before column indexing so two-column expiration notes never shift
      // adjacent `Term Expiration` or `Year Elected` values.
      const cells: string[] = [];
      for (const cell of $(tr).find('td, th').toArray()) {
        const text = words($(cell).text());
        const rawSpan = Number($(cell).attr('colspan') ?? '1');
        const span = Number.isInteger(rawSpan) && rawSpan >= 1 && rawSpan <= 6 ? rawSpan : 1;
        for (let s = 0; s < span; s += 1) {
          cells.push(s === 0 ? text : '');
        }
      }
      const rawName = cells[nameIdx] ?? '';
      const rawTermExp = cells[termExpIdx] ?? '';
      const termDetails = parseMohaveTermDetails(rawTermExp);
      const termEnd = termDetails.interimTermEnd;
      const rawElectionType = electionTypeIdx >= 0 ? (cells[electionTypeIdx] ?? '') : '';
      const selection = parseMohaveSelection(rawElectionType);
      const rawTermLength = termLengthIdx >= 0 ? (cells[termLengthIdx] ?? '') : '';
      const parsedTermYears = /^[1-8]$/u.test(rawTermLength) ? Number(rawTermLength) : null;
      const rawSeat = seatIdx >= 0 ? (cells[seatIdx] ?? '') : '';
      const seat = rawSeat === '' ? null : rawSeat;

      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
        if (/\b(?:vacant|vacancy|open|unfilled)\b/iu.test(rawName) && termEnd !== null) {
          outgoing.push({
            unitName,
            seat,
            name: null,
            isVacancy: true,
            electionType: rawElectionType === '' ? null : rawElectionType,
            selection,
            termYears: parsedTermYears,
            interimTermEnd: termEnd,
            originalTermEnd: termDetails.originalTermEnd,
            requiresRemainderContest:
              termDetails.originalTermEnd !== null && termDetails.originalTermEnd > termEnd,
          });
        }
        continue;
      }

      if (termEnd === null) {
        unread.push(`${unitName} | missing_term_end:${rawName}`);
        continue;
      }

      const strippedName = words(rawName.replace(HONORIFIC_RE, ''));
      const holder = holderName(strippedName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(strippedName, holder)
      ) {
        unread.push(`${unitName} | invalid_name:${strippedName}`);
        continue;
      }

      if (!isActiveTermEnd(termEnd, source.readOn)) {
        outgoing.push({
          unitName,
          seat,
          name: holder.full,
          isVacancy: false,
          electionType: rawElectionType === '' ? null : rawElectionType,
          selection,
          termYears: parsedTermYears,
          interimTermEnd: termEnd,
          originalTermEnd: termDetails.originalTermEnd,
          requiresRemainderContest:
            termDetails.originalTermEnd !== null && termDetails.originalTermEnd > termEnd,
        });
        continue;
      }

      const rawYearElected = yearElectedIdx >= 0 ? (cells[yearElectedIdx] ?? '') : '';
      const yearElectedMatch = YEAR_ONLY_RE.exec(rawYearElected);
      const termStart =
        yearElectedMatch?.[1] !== undefined
          ? `${String(Number(yearElectedMatch[1]) + 1)}-01-01`
          : null;

      const dedupKey = `${unitName.toLowerCase()}|${(seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const quoteParts = [
        unitName,
        seat === null ? 'Governing Board' : `Governing Board (${seat})`,
        holder.full,
        ...(rawElectionType !== '' ? [rawElectionType] : []),
        `Term Expiration: ${termEnd.slice(0, 4)}`,
      ];

      rows.push(
        directoryRow({
          directory: AZ_MOHAVE_SCHOOL_BOARDS.key,
          unit: {
            state: 'AZ',
            name: unitName,
            kind: 'school_district',
            county: 'Mohave',
          },
          officeTitle: 'Governing Board Member',
          bodyName: 'Governing Board',
          seat,
          holder,
          termStart,
          termEnd,
          termYears: parsedTermYears,
          selection,
          sourceUrl: source.sourceUrl,
          quote: quoteParts.join(' | '),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (recognizedTables === 0) return null;

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${(a.seat ?? '').toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${(b.seat ?? '').toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, outgoing, unread };
}

// --- Mohave Appointment Register, Cancellation Notice (WAVE Heading Recovery) & Results ----------

export type MohaveAppointmentRegisterRow = {
  readonly district: string;
  readonly seat: string | null;
  readonly appointeeName: string | null;
  readonly isVacancy: boolean;
  readonly replacedName: string | null;
  readonly appointmentDate: string | null;
  readonly nextElectionYear: number | null;
  readonly interimTermEnd: string;
  readonly originalTermEnd: string;
  readonly requiresRemainderContest: boolean;
};

export type MohaveAppointmentReconciliation = {
  readonly row: MohaveAppointmentRegisterRow;
  readonly status: 'matched_appointee' | 'matched_vacancy' | 'held_conflict' | 'unmatched';
  readonly conflictReason: string | null;
};

function parseFlexibleAzDate(raw: string): string | null {
  const clean = words(raw);
  if (/^\d{4}-\d{2}-\d{2}$/u.test(clean)) return clean;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/u.exec(clean);
  if (us !== null) {
    const rawYear = Number(us[3]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    return `${String(year)}-${String(Number(us[1])).padStart(2, '0')}-${String(Number(us[2])).padStart(2, '0')}`;
  }
  const yearOnly = YEAR_ONLY_RE.exec(clean);
  if (yearOnly?.[1] !== undefined) return `${yearOnly[1]}-12-31`;
  return null;
}

/**
 * Parses Mohave County School Superintendent vacancy and appointment register HTML tables,
 * retaining appointee, predecessor, appointment date, interim term end, and original term end.
 */
export function parseAzMohaveAppointmentsHtml(
  html: string,
): readonly MohaveAppointmentRegisterRow[] {
  const $ = load(html);
  const out: MohaveAppointmentRegisterRow[] = [];

  for (const tbl of $('table').toArray()) {
    const trs = $(tbl).find('tr').toArray();
    if (trs.length < 2) continue;
    const headers = $(trs[0])
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());

    const districtIdx = headers.findIndex((h) => h.includes('district') || h.includes('school'));
    const appointeeIdx = headers.findIndex(
      (h) => h.includes('appointee') || h === 'name' || h.includes('appointed member'),
    );
    const replacedIdx = headers.findIndex(
      (h) => h.includes('replaced') || h.includes('former') || h.includes('vacated by'),
    );
    const apptDateIdx = headers.findIndex(
      (h) => h.includes('appointment date') || h === 'appointed',
    );
    const nextElecIdx = headers.findIndex((h) => h.includes('next election'));
    const interimEndIdx = headers.findIndex(
      (h) => h.includes('interim') || h.includes('appointment end') || h.includes('end of term'),
    );
    const origEndIdx = headers.findIndex((h) => h.includes('original'));
    const seatIdx = headers.findIndex((h) => h.includes('region') || h === 'seat');

    if (districtIdx < 0 || appointeeIdx < 0 || interimEndIdx < 0) continue;

    for (const tr of trs.slice(1)) {
      const cells = $(tr)
        .find('td, th')
        .toArray()
        .map((c) => words($(c).text()));
      const rawDistrict = cells[districtIdx] ?? '';
      if (rawDistrict === '') continue;
      const district = normalizeMohaveDistrictName(rawDistrict);
      const rawAppointee = cells[appointeeIdx] ?? '';
      const isVacancy = rawAppointee === '' || BLOCKED_NAME_RE.test(rawAppointee);
      const parsedAppointee = isVacancy
        ? null
        : holderName(words(rawAppointee.replace(HONORIFIC_RE, '')));
      const interimTermEnd = parseFlexibleAzDate(cells[interimEndIdx] ?? '');
      if (interimTermEnd === null) continue;
      const originalTermEnd =
        (origEndIdx >= 0 ? parseFlexibleAzDate(cells[origEndIdx] ?? '') : null) ?? interimTermEnd;
      const rawReplaced = replacedIdx >= 0 ? (cells[replacedIdx] ?? '') : '';
      const replacedParsed =
        rawReplaced === '' || BLOCKED_NAME_RE.test(rawReplaced)
          ? null
          : holderName(words(rawReplaced.replace(HONORIFIC_RE, '')));
      const nextYearRaw = nextElecIdx >= 0 ? (cells[nextElecIdx] ?? '') : '';
      const nextElectionYear = /^20\d\d$/u.test(nextYearRaw) ? Number(nextYearRaw) : null;
      const seatRaw = seatIdx >= 0 ? (cells[seatIdx] ?? '') : '';

      out.push({
        district,
        seat: seatRaw === '' ? null : seatRaw,
        appointeeName: parsedAppointee?.full ?? null,
        isVacancy,
        replacedName: replacedParsed?.full ?? null,
        appointmentDate: apptDateIdx >= 0 ? parseFlexibleAzDate(cells[apptDateIdx] ?? '') : null,
        nextElectionYear,
        interimTermEnd,
        originalTermEnd,
        requiresRemainderContest: originalTermEnd > interimTermEnd,
      });
    }
  }
  return out;
}

/**
 * Joins Mohave appointment register rows against outgoing/vacant roster observations by exact
 * district and normalized appointee identity. Holds collisions where the register places a
 * remainder period on a named appointee while the roster places that remainder period on a
 * separate vacant row (preventing silent succession or seat subtraction).
 */
export function reconcileMohaveAppointments(
  appointments: readonly MohaveAppointmentRegisterRow[],
  outgoing: readonly MohaveOutgoingObservation[],
): readonly MohaveAppointmentReconciliation[] {
  return appointments.map((row) => {
    const sameDistrict = outgoing.filter(
      (o) => o.unitName.toLowerCase() === row.district.toLowerCase(),
    );
    if (row.isVacancy || row.appointeeName === null) {
      const vac = sameDistrict.find(
        (o) =>
          o.isVacancy && (row.seat === null || o.seat?.toLowerCase() === row.seat.toLowerCase()),
      );
      return {
        row,
        status: vac !== undefined ? 'matched_vacancy' : 'unmatched',
        conflictReason: null,
      };
    }

    const nameMatches = sameDistrict.filter(
      (o) => o.name !== null && o.name.toLowerCase() === row.appointeeName?.toLowerCase(),
    );
    const matched = nameMatches[0];
    if (matched === undefined) {
      return { row, status: 'unmatched', conflictReason: null };
    }

    // Collision guard: register says this appointee holds a remainder term extending beyond
    // interimTermEnd, yet the matched roster row has no remainder while a separate vacant row in
    // the same body carries that remainder period.
    const separateVacantRemainder = sameDistrict.some(
      (o) =>
        o.isVacancy &&
        o.requiresRemainderContest &&
        o.originalTermEnd === row.originalTermEnd &&
        (!matched.requiresRemainderContest || matched.originalTermEnd !== row.originalTermEnd),
    );
    if (row.requiresRemainderContest && separateVacantRemainder) {
      return {
        row,
        status: 'held_conflict',
        conflictReason: 'remainder_period_assigned_to_separate_vacant_row',
      };
    }

    return { row, status: 'matched_appointee', conflictReason: null };
  });
}

/** Validated WAVE #50 constituent region aliases. Any unknown region label is sent to review. */
export const AZ_WAVE_KNOWN_REGIONS: Readonly<Record<string, string>> = Object.freeze({
  kingman: 'Kingman',
  'kingman unified': 'Kingman',
  'lake havasu': 'Lake Havasu',
  'lake havasu city': 'Lake Havasu',
  'colorado river': 'Colorado River',
  'colorado river union': 'Colorado River',
  parker: 'Parker',
  'bullhead city': 'Bullhead City',
  'mohave valley': 'Mohave Valley',
});

export type MohaveCancellationCandidate = {
  readonly contestKey: string;
  readonly district: string;
  readonly region: string | null;
  readonly durationYears: number;
  readonly name: string;
  readonly writeIn: boolean;
  readonly termStart: string;
  readonly termEnd: string;
  readonly status: 'pending_qualification' | 'effective';
};

export type MohaveNoFilerEvent = {
  readonly contestKey: string;
  readonly district: string;
  readonly region: string | null;
  readonly durationYears: number;
  readonly rawLine: string;
};

export type MohaveCancellationParseResult = {
  readonly valid: boolean;
  readonly candidates: readonly MohaveCancellationCandidate[];
  readonly noFilerEvents: readonly MohaveNoFilerEvent[];
  readonly held: readonly {
    readonly district: string | null;
    readonly reason: string;
    readonly line: string;
  }[];
  readonly unclassified: readonly string[];
};

// Anchored WAVE heading MUST be checked before any generic `School District` heading so WAVE
// entries never shift onto the preceding district (e.g. Valentine).
const AZ_WAVE_HEADING_RE =
  /^(?:Western\s+Arizona\s+Vocational\s+Education(?:\s*\(WAVE\))?(?:\s+District)?(?:\s*#?\s*50)?|WAVE\s*(?:District\s*)?#?\s*50)\b/iu;

const AZ_GENERIC_DISTRICT_HEADING_RE =
  /^([A-Z][A-Za-z0-9 .,'&/-]+?(?:Unified|Elementary|Union\s+High|High|Joint\s+Technical\s+Education)?\s*School\s+District(?:\s*#?\s*\d+)?)\s*$/iu;

const AZ_PAGE_OR_SECTION_BOUNDARY_RE =
  /^(?:page\s+\d+(?:\s+of\s+\d+)?|[-–—=_]{4,}|board\s+of\s+supervisors|special\s+districts?|fire\s+districts?|community\s+college\b|summary\s+of\s+cancellations)$/iu;

const AZ_TRAILING_REGION_RE = /\s*(?:[,|]\s*|\s+)Region\s*[-–—:]\s*([A-Za-z][A-Za-z .'-]+?)\s*$/iu;

const AZ_DURATION_RE =
  /\b([1-6])\s*[-–—]?\s*(?:Year|Yr\.?)\s*(?:(?:Unexpired|Partial|Remaining|Full)\s*)?Term\b/iu;

const AZ_NO_FILER_RE =
  /^(?:no\s+candidates?\s+filed|no\s+filers?|no\s+one\s+filed|unfilled\s*[-–—:]?\s*no\s+candidates?)\b/iu;

/**
 * Parses Mohave County Board of Supervisors school-board election cancellation notices.
 * - Matches `Western Arizona Vocational Education` / `WAVE #50` before generic district headings;
 * - Resets district state on page breaks and unknown section headers (preventing bleed to Valentine);
 * - Extracts trailing `Region - <Region>` separately from duration (`4 Year Term` / `2 Year Term`);
 * - Keeps contest keys distinct by `(district, region, durationYears)` (preserving Topock and
 *   Colorado River full + partial terms separately);
 * - Tracks write-ins as a filing attribute, emits individual no-filer events before aggregation,
 *   marks appointments `pending_qualification` prior to `termStart`, and rejects unclassified
 *   candidate-like duration lines.
 */
export function parseAzMohaveCancellationLines(
  lines: readonly string[],
  options: { readonly electionYear: number; readonly asOf: string },
): MohaveCancellationParseResult {
  const candidates: MohaveCancellationCandidate[] = [];
  const noFilerEvents: MohaveNoFilerEvent[] = [];
  const held: {
    readonly district: string | null;
    readonly reason: string;
    readonly line: string;
  }[] = [];
  const unclassified: string[] = [];
  const seenCandidateKeys = new Set<string>();

  const termStartYear = options.electionYear + 1;
  const termStart = `${String(termStartYear)}-01-01`;
  let currentDistrict: string | null = null;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    if (AZ_PAGE_OR_SECTION_BOUNDARY_RE.test(line)) {
      currentDistrict = null;
      continue;
    }

    // 1. Anchored WAVE heading FIRST.
    if (AZ_WAVE_HEADING_RE.test(line) && !AZ_DURATION_RE.test(line)) {
      currentDistrict = 'Western Arizona Vocational Education District #50';
      continue;
    }

    // 2. Generic district heading.
    const genericHeading = AZ_GENERIC_DISTRICT_HEADING_RE.exec(line);
    if (genericHeading?.[1] !== undefined && !AZ_DURATION_RE.test(line)) {
      currentDistrict = normalizeMohaveDistrictName(genericHeading[1]);
      continue;
    }

    // Must have an active district heading and a duration cell.
    const hasDuration = AZ_DURATION_RE.test(line);
    if (!hasDuration) continue;

    if (currentDistrict === null) {
      unclassified.push(line);
      continue;
    }

    // 3. Separate trailing Region cell BEFORE parsing duration.
    let working = line;
    let region: string | null = null;
    const regionMatch = AZ_TRAILING_REGION_RE.exec(working);
    if (regionMatch?.[1] !== undefined) {
      const rawRegion = words(regionMatch[1]);
      const canonical = AZ_WAVE_KNOWN_REGIONS[rawRegion.toLowerCase()];
      if (canonical === undefined) {
        held.push({ district: currentDistrict, reason: `unknown_region:${rawRegion}`, line });
        continue;
      }
      region = canonical;
      working = working
        .slice(0, regionMatch.index)
        .replace(/[-–—,|:\s]+$/u, '')
        .trim();
    }

    const durMatch = AZ_DURATION_RE.exec(working);
    if (durMatch?.[1] === undefined) {
      unclassified.push(line);
      continue;
    }
    const durationYears = Number(durMatch[1]);
    const head = working
      .slice(0, durMatch.index)
      .replace(/[-–—,|:\s]+$/u, '')
      .trim();

    const contestKey = [
      currentDistrict.toLowerCase().replace(/[^a-z0-9]+/gu, '-'),
      region !== null ? region.toLowerCase().replace(/[^a-z0-9]+/gu, '-') : 'at-large',
      `${String(durationYears)}yr`,
    ].join('|');

    // 4. Individual coded no-filer events before aggregation.
    if (AZ_NO_FILER_RE.test(head)) {
      noFilerEvents.push({
        contestKey,
        district: currentDistrict,
        region,
        durationYears,
        rawLine: line,
      });
      continue;
    }

    // 5. Qualifying write-in attribute.
    const writeIn =
      /\(\s*write-?in\s*\)|\bwrite-?in\b/iu.test(head) || /\bwrite-?in\b/iu.test(working);
    const cleanedName = words(
      head
        .replace(/\(\s*write-?in\s*\)/giu, ' ')
        .replace(/\b(?:qualifying\s+)?write-?in(?:\s+candidate)?\b/giu, ' ')
        .replace(HONORIFIC_RE, '')
        .replace(/[-–—,|:\s]+$/u, ''),
    );
    const parsedName = holderName(cleanedName);
    if (
      parsedName === null ||
      parsedName.first === null ||
      parsedName.last === null ||
      hasUnsafeComma(cleanedName, parsedName)
    ) {
      unclassified.push(line);
      continue;
    }

    const dedupeKey = `${contestKey}|${parsedName.full.toLowerCase()}`;
    if (seenCandidateKeys.has(dedupeKey)) continue;
    seenCandidateKeys.add(dedupeKey);

    candidates.push({
      contestKey,
      district: currentDistrict,
      region,
      durationYears,
      name: parsedName.full,
      writeIn,
      termStart,
      termEnd: `${String(termStartYear + durationYears - 1)}-12-31`,
      status: options.asOf < termStart ? 'pending_qualification' : 'effective',
    });
  }

  return {
    valid: unclassified.length === 0,
    candidates,
    noFilerEvents,
    held,
    unclassified,
  };
}

export type MohaveResultContest = {
  readonly contestKey: string;
  readonly district: string;
  readonly durationYears: number | null;
  readonly voteFor: number;
  readonly candidates: readonly { readonly name: string; readonly votes: number }[];
  readonly writeInTotal: number;
  readonly contestTotal: number;
  readonly status: 'verified' | 'held_arithmetic_mismatch' | 'held_cutoff_tie';
  readonly aboveCutoff: readonly string[];
};

/**
 * Parses Mohave County official summary school-board result blocks (`Vote For N`, named rows,
 * aggregate write-in row, and contest total), keeping full-term and 2-year partial-term races
 * (e.g. Topock 4-year vs 2-year) strictly separate and enforcing exact arithmetic verification.
 */
export function parseAzMohaveResultsLines(
  lines: readonly string[],
): readonly MohaveResultContest[] {
  const results: MohaveResultContest[] = [];
  type ActiveRace = {
    district: string;
    durationYears: number | null;
    voteFor: number;
    candidates: { name: string; votes: number }[];
    writeInTotal: number;
    contestTotal: number | null;
  };
  let active: ActiveRace | null = null;

  const flush = (race: ActiveRace): void => {
    if (race.contestTotal === null) return;
    const namedSum = race.candidates.reduce((sum, c) => sum + c.votes, 0);
    const ranked = [...race.candidates].sort(
      (a, b) => b.votes - a.votes || byteOrder(a.name, b.name),
    );
    const hasTie =
      ranked.length > race.voteFor &&
      ranked[race.voteFor - 1]?.votes === ranked[race.voteFor]?.votes;
    const status: MohaveResultContest['status'] =
      namedSum + race.writeInTotal !== race.contestTotal
        ? 'held_arithmetic_mismatch'
        : hasTie
          ? 'held_cutoff_tie'
          : 'verified';
    const contestKey = [
      race.district.toLowerCase().replace(/[^a-z0-9]+/gu, '-'),
      race.durationYears !== null ? `${String(race.durationYears)}yr` : 'unspecified',
    ].join('|');
    results.push({
      contestKey,
      district: race.district,
      durationYears: race.durationYears,
      voteFor: race.voteFor,
      candidates: ranked,
      writeInTotal: race.writeInTotal,
      contestTotal: race.contestTotal,
      status,
      aboveCutoff: status === 'verified' ? ranked.slice(0, race.voteFor).map((c) => c.name) : [],
    });
  };

  let pendingHeading: string | null = null;
  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    const vf = /^Vote\s+For\s+(\d{1,2})\b/iu.exec(line);
    if (vf?.[1] !== undefined && pendingHeading !== null) {
      if (active !== null) flush(active);
      const dur = AZ_DURATION_RE.exec(pendingHeading);
      const durationYears = dur?.[1] !== undefined ? Number(dur[1]) : null;
      const distName = words(
        pendingHeading
          .replace(AZ_DURATION_RE, '')
          .replace(/\bGoverning\s+Board(?:\s+Member)?\b/giu, '')
          .replace(/[-–—,|:\s]+$/u, ''),
      );
      active = {
        district: normalizeMohaveDistrictName(distName),
        durationYears,
        voteFor: Number(vf[1]),
        candidates: [],
        writeInTotal: 0,
        contestTotal: null,
      };
      pendingHeading = null;
      continue;
    }

    if (active !== null) {
      const totalRow = /^Total\s*[:\t ]+\s*([\d,]+)\b/iu.exec(line);
      if (totalRow?.[1] !== undefined) {
        active.contestTotal = Number(totalRow[1].replaceAll(',', ''));
        flush(active);
        active = null;
        continue;
      }
      const wiRow = /^Write-?In\s+Totals?\s*[:\t ]+\s*([\d,]+)\b/iu.exec(line);
      if (wiRow?.[1] !== undefined) {
        active.writeInTotal = Number(wiRow[1].replaceAll(',', ''));
        continue;
      }
      const candRow = /^([A-Za-z][A-Za-z .,'-]+?)\s+([\d,]+)(?:\s+\d+(?:\.\d+)?%)?$/u.exec(line);
      if (candRow?.[1] !== undefined && candRow[2] !== undefined) {
        active.candidates.push({
          name: words(candRow[1]),
          votes: Number(candRow[2].replaceAll(',', '')),
        });
        continue;
      }
    }

    if (/\b(?:School\s+District|Governing\s+Board|WAVE|Vocational\s+Education)\b/iu.test(line)) {
      pendingHeading = line;
    }
  }
  if (active !== null) flush(active);
  return results;
}

function filterActiveSnapshotRows(
  rows: readonly DirectoryRow[],
  today: string,
): readonly DirectoryRow[] {
  return rows.filter((row) => row.termEnd !== null && isActiveTermEnd(row.termEnd, today));
}

async function loadLastGoodRows(
  ctx: RunContext,
  explicit?: readonly DirectoryRow[],
): Promise<readonly DirectoryRow[] | null> {
  const raw =
    explicit !== undefined && explicit.length > 0
      ? explicit
      : await ctx.bucket
          .getJson(SNAPSHOT_KEY, SnapshotSchema)
          .then((saved) => (saved !== null && saved.rows.length > 0 ? saved.rows : null))
          .catch(() => null);
  if (raw === null) return null;
  const active = filterActiveSnapshotRows(raw, ctx.today);
  return active.length > 0 ? active : null;
}

async function saveLastGoodRows(ctx: RunContext, rows: readonly DirectoryRow[]): Promise<void> {
  if (rows.length === 0) return;
  try {
    await ctx.bucket.putJson(
      SNAPSHOT_KEY,
      { version: 1, savedAt: ctx.now.toISOString(), rows: [...rows] },
      SnapshotSchema,
    );
  } catch {
    // Non-fatal: snapshot persistence should never fail an otherwise valid read.
  }
}

function preservedRead(
  directory: string,
  previousRows: readonly DirectoryRow[],
  failedUrl: string,
): DirectoryRead {
  const clean = cleanRows(previousRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 0, clean.droppedContact, 0),
    refused: [],
    failed: [failedUrl],
    unreadLines: [],
  };
}

const MOHAVE_CANCEL_DISTRICT_RE =
  /^(?<dist>.+?(?:\b(?:Elementary|Unified|Union\s+High|School)\s+(?:School\s+)?District|\bWestern\s+Arizona\s+Vocational\s+Education|\bWAVE|\bColorado\s+River\s+Union\s+High))(?:\s*(?:#|No\.?)\s*\d{1,3})?\s*:?$/iu;

const MOHAVE_NON_PERSON_RE =
  /\b(?:District|Schools?|Elementary|Unified|Union\s+High|Vocational|Education|Board\s+of\s+Supervisors|Colorado\s+River|Cancellation|Revised|Election|Superintendent|County|Mohave\s+Valley|Kingman|Lake\s+Havasu|Bullhead\s+City|Peach\s+Springs|Littlefield|Hackberry|Owens-Whitney|Valentine|Yucca)\b/iu;

/**
 * Parses Mohave County's 2026 School District Governing Board Election Cancellations PDF text
 * (`district with #`, followed by `Name [\t] 4 Year Term` / `2 Year Term`, optional trailing
 * `write in`, and open/no-candidate seats). Rejects district names as persons, strips PII, and
 * records open seats without inventing holders.
 */
export function parseAzMohaveCancellationsPdfText(
  rawText: string,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly electionYear?: number },
): {
  readonly rows: readonly DirectoryRow[];
  readonly openSeats: number;
  readonly unread: readonly string[];
} {
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { rows: [], openSeats: 0, unread: [] };
  }
  const electionYear = source.electionYear ?? 2026;
  const { text: scrubbed } = scrubPiiText(rawText);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let openSeats = 0;
  let currentUnit: string | null = null;

  for (const rawLine of scrubbed.split(/\r?\n/u)) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;
    const flat = words(trimmed);
    if (
      /^===\s*PAGE\b/iu.test(flat) ||
      /^(?:MOHAVE\s+COUNTY|2026\s+SCHOOL\s+DISTRICT|BOARD\s+OF\s+SUPERVISORS|REVISED|CANDIDATE\s+NAME|TERM\s+LENGTH|ELECTION\s+CANCELLATIONS)/iu.test(
        flat,
      )
    ) {
      continue;
    }

    const dMatch = MOHAVE_CANCEL_DISTRICT_RE.exec(flat);
    if (dMatch?.groups?.['dist'] !== undefined && !/\b[24]\s*[-\s]?\s*year\s+term\b/iu.test(flat)) {
      currentUnit = normalizeMohaveDistrictName(
        dMatch.groups['dist'].replace(/\s*(?:#|No\.?)\s*\d{1,3}\s*$/iu, ''),
      );
      continue;
    }

    if (currentUnit === null) continue;

    // Count open seats where no candidate filed without ever inventing a holder.
    const noCandMatch =
      /(?:no\s+(?:candidates?|filings?|filers?)|vacant|vacancy|unfilled|open\s+seat)/iu.exec(flat);
    if (noCandMatch !== null) {
      const nMatch = /\b(\d{1,2})\s*(?:seats?|positions?|open)\b/iu.exec(flat);
      openSeats += nMatch?.[1] !== undefined ? Number(nMatch[1]) : 1;
      continue;
    }

    // Candidate line: `Name [\t or spaces] [write in] [4 Year Term | 2 Year Term]`
    const termMatch = /(?:\t+|\s+)([24])\s*[-\s]?\s*(?:yr\.?|year)\s*term\s*$/iu.exec(trimmed);
    if (termMatch?.[1] === undefined) continue;

    const termYears = Number(termMatch[1]);
    const rawName = words(
      trimmed
        .slice(0, termMatch.index)
        .replace(/\s*[-–—(]?\s*\bwrite[\s-]*in\b\s*\)?\s*$/iu, '')
        .replace(HONORIFIC_RE, ''),
    );
    if (
      rawName === '' ||
      BLOCKED_NAME_RE.test(rawName) ||
      MOHAVE_NON_PERSON_RE.test(rawName) ||
      containsPii(rawName)
    ) {
      unread.push(`${currentUnit} | skipped_non_person`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${currentUnit} | invalid_name:${rawName}`);
      continue;
    }

    const termStart = `${String(electionYear + 1)}-01-01`;
    const termEnd = `${String(electionYear + termYears)}-12-31`;
    if (!isActiveTermEnd(termEnd, source.readOn)) continue;

    const dedupKey = `${currentUnit.toLowerCase()}||${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: AZ_MOHAVE_SCHOOL_BOARDS.key,
        unit: {
          state: 'AZ',
          name: currentUnit,
          kind: 'school_district',
          county: 'Mohave',
        },
        officeTitle: 'Governing Board Member',
        bodyName: 'Governing Board',
        seat: null,
        holder,
        termStart,
        termEnd,
        termYears,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${currentUnit} | Governing Board | ${holder.full} | Appointed as if elected (${String(termYears)}-year term through ${termEnd})`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, openSeats, unread };
}

/** Fetches and parses active Mohave County school district governing board members and 2026 cancellations. */
export async function readAzMohaveSchoolBoards(
  ctx: RunContext,
  options: {
    readonly previousRows?: readonly DirectoryRow[];
    readonly extractPdf?: AzPdfTextExtractor;
  } = {},
): Promise<DirectoryRead> {
  const directory = AZ_MOHAVE_SCHOOL_BOARDS.key;
  const page = await fetchBody(ctx, AZ_MOHAVE_SCHOOL_BOARDS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'AZ',
  });

  let pagesFetched = 0;
  const combinedRows: DirectoryRow[] = [];
  const seenKeys = new Set<string>();
  const unread: string[] = [];
  const failed: string[] = [];

  const pushUnique = (row: DirectoryRow): void => {
    const key = `${row.unit.name.toLowerCase()}|${(row.seat ?? '').toLowerCase()}|${row.holder?.full.toLowerCase() ?? ''}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    combinedRows.push(row);
  };

  if (page.kind === 'ok') {
    pagesFetched += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    const parsed = parseAzMohaveSchoolBoardsHtml(html, {
      sourceUrl: page.finalUrl,
      readOn: ctx.today,
    });
    if (parsed !== null) {
      for (const row of parsed.rows) pushUnique(row);
      unread.push(...parsed.unread);
    }
  }

  // Also fetch the 2026 Mohave school board cancellation PDF (gracefully optional if unavailable).
  const cancelPdf = await fetchBody(ctx, AZ_MOHAVE_CANCELLATIONS_2026_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'AZ',
  });
  if (
    cancelPdf.kind === 'ok' &&
    !isHtmlAtPdfUrl(cancelPdf.finalUrl, cancelPdf.contentType, cancelPdf.bytes, true)
  ) {
    pagesFetched += 1;
    try {
      const pdfText = await (options.extractPdf ?? extractAzPdfLines)(cancelPdf.bytes);
      const parsedCancel = parseAzMohaveCancellationsPdfText(pdfText, {
        sourceUrl: cancelPdf.finalUrl,
        readOn: ctx.today,
        electionYear: 2026,
      });
      for (const row of parsedCancel.rows) pushUnique(row);
      unread.push(...parsedCancel.unread);
    } catch {
      unread.push('mohave-2026-cancellations | pdf_extract_failed');
    }
  }

  if (combinedRows.length === 0) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, AZ_MOHAVE_SCHOOL_BOARDS_URL);
    if (page.kind !== 'ok') return readFailure(directory, page);
    return { kind: 'format', directory, url: page.finalUrl };
  }

  const cleaned = cleanRows(combinedRows);
  if (cleaned.rows.length === 0) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, AZ_MOHAVE_SCHOOL_BOARDS_URL);
    return { kind: 'format', directory, url: AZ_MOHAVE_SCHOOL_BOARDS_URL };
  }

  const sorted = [...cleaned.rows].sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${(a.seat ?? '').toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${(b.seat ?? '').toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );

  await saveLastGoodRows(ctx, sorted);
  return {
    kind: 'ok',
    directory,
    rows: sorted,
    counts: countsOf(sorted, pagesFetched, cleaned.droppedContact, unread.length),
    refused: [],
    failed,
    unreadLines: withoutContact(unread),
  };
}
