// Kansas township clerk reader from official county general-election legal notices
// published under K.S.A. 25-105 on the Kansas Press Association public-notice portal
// (`kansaspublicnotices.com`).
//
// Invariants enforced here:
// 1. Always uses the paper publication date (`asOf`), never the day of reading (`readOn`).
// 2. A notice lists candidates, not certified winners: only townships with exactly one listed
//    clerk candidate qualify, and ONLY on or after the statutory handover date (`2027-01-11`,
//    second Monday in January under K.S.A. 80-104), with explicit basis
//    `"only candidate on the ballot"`. Contested races (2+ candidates) and empty filings
//    (`No Filing`, `None filed`, etc.) are never emitted.
// 3. Cross-county newspaper guard: county is always resolved from the notice text itself, never
//    from the newspaper's publication county. Multi-county newspaper pages are split per notice.
// 4. Verified canvass declinations (e.g., Linn township, Washington County) are explicitly
//    excluded and never seated from the ballot notice.
// 5. All street addresses, PO boxes, ZIP codes, cities, and phones printed beside candidates are
//    stripped in memory; any row still carrying personal contact data is dropped.
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import {
  KS_COUNTY_FIPS,
  SOLE_CANDIDATE_BALLOT_BASIS,
  canonicalKsCounty,
  evaluateBallotNoticeCandidate,
  isValidPaperDate,
  ksCountyFips,
  resolveNoticeCounty,
  resolvePaperDate,
} from '../dated-papers.ts';
import { KS_CLERK_NEXT_TERM_END, KS_CLERK_NEXT_TERM_START } from './ks-townships.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const KS_PUBLIC_NOTICES_BASE_URL = 'https://kansaspublicnotices.com/';
export const KS_PUBLIC_NOTICES_SEARCH_URL = 'https://kansaspublicnotices.com/index.php/main/search';
export const KS_2026_GENERAL_ELECTION_DATE = '2026-11-03';
export const KS_BALLOT_NOTICE_BASIS = SOLE_CANDIDATE_BALLOT_BASIS;

export const KS_BALLOT_NOTICES: DirectorySource = {
  key: 'ks-ballot-notices',
  state: 'KS',
  name: 'Kansas County General Election Notices (Township Clerks)',
  publisher: 'Kansas County Election Officers via Kansas Press Association Public Notices',
  url: KS_PUBLIC_NOTICES_BASE_URL,
  hosts: ['kansaspublicnotices.com'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Statutory K.S.A. 25-105 county notices of general election; extracts only office, township, candidate name, paper date, and source URL without retaining addresses or full notice text.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'holder', 'termStart', 'termEnd', 'asOf'],
  notes:
    'Reads statutory K.S.A. 25-105 county general-election notices from kansaspublicnotices.com, restores multi-column newspaper PDF reading order, verifies notice county against paper county, and qualifies sole-candidate township clerks from January 11, 2027 with basis "only candidate on the ballot".',
};

export type KsBallotNoticeFeed = {
  readonly county: string;
  readonly paper: string;
  readonly paperDate: string;
  readonly url: string;
};

/**
 * Verified official November 3, 2026 county general-election notice files published under
 * K.S.A. 25-105 on `kansaspublicnotices.com`. Notice county is still independently verified from
 * each notice's own text on every read.
 */
export const KS_2026_BALLOT_NOTICE_FEEDS: readonly KsBallotNoticeFeed[] = Object.freeze([
  {
    county: 'Allen',
    paper: 'Humboldt Union',
    paperDate: '2026-10-15',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/37368-2026-10-15_1002.pdf',
  },
  {
    county: 'Barton',
    paper: 'Great Bend Tribune',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31261-2026-10-01_1001.pdf',
  },
  {
    county: 'Chautauqua',
    paper: 'Prairie Star',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/33357-2026-10-01_1003.pdf',
  },
  {
    county: 'Decatur',
    paper: 'High Plains News',
    paperDate: '2026-10-14',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/30886-2026-10-14_1005.pdf',
  },
  {
    county: 'Edwards',
    paper: 'Edwards Co. Sentinel',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31171-2026-10-01_1005.pdf',
  },
  {
    county: 'Ellis',
    paper: 'Hays Daily News',
    paperDate: '2026-10-03',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31288-2026-10-03_1001.txt',
  },
  {
    county: 'Ellsworth',
    paper: 'Ellsworth Co. Independent/Reporter',
    paperDate: '2026-09-24',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31186-2026-09-24_1009.txt',
  },
  {
    county: 'Gove',
    paper: 'Gove Co. Advocate',
    paperDate: '2026-10-29',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31255-2026-10-29_1001.pdf',
  },
  {
    county: 'Greenwood',
    paper: 'Madison News',
    paperDate: '2026-10-09',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31471-2026-10-09_1001.txt',
  },
  {
    county: 'Hamilton',
    paper: 'Syracuse Journal',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31705-2026-10-01_1002.pdf',
  },
  {
    county: 'Jefferson',
    paper: 'Vindicator',
    paperDate: '2026-10-29',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/32747-2026-10-29_1001.pdf',
  },
  {
    county: 'Leavenworth',
    paper: 'Leavenworth Times',
    paperDate: '2026-09-30',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/32429-2026-09-30_1006.txt',
  },
  {
    county: 'Logan',
    paper: 'Oakley Graphic',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31549-2026-10-01_1001.pdf',
  },
  {
    county: 'Marshall',
    paper: 'Marysville Advocate',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31486-2026-10-01_1005.pdf',
  },
  {
    county: 'Mitchell',
    paper: 'Beloit Call',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31060-2026-10-01_1002.pdf',
  },
  {
    county: 'Morris',
    paper: 'Council Grove Republican',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31138-2026-10-01_1001.pdf',
  },
  {
    county: 'Nemaha',
    paper: 'Sabetha Herald',
    paperDate: '2026-09-30',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/32636-2026-09-30_1003.pdf',
  },
  {
    county: 'Neosho',
    paper: 'Erie Record',
    paperDate: '2026-10-02',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/32195-2026-10-02_1001.pdf',
  },
  {
    county: 'Norton',
    paper: 'High Plains News',
    paperDate: '2026-09-30',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/30886-2026-09-30_1009.pdf',
  },
  {
    county: 'Osage',
    paper: 'Osage County Herald-Chronicle',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/39234-2026-10-01_1005.pdf',
  },
  {
    county: 'Pawnee',
    paper: "Larned's Tiller & Toiler",
    paperDate: '2026-09-24',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31423-2026-09-24_1001.pdf',
  },
  {
    county: 'Pratt',
    paper: 'Tri-County Tribune',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/36354-2026-10-01_1007.txt',
  },
  {
    county: 'Republic',
    paper: 'Belleville Telescope',
    paperDate: '2026-10-15',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31057-2026-10-15_1003.pdf',
  },
  {
    county: 'Rice',
    paper: 'Sterling Bulletin',
    paperDate: '2026-10-08',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31696-2026-10-08_1002.pdf',
  },
  {
    county: 'Rooks',
    paper: 'Stockton Sentinel',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31699-2026-10-01_1002.pdf',
  },
  {
    county: 'Rush',
    paper: 'Rush Co. News',
    paperDate: '2026-09-30',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31627-2026-09-30_1003.pdf',
  },
  {
    county: 'Wabaunsee',
    paper: 'Wabaunsee Co. Signal - Enterprise',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31750-2026-10-01_1007.pdf',
  },
  {
    county: 'Wallace',
    paper: 'Western Times',
    paperDate: '2026-10-22',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31780-2026-10-22_1003.pdf',
  },
  {
    county: 'Washington',
    paper: 'Washington Co. News',
    paperDate: '2026-10-01',
    url: 'https://kansaspublicnotices.com/KSLegals/2026/31762-2026-10-01_1002.pdf',
  },
]);

/**
 * Townships where the sole November 2026 ballot candidate is verified to have declined the office
 * at canvass (keyed as `<county_fips>|<normalized_township>`). These seats stay empty of the
 * ballot-notice source.
 *
 * - Washington County (`20201`), Linn township: sole clerk candidate already served as township
 *   treasurer, declined the clerkship in November 2026, and the county board approved another
 *   appointee.
 */
export const KS_BALLOT_DECLINED_SEATS: ReadonlySet<string> = new Set(['20201|linn']);

const NUMBER_WORDS: Readonly<Record<string, string>> = Object.freeze({
  one: '1',
  first: '1',
  two: '2',
  second: '2',
  three: '3',
  third: '3',
  four: '4',
  fourth: '4',
  five: '5',
  fifth: '5',
  six: '6',
  sixth: '6',
  seven: '7',
  seventh: '7',
  eight: '8',
  eighth: '8',
  nine: '9',
  ninth: '9',
  ten: '10',
  tenth: '10',
  eleven: '11',
  eleventh: '11',
  twelve: '12',
  twelfth: '12',
});

