// Montana county school-district and special-district 2027 candidate filing sheet reader.
//
// Reads:
// - Yellowstone County (`www.yellowstonecountymt.gov/elections/candidates/`): multi-tab Excel
//   workbook (`2027SchoolDistrictFilings.xlsx`), one worksheet per school district.
// - Flathead County (`flatheadcounty.gov/department-directory/election/candidate-filling`):
//   dynamically linked PDFs for 2027 School District Candidate Filing and Special District
//   Candidate Filing (whose URLs include a changing numeric token).
//
// Privacy and accuracy invariants:
// - Home addresses, phone numbers, and email addresses are dropped in memory before any record
//   is returned or stored.
// - Trustee declarations are filed with the district clerk, so county sheets can lag; every
//   emitted record carries `asListedByCounty: true` and never creates seated officeholders.
import { Readable } from 'node:stream';
import { load } from 'cheerio';
import { SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { PAGE_MAX_BYTES } from '../lib/fetch/fetcher.ts';
import type { RunContext } from '../lib/runner.ts';
import { readXlsxSheets } from '../lib/xlsx.ts';
import { pdfPageLines } from './state-local-rosters/batch23-shared.ts';
import { countsOf, fetchBody, readFailure, withoutContact } from './state-local-rosters/types.ts';
import type { DirectoryRead } from './state-local-rosters/types.ts';

export const MT_COUNTY_SCHOOL_FILINGS_KEY = 'mt-county-school-filings';
export const MT_YELLOWSTONE_CANDIDATES_URL =
  'https://www.yellowstonecountymt.gov/elections/candidates/';
export const MT_FLATHEAD_CANDIDATES_URL =
  'https://flatheadcounty.gov/department-directory/election/candidate-filling';
export const MT_SCHOOL_FILING_OPEN_DATE = '2026-12-10';
export const MT_SCHOOL_FILING_CLOSE_DATE = '2027-02-08';
export const MT_SCHOOL_FILING_CLOSE_TIME = '17:00';
export const MT_SCHOOL_ELECTION_DATE = '2027-05-04';

const PERSONAL_HEADER_RE =
  /\b(?:address|street|mailing|residence|phone|telephone|cell|mobile|email|e-mail|zip|postal)\b/iu;
const DISTRICT_HEADER_RE = /\b(?:district|school|entity|board)\b/iu;
const OFFICE_HEADER_RE = /\b(?:office|position|seat|trustee|title|race)\b/iu;
const TERM_HEADER_RE = /\b(?:term|length|years?|yrs?)\b/iu;
const CANDIDATE_HEADER_RE = /\b(?:candidate|name|filer|applicant)\b/iu;
const FILED_DATE_HEADER_RE = /\b(?:filed|date\s*filed|filing\s*date|received)\b/iu;
const OPENINGS_HEADER_RE = /\b(?:open|seats?|positions?|number|vacanc)\b/iu;

export type MtDistrictFilingKind = 'school' | 'special_district';

export type MtSchoolFilingCandidate = {
  readonly name: string;
  readonly filedOn: string | null;
};

export type MtSchoolFilingOpening = {
  readonly county: string;
  readonly state: 'MT';
  readonly districtKind: MtDistrictFilingKind;
  readonly districtName: string;
  readonly officeTitle: string;
  readonly termYears: number | null;
  readonly unexpiredTerm: boolean;
  readonly seatsOpen: number | null;
  readonly filingOpensOn: string;
  readonly filingClosesOn: string;
  readonly filingClosesTime: string;
  readonly electionDate: string;
  readonly candidates: readonly MtSchoolFilingCandidate[];
  readonly asListedByCounty: true;
  readonly sourceUrl: string;
};

export type MtCountySchoolFilingsResult = {
  readonly county: string;
  readonly sourceUrl: string;
  readonly openings: readonly MtSchoolFilingOpening[];
  readonly personalFieldsDropped: number;
};

function cleanCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string') return value.replace(/\s+/gu, ' ').trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function parseIsoOrUsDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return trimmed;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/u.exec(trimmed);
  if (us === null) return null;
  const month = Number(us[1]);
  const day = Number(us[2]);
  let year = Number(us[3]);
  if (year < 100) year += 2000;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return dt.toISOString().slice(0, 10);
}

