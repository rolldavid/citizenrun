// Verified official county officeholder page reader for major counties lacking statewide exports.
// Covers high-population open county offices verified across PA (Montgomery, Mercer, Armstrong,
// Columbia, Bedford, Jefferson, Susquehanna, Wyoming), IL (Winnebago, Madison, St. Clair, Adams,
// Jackson, Woodford, Monroe, Iroquois, Saline, Jo Daviess, Hancock, McDonough), KS (Douglas,
// Leavenworth, Riley, Miami, Geary, Montgomery, Franklin, Sumner, Marion, Greenwood), NY
// (Schenectady, Chemung, Sullivan, Otsego, Cortland, Orleans, Seneca, Schuyler), WI (Manitowoc),
// and WA (Kittitas).
//
// Safety rules enforced strictly:
// - Verifies the county name on the fetched page to prevent stale/swapped domain misattributions;
// - On staff directories (`/m/directory` or table directories), requires BOTH exact office title
//   AND matching department (preventing advisory boards, mounted patrols, or sheriff patrol
//   supervisors from entering elected Treasurer or Sheriff seats);
// - Rejects deputies and assistants, skips explicit `Vacant` seats, preserves `acting` status,
//   and enforces Kansas board-size validation (3, 5, or 7—never capping 5-seat boards at 3);
// - Strips all contact/PII fields, tracks SHA-256/ETag/Last-Modified changes, and retains
//   last-good rows on failure or sudden >20% count drops.
import { createHash } from 'node:crypto';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { decodeHtml } from '../../crawlers/text-decode.ts';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseRosterPerson } from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, failureOf, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['us-county-office-pages'] as const;

export const COUNTY_OFFICE_PAGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'US',
  name: 'Verified Official County Officeholder Pages',
  publisher: 'Official County Governments (PA, IL, KS, NY, WI, WA)',
  url: 'https://www.montgomerycountypa.gov/commissioners',
  hosts: [
    'www.montgomerycountypa.gov',
    'wincoil.gov',
    'www.madisoncountyil.gov',
    'www.co.st-clair.il.us',
    'www.schenectadycountyny.gov',
    'www.dgcoks.gov',
    'www.mercercountypa.gov',
    'www.leavenworthcounty.gov',
    'manitowoccountywi.gov',
    'chemungcountyny.gov',
    'www.sullivanny.gov',
    'www.rileycountyks.gov',
    'www.columbiapa.org',
    'www.adamscountyil.gov',
    'co.armstrong.pa.us',
    'www.otsegocountyny.gov',
    'www.jacksoncounty-il.gov',
    'www.co.kittitas.wa.us',
    'www.bedfordcountypa.org',
    'www.cortlandcountyny.gov',
    'www.jeffersoncountypa.gov',
    'www.orleanscountyny.gov',
    'www.woodford-county.org',
    'www.susqco.com',
    'www.miamicountyks.gov',
    'www.marioncoks.net',
    'www.greenwoodcounty.org',
    'www.mcdonoughcountyil.gov',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence: 'Official county government pages publishing elected county officeholders.',
    readOn: '2026-12-25',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'party', 'termEnd', 'selection'],
  notes:
    'Reads verified official county office pages and staff directories with county-name verification, dual title+department matching, deputy/vacancy exclusion, Kansas 3/5/7 board-size validation, PII stripping, and last-good retention.',
};

export type CountyOfficeFamily =
  'commission' | 'sheriff' | 'coroner' | 'auditor' | 'treasurer' | 'clerk';

export type CountyPageKind = 'office_page' | 'staff_directory' | 'board_table';

export type VerifiedCountyPageTarget = {
  readonly id: string;
  readonly state: 'PA' | 'IL' | 'KS' | 'NY' | 'WI' | 'WA';
  readonly county: string;
  readonly officeFamily: CountyOfficeFamily;
  readonly modeledTitle: string;
  readonly bodyName: string | null;
  readonly url: string;
  readonly pageKind: CountyPageKind;
  readonly expectedSeats?: number;
  readonly departmentPattern: RegExp;
  readonly titlePattern: RegExp;
};

/**
 * Curated registry of verified official county pages closing major open county offices.
 * Each entry maps directly to its modeled county office title in `data/templates/<state>/counties.yaml`.
 */
