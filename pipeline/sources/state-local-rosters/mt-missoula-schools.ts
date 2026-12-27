// County school board trustee directory readers for Montana:
// 1. Missoula County Superintendent of Schools 2026-2027 School Directory PDF
//    (`https://www.missoulacounty.gov/media/slbhcsls/teacher-directory-2026-2027.pdf`),
//    covering all 13 Missoula County school districts (71 trustees).
// 2. Carter County Superintendent of Schools public directory HTML page
//    (`https://www.cartercountymt.gov/departments/schools.php`),
//    covering Hawks Home Elementary School District #1 (3 trustees).
//
// Both readers act as secondary county sources after the statewide OPI trustee export.
// Every stream is parsed strictly in memory (`transientStream: true`). All email addresses,
// telephone numbers, street addresses, PO boxes, and district clerk/staff entries are stripped
// at parse time so no personal contact details ever enter rows, quotes, or logs.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  groupPdfLines,
  parseRosterPerson,
  streamPdfPages,
  titleCasePlace,
} from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['mt-missoula-schools', 'mt-carter-schools'] as const;

export const MT_MISSOULA_SCHOOLS_URL =
  'https://www.missoulacounty.gov/media/slbhcsls/teacher-directory-2026-2027.pdf';

export const MT_CARTER_SCHOOLS_URL = 'https://www.cartercountymt.gov/departments/schools.php';

export const MT_MISSOULA_SCHOOLS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MT',
  name: 'Missoula County School Directory 2026-2027',
  publisher: 'Missoula County Superintendent of Schools',
  url: MT_MISSOULA_SCHOOLS_URL,
  hosts: ['www.missoulacounty.gov'],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence:
      'Public county superintendent school directory PDF with no reading restrictions; streams strictly in memory and discards all emails, telephone numbers, street addresses, and staff/clerk lines.',
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'asOf', 'unitSite'],
  notes:
    'Streams the Missoula County Superintendent of Schools 2026-2027 School Directory PDF strictly in memory, reads only BOARD OF TRUSTEES sections across the 13 public school districts, strips all emails, phone numbers, and addresses, and enforces per-district trustee caps.',
};

export const MT_CARTER_SCHOOLS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MT',
  name: 'Carter County Superintendent of Schools Directory',
  publisher: 'Carter County Superintendent of Schools',
  url: MT_CARTER_SCHOOLS_URL,
  hosts: ['www.cartercountymt.gov'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence:
      'Public county superintendent schools directory page with no reading restrictions; streams strictly in memory and keeps only named Board of Trustees members while excluding teachers, clerks, and any contact details.',
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Streams the Carter County Superintendent of Schools public HTML page strictly in memory, extracts Board of Trustees members for District #1 (Hawks Home Elementary School District), excludes teachers and clerks, and discards all contact details.',
};

const MAX_PDF_BYTES = 8_000_000;
const MAX_HTML_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'missoulacounty.gov',
  'www.missoulacounty.gov',
  'cartercountymt.gov',
  'www.cartercountymt.gov',
  'opi.mt.gov',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

/** Canonical Census school district names and board caps for Missoula County's 13 districts. */
const MISSOULA_DISTRICT_CANON: Readonly<
  Record<string, { readonly name: string; readonly maxSeats: number }>
> = Object.freeze({
  'bonner elementary school': { name: 'Bonner Elementary School District', maxSeats: 5 },
  'clinton elementary school': { name: 'Clinton Elementary School District', maxSeats: 5 },
  'desmet elementary school': { name: 'DeSmet Elementary School District', maxSeats: 5 },
  'de smet elementary school': { name: 'DeSmet Elementary School District', maxSeats: 5 },
  'frenchtown public schools': { name: 'Frenchtown K-12 Schools', maxSeats: 7 },
  'frenchtown k-12 schools': { name: 'Frenchtown K-12 Schools', maxSeats: 7 },
  'hellgate elementary school': { name: 'Hellgate Elementary School District', maxSeats: 7 },
  'lolo school district #7': { name: 'Lolo Elementary School District', maxSeats: 5 },
  'lolo elementary school': { name: 'Lolo Elementary School District', maxSeats: 5 },
  'missoula county public schools': { name: 'Missoula County Public Schools', maxSeats: 11 },
  'potomac elementary school': { name: 'Potomac Elementary School District', maxSeats: 5 },
  'seeley lake elementary school': { name: 'Seeley Lake Elementary School District', maxSeats: 5 },
  'sunset elementary school': { name: 'Sunset Elementary School District', maxSeats: 3 },
  'swan valley elementary school': { name: 'Swan Valley Elementary School District', maxSeats: 5 },
  'target range elementary school': {
    name: 'Target Range Elementary School District',
    maxSeats: 5,
  },
  'woodman elementary school': { name: 'Woodman Elementary School District', maxSeats: 3 },
});

