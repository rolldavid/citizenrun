// Coordinate-aware reader for Pennsylvania county "Offices by Place" primary election notices
// (Form P3, first published by Lycoming County for the May 18, 2027 Municipal Primary) and
// statutory PA county notice alarm evaluator (offices due Feb 17 -> alarm Feb 18; candidate names
// due after Mar 9 close -> alarm Mar 25).
//
// Keeps ballot seat counts strictly separate from full governing-body seat counts, applies the
// introductory borough and township rule sentences across every municipality in the county, reads
// two- and three-column municipality listings by X-coordinate, and drops all non-office pages
// (polling places, contact lines, and return-board signature blocks) without retaining any PII.
import { IsoDateSchema } from '@citizenrun/shared';
import type { RunContext } from '../lib/runner.ts';
import { isPdfBytes, streamTransient } from './state-local-rosters/batch23-shared.ts';
import type { PdfItem } from './state-local-rosters/batch23-shared.ts';
import { words } from './state-local-rosters/types.ts';
import { pdfItems } from './state-local-rosters/va.ts';

export const LYCOMING_2027_NOTICE_URL =
  'https://lycomingcountypa.gov/Documents/Government/Departments/Voter%20Services/2027MPUOCAVA.pdf';
export const LYCOMING_2027_PRIMARY_DATE = '2027-05-18';
export const LYCOMING_2027_GENERAL_DATE = '2027-11-02';
export const PA_2027_OFFICES_ALARM_DATE = '2027-02-18';
export const PA_2027_NAMES_ALARM_DATE = '2027-03-25';

const MAX_NOTICE_PDF_BYTES = 12_000_000;

/** All 42 townships of Lycoming County, PA (Census 2026 Government Units Listing). */
export const LYCOMING_TOWNSHIPS: readonly string[] = [
  'Anthony',
  'Armstrong',
  'Bastress',
  'Brady',
  'Brown',
  'Cascade',
  'Clinton',
  'Cogan House',
  'Cummings',
  'Eldred',
  'Fairfield',
  'Franklin',
  'Gamble',
  'Hepburn',
  'Jackson',
  'Jordan',
  'Lewis',
  'Limestone',
  'Loyalsock',
  'Lycoming',
  'McHenry',
  'McIntyre',
  'McNett',
  'Mifflin',
  'Mill Creek',
  'Moreland',
  'Muncy',
  'Muncy Creek',
  'Nippenose',
  'Old Lycoming',
  'Penn',
  'Piatt',
  'Pine',
  'Plunketts Creek',
  'Porter',
  'Shrewsbury',
  'Susquehanna',
  'Upper Fairfield',
  'Washington',
  'Watson',
  'Wolf',
  'Woodward',
];

/** The 9 boroughs of Lycoming County and their ward counts (0 = at-large). */
export const LYCOMING_BOROUGH_WARDS: Readonly<Record<string, number>> = Object.freeze({
  Duboistown: 0,
  Hughesville: 2,
  'Jersey Shore': 4,
  Montgomery: 0,
  Montoursville: 3,
  Muncy: 0,
  'Picture Rocks': 0,
  Salladasburg: 0,
  'South Williamsport': 3,
});

export type PaNoticeOfficeScope =
  'judicial' | 'county' | 'city' | 'school_district' | 'borough' | 'township';

export type PaNoticeBallotOffice = {
  readonly county: string;
  readonly election_date: string;
  readonly scope: PaNoticeOfficeScope;
  readonly place: string;
  readonly office_title: string;
  readonly district_label: string | null;
  readonly ballot_seats: number;
  readonly term_years: number | null;
  readonly from_general_rule: boolean;
  readonly tax_collector_two_year_remainder: boolean;
};