function parseTermYears(raw: string): {
  readonly years: number | null;
  readonly unexpired: boolean;
} {
  const lower = raw.toLowerCase();
  const unexpired = /\b(?:unexpired|short|remainder|vacanc)/u.test(lower);
  const match = /\b([1-6])\s*(?:-|\s)?(?:yr|year)s?\b/iu.exec(raw) ?? /^([1-6])$/u.exec(raw.trim());
  return {
    years: match?.[1] !== undefined ? Number(match[1]) : null,
    unexpired,
  };
}

const INLINE_CONTACT_RE =
  /\b(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}|P\.?\s*O\.?\s*Box\s+\d+.*|\d{1,5}\s+[A-Z0-9][A-Za-z0-9.\s]{2,40}\b(?:St|Ave|Rd|Dr|Ln|Way|Blvd|Ct|Pl|Trl|Hwy|Loop|Circle)\b.*)\b/giu;

function sanitizeCandidateName(raw: string): {
  readonly name: string | null;
  readonly droppedPersonal: boolean;
} {
  const collapsed = raw.replace(/\s+/gu, ' ').trim();
  const stripped = collapsed.replace(INLINE_CONTACT_RE, '').replace(/\s+/gu, ' ').trim();
  const hadPersonal = stripped !== collapsed || looksPersonal(collapsed);
  if (
    stripped === '' ||
    /^(?:none|no\s+filings?|no\s+candidates?|open|vacant|tbd|n\/a|-+)$/iu.test(stripped)
  ) {
    return { name: null, droppedPersonal: hadPersonal };
  }
  if (looksPersonal(stripped) || /\d{3,}/u.test(stripped) || stripped.includes('@')) {
    return { name: null, droppedPersonal: true };
  }
  // Drop trailing phone/email fragments if any remained after comma/pipe separators.
  const firstSegment = stripped.split(/\s+[|•]\s+/u)[0]?.trim() ?? '';
  if (firstSegment.length < 2 || !/\p{L}/u.test(firstSegment)) {
    return { name: null, droppedPersonal: hadPersonal };
  }
  return { name: firstSegment, droppedPersonal: hadPersonal };
}

function normaliseHref(href: string, baseUrl: string): string | null {
  try {
    const parsed = new URL(href.trim(), baseUrl);
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    if (parsed.protocol !== 'https:') return null;
    parsed.hash = '';
    const out = parsed.href;
    return SafeUrlSchema.safeParse(out).success ? out : null;
  } catch {
    return null;
  }
}

/** Discovers the 2027 school district filings `.xlsx` workbook link on Yellowstone County's page. */
export function discoverYellowstoneSchoolXlsxUrl(
  html: string,
  pageUrl: string = MT_YELLOWSTONE_CANDIDATES_URL,
): string | null {
  const $ = load(html);
  const candidates: { url: string; preferred: boolean }[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (href === undefined) return;
    const url = normaliseHref(href, pageUrl);
    if (url === null || !/\.xlsx?(?:$|\?)/iu.test(url)) return;
    const text = `${url} ${$(el).text()}`.toLowerCase();
    if (text.includes('school') && (text.includes('2027') || text.includes('filing'))) {
      candidates.push({ url, preferred: true });
    } else if (text.includes('filing')) {
      candidates.push({ url, preferred: false });
    }
  });
  return (candidates.find((c) => c.preferred) ?? candidates[0])?.url ?? null;
}

