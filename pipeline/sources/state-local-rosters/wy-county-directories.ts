// Wyoming county-published special-district, school-district, college, and municipal elected
// directory readers (`shape: 'wy_county_directory'`).
//
// Covers ten verified official Wyoming county lists ordered below the statewide yearly budget
// forms (`wy-audit-special-district-budgets`), with Carbon and Park first:
// - Carbon County: County Directory PDF (pages with explicit "/ Elected" board headers and
//   city/town mayor & council terms; drops appointed boards, staff, and home address/phone lines).
// - Park County: Elected Officials PDF (reads Office, Official, Party, Expires strictly left of
//   the Phone and Email columns; skips federal/state/county/judicial and party-committee pages).
// - Crook County: Per-district board PDFs (enforces printed 2025+ date per PDF, drops contact and
//   address columns/lines, excludes appointed boards and accountants/operators).
// - Platte County: 12 live special-district and school-district HTML pages.
// - Teton County: Special Districts PDF (checks PDF creation/edition date >= 2025, reads district
//   titles and right-column holder + year only, drops Contact/Phone/Email/Address lines, refuses
//   old/undated years).
// - Albany County: 15 elected special-district HTML tables (reads Name, Position, Elected/Appointed,
//   and Term Expires columns only; drops Address and Phone/Contact columns at parse time).
// - Sheridan County: Elected Officials Expiring Terms PDF (reads 2026 and 2028 columns on page 1,
//   skips federal/state/county/judicial/ballot-measure rows and TBD placeholders).
// - Converse County: Special Districts index discovering board-member PDFs (reads Name and Term
//   Expiration columns strictly left of Address, handles "must run for election in YYYY" appointee
//   caps, excludes appointed/irrigation/recreation boards).
// - Johnson County: 8 elected special-district HTML pages (strips phones/emails, excludes hired
//   fire chiefs/wardens/clerks/sextons and commissioner liaisons).
// - Niobrara County: Elected special-district HTML pages (rural fire and senior citizens service
//   districts; excludes appointed weed & pest and predator boards and County Fire Warden).
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  filterRowsForStaleDirectoryEdition,
  isDirectoryEditionCurrent,
  normalizeTermEndIso,
} from '../../stages/local/roster-retention.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  normalizeParty,
  pdfPageLines,
  rangeX,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';
import type { PdfItem } from './va.ts';

/** Directory keys handled by `readWyCountyDirectory`, ordered with Carbon and Park first. */
export const WY_COUNTY_DIRECTORY_IDS = [
  'wy-carbon-local-directory',
  'wy-park-local-directory',
  'wy-crook-local-directory',
  'wy-platte-local-directory',
  'wy-teton-local-directory',
  'wy-albany-local-directory',
  'wy-sheridan-local-directory',
  'wy-converse-local-directory',
  'wy-johnson-local-directory',
  'wy-niobrara-local-directory',
] as const;

export type WyCountyDirectoryId = (typeof WY_COUNTY_DIRECTORY_IDS)[number];

export type WyParseContext = {
  readonly directory: string;
  readonly county: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly editionDate?: string | null;
  readonly lastElectionDate?: string | null;
};

function applyWyStaleEditionGuard(
  rows: readonly DirectoryRow[],
  editionDate: string | null | undefined,
  lastElectionDate: string | null | undefined,
): readonly DirectoryRow[] {
  const ed = editionDate ?? null;
  const lastEl = lastElectionDate ?? null;
  if (ed === null || lastEl === null || isDirectoryEditionCurrent(ed, lastEl)) {
    return rows;
  }
  return filterRowsForStaleDirectoryEdition(rows, ed, lastEl);
}

const MIN_EDITION_YEAR = 2025;
const DEFAULT_MAX_BYTES = 12_000_000;

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const VACANT_RE =
  /^(?:vacant|vacancy|open(?:\s+seat|\s+position)?|none|n\/a|tbd|tba|unfilled|pending|to\s+be\s+(?:filled|appointed|elected))\b/iu;

const STREET_OR_CONTACT_RE =
  /(?:@|\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b|\bp\.?\s*o\.?\s*box\b|\bpost\s+office\s+box\b|\b\d{1,5}\s+[A-Za-z]+\s+(?:st(?:reet)?|rd|road|ave(?:nue)?|dr(?:ive)?|ln|lane|ct|court|way|trl|trail|blvd|hwy|highway|cir(?:cle)?|pl(?:ace)?)\b)/iu;

const EXCLUDED_BOARD_PATTERNS: readonly RegExp[] = [
  /\bjoint\s+powe?r?s\b/iu,
  /\bjt\.?\s+pwrs?\b/iu,
  /\bjpb\b/iu,
  /\bj\.p\.b\.?\b/iu,
  /\bpredator(?:y)?\b/iu,
  /\bweed\s*(?:&|and)\s*pest\b/iu,
  /\bsolid\s+waste\b/iu,
  /\blandfill\b/iu,
  /\btourism\b/iu,
  /\bvisitors?\s+(?:council|board|bureau)\b/iu,
  /\blodging\s+tax\b/iu,
  /\bsales\s+(?:and|&)\s+use\s+tax\b/iu,
  /\bproposed\s+initiative\b/iu,
  /\bestablish\s+senior\s+citizen/iu,
  /\blibrary\s+board\b/iu,
  /\bpublic\s+library\b/iu,
  /\bfair\s*(?:board|grounds?)\b/iu,
  /\bairport\b/iu,
  /\brecreation\s+(?:dist(?:rict)?|board)\b/iu,
  /\brec\.?\s+(?:dist(?:rict)?|board)\b/iu,
  /\birrigation\b/iu,
  /\bdrainage\b/iu,
  /\bwater\s+conservancy\b/iu,
  /\bconservancy\s+dist(?:rict)?\b/iu,
  /\bplanning\s*(?:&|and)\s*zoning\b/iu,
  /\beconomic\s+development\b/iu,
  /\bjuvenile\s+services\b/iu,
  /\burban\s+systems\b/iu,
  /\bjeffrey\s+center\b/iu,
  /\bhealth\s+officer\b/iu,
  /\bmemorial\s+hospital\s+of\s+carbon\s+county\b/iu,
  /^museum\s+board$/iu,
  /^senior\s+services\s+board$/iu,
  /\b(?:republican|democratic)\s+party\b/iu,
  /\bprecinct\s+representatives?\b/iu,
  /\bchild\s+support\b/iu,
  /\bboces\b/iu,
  /\bhousing\s+authority\b/iu,
];

const HIRED_STAFF_OR_NON_ELECTED_RE =
  /\b(?:superintendent|executive\s+assistant|secretary\s+to\s+the\s+board|fire\s+chief|fire\s+and\s+operations\s+chief|assistant\s+chief|fire\s+warden|county\s+fire\s+warden|admin\.?\s*asst\.?|administrative\s+assistant|accountant|bookkeeper|water\s*\/?\s*waste\s*water\s+operator|district\s+clerk|district\s+coordinator|district\s+manager|general\s+manager|office\s+manager|executive\s+director|ceo\b|sexton|liaison|commissioner\s+liaison|associate\b|board\s+appointed|town\s+clerk|city\s+clerk|clerk\s*\/\s*treasurer|town\s+attorney|city\s+attorney|city\s+manager|municipal\s+judge|police\s+chief|police\s+department|public\s+works|county\s+planner|community\s+development\s+director)\b/iu;

/** Curated official Crook County elected special-district PDF roster URLs. */
export const CROOK_DISTRICT_PDFS: readonly {
  readonly url: string;
  readonly districtName: string;
}[] = [
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/Aladdin_Water_District/2026/AWD-Board%20Members%202026.pdf?t=202605102321010',
    districtName: 'Aladdin Water District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/Beulah%20Improvement%20&%20Service%20District/2025/Beulah%20Board%20of%20Directors%202025.pdf?t=202505212110380',
    districtName: 'Beulah Improvement and Service District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/Crook%20County%20Emergency%20Medical%20Services%20District/2026%20Board%20Members.pdf?t=202608292153230',
    districtName: 'Crook County Emergency Medical Services District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/CC_Medical_Service_Dist/2026/CCMSD%20Board%20of%20Directors%202026.pdf?t=202605102328180',
    districtName: 'Crook County Medical Services District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/CC_Museum_District/2026/CCMD%20Board%20Member%20Listing%202026.pdf?t=202605102326260',
    districtName: 'Crook County Museum District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/CCNRD/2026/CCNRD%20Board%20of%20Directors%202026.pdf?t=202605102330370',
    districtName: 'Crook County Natural Resource District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/CC_Senior_Services/2026/11-2026%20Senior%20District%20Board%20Members.pdf?t=202612091954540',
    districtName: 'Crook County Senior Citizens Service District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/Kara%20Circle%20&%20Windy%20Way/2026/KCWWISD%20Board%20Member%20Listing%202026.pdf?t=202605102336550',
    districtName: 'Kara Circle and Windy Way Improvement and Service District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/Sundance_Canyon_Ranch_I_S_District/2025/SCR%20Board%20of%20Directors%202025.pdf?t=202505212118500',
    districtName: 'Sundance Canyon Ranch Improvement and Service District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/Tower_Ridge/2026/TRI&SD%20Board%20Members%202026.pdf?t=202605102325010',
    districtName: 'Tower Ridge Improvement and Service District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/Vista_West/2025/VW-Board%20of%20Directors%20updated%202025.pdf?t=202510151710440',
    districtName: 'Vista West Water and Sewer District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/Warbonnet%20Canyon%20Ranch%20Improvement%20&%20Service%20District/2025/WCRI&S%20Directors-2025.pdf?t=202511242118000',
    districtName: 'Warbonnet Canyon Ranch Improvement and Service District',
  },
  {
    url: 'https://www.crookcounty.wy.gov/special_districts/Yellowstone%20L%20&%20R%20Ranch%20Improvement%20&%20Service%20District/2025/YL&RR%20Board%20of%20Directors%202025.pdf?t=202505212121370',
    districtName: 'Yellowstone L and R Ranch Improvement and Service District',
  },
];

/** Official Platte County special-district and school-district HTML pages. */
export const PLATTE_DISTRICT_PAGES: readonly {
  readonly path: string;
  readonly districtName: string;
  readonly unitKind: DirectoryUnitKind;
}[] = [
  {
    path: '/antelope-gap-fire',
    districtName: 'Antelope Gap Rural Fire District',
    unitKind: 'special_district',
  },
  {
    path: '/chugwater-cemetery-district',
    districtName: 'Chugwater Cemetery District',
    unitKind: 'special_district',
  },
  {
    path: '/chugwater-fire-district',
    districtName: 'Chugwater Fire District',
    unitKind: 'special_district',
  },
  {
    path: '/fire-district-1-f',
    districtName: 'Platte County Fire District #1',
    unitKind: 'special_district',
  },
  {
    path: '/fire-district-2-f',
    districtName: 'Platte County Fire District #2',
    unitKind: 'special_district',
  },
  {
    path: '/guernsey-rural-fire-district',
    districtName: 'Guernsey Rural Fire District',
    unitKind: 'special_district',
  },
  {
    path: '/hospital-district',
    districtName: 'Platte County Hospital District',
    unitKind: 'special_district',
  },
  {
    path: '/resource-conservation-district',
    districtName: 'Platte County Resource Conservation District',
    unitKind: 'special_district',
  },
  {
    path: '/school-district-1',
    districtName: 'Platte County School District #1',
    unitKind: 'school_district',
  },
  {
    path: '/school-district-2',
    districtName: 'Platte County School District #2',
    unitKind: 'school_district',
  },
  {
    path: '/senior-citizens-service-district',
    districtName: 'Platte County Senior Citizens Service District',
    unitKind: 'special_district',
  },
  {
    path: '/y-o-ranch-district',
    districtName: 'Y-O Ranch Improvement and Service District',
    unitKind: 'special_district',
  },
];

/** Official Albany County elected special-district HTML pages (excludes appointed Predator Board). */
export const ALBANY_DISTRICT_PAGES: readonly {
  readonly path: string;
  readonly districtName: string;
}[] = [
  { path: '/388/Albany-County-Fire-District-1', districtName: 'Albany County Fire District #1' },
  { path: '/390/Albany-County-Hospital-District', districtName: 'Albany County Hospital District' },
  {
    path: '/389/Centennial-Water-Sewer-District',
    districtName: 'Centennial Water and Sewer District',
  },
  {
    path: '/391/Laramie-Rivers-Conservation-District',
    districtName: 'Laramie Rivers Conservation District',
  },
  {
    path: '/392/Nine-Mile-Water-Sewer-District',
    districtName: 'Nine Mile Water and Sewer District',
  },
  {
    path: '/393/The-Paddocks-Improvement-District',
    districtName: 'The Paddocks Improvement District',
  },
  {
    path: '/394/Pope-Springs-Community-Special-Road-Impr',
    districtName: 'Pope Springs Community Special Road Improvement District',
  },
  {
    path: '/395/Rainbow-Valley-Special-Road-District',
    districtName: 'Rainbow Valley Special Road District',
  },
  {
    path: '/396/Sage-Drive-Community-Improvement-Service',
    districtName: 'Sage Drive Community Improvement and Service District',
  },
  {
    path: '/397/Seven-Mile-Water-Sewer-District',
    districtName: 'Seven Mile Water and Sewer District',
  },
  {
    path: '/398/Sherman-Hill-Road-Improvement-Service-Di',
    districtName: 'Sherman Hill Road Improvement and Service District',
  },
  {
    path: '/399/South-Knoll-Road-Improvement-District',
    districtName: 'South Knoll Road Improvement District',
  },
  {
    path: '/400/South-of-Laramie-Water-Sewer-District',
    districtName: 'South of Laramie Water and Sewer District',
  },
  {
    path: '/401/Valley-View-Drive-Community-Improvement-',
    districtName: 'Valley View Drive Community Improvement District',
  },
  {
    path: '/402/Wold-Improvement-Service-District',
    districtName: 'Wold Improvement and Service District',
  },
];

