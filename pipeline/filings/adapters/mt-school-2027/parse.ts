// Montana 2027 school trustee filing parsers (Yellowstone County Excel filing workbook
// `2027SchoolDistrictFilings.xlsx` and district clerk election notices such as Grass Range).
//
// Statutory calendar (MCA 20-3-305(3)(b), MCA 20-3-313, 2027 OPI School Election Calendar):
// - Regular filing opens: 2026-12-10
// - Regular filing & withdrawal close: 2027-02-08 at 5:00 p.m. local
// - Write-in declaration close: 2027-03-01 at 5:00 p.m. local (never reopens ordinary withdrawal!)
// - Ballot certification: 2027-03-25
// - Cancellation by acclamation notice: 2027-04-02
// - Regular school election day: 2027-05-04
// - Canvass deadline: 2027-05-28
//
// Critical guards:
// - Excludes struck-through cells and hidden rows from active candidate filings.
// - Never infers zero candidates from a blank county worksheet tab (county workbooks may lag
//   district clerk filings; marks blank tabs as `blank_tab_verify_district_clerk`).
// - Distinguishes 3-year regular, 2-year unexpired, and 1-year unexpired openings.
// - Excludes mill-levy / general-fund ballot measures (e.g. Grass Range High School General Fund
//   levy resolution) from trustee seat counts.
// - Strips personal contact details and rejects non-name strings.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import ExcelJS from 'exceljs';

export const MT_YELLOWSTONE_2027_WORKBOOK_URL =
  'https://www.yellowstonecountymt.gov/Elections/Candidates/Filings/2027SchoolDistrictFilings.xlsx';

export const MT_SCHOOL_2027_CALENDAR = Object.freeze({
  filingOpens: '2026-12-10',
  regularCloses: '2027-02-08',
  withdrawalCloses: '2027-02-08',
  withdrawalCloseTimeLocal: '17:00',
  writeInCloses: '2027-03-01',
  writeInCloseTimeLocal: '17:00',
  ballotCertification: '2027-03-25',
  cancellationNotice: '2027-04-02',
  electionDate: '2027-05-04',
  canvassBy: '2027-05-28',
});

export type MtSchoolOpening = {
  readonly tabTitle: string;
  readonly districtLabel: string;
  readonly positionLabel: string;
  readonly openings: number;
  readonly termYears: 1 | 2 | 3;
  readonly unexpired: boolean;
  readonly electionDate: string;
  readonly locator: string;
};

export type MtSchoolCandidateFiling = {
  readonly tabTitle: string;
  readonly candidateName: string;
  readonly positionLabel: string;
  readonly termYears: 1 | 2 | 3;
  readonly electionDate: string;
  readonly status: 'listed_on_county_worksheet';
  readonly scopeNote: 'county_list_may_lag_district_clerk';
  readonly locator: string;
};

export type MtSchoolTabSummary = {
  readonly tabTitle: string;
  readonly totalOpenings: number;
  readonly observedCandidates: number;
  readonly watchStatus: 'county_list_verify_district_clerk' | 'blank_tab_verify_district_clerk';
};

export type ParsedMtYellowstoneWorkbook = {
  readonly openings: readonly MtSchoolOpening[];
  readonly candidates: readonly MtSchoolCandidateFiling[];
  readonly tabs: readonly MtSchoolTabSummary[];
  readonly skippedStruckOrHidden: number;
};

function cleanText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'object' && 'richText' in raw && Array.isArray(raw.richText)) {
    const parts = (raw.richText as readonly { text?: unknown }[]).map((p) =>
      typeof p.text === 'string' ? p.text : '',
    );
    return parts.join('').replace(/\s+/gu, ' ').trim();
  }
  if (typeof raw === 'object' && 'text' in raw && typeof raw.text === 'string') {
    return raw.text.replace(/\s+/gu, ' ').trim();
  }
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    return String(raw).replace(/\s+/gu, ' ').trim();
  }
  return '';
}