/** Discovers Flathead County's dynamically numbered 2027 school & special district filing PDF links. */
export function discoverFlatheadFilingPdfUrls(
  html: string,
  pageUrl: string = MT_FLATHEAD_CANDIDATES_URL,
): { readonly schoolPdfUrl: string | null; readonly specialDistrictPdfUrl: string | null } {
  const $ = load(html);
  let schoolPdfUrl: string | null = null;
  let specialDistrictPdfUrl: string | null = null;

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (href === undefined) return;
    const url = normaliseHref(href, pageUrl);
    if (url === null) return;
    const label = $(el).text().replace(/\s+/gu, ' ').trim();
    const haystack = `${label} ${url}`.toLowerCase();
    const isPdf =
      /\.pdf(?:$|\?)/iu.test(url) || haystack.includes('pdf') || haystack.includes('filing');
    if (!isPdf) return;
    if (schoolPdfUrl === null && haystack.includes('school') && haystack.includes('filing')) {
      schoolPdfUrl = url;
    } else if (
      specialDistrictPdfUrl === null &&
      haystack.includes('special') &&
      haystack.includes('district') &&
      haystack.includes('filing')
    ) {
      specialDistrictPdfUrl = url;
    }
  });

  return { schoolPdfUrl, specialDistrictPdfUrl };
}

/**
 * Parses Yellowstone County's multi-tab `2027SchoolDistrictFilings.xlsx` workbook (one tab per
 * school district), dropping home address, phone, and email columns in memory.
 */
export async function parseYellowstoneSchoolXlsx(
  bytes: Uint8Array,
  sourceUrl: string,
): Promise<MtCountySchoolFilingsResult> {
  const sheets = new Map<string, string[][]>();
  for await (const row of readXlsxSheets(Readable.from([Buffer.from(bytes)]), {})) {
    const list = sheets.get(row.sheet) ?? [];
    list.push(row.values.map(cleanCell));
    sheets.set(row.sheet, list);
  }

  const openings: MtSchoolFilingOpening[] = [];
  let personalFieldsDropped = 0;

  for (const [sheetName, rows] of sheets.entries()) {
    const trimmedSheet = sheetName.trim();
    if (trimmedSheet === '' || /^summary|notes|instructions$/iu.test(trimmedSheet)) continue;

    let headerIdx = -1;
    let colOffice = -1;
    let colTerm = -1;
    let colCandidate = -1;
    let colFiled = -1;
    let colOpenings = -1;
    const personalCols = new Set<number>();

    for (let i = 0; i < Math.min(rows.length, 10); i += 1) {
      const cells = rows[i] ?? [];
      const matches = cells.filter(
        (c) => CANDIDATE_HEADER_RE.test(c) || OFFICE_HEADER_RE.test(c) || TERM_HEADER_RE.test(c),
      ).length;
      if (matches >= 2) {
        headerIdx = i;
        cells.forEach((cell, idx) => {
          if (PERSONAL_HEADER_RE.test(cell)) {
            personalCols.add(idx);
          } else if (colCandidate === -1 && CANDIDATE_HEADER_RE.test(cell)) {
            colCandidate = idx;
          } else if (colOffice === -1 && OFFICE_HEADER_RE.test(cell)) {
            colOffice = idx;
          } else if (colTerm === -1 && TERM_HEADER_RE.test(cell)) {
            colTerm = idx;
          } else if (colFiled === -1 && FILED_DATE_HEADER_RE.test(cell)) {
            colFiled = idx;
          } else if (colOpenings === -1 && OPENINGS_HEADER_RE.test(cell)) {
            colOpenings = idx;
          }
        });
        break;
      }
    }

    if (headerIdx === -1) continue;

    const grouped = new Map<
      string,
      {
        officeTitle: string;
        termYears: number | null;
        unexpiredTerm: boolean;
        seatsOpen: number | null;
        candidates: MtSchoolFilingCandidate[];
      }
    >();

    for (let i = headerIdx + 1; i < rows.length; i += 1) {
      const cells = rows[i] ?? [];
      if (cells.every((c) => c === '')) continue;

      for (const colIdx of personalCols) {
        if ((cells[colIdx] ?? '') !== '') personalFieldsDropped += 1;
      }

      const rawOffice = colOffice >= 0 ? (cells[colOffice] ?? '') : 'School Trustee';
      const rawTerm = colTerm >= 0 ? (cells[colTerm] ?? '') : '';
      const rawCand = colCandidate >= 0 ? (cells[colCandidate] ?? '') : '';
      const rawFiled = colFiled >= 0 ? (cells[colFiled] ?? '') : '';
      const rawOpen = colOpenings >= 0 ? (cells[colOpenings] ?? '') : '';

      const term = parseTermYears(`${rawTerm} ${rawOffice}`);
      const officeTitle = rawOffice === '' ? 'School Trustee' : rawOffice;
      const openNum = /^\d+$/u.test(rawOpen) ? Number(rawOpen) : null;
      const groupKey = `${officeTitle.toLowerCase()}|${String(term.years ?? '')}|${String(term.unexpired)}`;

      let bucket = grouped.get(groupKey);
      if (bucket === undefined) {
        bucket = {
          officeTitle,
          termYears: term.years,
          unexpiredTerm: term.unexpired,
          seatsOpen: openNum,
          candidates: [],
        };
        grouped.set(groupKey, bucket);
      } else if (bucket.seatsOpen === null && openNum !== null) {
        bucket.seatsOpen = openNum;
      }

      if (rawCand !== '') {
        const sanitized = sanitizeCandidateName(rawCand);
        if (sanitized.droppedPersonal) personalFieldsDropped += 1;
        if (sanitized.name !== null) {
          bucket.candidates.push({
            name: sanitized.name,
            filedOn: parseIsoOrUsDate(rawFiled),
          });
        }
      }
    }

    for (const entry of grouped.values()) {
      openings.push({
        county: 'Yellowstone',
        state: 'MT',
        districtKind: 'school',
        districtName: trimmedSheet,
        officeTitle: entry.officeTitle,
        termYears: entry.termYears,
        unexpiredTerm: entry.unexpiredTerm,
        seatsOpen: entry.seatsOpen,
        filingOpensOn: MT_SCHOOL_FILING_OPEN_DATE,
        filingClosesOn: MT_SCHOOL_FILING_CLOSE_DATE,
        filingClosesTime: MT_SCHOOL_FILING_CLOSE_TIME,
        electionDate: MT_SCHOOL_ELECTION_DATE,
        candidates: entry.candidates,
        asListedByCounty: true,
        sourceUrl,
      });
    }
  }

  return {
    county: 'Yellowstone',
    sourceUrl,
    openings,
    personalFieldsDropped,
  };
}