/** Official Johnson County elected special-district HTML pages (excludes appointed boards). */
export const JOHNSON_DISTRICT_PAGES: readonly {
  readonly path: string;
  readonly districtName: string;
}[] = [
  { path: '/districts/cemetery-district', districtName: 'Johnson County Cemetery District' },
  {
    path: '/districts/clear-creek-conservation-district',
    districtName: 'Clear Creek Conservation District',
  },
  {
    path: '/districts/johnson-county-healthcare-center-board',
    districtName: 'Johnson County Hospital District',
  },
  {
    path: '/districts/johnson-county-fire-district-1',
    districtName: 'Johnson County Fire District #1',
  },
  {
    path: '/districts/powder-river-conservation-district',
    districtName: 'Powder River Conservation District',
  },
  { path: '/districts/powder-river-fire-district', districtName: 'Powder River Fire District' },
  {
    path: '/districts/rural-health-care-district',
    districtName: 'Johnson County Rural Health Care District',
  },
  {
    path: '/districts/senior-citizen-service-district',
    districtName: 'Johnson County Senior Citizen Service District',
  },
];

/** Official Niobrara County elected special-district HTML pages (excludes Weed & Pest and Predator). */
export const NIOBRARA_DISTRICT_PAGES: readonly {
  readonly path: string;
  readonly districtName: string;
}[] = [
  {
    path: '/_departments/_special_districts/ruralfire.asp',
    districtName: 'Niobrara County Rural Fire District',
  },
  {
    path: '/_departments/_special_districts/seniorcitizens.asp',
    districtName: 'Niobrara Senior Citizens Service District',
  },
];

/** Fallback Converse County elected district PDF paths if index discovery misses any. */
const CONVERSE_FALLBACK_PATHS: readonly string[] = [
  '/DocumentCenter/View/6131/Conservation-District-Board-of-Supervisors-2026',
  '/DocumentCenter/View/6254/Senior-Citizen-District-Board-Members-2026',
  '/DocumentCenter/View/6100/Glenrock-Cemetery-District-Board-of-Directors-2026',
  '/DocumentCenter/View/6130/Glenrock-Hospital-District-Board-of-Directors-2026',
  '/DocumentCenter/View/6099/Monkey-Road-Special-District-Board-of-Directors-2026',
  '/DocumentCenter/View/6212/Ridgewater-District-Board-Members-2026',
  '/DocumentCenter/View/1003/Sundance-Meadows-Water-District-Board-of-Directors',
];

function cleanText(raw: string): string {
  return words(
    raw.replace(/(?:\u200b|\u200c|\u200d|\ufeff)/gu, '').replace(/(?:\u00a0|\u2002|\u2003)/gu, ' '),
  );
}