function parsePositionLabel(val: string, isBillings: boolean, rowNum: number): string {
  if (isBillings) {
    if (/SMD\s*#?\s*4/iu.test(val) || rowNum === 4) return 'Elementary SMD #4';
    if (/SMD\s*#?\s*6/iu.test(val) || rowNum === 5) return 'Elementary SMD #6';
    if (/High\s+School\s+District\s+A/iu.test(val) || rowNum === 6) return 'High School District A';
  }
  if (/Elem\/HS/iu.test(val)) return 'elementary/high school';
  if (/K-12/iu.test(val)) return 'K-12';
  if (/Elementary|Elem\b/iu.test(val)) return 'elementary';
  return 'board';
}

function matchBillingsContest(
  contests: readonly MtSchoolOpening[],
  positionCell: string,
): MtSchoolOpening | null {
  const norm = positionCell.replace(/\s+/gu, '').toUpperCase();
  for (const c of contests) {
    const cNorm = c.positionLabel.replace(/\s+/gu, '').toUpperCase();
    if (norm !== '' && cNorm.includes(norm)) return c;
  }
  return contests.length === 1 ? (contests[0] ?? null) : null;
}

const VALID_CANDIDATE_NAME_RE = /^[A-Za-z'’.-]+(?: [A-Za-z'’.-]+){1,4}$/u;

/**
 * Parses a Montana Yellowstone County 2027 School District Filings `.xlsx` workbook buffer
 * (cover sheet + visible `#<number>` district tabs) into structured openings, candidate filings,
 * and per-tab watch statuses.
 */
export async function parseMtYellowstoneSchoolWorkbook(
  buffer: Uint8Array,
): Promise<ParsedMtYellowstoneWorkbook | null> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(
      buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
    );
  } catch {
    return null;
  }

  const openings: MtSchoolOpening[] = [];
  const candidates: MtSchoolCandidateFiling[] = [];
  const tabs: MtSchoolTabSummary[] = [];
  let skippedStruckOrHidden = 0;

  for (const sheet of workbook.worksheets) {
    if (sheet.state !== 'visible') continue;
    const tabTitle = sheet.name.trim();
    if (!/^[A-Za-z ]+#\d+J?$/u.test(tabTitle)) continue;

    const a1 = cleanText(sheet.getCell('A1').value);
    if (!/TRUSTEES/iu.test(a1)) continue;

    const districtLabel = tabTitle.split('#')[0]?.trim() ?? tabTitle;
    const isBillings = /^billings\b/iu.test(districtLabel);

    let headerRow = -1;
    let footerRow = sheet.rowCount + 1;
    for (let r = 1; r <= sheet.rowCount; r++) {
      const val = cleanText(sheet.getCell(r, 1).value);
      if (headerRow < 0 && /^CANDIDATE\s+NAME$/iu.test(val)) {
        headerRow = r;
      } else if (headerRow > 0 && /^For\s+up-to-date/iu.test(val)) {
        footerRow = r;
        break;
      }
    }
    if (headerRow < 0) continue;

    const tabContests: MtSchoolOpening[] = [];
    for (let r = 2; r < headerRow; r++) {
      const val = cleanText(sheet.getCell(r, 2).value);
      if (val === '' || !/trustee/iu.test(val)) continue;
      const yrsMatch = /\b([1-3])-year\b/iu.exec(val);
      if (!yrsMatch?.[1]) continue;
      const termYears = Number(yrsMatch[1]) as 1 | 2 | 3;
      const cntMatch = /\(([1-3])\)/u.exec(val);
      const count = isBillings ? 1 : cntMatch?.[1] ? Number(cntMatch[1]) : 1;
      const contest: MtSchoolOpening = {
        tabTitle,
        districtLabel,
        positionLabel: parsePositionLabel(val, isBillings, r),
        openings: count,
        termYears,
        unexpired: /\bunexpired\b/iu.test(val),
        electionDate: MT_SCHOOL_2027_CALENDAR.electionDate,
        locator: `B${String(r)}`,
      };
      tabContests.push(contest);
      openings.push(contest);
    }

    if (tabContests.length === 0) continue;

    let observedCandidates = 0;
    for (let r = headerRow + 1; r < footerRow; r++) {
      const row = sheet.getRow(r);
      const cell = sheet.getCell(r, 1);
      const rawName = cleanText(cell.value);
      if (rawName === '') continue;

      const font = cell.font as Partial<ExcelJS.Font> | undefined;
      if (row.hidden || font?.strike === true) {
        skippedStruckOrHidden++;
        continue;
      }
      if (looksPersonal(rawName) || !VALID_CANDIDATE_NAME_RE.test(rawName)) continue;

      const posCell = cleanText(sheet.getCell(r, 2).value);
      const matched = isBillings
        ? matchBillingsContest(tabContests, posCell)
        : (tabContests[0] ?? null);
      if (matched === null) continue;

      observedCandidates++;
      candidates.push({
        tabTitle,
        candidateName: rawName,
        positionLabel: matched.positionLabel,
        termYears: matched.termYears,
        electionDate: MT_SCHOOL_2027_CALENDAR.electionDate,
        status: 'listed_on_county_worksheet',
        scopeNote: 'county_list_may_lag_district_clerk',
        locator: cell.address,
      });
    }

    tabs.push({
      tabTitle,
      totalOpenings: tabContests.reduce((acc, c) => acc + c.openings, 0),
      observedCandidates,
      watchStatus:
        observedCandidates > 0
          ? 'county_list_verify_district_clerk'
          : 'blank_tab_verify_district_clerk',
    });
  }

  return { openings, candidates, tabs, skippedStruckOrHidden };
}