/**
 * Parses text lines from Flathead County's 2027 School District or Special District Candidate
 * Filing PDF, storing open positions and terms first and candidate names after while stripping
 * home addresses, phones, and emails in memory.
 */
export function parseFlatheadFilingPdfLines(
  lines: readonly string[],
  opts: { readonly districtKind: MtDistrictFilingKind; readonly sourceUrl: string },
): MtCountySchoolFilingsResult {
  const openings: MtSchoolFilingOpening[] = [];
  let personalFieldsDropped = 0;

  let currentDistrict: string | null = null;
  let currentOpening: {
    officeTitle: string;
    termYears: number | null;
    unexpiredTerm: boolean;
    seatsOpen: number | null;
    candidates: MtSchoolFilingCandidate[];
  } | null = null;

  const flush = (): void => {
    if (currentDistrict === null || currentOpening === null) return;
    openings.push({
      county: 'Flathead',
      state: 'MT',
      districtKind: opts.districtKind,
      districtName: currentDistrict,
      officeTitle: currentOpening.officeTitle,
      termYears: currentOpening.termYears,
      unexpiredTerm: currentOpening.unexpiredTerm,
      seatsOpen: currentOpening.seatsOpen,
      filingOpensOn: MT_SCHOOL_FILING_OPEN_DATE,
      filingClosesOn: MT_SCHOOL_FILING_CLOSE_DATE,
      filingClosesTime: MT_SCHOOL_FILING_CLOSE_TIME,
      electionDate: MT_SCHOOL_ELECTION_DATE,
      candidates: currentOpening.candidates,
      asListedByCounty: true,
      sourceUrl: opts.sourceUrl,
    });
    currentOpening = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/gu, ' ').trim();
    if (line === '') continue;
    if (/^(?:2027\s+(?:school|special)\s+district|candidate\s+filing|page\s+\d+)/iu.test(line)) {
      continue;
    }
    if (PERSONAL_HEADER_RE.test(line) && CANDIDATE_HEADER_RE.test(line)) {
      continue;
    }

    // District header line (e.g. "Kalispell School District #5 — 2 Trustee Positions (3-year term)")
    const districtHeading =
      /^([A-Z][A-Za-z0-9'.&\-\s]{2,80}?\b(?:School\s+District|High\s+School\s+District|Elementary\s+District|Fire\s+District|Water(?:\s+and\s+Sewer)?\s+District|Sewer\s+District|Hospital\s+District|Cemetery\s+District)(?:\s*#?\s*\d+[A-Z]?)?)\b(.*)$/iu.exec(
        line,
      );
    if (districtHeading !== null && DISTRICT_HEADER_RE.test(line.split('|')[0] ?? '')) {
      flush();
      currentDistrict = districtHeading[1]?.trim() ?? null;
      const tail = districtHeading[2]?.trim() ?? '';
      const seatsMatch =
        /\b(\d+)\s+(?:open\s+)?(?:trustee|director|board|seat|position)s?\b/iu.exec(tail);
      const term = parseTermYears(tail);
      currentOpening = {
        officeTitle: opts.districtKind === 'school' ? 'School Trustee' : 'District Trustee',
        termYears: term.years,
        unexpiredTerm: term.unexpired,
        seatsOpen: seatsMatch?.[1] !== undefined ? Number(seatsMatch[1]) : null,
        candidates: [],
      };
      continue;
    }

    if (currentDistrict === null) continue;

    // Position/term sub-line (e.g. "1 Position - 2 Year Unexpired Term")
    const positionSub = /^(\d+)\s+(?:open\s+)?(?:trustee|director|seat|position)s?\b(.*)$/iu.exec(
      line,
    );
    if (positionSub !== null) {
      if (
        currentOpening !== null &&
        (currentOpening.seatsOpen !== null || currentOpening.candidates.length > 0)
      ) {
        flush();
      }
      const term = parseTermYears(positionSub[2] ?? '');
      currentOpening = {
        officeTitle: opts.districtKind === 'school' ? 'School Trustee' : 'District Trustee',
        termYears: term.years,
        unexpiredTerm: term.unexpired,
        seatsOpen: Number(positionSub[1]),
        candidates: [],
      };
      continue;
    }

    // Candidate line (may contain home address, phone, email, and filing date — drop PII in memory).
    const parts = line.split(/\s*(?:\t|\||;|\s{2,})\s*/u);
    const dateMatch = /\b(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})\b/u.exec(line);
    const filedOn = dateMatch?.[1] !== undefined ? parseIsoOrUsDate(dateMatch[1]) : null;
    const rawNamePart = (parts[0] ?? line)
      .replace(/\b(?:\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})\b/gu, '')
      .replace(
        /\b\d+\s+[A-Z][a-z]+(?:\s+[A-Za-z]+)*\s+(?:St|Ave|Rd|Dr|Ln|Way|Blvd|Ct|Pl|Loop)\b.*$/iu,
        '',
      )
      .trim();
    if (parts.length > 1 && parts.slice(1).some((p) => looksPersonal(p))) {
      personalFieldsDropped += 1;
    }
    const sanitized = sanitizeCandidateName(rawNamePart);
    if (sanitized.droppedPersonal) personalFieldsDropped += 1;
    if (sanitized.name !== null) {
      currentOpening ??= {
        officeTitle: opts.districtKind === 'school' ? 'School Trustee' : 'District Trustee',
        termYears: null,
        unexpiredTerm: false,
        seatsOpen: null,
        candidates: [],
      };
      currentOpening.candidates.push({ name: sanitized.name, filedOn });
    }
  }

  flush();

  return {
    county: 'Flathead',
    sourceUrl: opts.sourceUrl,
    openings,
    personalFieldsDropped,
  };
}