export type PaLycomingNoticeSummary = {
  readonly county: 'Lycoming';
  readonly election_date: string;
  readonly source_url: string;
  readonly offices: readonly PaNoticeBallotOffice[];
  readonly total_ballot_seats: number;
  readonly local_ballot_seats: number;
  readonly tax_collector_ballot_seats: number;
  readonly tax_collector_two_year_seats: number;
};

export type PaLycomingNoticeRead =
  | ({ readonly kind: 'ok' } & PaLycomingNoticeSummary)
  | { readonly kind: 'fetch_error' | 'format'; readonly url: string; readonly detail: string };

type PositionedLine = {
  readonly y: number;
  readonly minX: number;
  readonly text: string;
};

const MONTH_INDEX: Readonly<Record<string, string>> = {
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

function groupItemsToLines(items: readonly PdfItem[], yTolerance = 3): PositionedLine[] {
  const valid = items
    .map((item) => ({ x: item.x, y: item.y, str: words(item.str) }))
    .filter((item) => item.str !== '' && (item.x > 0 || item.y > 0));
  valid.sort((a, b) => b.y - a.y || a.x - b.x);

  const lines: { y: number; items: { x: number; str: string }[] }[] = [];
  for (const item of valid) {
    const existing = lines.find((line) => Math.abs(line.y - item.y) <= yTolerance);
    if (existing !== undefined) {
      existing.items.push({ x: item.x, str: item.str });
    } else {
      lines.push({ y: item.y, items: [{ x: item.x, str: item.str }] });
    }
  }

  return lines.map((line) => {
    line.items.sort((a, b) => a.x - b.x);
    return {
      y: line.y,
      minX: line.items[0]?.x ?? 0,
      text: words(line.items.map((i) => i.str).join(' ')),
    };
  });
}

function splitColumns(
  items: readonly PdfItem[],
  boundaries: readonly number[],
  maxY: number,
): PositionedLine[][] {
  const bucketCount = boundaries.length + 1;
  const buckets: PdfItem[][] = Array.from({ length: bucketCount }, () => []);
  for (const item of items) {
    if (item.y >= maxY || (item.x === 0 && item.y === 0)) continue;
    let col = boundaries.length;
    for (let i = 0; i < boundaries.length; i += 1) {
      const bound = boundaries[i];
      if (bound !== undefined && item.x < bound) {
        col = i;
        break;
      }
    }
    buckets[col]?.push(item);
  }
  return buckets.map((bucket) => groupItemsToLines(bucket));
}

function parseElectionDate(allText: string): string {
  const m =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(20\d{2})\b/iu.exec(
      allText,
    );
  if (m?.[1] !== undefined && m[2] !== undefined && m[3] !== undefined) {
    const month = MONTH_INDEX[m[1].toLowerCase()];
    if (month !== undefined) {
      return `${m[3]}-${month}-${m[2].padStart(2, '0')}`;
    }
  }
  return LYCOMING_2027_PRIMARY_DATE;
}

function canonicalTownshipName(raw: string): string | null {
  const cleaned = words(raw.replace(/\s+(?:Twp\.?|Township)$/iu, ''));
  const lower = cleaned.toLowerCase();
  const match = LYCOMING_TOWNSHIPS.find((name) => name.toLowerCase() === lower);
  return match ?? null;
}

function canonicalBoroughName(raw: string): string | null {
  const cleaned = words(raw.replace(/\s+(?:Boro\.?|Borough)$/iu, ''));
  const lower = cleaned.toLowerCase();
  const match = Object.keys(LYCOMING_BOROUGH_WARDS).find((name) => name.toLowerCase() === lower);
  return match ?? null;
}

type ParsedOfficeSpec = {
  readonly seats: number;
  readonly officeTitle: string;
  readonly districtLabel: string | null;
  readonly termYears: number | null;
};

function parseOfficeLine(line: string): ParsedOfficeSpec | null {
  const text = words(line);
  if (text === '') return null;

  // Match lines like:
  //   "3 Council (At Large) – 4 year term"
  //   "1 Council (1st Ward) - 4 year term"
  //   "Tax Collector – 2 year term"
  //   "1 Auditor – 4 year term"
  //   "2 School Directors (4 year term)"
  const dashMatch =
    /^(?:(\d+)\s+)?(Council|Auditor|Auditors|Tax\s+Collector|Supervisor|Supervisors|Constable|Constables)(?:\s*\(([^)]+)\))?\s*[–—-]\s*(\d+)\s+year\s+terms?$/iu.exec(
      text,
    );
  if (dashMatch?.[2] !== undefined && dashMatch[4] !== undefined) {
    const seats = dashMatch[1] !== undefined ? Number.parseInt(dashMatch[1], 10) : 1;
    const termYears = Number.parseInt(dashMatch[4], 10);
    const officeTitle = normalizeOfficeTitle(dashMatch[2]);
    return {
      seats,
      officeTitle,
      districtLabel: dashMatch[3] !== undefined ? words(dashMatch[3]) : null,
      termYears,
    };
  }

  const parenTermMatch = /^(\d+)\s+(.+?)\s*\((\d+)\s+year\s+terms?\)$/iu.exec(text);
  if (
    parenTermMatch?.[1] !== undefined &&
    parenTermMatch[2] !== undefined &&
    parenTermMatch[3] !== undefined
  ) {
    return {
      seats: Number.parseInt(parenTermMatch[1], 10),
      officeTitle: normalizeOfficeTitle(parenTermMatch[2]),
      districtLabel: null,
      termYears: Number.parseInt(parenTermMatch[3], 10),
    };
  }

  return null;
}

