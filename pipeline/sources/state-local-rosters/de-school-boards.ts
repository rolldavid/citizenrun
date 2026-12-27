// Delaware sitting elected public school board members: combines the State of Delaware Open Data
// Portal (`data.delaware.gov`, dataset `gg3c-fpf3`, School Board Nominating Districts) with
// official Delaware Department of Elections School Board Election Certificates
// (`elections.delaware.gov/school/results.html`) and the School Board Election Office Schedule
// (`elections.delaware.gov/school/schedule.html`).
//
// Covers all 16 reorganized Delaware public school districts (97 statutory seats: 45 at-large
// seats across 9 five-member boards, 28 nominating-district seats across 4 seven-member boards,
// 14 seats across 2 hybrid boards with 4 nominating areas and 3 at-large seats, and 10 seats across
// Indian River's 5 two-member representative districts). Whenever certified election results are
// newer than the open-data `rowsUpdatedAt` date and the new term has commenced (July 1 under
// 14 Del. C. § 1052(d)), the official certificates take precedence over stale open-data rows, and
// single-member seats marked for an unexpired-term vacancy election (`YES*`) on the official
// schedule drop stale pre-vacancy incumbents. No geometry or contact fields are requested or
// retained.
import * as cheerio from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['de-school-boards', 'de-school-schedule'] as const;

export const DE_SCHOOL_BOARDS_URL =
  'https://data.delaware.gov/resource/gg3c-fpf3.json?$select=objectid,name,nom_dist,district_board_member_1,district_board_member_2,at_large_board_member_1,at_large_board_member_2,at_large_board_member_3,at_large_board_member_4,at_large_board_member_5&$limit=500';
export const DE_SCHOOL_BOARDS_META_URL = 'https://data.delaware.gov/api/views/gg3c-fpf3.json';
export const DE_SCHOOL_RESULTS_INDEX_URL = 'https://elections.delaware.gov/school/results.html';
export const DE_SCHOOL_SCHEDULE_URL = 'https://elections.delaware.gov/school/schedule.html';
export const DE_SCHOOL_DISTRICT_COUNT = 16;
export const DE_SCHOOL_SEAT_COUNT = 97;

export const DE_SCHOOL_BOARDS: DirectorySource = {
  key: 'de-school-boards',
  state: 'DE',
  name: 'Delaware School Boards — Open Data Portal & Department of Elections Certificates',
  publisher: 'State of Delaware / Delaware Department of Elections',
  url: DE_SCHOOL_BOARDS_URL,
  hosts: ['data.delaware.gov', 'elections.delaware.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://delaware.gov/privacy-policy/',
    sentence:
      'Official State of Delaware Open Data Portal dataset and Delaware Department of Elections certified school board election results and office schedule with no restriction on automated reading or reuse.',
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'selection',
    'termStart',
    'termEnd',
    'electionMonth',
    'electionYears',
    'seatsByYear',
  ],
  notes:
    'Reconciles the Socrata open-data board roster (gg3c-fpf3) with official Delaware Department of Elections school board election certificates and the 97-seat office schedule. Newer certificates beat stale open-data entries after July 1 term commencement; carries zero contact fields.',
};

const MAX_BYTES = 2_000_000;
const PDF_MAX_BYTES = 5_000_000;

const RowSchema = z.object({
  objectid: z.string().optional(),
  name: z.string(),
  nom_dist: z.string().optional(),
  district_board_member_1: z.string().optional(),
  district_board_member_2: z.string().optional(),
  at_large_board_member_1: z.string().optional(),
  at_large_board_member_2: z.string().optional(),
  at_large_board_member_3: z.string().optional(),
  at_large_board_member_4: z.string().optional(),
  at_large_board_member_5: z.string().optional(),
});

const PayloadSchema = z.array(RowSchema);
const MetaSchema = z.object({
  rowsUpdatedAt: z.number().int().positive().optional(),
});
const IsoDateSchema = z.iso.date();

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Ms|Mrs|Rev|Hon)\.?\s+)+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|board|district)\b/iu;

const DISTRICT_SLUG_MAP: Readonly<Record<string, string>> = {
  appoquinimink: 'Appoquinimink School District',
  brandywine: 'Brandywine School District',
  caesarrodney: 'Caesar Rodney School District',
  capehenlopen: 'Cape Henlopen School District',
  capital: 'Capital School District',
  christina: 'Christina School District',
  colonial: 'Colonial School District',
  delmar: 'Delmar School District',
  indianriver: 'Indian River School District',
  lakeforest: 'Lake Forest School District',
  laurel: 'Laurel School District',
  milford: 'Milford School District',
  redclay: 'Red Clay Consolidated School District',
  redclayconsolidated: 'Red Clay Consolidated School District',
  seaford: 'Seaford School District',
  smyrna: 'Smyrna School District',
  woodbridge: 'Woodbridge School District',
};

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

const GIVEN_NAME_EQUIV: Readonly<Record<string, string>> = {
  bill: 'william',
  bob: 'robert',
  charlie: 'charles',
  chris: 'christopher',
  cindy: 'cynthia',
  dan: 'daniel',
  dave: 'david',
  jim: 'james',
  joe: 'joseph',
  johnathan: 'jonathan',
  matt: 'matthew',
  mike: 'michael',
  tim: 'timothy',
  tom: 'thomas',
  vic: 'victor',
};

export type DePdfItem = {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
};

export type DePdfPage = readonly DePdfItem[];

export type DeSchoolScheduleRow = {
  readonly county: string;
  readonly district: string;
  readonly seat: string;
  readonly electionYears: readonly number[];
  readonly shortTermYears: readonly number[];
};

export type DeSchoolSchedule = {
  readonly updatedOn: string | null;
  readonly rows: readonly DeSchoolScheduleRow[];
};

export type DeSchoolCertificateLink = {
  readonly district: string;
  readonly year: number;
  readonly url: string;
  readonly unopposed: boolean;
};

export type DeSchoolCertificateCandidate = {
  readonly name: string;
  readonly votes: number | null;
};

export type DeSchoolCertificateContest = {
  readonly district: string;
  readonly seat: string;
  readonly electionDate: string;
  readonly certifiedOn: string | null;
  readonly termEnd: string | null;
  readonly voteFor: number;
  readonly unopposed: boolean;
  readonly winners: readonly DeSchoolCertificateCandidate[];
  readonly defeated: readonly DeSchoolCertificateCandidate[];
  readonly sourceUrl: string;
};

export type DeSchoolMergeStats = {
  readonly certifiedWinnersApplied: number;
  readonly replacedIncumbents: number;
  readonly vacatedShortTermSeats: number;
  readonly priorCycleExpirationsDropped: number;
  readonly totalRows: number;
};

/** Maps a Delaware school district label or URL slug to its canonical Delaware unit name. */
export function canonicalDeSchoolDistrict(raw: string): string | null {
  const cleaned = words(raw).replace(/\*+$/gu, '').trim();
  if (cleaned === '') return null;
  const compact = cleaned
    .replace(/\bSchool District$/iu, '')
    .replace(/[^A-Za-z]/gu, '')
    .toLowerCase();
  const mapped = DISTRICT_SLUG_MAP[compact];
  if (mapped !== undefined) return mapped;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(cleaned)) return null;
  if (/\bSchool District$/iu.test(cleaned)) return cleaned;
  return `${cleaned} School District`;
}

