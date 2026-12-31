// Pure record parsers for New York special improvement districts (CR-65):
// 1. NSWCA (Nassau Suffolk Water Commissioners' Association) election news parser:
//    reads the incoming-year paragraph before the district list, handles wrapped line pairs and
//    district-first layouts, preserves generational suffixes, initials, and compound surnames,
//    and strictly excludes staff (secretaries, management treasurers, superintendents, counsel).
// 2. NYSLRS RS 2417-A / Standard Work Day and Reporting Resolution parser:
//    extracts ONLY elected title, official name, body, and exact ISO term date range; handles
//    two-line wrapped rows; drops staff IDs, pay, work records, signatures, contacts, and
//    appointed-only rows in memory.
// 3. NY Dept. of Taxation & Finance TBGF (Taxable Base Growth Factor) index & collision guard:
//    retains rows without numeric growth factors, normalizes full district labels within county
//    FIPS while preserving numbers/qualifiers, and flags state-code / normalized-name collisions
//    across counties.
//
// NOTE: Exported names intentionally avoid `load|fetch|read|parse|discover|extract|run|resolve|classify`
// prefixes because this module provides pure parsing helpers not yet wired to a live network runner.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { words } from './types.ts';

// ---------------------------------------------------------------------------------------------
// 1. NSWCA Election News Parser

export type NswcaElectionRecord = {
  readonly districtName: string;
  readonly commissionerName: string;
  readonly incomingYear: number | null;
  readonly roleTitle: string;
  readonly quote: string;
};

export type NswcaElectionNewsResult = {
  readonly incomingYear: number | null;
  readonly records: readonly NswcaElectionRecord[];
  readonly skippedStaff: readonly string[];
};

const NSWCA_STAFF_RE =
  /\b(?:district\s+secretary|secretary|management\s+treasurer|assistant\s+treasurer|district\s+treasurer|superintendent|business\s+manager|general\s+manager|counsel|attorney|engineer|clerk|administrator|office\s+manager|bookkeeper|accountant|staff)\b/iu;

const NSWCA_DISTRICT_RE =
  /\b(?:water\s+district|water\s+authority|improvement\s+district|water\s+supply\s+district)\b/iu;

const NSWCA_INCOMING_YEAR_RE =
  /\b(?:taking\s+office(?:\s+in)?|begin(?:ning)?\s+(?:their\s+)?terms?(?:\s+in)?|sworn\s+in\s+(?:for|in)|incoming|elected\s+(?:for|to\s+serve\s+beginning\s+in)|newly\s+elected(?:\s+for)?)\s+(?:january\s+(?:\d{1,2},?\s+)?)?(20\d{2})\b|\b(20\d{2})\s+(?:incoming|newly\s+elected|water)\s+commissioners?\b/iu;

const HONORIFIC_STRIP_RE = /^(?:hon(?:orable)?\.?|dr\.?|mr\.?|mrs\.?|ms\.?|commissioner)\s+/iu;