/** Fetches and parses Yellowstone and Flathead County 2027 school & special district filing sheets. */
export async function readMtCountySchoolFilings(ctx: RunContext): Promise<{
  readonly kind: 'ok' | 'fetch_error';
  readonly results: readonly MtCountySchoolFilingsResult[];
}> {
  const results: MtCountySchoolFilingsResult[] = [];
  const decoder = new TextDecoder('utf-8');

  const yPage = await fetchBody(ctx, MT_YELLOWSTONE_CANDIDATES_URL, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'MT',
  });
  if (yPage.kind === 'ok') {
    const xlsxUrl = discoverYellowstoneSchoolXlsxUrl(decoder.decode(yPage.bytes), yPage.finalUrl);
    if (xlsxUrl !== null) {
      const sheetRes = await fetchBody(ctx, xlsxUrl, {
        class: 'adapter',
        maxBytes: 10_000_000,
        state: 'MT',
      });
      if (sheetRes.kind === 'ok') {
        results.push(await parseYellowstoneSchoolXlsx(sheetRes.bytes, sheetRes.finalUrl));
      }
    }
  }

  const fPage = await fetchBody(ctx, MT_FLATHEAD_CANDIDATES_URL, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'MT',
  });
  if (fPage.kind === 'ok') {
    const pdfUrls = discoverFlatheadFilingPdfUrls(decoder.decode(fPage.bytes), fPage.finalUrl);
    for (const [kind, pdfUrl] of [
      ['school', pdfUrls.schoolPdfUrl],
      ['special_district', pdfUrls.specialDistrictPdfUrl],
    ] as const) {
      if (pdfUrl === null) continue;
      const pdfRes = await fetchBody(ctx, pdfUrl, {
        class: 'adapter',
        maxBytes: 10_000_000,
        state: 'MT',
      });
      if (pdfRes.kind === 'ok') {
        const pages = await pdfPageLines(pdfRes.bytes);
        const lines = pages.flat().map((line) => line.map((item) => item.str).join(' '));
        results.push(
          parseFlatheadFilingPdfLines(lines, { districtKind: kind, sourceUrl: pdfRes.finalUrl }),
        );
      }
    }
  }

  if (results.length === 0 && yPage.kind !== 'ok' && fPage.kind !== 'ok') {
    return { kind: 'fetch_error', results: [] };
  }
  return { kind: 'ok', results };
}