function canonicalDeSeat(raw: string): string | null {
  const cleaned = words(raw).replace(/\*+$/gu, '').trim();
  if (/^at[-\s]*large$/iu.test(cleaned)) return 'At-Large';
  const letter = /^(?:nominating\s+)?district\s+["“]?([A-G])["”]?$/iu.exec(cleaned);
  if (letter?.[1] !== undefined) return `District ${letter[1].toUpperCase()}`;
  if (/^[A-G]$/iu.test(cleaned)) return `District ${cleaned.toUpperCase()}`;
  const num = /^(?:nominating\s+)?district\s+([1-5])$/iu.exec(cleaned);
  if (num?.[1] !== undefined) return `District ${num[1]}`;
  if (/^[1-5]$/u.test(cleaned)) return `District ${cleaned}`;
  return null;
}

function parseLongDate(raw: string): string | null {
  const match =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/iu.exec(
      raw,
    );
  const monthName = match?.[1];
  const dayStr = match?.[2];
  const year = match?.[3];
  if (monthName === undefined || dayStr === undefined || year === undefined) return null;
  const month = MONTHS[monthName.toLowerCase()];
  if (month === undefined) return null;
  const iso = `${year}-${month}-${dayStr.padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

function parseExecutedDate(raw: string): string | null {
  const match =
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+day\s+of\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+in\s+the\s+year\s+(\d{4})\b/iu.exec(
      raw,
    );
  const dayStr = match?.[1];
  const monthName = match?.[2];
  const year = match?.[3];
  if (dayStr === undefined || monthName === undefined || year === undefined) return null;
  const month = MONTHS[monthName.toLowerCase()];
  if (month === undefined) return null;
  const iso = `${year}-${month}-${dayStr.padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

/** Second Tuesday of May in `year` (14 Del. C. § 1072(c)). */
function deSchoolElectionDate(year: number): string {
  const may1Dow = new Date(Date.UTC(year, 4, 1)).getUTCDay();
  const firstTue = 1 + ((2 - may1Dow + 7) % 7);
  const secondTue = firstTue + 7;
  return `${String(year)}-05-${String(secondTue).padStart(2, '0')}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Extracts `rowsUpdatedAt` UTC ISO date (`YYYY-MM-DD`) from Socrata dataset view metadata JSON. */
export function parseDeSchoolBoardsMeta(rawJson: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  const validated = MetaSchema.safeParse(parsed);
  if (!validated.success || validated.data.rowsUpdatedAt === undefined) return null;
  const iso = new Date(validated.data.rowsUpdatedAt * 1000).toISOString().slice(0, 10);
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

/**
 * Parses the Delaware Open Data `gg3c-fpf3` JSON array into `DirectoryRow` entries.
 * Returns null if the JSON is malformed or covers fewer than `expectedDistricts` school districts.
 */
export function parseDeSchoolBoardsJson(
  rawJson: string,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly asOf?: string | null },
  expectedDistricts: number | null = DE_SCHOOL_DISTRICT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch {
    return null;
  }
  const validated = PayloadSchema.safeParse(parsedJson);
  if (!validated.success || validated.data.length === 0) return null;

  const districts = new Set<string>();
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  const emitMember = (districtName: string, seat: string, rawMember: string) => {
    const cleaned = words(rawMember).replace(HONORIFIC_RE, '').trim();
    if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) {
      unread.push(`${districtName} | ${seat} | ${rawMember}`);
      return;
    }
    const holder = holderName(cleaned);
    if (holder === null || hasUnsafeComma(cleaned, holder)) {
      unread.push(`${districtName} | ${seat} | ${rawMember}`);
      return;
    }
    const dedupeKey = `${districtName.toLowerCase()}|${seat.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: DE_SCHOOL_BOARDS.key,
        unit: { state: 'DE', name: districtName, kind: 'school_district', county: null },
        officeTitle: 'Board of Education',
        bodyName: 'Board of Education',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${districtName} | ${seat} | ${rawMember}`,
        readOn: source.readOn,
        asOf: source.asOf ?? null,
      }),
    );
  };

  for (const record of validated.data) {
    const districtName = canonicalDeSchoolDistrict(record.name);
    if (districtName === null) {
      unread.push(`invalid_district:${record.name}`);
      continue;
    }
    districts.add(districtName);

    const nomDist = words(record.nom_dist ?? '');
    const distSeat = nomDist !== '' ? `District ${nomDist}` : 'District';
    for (const member of [record.district_board_member_1, record.district_board_member_2]) {
      if (member !== undefined && words(member) !== '') {
        emitMember(districtName, distSeat, member);
      }
    }
    for (const member of [
      record.at_large_board_member_1,
      record.at_large_board_member_2,
      record.at_large_board_member_3,
      record.at_large_board_member_4,
      record.at_large_board_member_5,
    ]) {
      if (member !== undefined && words(member) !== '') {
        emitMember(districtName, 'At-Large', member);
      }
    }
  }

  if (expectedDistricts !== null && districts.size !== expectedDistricts) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/**
 * Parses the Delaware Department of Elections School Board Election Office Schedule HTML
 * (`https://elections.delaware.gov/school/schedule.html`). Each table row represents one statutory
 * school board seat (97 seats across 16 districts). Strips cross-county `**` markers from district
 * names while recording `YES*` short-term/unexpired-balance election years separately.
 */
export function parseDeSchoolScheduleHtml(
  html: string,
  expectedDistricts: number | null = DE_SCHOOL_DISTRICT_COUNT,
): DeSchoolSchedule | null {
  const $ = cheerio.load(html);
  const updatedMatch = /Updated:\s*([A-Za-z]+\s+\d{1,2},\s*\d{4})/iu.exec($('body').text());
  const updatedOn = updatedMatch?.[1] === undefined ? null : parseLongDate(updatedMatch[1]);

  const tables = $('table').toArray();
  for (const tbl of tables) {
    const trs = $(tbl).find('tr').toArray();
    if (trs.length < 2) continue;
    const headerCells = $(trs[0])
      .find('th,td')
      .map((_, el) => words($(el).text()))
      .get();
    if (
      headerCells.length < 4 ||
      !/county/iu.test(headerCells[0] ?? '') ||
      !/school\s+district/iu.test(headerCells[1] ?? '') ||
      !/nominating\s+district/iu.test(headerCells[2] ?? '')
    ) {
      continue;
    }
    const years = headerCells.slice(3).map((cell) => (/^\d{4}$/u.test(cell) ? Number(cell) : NaN));
    if (years.some((y) => !Number.isInteger(y))) continue;

    const rows: DeSchoolScheduleRow[] = [];
    const districts = new Set<string>();
    for (const tr of trs.slice(1)) {
      const cells = $(tr)
        .find('td,th')
        .map((_, el) => words($(el).text()))
        .get();
      if (cells.length < 4) continue;
      const county = cells[0] ?? '';
      const district = canonicalDeSchoolDistrict(cells[1] ?? '');
      const seat = canonicalDeSeat(cells[2] ?? '');
      if (district === null || seat === null) continue;
      const electionYears: number[] = [];
      const shortTermYears: number[] = [];
      for (let i = 0; i < years.length; i += 1) {
        const val = cells[3 + i] ?? '';
        const year = years[i];
        if (year !== undefined && /^YES\b/iu.test(val)) {
          electionYears.push(year);
          if (val.includes('*')) shortTermYears.push(year);
        }
      }
      if (electionYears.length === 0) continue;
      districts.add(district);
      rows.push({ county, district, seat, electionYears, shortTermYears });
    }
    if (expectedDistricts !== null && districts.size !== expectedDistricts) return null;
    if (rows.length === 0) return null;
    return { updatedOn, rows };
  }
  return null;
}

/**
 * Discovers all school board election certificate PDF links for `year` on
 * `https://elections.delaware.gov/school/results.html`, excluding referenda PDFs and preserving
 * double-slash paths such as Laurel's `/school//laurel/board/2026/...`.
 */
export function discoverDeSchoolCertificateLinks(
  html: string,
  year: number,
): readonly DeSchoolCertificateLink[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const links: DeSchoolCertificateLink[] = [];
  const pattern = new RegExp(`^/?school/+([a-z]+)/board/${String(year)}/([^/?#]+\\.pdf)$`, 'iu');

  for (const el of $('a[href]').toArray()) {
    const rawHref = ($(el).attr('href') ?? '').trim();
    if (rawHref === '' || /\/referenda\//iu.test(rawHref)) continue;
    let pathname = rawHref;
    if (/^https?:\/\//iu.test(rawHref)) {
      try {
        const parsed = new URL(rawHref);
        if (parsed.hostname.toLowerCase() !== 'elections.delaware.gov') continue;
        pathname = parsed.pathname;
      } catch {
        continue;
      }
    }
    const match = pattern.exec(pathname);
    if (match?.[1] === undefined || match[2] === undefined) continue;
    const district = canonicalDeSchoolDistrict(match[1]);
    if (district === null) continue;
    const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
    const url = `https://elections.delaware.gov${normalizedPath}`;
    if (seen.has(url)) continue;
    seen.add(url);
    links.push({
      district,
      year,
      url,
      unopposed: /nocontest/iu.test(match[2]),
    });
  }

  links.sort((a, b) => byteOrder(`${a.district}|${a.url}`, `${b.district}|${b.url}`));
  return links;
}

/** Extracts geometric text items per page from a certificate PDF using `unpdf`. */
export async function extractDePdfPages(bytes: Uint8Array): Promise<readonly DePdfPage[]> {
  const pdf = await getDocumentProxy(bytes.slice());
  const pages: DePdfPage[] = [];
  for (let p = 1; p <= pdf.numPages; p += 1) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const items: DePdfItem[] = [];
    for (const raw of content.items) {
      if (!('str' in raw)) continue;
      const str = words(raw.str);
      if (str === '') continue;
      const transform = raw.transform as readonly number[];
      items.push({
        str,
        x: Math.round(transform[4] ?? 0),
        y: Math.round(transform[5] ?? 0),
        w: Math.round(raw.width),
      });
    }
    pages.push(items);
  }
  return pages;
}

type VisualLine = {
  readonly y: number;
  readonly items: readonly DePdfItem[];
  readonly text: string;
};

function joinLineItems(items: readonly DePdfItem[]): string {
  const first = items[0];
  if (first === undefined) return '';
  let out = first.str;
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1];
    const curr = items[i];
    if (prev === undefined || curr === undefined) continue;
    const gap = curr.x - (prev.x + prev.w);
    // Adjacent glyphs split by PDF kerning (`J` + `ohn Skrobot`, `Four-` + `Year`) have <=1px gap.
    out += gap <= 1 && !/^\d/u.test(curr.str) ? curr.str : ` ${curr.str}`;
  }
  return words(out);
}

function groupVisualLines(items: readonly DePdfItem[], yTolerance = 3): readonly VisualLine[] {
  const sorted = [...items].sort((a, b) => (b.y !== a.y ? b.y - a.y : a.x - b.x));
  const groups: { y: number; items: DePdfItem[] }[] = [];
  for (const item of sorted) {
    const last = groups[groups.length - 1];
    if (last !== undefined && Math.abs(last.y - item.y) <= yTolerance) {
      last.items.push(item);
    } else {
      groups.push({ y: item.y, items: [item] });
    }
  }
  return groups.map((g) => {
    g.items.sort((a, b) => a.x - b.x);
    return {
      y: g.y,
      items: g.items,
      text: joinLineItems(g.items),
    };
  });
}

function detectDistrictFromLines(lines: readonly VisualLine[]): string | null {
  for (const line of lines) {
    const boardMatch = /^\d{4}\s+([A-Za-z .'-]+?)\s+School Board Election$/iu.exec(line.text);
    if (boardMatch?.[1] !== undefined) {
      const dist = canonicalDeSchoolDistrict(boardMatch[1]);
      if (dist !== null) return dist;
    }
    const distMatch = /^([A-Za-z .'-]+?)\s+School District$/iu.exec(line.text);
    if (distMatch?.[1] !== undefined) {
      const dist = canonicalDeSchoolDistrict(distMatch[1]);
      if (dist !== null) return dist;
    }
  }
  return null;
}

function detectElectionDate(lines: readonly VisualLine[], sourceUrl: string): string | null {
  for (const line of lines) {
    if (/Term Expires/iu.test(line.text) || /executed this/iu.test(line.text)) continue;
    const d = parseLongDate(line.text);
    if (d !== null) return d;
  }
  const yearMatch = /\/board\/(\d{4})\//u.exec(sourceUrl);
  if (yearMatch?.[1] !== undefined) return deSchoolElectionDate(Number(yearMatch[1]));
  return null;
}

function parseIntToken(raw: string): number | null {
  if (!/^\d{1,3}(?:,\d{3})*$/u.test(raw) && !/^\d+$/u.test(raw)) return null;
  const n = Number(raw.replace(/,/gu, ''));
  return Number.isSafeInteger(n) ? n : null;
}

function cleanCertificateCandidateName(raw: string): string {
  return words(raw)
    .replace(HONORIFIC_RE, '')
    .replace(/\s*-\s*$/u, '')
    .trim();
}

function parseUnopposedPage(
  lines: readonly VisualLine[],
  district: string,
  electionDate: string,
  sourceUrl: string,
): DeSchoolCertificateContest[] {
  const results: DeSchoolCertificateContest[] = [];
  const fullText = lines.map((l) => l.text).join('\n');
  const certifiedOn = parseExecutedDate(fullText);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]?.text ?? '';

    // 2021 unopposed format: `District “C” : Term expires June 30, 2026` / `Name - Declared elected...`
    const legacyMatch =
      /^(At-Large|District\s+["“]?[A-G1-5]["”]?)\s*:\s*Term expires\s+([A-Za-z]+\s+\d{1,2},\s*\d{4})/iu.exec(
        line,
      );
    if (legacyMatch?.[1] !== undefined && legacyMatch[2] !== undefined) {
      const seat = canonicalDeSeat(legacyMatch[1]);
      const termEnd = parseLongDate(legacyMatch[2]);
      const nextText = lines[i + 1]?.text ?? '';
      const winnerMatch = /^(.+?)\s*-\s*Declared elected\b/iu.exec(nextText);
      if (seat !== null && winnerMatch?.[1] !== undefined) {
        const winner = cleanCertificateCandidateName(winnerMatch[1]);
        if (holderName(winner) !== null) {
          results.push({
            district,
            seat,
            electionDate,
            certifiedOn,
            termEnd,
            voteFor: 1,
            unopposed: true,
            winners: [{ name: winner, votes: null }],
            defeated: [],
            sourceUrl,
          });
        }
      }
      continue;
    }

    // Standard unopposed format (14 Del. C. § 1075(b)):
    // Line i: `At-Large` or `Nominating District D`
    // Line i+1: `Four-Year Term, Term Expires June 30, 2030`
    // Line i+2: `John Skrobot`
    const seat = canonicalDeSeat(line);
    if (seat === null) continue;
    const termLine = lines[i + 1]?.text ?? '';
    const termMatch = /Term Expires\s+([A-Za-z]+\s+\d{1,2},\s*\d{4})/iu.exec(termLine);
    if (termMatch?.[1] === undefined) continue;
    const termEnd = parseLongDate(termMatch[1]);
    const nameLine = lines[i + 2]?.text ?? '';
    const winner = cleanCertificateCandidateName(nameLine);
    if (winner === '' || holderName(winner) === null) continue;
    results.push({
      district,
      seat,
      electionDate,
      certifiedOn,
      termEnd,
      voteFor: 1,
      unopposed: true,
      winners: [{ name: winner, votes: null }],
      defeated: [],
      sourceUrl,
    });
    i += 2;
  }
  return results;
}

/**
 * Splits a `Totals` numeric sequence into candidate counts and summary columns using exact
 * arithmetic verification:
 * - 2026 format: `[c1..ck, totalCast, overvotes, undervotes, contestTotal]`
 * - 2022 format: `[c1..ck, totalCast, contestTotal]`
 */
function splitTotalsSlice(
  nums: readonly { readonly value: number; readonly item: DePdfItem }[],
): { readonly candidates: readonly { readonly value: number; readonly item: DePdfItem }[] } | null {
  if (nums.length >= 5) {
    const k = nums.length - 4;
    const cands = nums.slice(0, k);
    const cast = nums[k]?.value;
    const over = nums[k + 1]?.value;
    const under = nums[k + 2]?.value;
    const total = nums[k + 3]?.value;
    const sum = cands.reduce((acc, c) => acc + c.value, 0);
    if (
      cast !== undefined &&
      over !== undefined &&
      under !== undefined &&
      total !== undefined &&
      sum === cast &&
      cast + over + under === total
    ) {
      return { candidates: cands };
    }
  }
  if (nums.length >= 3) {
    const k = nums.length - 2;
    const cands = nums.slice(0, k);
    const cast = nums[k]?.value;
    const total = nums[k + 1]?.value;
    const sum = cands.reduce((acc, c) => acc + c.value, 0);
    if (cast !== undefined && total !== undefined && sum === cast && total >= cast) {
      return { candidates: cands };
    }
  }
  return null;
}

/**
 * Splits a combined `Totals` row when two contests sit side by side on one page (e.g., Smyrna 2022
 * `At-Large (2024)` and `At-Large (2026)`).
 */
function partitionSideBySideTotals(
  nums: readonly { readonly value: number; readonly item: DePdfItem }[],
  contestCount: number,
): readonly (readonly { readonly value: number; readonly item: DePdfItem }[])[] | null {
  if (contestCount === 1) {
    const split = splitTotalsSlice(nums);
    return split === null ? null : [split.candidates];
  }
  if (contestCount === 2) {
    for (let cut = 3; cut <= nums.length - 3; cut += 1) {
      const left = splitTotalsSlice(nums.slice(0, cut));
      const right = splitTotalsSlice(nums.slice(cut));
      if (left !== null && right !== null) {
        return [left.candidates, right.candidates];
      }
    }
  }
  return null;
}

function pickTopWinners(
  candidates: readonly DeSchoolCertificateCandidate[],
  voteFor: number,
): {
  readonly winners: readonly DeSchoolCertificateCandidate[];
  readonly defeated: readonly DeSchoolCertificateCandidate[];
} | null {
  if (voteFor < 1 || candidates.length < voteFor) return null;
  const sorted = [...candidates].sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1));
  // Fail closed on an exact tie at the winning cutoff.
  const cutoff = sorted[voteFor - 1];
  const next = sorted[voteFor];
  if (cutoff !== undefined && next !== undefined && cutoff.votes === next.votes) {
    return null;
  }
  return {
    winners: sorted.slice(0, voteFor),
    defeated: sorted.slice(voteFor),
  };
}

function parseContestedTotalsPage(
  items: readonly DePdfItem[],
  lines: readonly VisualLine[],
  district: string,
  electionDate: string,
  sourceUrl: string,
): DeSchoolCertificateContest[] {
  const fullText = lines.map((l) => l.text).join('\n');
  const certifiedOn = parseExecutedDate(fullText);

  const totalsLine = lines.find((l) => /^Totals\b/iu.test(l.text));
  if (totalsLine === undefined) return [];

  const totalsNums = totalsLine.items
    .filter((it) => !/^Totals$/iu.test(it.str))
    .flatMap((it) =>
      it.str
        .split(/\s+/u)
        .map((tok) => ({ tok, value: parseIntToken(tok), item: it }))
        .filter((x): x is { tok: string; value: number; item: DePdfItem } => x.value !== null),
    );
  if (totalsNums.length < 3) return [];

  const voteForItems = items
    .filter((it) => /^VOTE\s+FOR\s+(\d+)$/iu.test(it.str))
    .sort((a, b) => a.x - b.x);
  if (voteForItems.length === 0) return [];

  const partitioned = partitionSideBySideTotals(totalsNums, voteForItems.length);
  if (partitioned === null) return [];

  const firstVoteFor = voteForItems[0];
  const firstCand = partitioned[0]?.[0];
  if (firstVoteFor === undefined || firstCand === undefined) return [];
  const voteForY = firstVoteFor.y;

  // Locate the first data row below the header (a row with a number aligned to the first candidate).
  const firstCandX = firstCand.item.x;
  const dataRowCandidates = lines.filter(
    (l) =>
      l.y < voteForY - 12 &&
      l.y > totalsLine.y + 4 &&
      l.items.some((it) => parseIntToken(it.str) !== null && Math.abs(it.x - firstCandX) <= 30),
  );
  const firstDataY =
    dataRowCandidates.length > 0 ? Math.max(...dataRowCandidates.map((l) => l.y)) : totalsLine.y;

  const contests: DeSchoolCertificateContest[] = [];

  for (let ci = 0; ci < voteForItems.length; ci += 1) {
    const vfItem = voteForItems[ci];
    const candTotals = partitioned[ci];
    if (vfItem === undefined || candTotals === undefined || candTotals.length === 0) continue;
    const vfMatch = /^VOTE\s+FOR\s+(\d+)$/iu.exec(vfItem.str);
    const voteFor = vfMatch?.[1] === undefined ? 1 : Number(vfMatch[1]);

    // Horizontal boundaries for this contest's seat label and candidate headers.
    const prevPart = ci > 0 ? partitioned[ci - 1] : undefined;
    const prevLast = prevPart?.[prevPart.length - 1];
    const currFirst = candTotals[0];
    const currLast = candTotals[candTotals.length - 1];
    if (currFirst === undefined || currLast === undefined) continue;
    const bandMinX =
      prevLast === undefined
        ? Math.min(...candTotals.map((c) => c.item.x)) - 50
        : (prevLast.item.x + currFirst.item.x) / 2;
    const lastCandX = currLast.item.x;
    const summaryStartItem = totalsNums.find((n) => n.item.x > lastCandX + 5);
    const bandMaxX =
      summaryStartItem !== undefined ? (lastCandX + summaryStartItem.item.x) / 2 : lastCandX + 45;

    // Locate seat label directly above VOTE FOR in this horizontal band (or full line if 1 contest).
    const seatLineItems = items
      .filter(
        (it) =>
          it.y > voteForY &&
          it.y <= voteForY + 28 &&
          (voteForItems.length === 1 || Math.abs(it.x + it.w / 2 - (vfItem.x + vfItem.w / 2)) < 90),
      )
      .sort((a, b) => (b.y !== a.y ? b.y - a.y : a.x - b.x));
    const seatRaw = words(seatLineItems.map((it) => it.str).join(' '));
    const parenYear = /\((\d{4})\)/u.exec(seatRaw);
    const seat = canonicalDeSeat(seatRaw.replace(/\(\d{4}\)/gu, '').trim());
    if (seat === null) continue;

    // Determine explicit term end if printed in the seat label like `At-Large (2026)`.
    const termEnd = parenYear?.[1] === undefined ? null : `${parenYear[1]}-06-30`;

    // Collect candidate header text items in the header band between VOTE FOR and the first data row.
    const headerItems = items.filter(
      (it) =>
        it.y < voteForY - 1 &&
        it.y > firstDataY + 4 &&
        it.x + it.w / 2 >= bandMinX &&
        it.x + it.w / 2 <= bandMaxX &&
        !/^(?:Polling Locations|Total|Votes|Cast|\*Overvotes|\*\*Undervotes|Contest)$/iu.test(
          it.str,
        ) &&
        !/^Total Votes(?:\s+Cast)?$/iu.test(it.str) &&
        parseIntToken(it.str) === null,
    );

    const colCenters = candTotals.map((c) => c.item.x + c.item.w / 2);
    const colBuckets: DePdfItem[][] = candTotals.map(() => []);
    for (const h of headerItems) {
      const hx = h.x + h.w / 2;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let j = 0; j < colCenters.length; j += 1) {
        const center = colCenters[j];
        if (center === undefined) continue;
        const d = Math.abs(hx - center);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = j;
        }
      }
      colBuckets[bestIdx]?.push(h);
    }

    const candidates: DeSchoolCertificateCandidate[] = [];
    for (let j = 0; j < candTotals.length; j += 1) {
      const candTotal = candTotals[j];
      const col = colBuckets[j];
      if (candTotal === undefined || col === undefined) continue;
      const bucket = col.sort((a, b) => (b.y !== a.y ? b.y - a.y : a.x - b.x));
      const rawName = bucket
        .map((it) => it.str)
        .join(' ')
        .replace(/-\s+/gu, '-');
      const cleanedName = cleanCertificateCandidateName(rawName);
      if (cleanedName === '' || holderName(cleanedName) === null) continue;
      candidates.push({ name: cleanedName, votes: candTotal.value });
    }
    if (candidates.length !== candTotals.length) continue;

    const picked = pickTopWinners(candidates, voteFor);
    if (picked === null) continue;

    contests.push({
      district,
      seat,
      electionDate,
      certifiedOn,
      termEnd,
      voteFor,
      unopposed: false,
      winners: picked.winners,
      defeated: picked.defeated,
      sourceUrl,
    });
  }

  return contests;
}