/** Joins PDF items on one line while preserving tight kerning (e.g. `O’Hare`, `2026`). */
function joinLineItems(items: readonly PdfItem[]): string {
  if (items.length === 0) return '';
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let out = sorted[0]?.str ?? '';
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (!prev || !curr) continue;
    const gap = curr.x - (prev.x + prev.width);
    const tight =
      gap <= 1.8 &&
      !/[:;]$/u.test(prev.str) &&
      (/^[,'.’\-–—)]/u.test(curr.str) ||
        /['’\-–—(]$/u.test(prev.str) ||
        (/\d$/u.test(prev.str) && /^\d/u.test(curr.str)));
    out += tight ? curr.str : ` ${curr.str}`;
  }
  return cleanText(out);
}

/** True when a board/district name belongs to an appointed or non-general-electorate WY entity. */
export function isExcludedWyCountyBoard(name: string): boolean {
  const cleaned = cleanText(name);
  if (cleaned === '') return true;
  return EXCLUDED_BOARD_PATTERNS.some((re) => re.test(cleaned));
}

/** True when an edition date string (`YYYY`, `YYYY-MM`, or `YYYY-MM-DD`) is 2025 or later. */
export function isWyEditionDate2025OrLater(editionDate: string | null | undefined): boolean {
  if (!editionDate) return false;
  const match = /^(20\d{2})(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/u.exec(
    editionDate.trim(),
  );
  if (match?.[1] === undefined) return false;
  return Number(match[1]) >= MIN_EDITION_YEAR;
}

/**
 * Extracts a document's printed edition date (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`).
 * Explicit `As of`, `Revised`, `Updated`, and full calendar dates take precedence over generic
 * year mentions so a 2024 document hosted under a 2025 filename is still recognized as 2024.
 */
export function extractWyEditionDateFromText(rawText: string): string | null {
  const scrubbed = rawText.replace(
    /(?:\bterm\s+(?:of\s+office|expires?|expired|ends?)|ends?)\s*[:–—-]?\s*[^\n]+/giu,
    ' ',
  );
  const text = cleanText(scrubbed).replace(/\b(20\d)\s+(\d)\b/gu, '$1$2');
  if (text === '') return null;

  // 1. Explicit "current as of Month D, YYYY" / "as of M/D/YYYY" / "Updated M/D/YYYY"
  const asOfNamed =
    /\b(?:current\s+as\s+of|as\s+of|revised|updated|effective|dated)\s+(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\.?\s+(?:(\d{1,2})(?:st|nd|rd|th)?,?\s+)?(20\d{2})\b/iu.exec(
      text,
    );
  if (asOfNamed?.[1] !== undefined && asOfNamed[3] !== undefined) {
    const month = MONTHS[asOfNamed[1].toLowerCase()];
    if (month !== undefined) {
      if (asOfNamed[2] !== undefined) {
        const day = Number(asOfNamed[2]);
        return `${asOfNamed[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
      return `${asOfNamed[3]}-${String(month).padStart(2, '0')}`;
    }
  }

  const asOfSlash =
    /\b(?:current\s+as\s+of|as\s+of|revised|updated|effective|dated)\s*[:.]?\s*(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/iu.exec(
      text,
    );
  if (asOfSlash?.[1] !== undefined && asOfSlash[2] !== undefined && asOfSlash[3] !== undefined) {
    return `${asOfSlash[3]}-${asOfSlash[1].padStart(2, '0')}-${asOfSlash[2].padStart(2, '0')}`;
  }

  // 2. Standalone header full dates ("24 November 2026", "November 20, 2025", "April 21, 2025", "6/12/2026")
  const dmyNamed =
    /\b(\d{1,2})\s+(january|february|march|april|may|june|july|august|september|october|november|december)\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (dmyNamed?.[1] !== undefined && dmyNamed[2] !== undefined && dmyNamed[3] !== undefined) {
    const month = MONTHS[dmyNamed[2].toLowerCase()];
    if (month !== undefined) {
      return `${dmyNamed[3]}-${String(month).padStart(2, '0')}-${dmyNamed[1].padStart(2, '0')}`;
    }
  }

  const mdyNamed =
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),\s*(20\d{2})\b/iu.exec(
      text,
    );
  if (mdyNamed?.[1] !== undefined && mdyNamed[2] !== undefined && mdyNamed[3] !== undefined) {
    const month = MONTHS[mdyNamed[1].toLowerCase()];
    if (month !== undefined) {
      return `${mdyNamed[3]}-${String(month).padStart(2, '0')}-${mdyNamed[2].padStart(2, '0')}`;
    }
  }

  const slashHeader = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(text);
  if (
    slashHeader?.[1] !== undefined &&
    slashHeader[2] !== undefined &&
    slashHeader[3] !== undefined
  ) {
    return `${slashHeader[3]}-${slashHeader[1].padStart(2, '0')}-${slashHeader[2].padStart(2, '0')}`;
  }

  // 3. Explicit edition-year phrases ("2026-2027 Final Budget", "2026 2027", "2026 County Directory", "Board Members 2026", "April 2026")
  const fyBudget =
    /\b(20[2-3]\d)\s*[-/]\s*20[2-3]\d\s+(?:final|proposed|amended)\s+budget\b/iu.exec(text);
  if (fyBudget?.[1] !== undefined) return fyBudget[1];

  const monthYear =
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(20[2-3]\d)\b/iu.exec(
      text,
    );
  if (monthYear?.[1] !== undefined && monthYear[2] !== undefined) {
    const month = MONTHS[monthYear[1].toLowerCase()];
    if (month !== undefined) {
      return `${monthYear[2]}-${String(month).padStart(2, '0')}`;
    }
  }

  const titledYear =
    /\b(20[2-3]\d)\s+(?:county\s+directory|board\s+of\s+directors|conservation\s+district|minutes|financials|meeting\s+dates|dates:|proposed\s+budget|final\s+budget)\b/iu.exec(
      text,
    );
  if (titledYear?.[1] !== undefined) return titledYear[1];

  const suffixYear =
    /\b(?:board\s+members|board\s+of\s+directors|water\s+district|special\s+districts?|updated)\s+(20[2-3]\d)\b/iu.exec(
      text,
    );
  if (suffixYear?.[1] !== undefined) return suffixYear[1];

  const twoYearSpan = /^(20[2-3]\d)\s+(20[2-3]\d)\b/u.exec(text);
  if (twoYearSpan?.[1] !== undefined && Number(twoYearSpan[2]) === Number(twoYearSpan[1]) + 1) {
    return twoYearSpan[1];
  }

  return null;
}

/** Parses PDF metadata CreationDate / ModDate (`D:YYYYMMDD...`) to ISO `YYYY-MM-DD`. */
export function parsePdfMetaDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = /D:(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])/u.exec(raw);
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/**
 * Parses a Wyoming term-end string into `{ written, iso }`.
 * Handles `MM/DD/YYYY`, `MM/DD/YY`, `MM/YYYY`, `MM/YY`, `Month YYYY`, `YYYY-YYYY`, and bare `YYYY`.
 * Enforces appointee election caps such as `"11/2028, must run for election in 2026"` -> `2026-11-30`.
 */
export function parseWyCountyTermEnd(
  raw: string | null | undefined,
  unitKind: DirectoryUnitKind = 'special_district',
): { readonly written: string | null; readonly iso: string | null } {
  if (!raw) return { written: null, iso: null };
  const cleaned = cleanText(raw)
    .replace(
      /^(?:term\s+(?:of\s+office|expires?|expired|ends?)|exp(?:ires?)?\.?|ends?)\s*[:–—-]?\s*/iu,
      '',
    )
    .trim();
  if (cleaned === '' || /^(?:n\/a|none|tbd|tba|open|vacant|unknown|-+|—+)$/iu.test(cleaned)) {
    return { written: null, iso: null };
  }

  // Appointee cap: "11/2028, must run for election in 2026" -> term ends after that election (2026-11-30)
  const mustRun = /\bmust\s+run\s+(?:for\s+election\s+)?in\s+(20\d{2})\b/iu.exec(cleaned);
  if (mustRun?.[1] !== undefined) {
    return { written: `${mustRun[1]}-11`, iso: `${mustRun[1]}-11-30` };
  }

  // Ballot appearance note: "Will Appear on the 2027 ballot as an Un-Expired 2-yr term..." -> 2027
  const ballotYear = /\b(?:appear\s+on\s+the\s+)?(20\d{2})\s+ballot\b/iu.exec(cleaned);
  if (ballotYear?.[1] !== undefined) {
    return {
      written: ballotYear[1],
      iso: normalizeTermEndIso(ballotYear[1], { state: 'WY', unitKind }),
    };
  }

  // Range with months: "August 2026 - August 2028" or "March 2024 to March 2028"
  const namedRange =
    /(?:[-–—]|\bto\b)\s*(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\.?,?\s+(20\d{2})\b/iu.exec(
      cleaned,
    );
  if (namedRange?.[1] !== undefined && namedRange[2] !== undefined) {
    const month = MONTHS[namedRange[1].toLowerCase()];
    if (month !== undefined) {
      const ym = `${namedRange[2]}-${String(month).padStart(2, '0')}`;
      return { written: ym, iso: normalizeTermEndIso(ym) };
    }
  }

  // Range with MM/YYYY: "11/2012 - 11/2028"
  const slashMyRange = /[-–—]\s*(0?[1-9]|1[0-2])\/(20\d{2})\b/u.exec(cleaned);
  if (slashMyRange?.[1] !== undefined && slashMyRange[2] !== undefined) {
    const ym = `${slashMyRange[2]}-${slashMyRange[1].padStart(2, '0')}`;
    return { written: ym, iso: normalizeTermEndIso(ym) };
  }

  // Range with years: "2024-2028"
  const yearRange = /\b20\d{2}\s*[-–—]\s*(20\d{2})\b/u.exec(cleaned);
  if (yearRange?.[1] !== undefined) {
    return {
      written: yearRange[1],
      iso: normalizeTermEndIso(yearRange[1], { state: 'WY', unitKind }),
    };
  }

  // Full US date: M/D/YYYY or M/D/YY
  const mdy = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2}|\d{2})\b/u.exec(cleaned);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const yearNum = mdy[3].length === 2 ? 2000 + Number(mdy[3]) : Number(mdy[3]);
    const month = Number(mdy[1]);
    const day = Number(mdy[2]);
    const maxDay = new Date(Date.UTC(yearNum, month, 0)).getUTCDate();
    if (yearNum >= 2000 && yearNum <= 2050 && day <= maxDay) {
      const iso = `${String(yearNum)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { written: iso, iso };
    }
  }

  // Named month + year: "November 2028", "Dec 2026", "May, 2027"
  const namedMy =
    /\b(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\.?,?\s+(20\d{2})\b/iu.exec(
      cleaned,
    );
  if (namedMy?.[1] !== undefined && namedMy[2] !== undefined) {
    const month = MONTHS[namedMy[1].toLowerCase()];
    if (month !== undefined) {
      const ym = `${namedMy[2]}-${String(month).padStart(2, '0')}`;
      return { written: ym, iso: normalizeTermEndIso(ym) };
    }
  }

  // MM/YYYY: "11/2028", "3/2028", "5/2027"
  const slashMy = /\b(0?[1-9]|1[0-2])\/(20\d{2})\b/u.exec(cleaned);
  if (slashMy?.[1] !== undefined && slashMy[2] !== undefined) {
    const ym = `${slashMy[2]}-${slashMy[1].padStart(2, '0')}`;
    return { written: ym, iso: normalizeTermEndIso(ym) };
  }

  // MM/YY (Carbon directory format: "12/28", "12/26", "03/28", "12/262" typo -> "12/26")
  const slashShort = /(?<![\d/])\b(0?[1-9]|1[0-2])\/(\d{2})(?:\d)?\b(?![\d/])/u.exec(cleaned);
  if (slashShort?.[1] !== undefined && slashShort[2] !== undefined) {
    const yearNum = 2000 + Number(slashShort[2]);
    if (yearNum >= 2000 && yearNum <= 2050) {
      const ym = `${String(yearNum)}-${slashShort[1].padStart(2, '0')}`;
      return { written: ym, iso: normalizeTermEndIso(ym) };
    }
  }

  // Bare 4-digit year: "2028"
  const bareYear = /\b(20[2-3]\d)\b/u.exec(cleaned);
  if (bareYear?.[1] !== undefined) {
    return {
      written: bareYear[1],
      iso: normalizeTermEndIso(bareYear[1], { state: 'WY', unitKind }),
    };
  }

  return { written: null, iso: null };
}

/**
 * True when an explicit term-end ISO date is still current on `readOn` and NOT expired in the
 * post-November-election turnover window (e.g. terms ending 30 November 2026, 31 December 2026, or
 * early January 2027 are rejected on 2026-12-27).
 */
export function isWyCountyTermCurrent(termEndIso: string | null, readOn: string): boolean {
  if (termEndIso === null || !/^\d{4}-\d{2}-\d{2}$/u.test(termEndIso)) return false;
  if (termEndIso < readOn) return false;
  const readYear = Number(readOn.slice(0, 4));
  const readMonth = Number(readOn.slice(5, 7));
  const endYear = Number(termEndIso.slice(0, 4));
  const endMonth = Number(termEndIso.slice(5, 7));
  const endDay = Number(termEndIso.slice(8, 10));
  if (endYear === readYear && readMonth >= 11 && endMonth <= 12) return false;
  if (endYear === readYear + 1 && readMonth >= 11 && endMonth === 1 && endDay <= 15) return false;
  return true;
}

/** Cleans an officeholder name, stripping nicknames and contact residuals while rejecting non-names. */
export function cleanWyCountyHolder(raw: string): HolderName | null {
  let text = cleanText(raw)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/gu, ' ')
    .replace(/\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/gu, ' ')
    .replace(/\b\d{3}[-.]\d{4}\b/gu, ' ')
    .replace(/\s*["“‘][^"”’]{1,24}["”’]\s*/gu, ' ')
    .replace(/\s*\([^)]{1,24}\)\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/^[,.\-–—\s]+|[,.\-–—\s]+$/gu, '')
    .trim();

  if (text === '' || VACANT_RE.test(text) || STREET_OR_CONTACT_RE.test(text)) return null;
  if (HIRED_STAFF_OR_NON_ELECTED_RE.test(text)) return null;

  // Strip trailing non-name suffixes that sometimes leak from inline layouts
  text = text.replace(/^(?:Dr\.?|Hon\.?)\s+/iu, '').trim();
  const cleaned = cleanHolder(text);
  if (cleaned !== null) return cleaned;

  // Support legitimate first names matching month words (e.g., "April Smith") without digits
  if (/^(?:April|June|August|May)\s+[A-Z][a-z]/u.test(text) && !/\d/u.test(text)) {
    const fb = holderName(text);
    if (fb !== null && fb.first !== null && fb.last !== null) return fb;
  }
  return null;
}

function defaultWyOfficeTitle(unitName: string, unitKind: DirectoryUnitKind): string {
  if (unitKind === 'school_district') return 'Trustee';
  if (unitKind === 'city' || unitKind === 'town') return 'Council Member';
  if (/\b(?:college|cemetery|hospital|health|senior|museum)\b/iu.test(unitName)) return 'Trustee';
  if (/\bconservation\b/iu.test(unitName)) return 'Supervisor';
  return 'Director';
}

function normalizeWyRole(rawRole: string | null | undefined, fallback: string): string {
  if (!rawRole) return fallback;
  const cleaned = cleanText(rawRole)
    .replace(/\bmemeber\b/giu, 'Member')
    .replace(/^[-–—:,\s]+|[-–—:,\s]+$/gu, '');
  if (cleaned === '') return fallback;
  if (HIRED_STAFF_OR_NON_ELECTED_RE.test(cleaned)) return '';
  if (/^vice[-\s]*chair(?:man|woman|person)?$/iu.test(cleaned)) return 'Vice Chair';
  if (/^chair(?:man|woman|person)?$/iu.test(cleaned)) return 'Chair';
  if (/^vice[-\s]*pres(?:ident)?\.?$/iu.test(cleaned)) return 'Vice President';
  if (/^pres(?:ident)?\.?$/iu.test(cleaned)) return 'President';
  if (/^sec(?:retary)?\.?\s*[-/]\s*treas(?:urer)?\.?$/iu.test(cleaned))
    return 'Secretary-Treasurer';
  if (/^chair\s*\/\s*treas(?:urer)?\.?$/iu.test(cleaned)) return 'Chair-Treasurer';
  if (/^pres(?:ident)?\s*\/\s*treas(?:urer)?\.?$/iu.test(cleaned)) return 'President-Treasurer';
  if (/^vice\s*pres(?:ident)?\s*\/\s*sec(?:retary)?\.?$/iu.test(cleaned)) {
    return 'Vice President-Secretary';
  }
  if (/^sec(?:retary)?\.?$/iu.test(cleaned)) return 'Secretary';
  if (/^treas(?:urer)?\.?$/iu.test(cleaned)) return 'Treasurer';
  if (/^clerk$/iu.test(cleaned)) return 'Clerk';
  if (/^mayor$/iu.test(cleaned)) return 'Mayor';
  if (/^council\s*member$/iu.test(cleaned)) return 'Council Member';
  if (/^rural\s+supervisor$/iu.test(cleaned)) return 'Supervisor';
  if (/^urban\s+supervisor$/iu.test(cleaned)) return 'Supervisor';
  if (/^at[-\s]*large\s+supervisor$/iu.test(cleaned)) return 'Supervisor';
  if (/^supervisor$/iu.test(cleaned)) return 'Supervisor';
  if (/^trustee(?:\s+at[-\s]*large)?$/iu.test(cleaned)) return 'Trustee';
  if (/^director$/iu.test(cleaned)) return 'Director';
  if (/^(?:board\s+member|member(?:\s+at[-\s]*large)?)$/iu.test(cleaned)) return fallback;
  return cleaned;
}

function normalizeDisplayUnit(raw: string): string {
  const pre = cleanText(raw);
  const wasAllCaps = pre !== '' && !/[a-z]/u.test(pre);
  const cleaned = pre
    .replace(/[—–]/gu, '-')
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/\bNo\.?\s*(\d+)\b/giu, '#$1')
    .replace(/\bServics\b/giu, 'Services')
    .replace(/\bISD\b/gu, 'Improvement and Service District')
    .replace(/\bI\s+and\s+S\s+District\b/giu, 'Improvement and Service District')
    .replace(/\s+/gu, ' ')
    .trim();
  if (wasAllCaps && cleaned !== '') {
    return normalizeCase(cleaned.toUpperCase())
      .replace(/\bAnd\b/gu, 'and')
      .replace(/\bOf\b/gu, 'of')
      .replace(/\bThe\b/gu, 'the')
      .replace(/\bEms\b/gu, 'EMS');
  }
  return cleaned;
}

function buildCleanWyRow(
  ctx: WyParseContext,
  input: {
    readonly unitName: string;
    readonly unitKind: DirectoryUnitKind;
    readonly officeTitle: string;
    readonly seat?: string | null;
    readonly holder: HolderName;
    readonly party?: string | null;
    readonly termEnd?: string | null;
    readonly sourceUrl?: string;
    readonly asOf?: string | null;
  },
): DirectoryRow | null {
  const unitName = normalizeDisplayUnit(input.unitName);
  const officeTitle = cleanText(input.officeTitle);
  const seat = input.seat ? cleanText(input.seat) : null;
  if (unitName === '' || officeTitle === '') return null;
  if (isExcludedWyCountyBoard(unitName)) return null;
  if (HIRED_STAFF_OR_NON_ELECTED_RE.test(officeTitle)) return null;

  const quoteParts = [
    unitName,
    seat !== null && seat !== '' ? `${officeTitle} (${seat})` : officeTitle,
    input.holder.full,
  ];
  if (input.termEnd) quoteParts.push(`term ends ${input.termEnd}`);

  const row = directoryRow({
    directory: ctx.directory,
    unit: {
      state: 'WY',
      name: unitName,
      kind: input.unitKind,
      county: ctx.county,
    },
    bodyName: unitName,
    officeTitle,
    seat: seat === '' ? null : seat,
    holder: input.holder,
    party: input.party ?? null,
    termEnd: input.termEnd ?? null,
    selection: 'elected',
    sourceUrl: input.sourceUrl ?? ctx.sourceUrl,
    quote: quoteParts.join(' | '),
    asOf: input.asOf ?? ctx.editionDate ?? null,
    readOn: ctx.readOn,
  });
  if (rowCarriesContact(row)) return null;
  return row;
}

function dedupeWyRows(rows: readonly DirectoryRow[]): DirectoryRow[] {
  const seen = new Set<string>();
  const out: DirectoryRow[] = [];
  for (const row of rows) {
    const key = [
      row.unit.name.toLowerCase(),
      (row.officeTitle ?? '').toLowerCase(),
      (row.seat ?? '').toLowerCase(),
      (row.holder?.full ?? '').toLowerCase(),
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

// ============================================================================
// 1. Carbon County (2026 County Directory PDF)
// ============================================================================

const CARBON_ROLE_SUFFIX_RE =
  /,\s*(Vice[-\s]*Chairman|Chairman|Vice[-\s]*Chair|Chair|Vice[-\s]*President|President|Secretary\s*\/\s*Treasurer|Secretary|Treasurer|Trustee|Director|Member(?:\s+at\s+Large)?)\s*$/iu;

/**
 * Parses Carbon County's annual County Directory PDF.
 * Enforces the 2025+ edition date on the cover page, emits only special districts and school
 * districts explicitly marked `Elected` (excluding appointed boards, JPBs, predator, recreation,
 * and conservancy boards) plus municipal mayors and councils with printed `(MM/YY)` terms,
 * drops all home addresses and phone numbers, and filters expired terms.
 */
export function parseWyCarbonDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  ctx: WyParseContext,
): readonly DirectoryRow[] {
  const coverText = (pages[0] ?? []).map(joinLineItems).join('\n');
  const editionDate = extractWyEditionDateFromText(coverText) ?? ctx.editionDate ?? null;
  if (!isWyEditionDate2025OrLater(editionDate)) return [];

  const rows: DirectoryRow[] = [];
  let section: 'pre' | 'districts' | 'schools' | 'municipal' = 'pre';
  let currentBoard = '';
  let currentKind = 'special_district' as DirectoryUnitKind;
  let currentElected = false;
  let headingBuffer: string[] = [];
  let inSchoolTrustees = false;
  let municipalRole: 'Mayor' | 'Council Member' | null = null;
  let municipalSkipStaff = false;

  const flushHeading = (newHeading: string, isMuni: boolean): void => {
    currentBoard = newHeading;
    currentElected = false;
    inSchoolTrustees = false;
    municipalRole = null;
    municipalSkipStaff = false;
    if (isMuni) {
      currentKind = /^CITY\s+OF\b/iu.test(newHeading) ? 'city' : 'town';
      currentElected = true;
    } else if (/^SCHOOL\s+DISTRICT\b/iu.test(newHeading)) {
      currentKind = 'school_district';
      currentBoard = `Carbon County ${normalizeDisplayUnit(newHeading)}`;
    } else {
      currentKind = 'special_district';
    }
  };

  for (let pIdx = 1; pIdx < pages.length; pIdx += 1) {
    const lines = pages[pIdx] ?? [];
    for (const line of lines) {
      const full = joinLineItems(line);
      if (full === '' || /^\d{1,2}$/u.test(full)) continue;

      if (/^SCHOOL\s+DISTRICTS$/iu.test(full)) {
        section = 'schools';
        headingBuffer = [];
        currentBoard = '';
        currentElected = false;
        continue;
      }
      if (/^CITIES\s*(?:&|AND)\s*TOWNS$/iu.test(full)) {
        section = 'municipal';
        headingBuffer = [];
        currentBoard = '';
        currentElected = false;
        continue;
      }
      if (/^COURTS$/iu.test(full)) {
        section = 'pre';
        continue;
      }
      if (section === 'pre' && /^BAGGS\s+CEMETERY\s+DISTRICT$/iu.test(full)) {
        section = 'districts';
      }
      if (section === 'pre') continue;

      // --- Municipal section (Cities & Towns) ---
      if (section === 'municipal') {
        if (/^(?:ATTORNEYS|SUBJECT\s+INDEX)\b/iu.test(full)) {
          section = 'pre';
          continue;
        }
        const muniMatch = /^(CITY\s+OF\s+[A-Z][A-Z\s]+|TOWN\s+OF\s+[A-Z][A-Z\s]+)$/u.exec(full);
        if (muniMatch?.[1] !== undefined && !/\bContinued\b/iu.test(full)) {
          flushHeading(muniMatch[1].trim(), true);
          continue;
        }
        if (currentBoard === '') continue;

        // Read strictly left of the phone column (x < 380)
        const leftText = cleanText(rangeX(line, 0, 380));
        if (leftText === '') continue;

        if (/^Mayor\b/iu.test(leftText)) {
          municipalRole = 'Mayor';
          municipalSkipStaff = false;
        } else if (/^(?:City\s+|Town\s+)?Council\b/iu.test(leftText)) {
          municipalRole = 'Council Member';
          municipalSkipStaff = false;
        } else if (
          /^(?:Town|City)\s+(?:Clerk|Attorney|Manager|Administrator)|^Clerk\s*\/\s*Treasurer|^Police|^Municipal\s+Judge|^Public\s+Works|^Fire\s+Department|^Treasurer\b|^Recreation\s+Director/iu.test(
            leftText,
          )
        ) {
          municipalSkipStaff = true;
          continue;
        }
        if (municipalSkipStaff || municipalRole === null) continue;

        const nameTerm = /^([A-Za-z][A-Za-z.'’\-\s]{2,45}?)\s*\(\s*(\d{1,2}\/\d{2,3})\s*\)/iu.exec(
          leftText.replace(/^(?:Mayor|(?:City\s+|Town\s+)?Council)\s*[.…\s]*/iu, ''),
        );
        if (nameTerm?.[1] === undefined || nameTerm[2] === undefined) continue;
        const holder = cleanWyCountyHolder(nameTerm[1]);
        if (holder === null) continue;
        const term = parseWyCountyTermEnd(nameTerm[2], currentKind);
        if (!isWyCountyTermCurrent(term.iso, ctx.readOn)) continue;
        const row = buildCleanWyRow(
          { ...ctx, editionDate },
          {
            unitName: currentBoard,
            unitKind: currentKind,
            officeTitle: municipalRole,
            holder,
            termEnd: term.written,
            asOf: editionDate,
          },
        );
        if (row !== null) rows.push(row);
        continue;
      }

      // --- Districts & School Districts sections ---
      const firstX = Math.min(...line.map((it) => it.x));
      const isCenteredHeading =
        firstX >= 145 &&
        !/\.{4,}/u.test(full) &&
        !/^\(\d{3}\)/u.test(full) &&
        !/^P\.?O\.?\s*Box/iu.test(full) &&
        !/^\d+\s+[A-Za-z]/u.test(full) &&
        !/^(?:Website|Email|E-mail|Hours):/iu.test(full) &&
        !/Member\s+Board|Year\s+Terms|Appointments?\s+made/iu.test(full) &&
        /^[A-Z][A-Z0-9\s&.,'’\-—/#]+$/u.test(full) &&
        !/^(?:AT\s+LARGE|CATTLEMEN|SHEEPMEN|SPORTSMEN|TRUSTEES)$/iu.test(full) &&
        full.length >= 6;

      if (isCenteredHeading) {
        headingBuffer.push(full);
        continue;
      }

      if (headingBuffer.length > 0) {
        flushHeading(headingBuffer.join(' '), false);
        headingBuffer = [];
      }

      if (/^Trustees$/iu.test(full)) {
        inSchoolTrustees = true;
        continue;
      }

      // Board governance metadata line
      if (/Year\s+Terms|Member\s+Board|Appointments?\s+made|appointed\s+by/iu.test(full)) {
        if (/\bAppointments?\s+made\b|\bappointed\s+by\b|\bappointed\s+from\b/iu.test(full)) {
          currentElected = false;
        } else if (/\bElected\b/iu.test(full) && !/\bExcept\b/iu.test(full)) {
          currentElected = true;
        }
        continue;
      }

      if (!currentElected || currentBoard === '' || isExcludedWyCountyBoard(currentBoard)) continue;
      if (currentKind === 'school_district' && !inSchoolTrustees) continue;
      if (/\bBoard\s+Appointed\b|\bAssociate\b/iu.test(full)) continue;
      if (HIRED_STAFF_OR_NON_ELECTED_RE.test(full)) continue;

      // Skip address/phone lines under school trustees (contain phone or WY zip, no MM/YY term at right)
      const rightItems = line.filter((it) => it.x >= 415);
      const rightText = joinLineItems(rightItems);
      const hasTermAtRight =
        /^\d{1,2}\/\d{2}$/u.test(rightText) || /\.{3,}\s*(\d{1,2}\/\d{2})\s*$/u.test(full);
      if (!hasTermAtRight) continue;

      const termRaw = /^\d{1,2}\/\d{2}$/u.test(rightText)
        ? rightText
        : (/(\d{1,2}\/\d{2})\s*$/u.exec(full)?.[1] ?? null);
      if (termRaw === null) continue;

      const term = parseWyCountyTermEnd(termRaw, currentKind);
      if (!isWyCountyTermCurrent(term.iso, ctx.readOn)) continue;

      // Extract name from left column and optional seat/role from middle column
      const leftChunk = joinLineItems(line.filter((it) => it.x < 292))
        .replace(/\.{2,}.*$/u, '')
        .replace(/…+.*$/u, '')
        .trim();
      const midChunk = joinLineItems(line.filter((it) => it.x >= 292 && it.x < 415))
        .replace(/\.{2,}.*$/u, '')
        .replace(/…+.*$/u, '')
        .replace(/\d{1,2}\/\d{2}\s*$/u, '')
        .trim();

      if (leftChunk === '' || VACANT_RE.test(leftChunk)) continue;

      let namePart = leftChunk;
      let rolePart: string | null = null;
      let seatPart: string | null = null;

      const suffixRole = CARBON_ROLE_SUFFIX_RE.exec(namePart);
      if (suffixRole?.[1] !== undefined) {
        rolePart = suffixRole[1];
        namePart = namePart.slice(0, suffixRole.index).trim();
      }

      if (midChunk !== '') {
        if (/^(?:Rural|Urban|At[-\s]*Large)$/iu.test(midChunk)) {
          seatPart = normalizeCase(midChunk).replace(/\bAt-Large\b/iu, 'At-Large');
        } else if (rolePart === null && !HIRED_STAFF_OR_NON_ELECTED_RE.test(midChunk)) {
          rolePart = midChunk;
        }
      }

      const holder = cleanWyCountyHolder(namePart);
      if (holder === null) continue;

      const fallbackRole = defaultWyOfficeTitle(currentBoard, currentKind);
      const officeTitle = normalizeWyRole(rolePart, fallbackRole);
      if (officeTitle === '') continue;

      const row = buildCleanWyRow(
        { ...ctx, editionDate },
        {
          unitName: currentBoard,
          unitKind: currentKind,
          officeTitle,
          seat: seatPart,
          holder,
          termEnd: term.written,
          asOf: editionDate,
        },
      );
      if (row !== null) rows.push(row);
    }
  }

  return applyWyStaleEditionGuard(dedupeWyRows(rows), editionDate, ctx.lastElectionDate);
}

// ============================================================================
// 2. Park County (Elected Officials PDF)
// ============================================================================

const PARK_SKIP_OFFICE_RE =
  /^(?:President|Vice-?President|U\.?S\.?\s+(?:Senator|Representative)|Supreme\s+Court|Fifth\s+Judicial|Governor|Secretary\s+of\s+State|State\s+(?:Auditor|Treasurer|Superintendent|Senator|Representative)|Park\s+County\s+(?:Commissioner|Sheriff|Assessor|Clerk|Coroner|Treasurer|&?\s*Prosecuting\s+Attorney))\b/iu;

function parseParkOfficeCell(officeCell: string): {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly seat: string | null;
} | null {
  const text = cleanText(officeCell);
  if (text === '' || PARK_SKIP_OFFICE_RE.test(text)) return null;

  // Mayor - City of Powell / Mayor - Town of Meeteetse
  const mayor = /^Mayor\s*[-–—]\s*((?:City|Town)\s+of\s+[A-Za-z\s]+)$/iu.exec(text);
  if (mayor?.[1] !== undefined) {
    const unitName = mayor[1].trim();
    const unitKind: DirectoryUnitKind = /^City\b/iu.test(unitName) ? 'city' : 'town';
    return { unitName, unitKind, officeTitle: 'Mayor', seat: null };
  }

  // Powell City Council Member Ward 1 / Meeteetse Town Council Member
  const council = /^([A-Za-z\s]+?)\s+(City|Town)\s+Council\s+Member(?:\s+(Ward\s+\d+))?$/iu.exec(
    text,
  );
  if (council?.[1] !== undefined && council[2] !== undefined) {
    const kindWord = council[2].toLowerCase() === 'city' ? 'City' : 'Town';
    const unitName = `${kindWord} of ${council[1].trim()}`;
    const unitKind: DirectoryUnitKind = kindWord === 'City' ? 'city' : 'town';
    return {
      unitName,
      unitKind,
      officeTitle: 'Council Member',
      seat: council[3]?.trim() ?? null,
    };
  }

  // Northwest College Trustee Subdistrict A (Powell)
  const college = /^Northwest\s+College\s+Trustee(?:\s+(Subdistrict\s+[A-Z0-9]+))?/iu.exec(text);
  if (college !== null) {
    return {
      unitName: 'Northwest College',
      unitKind: 'special_district',
      officeTitle: 'Trustee',
      seat: college[1]?.trim() ?? null,
    };
  }

  // School districts: Park County School District #1 Trustee (Powell) / Big Horn School District #1 Trustee Area A
  const school = /^(.+?\bSchool\s+District\s+#?\d+)\s+Trustee(?:\s+(Area\s+[A-Z0-9]+))?/iu.exec(
    text,
  );
  if (school?.[1] !== undefined) {
    return {
      unitName: school[1].trim(),
      unitKind: 'school_district',
      officeTitle: 'Trustee',
      seat: school[2]?.trim() ?? null,
    };
  }

  // Fire / Cemetery / Conservation / Hospital / Museum districts
  const district =
    /^(.+?\bDistrict(?:\s+#?\d+)?)\s+(Director|Trustee|Supervisor)(?:\s*[-–—]?\s*(.+))?$/iu.exec(
      text,
    );
  if (district?.[1] !== undefined && district[2] !== undefined) {
    const unitName = district[1].trim();
    const officeTitle = normalizeWyRole(district[2], 'Director');
    let seat = district[3]?.replace(/\([^)]*\)/gu, '').trim() ?? null;
    if (seat !== null) {
      seat = seat.replace(/^[-–—\s]+|[-–—\s]+$/gu, '').trim();
      if (/^\d+$/u.test(seat)) seat = `Director ${seat}`;
      if (seat === '') seat = null;
    }
    return { unitName, unitKind: 'special_district', officeTitle, seat };
  }

  return null;
}

/**
 * Parses Park County's Elected Officials PDF.
 * Reads strictly left of the Phone/Email columns (`x < phoneColX - 4`), stops before party
 * committee pages, verifies the printed 2025+ update date, and filters expired 2024/2026 terms.
 */
export function parseWyParkDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  ctx: WyParseContext,
): readonly DirectoryRow[] {
  const p1Text = (pages[0] ?? []).map(joinLineItems).join('\n');
  const editionDate = extractWyEditionDateFromText(p1Text) ?? ctx.editionDate ?? null;
  if (!isWyEditionDate2025OrLater(editionDate)) return [];

  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    const pageText = page.map(joinLineItems).join('\n');
    if (/\b(?:REPUBLICAN|DEMOCRATIC)\s+PARTY\s+OFFICERS\b/iu.test(pageText)) {
      break;
    }

    // Locate header columns dynamically; default to observed Park PDF geometry
    let officialX = 188;
    let partyX = 270;
    let termX = 315;
    let expiresX = 370;
    let phoneX = 400;

    for (const line of page) {
      const text = joinLineItems(line);
      if (/\bOffice\b/u.test(text) && /\bOfficial\b/u.test(text) && /\bExpires\b/u.test(text)) {
        for (const item of line) {
          if (/^Official$/iu.test(item.str.trim())) officialX = item.x - 32;
          if (/^Party$/iu.test(item.str.trim())) partyX = item.x - 14;
          if (/^Term$/iu.test(item.str.trim())) termX = item.x - 16;
          if (/^Expires$/iu.test(item.str.trim())) expiresX = item.x - 4;
          if (/^Phone$/iu.test(item.str.trim())) phoneX = item.x - 10;
        }
        break;
      }
    }

    for (const line of page) {
      const officeCell = cleanText(rangeX(line, 0, officialX));
      if (
        officeCell === '' ||
        /^Office$/iu.test(officeCell) ||
        /^Park County Elected/iu.test(officeCell)
      ) {
        continue;
      }

      const parsedOffice = parseParkOfficeCell(officeCell);
      if (parsedOffice === null) continue;

      // Read strictly left of Phone column (zero PII at parse time)
      const officialCell = cleanText(rangeX(line, officialX, partyX));
      const partyCell = cleanText(rangeX(line, partyX, termX));
      const expiresCell = cleanText(rangeX(line, expiresX, phoneX));

      const holder = cleanWyCountyHolder(officialCell);
      if (holder === null) continue;

      const term = parseWyCountyTermEnd(expiresCell, parsedOffice.unitKind);
      if (!isWyCountyTermCurrent(term.iso, ctx.readOn)) continue;

      const row = buildCleanWyRow(
        { ...ctx, editionDate },
        {
          unitName: parsedOffice.unitName,
          unitKind: parsedOffice.unitKind,
          officeTitle: parsedOffice.officeTitle,
          seat: parsedOffice.seat,
          holder,
          party: normalizeParty(partyCell),
          termEnd: term.written,
          asOf: editionDate,
        },
      );
      if (row !== null) rows.push(row);
    }
  }

  return applyWyStaleEditionGuard(dedupeWyRows(rows), editionDate, ctx.lastElectionDate);
}

// ============================================================================
// 3. Crook County (Per-District Special-District PDFs)
// ============================================================================

const CROOK_INLINE_ROLE_RE =
  /,\s*(Vice[-\s]*President|President|Vice[-\s]*Chairman|Chairman|Vice[-\s]*Chair|Chair|Secretary\s*[-/]\s*Treasurer|Secretary|Treasurer|Director|Trustee|Member)\s*$/iu;

const CROOK_DASH_ROLE_RE =
  /^([A-Za-z][A-Za-z.'’\-\s]{2,45}?)\s*[–—-]\s*(Vice[-\s]*President|President|Vice[-\s]*Chairman|Chairman|Vice[-\s]*Chair|Chair|Secretary\s*[-/]\s*Treasurer|Secretary|Treasurer|Director|Trustee|Member)\s*$/iu;

/**
 * Parses one Crook County special-district board PDF.
 * Strictly enforces a printed edition date of 2025 or later (refusing older files such as
 * `As of 5/7/2024`), requires explicit verified future terms, strips all addresses/phones/emails/
 * spouse names, and excludes accountants and operators.
 */
export function parseWyCrookDistrictPages(
  pages: readonly (readonly PdfLine[])[],
  districtName: string,
  ctx: WyParseContext,
): readonly DirectoryRow[] {
  if (isExcludedWyCountyBoard(districtName)) return [];
  const allLines = pages.flat();
  if (allLines.length === 0) return [];

  const fullText = allLines.map(joinLineItems).join('\n');
  const decodedUrl = decodeURIComponent(ctx.sourceUrl);
  const urlUpdatedYear = /\bupdated\s+(20[2-3]\d)\b/iu.exec(decodedUrl)?.[1] ?? null;
  const editionDate = extractWyEditionDateFromText(fullText) ?? urlUpdatedYear;
  if (!isWyEditionDate2025OrLater(editionDate)) return [];

  const defaultRole = defaultWyOfficeTitle(districtName, 'special_district');
  const rows: DirectoryRow[] = [];

  // Layout A: CCNRD Conservation District Reorganization Form ("Name: X Board Title: Y Position: Z" + "Year term expires: YYYY")
  if (/\bYear\s+term\s+expires\s*:/iu.test(fullText)) {
    let pendingName: string | null = null;
    let pendingRole: string | null = null;
    let pendingSeat: string | null = null;
    for (const line of allLines) {
      const text = joinLineItems(line);
      const nameMatch =
        /^Name\s*:\s*(.+?)\s+Board\s+Title\s*:\s*(.+?)(?:\s+Position\s*:\s*(.+))?$/iu.exec(text);
      if (nameMatch?.[1] !== undefined) {
        pendingName = nameMatch[1].trim();
        pendingRole = nameMatch[2]?.trim() ?? null;
        pendingSeat = nameMatch[3]?.trim() ?? null;
        continue;
      }
      const expMatch = /\bYear\s+term\s+expires\s*:\s*(20\d{2})\b/iu.exec(text);
      if (expMatch?.[1] !== undefined && pendingName !== null) {
        const holder = cleanWyCountyHolder(pendingName);
        const term = parseWyCountyTermEnd(expMatch[1], 'special_district');
        if (holder !== null && isWyCountyTermCurrent(term.iso, ctx.readOn)) {
          const officeTitle = normalizeWyRole(pendingRole, defaultRole);
          if (officeTitle !== '') {
            const row = buildCleanWyRow(
              { ...ctx, editionDate },
              {
                unitName: districtName,
                unitKind: 'special_district',
                officeTitle,
                seat: pendingSeat,
                holder,
                termEnd: term.written,
                asOf: editionDate,
              },
            );
            if (row !== null) rows.push(row);
          }
        }
        pendingName = null;
        pendingRole = null;
        pendingSeat = null;
      }
    }
    return dedupeWyRows(rows);
  }

  // Layout B: Kara Circle & Windy Way (2-column: Name + Position on left x < 340, Term expires on right x >= 340)
  if (allLines.some((l) => l.some((it) => it.x >= 340 && /\bTerm\s+expires/iu.test(it.str)))) {
    let pendingName: string | null = null;
    let pendingTerm: string | null = null;
    let pendingRole: string | null = null;
    const flush = (): void => {
      if (pendingName !== null && pendingTerm !== null) {
        const holder = cleanWyCountyHolder(pendingName);
        const term = parseWyCountyTermEnd(pendingTerm, 'special_district');
        if (holder !== null && isWyCountyTermCurrent(term.iso, ctx.readOn)) {
          const officeTitle = normalizeWyRole(pendingRole, defaultRole);
          if (officeTitle !== '') {
            const row = buildCleanWyRow(
              { ...ctx, editionDate },
              {
                unitName: districtName,
                unitKind: 'special_district',
                officeTitle,
                holder,
                termEnd: term.written,
                asOf: editionDate,
              },
            );
            if (row !== null) rows.push(row);
          }
        }
      }
      pendingName = null;
      pendingTerm = null;
      pendingRole = null;
    };

    for (const line of allLines) {
      const left = cleanText(rangeX(line, 0, 340));
      const right = cleanText(rangeX(line, 340, 9999));
      if (/^List\s+of\s+Directors|^Improvement\s+and\s+Service|^As\s+of\b/iu.test(left)) continue;
      if (/^Position\s*:\s*(.+)$/iu.test(left)) {
        pendingRole = /^Position\s*:\s*(.+)$/iu.exec(left)?.[1]?.trim() ?? null;
        flush();
        continue;
      }
      if (/\bTerm\s+expires\s*:/iu.test(right)) {
        pendingTerm = right;
      }
      if (
        left !== '' &&
        !STREET_OR_CONTACT_RE.test(left) &&
        !/\b(?:WY|Wyoming)\s+\d{5}\b/iu.test(left) &&
        !/^Position\s*:/iu.test(left) &&
        cleanWyCountyHolder(left) !== null
      ) {
        if (pendingName !== null) flush();
        pendingName = left;
      }
    }
    flush();
    return dedupeWyRows(rows);
  }

  // Layout C: Crook County Medical Services District (Name/Role/(Area) YYYY-YYYY strictly left of Telephone col x < 300)
  if (/\bDirector\s+Name\b/iu.test(fullText) && /\bTelephone\b/iu.test(fullText)) {
    let pendingName: string | null = null;
    let pendingRole: string | null = null;
    for (const line of allLines) {
      const left = cleanText(rangeX(line, 0, 300));
      if (left === '' || /^Director\s+Name\b|^20\d{2}$|^Crook\s+County/iu.test(left)) continue;
      if (STREET_OR_CONTACT_RE.test(left)) continue;
      const areaTerm = /^\(([^)]+)\)\s*(20\d{2}\s*[-–—]\s*20\d{2})$/u.exec(left);
      if (areaTerm?.[1] !== undefined && areaTerm[2] !== undefined && pendingName !== null) {
        const holder = cleanWyCountyHolder(pendingName);
        const term = parseWyCountyTermEnd(areaTerm[2], 'special_district');
        if (holder !== null && isWyCountyTermCurrent(term.iso, ctx.readOn)) {
          const officeTitle = normalizeWyRole(pendingRole, defaultRole);
          if (officeTitle !== '') {
            const row = buildCleanWyRow(
              { ...ctx, editionDate },
              {
                unitName: districtName,
                unitKind: 'special_district',
                officeTitle,
                seat: areaTerm[1].trim(),
                holder,
                termEnd: term.written,
                asOf: editionDate,
              },
            );
            if (row !== null) rows.push(row);
          }
        }
        pendingName = null;
        pendingRole = null;
        continue;
      }
      if (
        /^(?:President|Vice[-\s]*President|Chair(?:man)?|Vice[-\s]*Chair|Secretary|Treasurer|Trustee|Director|Member)$/iu.test(
          left,
        )
      ) {
        pendingRole = left;
        continue;
      }
      if (cleanWyCountyHolder(left) !== null) {
        pendingName = left;
        pendingRole = null;
      }
    }
    return dedupeWyRows(rows);
  }

  // Layout D: Tower Ridge ("President/Treasurer (expire 2030)" or "Secretary (2027)" followed by Name)
  if (allLines.some((l) => /\((?:expire\s+)?20\d{2}\)\s*$/iu.test(joinLineItems(l)))) {
    let pendingRole: string | null = null;
    let pendingTerm: string | null = null;
    for (const line of allLines) {
      const text = joinLineItems(line);
      const roleTerm = /^([A-Za-z/\s-]+?)\s*\(\s*(?:expire[sd]?\s+)?(20\d{2})\s*\)\s*$/iu.exec(
        text,
      );
      if (roleTerm?.[1] !== undefined && roleTerm[2] !== undefined) {
        pendingRole = roleTerm[1].trim();
        pendingTerm = roleTerm[2];
        continue;
      }
      if (pendingRole !== null && pendingTerm !== null) {
        const holder = cleanWyCountyHolder(text);
        const term = parseWyCountyTermEnd(pendingTerm, 'special_district');
        if (holder !== null && isWyCountyTermCurrent(term.iso, ctx.readOn)) {
          const officeTitle = normalizeWyRole(pendingRole, defaultRole);
          if (officeTitle !== '') {
            const row = buildCleanWyRow(
              { ...ctx, editionDate },
              {
                unitName: districtName,
                unitKind: 'special_district',
                officeTitle,
                holder,
                termEnd: term.written,
                asOf: editionDate,
              },
            );
            if (row !== null) rows.push(row);
          }
        }
        pendingRole = null;
        pendingTerm = null;
      }
    }
    return dedupeWyRows(rows);
  }

  // Layout E: Generic single-column Crook blocks (Aladdin left-col, EMS, Museum, Senior Citizens, Vista West, Warbonnet)
  const hasRightStaffCol = allLines.some((l) =>
    l.some((it) => it.x >= 340 && HIRED_STAFF_OR_NON_ELECTED_RE.test(it.str)),
  );
  let pendingName: string | null = null;
  let pendingRole: string | null = null;
  let currentSectionRole: string | null = null;

  for (const line of allLines) {
    const text = hasRightStaffCol ? cleanText(rangeX(line, 0, 340)) : joinLineItems(line);
    if (text === '') continue;

    // Stop before footer summary or hired-staff sections (Vista West Accountant/Operator, Warbonnet footer)
    if (
      /Accountant|Bookkeeper|Waste\s*Water\s+Operator/iu.test(text) ||
      /\/\s*[A-Z][a-z]+\s+[A-Z][a-z]+,\s*(?:Secretary|Treasurer|President)/u.test(text)
    ) {
      pendingName = null;
      pendingRole = null;
      continue;
    }

    // Standalone role label line (Warbonnet: "President:", "Secretary:", "Treasurer:")
    const roleHeader =
      /^(President|Vice[-\s]*President|Chairman|Vice[-\s]*Chairman|Chair|Secretary|Treasurer|Director|Trustee)\s*:$/iu.exec(
        text,
      );
    if (roleHeader?.[1] !== undefined) {
      currentSectionRole = roleHeader[1];
      continue;
    }

    // Inline name + parenthetical term: "Christy Philips (Term Expires: May, 2027)"
    const inlineTerm = /^(.+?)\s*\(\s*Term\s+Expires?\s*[:.]?\s*([^)]+)\)\s*$/iu.exec(text);
    if (inlineTerm?.[1] !== undefined && inlineTerm[2] !== undefined) {
      const holder = cleanWyCountyHolder(inlineTerm[1]);
      const term = parseWyCountyTermEnd(inlineTerm[2], 'special_district');
      if (holder !== null && isWyCountyTermCurrent(term.iso, ctx.readOn)) {
        const officeTitle = normalizeWyRole(currentSectionRole, defaultRole);
        if (officeTitle !== '') {
          const row = buildCleanWyRow(
            { ...ctx, editionDate },
            {
              unitName: districtName,
              unitKind: 'special_district',
              officeTitle,
              holder,
              termEnd: term.written,
              asOf: editionDate,
            },
          );
          if (row !== null) rows.push(row);
        }
      }
      currentSectionRole = null;
      continue;
    }

    // Term line for pending member
    const termLine = /(?:^•?\s*Term\s+(?:of\s+Office|Expires?|Expired)\s*[:–—-]*\s*)(.+)$/iu.exec(
      text,
    );
    if (termLine?.[1] !== undefined && pendingName !== null) {
      const holder = cleanWyCountyHolder(pendingName);
      const term = parseWyCountyTermEnd(termLine[1], 'special_district');
      if (holder !== null && isWyCountyTermCurrent(term.iso, ctx.readOn)) {
        const officeTitle = normalizeWyRole(pendingRole ?? currentSectionRole, defaultRole);
        if (officeTitle !== '') {
          const row = buildCleanWyRow(
            { ...ctx, editionDate },
            {
              unitName: districtName,
              unitKind: 'special_district',
              officeTitle,
              holder,
              termEnd: term.written,
              asOf: editionDate,
            },
          );
          if (row !== null) rows.push(row);
        }
      }
      pendingName = null;
      pendingRole = null;
      continue;
    }

    // Skip contact/address/header lines
    if (
      STREET_OR_CONTACT_RE.test(text) ||
      /^•/u.test(text) ||
      /\b(?:WY|Wyoming)\b/u.test(text) ||
      /\b(?:District|Board\s+of\s+Directors|Board\s+Members|Phone|Cell|Email|Fax)\b/iu.test(text) ||
      /^\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+20\d{2}$/iu.test(
        text,
      )
    ) {
      continue;
    }

    // Check "Name – Role" or "Name, Role" or bare "Name"
    const dashMatch = CROOK_DASH_ROLE_RE.exec(text);
    if (dashMatch?.[1] !== undefined && dashMatch[2] !== undefined) {
      pendingName = dashMatch[1].trim();
      pendingRole = dashMatch[2].trim();
      continue;
    }
    const commaMatch = CROOK_INLINE_ROLE_RE.exec(text);
    if (commaMatch?.[1] !== undefined) {
      pendingName = text.slice(0, commaMatch.index).trim();
      pendingRole = commaMatch[1].trim();
      continue;
    }
    if (cleanWyCountyHolder(text) !== null) {
      pendingName = text;
      pendingRole = null;
    }
  }

  return dedupeWyRows(rows);
}

// ============================================================================
// 4. Platte County (12 Live HTML Pages)
// ============================================================================

/**
 * Parses one Platte County special-district or school-district HTML page.
 * Extracts lines strictly inside the `Board Members` section, stops before `Mailing Address`,
 * `School District Superintendent`, or `Meeting Minutes`, verifies a 2025+ page date signal, and
 * filters expired terms.
 */
export function parseWyPlatteDistrictPage(
  html: string,
  districtName: string,
  unitKind: DirectoryUnitKind,
  ctx: WyParseContext,
): readonly DirectoryRow[] {
  if (isExcludedWyCountyBoard(districtName)) return [];
  const $ = load(html);
  $('script, style, nav, header, footer').remove();
  $('br').replaceWith('\n');

  const lines: string[] = [];
  $('main, .page-content, #content, body')
    .first()
    .find('h1, h2, h3, h4, h5, p, li, div')
    .each((_idx, el) => {
      if ($(el).children('p, div, ul, ol, table, h1, h2, h3, h4').length > 0) return;
      const parts = $(el)
        .text()
        .split('\n')
        .map((s) => cleanText(s))
        .filter((s) => s !== '');
      lines.push(...parts);
    });

  const fullText = lines.join('\n');
  const has2025Signal =
    /\b202[5-9]\b|\b203\d\b/u.test(fullText) || isWyEditionDate2025OrLater(ctx.editionDate);
  if (!has2025Signal) return [];

  const startIdx = lines.findIndex((l) => /^(?:School\s+District\s+)?Board\s+Members\b/iu.test(l));
  if (startIdx < 0) return [];

  const defaultRole = defaultWyOfficeTitle(districtName, unitKind);
  const rows: DirectoryRow[] = [];
  let currentSeat: string | null = null;

  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined) continue;
    if (
      /^(?:Mailing\s+Address|Fire\s+Hall\s+Address|Resource\s+District\s+Office|Meeting\s+Minutes|Current\s+.*Budget|Budget\s+Information|School\s+District\s+Superintendent|Contact\s+Information)\b/iu.test(
        line,
      )
    ) {
      break;
    }

    // Seat subheadings (Resource Conservation District: Rural Positions, At Large Position, Urban Position)
    const seatHdr = /^(Rural|Urban|At[-\s]*Large)\s+Positions?$/iu.exec(line);
    if (seatHdr?.[1] !== undefined) {
      currentSeat = normalizeCase(seatHdr[1]).replace(/\bAt Large\b/iu, 'At-Large');
      continue;
    }

    const memberMatch =
      /^(?:([A-Za-z\s-]+?\s+Area)\.\s*)?(.+?)\s*[-–—]\s*Term\s+Expires?\s*[:.]?\s*(.+)$/iu.exec(
        line,
      );
    if (memberMatch?.[2] === undefined || memberMatch[3] === undefined) continue;

    const areaPrefix = memberMatch[1]?.trim() ?? null;
    let nameAndRole = memberMatch[2].trim();
    const termRaw = memberMatch[3].trim();

    let rolePart: string | null = null;
    const commaIdx = nameAndRole.lastIndexOf(',');
    if (commaIdx > 0) {
      const candidateRole = nameAndRole.slice(commaIdx + 1).trim();
      if (!/^(?:Jr\.?|Sr\.?|II|III|IV)$/iu.test(candidateRole)) {
        rolePart = candidateRole;
        nameAndRole = nameAndRole.slice(0, commaIdx).trim();
      }
    }

    // On WY school boards, board Clerk and Treasurer are elected trustees (W.S. 21-3-105)
    const isSchoolBoardClerk =
      unitKind === 'school_district' && rolePart !== null && /^clerk$/iu.test(rolePart);
    if (!isSchoolBoardClerk && rolePart !== null && HIRED_STAFF_OR_NON_ELECTED_RE.test(rolePart)) {
      continue;
    }

    const holder = cleanWyCountyHolder(nameAndRole);
    if (holder === null) continue;

    const term = parseWyCountyTermEnd(termRaw, unitKind);
    if (!isWyCountyTermCurrent(term.iso, ctx.readOn)) continue;

    const officeTitle = isSchoolBoardClerk ? 'Clerk' : normalizeWyRole(rolePart, defaultRole);
    if (officeTitle === '') continue;

    const row = buildCleanWyRow(ctx, {
      unitName: districtName,
      unitKind,
      officeTitle,
      seat: areaPrefix ?? currentSeat,
      holder,
      termEnd: term.written,
      asOf: ctx.editionDate ?? ctx.readOn,
    });
    if (row !== null) rows.push(row);
  }

  return dedupeWyRows(rows);
}

// ============================================================================
// 5. Teton County (Special Districts PDF)
// ============================================================================

function isTetonContactOrAddressLine(text: string): boolean {
  return (
    /^(?:Contact|PO\s+Box|P\.O\.\s*Box|Box\s+\d)/iu.test(text) ||
    STREET_OR_CONTACT_RE.test(text) ||
    /\b(?:Jackson|Wilson|Alta|Moran|Afton|Teton\s+Village),?\s+WY\b/iu.test(text) ||
    /^\d+\s+(?:[A-Za-z]|½)/u.test(text) ||
    /\.(?:com|org|gov|net)\b/iu.test(text) ||
    /^(?:st|nd|rd|th)$/iu.test(text)
  );
}

/**
 * Parses Teton County's Special Districts PDF.
 * Enforces 2025+ edition date (from PDF metadata / filename / text), reads ONLY district titles
 * from the left column (`x < 350`) and `Holder Name (YYYY)` from the right column (`x >= 350`),
 * never touches Contact/Phone/Email/Address lines, excludes appointed boards (JPBs, Weed & Pest),
 * and rejects every expired (<= 2026) or undated (`TBD` / missing year) member row.
 */
export function parseWyTetonDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  ctx: WyParseContext,
): readonly DirectoryRow[] {
  const editionDate = ctx.editionDate ?? null;
  if (!isWyEditionDate2025OrLater(editionDate)) return [];

  const rows: DirectoryRow[] = [];
  let currentDistrict = '';

  for (const page of pages) {
    for (const line of page) {
      const full = joinLineItems(line);
      if (full === '' || /^Teton\s+County\s+Special\s+Districts$/iu.test(full)) continue;

      const leftText = joinLineItems(line.filter((it) => it.x < 350));
      const rightText = joinLineItems(line.filter((it) => it.x >= 350));

      if (leftText !== '' && !isTetonContactOrAddressLine(leftText)) {
        if (
          /\b(?:District|ISD|Water|Sewer|Fire|Hospital|Conservation|Board|Resort|Watershed|Service)\b/iu.test(
            leftText,
          )
        ) {
          currentDistrict = normalizeDisplayUnit(leftText);
        }
      }

      if (rightText === '' || currentDistrict === '' || isExcludedWyCountyBoard(currentDistrict)) {
        continue;
      }

      // Require an explicit 4-digit year in parentheses: "Cory Herrick (2029)"
      const match = /^(.+?)\s*\(\s*(20\d{2})\s*\)?\s*$/u.exec(rightText);
      if (match?.[1] === undefined || match[2] === undefined) continue;

      const unitKind: DirectoryUnitKind = /\bSchool\s+District\b/iu.test(currentDistrict)
        ? 'school_district'
        : 'special_district';
      const term = parseWyCountyTermEnd(match[2], unitKind);
      if (!isWyCountyTermCurrent(term.iso, ctx.readOn)) continue;

      const holder = cleanWyCountyHolder(match[1]);
      if (holder === null) continue;

      const row = buildCleanWyRow(
        { ...ctx, editionDate },
        {
          unitName: currentDistrict,
          unitKind,
          officeTitle: defaultWyOfficeTitle(currentDistrict, unitKind),
          holder,
          termEnd: term.written,
          asOf: editionDate,
        },
      );
      if (row !== null) rows.push(row);
    }
  }

  return applyWyStaleEditionGuard(dedupeWyRows(rows), editionDate, ctx.lastElectionDate);
}

// ============================================================================
// 6. Albany County (15 Elected Special-District HTML Pages)
// ============================================================================

/**
 * Parses one Albany County special-district HTML page.
 * Reads ONLY Name, Office/Position, Elected/Appointed, and Term columns — never reading Address
 * or Phone/Contact columns — verifies a 2025+ date signal on the page, and filters expired terms.
 */
export function parseWyAlbanyDistrictPage(
  html: string,
  districtName: string,
  ctx: WyParseContext,
): readonly DirectoryRow[] {
  if (isExcludedWyCountyBoard(districtName)) return [];
  const $ = load(html);
  const content = $('#moduleContent, .fr-view, main').first();
  const table = content.find('table').first();
  if (table.length === 0) return [];

  const pageText = cleanText(content.text());
  const has2025Signal =
    /\b202[5-9]\b|\b203\d\b/u.test(pageText) || isWyEditionDate2025OrLater(ctx.editionDate);
  if (!has2025Signal) return [];

  const trs = table.find('tr').toArray();
  if (trs.length === 0) return [];

  let nameCol = 0;
  let posCol = 3;
  let electedCol = 4;
  let termCol = 5;
  let startRow = 0;

  const firstCells = $(trs[0])
    .find('th, td')
    .map((_i, c) => cleanText($(c).text()))
    .get();
  if (firstCells.some((c) => /^Name$/iu.test(c))) {
    startRow = 1;
    firstCells.forEach((hdr, idx) => {
      if (/^Name$/iu.test(hdr)) nameCol = idx;
      if (/^(?:Office|Position|Title)$/iu.test(hdr)) posCol = idx;
      if (/Elected/iu.test(hdr)) electedCol = idx;
      if (/Term/iu.test(hdr)) termCol = idx;
    });
  }

  const defaultRole = defaultWyOfficeTitle(districtName, 'special_district');
  const rows: DirectoryRow[] = [];

  for (let i = startRow; i < trs.length; i += 1) {
    const cells = $(trs[i])
      .find('th, td')
      .map((_j, c) => cleanText($(c).text()))
      .get();
    const rawName = cells[nameCol] ?? '';
    const rawPos = cells[posCol] ?? '';
    const rawElected = cells[electedCol] ?? '';
    const rawTerm = cells[termCol] ?? '';

    if (rawName === '' || VACANT_RE.test(rawName)) continue;
    if (/\bappointed\b/iu.test(rawElected) && !/\b20\d{2}\b/u.test(rawTerm)) continue;
    if (HIRED_STAFF_OR_NON_ELECTED_RE.test(rawPos)) continue;

    const holder = cleanWyCountyHolder(rawName);
    if (holder === null) continue;

    const term = parseWyCountyTermEnd(rawTerm, 'special_district');
    if (!isWyCountyTermCurrent(term.iso, ctx.readOn)) continue;

    let seat: string | null = null;
    if (/^(Rural|Urban|At[-\s]*Large)\s+Supervisor$/iu.test(rawPos)) {
      seat = normalizeCase(rawPos.replace(/\s+Supervisor$/iu, '')).replace(
        /\bAt-Large\b/iu,
        'At-Large',
      );
    }

    const officeTitle = normalizeWyRole(rawPos, defaultRole);
    if (officeTitle === '') continue;

    const row = buildCleanWyRow(ctx, {
      unitName: districtName,
      unitKind: 'special_district',
      officeTitle,
      seat,
      holder,
      termEnd: term.written,
      asOf: ctx.editionDate ?? ctx.readOn,
    });
    if (row !== null) rows.push(row);
  }

  return dedupeWyRows(rows);
}

// ============================================================================
// 7. Sheridan County (Elected Officials Expiring Terms PDF)
// ============================================================================

function resolveSheridanSection(raw: string): {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
} | null {
  const t = cleanText(raw);
  if (/^City\s+of\s+Sheridan/iu.test(t)) return { unitName: 'City of Sheridan', unitKind: 'city' };
  if (/^Town\s+of\s+Dayton/iu.test(t)) return { unitName: 'Town of Dayton', unitKind: 'town' };
  if (/^Town\s+of\s+Ranchester/iu.test(t)) {
    return { unitName: 'Town of Ranchester', unitKind: 'town' };
  }
  const sd = /School\s+District\s+#?(\d+)/iu.exec(t);
  if (sd?.[1] !== undefined) {
    return {
      unitName: `Sheridan County School District #${sd[1]}`,
      unitKind: 'school_district',
    };
  }
  if (/Sheridan\s+Community\s+College/iu.test(t)) {
    return { unitName: 'Sheridan Community College', unitKind: 'special_district' };
  }
  if (/Sheridan\s+County\s+Conservation/iu.test(t)) {
    return { unitName: 'Sheridan County Conservation District', unitKind: 'special_district' };
  }
  return null;
}

/**
 * Parses Sheridan County's Elected Officials Expiring Terms PDF (page 1 side-by-side year columns).
 * Enforces the printed 2025+ date (`6/12/2026`), skips federal/state/county/judicial/ballot rows
 * and `TBD` placeholders, assigns each holder the year of their column, and filters expired terms.
 */
export function parseWySheridanDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  ctx: WyParseContext,
): readonly DirectoryRow[] {
  const page1 = pages[0];
  if (!page1 || page1.length === 0) return [];

  const headerText = page1.slice(0, 5).map(joinLineItems).join('\n');
  const editionDate = extractWyEditionDateFromText(headerText) ?? ctx.editionDate ?? null;
  if (!isWyEditionDate2025OrLater(editionDate)) return [];

  // Detect year columns dynamically from header line ("Office | Position | Term | 2026 | 2028")
  const yearCols: { readonly year: string; readonly minX: number; readonly maxX: number }[] = [];
  let posMinX = 148;
  let termMinX = 270;

  for (const line of page1) {
    const t = joinLineItems(line);
    if (/\bOffice\b/u.test(t) && /\bPosition\b/u.test(t) && /\b20\d{2}\b/u.test(t)) {
      const years = line.filter((it) => /^20\d{2}$/u.test(it.str.trim())).sort((a, b) => a.x - b.x);
      for (const item of line) {
        if (/^Position$/iu.test(item.str.trim())) posMinX = item.x - 8;
        if (/^Term$/iu.test(item.str.trim())) termMinX = item.x - 28;
      }
      for (let idx = 0; idx < years.length; idx += 1) {
        const curr = years[idx];
        const prev = years[idx - 1];
        const next = years[idx + 1];
        if (!curr) continue;
        const minX = prev === undefined ? curr.x - 32 : Math.floor((prev.x + curr.x) / 2);
        const maxX = next !== undefined ? Math.floor((curr.x + next.x) / 2) : 9999;
        yearCols.push({ year: curr.str.trim(), minX, maxX });
      }
      break;
    }
  }

  if (yearCols.length === 0) return [];

  const rows: DirectoryRow[] = [];
  let current: { readonly unitName: string; readonly unitKind: DirectoryUnitKind } | null = null;

  for (const line of page1) {
    const officeCol = cleanText(rangeX(line, 0, posMinX));
    const posCol = cleanText(rangeX(line, posMinX, termMinX));

    if (/^Office$/iu.test(officeCol) || /^SHERIDAN\s+COUNTY,\s*WYOMING\b/iu.test(officeCol)) {
      continue;
    }

    if (officeCol !== '' && !/^(?:Trustees|District)$/iu.test(officeCol)) {
      current = resolveSheridanSection(officeCol);
    }
    if (current === null) continue;

    for (const col of yearCols) {
      const cell = cleanText(rangeX(line, col.minX, col.maxX));
      if (cell === '' || VACANT_RE.test(cell) || /^Expires$/iu.test(cell)) continue;
      const term = parseWyCountyTermEnd(col.year, current.unitKind);
      if (!isWyCountyTermCurrent(term.iso, ctx.readOn)) continue;

      const holder = cleanWyCountyHolder(cell);
      if (holder === null) continue;

      let officeTitle = defaultWyOfficeTitle(current.unitName, current.unitKind);
      let seat: string | null = null;
      if (/^Mayor$/iu.test(posCol)) {
        officeTitle = 'Mayor';
      } else if (/^Councilmember/iu.test(posCol)) {
        officeTitle = 'Council Member';
        if (/At-?Large/iu.test(posCol)) seat = 'At-Large';
      } else if (/Trustee\s+Area$/iu.test(posCol)) {
        officeTitle = 'Trustee';
        seat = posCol;
      } else if (/^(?:At-?Large|Urban|Rural)\b/iu.test(posCol)) {
        seat = normalizeCase(posCol.replace(/\s+Candidates?$/iu, '')).replace(
          /\bAt-Large\b/iu,
          'At-Large',
        );
      }

      const row = buildCleanWyRow(
        { ...ctx, editionDate },
        {
          unitName: current.unitName,
          unitKind: current.unitKind,
          officeTitle,
          seat,
          holder,
          termEnd: term.written,
          asOf: editionDate,
        },
      );
      if (row !== null) rows.push(row);
    }
  }

  return applyWyStaleEditionGuard(dedupeWyRows(rows), editionDate, ctx.lastElectionDate);
}

// ============================================================================
// 8. Converse County (Special Districts Index + Board Member PDFs)
// ============================================================================

/** Discovers elected Converse County special-district board PDF URLs from `/263/Special-Districts`. */
export function discoverConverseBoardPdfUrls(html: string, baseUrl: string): readonly string[] {
  const $ = load(html);
  const found: string[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const rawHref = $(el).attr('href')?.trim() ?? '';
    const text = cleanText($(el).text());
    if (!/DocumentCenter\/View\/\d+/iu.test(rawHref)) return;
    const combined = `${text} ${rawHref}`;
    if (/\b(?:Budget|SF0030|Requirements|Equalization|Natural-Resource-Plan)\b/iu.test(combined)) {
      return;
    }
    if (!/\bBoard\b/iu.test(combined)) return;
    if (isExcludedWyCountyBoard(combined)) return;

    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe !== null && !seen.has(safe)) {
      seen.add(safe);
      found.push(safe);
    }
  });

  return found;
}

/**
 * Parses one Converse County special-district board PDF.
 * Enforces a 2025+ date (`List of Directors current as of ...` or URL year), reads Name and Term
 * Expiration strictly left of the Address column (`x < addrX - 20`), enforces appointee election
 * caps (`must run for election in YYYY`), drops Vacant rows, and filters expired terms.
 */
export function parseWyConverseDistrictPages(
  pages: readonly (readonly PdfLine[])[],
  ctx: WyParseContext,
): readonly DirectoryRow[] {
  const allLines = pages.flat();
  if (allLines.length === 0) return [];

  const topText = allLines.slice(0, 12).map(joinLineItems).join('\n');
  const urlYear = /\b(20[2-3]\d)\b/u.exec(ctx.sourceUrl)?.[1] ?? null;
  const editionDate = extractWyEditionDateFromText(topText) ?? urlYear ?? ctx.editionDate ?? null;
  if (!isWyEditionDate2025OrLater(editionDate)) return [];

  const rawDistrict = joinLineItems(allLines[0] ?? []);
  const districtName = normalizeDisplayUnit(rawDistrict);
  if (districtName === '' || isExcludedWyCountyBoard(districtName)) return [];

  // Locate header line dynamically (columns vary slightly across Converse PDFs)
  let headerIdx = -1;
  let nameMaxX = 155;
  let termExpMinX = 335;
  let addrMinX = 485;

  for (let i = 0; i < Math.min(allLines.length, 15); i += 1) {
    const line = allLines[i];
    if (!line) continue;
    const text = joinLineItems(line);
    if (/\bNAME\b/iu.test(text) && /\bADDRESS\b/iu.test(text)) {
      headerIdx = i;
      const addrItem = line.find((it) => /\bADDRESS\b/iu.test(it.str));
      if (addrItem !== undefined) addrMinX = addrItem.x - 45;
      const expItem = line.find((it) => /\bEXPIR/iu.test(it.str));
      const termItem = line.find((it) => /^TERM$/iu.test(it.str.trim()));
      const adjItems = [...(allLines[i - 1] ?? []), ...line, ...(allLines[i + 1] ?? [])];
      const elItem = adjItems.find((it) => /\b(?:ELECTED|APPOINTED)\b/iu.test(it.str));
      const secondColX = Math.min(elItem?.x ?? 999, termItem?.x ?? 999);
      if (secondColX < 999) nameMaxX = secondColX - 8;
      if (expItem !== undefined) {
        termExpMinX = expItem.x - 32;
      } else if (termItem !== undefined) {
        termExpMinX = termItem.x + 40;
      }
      break;
    }
  }
  if (headerIdx < 0) return [];

  const defaultRole = defaultWyOfficeTitle(districtName, 'special_district');
  const rows: DirectoryRow[] = [];

  for (let i = headerIdx + 1; i < allLines.length; i += 1) {
    const line = allLines[i];
    if (!line) continue;
    const full = joinLineItems(line);
    if (full === '' || /^(?:APPOINTED|EXPIRATION|DATE\s+ELECTED)$/iu.test(full)) continue;
    if (/^W\.S\.|^NOTE:|^The\s+Glenrock|^May\s+\d/iu.test(full)) break;

    const rawNameCell = joinLineItems(line.filter((it) => it.x < nameMaxX));
    const rawTermCell = joinLineItems(line.filter((it) => it.x >= termExpMinX && it.x < addrMinX));
    if (rawNameCell === '' || VACANT_RE.test(rawNameCell)) continue;

    let namePart = rawNameCell;
    let seat: string | null = null;
    const seatSuffix = /\s*[-–—]\s*(RURAL|URBAN|AT\s+LARGE)\s*$/iu.exec(namePart);
    if (seatSuffix?.[1] !== undefined) {
      seat = normalizeCase(seatSuffix[1]).replace(/\bAt Large\b/iu, 'At-Large');
      namePart = namePart.slice(0, seatSuffix.index).trim();
    }

    const holder = cleanWyCountyHolder(namePart);
    if (holder === null) continue;

    const term = parseWyCountyTermEnd(rawTermCell, 'special_district');
    if (!isWyCountyTermCurrent(term.iso, ctx.readOn)) continue;

    const row = buildCleanWyRow(
      { ...ctx, editionDate },
      {
        unitName: districtName,
        unitKind: 'special_district',
        officeTitle: defaultRole,
        seat,
        holder,
        termEnd: term.written,
        asOf: editionDate,
      },
    );
    if (row !== null) rows.push(row);
  }

  return applyWyStaleEditionGuard(dedupeWyRows(rows), editionDate, ctx.lastElectionDate);
}

// ============================================================================
// 9. Johnson County (8 Elected Special-District HTML Pages)
// ============================================================================

/**
 * Parses one Johnson County elected special-district HTML page.
 * Strips emails and 7/10-digit phone numbers, excludes commissioner liaisons and hired staff
 * (Fire Chief, Fire Warden, District Clerk, Sexton), requires explicit current term ends, and
 * verifies a 2025+ page date signal.
 */
export function parseWyJohnsonDistrictPage(
  html: string,
  districtName: string,
  ctx: WyParseContext,
): readonly DirectoryRow[] {
  if (isExcludedWyCountyBoard(districtName)) return [];
  const $ = load(html);
  $('nav, header, footer, script, style').remove();
  $('br').replaceWith('\n');

  const blocks: string[] = [];
  $('h1, h2, h3, h4, p, li, div').each((_idx, el) => {
    if ($(el).children('p, div, ul, ol, table, h1, h2, h3, h4').length > 0) return;
    const parts = $(el)
      .text()
      .split('\n')
      .map((s) => cleanText(s))
      .filter((s) => s !== '');
    blocks.push(...parts);
  });

  const fullText = blocks.join('\n');
  const has2025Signal =
    /\b202[5-9]\b|\b203\d\b/u.test(fullText) || isWyEditionDate2025OrLater(ctx.editionDate);
  if (!has2025Signal) return [];

  const startIdx = blocks.findIndex((b) =>
    /^(?:Board\s+Members|Board\s+of\s+Trustees|Cemetery\s+District\s+Trustees)$/iu.test(b),
  );
  if (startIdx < 0) return [];

  const defaultRole = defaultWyOfficeTitle(districtName, 'special_district');
  const rows: DirectoryRow[] = [];
  let pendingName: string | null = null;
  let pendingRole: string | null = null;

  for (let i = startIdx + 1; i < blocks.length; i += 1) {
    const line = blocks[i];
    if (line === undefined) continue;
    if (
      /^(?:Meeting\s+(?:Information|Date|Agendas|Minutes)|Contact\s*(?:&|and)\s*Meeting|Financials|Fiscal\s+Year|Website|Budgets)\b/iu.test(
        line,
      )
    ) {
      break;
    }
    if (/^(?:email\s*:)?\s*\S+@\S+$/iu.test(line)) continue;
    if (HIRED_STAFF_OR_NON_ELECTED_RE.test(line) || /\bCommissioner\b/iu.test(line)) {
      pendingName = null;
      pendingRole = null;
      continue;
    }

    // Separate "Term Ends: Dec 2028" line (Johnson Cemetery District layout)
    const separateTerm = /^(?:Term\s+)?Ends?\s*:\s*(.+)$/iu.exec(line);
    if (separateTerm?.[1] !== undefined) {
      if (pendingName !== null) {
        const holder = cleanWyCountyHolder(pendingName);
        const term = parseWyCountyTermEnd(separateTerm[1], 'special_district');
        if (holder !== null && isWyCountyTermCurrent(term.iso, ctx.readOn)) {
          const officeTitle = normalizeWyRole(pendingRole, defaultRole);
          if (officeTitle !== '') {
            const row = buildCleanWyRow(ctx, {
              unitName: districtName,
              unitKind: 'special_district',
              officeTitle,
              holder,
              termEnd: term.written,
              asOf: ctx.editionDate ?? ctx.readOn,
            });
            if (row !== null) rows.push(row);
          }
        }
      }
      pendingName = null;
      pendingRole = null;
      continue;
    }

    // Inline parenthetical term: "Mark Schueler - President (11/2012 - 11/2028)" or "Ryan Fieldgrove, 461-2164 (Term Ends: 2030)"
    const inline = /^(.+?)\s*\(([^)]*20\d{2}[^)]*)\)\s*$/u.exec(line);
    if (inline?.[1] !== undefined && inline[2] !== undefined) {
      pendingName = null;
      pendingRole = null;
      let left = inline[1]
        .replace(/\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/gu, ' ')
        .replace(/\b\d{3}[-.]\d{4}\b/gu, ' ')
        .replace(/,\s*$/u, '')
        .trim();
      let rolePart: string | null = null;
      const roleSplit =
        /^(.+?)\s*(?:[-–—]+|,)\s*(Vice[-\s]*Chair(?:man)?|Chair(?:man|person)?|Vice[-\s]*President|President|Secretary\s*\/\s*Treasurer|Secretary|Treasurer|Board\s+Memeb?er|Member|Trustee|Director)\s*$/iu.exec(
          left,
        );
      if (roleSplit?.[1] !== undefined && roleSplit[2] !== undefined) {
        left = roleSplit[1].trim();
        rolePart = roleSplit[2].trim();
      } else {
        left = left.replace(/[-–—]+$/u, '').trim();
      }

      const holder = cleanWyCountyHolder(left);
      if (holder === null) continue;
      const term = parseWyCountyTermEnd(inline[2], 'special_district');
      if (!isWyCountyTermCurrent(term.iso, ctx.readOn)) continue;
      const officeTitle = normalizeWyRole(rolePart, defaultRole);
      if (officeTitle === '') continue;

      const row = buildCleanWyRow(ctx, {
        unitName: districtName,
        unitKind: 'special_district',
        officeTitle,
        holder,
        termEnd: term.written,
        asOf: ctx.editionDate ?? ctx.readOn,
      });
      if (row !== null) rows.push(row);
      continue;
    }

    // Pending name line for multi-line Cemetery layout ("Luke Goddard, President" / "Kathleen Spiering")
    let nameCandidate = line;
    let roleCandidate: string | null = null;
    const commaRole =
      /^(.+?),\s*(President|Vice\s+President|Secretary|Treasurer|Chair(?:man)?|Vice\s+Chair(?:man)?)$/iu.exec(
        line,
      );
    if (commaRole?.[1] !== undefined && commaRole[2] !== undefined) {
      nameCandidate = commaRole[1].trim();
      roleCandidate = commaRole[2].trim();
    }
    if (cleanWyCountyHolder(nameCandidate) !== null) {
      pendingName = nameCandidate;
      pendingRole = roleCandidate;
    }
  }

  return dedupeWyRows(rows);
}