const SECTION_STOP_RE =
  /^(?:CLERK(?:\s*\/\s*BUSINESS\s+MANAGER)?|BUSINESS\s+MANAGER(?:\s*\/\s*(?:DISTRICT\s+)?CLERK)?|ADMINISTRATION|CERTIFIED\s+STAFF|CLASSIFIED\s+STAFF|SUPPORT\s+STAFF|PROFESSIONAL\s+STAFF|OFFICE|ELEMENTARY|MIDDLE\s+SCHOOL|HIGH\s+SCHOOL)\b/iu;

const BOARD_HEADER_RE = /^BOARD\s+OF\s+TRUSTEES\b/iu;

const SCHOOL_YEAR_RE = /\b(20\d{2})\s*[-–]\s*(20\d{2})\b/u;

const NON_DISTRICT_HEADER_RE =
  /\b(?:SUPERINTENDENT\s+OF\s+SCHOOLS|EDUCATION\s+COOPERATIVE|COOPERATIVE|COUNTY\s+SUPERINTENDENT)\b/iu;

const NON_TRUSTEE_ENTRY_RE =
  /\b(?:clerk|teacher|superintendent|principal|secretary|business\s+manager|coordinator|director|vacant|vacancy|open|tbd|none|unfilled|unknown|interim|acting)\b/iu;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const PHONE_RE =
  /(?:\+?1[\s.-]?)?(?:\(\s*\d{3}\s*\)|\b\d{3})\s*[-.\s]?\s*\d{3}\s*[-.\s]\s*\d{4}\b|\b\d{3}\s*-\s*\d{4}\b/gu;
const ADDRESS_RE =
  /\b(?:P\.?\s*O\.?\s*Box|Box)\s+\d+\b.*$|\b\d{1,5}\s+[A-Za-z0-9.\s]{2,35}\b(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Way|Blvd|Hwy|Highway|Loop|Ct|Court|Pl|Place|Trail|Trl)\b.*$/giu;
const DOT_LEADER_RE = /[.…·•]{2,}.*$/gu;

function safeDistrictSite(raw: string): string | null {
  const candidate = raw.trim();
  if (candidate === '' || /@|\s/u.test(candidate)) return null;
  const withScheme = /^https?:\/\//iu.test(candidate) ? candidate : `https://${candidate}`;
  const url = officialUrl(withScheme);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return `${new URL(url).origin}/`;
}

/** Normalizes a Missoula County directory school heading to its canonical Census district name. */
export function normalizeMissoulaSchoolDistrict(
  raw: string,
): { readonly name: string; readonly maxSeats: number } | null {
  const cleaned = words(raw);
  if (cleaned === '' || NON_DISTRICT_HEADER_RE.test(cleaned)) return null;
  const canon = MISSOULA_DISTRICT_CANON[cleaned.toLowerCase()];
  if (canon !== undefined) return canon;
  const stripped = cleaned.replace(/\s+District\s*#\s*\d+$/iu, '').trim();
  const canonStripped = MISSOULA_DISTRICT_CANON[stripped.toLowerCase()];
  if (canonStripped !== undefined) return canonStripped;
  if (/\b(?:Elementary|School|Schools|K-12)\b/iu.test(stripped)) {
    const title = titleCasePlace(stripped)
      .replace(/\bDe\s*Smet\b/iu, 'DeSmet')
      .replace(/\bElementary\s+School$/iu, 'Elementary School District');
    return { name: title, maxSeats: 9 };
  }
  return null;
}

/** Strips contact info, dot leaders, role suffixes, and annotations from a Missoula trustee line. */
export function parseMissoulaTrusteeLine(raw: string): {
  readonly holder: HolderName;
  readonly role: string | null;
} | null {
  let line = words(raw.replaceAll('\u00a0', ' '));
  if (line === '') return null;

  // Strip emails, dot leaders, phones, and street/PO-box addresses immediately.
  line = line
    .replace(EMAIL_RE, ' ')
    .replace(DOT_LEADER_RE, ' ')
    .replace(PHONE_RE, ' ')
    .replace(ADDRESS_RE, ' ');
  line = words(line);
  if (line === '') return null;

  let role: string | null = null;
  // Extract Chair / Vice Chair / V. Chair / Vice annotations before stripping them.
  if (/(?:,\s*|\s+)(?:Vice[-\s]?Chair|V\.?\s*Chair|Vice)\b/iu.test(line)) {
    role = 'Vice Chair';
    line = line.replace(/(?:,\s*|\s+)(?:Vice[-\s]?Chair|V\.?\s*Chair|Vice)\b\.?/iu, '');
  } else if (/(?:,\s*|\s+)Chair(?:person|man|woman)?\b/iu.test(line)) {
    role = 'Chair';
    line = line.replace(/(?:,\s*|\s+)Chair(?:person|man|woman)?\b\.?/iu, '');
  }

  // Strip elementary/high school seat markers such as "(HS)" or "(E)" and inline date notes like ",9/30/2026".
  line = line
    .replace(/\s*\(\s*(?:HS|E|Elem|High\s+School)\s*\)\s*/giu, ' ')
    .replace(/,\s*\d{1,2}\/\d{1,2}\/\d{2,4}\b/gu, '')
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/gu, '')
    .replace(/\s+\d{3,4}\s*$/u, '')
    .replace(/[.,;:\s]+$/u, '');
  line = words(line);

  if (line === '' || NON_TRUSTEE_ENTRY_RE.test(line)) return null;
  if (looksPersonal(line)) return null;

  const holder = parseRosterPerson(line);
  if (holder === null) return null;
  return { holder, role };
}