/** Parses 2021-era Delaware contested PDFs that use `Grand Total` and `Five (5) Year Term` blocks. */
function parseLegacyGrandTotalPage(
  items: readonly DePdfItem[],
  lines: readonly VisualLine[],
  district: string,
  electionDate: string,
  sourceUrl: string,
): DeSchoolCertificateContest[] {
  const fullText = lines.map((l) => l.text).join('\n');
  const certifiedOn = parseExecutedDate(fullText);
  const grandTotalLines = lines.filter((l) => /^Grand Total\b/iu.test(l.text));
  if (grandTotalLines.length === 0) return [];

  const electionYear = Number(electionDate.slice(0, 4));
  const results: DeSchoolCertificateContest[] = [];

  for (let bi = 0; bi < grandTotalLines.length; bi += 1) {
    const gtLine = grandTotalLines[bi];
    if (gtLine === undefined) continue;
    const prevGt = bi > 0 ? grandTotalLines[bi - 1] : undefined;
    const upperY = prevGt === undefined ? Infinity : prevGt.y - 2;

    const gtNums = gtLine.items
      .filter((it) => !/^Grand Total$/iu.test(it.str))
      .map((it) => ({ value: parseIntToken(it.str), item: it }))
      .filter((x): x is { value: number; item: DePdfItem } => x.value !== null);
    if (gtNums.length < 2) continue;

    const blockLines = lines.filter((l) => l.y < upperY && l.y >= gtLine.y);
    const blockText = blockLines.map((l) => l.text).join('\n');

    let termEnd: string | null = null;
    const expMatch = /Term Expires\s+([A-Za-z]+\s+\d{1,2},\s*\d{4})/iu.exec(blockText);
    if (expMatch?.[1] !== undefined) {
      termEnd = parseLongDate(expMatch[1]);
    } else if (/Five\s*\(5\)\s*Year\s*Term/iu.test(blockText)) {
      termEnd = `${String(electionYear + 5)}-06-30`;
    } else if (/Four\s*\(4\)\s*Year\s*Term/iu.test(blockText)) {
      termEnd = `${String(electionYear + 4)}-06-30`;
    } else if (/Two\s*\(2\)\s*Year\s*Term/iu.test(blockText)) {
      termEnd = `${String(electionYear + 2)}-06-30`;
    }

    let seat = 'At-Large';
    const distSeatMatch = /\b(?:Nominating\s+)?District\s+([A-G]|[1-5])\b/iu.exec(blockText);
    if (distSeatMatch?.[1] !== undefined) {
      seat = `District ${distSeatMatch[1].toUpperCase()}`;
    }

    // Find the candidate header block either just above `Total for All Polling Places` or beside the
    // first `Machine` header row (e.g. Smyrna 2021).
    const totalAllLine = blockLines.find((l) => /^Total for All Polling Places\b/iu.test(l.text));
    const machineLine = blockLines.find((l) => /^Machine\b/iu.test(l.text));
    const totalAllLabelRight =
      totalAllLine !== undefined && totalAllLine.items[0] !== undefined
        ? totalAllLine.items[0].x + totalAllLine.items[0].w
        : 0;
    const machineLabelRight =
      machineLine !== undefined && machineLine.items[0] !== undefined
        ? machineLine.items[0].x + machineLine.items[0].w
        : 0;

    let headerItems: DePdfItem[] = [];
    if (totalAllLine !== undefined) {
      const aboveTotalAll = blockLines.filter(
        (l) => l.y > totalAllLine.y && l.y <= totalAllLine.y + 42,
      );
      const stopLine = aboveTotalAll.find((l) => /^Total for\b/iu.test(l.text));
      const ceilingY = stopLine !== undefined ? stopLine.y : totalAllLine.y + 42;
      headerItems = items.filter(
        (it) =>
          it.y > totalAllLine.y + 2 &&
          it.y < ceilingY - 2 &&
          it.x >= totalAllLabelRight + 5 &&
          parseIntToken(it.str) === null,
      );
    }
    if (headerItems.length === 0 && machineLine !== undefined) {
      const firstMachineRow = blockLines.find(
        (l) => l.y < machineLine.y && /^[A-Z]{2}\d{3,}/u.test(l.text),
      );
      const floorY = firstMachineRow !== undefined ? firstMachineRow.y : gtLine.y;
      headerItems = items.filter(
        (it) =>
          it.y <= machineLine.y + 22 &&
          it.y > floorY + 2 &&
          it.x >= machineLabelRight + 5 &&
          !/^Machine$/iu.test(it.str) &&
          parseIntToken(it.str) === null,
      );
    }
    if (headerItems.length === 0) continue;

    // Assign header tokens to candidate columns by nearest x-center; legacy 2021 tables right-align
    // totals while centering candidate names slightly left of the number, so shift column centers
    // to match the observed header span when needed.
    const colCenters = gtNums.map((g) => g.item.x + g.item.w / 2);
    const colBuckets: DePdfItem[][] = gtNums.map(() => []);
    // Group header items by x-proximity into candidate columns, then map left-to-right to gtNums.
    const headerCols: { center: number; items: DePdfItem[] }[] = [];
    for (const h of [...headerItems].sort((a, b) => a.x + a.w / 2 - (b.x + b.w / 2))) {
      const hx = h.x + h.w / 2;
      const existing = headerCols.find((c) => Math.abs(c.center - hx) <= 22);
      if (existing !== undefined) {
        existing.items.push(h);
        existing.center =
          existing.items.reduce((s, it) => s + it.x + it.w / 2, 0) / existing.items.length;
      } else {
        headerCols.push({ center: hx, items: [h] });
      }
    }
    if (headerCols.length === gtNums.length) {
      headerCols.sort((a, b) => a.center - b.center);
      for (let j = 0; j < gtNums.length; j += 1) {
        const col = headerCols[j];
        if (col !== undefined) colBuckets[j] = col.items;
      }
    } else {
      for (const h of headerItems) {
        const hx = h.x + h.w / 2;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let j = 0; j < colCenters.length; j += 1) {
          const center = colCenters[j];
          if (center === undefined) continue;
          const d = Math.abs(hx - center);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = j;
          }
        }
        colBuckets[bestIdx]?.push(h);
      }
    }

    const candidates: DeSchoolCertificateCandidate[] = [];
    for (let j = 0; j < gtNums.length; j += 1) {
      const gtNum = gtNums[j];
      const col = colBuckets[j];
      if (gtNum === undefined || col === undefined) continue;
      const bucket = col.sort((a, b) => (b.y !== a.y ? b.y - a.y : a.x - b.x));
      const cleanedName = cleanCertificateCandidateName(
        bucket
          .map((it) => it.str)
          .join(' ')
          .replace(/-\s+/gu, '-'),
      );
      if (cleanedName === '' || holderName(cleanedName) === null) continue;
      candidates.push({ name: cleanedName, votes: gtNum.value });
    }
    if (candidates.length !== gtNums.length) continue;
    const picked = pickTopWinners(candidates, 1);
    if (picked === null) continue;

    results.push({
      district,
      seat,
      electionDate,
      certifiedOn,
      termEnd,
      voteFor: 1,
      unopposed: false,
      winners: picked.winners,
      defeated: picked.defeated,
      sourceUrl,
    });
  }

  return results;
}