// ============================================================================
// 10. Niobrara County (Elected Special-District HTML Pages)
// ============================================================================

/**
 * Parses one Niobrara County elected special-district HTML page (`ruralfire.asp` or
 * `seniorcitizens.asp`). Verifies a 2025+ budget/edition signal, excludes hired officers such as
 * County Fire Warden, and filters expired terms (`ends November 2026`).
 */
export function parseWyNiobraraDistrictPage(
  html: string,
  districtName: string,
  ctx: WyParseContext,
): readonly DirectoryRow[] {
  if (isExcludedWyCountyBoard(districtName)) return [];
  const $ = load(html);
  $('script, style').remove();
  $('br').replaceWith('\n');

  const lines: string[] = [];
  $('p, li, td, div, h1, h2, h3').each((_idx, el) => {
    if ($(el).children('p, div, ul, ol, table').length > 0) return;
    const parts = $(el)
      .text()
      .split('\n')
      .map((s) => cleanText(s))
      .filter((s) => s !== '');
    lines.push(...parts);
  });

  const fullText = lines.join('\n');
  const editionDate = extractWyEditionDateFromText(fullText) ?? ctx.editionDate ?? null;
  const has2025Signal =
    isWyEditionDate2025OrLater(editionDate) || /\b202[5-9]\s*-\s*202[6-9]\b/u.test(fullText);
  if (!has2025Signal) return [];

  const startIdx = lines.findIndex((l) => /^(?:School\s+District\s+)?Board\s+Members\b/iu.test(l));
  if (startIdx < 0) return [];

  const defaultRole = defaultWyOfficeTitle(districtName, 'special_district');
  const rows: DirectoryRow[] = [];

  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined) continue;
    if (/^(?:20\d{2}\s*-\s*20\d{2}|Home\b|Board\s+Member\s+Nomination)/iu.test(line)) break;
    if (HIRED_STAFF_OR_NON_ELECTED_RE.test(line)) continue;

    // Senior Citizens layout: "Tom Marshik (Term 4 years, ends November 2028)" or "Louis E. Hammer, Treasurer (Term: 4 years, ends November 2026)"
    const termParen = /^(.+?)\s*\(\s*Term[^)]*?ends?\s+([^)]+)\)\s*$/iu.exec(line);
    if (termParen?.[1] !== undefined && termParen[2] !== undefined) {
      let left = termParen[1].trim();
      let rolePart: string | null = null;
      const commaIdx = left.lastIndexOf(',');
      if (commaIdx > 0) {
        const candidateRole = left.slice(commaIdx + 1).trim();
        if (!/^(?:Jr\.?|Sr\.?|II|III|IV)$/iu.test(candidateRole)) {
          rolePart = candidateRole;
          left = left.slice(0, commaIdx).trim();
        }
      }
      const holder = cleanWyCountyHolder(left);
      if (holder === null) continue;
      const term = parseWyCountyTermEnd(termParen[2], 'special_district');
      if (!isWyCountyTermCurrent(term.iso, ctx.readOn)) continue;
      const officeTitle = normalizeWyRole(rolePart, defaultRole);
      if (officeTitle === '') continue;

      const row = buildCleanWyRow(
        { ...ctx, editionDate },
        {
          unitName: districtName,
          unitKind: 'special_district',
          officeTitle,
          holder,
          termEnd: term.written,
          asOf: editionDate ?? ctx.readOn,
        },
      );
      if (row !== null) rows.push(row);
      continue;
    }

    // Rural Fire layout (no printed term dates on 2026-2027 live page): "Colby Thurston- Chairman"
    const dashMember =
      /^([A-Za-z][A-Za-z.'’\-\s]{2,45}?)\s*[-–—]+\s*(Chairman|Vice[-\s]*Chairman|Chair|Vice[-\s]*Chair|President|Vice[-\s]*President|Secretary\s*\/\s*Treasurer|Secretary|Treasurer|Member|Director|Trustee)\s*$/iu.exec(
        line,
      );
    if (dashMember?.[1] !== undefined && dashMember[2] !== undefined) {
      const holder = cleanWyCountyHolder(dashMember[1]);
      if (holder === null) continue;
      const officeTitle = normalizeWyRole(dashMember[2], defaultRole);
      if (officeTitle === '') continue;

      const row = buildCleanWyRow(
        { ...ctx, editionDate },
        {
          unitName: districtName,
          unitKind: 'special_district',
          officeTitle,
          holder,
          termEnd: null,
          asOf: editionDate ?? ctx.readOn,
        },
      );
      if (row !== null) rows.push(row);
    }
  }

  return dedupeWyRows(rows);
}