/**
 * Normalizes a Kansas township name printed on an election notice to match Census township naming:
 * - Numbered townships (`Township 8`, `Twp #8`, `Township No. 8`, `Township Eight`, `Number 8`,
 *   `No. 8`, `#8`, `8`, `Eight`) normalize to `Number 8`.
 * - Strips trailing `Township` / `Twp.` suffix and precinct sub-numbers (`#1`, `#2` on
 *   `LaCrosse-Brookdale #1`).
 * - Repairs known notice typos (`Charlestion` -> `Charleston`, `LaCrosse` -> `La Crosse`).
 */
export function normalizeKsTownshipName(raw: string): string {
  let text = words(raw)
    .replace(/^for\s+/iu, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\b(?:township|twp\.?)\s+clerk\b/iu, '')
    .replace(/\bclerk\b$/iu, '')
    .replace(/^[:;,.\-–—\s]+|[:;,.\-–—\s]+$/gu, '');
  text = words(text);

  // Numbered township forms: "Township 8", "Township #8", "Township No. 8", "Township Eight",
  // "Number 8", "No. 8", "#8", "8", "Eight".
  const numbered =
    /^(?:(?:township|twp\.?)\s+)?(?:(?:number|no\.?)\s*|#\s*)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)(?:\s+(?:township|twp\.?))?$/iu.exec(
      text,
    );
  if (numbered?.[1]) {
    const token = numbered[1].toLowerCase();
    const digit = /^\d+$/u.test(token) ? String(Number(token)) : NUMBER_WORDS[token];
    if (digit) return `Number ${digit}`;
  }

  text = text
    .replace(/\s+(?:township|twp\.?)$/iu, '')
    .replace(/^township\s+/iu, '')
    .replace(/\s+#\d+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();

  if (text === '') return '';
  // Normalize ALL-CAPS or jitter-case headings to Title Case while preserving Mc/St/hyphenated forms.
  const isAllUpper = text === text.toUpperCase() && /[A-Z]/u.test(text);
  const isJitterCase = /[a-z][A-Z]/u.test(text) && !/\bMc[A-Z]/u.test(text);
  if (isAllUpper || isJitterCase) {
    text = text
      .toLowerCase()
      .replace(/(^|[\s-])([a-z])/gu, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`)
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }
  return text
    .replace(/\bLaCrosse\b/giu, 'La Crosse')
    .replace(/\bCharlestion\b/giu, 'Charleston')
    .replace(/\bMillcreek\b/giu, 'Mill Creek')
    .replace(/\bSt\.?\s+/giu, 'St ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** True when the given `(county, township)` clerk seat is in the verified canvass-declined set. */
export function isKsBallotDeclinedSeat(county: string, township: string): boolean {
  const fips = ksCountyFips(county);
  if (!fips) return false;
  const normTown = normalizeKsTownshipName(township).toLowerCase();
  return KS_BALLOT_DECLINED_SEATS.has(`${fips}|${normTown}`);
}

/** Positioned PDF text span including rendered width for column-gutter reconstruction. */
export type PdfSpanItem = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly str: string;
};

/** Extracts positioned PDF text spans (x, y, width, str) from PDF bytes via `unpdf`. */
export async function pdfSpanItems(bytes: Uint8Array): Promise<PdfSpanItem[][]> {
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const pages: PdfSpanItem[][] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    const out: PdfSpanItem[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = words(item.str);
      if (str === '') continue;
      const transform = item.transform as number[];
      const rawWidth = (item as { width?: number }).width;
      out.push({
        x: Math.round(transform[4] ?? 0),
        y: Math.round(transform[5] ?? 0),
        w: Math.max(1, Math.round(rawWidth && rawWidth > 0 ? rawWidth : str.length * 4)),
        str,
      });
    }
    pages.push(out);
  }
  return pages;
}

function groupColumnLines(col: readonly PdfSpanItem[]): string[] {
  const sorted = [...col].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfSpanItem[][] = [];
  for (const item of sorted) {
    const last = lines.at(-1);
    if (last && Math.abs((last[0]?.y ?? 0) - item.y) <= 4) {
      last.push(item);
    } else {
      lines.push([item]);
    }
  }
  return lines
    .map((line) =>
      words(
        line
          .sort((a, b) => a.x - b.x)
          .map((item) => item.str)
          .join(' '),
      ),
    )
    .filter((line) => line !== '');
}

/**
 * Restores multi-column newspaper reading order from positioned PDF spans by detecting vertical
 * column gutters and reading each column top-to-bottom, left-to-right.
 */
export function ksNoticeColumnLines(items: readonly PdfSpanItem[]): string[] {
  if (items.length === 0) return [];
  // Remove stray column-edge hyphen artifacts ("-") before column grouping.
  const cleaned = items.filter((i) => !/^[-–—•·|]$/u.test(i.str));
  if (cleaned.length === 0) return [];
  const minX = Math.min(...cleaned.map((i) => i.x));
  const maxX = Math.max(...cleaned.map((i) => i.x + i.w));
  const pageWidth = maxX - minX;
  if (pageWidth < 240) return groupColumnLines(cleaned);

  // Detect column start positions from left-edge histogram (works even when headlines span gutters).
  const binSize = 10;
  const binCount = Math.ceil((maxX + 20) / binSize);
  const leftBins = new Int32Array(binCount);
  const occ = new Int32Array(Math.ceil(maxX) + 4);

  for (const item of cleaned) {
    const b = Math.max(0, Math.min(binCount - 1, Math.floor(item.x / binSize)));
    leftBins[b] = (leftBins[b] ?? 0) + 1;
    if (item.w <= pageWidth * 0.34) {
      const x0 = Math.max(0, Math.floor(item.x));
      const x1 = Math.min(occ.length - 1, Math.ceil(item.x + item.w));
      for (let x = x0; x < x1; x++) occ[x] = (occ[x] ?? 0) + 1;
    }
  }

  // First try occupancy valleys (clean gutters with very few crossing spans).
  let peakOcc = 0;
  for (let x = 0; x < occ.length; x++) {
    const v = occ[x] ?? 0;
    if (v > peakOcc) peakOcc = v;
  }
  const valleyThresh = Math.max(2, Math.floor(peakOcc * 0.06));
  const valleyCuts: number[] = [];
  let runStart = -1;
  for (let x = Math.floor(minX + 50); x <= Math.ceil(maxX - 50); x++) {
    if ((occ[x] ?? 0) <= valleyThresh) {
      if (runStart < 0) runStart = x;
    } else {
      if (runStart >= 0 && x - runStart >= 3) {
        valleyCuts.push(Math.round((runStart + x) / 2));
      }
      runStart = -1;
    }
  }

  // Also detect strong left-edge column anchors (e.g. 6-column broadsheets where a rule crosses).
  const minPeakCount = Math.max(18, Math.floor(cleaned.length * 0.045));
  const leftAnchors: number[] = [];
  for (let b = 0; b < binCount; b++) {
    const count = (leftBins[b] ?? 0) + (leftBins[b + 1] ?? 0);
    if (count < minPeakCount) continue;
    const x = b * binSize;
    const prev = leftAnchors.at(-1);
    if (prev === undefined || x - prev >= 105) {
      leftAnchors.push(x);
    } else {
      const prevBin = Math.floor(prev / binSize);
      const prevCount = (leftBins[prevBin] ?? 0) + (leftBins[prevBin + 1] ?? 0);
      if (count > prevCount) leftAnchors[leftAnchors.length - 1] = x;
    }
  }

  // Check for Barton-style or Hamilton-style tabular layouts where township and candidate share a row
  // across distinct x offsets.
  const isTwoColTable = cleaned.some((i) => /^Township\s+Clerk\s+Candidates$/iu.test(i.str));
  const isSingleWideBallot =
    !isTwoColTable &&
    cleaned.some(
      (i) => /^BEAR\s+CREEK$/iu.test(i.str) || /^COUNTY\s+COMMISSION\s+District/iu.test(i.str),
    ) &&
    cleaned.some((i) => /^TOWNSHIP\s+CLERK$/iu.test(i.str));
  const cuts: number[] = [];
  if (isTwoColTable) {
    cuts.push(395, 588);
  } else if (isSingleWideBallot) {
    // Keep wide ballot rows intact; split only if a clean right-hand classified column exists.
    const wideCut = valleyCuts.find((c) => c > minX + pageWidth * 0.55);
    if (wideCut !== undefined) cuts.push(wideCut);
  } else if (valleyCuts.length >= 1 && leftAnchors.length < 3) {
    let prev = minX;
    for (const c of valleyCuts) {
      if (c - prev >= 80) {
        cuts.push(c);
        prev = c;
      }
    }
  } else if (leftAnchors.length >= 3) {
    for (let i = 1; i < leftAnchors.length; i++) {
      const anchor = leftAnchors[i] ?? 0;
      cuts.push(anchor - 6);
    }
    // Also include clean occupancy valley cuts that lie well inside an anchor gap (e.g. Republic's
    // narrower Township Clerk column beside a wider column).
    for (const vc of valleyCuts) {
      if (cuts.every((c) => Math.abs(c - vc) >= 85) && vc > minX + 80 && vc < maxX - 80) {
        cuts.push(vc);
      }
    }
    cuts.sort((a, b) => a - b);
  } else {
    // Fallback for two-column notices (e.g. Wallace) where wider text spans cross the page.
    const wideOcc = new Int32Array(Math.ceil(maxX) + 4);
    for (const item of cleaned) {
      if (item.w > pageWidth * 0.48) continue;
      const x0 = Math.max(0, Math.floor(item.x));
      const x1 = Math.min(wideOcc.length - 1, Math.ceil(item.x + item.w));
      for (let x = x0; x < x1; x++) wideOcc[x] = (wideOcc[x] ?? 0) + 1;
    }
    let bestX = -1;
    let bestVal = Infinity;
    for (
      let x = Math.floor(minX + pageWidth * 0.35);
      x <= Math.ceil(minX + pageWidth * 0.65);
      x++
    ) {
      const v = wideOcc[x] ?? 0;
      if (v < bestVal) {
        bestVal = v;
        bestX = x;
      }
    }
    if (bestX > 0 && bestVal <= 6) cuts.push(bestX);
  }

  if (cuts.length === 0) return groupColumnLines(cleaned);

  const cols: PdfSpanItem[][] = Array.from({ length: cuts.length + 1 }, () => []);
  for (const item of cleaned) {
    const anchor = item.x + Math.min(3, item.w / 2);
    let idx = cuts.findIndex((c) => anchor < c);
    if (idx < 0) idx = cuts.length;
    cols[idx]?.push(item);
  }

  // Recursively check if any very wide column (> 240pt) splits further by its own local gutter.
  const out: string[] = [];
  for (const col of cols) {
    if (col.length === 0) continue;
    const cMin = Math.min(...col.map((i) => i.x));
    const cMax = Math.max(...col.map((i) => i.x + i.w));
    if (!isTwoColTable && cMax - cMin > 240 && col.length >= 35 && cuts.length < 5) {
      const subOcc = new Int32Array(Math.ceil(cMax) + 4);
      for (const it of col) {
        if (it.w > (cMax - cMin) * 0.45) continue;
        const x0 = Math.max(0, Math.floor(it.x));
        const x1 = Math.min(subOcc.length - 1, Math.ceil(it.x + it.w));
        for (let x = x0; x < x1; x++) subOcc[x] = (subOcc[x] ?? 0) + 1;
      }
      let bestX = -1;
      let bestVal = Infinity;
      for (let x = Math.floor(cMin + 95); x <= Math.ceil(cMax - 95); x++) {
        const v = subOcc[x] ?? 0;
        if (v < bestVal) {
          bestVal = v;
          bestX = x;
        }
      }
      if (bestX > 0 && bestVal <= 2) {
        const leftSub = col.filter((i) => i.x + Math.min(3, i.w / 2) < bestX);
        const rightSub = col.filter((i) => i.x + Math.min(3, i.w / 2) >= bestX);
        if (leftSub.length >= 10 && rightSub.length >= 10) {
          out.push(...groupColumnLines(leftSub), ...groupColumnLines(rightSub));
          continue;
        }
      }
    }
    out.push(...groupColumnLines(col));
  }
  return out;
}

/** One search result card parsed from `kansaspublicnotices.com/index.php/main/search`. */
export type KsPublicNoticeSearchHit = {
  readonly pubId: string;
  readonly paperDate: string;
  readonly filename: string;
  readonly url: string;
  readonly paperName: string | null;
  readonly paperCounty: string | null;
  readonly excerpt: string;
};

/** Parses HTML returned by `kansaspublicnotices.com/index.php/main/search`. */
export function parseKsPublicNoticesSearchHtml(html: string): KsPublicNoticeSearchHit[] {
  const $ = load(html);
  const hits: KsPublicNoticeSearchHit[] = [];
  const seen = new Set<string>();

  $('input[name^="link"]').each((_, el) => {
    const name = $(el).attr('name') ?? '';
    const idx = /^link(\d+)$/u.exec(name)?.[1];
    if (!idx) return;
    const url = words($(el).attr('value') ?? '');
    if (!url.startsWith('https://kansaspublicnotices.com/')) return;
    if (seen.has(url)) return;
    seen.add(url);

    const pubId = words($(`input[name="pubid${idx}"]`).attr('value') ?? '');
    const rawDate = words($(`input[name="pubdate${idx}"]`).attr('value') ?? '');
    const paperDate = resolvePaperDate({ explicitPaperDate: rawDate, url });
    if (paperDate === null) return;
    const filename = words($(`input[name="filename${idx}"]`).attr('value') ?? '');
    const excerpt = words($(`#synopsis${idx}`).text());

    // Locate the adjacent result row for newspaper title and paper county.
    const row = $(el).nextAll('div.row').first();
    const headerCol = row.find('div.col-8').first();
    const paperName = words(headerCol.find('b').first().text()) || null;
    const headerText = words(headerCol.text());
    const countyMatch = /\bCounty:\s*([A-Za-z][A-Za-z ]{1,30}?)\s*$/iu.exec(headerText);
    const paperCounty = canonicalKsCounty(countyMatch?.[1] ?? null);

    hits.push({
      pubId,
      paperDate,
      filename,
      url,
      paperName,
      paperCounty,
      excerpt,
    });
  });

  return hits;
}

// ---------------------------------------------------------------------------------------------
// Township clerk extraction across all observed Kansas K.S.A. 25-105 ballot-notice layouts.

const EMPTY_FILING_RE =
  /^(?:no\s+filings?|none\s+filed|no\s+candidates?(?:\s+filed|\s+filing)?|no\s+nominations?|n\/?a|none|write-?in(?:\s+available|\s+only)?|sin\s+candidato|blank|[-–—_.\s]*)$/iu;

const NON_CANDIDATE_WORDS =
  /\b(?:township|twp|clerk|treasurer|trustee|county|commissioner|district|precinct|voting|polling|ballot|election|supreme|appeals|justice|judge|retained|office|candidatee?s?|filing|filings|nomination|notice|advance|voter|registration|proposition|question|amendment|republican|democratic|democrat|libertarian|independent|united\s+kansas|write-in|vote\s+for|term|witness|seal|published|hours|courthouse|building|library|school|city\s+of|state\s+of|ave\.?|avenue|st\.?|street|rd\.?|road|dr\.?|drive|ln\.?|lane|blvd\.?|cir\.?|ct\.?|hwy\.?|highway|route|pkwy\.?|box|apt\.?|ste\.?|suite|kansas|sentinel|tribune|herald|advocate|gazette|chronicle|journal|bulletin|pioneer|vindicator|telescope|toiler|tiller|legal|legals|connections|providing|families|communities|activities|boundaries|methodist|lutheran|baptist|christian|catholic|presbyterian|the|and|for|with|from|that|this|which|will|have|been|are|was|were|not|but|all|any|their|our|your|its|into|upon|about|more|other|some|such|than|then|them|these|those|would|could|should|shall|also|only|very|just|each|every|both|under|over|after|before|during|between|through|within|without)\b/iu;

const NON_TOWNSHIP_WORDS =
  /\b(?:clerk|treasurer|trustee|commissioner|precinct|voting|polling|ballot|election|supreme|appeals|justice|judge|retained|office|candidatee?s?|filing|filings|nomination|notice|advance|voter|registration|proposition|question|amendment|republican|democratic|democrat|libertarian|independent|write-in|vote\s+for|witness|seal|published|courthouse|building|library|school|city\s+of|state\s+of)\b/iu;

const PARTY_TOKEN_RE =
  /\b(?:Republican|Democratic|Democrat|Libertarian|Independent|United\s+Kansas|Rep\.?|Dem\.?|Lib\.?|Ind\.?)\b/iu;

const SECTION_STOP_RE =
  /^(?:STATE\s+JUDICIAL|JUDICIAL\s+(?:BALLOT|RETENTION)|(?:KANSAS\s+|STATE\s+OF\s+KANSAS\s+OFFICIAL\s+)?(?:SUPREME|SUMPREME)\s+COURT|RETENTION\s+FOR\s+(?:JUSTICE|SUPREME|COURT)|CANDIDATEE?S?\s+FOR|COURT\s+OF\s+APPEALS|CONSTITUTIONAL\s+AMENDMENT|SPECIAL\s+QUESTION|PROPOSITION|CALL\s+FOR\s+ELECTION|VOTING\s+(?:PLACES|HOURS|SITES)|POLLING\s+(?:PLACES|LOCATIONS)|POLL\s+PLACE|PRECINCT\s+VOTING|NONPARTISAN\s+CITY|CITY\s+OFFICES|STOCKTON\s+CITY|THE\s+FOLLOWING\s+OFFICES\s+HAVE\s+ONLY\s+WRITE-?IN|IN\s+(?:WITNESS|TESTIMONY)\s+WHEREOF|PURSUANT\s+TO\s+THE\s+FOREGOING|FOR\s+GOVE\s+COUNTY\s+MEDICAL|USD\s+\d|NEED\s+NEW\s+WINDOWS|BUY\s+IT!|THE\s+SENTINEL|THE\s+TILLER)/iu;

const STREET_CONTINUATION_RE =
  /\b(?:ave\.?|avenue|st\.?|street|rd\.?|road|dr\.?|drive|ln\.?|lane|blvd\.?|cir\.?|ct\.?|hwy\.?|highway|p\.?\s*o\.?\s*box|ks\s+\d{5}|\d{5}(?:-\d{4})?|mailing:)\b/iu;

/** Extracts a canonical party label printed on a Kansas ballot notice candidate line, or null. */
export function extractCandidateParty(raw: string): string | null {
  const text = words(raw);
  const paren = /\(\s*(R|D|L|I|UK|Rep\.?|Dem\.?|Lib\.?|Ind\.?)\b[^)]*\)/iu.exec(text);
  const token =
    paren?.[1] ??
    /(?:^|[\s,\-–—])(Republican|Democratic|Democrat|Libertarian|Independent|United\s+Kansas|Rep\.?|Dem\.?|Lib\.?)(?=$|[\s,;.\-–—])/iu.exec(
      text,
    )?.[1] ??
    /\s+(R|D|L)\s*$/u.exec(text)?.[1] ??
    null;
  if (token === null) return null;
  const norm = token.replace(/\.+$/u, '').trim().toLowerCase();
  if (norm === 'r' || norm === 'rep' || norm === 'republican') return 'Republican';
  if (norm === 'd' || norm === 'dem' || norm === 'democrat' || norm === 'democratic') {
    return 'Democratic';
  }
  if (norm === 'l' || norm === 'lib' || norm === 'libertarian') return 'Libertarian';
  if (norm === 'i' || norm === 'ind' || norm === 'independent') return 'Independent';
  if (norm === 'uk' || norm === 'united kansas') return 'United Kansas';
  return null;
}