/**
 * Parses all contests from a Delaware Department of Elections school board certificate PDF's
 * extracted geometric pages (handling unopposed certificates, single- and multi-page contested
 * official results certificates, and legacy 2021/2022 certificates).
 */
export function parseDeSchoolCertificatePages(
  pages: readonly DePdfPage[],
  sourceUrl: string,
  fallbackDistrict: string | null = null,
): readonly DeSchoolCertificateContest[] {
  const contests: DeSchoolCertificateContest[] = [];
  let currentDistrict = fallbackDistrict;
  let currentElectionDate: string | null = null;

  for (const page of pages) {
    const lines = groupVisualLines(page);
    const detectedDistrict = detectDistrictFromLines(lines);
    if (detectedDistrict !== null) currentDistrict = detectedDistrict;
    const detectedDate = detectElectionDate(lines, sourceUrl);
    if (detectedDate !== null) currentElectionDate = detectedDate;

    const district = currentDistrict;
    const electionDate = currentElectionDate;
    if (district === null || electionDate === null) continue;

    const pageText = lines.map((l) => l.text).join('\n');
    if (
      /14 Del\.\s*C\.\s*§\s*1075\(b\)/iu.test(pageText) ||
      /declare the candidate elected/iu.test(pageText) ||
      /Declared elected as the only candidate/iu.test(pageText)
    ) {
      contests.push(...parseUnopposedPage(lines, district, electionDate, sourceUrl));
    } else if (/^Totals\b/imu.test(pageText)) {
      contests.push(...parseContestedTotalsPage(page, lines, district, electionDate, sourceUrl));
    } else if (/^Grand Total\b/imu.test(pageText)) {
      contests.push(...parseLegacyGrandTotalPage(page, lines, district, electionDate, sourceUrl));
    }
  }

  return contests;
}

function normalizeToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’"“”.,]/gu, '')
    .trim();
}

function stripQuotedNickname(raw: string): string {
  return words(raw.replace(/["“'‘][^"”'’]+["”'’]/gu, ' '));
}

function canonicalGiven(tok: string): string {
  const norm = normalizeToken(tok);
  return GIVEN_NAME_EQUIV[norm] ?? norm;
}

/**
 * Matches two person names within the same Delaware school district, tolerating middle initials,
 * suffixes (Jr./Sr./III), quoted nicknames, common given-name variants (`Dave`/`David`,
 * `Mike`/`Michael`, `Johnathan`/`Jonathan`), and middle-name preference (`D. Brent Nichols` vs
 * `Brent Nichols` / `David B. Nichols`). Requires an exact surname match.
 */
export function sameDePersonName(a: string, b: string): boolean {
  const pa = holderName(stripQuotedNickname(a).replace(HONORIFIC_RE, ''));
  const pb = holderName(stripQuotedNickname(b).replace(HONORIFIC_RE, ''));
  if (pa === null || pb === null || pa.last === null || pb.last === null) return false;
  if (normalizeToken(pa.last) !== normalizeToken(pb.last)) return false;

  const fa = pa.first !== null ? canonicalGiven(pa.first) : '';
  const fb = pb.first !== null ? canonicalGiven(pb.first) : '';
  if (fa !== '' && fa === fb) return true;

  const ma = pa.middle !== null ? canonicalGiven(pa.middle) : '';
  const mb = pb.middle !== null ? canonicalGiven(pb.middle) : '';
  // e.g. `D. Brent Nichols` vs `Brent Nichols`
  if ((fa.length === 1 && ma !== '' && ma === fb) || (fb.length === 1 && mb !== '' && mb === fa)) {
    return true;
  }
  // e.g. `D. Brent Nichols` vs `David B. Nichols`
  if (fa.length === 1 && fb.startsWith(fa) && ma !== '' && mb.length === 1 && ma.startsWith(mb)) {
    return true;
  }
  if (fb.length === 1 && fa.startsWith(fb) && mb !== '' && ma.length === 1 && mb.startsWith(ma)) {
    return true;
  }
  return false;
}