// ============================================================================
// Reader Dispatch (`shape: 'wy_county_directory'`)
// ============================================================================

async function readPdfMetadataDate(bytes: Uint8Array): Promise<string | null> {
  try {
    const doc = await getDocumentProxy(bytes);
    const meta = await doc.getMetadata();
    const info = meta.info as Record<string, unknown> | undefined;
    return parsePdfMetaDate(info?.['ModDate']) ?? parsePdfMetaDate(info?.['CreationDate']);
  } catch {
    return null;
  }
}

async function readSinglePdfCounty(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
  parseFn: (
    pages: readonly (readonly PdfLine[])[],
    pCtx: WyParseContext,
  ) => readonly DirectoryRow[],
): Promise<DirectoryRead> {
  const maxBytes = entry.max_bytes ?? DEFAULT_MAX_BYTES;
  const fetched = await streamTransient(ctx, entry.edition_link.direct_url, 'WY', maxBytes);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  if (!isPdfBytes(fetched.bytes)) {
    return {
      kind: 'format',
      directory: entry.directory,
      url: fetched.finalUrl,
    };
  }
  const bytesCopy = new Uint8Array(fetched.bytes);
  const pages = await pdfPageLines(fetched.bytes);
  const metaDate =
    entry.directory === 'wy-teton-local-directory' ? await readPdfMetadataDate(bytesCopy) : null;
  const effectiveEditionDate = metaDate ?? entry.edition_date;
  const rows = parseFn(pages, {
    directory: entry.directory,
    county: entry.county,
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    editionDate: effectiveEditionDate,
    lastElectionDate: entry.last_election_date,
  });
  const filteredRows = applyWyStaleEditionGuard(
    rows,
    rows[0]?.asOf ?? effectiveEditionDate,
    entry.last_election_date,
  );
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, filteredRows, 1);
}