function normalizeOfficeTitle(raw: string): string {
  const w = words(raw);
  const lower = w.toLowerCase();
  if (lower === 'auditors' || lower === 'auditor') return 'Auditor';
  if (lower === 'supervisors' || lower === 'supervisor') return 'Supervisor';
  if (lower === 'constables' || lower === 'constable') return 'Constable';
  if (lower === 'school directors' || lower === 'school director') return 'School Director';
  if (lower === 'tax collector') return 'Tax Collector';
  if (lower === 'council') return 'Council';
  return w;
}

function parseTopSections(
  lines: readonly PositionedLine[],
  electionDate: string,
): PaNoticeBallotOffice[] {
  const out: PaNoticeBallotOffice[] = [];
  let section: 'judicial' | 'county' | 'city' | null = null;
  for (const line of lines) {
    const t = line.text;
    if (/^Judicial Offices$/iu.test(t)) {
      section = 'judicial';
      continue;
    }
    if (/^County Offices$/iu.test(t)) {
      section = 'county';
      continue;
    }
    if (/^City of Williamsport Offices$/iu.test(t)) {
      section = 'city';
      continue;
    }
    if (section === null) continue;
    const m =
      /^(\d+)\s+(.+?)\s{1,}(All\s+\d+\s+precincts.*|All\s+\d+\s+wards.*|Magisterial\s+Districts.*|1\s+Constable\s+elected\s+per\s+ward.*)$/iu.exec(
        t,
      );
    if (m?.[1] !== undefined && m[2] !== undefined && m[3] !== undefined) {
      out.push({
        county: 'Lycoming',
        election_date: electionDate,
        scope: section,
        place: section === 'city' ? 'Williamsport city' : 'Lycoming County',
        office_title: normalizeOfficeTitle(m[2]),
        district_label: words(m[3]),
        ballot_seats: Number.parseInt(m[1], 10),
        term_years: null,
        from_general_rule: false,
        tax_collector_two_year_remainder: false,
      });
    }
  }
  return out;
}