type SeatScheduleInfo = {
  readonly seatCount: number;
  readonly electionYears: readonly number[];
  readonly seatsByYear: Readonly<Record<string, number>> | null;
  readonly shortTermYears: readonly number[];
};

function buildScheduleIndex(
  schedule: DeSchoolSchedule | null,
): ReadonlyMap<string, SeatScheduleInfo> {
  const index = new Map<string, SeatScheduleInfo>();
  if (schedule === null) return index;

  const grouped = new Map<string, DeSchoolScheduleRow[]>();
  for (const row of schedule.rows) {
    const key = `${row.district}|${row.seat}`;
    const list = grouped.get(key) ?? [];
    list.push(row);
    grouped.set(key, list);
  }
  for (const [key, list] of grouped) {
    const yearsSet = new Set<number>();
    const shortSet = new Set<number>();
    const countsByYear: Record<string, number> = {};
    for (const r of list) {
      for (const y of r.electionYears) {
        yearsSet.add(y);
        const yk = String(y);
        countsByYear[yk] = (countsByYear[yk] ?? 0) + 1;
      }
      for (const y of r.shortTermYears) shortSet.add(y);
    }
    const electionYears = [...yearsSet].sort((a, b) => a - b);
    const shortTermYears = [...shortSet].sort((a, b) => a - b);
    index.set(key, {
      seatCount: list.length,
      electionYears,
      seatsByYear: list.length > 1 ? countsByYear : null,
      shortTermYears,
    });
  }
  return index;
}