/** Extracts both the clean candidate name and any printed party label from a Kansas ballot notice line. */
export function extractCandidateNameAndParty(raw: string): {
  readonly name: string;
  readonly party: string | null;
} | null {
  const name = extractCandidateName(raw);
  if (name === null) return null;
  return { name, party: extractCandidateParty(raw) };
}

/** Cleans a candidate string extracted from a ballot notice line, stripping party, town, and address. */
export function extractCandidateName(raw: string): string | null {
  let text = words(raw)
    .replace(/^[-–—:•*,\s]+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  // Reject signature lines of the county clerk / election officer ("Diane Zodrow, Decatur County Clerk/Election Officer").
  if (
    /\b(?:county\s+clerk|election\s+officer|election\s+official|deputy\s+election)\b/iu.test(text)
  ) {
    return null;
  }

  // Strip leading "4-yr Term:" prefix if present before testing for empty/name.
  text = text.replace(/^4-?yr\.?\s+Term\s*:\s*/iu, '');
  if (text === '' || EMPTY_FILING_RE.test(text)) return null;

  // Strip parenthetical party markers "(R)", "(D)", "(L)", "(UK)", "(I)" and everything after.
  text = text.replace(/\s*\((?:R|D|L|I|UK|Rep|Dem|Lib)\b[^)]*\).*$/iu, '');

  // Strip street address or PO Box tail starting at digits or "PO Box" / "P.O. Box" / "Mailing:".
  text = text
    .replace(/,?\s*\b(?:P\.?\s*O\.?\s*Box|Mailing:)\b.*$/iu, '')
    .replace(/,?\s+\d{1,6}\s+[A-Za-z0-9].*$/u, '');

  // Reject pure address continuation lines (e.g. "Elizabeth Ave, Kinsley", "Rock Rd., Quinter")
  // that have no candidate name before a street keyword.
  const firstSegment = words(text.split(',')[0] ?? '');
  if (STREET_CONTINUATION_RE.test(firstSegment)) return null;
  // Reject prose sentences (lowercase initial words in the middle of a multi-word line).
  if (/^[a-z].*\s+[a-z]{3,}\s+[a-z]{3,}/u.test(firstSegment) && !PARTY_TOKEN_RE.test(text)) {
    return null;
  }

  // Strip comma-separated trailing town/party/state fields, preserving generational suffix.
  const commaParts = text.split(',').map((p) => words(p));
  if (commaParts.length >= 2) {
    const first = commaParts[0] ?? '';
    const second = commaParts[1] ?? '';
    if (/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(second)) {
      text = `${first}, ${second}`;
    } else {
      text = first;
    }
  }

  // Strip dash-separated town/party ("Robert Helmke -Preston - Republican" or "Name - Republican").
  text = text.replace(/\s+[-–—]\s*.*$/u, '').replace(/\s+-[A-Za-z].*$/u, '');

  // Strip trailing party words ("Michael Olson Republican", "Evan Stucky R").
  text = text
    .replace(
      /\s+(?:Republican|Democratic|Democrat|Libertarian|Independent|United\s+Kansas|Rep\.?|Dem\.?|Lib\.?|R|D|L)$/iu,
      '',
    )
    .replace(/[,;.\s]+$/gu, '');

  // Strip quoted or parenthetical nicknames only if holderName would fail, otherwise preserve
  // clean standard punctuation. Normalize smart quotes and jittered spacing like "Darin L . Boline".
  text = text
    .replace(/\s+\./gu, '.')
    .replace(/[“”]/gu, '"')
    .replace(/[‘’]/gu, "'")
    .replace(/\s+/gu, ' ')
    .trim();

  if (text === '' || EMPTY_FILING_RE.test(text) || /\d|@/u.test(text)) return null;

  // Normalize ALL-CAPS or PDF-jittered names ("LINDA WEAVER", "michael S. Henry") to Title Case.
  const isAllUpper = text === text.toUpperCase() && /[A-Z]/u.test(text);
  const hasLowerInitial = /(?:^|\s)[a-z]/u.test(text);
  if (isAllUpper || hasLowerInitial) {
    text = text
      .toLowerCase()
      .replace(
        /(^|[\s"'(/-])([a-z])/gu,
        (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`,
      )
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`)
      .replace(/\b(Ii|Iii|Iv)\b/gu, (m) => m.toUpperCase());
  }

  // Strip embedded nickname if needed for clean name parsing, keeping legal first/middle/last.
  let parsed = holderName(text);
  if (parsed === null && /["(]/u.test(text)) {
    const withoutNick = words(text.replace(/\s*(?:"[^"]*"|\([^)]*\))\s*/gu, ' '));
    parsed = holderName(withoutNick);
    if (parsed !== null) text = withoutNick;
  }

  if (
    parsed === null ||
    !parsed.first ||
    !parsed.last ||
    parsed.full !== text ||
    hasUnsafeComma(text, parsed) ||
    NON_CANDIDATE_WORDS.test(text) ||
    !nameKey(parsed.first, parsed.last)
  ) {
    return null;
  }
  return parsed.full;
}

/** Merges hyphen-wrapped newspaper lines ("HUM-\nBOLDT" -> "HUMBOLDT", "Jeffer -\nson" -> "Jefferson"), never "Beloit -\nRepublican". */
function unwrapHyphenLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    const line = words(raw);
    if (line === '') continue;
    const prev = out.at(-1);
    if (
      prev !== undefined &&
      ((/[A-Za-z]-$/u.test(prev) && /^[A-Za-z]/u.test(line)) ||
        (/[A-Za-z]\s+-$/u.test(prev) && /^[a-z]/u.test(line)))
    ) {
      const joined = prev.replace(/\s*-$/u, '') + line;
      out[out.length - 1] = joined;
    } else {
      out.push(line);
    }
  }
  return out;
}

type RawClerkEntry = {
  readonly township: string;
  readonly candidate: string | null;
  readonly party: string | null;
  readonly unreadable?: boolean;
  readonly rawLine: string;
};

/** Splits a multi-notice newspaper page into separate election-notice blocks when distinct notices appear. */
function splitMultiCountyNoticeBlocks(lines: readonly string[]): string[][] {
  const breaks: number[] = [0];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (
      /^(?:NOTICE\s+OF\s+GENERAL\s+ELECTION|ELECTION\s+NOTICE|COUNTY\s+CLERK['’]S\s+NOTICE\b|OFFICE\s+OF\s+COUNTY\s+ELECTION\s+OFFICER\b)/iu.test(
        line,
      ) ||
      /^STATE\s+OF\s+K(?:ANSAS|ASNAS)[,.\s]+[A-Z][A-Za-z]+\s+COUNTY/iu.test(line)
    ) {
      if (i - (breaks.at(-1) ?? 0) >= 20) {
        breaks.push(i);
      }
    }
  }
  if (breaks.length <= 1) return [[...lines]];
  const blocks: string[][] = [];
  for (let i = 0; i < breaks.length; i++) {
    const start = breaks[i] ?? 0;
    const end = breaks[i + 1] ?? lines.length;
    const slice = lines.slice(start, end);
    if (slice.length > 0) blocks.push(slice);
  }
  return blocks;
}

/**
 * Extracts raw `(township, candidate | null)` clerk entries from one county's notice lines.
 * Preserves multiple candidates per township so contested races are cleanly detected and dropped.
 */
function extractClerkEntriesFromBlock(rawLines: readonly string[]): RawClerkEntry[] {
  const lines = unwrapHyphenLines(rawLines);
  const entries: RawClerkEntry[] = [];

  const SIGNATURE_LINE_RE =
    /\b(?:county\s+clerk|election\s+officer|election\s+official|deputy\s+election|done\s+at\s+my\s+office|in\s+witness\s+whereof)\b/iu;

  const pushCandidate = (rawTown: string, rawCand: string | null, rawLine: string) => {
    const town = normalizeKsTownshipName(rawTown);
    if (!town || town.length > 45 || NON_TOWNSHIP_WORDS.test(town)) return;
    if (
      rawCand === null ||
      EMPTY_FILING_RE.test(words(rawCand.replace(/^4-?yr\.?\s+Term\s*:\s*/iu, '')))
    ) {
      entries.push({ township: town, candidate: null, party: null, rawLine });
      return;
    }
    if (SIGNATURE_LINE_RE.test(rawCand)) return;
    const extracted = extractCandidateNameAndParty(rawCand);
    if (extracted !== null) {
      const party = extracted.party ?? extractCandidateParty(rawLine);
      entries.push({ township: town, candidate: extracted.name, party, rawLine });
    } else {
      entries.push({ township: town, candidate: null, party: null, unreadable: true, rawLine });
    }
  };

  // Pattern 0: Barton two-column tabular "Township Clerk Candidates" layout:
  // "Albion Ronald (Rocky) Meitner Rep", "Beaver No Filings", "Comanche David Rose Dem" + next candidate "Gary Bainbridge Rep".
  const bartonIdx = lines.findIndex((l) => /^Township\s+Clerk\s+Candidates$/iu.test(l));
  if (bartonIdx >= 0) {
    let activeTown: string | null = null;
    for (let i = bartonIdx + 1; i < lines.length; i++) {
      const line = lines[i] ?? '';
      if (/^TOWNSHIPS$/iu.test(line)) continue;
      if (
        /^(?:COURTESY\s+PHOTO|Auction\s+Deals|T\s+R\s+I\s+B\s+U\s+N\s+E|Marketplace)/iu.test(line)
      ) {
        activeTown = null;
        continue;
      }
      if (
        /^\d{3}-\d{3}-\d{4}$/u.test(line) ||
        /^\d+\s+/u.test(line) ||
        /,\s*KS\s+\d{5}/iu.test(line)
      ) {
        continue;
      }
      const noFile = /^([A-Z][A-Za-z\s.'-]{1,25}?)\s+(?:No\s+Filings?|No\s+Candidate)$/iu.exec(
        line,
      );
      if (noFile?.[1]) {
        activeTown = noFile[1];
        pushCandidate(activeTown, null, line);
        continue;
      }
      const withCand =
        /^([A-Z][A-Za-z.'-]+(?:\s+(?:Bend|Homestead|Rock|Twp))?(?:\s+Twp)?)\s+([A-Z][A-Za-z.'"-]+(?:\s+\([^)]+\))?(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'-]+){1,2})\s+(?:Rep|Dem|Lib|Republican|Democratic)$/u.exec(
          line,
        );
      if (withCand?.[1] && withCand[2]) {
        activeTown = withCand[1];
        pushCandidate(activeTown, withCand[2], line);
        continue;
      }
      // Second candidate for same township (e.g. Comanche: "Gary Bainbridge Rep" without township prefix).
      const secondCand =
        /^([A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'-]+){1,2})\s+(?:Rep|Dem|Lib|Republican|Democratic)$/u.exec(
          line,
        );
      if (secondCand?.[1] && activeTown !== null) {
        pushCandidate(activeTown, secondCand[1], line);
      }
    }
    if (entries.length >= 3) return entries;
    entries.length = 0;
  }

  // Pattern A: Inline semicolon-separated block (Osage: "Township Offices: Agency Clerk Name, Party; ...")
  const joined = lines.join(' ');
  const osageMatch = /Township\s+Offices:\s*([^.]+?)\./iu.exec(joined);
  if (osageMatch?.[1] && osageMatch[1].includes(';')) {
    for (const part of osageMatch[1].split(';')) {
      const m = /^([A-Za-z][A-Za-z\s.'-]{1,35}?)\s+Clerk\s+(.+)$/iu.exec(words(part));
      if (m?.[1] && m[2]) {
        pushCandidate(m[1], m[2], words(part));
      }
    }
    if (entries.length >= 3) return entries;
    entries.length = 0;
  }

  // Pattern B: Inline comma/party-separated block (Mitchell: "Township Clerk: Asherville: Name, Town - Republican, Beloit: ...")
  const mitchellMatch =
    /Township\s+Clerk:\s*(.+?)(?:SPECIAL\s+QUESTION|SUPREME\s+COURT|VOTING\s+HOURS|POLLING\s+LOCATIONS|$)/iu.exec(
      joined,
    );
  if (
    mitchellMatch?.[1] &&
    (mitchellMatch[1].match(/Republican|Democratic/giu)?.length ?? 0) >= 3
  ) {
    const segRe =
      /([A-Za-z][A-Za-z\s.'-]{1,30}?)\s*[:–-]\s*([A-Z][A-Za-z.'\s-]{2,45}?)(?:,\s*[A-Za-z\s.'-]+)?\s*[-–—]\s*(?:Republican|Democratic|Libertarian|Independent)/giu;
    let m: RegExpExecArray | null;
    while ((m = segRe.exec(mitchellMatch[1])) !== null) {
      if (m[1] && m[2]) pushCandidate(m[1], m[2], m[0]);
    }
    if (entries.length >= 3) return entries;
    entries.length = 0;
  }

  // Pattern C: Table with candidate BEFORE township (Republic: "Candidate, Township, Party, City")
  const tableHeaderIdx = lines.findIndex((l) => /Candidate,\s*Township/iu.test(l));
  if (tableHeaderIdx >= 0) {
    for (let i = tableHeaderIdx + 1; i < lines.length; i++) {
      let line = lines[i] ?? '';
      if (SECTION_STOP_RE.test(line) || /^Vote\s+at\b/iu.test(line)) break;
      // Strip left-column bleed before "No Filing," or a candidate line if present.
      const bleed = /(?:No\s+Filing,\s*[A-Z][A-Za-z\s]+)$/.exec(line);
      if (bleed) line = bleed[0];
      let combined = line;
      const next = lines[i + 1] ?? '';
      if (
        !SECTION_STOP_RE.test(next) &&
        (/,\s*$/u.test(combined) ||
          (!PARTY_TOKEN_RE.test(combined) &&
            !/^No\s+Filing\b/iu.test(combined) &&
            PARTY_TOKEN_RE.test(next)))
      ) {
        combined = `${combined} ${next}`;
        i += 1;
      }
      const m = /^([^,]{2,45}),\s*([A-Za-z][A-Za-z\s.'-]{1,35})(?:,.*)?$/u.exec(words(combined));
      if (!m?.[1] || !m[2]) continue;
      const candPart = words(m[1]);
      const townPart = words(m[2]);
      if (/^No\s+Filing$/iu.test(candPart)) {
        pushCandidate(townPart, null, combined);
      } else {
        pushCandidate(townPart, candPart, combined);
      }
    }
    if (entries.length >= 3) return entries;
    entries.length = 0;
  }

  // Pattern D: Pratt-style split TXT where "Township 7 / Township 8 Township 9 ..." precedes N candidate lines.
  const prattHeaderIdx = lines.findIndex((l) => /^Township\s+7$/iu.test(l));
  const prattMultiIdx = lines.findIndex((l) =>
    /^Township\s+8\s+Township\s+9\s+Township\s+10/iu.test(l),
  );
  if (prattHeaderIdx >= 0 && prattMultiIdx > prattHeaderIdx) {
    const towns = [
      'Township 7',
      ...[...(lines[prattMultiIdx] ?? '').matchAll(/Township\s+\d+/giu)].map((m) => m[0]),
    ];
    const candLines: string[] = [];
    for (let i = prattMultiIdx + 1; i < lines.length && candLines.length < towns.length; i++) {
      const line = lines[i] ?? '';
      if (/^NATIONAL\s+OFFICES$/iu.test(line)) break;
      // Split multiple candidates printed on one line by party terminator.
      const parts = line
        .split(/(?<=\b(?:Republican|Democratic|Libertarian|Independent))\s+/iu)
        .map(words)
        .filter(Boolean);
      candLines.push(...parts);
    }
    if (candLines.length === towns.length) {
      for (let j = 0; j < towns.length; j++) {
        pushCandidate(
          towns[j] ?? '',
          candLines[j] ?? '',
          `${towns[j] ?? ''}: ${candLines[j] ?? ''}`,
        );
      }
    }
  }

  // Pattern E: Line-by-line state machine covering all remaining structured notice layouts:
  // - "FOR TOWNSHIP CLERK OF <TOWN> TOWNSHIP:" (Allen)
  // - "FOR <TOWN> TOWNSHIP CLERK [(Vote for One)]" (Decatur, Gove, Norton, Chautauqua)
  // - "<TOWN> TOWNSHIP CLERK [4-yr Term: <Name>]" (Logan, Marshall, Pawnee, Jefferson, Leavenworth,
  //   Rice, Wabaunsee, Washington, Neosho, Rooks, Morris)
  // - "TOWNSHIP CLERK <TOWN>" (Elk in Chautauqua paper)
  // - "<TOWN> [Township] / [For] Township Clerk / <Name>" (Edwards, Nemaha, Rush, Wallace)
  // - "TOWNSHIP CLERK" heading followed by "<TOWN>: <Name>" or "<TOWN> <Name> <Party>" (Ellsworth,
  //   Greenwood, Hamilton, Ellis, Cloud, Pratt Township 6)
  let inTownshipSection = false;
  let currentTownship: string | null = null;
  let skipCurrentOffice = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (SECTION_STOP_RE.test(line)) {
      if (inTownshipSection) {
        inTownshipSection = false;
        currentTownship = null;
        skipCurrentOffice = false;
      }
      continue;
    }

    // Explicitly skip Township Treasurer / Trustee lines (e.g. Rice County "Lincoln Township Treasurer").
    if (/\b(?:township|twp\.?)\s+(?:treasurer|trustee)\b/iu.test(line)) {
      currentTownship = null;
      skipCurrentOffice = true;
      continue;
    }

    // Multi-line Allen heading: "FOR TOWNSHIP" / "CLERK OF <TOWN>" / "<CONT> TOWNSHIP:"
    if (/^FOR\s+TOWNSHIP$/iu.test(line)) {
      const buf: string[] = [line];
      let j = i + 1;
      while (j < lines.length && j <= i + 4) {
        const nxt = lines[j] ?? '';
        buf.push(nxt);
        if (/TOWNSHIP:?$/iu.test(nxt)) {
          i = j;
          break;
        }
        j += 1;
      }
      const header = words(buf.join(' '));
      const m = /^FOR\s+TOWNSHIP\s+CLERK\s+OF\s+(.+?)\s+TOWNSHIP:?$/iu.exec(header);
      if (m?.[1]) {
        inTownshipSection = true;
        skipCurrentOffice = false;
        currentTownship = m[1];
        continue;
      }
    }

    // Section headers opening a township clerk list
    if (
      /^(?:TOWNSHIP\s+(?:OFFICES?|TICKET|BALLOT|CLERK\s+CANDIDATES)|TOWNSHIP\s+CLERK|COUNTY\s+AND\s+TOWNSHIP\s+(?:OFFICES?|TICKET)):?$/iu.test(
        line,
      )
    ) {
      inTownshipSection = true;
      skipCurrentOffice = false;
      currentTownship = null;
      continue;
    }

    // Inline Logan / Morris / Ellis / single-line clerk heading with candidate on the same line:
    // "Augustine Township Clerk 4-yr Term: Alex Rivera (R), Example"
    // "Township Eight Clerk – Avery Collins, Example Republican"
    // "Big Creek Twp Clerk - Riley Foster, addr - Republican"
    const inlineHeading =
      /^(?:FOR\s+)?(.+?)\s+(?:TOWNSHIP|TWP\.?)\s+CLERK(?:\s+4-?yr\.?\s+Term)?\s*[:–—-]\s*(.+)$/iu.exec(
        line,
      ) ??
      /^(?:FOR\s+)?(Township\s+(?:#?\d{1,2}|One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|Eleven|Twelve))\s+Clerk\s*[:–—-]\s*(.+)$/iu.exec(
        line,
      );
    if (inlineHeading?.[1] && inlineHeading[2]) {
      inTownshipSection = true;
      skipCurrentOffice = false;
      currentTownship = inlineHeading[1];
      let tail = inlineHeading[2];
      // Merge wrapped candidate name when Logan splits "Alex\nRivera (R), Example" or "J Morgan\nVance (R), Sample".
      const nextLine = lines[i + 1] ?? '';
      if (
        !EMPTY_FILING_RE.test(tail) &&
        !/\([RDL]\)/u.test(tail) &&
        !PARTY_TOKEN_RE.test(tail) &&
        i + 1 < lines.length &&
        !/township|clerk/iu.test(nextLine) &&
        (/(?:\([RDL]\)|Republican|Democratic)/iu.test(nextLine) ||
          extractCandidateName(tail) === null)
      ) {
        tail = `${tail} ${nextLine}`;
        i += 1;
      }
      pushCandidate(currentTownship, tail, `${line} ${tail}`);
      currentTownship = null;
      continue;
    }

    // Two-line Logan wrap: "<Town> Township" / "Clerk 4-yr Term: <Name>"
    if (
      /^[A-Za-z][A-Za-z\s.'-]{1,30}\s+Township$/iu.test(line) &&
      /^Clerk\s+4-?yr\.?\s+Term:/iu.test(lines[i + 1] ?? '')
    ) {
      inTownshipSection = true;
      skipCurrentOffice = false;
      const town = line.replace(/\s+Township$/iu, '');
      let tail = (lines[i + 1] ?? '').replace(/^Clerk\s+4-?yr\.?\s+Term:\s*/iu, '');
      i += 1;
      const nextLine = lines[i + 1] ?? '';
      if (
        !EMPTY_FILING_RE.test(tail) &&
        !/\([RDL]\)/u.test(tail) &&
        !PARTY_TOKEN_RE.test(tail) &&
        i + 1 < lines.length &&
        !/township|clerk/iu.test(nextLine) &&
        (/(?:\([RDL]\)|Republican|Democratic)/iu.test(nextLine) ||
          extractCandidateName(tail) === null)
      ) {
        tail = `${tail} ${nextLine}`;
        i += 1;
      }
      pushCandidate(town, tail, `${line} ${tail}`);
      continue;
    }

    // Standalone heading: "FOR <TOWN> TOWNSHIP CLERK" / "<TOWN> TOWNSHIP CLERK" / "TOWNSHIP #8 CLERK"
    const cleanHeadingLine = line.replace(/^[-–—•\s]+/u, '');
    const standaloneHeading =
      /^(?:FOR\s+)?(.+?)\s+(?:TOWNSHIP|TWP\.?)\s+CLERK(?:\s*\(Vote\s+for\s+One\))?:?$/iu.exec(
        cleanHeadingLine,
      ) ??
      /^(?:FOR\s+)?(TOWNSHIP\s+(?:#?\d{1,2}|ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN|ELEVEN|TWELVE))\s+CLERK(?:\s*\(Vote\s+for\s+One\))?:?$/iu.exec(
        cleanHeadingLine,
      ) ??
      /^TOWNSHIP\s+CLERK\s+([A-Z][A-Za-z\s.'-]{1,30})$/u.exec(cleanHeadingLine);
    if (standaloneHeading?.[1]) {
      const townCand = words(standaloneHeading[1]);
      if (!/^(?:OF|FOR|THE|AND|COUNTY)$/iu.test(townCand) && townCand.length <= 45) {
        inTownshipSection = true;
        skipCurrentOffice = false;
        currentTownship = townCand;
        continue;
      }
    }

    // Two-line heading wrap: "BRANTFORD TOWNSHIP" / "CLERK" or "BANNER TOWNSHIP" / "Township Clerk"
    if (
      /^[A-Za-z][A-Za-z0-9\s.'#-]{1,35}\s+TOWNSHIP$/iu.test(cleanHeadingLine) &&
      /^(?:FOR\s+)?(?:TOWNSHIP\s+)?CLERK$/iu.test(lines[i + 1] ?? '')
    ) {
      inTownshipSection = true;
      skipCurrentOffice = false;
      currentTownship = cleanHeadingLine.replace(/\s+TOWNSHIP$/iu, '');
      i += 1;
      while (i + 1 < lines.length && /^(?:FOR\s+)?TOWNSHIP\s+CLERK$/iu.test(lines[i + 1] ?? '')) {
        i += 1;
      }
      continue;
    }

    // Nemaha / Pratt / Wallace: "<TOWN>" followed by "For Township Clerk" or "Township Clerk"
    if (
      /^[A-Za-z][A-Za-z0-9\s.'#-]{1,35}$/u.test(cleanHeadingLine) &&
      !NON_TOWNSHIP_WORDS.test(cleanHeadingLine) &&
      /^(?:FOR\s+)?TOWNSHIP\s+CLERK$/iu.test(lines[i + 1] ?? '')
    ) {
      inTownshipSection = true;
      skipCurrentOffice = false;
      currentTownship = cleanHeadingLine;
      i += 1;
      continue;
    }

    if (skipCurrentOffice) continue;

    // Inside a "<TOWN> TOWNSHIP CLERK" heading block:
    if (currentTownship !== null) {
      if (
        /^\(Vote\s+for\s+One\)$/iu.test(line) ||
        /^[_-]{3,}$/u.test(line) ||
        /^(?:FOR\s+)?TOWNSHIP\s+CLERK$/iu.test(line)
      ) {
        continue;
      }
      const strippedTerm = line.replace(/^4-?yr\.?\s+Term\s*:\s*/iu, '');
      if (EMPTY_FILING_RE.test(strippedTerm)) {
        pushCandidate(currentTownship, null, `${currentTownship}: ${line}`);
        if (/^4-?yr\.?\s+Term/iu.test(line)) currentTownship = null;
        continue;
      }
      // Do not consume a multi-line next-township heading ("Russell Springs" / "Township Clerk 4-yr").
      if (
        i + 1 < lines.length &&
        /^(?:FOR\s+)?(?:TOWNSHIP|TWP\.?)\s+CLERK\b/iu.test(lines[i + 1] ?? '')
      ) {
        currentTownship = null;
        i -= 1;
        continue;
      }

      // Washington-style party prefix lines: "Democratic:", "Republican: LINDA WEAVER, BARNES"
      const partyPrefix =
        /^(?:Democratic|Democrat|Republican|Libertarian|Independent)\s*:\s*(.*)$/iu.exec(line);
      if (partyPrefix) {
        const val = words(partyPrefix[1] ?? '');
        if (val === '') {
          pushCandidate(currentTownship, null, `${currentTownship}: ${line}`);
        } else {
          let fullVal = val;
          if (
            extractCandidateName(fullVal) === null &&
            i + 1 < lines.length &&
            !/^(?:Democratic|Democrat|Republican|Libertarian|Independent)\s*:/iu.test(
              lines[i + 1] ?? '',
            ) &&
            !/TOWNSHIP/iu.test(lines[i + 1] ?? '') &&
            !SIGNATURE_LINE_RE.test(lines[i + 1] ?? '') &&
            !SECTION_STOP_RE.test(lines[i + 1] ?? '')
          ) {
            fullVal = `${fullVal} ${lines[i + 1] ?? ''}`;
            i += 1;
          }
          pushCandidate(currentTownship, fullVal, `${currentTownship}: ${fullVal}`);
        }
        continue;
      }

      // Candidate line (possibly wrapping onto next line for town/party)
      let candLine = strippedTerm;
      if (
        extractCandidateName(candLine) === null &&
        i + 1 < lines.length &&
        !SECTION_STOP_RE.test(lines[i + 1] ?? '') &&
        !/TOWNSHIP|CLERK/iu.test(lines[i + 1] ?? '') &&
        !STREET_CONTINUATION_RE.test(lines[i + 1] ?? '')
      ) {
        const merged = `${candLine} ${lines[i + 1] ?? ''}`;
        if (extractCandidateName(merged) !== null) {
          candLine = merged;
          i += 1;
        }
      }
      const cand = extractCandidateName(candLine);
      if (cand !== null) {
        pushCandidate(currentTownship, cand, `${currentTownship}: ${candLine}`);
      } else if (/^[a-z].*\s+[a-z]{3,}\s+[a-z]{3,}/u.test(line)) {
        // Prose paragraph (e.g. adjacent newspaper article after Fairview in Jefferson): end block.
        currentTownship = null;
      } else if (
        !SIGNATURE_LINE_RE.test(candLine) &&
        !/^\d{1,6}\s+/u.test(candLine) &&
        !/\b(?:p\.?\s*o\.?\s*box|ks\s+\d{5}|\d{5}(?:-\d{4})?|mailing:)\b/iu.test(candLine)
      ) {
        // Unreadable candidate line (e.g. surname colliding with NON_CANDIDATE_WORDS like Lane,
        // Judge, Box, Justice, Drive, Street, or St. John): mark the contest uncertain so a second
        // candidate is never silently dropped to make a contested race look unopposed.
        pushCandidate(currentTownship, candLine, `${currentTownship}: ${candLine}`);
      }
      continue;
    }

    // Inside a general "TOWNSHIP CLERK" list without repeated per-township headings:
    if (inTownshipSection) {
      // Greenwood style: "Bachelor: Eric Bitler, Eureka Republican", "Eureka: N/A"
      const colonLine = /^([A-Za-z][A-Za-z\s.'-]{1,30}):\s*(.+)$/u.exec(line);
      if (
        colonLine?.[1] &&
        colonLine[2] &&
        !/^(?:Democratic|Republican|Libertarian|Independent)$/iu.test(colonLine[1])
      ) {
        const town = colonLine[1];
        pushCandidate(town, colonLine[2], line);
        while (
          i + 1 < lines.length &&
          !/:/u.test(lines[i + 1] ?? '') &&
          !SECTION_STOP_RE.test(lines[i + 1] ?? '') &&
          PARTY_TOKEN_RE.test(lines[i + 1] ?? '') &&
          extractCandidateName(lines[i + 1] ?? '') !== null
        ) {
          i += 1;
          pushCandidate(town, lines[i] ?? '', lines[i] ?? '');
        }
        continue;
      }

      // Ellsworth / Hamilton style: "<Town> <Candidate|No Candidate> <Party>" (possibly multiple on one line)
      if (/\b(?:Republican|Democratic|Libertarian|Independent|No\s+Candidate)\b/iu.test(line)) {
        const chunks = line
          .split(/(?<=\b(?:Republican|Democratic|Libertarian|Independent|No\s+Candidate))\s+/iu)
          .map(words)
          .filter(Boolean);
        for (const chunk of chunks) {
          const noCand =
            /^([A-Za-z][A-Za-z\s.'-]{1,25}?)\s+(?:No\s+Candidate|No\s+Filing|None\s+Filed)(?:\s+(?:Republican|Democratic|Libertarian|Independent))?$/iu.exec(
              chunk,
            );
          if (noCand?.[1]) {
            pushCandidate(noCand[1], null, chunk);
            continue;
          }
          const withParty =
            /^([A-Za-z][A-Za-z\s.'-]{1,25}?)\s+([A-Z][a-z]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'-]+){1,2})\s+(?:Republican|Democratic|Libertarian|Independent)$/u.exec(
              chunk,
            );
          if (withParty?.[1] && withParty[2]) {
            pushCandidate(withParty[1], withParty[2], chunk);
          }
        }
      }
    }
  }

  return entries;
}

export type ParsedKsBallotNotice = {
  readonly noticeCounty: string;
  readonly paperCounty: string | null;
  readonly crossCountyPaper: boolean;
  readonly paperDate: string;
  readonly rows: readonly DirectoryRow[];
  readonly skippedContested: number;
  readonly skippedEmpty: number;
  readonly skippedDeclined: number;
};

/**
 * Parses one Kansas K.S.A. 25-105 general-election notice document (column-restored lines or text)
 * into contact-free `DirectoryRow` records for sole-candidate township clerks.
 *
 * Enforces:
 * - Paper publication date (`asOf`), never `readOn`.
 * - Authoritative notice county from notice text (never placing into a mismatched newspaper county).
 * - Minimum 3 township clerk lines per notice block (rejects election news stories and ads).
 * - Strictly 1 candidate per township (drops contested 2+ races and 0-candidate empty lines).
 * - Excludes verified canvass declinations (Linn township, Washington County).
 * - Qualifies ONLY on/after `KS_CLERK_NEXT_TERM_START` (`2027-01-11`), with explicit basis
 *   `"only candidate on the ballot"`.
 */
export function parseKsBallotNoticeDocument(input: {
  readonly lines: readonly string[];
  readonly url: string;
  readonly paperDate?: string | null;
  readonly paperCounty?: string | null;
  readonly readOn: string;
  readonly today: string;
}): readonly ParsedKsBallotNotice[] {
  const fullText = input.lines.join('\n');
  const paperDate = resolvePaperDate({
    explicitPaperDate: input.paperDate ?? null,
    url: input.url,
    text: fullText,
  });
  if (paperDate === null || !isValidPaperDate(paperDate, input.readOn, input.today)) {
    return [];
  }

  const pageCountyFallback = resolveNoticeCounty({
    text: fullText,
    paperCounty: input.paperCounty ?? null,
  });

  const blocks = splitMultiCountyNoticeBlocks(input.lines);
  const results: ParsedKsBallotNotice[] = [];

  for (const block of blocks) {
    const blockText = block.join('\n');
    const countyRes = resolveNoticeCounty({
      text: blockText,
      paperCounty: input.paperCounty ?? null,
    });
    const resolved =
      countyRes.status === 'ok'
        ? countyRes
        : blocks.length === 1 && pageCountyFallback.status === 'ok'
          ? pageCountyFallback
          : null;
    if (resolved === null) continue;

    const rawEntries = extractClerkEntriesFromBlock(block);
    // Group by normalized township name so contested races (2+ distinct candidates) and
    // duplicate precinct listings of the same person (e.g. Rush La Crosse-Brookdale #1/#2) are
    // handled accurately.
    const byTownship = new Map<
      string,
      {
        township: string;
        candidates: Map<string, { full: string; party: string | null; rawLine: string }>;
        sawEmpty: boolean;
        hasUnreadable: boolean;
      }
    >();
    for (const entry of rawEntries) {
      const key = entry.township.toLowerCase();
      const bucket = byTownship.get(key) ?? {
        township: entry.township,
        candidates: new Map<string, { full: string; party: string | null; rawLine: string }>(),
        sawEmpty: false,
        hasUnreadable: false,
      };
      if (entry.unreadable === true) {
        bucket.hasUnreadable = true;
      } else if (entry.candidate === null) {
        bucket.sawEmpty = true;
      } else {
        const holder = holderName(entry.candidate);
        const nk = holder ? nameKey(holder.first, holder.last) : null;
        if (nk) {
          const existing = bucket.candidates.get(nk);
          if (existing === undefined) {
            bucket.candidates.set(nk, {
              full: entry.candidate,
              party: entry.party,
              rawLine: entry.rawLine,
            });
          } else if (existing.party === null && entry.party !== null) {
            existing.party = entry.party;
          }
        }
      }
      byTownship.set(key, bucket);
    }

    // Require at least 3 distinct townships (or 1+ for counties with <= 4 townships like Wallace/Hamilton/Ellis/Chautauqua)
    // AND an official election-notice cue to reject newspaper articles or advertisements.
    const hasNoticeCue =
      /Notice\s+of\s+General\s+Election|Election\s+Notice|County\s+Clerk|Election\s+Officer|Official\s+(?:General\s+)?Ballot|K\.?S\.?A\.?\s+25-105|November\s+3,\s*2026/iu.test(
        blockText,
      );
    if (!hasNoticeCue || byTownship.size === 0) continue;
    if (byTownship.size < 3 && !/TOWNSHIP\s+(?:OFFICE|CLERK|TICKET|BALLOT)/iu.test(blockText)) {
      continue;
    }

    const rows: DirectoryRow[] = [];
    let skippedContested = 0;
    let skippedEmpty = 0;
    let skippedDeclined = 0;

    for (const bucket of byTownship.values()) {
      const candidateCount = bucket.candidates.size;
      if (bucket.hasUnreadable) {
        skippedContested += 1;
        continue;
      }
      if (candidateCount === 0) {
        skippedEmpty += 1;
        continue;
      }
      if (candidateCount > 1) {
        skippedContested += 1;
        continue;
      }
      const declined = isKsBallotDeclinedSeat(resolved.noticeCounty, bucket.township);
      if (declined) {
        skippedDeclined += 1;
        continue;
      }
      const decision = evaluateBallotNoticeCandidate({
        paperDate,
        readOn: input.readOn,
        today: input.today,
        electionDate: KS_2026_GENERAL_ELECTION_DATE,
        handoverDate: KS_CLERK_NEXT_TERM_START,
        nextTermEnd: KS_CLERK_NEXT_TERM_END,
        candidateCount,
        declined,
      });
      if (decision.status !== 'qualified') continue;

      const sole = [...bucket.candidates.values()][0];
      if (!sole) continue;
      const holder = holderName(sole.full);
      if (!holder?.first || !holder.last || holder.full !== sole.full) continue;

      const row = directoryRow({
        directory: KS_BALLOT_NOTICES.key,
        unit: {
          kind: 'township',
          state: 'KS',
          name: bucket.township,
          county: resolved.noticeCounty,
        },
        holder,
        officeTitle: 'Clerk',
        party: sole.party,
        termStart: decision.termStart,
        termEnd: decision.termEnd,
        asOf: decision.paperDate,
        readOn: input.readOn,
        sourceUrl: input.url,
        quote: [
          `${resolved.noticeCounty} County Notice of General Election (${decision.paperDate})`,
          `${bucket.township} Township Clerk`,
          holder.full,
          `basis: ${decision.basis}`,
        ].join(' … '),
      });
      if (!rowCarriesContact(row)) {
        rows.push(row);
      }
    }

    results.push({
      noticeCounty: resolved.noticeCounty,
      paperCounty: resolved.paperCounty,
      crossCountyPaper: resolved.crossCountyPaper,
      paperDate,
      rows,
      skippedContested,
      skippedEmpty,
      skippedDeclined,
    });
  }

  return results;
}

/** Parses raw bytes (PDF or UTF-8 TXT) of a Kansas K.S.A. 25-105 ballot notice file. */
export async function parseKsBallotNoticeBytes(input: {
  readonly bytes: Uint8Array;
  readonly url: string;
  readonly paperDate?: string | null;
  readonly paperCounty?: string | null;
  readonly readOn: string;
  readonly today: string;
}): Promise<readonly ParsedKsBallotNotice[]> {
  const isPdf =
    input.bytes.byteLength >= 5 &&
    input.bytes[0] === 0x25 &&
    input.bytes[1] === 0x50 &&
    input.bytes[2] === 0x44 &&
    input.bytes[3] === 0x46 &&
    input.bytes[4] === 0x2d;
  const lines = isPdf
    ? (await pdfSpanItems(input.bytes)).flatMap((page) => ksNoticeColumnLines(page))
    : new TextDecoder().decode(input.bytes).split(/\r?\n/u).map(words).filter(Boolean);
  return parseKsBallotNoticeDocument({
    lines,
    url: input.url,
    paperDate: input.paperDate ?? null,
    paperCounty: input.paperCounty ?? null,
    readOn: input.readOn,
    today: input.today,
  });
}

const MAX_NOTICE_BYTES = 10_000_000;

/**
 * Reads verified official Kansas general-election notices from `kansaspublicnotices.com` and
 * returns sole-candidate township clerk rows effective on or after `2027-01-11`.
 * Before `2027-01-11`, returns an empty `ok` read (never seats candidates before handover).
 */
export async function readKsBallotNotices(
  ctx: RunContext,
  options: { readonly feeds?: readonly KsBallotNoticeFeed[] } = {},
): Promise<DirectoryRead> {
  const directory = KS_BALLOT_NOTICES.key;
  if (ctx.today < KS_CLERK_NEXT_TERM_START || ctx.today > KS_CLERK_NEXT_TERM_END) {
    return {
      kind: 'ok',
      directory,
      rows: [],
      counts: countsOf([], 0, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }

  const feeds = options.feeds ?? KS_2026_BALLOT_NOTICE_FEEDS;
  const rows: DirectoryRow[] = [];
  const seenSeats = new Set<string>();
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const feed of feeds) {
    const chunks: Uint8Array[] = [];
    const response = await ctx.fetcher.stream(
      {
        url: feed.url,
        class: 'adapter',
        state: 'KS',
        maxBytes: MAX_NOTICE_BYTES,
        followRedirect: () => false,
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
    if (response.kind !== 'streamed') {
      const fail = failureOf(feed.url, response);
      if (fail.kind === 'refused') refused.push(feed.url);
      else failed.push(feed.url);
      continue;
    }
    if (response.aborted || response.status !== 200 || response.finalUrl !== feed.url) {
      failed.push(feed.url);
      continue;
    }
    documents += 1;
    try {
      const parsed = await parseKsBallotNoticeBytes({
        bytes: Buffer.concat(chunks),
        url: feed.url,
        paperDate: feed.paperDate,
        readOn: ctx.today,
        today: ctx.today,
      });
      for (const notice of parsed) {
        const fips = KS_COUNTY_FIPS[notice.noticeCounty];
        if (!fips) continue;
        for (const row of notice.rows) {
          const seatKey = `${fips}|${row.unit.name.toLowerCase()}`;
          if (seenSeats.has(seatKey)) continue;
          seenSeats.add(seatKey);
          rows.push(row);
        }
      }
    } catch {
      failed.push(feed.url);
    }
  }

  if (documents === 0 && (refused.length > 0 || failed.length > 0)) {
    return readFailure(
      directory,
      refused.length > 0
        ? { kind: 'refused', url: refused[0] ?? KS_PUBLIC_NOTICES_BASE_URL, status: 403 }
        : { kind: 'fetch_error', url: failed[0] ?? KS_PUBLIC_NOTICES_BASE_URL },
    );
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, 0, failed.length),
    refused,
    failed,
    unreadLines: [],
  };
}