function parseSchoolSection(
  lines: readonly PositionedLine[],
  electionDate: string,
): PaNoticeBallotOffice[] {
  const out: PaNoticeBallotOffice[] = [];
  let currentDistrict: string | null = null;
  for (const line of lines) {
    const t = line.text;
    if (/^School Director Offices$/iu.test(t)) continue;
    const spec = parseOfficeLine(t);
    if (spec !== null && currentDistrict !== null) {
      out.push({
        county: 'Lycoming',
        election_date: electionDate,
        scope: 'school_district',
        place: currentDistrict,
        office_title: spec.officeTitle,
        district_label: null,
        ballot_seats: spec.seats,
        term_years: spec.termYears,
        from_general_rule: false,
        tax_collector_two_year_remainder: false,
      });
      continue;
    }
    if (
      /(?:Region\s+\d+|\(At\s+Large\)|^Muncy\s*\([^)]+\))/iu.test(t) &&
      !/Townships|Borough;|and\s+additional/iu.test(t)
    ) {
      currentDistrict = t;
    }
  }
  return out;
}

function parseBoroughPage(page: readonly PdfItem[], electionDate: string): PaNoticeBallotOffice[] {
  const out: PaNoticeBallotOffice[] = [];
  const fullLines = groupItemsToLines(page);
  const introText = fullLines
    .filter((l) => l.y >= 660)
    .map((l) => l.text)
    .join(' ');
  const hasConstableRule =
    /at[-\s]?large\s+borough\s+will\s+nominate\s+candidates\s+for\s+one\s*\(1\)\s*Constable\s+6\s+year\s+term/iu.test(
      introText,
    );

  // Two-column layout below y=660: column 1 around x=72, column 2 around x=324.
  const columns = splitColumns(page, [300], 660);
  const seenBoroughs = new Set<string>();

  for (const colLines of columns) {
    let currentBorough: string | null = null;
    for (const line of colLines) {
      const boro = canonicalBoroughName(line.text);
      if (boro !== null) {
        currentBorough = boro;
        seenBoroughs.add(boro);
        continue;
      }
      if (currentBorough === null) continue;
      const spec = parseOfficeLine(line.text);
      if (spec === null) continue;
      out.push({
        county: 'Lycoming',
        election_date: electionDate,
        scope: 'borough',
        place: `${currentBorough} borough`,
        office_title: spec.officeTitle,
        district_label: spec.districtLabel,
        ballot_seats: spec.seats,
        term_years: spec.termYears,
        from_general_rule: false,
        tax_collector_two_year_remainder:
          spec.officeTitle === 'Tax Collector' && spec.termYears === 2,
      });
    }
  }

  if (hasConstableRule) {
    const boroughs =
      seenBoroughs.size > 0 ? [...seenBoroughs] : Object.keys(LYCOMING_BOROUGH_WARDS);
    for (const boro of boroughs) {
      const wards = LYCOMING_BOROUGH_WARDS[boro] ?? 0;
      const seats = wards > 0 ? wards : 1;
      out.push({
        county: 'Lycoming',
        election_date: electionDate,
        scope: 'borough',
        place: `${boro} borough`,
        office_title: 'Constable',
        district_label: wards > 0 ? `1 per ward (${String(wards)} wards)` : 'At Large',
        ballot_seats: seats,
        term_years: 6,
        from_general_rule: true,
        tax_collector_two_year_remainder: false,
      });
    }
  }

  return out;
}