/**
 * Reconciles Delaware Open Data Portal rows with newer official Department of Elections school
 * board certificates and the 97-seat office schedule.
 *
 * Precedence:
 * - Any certificate whose `electionDate` is strictly newer than `openDataUpdatedOn` and whose
 *   statutory July 1 commencement date (`<year>-07-01`) is on or before `today` beats the open data
 *   file for that district and seat.
 * - Single-member nominating-district seats marked `YES*` (unexpired-term election) on the newer
 *   official schedule without a newer certificate filling them drop their stale pre-vacancy
 *   incumbent (becoming vacant / unknown).
 * - At-large seats upgrade re-elected incumbents, drop defeated ballot candidates, drop outgoing
 *   incumbents whose terms expired June 30 per prior-cycle (`Y-4`/`Y-5`) certificates, and never
 *   exceed the scheduled at-large seat count.
 */
export function mergeDeSchoolBoardsWithCertificates(input: {
  readonly openDataRows: readonly DirectoryRow[];
  readonly openDataUpdatedOn: string | null;
  readonly certificates: readonly DeSchoolCertificateContest[];
  readonly priorExpiringHolders?: ReadonlyMap<string, readonly string[]>;
  readonly schedule: DeSchoolSchedule | null;
  readonly readOn: string;
  readonly today: string;
}): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly stats: DeSchoolMergeStats;
} {
  const scheduleIndex = buildScheduleIndex(input.schedule);
  const unread: string[] = [];

  // Keep only certificates that are newer than the open-data file and whose terms have started.
  const activeCerts = input.certificates.filter((cert) => {
    const electionYear = Number(cert.electionDate.slice(0, 4));
    const termStart = `${String(electionYear)}-07-01`;
    if (input.today < termStart) return false;
    if (input.openDataUpdatedOn !== null && cert.electionDate <= input.openDataUpdatedOn) {
      return false;
    }
    return true;
  });

  // Group open-data rows and active certificates by `district|seat`.
  const openByKey = new Map<string, DirectoryRow[]>();
  for (const row of input.openDataRows) {
    const key = `${row.unit.name}|${row.seat ?? ''}`;
    const list = openByKey.get(key) ?? [];
    list.push(row);
    openByKey.set(key, list);
  }

  const certsByKey = new Map<string, DeSchoolCertificateContest[]>();
  for (const cert of activeCerts) {
    const key = `${cert.district}|${cert.seat}`;
    const list = certsByKey.get(key) ?? [];
    list.push(cert);
    certsByKey.set(key, list);
  }

  const allKeys = new Set<string>([...openByKey.keys(), ...certsByKey.keys()]);
  const merged: DirectoryRow[] = [];
  let certifiedWinnersApplied = 0;
  let replacedIncumbents = 0;
  let vacatedShortTermSeats = 0;
  let priorCycleExpirationsDropped = 0;

  const scheduleNewerThanOpenData =
    input.schedule?.updatedOn !== null &&
    input.schedule?.updatedOn !== undefined &&
    (input.openDataUpdatedOn === null || input.schedule.updatedOn > input.openDataUpdatedOn);
  const upcomingYear = Number(input.today.slice(0, 4)) + (input.today.slice(5) > '05-15' ? 1 : 0);

  const attachSchedule = (
    row: DirectoryRow,
    sched: SeatScheduleInfo | undefined,
    explicitTermEnd: string | null,
  ): DirectoryRow => {
    if (sched === undefined) {
      return explicitTermEnd === null ? row : { ...row, termEnd: explicitTermEnd };
    }
    const firstScheduledYear = sched.electionYears[0];
    const inferredTermEnd =
      explicitTermEnd ??
      (sched.seatCount === 1 && firstScheduledYear !== undefined
        ? `${String(firstScheduledYear)}-06-30`
        : row.termEnd);
    return {
      ...row,
      termEnd: inferredTermEnd,
      electionMonth: 5,
      electionYears: sched.electionYears,
      seatsByYear: sched.seatsByYear,
    };
  };

  for (const key of [...allKeys].sort(byteOrder)) {
    const [district, seat] = key.split('|') as [string, string];
    const openRows = openByKey.get(key) ?? [];
    const certs = certsByKey.get(key) ?? [];
    const sched = scheduleIndex.get(key);

    if (certs.length === 0) {
      // Single-member nominating district marked YES* for an upcoming unexpired-term election on a
      // schedule newer than open data -> drop stale pre-vacancy incumbent.
      if (
        scheduleNewerThanOpenData &&
        sched !== undefined &&
        sched.seatCount === 1 &&
        sched.shortTermYears.includes(upcomingYear) &&
        openRows.length > 0
      ) {
        vacatedShortTermSeats += 1;
        unread.push(`vacant_short_term_scheduled:${district} | ${seat}`);
        continue;
      }
      for (const row of openRows) {
        merged.push(attachSchedule(row, sched, null));
      }
      continue;
    }

    // Build DirectoryRows for all certified winners in this (district, seat).
    const winnerEntries: { readonly name: string; readonly row: DirectoryRow }[] = [];
    const defeatedNames: string[] = [];
    for (const cert of certs) {
      const electionYear = Number(cert.electionDate.slice(0, 4));
      const termStart = `${String(electionYear)}-07-01`;
      const nextScheduledYear = sched?.electionYears[0];
      const termEnd =
        cert.termEnd ??
        (sched !== undefined && sched.seatCount === 1 && nextScheduledYear !== undefined
          ? `${String(nextScheduledYear)}-06-30`
          : `${String(electionYear + 4)}-06-30`);

      for (const d of cert.defeated) defeatedNames.push(d.name);

      for (const w of cert.winners) {
        const cleaned = cleanCertificateCandidateName(w.name);
        const holder = holderName(cleaned);
        if (holder === null || hasUnsafeComma(cleaned, holder)) {
          unread.push(`invalid_winner:${district} | ${seat} | ${w.name}`);
          continue;
        }
        const voteTag = w.votes === null ? 'unopposed' : `${String(w.votes)} votes`;
        const row = attachSchedule(
          directoryRow({
            directory: DE_SCHOOL_BOARDS.key,
            unit: { state: 'DE', name: district, kind: 'school_district', county: null },
            officeTitle: 'Board of Education',
            bodyName: 'Board of Education',
            seat,
            holder,
            termStart,
            termEnd,
            selection: 'elected',
            sourceUrl: cert.sourceUrl,
            quote: `${district} | ${seat} | ${cleaned} | ${cert.electionDate} (${voteTag})`,
            readOn: input.readOn,
            asOf: cert.certifiedOn ?? cert.electionDate,
          }),
          sched,
          termEnd,
        );
        winnerEntries.push({ name: cleaned, row });
        certifiedWinnersApplied += 1;
      }
    }

    // Single-member seat (District A..G): certificate winner completely replaces stale open-data row.
    if (seat !== 'At-Large' && (sched === undefined || sched.seatCount === 1)) {
      const winner = winnerEntries[winnerEntries.length - 1];
      if (winner !== undefined) {
        if (
          openRows.length > 0 &&
          !openRows.some((r) => r.holder !== null && sameDePersonName(r.holder.full, winner.name))
        ) {
          replacedIncumbents += 1;
        }
        merged.push(winner.row);
      }
      continue;
    }

    // Multi-seat At-Large reconciliation:
    // 1. Keep open-data rows that are neither re-elected winners nor defeated candidates.
    const remainingOpen: DirectoryRow[] = [];
    let newWinnerCount = 0;
    for (const w of winnerEntries) {
      const matchedOpen = openRows.some(
        (r) => r.holder !== null && sameDePersonName(r.holder.full, w.name),
      );
      if (!matchedOpen) newWinnerCount += 1;
    }
    replacedIncumbents += newWinnerCount;

    for (const openRow of openRows) {
      const openName = openRow.holder?.full ?? '';
      if (winnerEntries.some((w) => sameDePersonName(openName, w.name))) continue;
      if (defeatedNames.some((d) => sameDePersonName(openName, d))) continue;
      remainingOpen.push(openRow);
    }

    const capacity = sched?.seatCount ?? openRows.length;
    let keptOpen = remainingOpen;

    // 2. If still over capacity, drop outgoing members whose prior-cycle term expired June 30.
    if (keptOpen.length + winnerEntries.length > capacity) {
      const expiring = input.priorExpiringHolders?.get(key) ?? [];
      if (expiring.length > 0) {
        const filtered: DirectoryRow[] = [];
        for (const r of keptOpen) {
          const openName = r.holder?.full ?? '';
          if (expiring.some((exp) => sameDePersonName(openName, exp))) {
            priorCycleExpirationsDropped += 1;
          } else {
            filtered.push(r);
          }
        }
        keptOpen = filtered;
      }
    }

    // 3. Fail-closed capacity guard: never emit more rows than statutory at-large seats.
    if (keptOpen.length + winnerEntries.length > capacity) {
      unread.push(
        `at_large_ambiguous_departures:${district} | ${seat} | open=${String(keptOpen.length)} winners=${String(winnerEntries.length)} cap=${String(capacity)}`,
      );
      for (const w of winnerEntries) merged.push(w.row);
    } else {
      for (const w of winnerEntries) merged.push(w.row);
      for (const r of keptOpen) merged.push(attachSchedule(r, sched, null));
    }
  }

  merged.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );

  return {
    rows: merged,
    unread,
    stats: {
      certifiedWinnersApplied,
      replacedIncumbents,
      vacatedShortTermSeats,
      priorCycleExpirationsDropped,
      totalRows: merged.length,
    },
  };
}