export type ParsedMtDistrictNotice = {
  readonly openings: readonly {
    readonly positionLabel: string;
    readonly openings: number;
    readonly termYears: 1 | 2 | 3;
    readonly unexpired: boolean;
  }[];
  readonly ignoredLevyMeasures: number;
  readonly filingCloseMentioned: string | null;
  readonly writeInCloseMentioned: string | null;
};

/**
 * Parses a Montana local school district election resolution notice (such as Grass Range
 * Elementary District 27), extracting trustee seat openings while strictly ignoring companion
 * general-fund / mill-levy ballot resolutions.
 */
export function parseMtDistrictElectionNoticeHtml(html: string): ParsedMtDistrictNotice {
  const $ = load(html);
  const fullText = $.text().replace(/\s+/gu, ' ').trim();
  const blocks = $('p, li, div, h2, h3, tr')
    .toArray()
    .map((el) => $(el).text().replace(/\s+/gu, ' ').trim())
    .filter((t) => t.length > 0 && t.length <= 400);

  const openings: {
    readonly positionLabel: string;
    readonly openings: number;
    readonly termYears: 1 | 2 | 3;
    readonly unexpired: boolean;
  }[] = [];
  const seenKeys = new Set<string>();
  let ignoredLevyMeasures = 0;

  for (const text of blocks) {
    if (
      /\b(?:general\s+fund|mill\s+levy|building\s+reserve|bond\s+levy|levy\s+election)\b/iu.test(
        text,
      ) &&
      !/\btrustees?\b/iu.test(text)
    ) {
      ignoredLevyMeasures++;
      continue;
    }
    const trusteeMatch =
      /\((\d)\)\s+trustees?\b.*?\b(one|two|three|1|2|3)[- ]year\b/iu.exec(text) ??
      /\b(one|two|three|1|2|3)[- ]year\b.*?\((\d)\)\s+trustees?\b/iu.exec(text);
    if (!trusteeMatch) continue;

    const rawCount = /\(\d\)/.test(trusteeMatch[0])
      ? (/\((\d)\)/.exec(trusteeMatch[0])?.[1] ?? '1')
      : '1';
    const rawYrs =
      /\b(one|two|three|1|2|3)[- ]year\b/iu.exec(trusteeMatch[0])?.[1]?.toLowerCase() ?? '3';
    const termYears: 1 | 2 | 3 =
      rawYrs === 'one' || rawYrs === '1' ? 1 : rawYrs === 'two' || rawYrs === '2' ? 2 : 3;
    const count = Number(rawCount);
    const label = /\belementary\b/iu.test(text)
      ? 'elementary'
      : /\bhigh\s+school\b/iu.test(text)
        ? 'high school'
        : 'board';
    const unexpired = /\bunexpired\b/iu.test(text);
    const key = `${label}|${String(count)}|${String(termYears)}|${String(unexpired)}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    openings.push({ positionLabel: label, openings: count, termYears, unexpired });
  }

  const filingCloseMentioned = /February\s+8,\s+2027/iu.test(fullText) ? '2027-02-08' : null;
  const writeInCloseMentioned = /March\s+1,\s+2027/iu.test(fullText) ? '2027-03-01' : null;
  return { openings, ignoredLevyMeasures, filingCloseMentioned, writeInCloseMentioned };
}