async function readMultiHtmlCounty(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
  origin: string,
  pages: readonly {
    readonly path: string;
    readonly districtName: string;
    readonly unitKind?: DirectoryUnitKind;
  }[],
  parsePage: (
    html: string,
    districtName: string,
    unitKind: DirectoryUnitKind,
    pCtx: WyParseContext,
  ) => readonly DirectoryRow[],
): Promise<DirectoryRead> {
  const rows: DirectoryRow[] = [];
  let documents = 0;
  let firstFailure: DirectoryRead | null = null;

  for (const page of pages) {
    const url = new URL(page.path, origin).toString();
    const fetched = await streamTransient(ctx, url, 'WY', entry.max_bytes ?? DEFAULT_MAX_BYTES);
    if (fetched.kind !== 'ok') {
      if (firstFailure === null) firstFailure = readFailure(entry.directory, fetched);
      continue;
    }
    documents += 1;
    const html = fetched.bytes.toString('utf8');
    const parsed = parsePage(html, page.districtName, page.unitKind ?? 'special_district', {
      directory: entry.directory,
      county: entry.county,
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
      editionDate: entry.edition_date,
    });
    rows.push(...parsed);
  }

  if (documents === 0 && firstFailure !== null) return firstFailure;
  return finalizeDirectoryRead(entry.directory, entry.landing_url, dedupeWyRows(rows), documents);
}