/**
 * Reads the Delaware Open Data Portal school board dataset and reconciles it against the official
 * Delaware Department of Elections school board election certificates and 97-seat office schedule.
 */
export async function readDeSchoolBoards(ctx: RunContext): Promise<DirectoryRead> {
  const directory = DE_SCHOOL_BOARDS.key;
  const file = await fetchBody(ctx, DE_SCHOOL_BOARDS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'DE',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const json = new TextDecoder('utf-8').decode(file.bytes);

  // Fetch Socrata metadata (`rowsUpdatedAt`), results index, and 97-seat office schedule.
  const [metaFile, resultsFile, scheduleFile] = await Promise.all([
    fetchBody(ctx, DE_SCHOOL_BOARDS_META_URL, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'DE',
    }),
    fetchBody(ctx, DE_SCHOOL_RESULTS_INDEX_URL, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'DE',
    }),
    fetchBody(ctx, DE_SCHOOL_SCHEDULE_URL, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'DE',
    }),
  ]);

  const openDataUpdatedOn =
    metaFile.kind === 'ok'
      ? parseDeSchoolBoardsMeta(new TextDecoder('utf-8').decode(metaFile.bytes))
      : null;

  const parsed = parseDeSchoolBoardsJson(json, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
    asOf: openDataUpdatedOn,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  if (resultsFile.kind !== 'ok') return readFailure(directory, resultsFile);
  if (scheduleFile.kind !== 'ok') return readFailure(directory, scheduleFile);

  const resultsHtml = new TextDecoder('utf-8').decode(resultsFile.bytes);
  const scheduleHtml = new TextDecoder('utf-8').decode(scheduleFile.bytes);
  const schedule = parseDeSchoolScheduleHtml(scheduleHtml);
  if (schedule === null) {
    return { kind: 'format', directory, url: scheduleFile.finalUrl };
  }

  // Determine the latest May election whose terms have started (on or after July 1 of that year).
  const todayYear = Number(ctx.today.slice(0, 4));
  const latestTermYear = ctx.today >= `${String(todayYear)}-07-01` ? todayYear : todayYear - 1;
  const latestElectionDate = deSchoolElectionDate(latestTermYear);

  let pagesFetched = 4;
  const certificates: DeSchoolCertificateContest[] = [];
  const priorExpiringHolders = new Map<string, string[]>();

  if (openDataUpdatedOn === null || latestElectionDate > openDataUpdatedOn) {
    const certLinks = discoverDeSchoolCertificateLinks(resultsHtml, latestTermYear);
    if (certLinks.length === 0) {
      return { kind: 'format', directory, url: resultsFile.finalUrl };
    }

    for (const link of certLinks) {
      const pdfFile = await fetchBody(ctx, link.url, {
        class: 'adapter',
        maxBytes: PDF_MAX_BYTES,
        state: 'DE',
      });
      if (pdfFile.kind !== 'ok') return readFailure(directory, pdfFile);
      pagesFetched += 1;
      const pages = await extractDePdfPages(pdfFile.bytes);
      const contests = parseDeSchoolCertificatePages(pages, pdfFile.finalUrl, link.district);
      if (contests.length === 0) {
        return { kind: 'format', directory, url: pdfFile.finalUrl };
      }
      certificates.push(...contests);
    }

    // Check which at-large districts need prior-cycle (Y-4 / Y-5) certificates to identify outgoing
    // incumbents whose terms expired June 30 of `latestTermYear`.
    const prelim = mergeDeSchoolBoardsWithCertificates({
      openDataRows: parsed.rows,
      openDataUpdatedOn,
      certificates,
      schedule,
      readOn: ctx.today,
      today: ctx.today,
    });
    const ambiguousDistricts = new Set<string>();
    for (const note of prelim.unread) {
      const m = /^at_large_ambiguous_departures:([^|]+)\|/u.exec(note);
      if (m?.[1] !== undefined) ambiguousDistricts.add(m[1].trim());
    }

    if (ambiguousDistricts.size > 0) {
      const targetExpiry = `${String(latestTermYear)}-06-30`;
      const priorLinks = [
        ...discoverDeSchoolCertificateLinks(resultsHtml, latestTermYear - 4),
        ...discoverDeSchoolCertificateLinks(resultsHtml, latestTermYear - 5),
      ].filter((link) => ambiguousDistricts.has(link.district));

      for (const link of priorLinks) {
        const pdfFile = await fetchBody(ctx, link.url, {
          class: 'adapter',
          maxBytes: PDF_MAX_BYTES,
          state: 'DE',
        });
        if (pdfFile.kind !== 'ok') continue;
        pagesFetched += 1;
        const pages = await extractDePdfPages(pdfFile.bytes);
        const contests = parseDeSchoolCertificatePages(pages, pdfFile.finalUrl, link.district);
        for (const contest of contests) {
          if (contest.seat !== 'At-Large') continue;
          const expectedEnd =
            contest.termEnd ??
            (link.year === latestTermYear - 4
              ? targetExpiry
              : link.year === latestTermYear - 5
                ? targetExpiry
                : null);
          if (expectedEnd !== targetExpiry) continue;
          const key = `${contest.district}|At-Large`;
          const list = priorExpiringHolders.get(key) ?? [];
          for (const w of contest.winners) list.push(w.name);
          priorExpiringHolders.set(key, list);
        }
      }
    }
  }

  const merged = mergeDeSchoolBoardsWithCertificates({
    openDataRows: parsed.rows,
    openDataUpdatedOn,
    certificates,
    priorExpiringHolders,
    schedule,
    readOn: ctx.today,
    today: ctx.today,
  });

  const clean = cleanRows(merged.rows);
  const unreadLines = withoutContact([...parsed.unread, ...merged.unread]);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesFetched, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