const PERSON_NAME_WITH_COMPOUNDS_RE =
  /^(?:[A-Z]\.(?:\s*[A-Z]\.)?|[A-Z][A-Za-z'’-]+)(?:\s+(?:[A-Z]\.?|[A-Z][A-Za-z'’-]+|de|del|della|der|di|du|da|la|le|van|von|st\.?|mac|mc|o'[A-Z][a-z]+)){1,5}(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV|V|VI))?$/u;

const NON_NAME_WORDS_RE =
  /\b(?:water|district|authority|election|elections|commissioner|commissioners|board|elected|re-?elected|county|nassau|suffolk|association|news|press|release|announcement|congratulates|january|december|term|terms|years?)\b/iu;

function cleanNswcaName(raw: string): string | null {
  let cleaned = words(raw)
    .replace(HONORIFIC_STRIP_RE, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(
      /\s*(?:re-?elected|elected|incumbent|unopposed|newly\s+elected|commissioner)\b.*$/iu,
      '',
    )
    .replace(/^[•·*\-–—:,\s]+|[•·*\-–—:,\s]+$/gu, '')
    .trim();
  // Normalize comma before generational suffix cleanly (`Blake J. Van Der Berg, Jr.` -> `Blake J. Van Der Berg Jr.`).
  cleaned = cleaned.replace(/,\s*(Jr\.?|Sr\.?|II|III|IV|V|VI)$/u, ' $1');
  if (cleaned === '' || looksPersonal(cleaned) || NSWCA_STAFF_RE.test(cleaned)) return null;
  if (NON_NAME_WORDS_RE.test(cleaned)) return null;
  if (!PERSON_NAME_WITH_COMPOUNDS_RE.test(cleaned)) return null;
  return cleaned;
}

function htmlOrPlainToLines(input: string): string[] {
  if (!input.trim().startsWith('<')) {
    return input
      .replace(/\r\n?/gu, '\n')
      .split('\n')
      .map(words)
      .filter((l) => l !== '');
  }
  const $ = load(input);
  $('script, style, noscript, nav, footer, header, a[href^="mailto:"], a[href^="tel:"]').remove();
  $('p, li, div, tr, br, h1, h2, h3, h4, h5, h6, td, th').each((_, el) => {
    $(el).prepend('\n').append('\n');
  });
  return $.root()
    .text()
    .split('\n')
    .map(words)
    .filter((l) => l !== '');
}

/**
 * Parses NSWCA election news articles/lists: reads the incoming-year intro paragraph before the
 * district list, handles wrapped line pairs and district-first layouts, preserves suffixes,
 * initials, and compound surnames, and excludes staff (secretary / management treasurer).
 */
export function nswcaElectionNewsRecords(input: string): NswcaElectionNewsResult {
  const lines = htmlOrPlainToLines(input);
  let incomingYear: number | null = null;
  const records: NswcaElectionRecord[] = [];
  const skippedStaff: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line === '' || looksPersonal(line)) continue;

    // Detect incoming-year paragraph before (or heading) the district list.
    if (incomingYear === null) {
      const ym = NSWCA_INCOMING_YEAR_RE.exec(line);
      const yStr = ym?.[1] ?? ym?.[2];
      if (yStr !== undefined) {
        incomingYear = Number(yStr);
      } else if (
        /\bdecember\s+\d{1,2},?\s+(20\d{2})\b/iu.test(line) &&
        !NSWCA_DISTRICT_RE.test(line)
      ) {
        const decYear = /\bdecember\s+\d{1,2},?\s+(20\d{2})\b/iu.exec(line)?.[1];
        if (decYear !== undefined) incomingYear = Number(decYear) + 1;
      }
    }

    if (!NSWCA_DISTRICT_RE.test(line)) continue;

    // Case 1: Single-line district-first (`Albertson Water District — Avery J. Van Der Berg Jr.`)
    //         or name-first (`Avery Quill, Albertson Water District`).
    const sep = /^(.+?)(?:\s*[:–—-]\s+|\s*:\s*|\s*\|\s*)(.+)$/u.exec(line);
    if (sep?.[1] !== undefined && sep[2] !== undefined) {
      const left = words(sep[1]);
      const right = words(sep[2]);
      if (NSWCA_DISTRICT_RE.test(left)) {
        if (NSWCA_STAFF_RE.test(right)) {
          skippedStaff.push(line);
          continue;
        }
        // Check if the surname/suffix wrapped onto the immediately following line.
        let rightCombined = right;
        const nextLine = lines[i + 1] ?? '';
        if (
          nextLine !== '' &&
          !NSWCA_DISTRICT_RE.test(nextLine) &&
          !looksPersonal(nextLine) &&
          !NSWCA_STAFF_RE.test(nextLine) &&
          /^(?:(?:de|del|della|der|di|la|le|van|von)\s+)?[A-Z][A-Za-z'’-]+(?:\s+(?:Jr\.?|Sr\.?|II|III|IV|V|VI))?$|^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/u.test(
            nextLine,
          ) &&
          cleanNswcaName(`${right} ${nextLine}`) !== null
        ) {
          rightCombined = `${right} ${nextLine}`;
          i += 1;
        }
        const name = cleanNswcaName(rightCombined);
        if (name !== null) {
          const key = `${left.toLowerCase()}|${name.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            records.push({
              districtName: left,
              commissionerName: name,
              incomingYear,
              roleTitle: 'Commissioner',
              quote: words(`${left} — ${name}`),
            });
          }
          continue;
        }
      } else if (NSWCA_DISTRICT_RE.test(right)) {
        if (NSWCA_STAFF_RE.test(left)) {
          skippedStaff.push(line);
          continue;
        }
        const name = cleanNswcaName(left);
        if (name !== null) {
          const key = `${right.toLowerCase()}|${name.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            records.push({
              districtName: right,
              commissionerName: name,
              incomingYear,
              roleTitle: 'Commissioner',
              quote: words(`${right} — ${name}`),
            });
          }
          continue;
        }
      }
    }

    // Case 2: Wrapped line pair — district on line i, commissioner name on line i+1 (and optional
    //         wrapped suffix/surname continuation on line i+2).
    const districtOnly = words(line.replace(/[:\-–—\s]+$/u, ''));
    if (districtOnly.length <= 80 && i + 1 < lines.length) {
      const next = lines[i + 1] ?? '';
      if (NSWCA_STAFF_RE.test(next)) {
        skippedStaff.push(`${districtOnly}: ${next}`);
        i += 1;
        continue;
      }
      if (!NSWCA_DISTRICT_RE.test(next) && !looksPersonal(next)) {
        let candidate = next;
        let consumed = 1;
        const next2 = lines[i + 2] ?? '';
        if (
          next2 !== '' &&
          !NSWCA_DISTRICT_RE.test(next2) &&
          !looksPersonal(next2) &&
          !NSWCA_STAFF_RE.test(next2) &&
          /^(?:(?:de|del|della|der|di|la|le|van|von)\s+)?[A-Z][A-Za-z'’-]+(?:\s+(?:Jr\.?|Sr\.?|II|III|IV|V|VI))?$|^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/u.test(
            next2,
          ) &&
          cleanNswcaName(`${next} ${next2}`) !== null
        ) {
          candidate = `${next} ${next2}`;
          consumed = 2;
        }
        const name = cleanNswcaName(candidate);
        if (name !== null) {
          const key = `${districtOnly.toLowerCase()}|${name.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            records.push({
              districtName: districtOnly,
              commissionerName: name,
              incomingYear,
              roleTitle: 'Commissioner',
              quote: words(`${districtOnly} — ${name}`),
            });
          }
          i += consumed;
        }
      }
    }
  }

  return { incomingYear, records, skippedStaff };
}

// ---------------------------------------------------------------------------------------------
// 2. NYSLRS RS 2417-A / Standard Work Day Resolution Parser

export type Rs2417aOfficialRecord = {
  readonly electedTitle: string;
  readonly officialName: string;
  readonly bodyName: string;
  readonly termStart: string;
  readonly termEnd: string;
};

export type Rs2417aResolutionResult = {
  readonly bodyName: string | null;
  readonly records: readonly Rs2417aOfficialRecord[];
  readonly skippedAppointedOrStaff: number;
};

const RS2417A_ELECTED_SECTION_RE = /^\s*elected\s+officials?\b/iu;
const RS2417A_APPOINTED_SECTION_RE = /^\s*appointed\s+officials?\b/iu;
const RS2417A_SIGNATURE_STOP_RE =
  /^\s*(?:i,\s+|secretary\s+of\s+the\s+governing\s+board|dated\s*:|state\s+of\s+new\s+york|county\s+of\s+|notary\s+public|affidavit|attest\s*:|certified\s+by|signature\s*:)/iu;

const RS2417A_APPOINTED_TITLE_RE =
  /\b(?:attorney|counsel|solicitor|secretary|clerk\s+to|district\s+clerk|superintendent|engineer|accountant|auditor|bookkeeper|manager|administrator|appointed|deputy|assistant|director\s+of|inspector|consultant|staff)\b/iu;

const RS2417A_ELECTED_TITLE_RE =
  /\b(?:(?:water|sewer|park|refuse|sanitation|public\s+parking|fire|improvement\s+district)\s+)?commissioner\b|\b(?:board\s+)?(?:chair(?:man|woman|person)?|vice[- ]?chair|president|trustee|supervisor)\b|\bfire\s+district\s+treasurer\b/iu;

const RS2417A_DATE_RANGE_RE =
  /(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})\s*(?:-|–|—|\bto\b|\bthrough\b|\bthru\b)\s*(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})/iu;

const RS2417A_BODY_RE =
  /\b(?:BE\s+IT\s+RESOLVED,?\s+that\s+the\s+|Standard\s+Work\s+Day\s+(?:and\s+Reporting\s+)?Resolution(?:\s+(?:for|of)\s+the\s+)?)([A-Z][A-Za-z0-9 .,'&-]+?(?:Water|Sewer|Park|Refuse|Sanitation|Public\s+Parking|Fire|Improvement)\s+District(?:\s+(?:No\.?\s*\d+|#\d+))?)/iu;

function toIsoDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return trimmed;
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/u.exec(trimmed);
  if (!mdy?.[1] || !mdy[2] || !mdy[3]) return null;
  const mm = Number(mdy[1]);
  const dd = Number(mdy[2]);
  const yy = mdy[3].length === 2 ? 2000 + Number(mdy[3]) : Number(mdy[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yy < 2000 || yy > 2050) return null;
  return `${String(yy)}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

function stripRs2417aStaffIdsAndWorkMetrics(raw: string): string {
  return words(
    raw
      // Drop last-4 SSN / NYSLRS registration numbers, tiers, pay, SWD hours, ROA decimals, N/A.
      .replace(/\b(?:0[A-Z]\d{6,}|\d{4}\s*(?:tier\s*\d)?|tier\s*\d)\b/giu, ' ')
      .replace(/\$[\d,]+(?:\.\d{2})?/gu, ' ')
      .replace(/\b\d{1,2}\.\d{2}\b/gu, ' ')
      .replace(
        /\b(?:N\/A|not\s+submitted|participates?\s+in\s+time\s+keeping|no\s+record)\b/giu,
        ' ',
      )
      .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/gu, ' ')
      .replace(/\S+@\S+/gu, ' '),
  );
}

/**
 * Extracts ONLY `(electedTitle, officialName, bodyName, termStart, termEnd)` from NYSLRS
 * RS 2417-A / Standard Work Day and Reporting Resolution text. Handles two-line wrapped rows
 * and drops staff IDs, pay, work records, signatures, contacts, and appointed-only rows in memory.
 */
export function rs2417aStandardWorkDayRecords(
  text: string,
  opts: { readonly bodyName?: string } = {},
): Rs2417aResolutionResult {
  const rawLines = text
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');

  let bodyName: string | null = opts.bodyName ? words(opts.bodyName) : null;
  if (bodyName === null) {
    const bm = RS2417A_BODY_RE.exec(text);
    if (bm?.[1] !== undefined) {
      bodyName = words(bm[1]);
    }
  }

  const records: Rs2417aOfficialRecord[] = [];
  const seen = new Set<string>();
  let section: 'unknown' | 'elected' | 'appointed' = 'unknown';
  let skippedAppointedOrStaff = 0;

  // Pre-merge two-line wrapped rows where line i has no date range and line i+1 carries the
  // continuation (name/title/date range) without starting a new section or signature block.
  const logicalRows: string[] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const cur = rawLines[i] ?? '';
    if (
      RS2417A_ELECTED_SECTION_RE.test(cur) ||
      RS2417A_APPOINTED_SECTION_RE.test(cur) ||
      RS2417A_SIGNATURE_STOP_RE.test(cur)
    ) {
      logicalRows.push(cur);
      continue;
    }
    const next = rawLines[i + 1];
    if (
      next !== undefined &&
      !RS2417A_DATE_RANGE_RE.test(cur) &&
      RS2417A_DATE_RANGE_RE.test(next) &&
      !RS2417A_ELECTED_SECTION_RE.test(next) &&
      !RS2417A_APPOINTED_SECTION_RE.test(next) &&
      !RS2417A_SIGNATURE_STOP_RE.test(next) &&
      !/^\s*(?:title|name|standard\s+work\s+day|current\s+term)\b/iu.test(cur)
    ) {
      // Join wrapped row onto one logical row without splitting a wrapped name across a pipe column.
      const joiner = cur.trimEnd().endsWith('|') || cur.trimEnd().endsWith('\t') ? ' ' : ' ';
      logicalRows.push(`${cur}${joiner}${next}`);
      i += 1;
      continue;
    }
    logicalRows.push(cur);
  }

  for (const row of logicalRows) {
    if (RS2417A_SIGNATURE_STOP_RE.test(row)) break;
    if (RS2417A_ELECTED_SECTION_RE.test(row)) {
      section = 'elected';
      continue;
    }
    if (RS2417A_APPOINTED_SECTION_RE.test(row)) {
      section = 'appointed';
      continue;
    }
    if (/^\s*(?:title|office)\b.*\b(?:name|official)\b/iu.test(row)) continue;

    const dateMatch = RS2417A_DATE_RANGE_RE.exec(row);
    if (dateMatch?.[1] === undefined || dateMatch[2] === undefined) continue;
    const termStart = toIsoDate(dateMatch[1]);
    const termEnd = toIsoDate(dateMatch[2]);
    if (termStart === null || termEnd === null || termStart > termEnd) continue;

    if (section === 'appointed') {
      skippedAppointedOrStaff += 1;
      continue;
    }

    // Isolate the prefix before the term-date column (or split by `|`, `\t`, or 2+ spaces).
    const beforeDates = row.slice(0, dateMatch.index).trim();
    const rawCols = (
      beforeDates.includes('|')
        ? beforeDates.split('|')
        : beforeDates.includes('\t')
          ? beforeDates.split('\t')
          : beforeDates.split(/\s{2,}/u)
    )
      .map((c) => words(c))
      .filter(
        (c) =>
          c !== '' &&
          !/^(?:6|7|8)(?:\.0+)?(?:\s*hrs?)?$/iu.test(c) &&
          !/^\d{4}$/u.test(c) &&
          !/^0[A-Z]\d{6,}$/iu.test(c),
      );

    let rawTitle = '';
    let rawName = '';
    if (rawCols.length >= 2) {
      // RS 2417-A standard columns: Title | Name (or Name | Title).
      const c0 = rawCols[0] ?? '';
      const c1 = rawCols[1] ?? '';
      if (RS2417A_ELECTED_TITLE_RE.test(c0) || RS2417A_APPOINTED_TITLE_RE.test(c0)) {
        rawTitle = c0;
        rawName = c1;
      } else if (RS2417A_ELECTED_TITLE_RE.test(c1) || RS2417A_APPOINTED_TITLE_RE.test(c1)) {
        rawTitle = c1;
        rawName = c0;
      } else {
        rawTitle = c0;
        rawName = c1;
      }
    } else if (rawCols.length === 1) {
      const single = stripRs2417aStaffIdsAndWorkMetrics(rawCols[0] ?? '');
      const titleMatch = RS2417A_ELECTED_TITLE_RE.exec(single);
      if (titleMatch !== null) {
        rawTitle = words(titleMatch[0]);
        rawName = words(single.replace(titleMatch[0], ' '));
      } else {
        skippedAppointedOrStaff += 1;
        continue;
      }
    } else {
      continue;
    }

    if (RS2417A_APPOINTED_TITLE_RE.test(rawTitle) || !RS2417A_ELECTED_TITLE_RE.test(rawTitle)) {
      skippedAppointedOrStaff += 1;
      continue;
    }

    const cleanedName = cleanNswcaName(stripRs2417aStaffIdsAndWorkMetrics(rawName));
    if (cleanedName === null) continue;
    const cleanedTitle = words(rawTitle);
    const resolvedBody = bodyName ?? 'Unknown Special District';

    const dedupKey = `${cleanedTitle.toLowerCase()}|${cleanedName.toLowerCase()}|${termStart}|${termEnd}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    records.push({
      electedTitle: cleanedTitle,
      officialName: cleanedName,
      bodyName: resolvedBody,
      termStart,
      termEnd,
    });
  }

  return { bodyName, records, skippedAppointedOrStaff };
}

// ---------------------------------------------------------------------------------------------
// 3. NY Dept. of Taxation & Finance TBGF Index & Cross-County Collision Guard

export type TbgfRawRow = {
  readonly countyFips: string;
  readonly countyName?: string;
  readonly stateCode: string;
  readonly districtLabel: string;
  readonly factor?: string | number | null;
};

export type TbgfIndexedDistrict = {
  readonly countyFips: string;
  readonly countyName: string | null;
  readonly stateCode: string;
  readonly rawLabel: string;
  /** Full normalized label scoped within county FIPS preserving numbers & qualifiers (`No. 1`, `Ext. 2`, `Joint`). */
  readonly normalizedLabel: string;
  readonly scopedKey: string;
  readonly numericFactor: number | null;
  readonly hasNumericFactor: boolean;
};

export type TbgfCollision = {
  readonly collisionKind: 'state_code' | 'normalized_name';
  readonly key: string;
  readonly countyFipsList: readonly string[];
  readonly entries: readonly TbgfIndexedDistrict[];
};

export type TbgfIndexResult = {
  readonly districts: readonly TbgfIndexedDistrict[];
  readonly collisions: readonly TbgfCollision[];
  readonly retainedWithoutFactor: number;
};

/**
 * Normalizes a TBGF special district label while strictly preserving district numbers and
 * qualifiers (`No. 1`, `Ext. 2`, `#3`, `Joint`, `Consolidated`, `Lighting`) so distinct districts
 * never collapse into one another.
 */
export function normalizeTbgfDistrictLabel(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\bdist\.?\b/gu, 'district')
    .replace(/\bext\.?\b/gu, 'extension')
    .replace(/\bno\.?\s*(\d+)\b/gu, 'no $1')
    .replace(/#\s*(\d+)\b/gu, 'no $1')
    .replace(/\bimp\.?\b/gu, 'improvement')
    .replace(/\bsan\.?\b/gu, 'sanitation')
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/[.,;]+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? '';
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function rowsFromTbgfInput(input: readonly TbgfRawRow[] | string): readonly TbgfRawRow[] {
  if (typeof input !== 'string') return input;
  const lines = input
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0] ?? '').map((h) => h.toLowerCase());
  const fipsIdx = headers.findIndex((h) => /county.?fips|fips/u.test(h));
  const countyIdx = headers.findIndex((h) => /county.?name|^county$/u.test(h));
  const codeIdx = headers.findIndex((h) => /state.?code|swis|muni.?code|code/u.test(h));
  let labelIdx = headers.findIndex((h) => /district|label|unit/u.test(h));
  if (labelIdx < 0) {
    labelIdx = headers.findIndex((h) => /^name$/u.test(h));
  }
  const factorIdx = headers.findIndex((h) => /factor|tbgf|growth/u.test(h));
  if (fipsIdx < 0 || codeIdx < 0 || labelIdx < 0) return [];

  const out: TbgfRawRow[] = [];
  for (const line of lines.slice(1)) {
    const cols = splitCsvLine(line);
    const countyFips = words(cols[fipsIdx] ?? '');
    const stateCode = words(cols[codeIdx] ?? '');
    const districtLabel = words(cols[labelIdx] ?? '');
    if (countyFips === '' || districtLabel === '') continue;
    out.push({
      countyFips,
      ...(countyIdx >= 0 && cols[countyIdx] ? { countyName: words(cols[countyIdx]) } : {}),
      stateCode,
      districtLabel,
      factor: factorIdx >= 0 ? (cols[factorIdx] ?? null) : null,
    });
  }
  return out;
}

/**
 * Builds the NY Tax & Finance TBGF special-district index and runs cross-county collision checks:
 * - Retains ALL rows even when the numeric growth factor is missing/blank/`N/A`/`*`;
 * - Normalizes full labels within county FIPS while preserving numbers and qualifiers;
 * - Flags state-code collisions and normalized-name collisions across counties.
 */
export function nyTbgfSpecialDistrictIndex(input: readonly TbgfRawRow[] | string): TbgfIndexResult {
  const rawRows = rowsFromTbgfInput(input);
  const districts: TbgfIndexedDistrict[] = [];
  const byScopedKey = new Set<string>();
  let retainedWithoutFactor = 0;

  for (const row of rawRows) {
    const countyFips = words(row.countyFips);
    const stateCode = words(row.stateCode);
    const rawLabel = words(row.districtLabel);
    if (countyFips === '' || rawLabel === '') continue;

    const normalizedLabel = normalizeTbgfDistrictLabel(rawLabel);
    const scopedKey = `${countyFips}|${normalizedLabel}`;
    if (byScopedKey.has(scopedKey)) continue;
    byScopedKey.add(scopedKey);

    let numericFactor: number | null = null;
    if (typeof row.factor === 'number' && Number.isFinite(row.factor)) {
      numericFactor = row.factor;
    } else if (typeof row.factor === 'string') {
      const cleaned = row.factor.trim();
      if (/^-?\d+(?:\.\d+)?$/u.test(cleaned)) {
        numericFactor = Number(cleaned);
      }
    }
    const hasNumericFactor = numericFactor !== null;
    if (!hasNumericFactor) retainedWithoutFactor += 1;

    districts.push({
      countyFips,
      countyName: row.countyName ? words(row.countyName) : null,
      stateCode,
      rawLabel,
      normalizedLabel,
      scopedKey,
      numericFactor,
      hasNumericFactor,
    });
  }

  const byStateCode = new Map<string, TbgfIndexedDistrict[]>();
  const byNormalizedName = new Map<string, TbgfIndexedDistrict[]>();
  for (const d of districts) {
    if (d.stateCode !== '') {
      const list = byStateCode.get(d.stateCode) ?? [];
      list.push(d);
      byStateCode.set(d.stateCode, list);
    }
    const nameList = byNormalizedName.get(d.normalizedLabel) ?? [];
    nameList.push(d);
    byNormalizedName.set(d.normalizedLabel, nameList);
  }

  const collisions: TbgfCollision[] = [];
  for (const [code, list] of byStateCode) {
    const counties = [...new Set(list.map((d) => d.countyFips))].sort();
    if (counties.length > 1) {
      collisions.push({
        collisionKind: 'state_code',
        key: code,
        countyFipsList: counties,
        entries: list,
      });
    }
  }
  for (const [name, list] of byNormalizedName) {
    const counties = [...new Set(list.map((d) => d.countyFips))].sort();
    if (counties.length > 1) {
      collisions.push({
        collisionKind: 'normalized_name',
        key: name,
        countyFipsList: counties,
        entries: list,
      });
    }
  }

  return { districts, collisions, retainedWithoutFactor };
}