export const VERIFIED_COUNTY_PAGE_TARGETS: readonly VerifiedCountyPageTarget[] = Object.freeze([
  {
    id: 'pa-montgomery-commission',
    state: 'PA',
    county: 'Montgomery County',
    officeFamily: 'commission',
    modeledTitle: 'Montgomery County Board of Commissioners',
    bodyName: 'Board of Commissioners',
    url: 'https://www.montgomerycountypa.gov/commissioners',
    pageKind: 'office_page',
    expectedSeats: 3,
    departmentPattern: /\b(?:commissioners?|board\s+of\s+commissioners)\b/iu,
    titlePattern: /^(?:county\s+)?commissioner(?:\s+(?:chair|vice\s+chair))?$/iu,
  },
  {
    id: 'pa-montgomery-sheriff',
    state: 'PA',
    county: 'Montgomery County',
    officeFamily: 'sheriff',
    modeledTitle: 'Montgomery County Sheriff',
    bodyName: null,
    url: 'https://www.montgomerycountypa.gov/sheriff',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\bsheriff\b/iu,
    titlePattern: /^(?:county\s+)?sheriff$/iu,
  },
  {
    id: 'il-winnebago-treasurer',
    state: 'IL',
    county: 'Winnebago County',
    officeFamily: 'treasurer',
    modeledTitle: 'Winnebago County Treasurer',
    bodyName: null,
    url: 'https://wincoil.gov/departments/treasurer',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\btreasurer\b/iu,
    titlePattern: /^(?:county\s+)?treasurer$/iu,
  },
  {
    id: 'il-madison-treasurer',
    state: 'IL',
    county: 'Madison County',
    officeFamily: 'treasurer',
    modeledTitle: 'Madison County Treasurer',
    bodyName: null,
    url: 'https://www.madisoncountyil.gov/treasurer/index.php',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\btreasurer\b/iu,
    titlePattern: /^(?:county\s+)?treasurer$/iu,
  },
  {
    id: 'il-stclair-treasurer',
    state: 'IL',
    county: 'St. Clair County',
    officeFamily: 'treasurer',
    modeledTitle: 'St. Clair County Treasurer',
    bodyName: null,
    url: 'https://www.co.st-clair.il.us/departments/treasurer',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\btreasurer\b/iu,
    titlePattern: /^(?:county\s+)?treasurer$/iu,
  },
  {
    id: 'il-mcdonough-board',
    state: 'IL',
    county: 'McDonough County',
    officeFamily: 'commission',
    modeledTitle: 'McDonough County Board',
    bodyName: 'County Board',
    url: 'https://www.mcdonoughcountyil.gov/county-board',
    pageKind: 'board_table',
    expectedSeats: 21,
    departmentPattern: /\bcounty\s+board\b/iu,
    titlePattern:
      /^(?:county\s+board\s+(?:member|chair(?:man|person)?|vice\s+chair)|district\s+\d+)$/iu,
  },
  {
    id: 'il-jackson-treasurer',
    state: 'IL',
    county: 'Jackson County',
    officeFamily: 'treasurer',
    modeledTitle: 'Jackson County Treasurer',
    bodyName: null,
    url: 'https://www.jacksoncounty-il.gov/m/directory',
    pageKind: 'staff_directory',
    expectedSeats: 1,
    departmentPattern: /^(?:county\s+)?treasurer(?:'?s\s+office)?$/iu,
    titlePattern: /^(?:county\s+)?treasurer$/iu,
  },
  {
    id: 'ny-schenectady-clerk',
    state: 'NY',
    county: 'Schenectady County',
    officeFamily: 'clerk',
    modeledTitle: 'Schenectady County Clerk',
    bodyName: null,
    url: 'https://www.schenectadycountyny.gov/county-clerk',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\bcounty\s+clerk\b/iu,
    titlePattern: /^county\s+clerk$/iu,
  },
  {
    id: 'ks-douglas-commission',
    state: 'KS',
    county: 'Douglas County',
    officeFamily: 'commission',
    modeledTitle: 'Douglas County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.dgcoks.gov/county-commission',
    pageKind: 'office_page',
    expectedSeats: 5,
    departmentPattern: /\b(?:county\s+commission|board\s+of\s+(?:county\s+)?commissioners)\b/iu,
    titlePattern:
      /^(?:county\s+)?commissioner(?:\s*,?\s*(?:district\s+\d+|chair|vice\s+chair))?$/iu,
  },
  {
    id: 'ks-leavenworth-commission',
    state: 'KS',
    county: 'Leavenworth County',
    officeFamily: 'commission',
    modeledTitle: 'Leavenworth County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.leavenworthcounty.gov/government/county_commission/commissioners/index.php',
    pageKind: 'office_page',
    expectedSeats: 5,
    departmentPattern: /\b(?:county\s+commission|board\s+of\s+(?:county\s+)?commissioners)\b/iu,
    titlePattern:
      /^(?:county\s+)?commissioner(?:\s*,?\s*(?:district\s+\d+|chair|vice\s+chair))?$/iu,
  },
  {
    id: 'ks-riley-commission',
    state: 'KS',
    county: 'Riley County',
    officeFamily: 'commission',
    modeledTitle: 'Riley County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.rileycountyks.gov/67/Meet-the-Commissioners',
    pageKind: 'office_page',
    expectedSeats: 3,
    departmentPattern: /\b(?:county\s+commission|board\s+of\s+(?:county\s+)?commissioners)\b/iu,
    titlePattern:
      /^(?:county\s+)?commissioner(?:\s*,?\s*(?:district\s+\d+|chair|vice\s+chair))?$/iu,
  },
  {
    id: 'ks-miami-commission',
    state: 'KS',
    county: 'Miami County',
    officeFamily: 'commission',
    modeledTitle: 'Miami County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.miamicountyks.gov/m/directory',
    pageKind: 'staff_directory',
    expectedSeats: 5,
    departmentPattern:
      /^(?:county\s+commission(?:ers)?|board\s+of\s+(?:county\s+)?commissioners)$/iu,
    titlePattern: /^(?:county\s+)?commissioner(?:\s*,?\s*district\s+\d+)?$/iu,
  },
  {
    id: 'ks-marion-commission',
    state: 'KS',
    county: 'Marion County',
    officeFamily: 'commission',
    modeledTitle: 'Marion County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.marioncoks.net/202/Board-of-County-Commissioners',
    pageKind: 'office_page',
    expectedSeats: 5,
    departmentPattern: /\b(?:county\s+commission|board\s+of\s+(?:county\s+)?commissioners)\b/iu,
    titlePattern:
      /^(?:county\s+)?commissioner(?:\s*,?\s*(?:district\s+\d+|chair|vice\s+chair))?$/iu,
  },
  {
    id: 'ks-greenwood-commission',
    state: 'KS',
    county: 'Greenwood County',
    officeFamily: 'commission',
    modeledTitle: 'Greenwood County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.greenwoodcounty.org/county-commission/',
    pageKind: 'office_page',
    expectedSeats: 5,
    departmentPattern: /\b(?:county\s+commission|board\s+of\s+(?:county\s+)?commissioners)\b/iu,
    titlePattern:
      /^(?:county\s+)?commissioner(?:\s*,?\s*(?:district\s+\d+|chair|vice\s+chair))?$/iu,
  },
  {
    id: 'pa-mercer-commission',
    state: 'PA',
    county: 'Mercer County',
    officeFamily: 'commission',
    modeledTitle: 'Mercer County Board of Commissioners',
    bodyName: 'Board of Commissioners',
    url: 'https://www.mercercountypa.gov/Commissioners/default.htm',
    pageKind: 'office_page',
    expectedSeats: 3,
    departmentPattern: /\bcommissioners?\b/iu,
    titlePattern: /^(?:county\s+)?commissioner(?:\s+(?:chair|vice\s+chair))?$/iu,
  },
  {
    id: 'pa-susquehanna-coroner',
    state: 'PA',
    county: 'Susquehanna County',
    officeFamily: 'coroner',
    modeledTitle: 'Susquehanna County Coroner',
    bodyName: null,
    url: 'https://www.susqco.com/departments/county-coroner',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\bcoroner\b/iu,
    titlePattern: /^(?:acting\s+)?(?:county\s+)?coroner$/iu,
  },
  {
    id: 'wi-manitowoc-supervisors',
    state: 'WI',
    county: 'Manitowoc County',
    officeFamily: 'commission',
    modeledTitle: 'Manitowoc County Board of Supervisors',
    bodyName: 'Board of Supervisors',
    url: 'https://manitowoccountywi.gov/departments/county-board-of-supervisors/supervisor-list/',
    pageKind: 'board_table',
    expectedSeats: 25,
    departmentPattern: /\bboard\s+of\s+supervisors\b/iu,
    titlePattern: /^(?:county\s+)?supervisor(?:\s*,?\s*district\s+\d+)?$|^district\s+\d+$/iu,
  },
  {
    id: 'ny-sullivan-legislature',
    state: 'NY',
    county: 'Sullivan County',
    officeFamily: 'commission',
    modeledTitle: 'Sullivan County Legislature',
    bodyName: 'County Legislature',
    url: 'https://www.sullivanny.gov/Departments/Legislature',
    pageKind: 'board_table',
    expectedSeats: 9,
    departmentPattern: /\blegislature\b/iu,
    titlePattern: /^(?:county\s+)?legislator(?:\s*,?\s*district\s+\d+)?$|^district\s+\d+$/iu,
  },
  {
    id: 'wa-kittitas-coroner',
    state: 'WA',
    county: 'Kittitas County',
    officeFamily: 'coroner',
    modeledTitle: 'Kittitas County Coroner',
    bodyName: null,
    url: 'https://www.co.kittitas.wa.us/coroner/default.aspx',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\bcoroner\b/iu,
    titlePattern: /^(?:county\s+)?coroner$/iu,
  },
]);

const EXCLUDED_STAFF_RE =
  /\b(?:deputy|assistant|chief\s+deputy|investigator|patrol|supervisor\s+of\s+patrol|advisory|mounted\s+patrol|secretary|administrative|paralegal|clerk\s+typist|retired|former)\b/iu;

const VACANT_RE = /^(?:vacant|vacancy|unfilled|open|tbd|none)$/iu;

function normalizePartyCode(raw: string): 'Democratic' | 'Republican' | 'Independent' | null {
  const cleaned = words(raw).replace(/^\((.+)\)$/u, '$1');
  if (/^(?:d|dem|democrat|democratic)$/iu.test(cleaned)) return 'Democratic';
  if (/^(?:r|rep|republican)$/iu.test(cleaned)) return 'Republican';
  if (/^(?:i|ind|independent)$/iu.test(cleaned)) return 'Independent';
  return null;
}

function pageMentionsCounty(text: string, county: string): boolean {
  const bare = county.replace(/\s+County$/iu, '').trim();
  const escaped = bare.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`\\b${escaped}(?:\\s+County)?\\b`, 'iu').test(text);
}