async function readCrookCounty(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const rows: DirectoryRow[] = [];
  let documents = 0;
  let firstFailure: DirectoryRead | null = null;

  for (const item of CROOK_DISTRICT_PDFS) {
    const fetched = await streamTransient(
      ctx,
      item.url,
      'WY',
      entry.max_bytes ?? DEFAULT_MAX_BYTES,
    );
    if (fetched.kind !== 'ok') {
      if (firstFailure === null) firstFailure = readFailure(entry.directory, fetched);
      continue;
    }
    documents += 1;
    if (!isPdfBytes(fetched.bytes)) continue;
    const pages = await pdfPageLines(fetched.bytes);
    rows.push(
      ...parseWyCrookDistrictPages(pages, item.districtName, {
        directory: entry.directory,
        county: entry.county,
        sourceUrl: fetched.finalUrl,
        readOn: ctx.today,
        editionDate: null,
      }),
    );
  }

  if (documents === 0 && firstFailure !== null) return firstFailure;
  return finalizeDirectoryRead(entry.directory, entry.landing_url, dedupeWyRows(rows), documents);
}

async function readConverseCounty(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const indexFetched = await streamTransient(
    ctx,
    entry.landing_url,
    'WY',
    entry.max_bytes ?? DEFAULT_MAX_BYTES,
  );
  let documents = 0;
  let pdfUrls: readonly string[];

  if (indexFetched.kind === 'ok') {
    documents += 1;
    const discovered = discoverConverseBoardPdfUrls(
      indexFetched.bytes.toString('utf8'),
      indexFetched.finalUrl,
    );
    pdfUrls =
      discovered.length > 0
        ? discovered
        : CONVERSE_FALLBACK_PATHS.map((p) => new URL(p, indexFetched.finalUrl).toString());
  } else {
    pdfUrls = CONVERSE_FALLBACK_PATHS.map((p) => new URL(p, entry.landing_url).toString());
  }

  const rows: DirectoryRow[] = [];
  let firstFailure: DirectoryRead | null =
    indexFetched.kind !== 'ok' ? readFailure(entry.directory, indexFetched) : null;

  for (const url of pdfUrls) {
    const fetched = await streamTransient(ctx, url, 'WY', entry.max_bytes ?? DEFAULT_MAX_BYTES);
    if (fetched.kind !== 'ok') {
      if (firstFailure === null) firstFailure = readFailure(entry.directory, fetched);
      continue;
    }
    documents += 1;
    if (!isPdfBytes(fetched.bytes)) continue;
    const pages = await pdfPageLines(fetched.bytes);
    rows.push(
      ...parseWyConverseDistrictPages(pages, {
        directory: entry.directory,
        county: entry.county,
        sourceUrl: fetched.finalUrl,
        readOn: ctx.today,
        editionDate: entry.edition_date,
        lastElectionDate: entry.last_election_date,
      }),
    );
  }

  if (documents === 0 && firstFailure !== null) return firstFailure;
  const deduped = dedupeWyRows(rows);
  const filtered = applyWyStaleEditionGuard(
    deduped,
    deduped[0]?.asOf ?? entry.edition_date,
    entry.last_election_date,
  );
  return finalizeDirectoryRead(entry.directory, entry.landing_url, filtered, documents);
}