/**
 * Non-seating directory-registry wrapper for `readMtCountySchoolFilings`: active during the
 * Montana school trustee filing window (Dec 10–Feb 15) and NEVER emits candidate filings as
 * seated officeholders (`rows: []`).
 */
export async function readMtCountySchoolFilingsDirectory(ctx: RunContext): Promise<DirectoryRead> {
  if (ctx.today < MT_SCHOOL_FILING_OPEN_DATE || ctx.today > '2027-02-15') {
    return {
      kind: 'ok',
      directory: MT_COUNTY_SCHOOL_FILINGS_KEY,
      rows: [],
      counts: countsOf([], 0, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }
  const read = await readMtCountySchoolFilings(ctx);
  if (read.kind === 'fetch_error') {
    return readFailure(MT_COUNTY_SCHOOL_FILINGS_KEY, {
      kind: 'fetch_error',
      url: MT_YELLOWSTONE_CANDIDATES_URL,
    });
  }
  const summary = withoutContact(
    read.results.map(
      (r) =>
        `${r.county} County MT filings: ${String(r.openings.length)} openings, ${String(r.openings.reduce((sum, o) => sum + o.candidates.length, 0))} candidates (as listed by county)`,
    ),
  );
  return {
    kind: 'ok',
    directory: MT_COUNTY_SCHOOL_FILINGS_KEY,
    rows: [],
    counts: countsOf([], read.results.length, 0, summary.length),
    refused: [],
    failed: [],
    unreadLines: summary,
  };
}