function detectSchoolYear(pages: readonly (readonly PdfItem[])[]): {
  readonly startYear: number;
  readonly endYear: number;
} | null {
  for (const page of pages.slice(0, 3)) {
    const lines = groupPdfLines(page, 2.5).map((line) => words(line.map((i) => i.str).join(' ')));
    const combined = lines.join(' ');
    const match = SCHOOL_YEAR_RE.exec(combined);
    if (match !== null) {
      const startYear = Number(match[1]);
      const endYear = Number(match[2]);
      if (endYear === startYear + 1 && startYear >= 2024 && endYear <= 2040) {
        return { startYear, endYear };
      }
    }
  }
  return null;
}

/**
 * Parses extracted PDF pages from the Missoula County School Directory into `DirectoryRow` records.
 * Rejects expired school-year directories (after May 15 of the closing school year, when newly
 * elected Montana school trustees take office) and strips all contact details in memory.
 */
export function parseMtMissoulaSchoolDirectoryPages(
  pages: readonly (readonly PdfItem[])[],
  opts: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MT_MISSOULA_SCHOOLS.key;
  if (!IsoDateSchema.safeParse(opts.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: opts.sourceUrl };
  }

  const schoolYear = detectSchoolYear(pages);
  if (schoolYear !== null) {
    // Montana school trustee elections occur on the first Tuesday after the first Monday in May
    // (MCA 20-20-105); refuse to seat trustees from a prior school year's directory after May 15.
    const cutoff = `${String(schoolYear.endYear)}-05-15`;
    if (opts.readOn > cutoff) {
      return { kind: 'format', directory, url: opts.sourceUrl };
    }
  }
  const asOf = schoolYear !== null ? `${String(schoolYear.startYear)}-09-01` : null;

  const byDistrict = new Map<
    string,
    {
      readonly name: string;
      readonly maxSeats: number;
      readonly unitSite: string | null;
      readonly trustees: Map<string, { readonly holder: HolderName; readonly role: string | null }>;
    }
  >();
  const unreadLines: string[] = [];

  for (const page of pages) {
    const lines = groupPdfLines(page, 2.5)
      .map((line) => words(line.map((i) => i.str).join(' ')))
      .filter((line) => line !== '');
    const boardIdx = lines.findIndex((line) => BOARD_HEADER_RE.test(line));
    if (boardIdx < 0) continue;

    // Identify the district header and optional official district website above BOARD OF TRUSTEES.
    const headerSlice = lines.slice(0, boardIdx);
    let districtInfo: { readonly name: string; readonly maxSeats: number } | null = null;
    let unitSite: string | null = null;

    for (const hLine of headerSlice) {
      if (districtInfo === null) {
        const candidate = normalizeMissoulaSchoolDistrict(hLine);
        if (candidate !== null) {
          districtInfo = candidate;
          continue;
        }
      }
      if (
        unitSite === null &&
        /^(?:https?:\/\/|www\.|[a-z0-9-]+\.(?:org|edu|us|com|net|k12\.mt\.us))/iu.test(hLine)
      ) {
        unitSite = safeDistrictSite(hLine);
      }
    }

    if (districtInfo === null) {
      unreadLines.push(
        'MT Missoula County: skipped BOARD OF TRUSTEES page without district heading',
      );
      continue;
    }

    const districtKey = districtInfo.name.toLowerCase();
    let bucket = byDistrict.get(districtKey);
    if (bucket === undefined) {
      bucket = {
        name: districtInfo.name,
        maxSeats: districtInfo.maxSeats,
        unitSite,
        trustees: new Map(),
      };
      byDistrict.set(districtKey, bucket);
    }

    for (let i = boardIdx + 1; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      if (SECTION_STOP_RE.test(line)) break;
      if (/^\d{1,2}$/u.test(line)) continue;
      // Skip bare contact continuation lines (e.g. email or phone only).
      if (EMAIL_RE.test(line)) {
        EMAIL_RE.lastIndex = 0;
        if (words(line.replace(EMAIL_RE, '')).length < 3) continue;
      }
      EMAIL_RE.lastIndex = 0;

      const parsed = parseMissoulaTrusteeLine(line);
      if (parsed === null) {
        unreadLines.push(`MT ${districtInfo.name}: unparsed trustee line`);
        continue;
      }
      const personId =
        nameKey(parsed.holder.first, parsed.holder.last) ?? parsed.holder.full.toLowerCase();
      if (!bucket.trustees.has(personId)) {
        bucket.trustees.set(personId, parsed);
      }
    }
  }

  const rawRows: DirectoryRow[] = [];
  for (const district of [...byDistrict.values()].sort((a, b) => byteOrder(a.name, b.name))) {
    if (district.trustees.size === 0) continue;
    if (district.trustees.size > district.maxSeats) {
      unreadLines.push(
        `MT ${district.name}: held oversized board (${String(district.trustees.size)} > ${String(district.maxSeats)})`,
      );
      continue;
    }
    const sorted = [...district.trustees.values()].sort((a, b) =>
      byteOrder(a.holder.full, b.holder.full),
    );
    for (const entry of sorted) {
      const roleSuffix = entry.role !== null ? ` (${entry.role})` : '';
      rawRows.push(
        directoryRow({
          directory,
          unit: {
            state: 'MT',
            name: district.name,
            kind: 'school_district',
            county: 'Missoula County',
          },
          officeTitle: 'School Trustee',
          bodyName: 'Board of Trustees',
          holder: entry.holder,
          role: entry.role,
          selection: 'elected',
          asOf,
          unitSite: district.unitSite,
          sourceUrl: opts.sourceUrl,
          quote: words(`${district.name} | Board of Trustees | ${entry.holder.full}${roleSuffix}`),
          readOn: opts.readOn,
        }),
      );
    }
  }

  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory, url: opts.sourceUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

/** Streams and parses the Missoula County School Directory PDF strictly in memory. */
export async function readMtMissoulaSchools(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MT_MISSOULA_SCHOOLS.key;
  const streamed = await streamPdfPages(ctx, {
    url: MT_MISSOULA_SCHOOLS_URL,
    state: 'MT',
    maxBytes: MAX_PDF_BYTES,
  });
  if (streamed.kind === 'error') {
    return readFailure(directory, streamed.failure);
  }
  return parseMtMissoulaSchoolDirectoryPages(streamed.pages, {
    sourceUrl: streamed.finalUrl,
    readOn: ctx.today,
  });
}

// ---------------------------------------------------------------------------------------------
// Carter County Superintendent of Schools HTML directory (Hawks Home Elementary School District)

const CARTER_DISTRICT_HEADING_RE = /^District\s*#\s*(\d+)\s*[-–—:]\s*(.+)$/iu;

function normalizeCarterDistrictName(rawName: string): string {
  const cleaned = words(rawName);
  if (/^hawks\s+home$/iu.test(cleaned)) {
    return 'Hawks Home Elementary School District';
  }
  if (/\bschool\s+district$/iu.test(cleaned)) return cleaned;
  return `${cleaned} Elementary School District`;
}

function parseCarterTrusteeItem(raw: string): HolderName | null {
  let line = words(raw.replaceAll('\u00a0', ' '));
  if (line === '') return null;
  // Exclude clerks, teachers, staff, and placeholders explicitly.
  if (NON_TRUSTEE_ENTRY_RE.test(line)) return null;
  // Strip any embedded emails, phone numbers, or addresses.
  line = line.replace(EMAIL_RE, ' ').replace(PHONE_RE, ' ').replace(ADDRESS_RE, ' ');
  line = words(
    line
      .replace(/(?:,\s*|\s+[-–—]\s*)(?:Chair(?:person|man|woman)?|Vice[-\s]?Chair)\b/giu, '')
      .replace(/[.,;:\s]+$/u, ''),
  );
  if (line === '' || NON_TRUSTEE_ENTRY_RE.test(line)) return null;
  if (looksPersonal(line)) return null;
  return parseRosterPerson(line);
}

/**
 * Parses the Carter County Superintendent of Schools HTML page into `DirectoryRow` records.
 * Extracts only `Board of Trustees` list items under each district section, excluding clerks,
 * teachers, and any contact details.
 */
export function parseMtCarterSchoolsHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MT_CARTER_SCHOOLS.key;
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { kind: 'format', directory, url: opts.sourceUrl };
  }

  const $ = load(html);
  const byDistrict = new Map<
    string,
    {
      readonly name: string;
      readonly trustees: Map<string, HolderName>;
    }
  >();
  const unreadLines: string[] = [];

  for (const heading of $('h2, h3').toArray()) {
    const headingText = words($(heading).text());
    const match = CARTER_DISTRICT_HEADING_RE.exec(headingText);
    if (match === null) continue;

    const districtName = normalizeCarterDistrictName(match[2] ?? '');
    // Locate the enclosing row/section block and find its Board of Trustees nested list.
    const rowBlock = $(heading).closest('.rz-row-block, section, article, div.rz-column-block');
    const searchRoot = rowBlock.length > 0 ? rowBlock : $(heading).parent();

    const trusteeLis: string[] = [];
    for (const li of searchRoot.find('li').toArray()) {
      const ownText = words($(li).clone().children('ul, ol').remove().end().text());
      if (/^Board\s+of\s+Trustees\s*:?$/iu.test(ownText)) {
        for (const subLi of $(li).find('> ul > li, > ol > li').toArray()) {
          trusteeLis.push(words($(subLi).text()));
        }
      }
    }

    if (trusteeLis.length === 0) continue;

    const districtKey = districtName.toLowerCase();
    let bucket = byDistrict.get(districtKey);
    if (bucket === undefined) {
      bucket = { name: districtName, trustees: new Map() };
      byDistrict.set(districtKey, bucket);
    }

    for (const item of trusteeLis) {
      if (NON_TRUSTEE_ENTRY_RE.test(item)) continue;
      const holder = parseCarterTrusteeItem(item);
      if (holder === null) {
        unreadLines.push(`MT ${districtName}: unparsed trustee item`);
        continue;
      }
      const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      if (!bucket.trustees.has(personId)) {
        bucket.trustees.set(personId, holder);
      }
    }
  }

  const rawRows: DirectoryRow[] = [];
  for (const district of [...byDistrict.values()].sort((a, b) => byteOrder(a.name, b.name))) {
    if (district.trustees.size === 0 || district.trustees.size > 9) continue;
    const sorted = [...district.trustees.values()].sort((a, b) => byteOrder(a.full, b.full));
    for (const holder of sorted) {
      rawRows.push(
        directoryRow({
          directory,
          unit: {
            state: 'MT',
            name: district.name,
            kind: 'school_district',
            county: 'Carter County',
          },
          officeTitle: 'School Trustee',
          bodyName: 'Board of Trustees',
          holder,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: words(`${district.name} | Board of Trustees | ${holder.full}`),
          readOn: opts.readOn,
        }),
      );
    }
  }

  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory, url: opts.sourceUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

/** Streams and parses the Carter County Superintendent of Schools HTML directory strictly in memory. */
export async function readMtCarterSchools(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MT_CARTER_SCHOOLS.key;
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url: MT_CARTER_SCHOOLS_URL,
      class: 'adapter',
      state: 'MT',
      maxBytes: MAX_HTML_BYTES,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    return readFailure(directory, failureOf(MT_CARTER_SCHOOLS_URL, res));
  }
  if (res.aborted || res.status !== 200) {
    return { kind: 'fetch_error', directory, url: res.finalUrl };
  }
  const html = Buffer.concat(chunks).toString('utf8');
  return parseMtCarterSchoolsHtml(html, { sourceUrl: res.finalUrl, readOn: ctx.today });
}