/** Dispatches a configured Wyoming county local directory entry (`shape: 'wy_county_directory'`). */
export async function readWyCountyDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  switch (entry.directory) {
    case 'wy-carbon-local-directory':
      return readSinglePdfCounty(ctx, entry, parseWyCarbonDirectoryPages);
    case 'wy-park-local-directory':
      return readSinglePdfCounty(ctx, entry, parseWyParkDirectoryPages);
    case 'wy-teton-local-directory':
      return readSinglePdfCounty(ctx, entry, parseWyTetonDirectoryPages);
    case 'wy-sheridan-local-directory':
      return readSinglePdfCounty(ctx, entry, parseWySheridanDirectoryPages);
    case 'wy-crook-local-directory':
      return readCrookCounty(ctx, entry);
    case 'wy-converse-local-directory':
      return readConverseCounty(ctx, entry);
    case 'wy-platte-local-directory':
      return readMultiHtmlCounty(
        ctx,
        entry,
        'https://www.plattecountywyoming.com',
        PLATTE_DISTRICT_PAGES,
        parseWyPlatteDistrictPage,
      );
    case 'wy-albany-local-directory':
      return readMultiHtmlCounty(
        ctx,
        entry,
        'https://www.albanycountywy.gov',
        ALBANY_DISTRICT_PAGES,
        (html, name, _kind, pCtx) => parseWyAlbanyDistrictPage(html, name, pCtx),
      );
    case 'wy-johnson-local-directory':
      return readMultiHtmlCounty(
        ctx,
        entry,
        'https://www.johnsoncowy.gov',
        JOHNSON_DISTRICT_PAGES,
        (html, name, _kind, pCtx) => parseWyJohnsonDistrictPage(html, name, pCtx),
      );
    case 'wy-niobrara-local-directory':
      return readMultiHtmlCounty(
        ctx,
        entry,
        'https://www.niobraracounty.org',
        NIOBRARA_DISTRICT_PAGES,
        (html, name, _kind, pCtx) => parseWyNiobraraDistrictPage(html, name, pCtx),
      );
    default:
      return {
        kind: 'format',
        directory: entry.directory,
        url: entry.landing_url,
      };
  }
}