function parseTownshipPage(page: readonly PdfItem[], electionDate: string): PaNoticeBallotOffice[] {
  const out: PaNoticeBallotOffice[] = [];
  const fullLines = groupItemsToLines(page);
  const introText = fullLines
    .filter((l) => l.y >= 660)
    .map((l) => l.text)
    .join(' ');

  const hasBaseRule =
    /one\s*\(1\)\s*Supervisor\s+6\s+year\s+term/iu.test(introText) &&
    /one\s*\(1\)\s*Auditor\s+6\s+year\s+term/iu.test(introText) &&
    /one\s*\(1\)\s*Constable\s+6\s+year\s+term/iu.test(introText);

  const twoSupervisorTownships = new Set<string>();
  const twoSupMatch =
    /([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+and\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+Townships\s+will\s+nominate\s+candidates\s+for\s+two\s*\(2\)\s*Supervisor\s+6\s+year\s+terms/iu.exec(
      introText,
    );
  if (twoSupMatch?.[1] !== undefined) {
    const a = canonicalTownshipName(twoSupMatch[1]);
    if (a !== null) twoSupervisorTownships.add(a);
  }
  if (twoSupMatch?.[2] !== undefined) {
    const b = canonicalTownshipName(twoSupMatch[2]);
    if (b !== null) twoSupervisorTownships.add(b);
  }

  if (hasBaseRule) {
    for (const twp of LYCOMING_TOWNSHIPS) {
      const supSeats = twoSupervisorTownships.has(twp) ? 2 : 1;
      out.push(
        {
          county: 'Lycoming',
          election_date: electionDate,
          scope: 'township',
          place: `${twp} township`,
          office_title: 'Supervisor',
          district_label: null,
          ballot_seats: supSeats,
          term_years: 6,
          from_general_rule: true,
          tax_collector_two_year_remainder: false,
        },
        {
          county: 'Lycoming',
          election_date: electionDate,
          scope: 'township',
          place: `${twp} township`,
          office_title: 'Auditor',
          district_label: null,
          ballot_seats: 1,
          term_years: 6,
          from_general_rule: true,
          tax_collector_two_year_remainder: false,
        },
        {
          county: 'Lycoming',
          election_date: electionDate,
          scope: 'township',
          place: `${twp} township`,
          office_title: 'Constable',
          district_label: null,
          ballot_seats: 1,
          term_years: 6,
          from_general_rule: true,
          tax_collector_two_year_remainder: false,
        },
      );
    }
  }

  // Three-column layout below y=660: col 1 ~ x=72, col 2 ~ x=240, col 3 ~ x=408.
  const columns = splitColumns(page, [220, 390], 660);
  for (const colLines of columns) {
    let currentTwp: string | null = null;
    for (const line of colLines) {
      const twp = canonicalTownshipName(line.text);
      if (twp !== null) {
        currentTwp = twp;
        continue;
      }
      if (currentTwp === null) continue;
      const spec = parseOfficeLine(line.text);
      if (spec === null) continue;
      out.push({
        county: 'Lycoming',
        election_date: electionDate,
        scope: 'township',
        place: `${currentTwp} township`,
        office_title: spec.officeTitle,
        district_label: spec.districtLabel,
        ballot_seats: spec.seats,
        term_years: spec.termYears,
        from_general_rule: false,
        tax_collector_two_year_remainder:
          spec.officeTitle === 'Tax Collector' && spec.termYears === 2,
      });
    }
  }

  return out;
}

/**
 * Pure coordinate-aware parser for Lycoming County's Form P3 UOCAVA/UMOVA "Offices by Place"
 * primary election notice PDF.
 */
export function parsePaLycomingOfficesNoticePages(
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string = LYCOMING_2027_NOTICE_URL,
): PaLycomingNoticeSummary {
  const allHeaderText = pages
    .slice(0, 2)
    .flatMap((page) => groupItemsToLines(page).map((l) => l.text))
    .join(' ');
  const electionDate = parseElectionDate(allHeaderText);

  const offices: PaNoticeBallotOffice[] = [];
  for (const page of pages) {
    const lines = groupItemsToLines(page);
    const pageText = lines.map((l) => l.text).join('\n');
    if (/^Judicial Offices$/imu.test(pageText) || /^County Offices$/imu.test(pageText)) {
      offices.push(...parseTopSections(lines, electionDate));
    } else if (
      /^School Director Offices$/imu.test(pageText) ||
      /Montoursville Area Region/iu.test(pageText)
    ) {
      offices.push(...parseSchoolSection(lines, electionDate));
    } else if (/^Borough Offices$/imu.test(pageText)) {
      offices.push(...parseBoroughPage(page, electionDate));
    } else if (/^Township Offices$/imu.test(pageText)) {
      offices.push(...parseTownshipPage(page, electionDate));
    }
  }

  const totalBallotSeats = offices.reduce((sum, o) => sum + o.ballot_seats, 0);
  const localBallotSeats = offices
    .filter((o) => o.scope !== 'judicial')
    .reduce((sum, o) => sum + o.ballot_seats, 0);
  const taxCollectorBallotSeats = offices
    .filter((o) => o.office_title === 'Tax Collector')
    .reduce((sum, o) => sum + o.ballot_seats, 0);
  const taxCollectorTwoYearSeats = offices
    .filter((o) => o.tax_collector_two_year_remainder)
    .reduce((sum, o) => sum + o.ballot_seats, 0);

  return {
    county: 'Lycoming',
    election_date: electionDate,
    source_url: sourceUrl,
    offices,
    total_ballot_seats: totalBallotSeats,
    local_ballot_seats: localBallotSeats,
    tax_collector_ballot_seats: taxCollectorBallotSeats,
    tax_collector_two_year_seats: taxCollectorTwoYearSeats,
  };
}

/** Fetches and parses Lycoming County's 2027 UOCAVA/UMOVA full-book notice PDF in memory. */
export async function readPaLycomingOfficesNotice(
  ctx: RunContext,
  url: string = LYCOMING_2027_NOTICE_URL,
): Promise<PaLycomingNoticeRead> {
  const fetched = await streamTransient(ctx, url, 'PA', MAX_NOTICE_PDF_BYTES);
  if (fetched.kind !== 'ok') {
    return { kind: 'fetch_error', url, detail: fetched.kind };
  }
  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', url: fetched.finalUrl, detail: 'response is not a PDF' };
  }
  const pages = await pdfItems(fetched.bytes);
  const summary = parsePaLycomingOfficesNoticePages(pages, fetched.finalUrl);
  if (summary.offices.length === 0) {
    return { kind: 'format', url: fetched.finalUrl, detail: 'no offices parsed from notice PDF' };
  }
  return { kind: 'ok', ...summary };
}

export type PaCountyWatchStatus = {
  readonly authority_key: string;
  readonly county: string;
  readonly has_offices_notice: boolean;
  readonly has_candidate_names: boolean;
};

export type PaCountyNoticeAlarm = {
  readonly authority_key: string;
  readonly county: string;
  readonly alarm_kind: 'missing_offices' | 'missing_names';
  readonly due_date: string;
};

/**
 * Evaluates Pennsylvania county notice and candidate-list alarms for the 2027 municipal primary:
 * - On or after 2027-02-18 (day after the statutory Feb 17 notice deadline): alarm for each
 *   county without a parsed 2027 offices notice.
 * - On or after 2027-03-25 (after the Mar 9 filing close and ballot-position posting): alarm for
 *   each county without parsed candidate names.
 */
export function evaluatePaCountyNoticeAlarms(input: {
  readonly today: string;
  readonly counties: readonly PaCountyWatchStatus[];
}): PaCountyNoticeAlarm[] {
  const today = IsoDateSchema.parse(input.today);
  const alarms: PaCountyNoticeAlarm[] = [];
  for (const county of input.counties) {
    if (today >= PA_2027_OFFICES_ALARM_DATE && !county.has_offices_notice) {
      alarms.push({
        authority_key: county.authority_key,
        county: county.county,
        alarm_kind: 'missing_offices',
        due_date: PA_2027_OFFICES_ALARM_DATE,
      });
    }
    if (today >= PA_2027_NAMES_ALARM_DATE && !county.has_candidate_names) {
      alarms.push({
        authority_key: county.authority_key,
        county: county.county,
        alarm_kind: 'missing_names',
        due_date: PA_2027_NAMES_ALARM_DATE,
      });
    }
  }
  return alarms;
}