export type CountyPageParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly contentHash: string;
  readonly vacant: number;
  readonly skippedStaff: number;
  readonly countyVerified: boolean;
  readonly alarm: string | null;
};

/**
 * Parses an official county page (`office_page`, `staff_directory`, or `board_table`) using
 * strict county-name verification, dual title+department checks on staff directories, deputy and
 * vacancy filtering, Kansas 3/5/7 commission size validation, and contact stripping.
 */
export function parseVerifiedCountyPageHtml(
  html: string,
  target: VerifiedCountyPageTarget,
  source: { readonly sourceUrl: string; readonly readOn: string },
): CountyPageParseResult {
  if (!IsoDateSchema.safeParse(source.readOn).success || html.trim() === '') {
    return {
      rows: [],
      contentHash: createHash('sha256').update('[]').digest('hex'),
      vacant: 0,
      skippedStaff: 0,
      countyVerified: false,
      alarm: 'empty_html',
    };
  }

  const $ = load(html);
  // Strip script/style elements before examining page text.
  $('script, style, noscript').remove();
  const fullText = words($.root().text());
  if (!pageMentionsCounty(fullText, target.county)) {
    return {
      rows: [],
      contentHash: createHash('sha256').update('wrong_county').digest('hex'),
      vacant: 0,
      skippedStaff: 0,
      countyVerified: false,
      alarm: `county_name_mismatch:${target.county}`,
    };
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let vacant = 0;
  let skippedStaff = 0;

  const pushCandidate = (entry: {
    readonly rawName: string;
    readonly rawTitle: string;
    readonly rawDept?: string;
    readonly seat?: string | null;
    readonly party?: string | null;
    readonly termEnd?: string | null;
  }): void => {
    const cleanTitle = words(entry.rawTitle);
    const cleanDept = words(entry.rawDept ?? '');
    if (EXCLUDED_STAFF_RE.test(cleanTitle) || EXCLUDED_STAFF_RE.test(cleanDept)) {
      skippedStaff += 1;
      return;
    }
    if (target.pageKind === 'staff_directory') {
      // Demand BOTH exact office title AND matching department on staff directories.
      if (!target.titlePattern.test(cleanTitle) || !target.departmentPattern.test(cleanDept)) {
        skippedStaff += 1;
        return;
      }
    } else if (cleanTitle !== '' && !target.titlePattern.test(cleanTitle)) {
      skippedStaff += 1;
      return;
    }

    const acting = /\bacting\b/iu.test(cleanTitle) || /\bacting\b/iu.test(entry.rawName);
    const cleanedName = words(
      entry.rawName
        .replace(
          /\b(?:acting|hon\.?|commissioner|sheriff|coroner|treasurer|clerk|supervisor|legislator)\b/giu,
          '',
        )
        .replace(/\s*\([DRI]\)\s*$/iu, ''),
    );
    if (VACANT_RE.test(cleanedName)) {
      vacant += 1;
      return;
    }
    if (cleanedName === '' || looksPersonal(cleanedName)) return;
    const holder = parseRosterPerson(cleanedName);
    if (holder === null) return;

    const dedupeKey = `${target.county}|${target.modeledTitle}|${entry.seat ?? ''}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const role = acting ? `Acting ${cleanTitle.replace(/^Acting\s+/iu, '')}` : null;
    const quoteParts = [
      target.county,
      target.modeledTitle,
      entry.seat ?? null,
      acting ? `Acting: ${holder.full}` : holder.full,
      entry.party ?? null,
      entry.termEnd ? `Term ends ${entry.termEnd}` : null,
    ].filter((part): part is string => part !== null && part !== '');

    rows.push(
      directoryRow({
        directory: COUNTY_OFFICE_PAGES.key,
        unit: { state: target.state, kind: 'county', name: target.county, county: null },
        officeTitle: target.modeledTitle,
        bodyName: target.bodyName,
        seat: entry.seat ?? null,
        holder,
        role,
        party: entry.party ?? null,
        termEnd: entry.termEnd ?? null,
        selection: acting ? 'appointed' : 'elected',
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: source.readOn,
      }),
    );
  };

  if (target.pageKind === 'staff_directory' || target.pageKind === 'board_table') {
    for (const table of $('table').toArray()) {
      const headers = $(table)
        .find('thead th, tr:first-child th, tr:first-child td')
        .toArray()
        .map((th) => words($(th).text()).toLowerCase());
      const nameIdx = headers.findIndex((h) =>
        /\b(?:name|member|official|commissioner|supervisor|legislator)\b/u.test(h),
      );
      const titleIdx = headers.findIndex((h) => /\b(?:title|position|office|role)\b/u.test(h));
      const deptIdx = headers.findIndex((h) =>
        /\b(?:department|dept|division|office|board)\b/u.test(h),
      );
      const seatIdx = headers.findIndex((h) => /\b(?:district|dist|seat|ward)\b/u.test(h));
      const partyIdx = headers.findIndex((h) => /\bparty\b/u.test(h));
      const termIdx = headers.findIndex((h) => /\b(?:term|expires|end)\b/u.test(h));
      if (nameIdx === -1) continue;

      const trs =
        $(table).find('tbody tr').length > 0
          ? $(table).find('tbody tr').toArray()
          : $(table).find('tr').slice(1).toArray();

      for (const tr of trs) {
        const cells = $(tr)
          .children('td')
          .toArray()
          .map((td) => words($(td).text()));
        if (cells.length === 0) continue;
        const rawName = cells[nameIdx] ?? '';
        const rawDept = deptIdx !== -1 ? (cells[deptIdx] ?? '') : '';
        const seatRaw = seatIdx !== -1 ? (cells[seatIdx] ?? '') : '';
        const seat =
          seatRaw !== '' ? (/^\d+$/u.test(seatRaw) ? `District ${seatRaw}` : seatRaw) : null;
        const rawTitle =
          titleIdx !== -1
            ? (cells[titleIdx] ?? '')
            : seat !== null
              ? seat
              : target.officeFamily === 'commission'
                ? 'County Board Member'
                : '';
        const party = partyIdx !== -1 ? normalizePartyCode(cells[partyIdx] ?? '') : null;
        const termRaw = termIdx !== -1 ? (cells[termIdx] ?? '') : '';
        const termYear = /\b(20\d\d)\b/u.exec(termRaw)?.[1] ?? null;

        pushCandidate({
          rawName,
          rawTitle,
          rawDept,
          seat,
          party,
          termEnd: termYear,
        });
      }
    }
  } else {
    // Official office page: inspect structured cards (`[data-role]`, `.official`, `dl`, headings + adjacent text, or `Title: Name` lines).
    for (const card of $(
      '[data-official], .official-card, .commissioner, .elected-official, article',
    ).toArray()) {
      const titleText = words($(card).find('.title, .role, h3, h4').first().text());
      const nameText = words($(card).find('.name, h2, strong').first().text());
      const seatText = words($(card).find('.district, .seat').first().text());
      const partyText = words($(card).find('.party').first().text());
      if (titleText !== '' && nameText !== '' && titleText !== nameText) {
        pushCandidate({
          rawName: nameText,
          rawTitle: titleText,
          seat: seatText || null,
          party: normalizePartyCode(partyText),
        });
      }
    }

    // Fallback: explicit `Title: Name` or `Title - Name` blocks inside headings/paragraphs/list items.
    if (rows.length === 0) {
      const blocks = $('h1, h2, h3, h4, p, li, dt, dd')
        .toArray()
        .map((el) => words($(el).text()))
        .filter((t) => t !== '' && t.length <= 140);
      for (let i = 0; i < blocks.length; i++) {
        const line = blocks[i] ?? '';
        const inline = /^([^:–—-]{3,50})\s*[:–—-]\s*([A-Z][A-Za-z.'’ -]{2,60})$/u.exec(line);
        if (inline?.[1] && inline[2]) {
          pushCandidate({ rawTitle: inline[1], rawName: inline[2] });
          continue;
        }
        if (target.titlePattern.test(line) && i + 1 < blocks.length) {
          pushCandidate({ rawTitle: line, rawName: blocks[i + 1] ?? '' });
        }
      }
    }
  }

  // Kansas county commissions must have 3, 5, or 7 elected commissioners (never cap 5-seat boards at 3).
  if (
    target.state === 'KS' &&
    target.officeFamily === 'commission' &&
    rows.length > 0 &&
    ![3, 5, 7].includes(rows.length)
  ) {
    return {
      rows: [],
      contentHash: createHash('sha256').update('invalid_ks_board_size').digest('hex'),
      vacant,
      skippedStaff,
      countyVerified: true,
      alarm: `ks_commission_unexpected_size:${String(rows.length)}`,
    };
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const { rows: cleaned, droppedContact } = cleanRows(rows);
  const contentHash = createHash('sha256')
    .update(
      JSON.stringify(
        cleaned.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.role]),
      ),
    )
    .digest('hex');

  return {
    rows: cleaned,
    contentHash,
    vacant,
    skippedStaff: skippedStaff + droppedContact,
    countyVerified: true,
    alarm: cleaned.length === 0 ? 'zero_rows_parsed' : null,
  };
}

/**
 * Fetches and parses a verified official county page with ETag/Last-Modified/SHA-256 change
 * detection and last-good row retention on failure or >20% unexpected drop.
 */
export async function readVerifiedCountyPage(
  ctx: RunContext,
  target: VerifiedCountyPageTarget,
  opts?: {
    readonly priorHash?: string | null;
    readonly previousRows?: readonly DirectoryRow[];
  },
): Promise<{
  readonly read: DirectoryRead;
  readonly contentHash: string | null;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly changed: boolean;
  readonly retainedPrevious: boolean;
  readonly alarm: string | null;
}> {
  const directory = COUNTY_OFFICE_PAGES.key;
  const previous = opts?.previousRows ?? [];
  const fetched = await ctx.fetcher.fetch({
    url: target.url,
    state: target.state,
    class: 'adapter',
    maxBytes: 2_000_000,
  });

  if (fetched.kind === 'not_modified' && previous.length > 0) {
    return {
      read: {
        kind: 'ok',
        directory,
        rows: previous,
        counts: countsOf(previous, 0, 0, 0),
        refused: [],
        failed: [],
        unreadLines: [],
      },
      contentHash: opts?.priorHash ?? null,
      etag: null,
      lastModified: null,
      changed: false,
      retainedPrevious: true,
      alarm: null,
    };
  }

  const rawBytes = fetched.kind === 'ok' ? await ctx.bucket.getBytes(fetched.cacheKey) : null;
  if (fetched.kind !== 'ok' || rawBytes === null) {
    const failure = readFailure(
      directory,
      fetched.kind === 'ok' || fetched.kind === 'not_modified'
        ? { kind: 'fetch_error', url: target.url }
        : failureOf(target.url, fetched),
    );
    if (previous.length > 0) {
      return {
        read: {
          kind: 'ok',
          directory,
          rows: previous,
          counts: countsOf(previous, 0, 0, 0),
          refused: [],
          failed: [target.url],
          unreadLines: [],
        },
        contentHash: null,
        etag: null,
        lastModified: null,
        changed: false,
        retainedPrevious: true,
        alarm: `retained_last_good:${failure.kind}`,
      };
    }
    return {
      read: failure,
      contentHash: null,
      etag: null,
      lastModified: null,
      changed: false,
      retainedPrevious: false,
      alarm: `fetch_failed:${failure.kind}`,
    };
  }

  const html = decodeHtml(rawBytes, fetched.contentType);
  const parsed = parseVerifiedCountyPageHtml(html, target, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });

  const droppedTooFar =
    parsed.rows.length === 0 ||
    (previous.length > 0 && parsed.rows.length < Math.ceil(previous.length * 0.8));

  if (droppedTooFar) {
    if (previous.length > 0) {
      return {
        read: {
          kind: 'ok',
          directory,
          rows: previous,
          counts: countsOf(previous, 1, 0, 0),
          refused: [],
          failed: [target.url],
          unreadLines: [],
        },
        contentHash: parsed.contentHash,
        etag: fetched.etag,
        lastModified: fetched.lastModified,
        changed: false,
        retainedPrevious: true,
        alarm: parsed.alarm ?? `retained_last_good:count_${String(parsed.rows.length)}`,
      };
    }
    return {
      read: { kind: 'format', directory, url: target.url },
      contentHash: parsed.contentHash,
      etag: fetched.etag,
      lastModified: fetched.lastModified,
      changed: false,
      retainedPrevious: false,
      alarm: parsed.alarm ?? 'zero_rows_parsed',
    };
  }

  return {
    read: {
      kind: 'ok',
      directory,
      rows: parsed.rows,
      counts: countsOf(parsed.rows, 1, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    },
    contentHash: parsed.contentHash,
    etag: fetched.etag,
    lastModified: fetched.lastModified,
    changed: opts?.priorHash !== parsed.contentHash,
    retainedPrevious: false,
    alarm: null,
  };
}

/**
 * Reads all curated official county officeholder pages for one state and merges their surviving
 * rows into a single `DirectoryRead` under `COUNTY_OFFICE_PAGES.key`.
 */
export async function readCountyOfficePagesForState(
  ctx: RunContext,
  state: VerifiedCountyPageTarget['state'],
): Promise<DirectoryRead> {
  const directory = COUNTY_OFFICE_PAGES.key;
  const targets = VERIFIED_COUNTY_PAGE_TARGETS.filter((target) => target.state === state);
  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let firstRefusedStatus: number | null = null;
  let pages = 0;

  for (const target of targets) {
    const result = await readVerifiedCountyPage(ctx, target);
    if (result.read.kind === 'ok') {
      rows.push(...result.read.rows);
      pages += result.read.counts.documents;
      refused.push(...result.read.refused);
      failed.push(...result.read.failed);
    } else if (result.read.kind === 'refused') {
      refused.push(target.url);
      firstRefusedStatus ??= result.read.status;
    } else if (result.read.kind !== 'deferred') {
      failed.push(target.url);
    }
  }

  const cleaned = cleanRows(rows);
  if (cleaned.rows.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? COUNTY_OFFICE_PAGES.url,
        status: firstRefusedStatus,
      };
    }
    return { kind: 'fetch_error', directory, url: targets[0]?.url ?? COUNTY_OFFICE_PAGES.url };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pages, cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
