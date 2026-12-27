// Clark County, Nevada 2026 Elected Candidates PDF (`Elected-Cands-2026.pdf`, covering June
// primary winners, November general winners, and unopposed winners never printed on a ballot)
// and weekly Clark County Sitting Elected Officials PDF (`elecoff.pdf`, covering state, judicial,
// county, municipal, school, town, and special-district officials with appointment and vacancy
// marks).
//
// Streams both PDFs without caching because the county prints residential addresses and personal
// phone numbers for several local boards; every address, phone, fax, and email line is dropped
// at read time before constructing any row. Enforces Nevada term-start handover dates so no
// 2026 county or state executive winner appears before 2027-01-04 (2027-01-05 for Regents and
// State Board of Education), while legislators and Reno/Sparks winners sit since 2026-11-04.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  SelectionMethod,
} from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['nv-clark-elected-officials'] as const;

export const NV_CLARK_ELECTED_2026_URL =
  'https://www.clarkcountynv.gov/adobe/assets/urn:aaid:aem:06aa55c1-531a-4118-a1fa-52d805b1cd91/original/as/Elected-Cands-2026.pdf';

export const NV_CLARK_SITTING_OFFICIALS_URL =
  'https://elections.clarkcountynv.gov/VoterRequestsTV/VoterRegistrationTotals/elecoff.pdf';

/** First Monday in January 2027: Nevada county, state executive, judicial, school, town, and district term start. */
export const NV_2026_DEFAULT_TERM_START = '2027-01-04';
/** Tuesday after first Monday in January 2027: NSHE Board of Regents and State Board of Education. */
export const NV_2026_EDUCATION_TERM_START = '2027-01-05';
/** Day after the November 3, 2026 general election: Nevada Legislature and Reno/Sparks charter winners. */
export const NV_2026_NOVEMBER_TERM_START = '2026-11-04';

export const NV_CLARK_ELECTED_OFFICIALS: DirectorySource = {
  key: 'nv-clark-elected-officials',
  state: 'NV',
  name: 'Clark County Elected Candidates (2026) and Sitting Elected Officials Lists',
  publisher: 'Clark County Election Department',
  url: NV_CLARK_SITTING_OFFICIALS_URL,
  hosts: ['elections.clarkcountynv.gov', 'www.clarkcountynv.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'termYears', 'selection', 'asOf'],
  notes:
    'Streams Clark County Elected-Cands-2026.pdf and elecoff.pdf without caching; strips all home addresses, phone numbers, and email lines at parse time, preserves appointed marks, skips vacant seats, and holds 2026 county/state winners until their statutory term start.',
};

const MAX_PDF_BYTES = 12_000_000;
const SAME_LINE = 5;
const IsoDateSchema = z.iso.date();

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

const PARTY_MAP: Readonly<Record<string, string>> = {
  DEM: 'Democratic',
  DEMOCRAT: 'Democratic',
  DEMOCRATIC: 'Democratic',
  D: 'Democratic',
  REP: 'Republican',
  REPUBLICAN: 'Republican',
  R: 'Republican',
  NP: 'Nonpartisan',
  NONPARTISAN: 'Nonpartisan',
  'NON-PARTISAN': 'Nonpartisan',
  IAP: 'Independent American',
  'INDEPENDENT AMERICAN': 'Independent American',
  LIB: 'Libertarian',
  LIBERTARIAN: 'Libertarian',
  LPN: 'Libertarian',
};

const VACANT_OR_UNSEATED_RE =
  /\b(?:vacant|vacancy|to\s+be\s+appointed|unfilled|open\s+seat|resigned|deceased|did\s+not\s+qualify|no\s+candidate\s+filed|none\s+filed)\b/iu;

const APPOINTED_RE = /\bappointed\b/iu;

// Strict PII filters applied at PDF line/token read time before constructing any record or quote.
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu;
const PHONE_RE = /(?:\(\d{3}\)\s*|\b\d{3}[-.\s])\d{3}[-.\s]\d{4}\b/u;
const PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\b/iu;
const STREET_ADDRESS_RE =
  /^\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,5}\s+(?:St(?:reet)?|Ave(?:nue)?|Blvd|Boulevard|Dr(?:ive)?|Rd|Road|Ln|Lane|Ct|Court|Way|Pkwy|Parkway|Cir(?:cle)?|Pl(?:ace)?|Trl|Trail|Terr(?:ace)?|Hwy|Highway|Loop)\b/iu;
const CITY_STATE_ZIP_RE = /\b(?:NV|Nevada)\s+\d{5}(?:-\d{4})?\b/iu;

const CLARK_MUNICIPALITIES: readonly { readonly re: RegExp; readonly name: string }[] = [
  { re: /\bNorth\s+Las\s+Vegas\b/iu, name: 'North Las Vegas' },
  { re: /\bLas\s+Vegas\b/iu, name: 'Las Vegas' },
  { re: /\bHenderson\b/iu, name: 'Henderson' },
  { re: /\bBoulder\s+City\b/iu, name: 'Boulder City' },
  { re: /\bMesquite\b/iu, name: 'Mesquite' },
];

const ELECTED_TOWN_BOARDS: readonly { readonly re: RegExp; readonly name: string }[] = [
  { re: /\bBunkerville\b/iu, name: 'Bunkerville Town' },
  { re: /\bLaughlin\b/iu, name: 'Laughlin Town' },
  { re: /\bMoapa\s+Valley\b/iu, name: 'Moapa Valley Town' },
  { re: /\bMoapa\b/iu, name: 'Moapa Town' },
  { re: /\bSearchlight\b/iu, name: 'Searchlight Town' },
];

/** True when a raw PDF text line looks like a residential address, phone, fax, or email. */
export function isClarkContactLine(text: string): boolean {
  const cleaned = words(text);
  if (cleaned === '') return false;
  return (
    EMAIL_RE.test(cleaned) ||
    PHONE_RE.test(cleaned) ||
    PO_BOX_RE.test(cleaned) ||
    STREET_ADDRESS_RE.test(cleaned) ||
    CITY_STATE_ZIP_RE.test(cleaned) ||
    /^(?:Home|Work|Cell|Mobile|Phone|Tel|Fax|Email|E-mail|Address|Mailing)\s*:/iu.test(cleaned)
  );
}

/**
 * Returns the statutory term-start date for a 2026 Nevada election winner:
 * - State legislators (Assembly, State Senate) sit the day after the general election (`2026-11-04`).
 * - Reno and Sparks municipal winners sit in November (`2026-11-04`).
 * - NSHE Board of Regents and State Board of Education sit Tuesday after the first Monday (`2027-01-05`).
 * - All other Nevada state executive, county, court, school, town, city, and special-district
 *   winners sit on the first Monday in January (`2027-01-04`).
 */
export function nvWinnerTermStart(officeTitle: string, unitName?: string | null): string {
  const combined = `${officeTitle} ${unitName ?? ''}`;
  if (
    /\b(?:state\s+(?:senat(?:or|e)|assembly(?:member|man|woman)?)|assembly\s+district|senate\s+district)\b/iu.test(
      officeTitle,
    )
  ) {
    return NV_2026_NOVEMBER_TERM_START;
  }
  if (/\b(?:reno|sparks)\b/iu.test(combined)) {
    return NV_2026_NOVEMBER_TERM_START;
  }
  if (/\b(?:board\s+of\s+regents|regent|state\s+board\s+of\s+education)\b/iu.test(officeTitle)) {
    return NV_2026_EDUCATION_TERM_START;
  }
  return NV_2026_DEFAULT_TERM_START;
}

/** True when a 2026 Nevada winner has taken office on `today` (`YYYY-MM-DD`). */
export function isNvWinnerSeatedOn(
  officeTitle: string,
  today: string,
  unitName?: string | null,
): boolean {
  if (!IsoDateSchema.safeParse(today).success) return false;
  return today >= nvWinnerTermStart(officeTitle, unitName);
}

/**
 * Flags a removal-ratio alarm when the weekly Clark County sitting-officials PDF removes more
 * than 5% of rows compared to the prior good read.
 */
export function clarkRemovalRatioAlarm(
  previousCount: number,
  currentCount: number,
): { readonly alarm: boolean; readonly dropRatio: number } {
  if (previousCount <= 0) return { alarm: false, dropRatio: 0 };
  const dropRatio = Math.max(0, (previousCount - currentCount) / previousCount);
  return { alarm: dropRatio > 0.05, dropRatio };
}

function groupLines(items: readonly PdfItem[]): PdfItem[][] {
  const lines: PdfItem[][] = [];
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  for (const item of sorted) {
    if (words(item.str) === '') continue;
    const line = lines.find((l) => Math.abs((l[0]?.y ?? 0) - item.y) <= SAME_LINE);
    if (line === undefined) lines.push([item]);
    else line.push(item);
  }
  return lines.map((l) => l.sort((a, b) => a.x - b.x));
}

function joinPdfTokens(items: readonly PdfItem[]): string {
  return words(items.map((i) => i.str).join(' '))
    .replace(/\s*-\s*/gu, '-')
    .replace(/\s+,/gu, ',');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeParty(raw: string): string | null {
  const key = words(raw)
    .replace(/^[([ ]+|[)\]]+$/gu, '')
    .toUpperCase();
  return PARTY_MAP[key] ?? null;
}

function parseListDate(text: string): string | null {
  const monthDayYear =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(20\d{2})\b/iu.exec(
      text,
    );
  if (monthDayYear?.[1] && monthDayYear[2] && monthDayYear[3]) {
    const mm = MONTHS[monthDayYear[1].toLowerCase()];
    if (mm) return `${monthDayYear[3]}-${mm}-${monthDayYear[2].padStart(2, '0')}`;
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2}|\d{2})\b/u.exec(text);
  if (slash?.[1] && slash[2] && slash[3]) {
    const yyyy = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    return `${yyyy}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
  }
  return null;
}

type ClarkClassifiedOffice = {
  readonly unit: DirectoryUnit;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
};

function extractSeat(rawOffice: string, rawDistrict: string): string | null {
  const combined = words([rawOffice, rawDistrict].filter((s) => s !== '').join(' '));
  const distMatch =
    /\b(?:District|Dist\.?|Ward|Seat|Department|Dept\.?|Division|Div\.?)\s+([A-G]|\d{1,2}[A-Z]?)\b/iu.exec(
      combined,
    );
  if (distMatch?.[1]) {
    const label = distMatch[0].split(/\s+/u)[0]?.toLowerCase() ?? 'district';
    const prefix =
      label.startsWith('dept') || label.startsWith('department')
        ? 'Department'
        : label.startsWith('ward')
          ? 'Ward'
          : label.startsWith('seat')
            ? 'Seat'
            : label.startsWith('div')
              ? 'Division'
              : 'District';
    return `${prefix} ${distMatch[1].toUpperCase()}`;
  }
  const bareDistrict = words(rawDistrict);
  if (/^(?:[A-G]|\d{1,2})$/iu.test(bareDistrict)) {
    return `District ${bareDistrict.toUpperCase()}`;
  }
  return null;
}

/** Classifies a raw Clark County PDF office label into its canonical unit, office title, body, and seat. */
export function classifyClarkOffice(
  rawOffice: string,
  rawDistrict = '',
): ClarkClassifiedOffice | null {
  const office = words(rawOffice);
  const district = words(rawDistrict);
  if (office === '' || /\b(?:president|vice\s+president)\b/iu.test(office)) return null;
  const seat = extractSeat(office, district);

  // Federal & statewide offices (state:NV)
  if (
    /\b(?:u\.?\s*s\.?\s*(?:senat|rep)|united\s+states\s+(?:senat|rep)|representative\s+in\s+congress|governor|lieutenant\s+governor|secretary\s+of\s+state|state\s+treasurer|state\s+controller|attorney\s+general|supreme\s+court|court\s+of\s+appeals|state\s+board\s+of\s+education|board\s+of\s+regents|regent|state\s+senat|state\s+assembly|assembly(?:member|man|woman)?)\b/iu.test(
      office,
    )
  ) {
    return {
      unit: { state: 'NV', name: 'Nevada', kind: null, county: null },
      officeTitle: office,
      bodyName: /\bregent\b/iu.test(office)
        ? 'Board of Regents'
        : /\bstate\s+board\s+of\s+education\b/iu.test(office)
          ? 'State Board of Education'
          : null,
      seat,
    };
  }

  // District Court Judges (8th Judicial District in Clark County)
  if (/\bdistrict\s+court\s+judge\b/iu.test(office) || /\b8th\s+judicial\b/iu.test(office)) {
    return {
      unit: { state: 'NV', name: 'Nevada', kind: null, county: null },
      officeTitle: office,
      bodyName: null,
      seat,
    };
  }

  // Clark County School District
  if (/\bschool\s+(?:district|board|trustee)\b/iu.test(office)) {
    return {
      unit: {
        state: 'NV',
        name: 'Clark County School District',
        kind: 'school_district',
        county: 'Clark',
      },
      officeTitle: 'Board of School Trustees',
      bodyName: 'Board of School Trustees',
      seat,
    };
  }

  // Municipal offices (Las Vegas, Henderson, North Las Vegas, Boulder City, Mesquite)
  for (const city of CLARK_MUNICIPALITIES) {
    if (city.re.test(office)) {
      const isMayor = /\bmayor\b/iu.test(office);
      const isCouncil = /\bcouncil\b/iu.test(office);
      const isJudge = /\bmunicipal\s+(?:court\s+)?judge\b/iu.test(office);
      const isConstable = /\bconstable\b/iu.test(office);
      if (isConstable) {
        return {
          unit: { state: 'NV', name: 'Clark County', kind: 'county', county: 'Clark' },
          officeTitle: office,
          bodyName: null,
          seat,
        };
      }
      return {
        unit: { state: 'NV', name: city.name, kind: 'city', county: 'Clark' },
        officeTitle: isMayor
          ? 'Mayor'
          : isCouncil
            ? 'City Council'
            : isJudge
              ? 'Municipal Judge'
              : office,
        bodyName: isCouncil ? 'City Council' : null,
        seat,
      };
    }
  }

  // Elected unincorporated town advisory boards (Bunkerville, Laughlin, Moapa, Moapa Valley, Searchlight)
  if (/\btown\s+(?:advisory\s+)?board\b/iu.test(office)) {
    const matchedTown = ELECTED_TOWN_BOARDS.find((t) => t.re.test(office));
    return {
      unit: {
        state: 'NV',
        name:
          matchedTown?.name ?? office.replace(/\s+town\s+(?:advisory\s+)?board.*$/iu, '').trim(),
        kind: 'town',
        county: 'Clark',
      },
      officeTitle: 'Town Advisory Board',
      bodyName: 'Town Advisory Board',
      seat,
    };
  }

  // Special districts (water, fire, television, sanitation, improvement, hospital, library)
  if (
    /\b(?:water\s+district|general\s+improvement\s+district|\bgid\b|television\s+district|sanitation\s+district|swimming\s+pool|fire\s+protection|hospital\s+district|irrigation\s+district|overton\s+power)\b/iu.test(
      office,
    )
  ) {
    const distName = office
      .replace(
        /,?\s*(?:board\s+of\s+)?(?:trustees?|directors?|commissioners?|seat\s+\w+|district\s+\w+).*$/iu,
        '',
      )
      .trim();
    return {
      unit: { state: 'NV', name: distName || office, kind: 'special_district', county: 'Clark' },
      officeTitle: 'Board of Trustees',
      bodyName: 'Board of Trustees',
      seat,
    };
  }

  // County Commission
  if (/\bcounty\s+commission(?:er)?\b/iu.test(office)) {
    return {
      unit: { state: 'NV', name: 'Clark County', kind: 'county', county: 'Clark' },
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
      seat,
    };
  }

  // Clark County row officers, Justices of the Peace, Constables
  return {
    unit: { state: 'NV', name: 'Clark County', kind: 'county', county: 'Clark' },
    officeTitle: office,
    bodyName: null,
    seat,
  };
}

function cleanCandidateName(raw: string): {
  readonly cleaned: string;
  readonly selection: SelectionMethod;
  readonly vacant: boolean;
} {
  const text = words(raw);
  if (text === '' || VACANT_OR_UNSEATED_RE.test(text)) {
    return { cleaned: '', selection: 'elected', vacant: true };
  }
  const selection: SelectionMethod = APPOINTED_RE.test(text) ? 'appointed' : 'elected';
  const cleaned = words(
    text
      .replace(
        /\s*\([^)]*(?:appointed|elected|unopposed|incumbent|primary|june|november|dem|rep|np|iap|lib)[^)]*\)/giu,
        '',
      )
      .replace(/\s*[-–—]\s*(?:appointed|unopposed|elected\s+in\s+primary)\b.*$/iu, '')
      .replace(/\b(?:appointed)\b/giu, ''),
  );
  return { cleaned, selection, vacant: cleaned === '' };
}

export type ClarkElectedParseResult = {
  /** Rows whose statutory term start date has arrived on `source.readOn`. */
  readonly rows: readonly DirectoryRow[];
  /** Valid 2026 winners held until their statutory term start date (`2027-01-04` or `2027-01-05`). */
  readonly heldIncoming: readonly {
    readonly row: DirectoryRow;
    readonly termStartsOn: string;
  }[];
  readonly asOf: string | null;
  readonly vacantCount: number;
  readonly droppedContactLines: number;
  readonly unread: readonly string[];
};

/**
 * Parses `Elected-Cands-2026.pdf` positional PDF pages into `DirectoryRow` records.
 * Strips all home addresses, phone numbers, and email lines at read time, preserves appointed
 * marks, skips vacant/resigned rows, and holds 2026 winners whose term starts after `source.readOn`.
 */
export function parseClarkElected2026Pages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): ClarkElectedParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const rows: DirectoryRow[] = [];
  const heldIncoming: { readonly row: DirectoryRow; readonly termStartsOn: string }[] = [];
  const unread: string[] = [];
  let asOf: string | null = null;
  let vacantCount = 0;
  let droppedContactLines = 0;
  const seen = new Set<string>();

  for (const page of pages) {
    const lines = groupLines(page);
    let nameMinX = 240;
    let partyMinX = 420;
    let termMinX = 480;
    let headerY = Number.POSITIVE_INFINITY;

    for (const line of lines) {
      const text = joinPdfTokens(line);
      if (asOf === null) {
        const d = parseListDate(text);
        if (d !== null) asOf = d;
      }
      const upperTokens = line.map((i) => ({ x: i.x, text: words(i.str).toUpperCase() }));
      const officeCol = upperTokens.find((t) => t.text === 'OFFICE' || t.text === 'CONTEST');
      const nameCol = upperTokens.find(
        (t) =>
          t.text === 'NAME' ||
          t.text === 'CANDIDATE' ||
          t.text === 'WINNER' ||
          t.text === 'ELECTED' ||
          t.text === 'OFFICIAL',
      );
      if (officeCol !== undefined && nameCol !== undefined) {
        nameMinX = nameCol.x - 10;
        const partyCol = upperTokens.find((t) => t.text === 'PARTY' || t.text === 'PTY');
        const termCol = upperTokens.find(
          (t) => t.text.startsWith('TERM') || t.text.startsWith('YRS') || t.text === 'YEARS',
        );
        if (partyCol !== undefined) partyMinX = partyCol.x - 8;
        if (termCol !== undefined) termMinX = termCol.x - 8;
        headerY = line[0]?.y ?? headerY;
        break;
      }
    }

    for (const line of lines) {
      const y = line[0]?.y ?? 0;
      if (y >= headerY) continue;
      const fullLine = joinPdfTokens(line);
      if (fullLine === '' || /^page\s+\d+/iu.test(fullLine)) continue;
      if (isClarkContactLine(fullLine)) {
        droppedContactLines += 1;
        continue;
      }

      const officePart = joinPdfTokens(line.filter((i) => i.x < nameMinX));
      const namePart = joinPdfTokens(line.filter((i) => i.x >= nameMinX && i.x < partyMinX));
      const partyPart = joinPdfTokens(line.filter((i) => i.x >= partyMinX && i.x < termMinX));
      const termPart = joinPdfTokens(line.filter((i) => i.x >= termMinX));

      if (officePart === '' || namePart === '') continue;
      if (isClarkContactLine(officePart) || isClarkContactLine(namePart)) {
        droppedContactLines += 1;
        continue;
      }

      const parsedName = cleanCandidateName(namePart);
      if (parsedName.vacant) {
        vacantCount += 1;
        continue;
      }

      const holder = holderName(parsedName.cleaned);
      if (holder === null || hasUnsafeComma(parsedName.cleaned, holder)) {
        unread.push(`${officePart} | ${parsedName.cleaned}`);
        continue;
      }

      const classified = classifyClarkOffice(officePart);
      if (classified === null) continue;

      const party = normalizeParty(partyPart);
      const termMatch = /\b([246])\b/u.exec(termPart);
      const termYears = termMatch?.[1] ? Number(termMatch[1]) : null;
      const termStart = nvWinnerTermStart(classified.officeTitle, classified.unit.name);
      const termEnd =
        termYears !== null
          ? `${String(Number(termStart.slice(0, 4)) + termYears)}-${termStart.slice(5)}`
          : null;

      const dedupeKey = `${classified.unit.name.toLowerCase()}|${classified.officeTitle.toLowerCase()}|${(classified.seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const row = directoryRow({
        directory: NV_CLARK_ELECTED_OFFICIALS.key,
        unit: classified.unit,
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: classified.seat,
        holder,
        party,
        termStart,
        termEnd,
        termYears,
        selection: parsedName.selection,
        sourceUrl: source.sourceUrl,
        quote: words(
          [
            officePart,
            holder.full,
            party ?? '',
            termYears !== null ? `${String(termYears)} yr` : '',
            parsedName.selection === 'appointed' ? 'Appointed' : '',
          ]
            .filter((s) => s !== '')
            .join(' | '),
        ),
        readOn: source.readOn,
        asOf,
      });

      if (isNvWinnerSeatedOn(classified.officeTitle, source.readOn, classified.unit.name)) {
        rows.push(row);
      } else {
        heldIncoming.push({ row, termStartsOn: termStart });
      }
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()) ||
      byteOrder((a.seat ?? '').toLowerCase(), (b.seat ?? '').toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );

  return {
    rows: cleanRows(rows).rows,
    heldIncoming,
    asOf,
    vacantCount,
    droppedContactLines,
    unread: withoutContact(unread),
  };
}

export type ClarkSittingParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly asOf: string | null;
  readonly appointedCount: number;
  readonly vacantCount: number;
  readonly droppedContactLines: number;
  readonly unread: readonly string[];
};

/**
 * Parses `elecoff.pdf` (Clark County sitting elected officials: Office, Party, Term yrs, ElecYear,
 * District, Name). Drops every residential address, phone, and email line at parse time, preserves
 * `Appointed` marks, skips `Vacant` rows, and skips stale pre-2022 constable entries.
 */
export function parseClarkSittingOfficialsPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): ClarkSittingParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let asOf: string | null = null;
  let appointedCount = 0;
  let vacantCount = 0;
  let droppedContactLines = 0;
  const seen = new Set<string>();

  for (const page of pages) {
    const lines = groupLines(page);
    let partyMinX = 210;
    let termMinX = 255;
    let elecYearMinX = 295;
    let districtMinX = 345;
    let nameMinX = 405;
    let headerY = Number.POSITIVE_INFINITY;

    for (const line of lines) {
      const text = joinPdfTokens(line);
      if (asOf === null) {
        const d = parseListDate(text);
        if (d !== null) asOf = d;
      }
      const upperTokens = line.map((i) => ({ x: i.x, text: words(i.str).toUpperCase() }));
      const officeCol = upperTokens.find((t) => t.text === 'OFFICE');
      const nameCol = upperTokens.find((t) => t.text === 'NAME' || t.text === 'OFFICIAL');
      if (officeCol !== undefined && nameCol !== undefined) {
        nameMinX = nameCol.x - 10;
        const partyCol = upperTokens.find((t) => t.text === 'PARTY' || t.text === 'PTY');
        const termCol = upperTokens.find((t) => t.text.startsWith('TERM'));
        const elecCol = upperTokens.find((t) => t.text.startsWith('ELEC') || t.text === 'YEAR');
        const distCol = upperTokens.find((t) => t.text.startsWith('DIST'));
        if (partyCol !== undefined) partyMinX = partyCol.x - 8;
        if (termCol !== undefined) termMinX = termCol.x - 8;
        if (elecCol !== undefined) elecYearMinX = elecCol.x - 8;
        if (distCol !== undefined) districtMinX = distCol.x - 8;
        headerY = line[0]?.y ?? headerY;
        break;
      }
    }

    for (const line of lines) {
      const y = line[0]?.y ?? 0;
      if (y >= headerY) continue;
      const fullLine = joinPdfTokens(line);
      if (fullLine === '' || /^page\s+\d+/iu.test(fullLine)) continue;
      if (isClarkContactLine(fullLine)) {
        droppedContactLines += 1;
        continue;
      }

      const officePart = joinPdfTokens(line.filter((i) => i.x < partyMinX));
      const partyPart = joinPdfTokens(line.filter((i) => i.x >= partyMinX && i.x < termMinX));
      const termPart = joinPdfTokens(line.filter((i) => i.x >= termMinX && i.x < elecYearMinX));
      const elecYearPart = joinPdfTokens(
        line.filter((i) => i.x >= elecYearMinX && i.x < districtMinX),
      );
      const districtPart = joinPdfTokens(line.filter((i) => i.x >= districtMinX && i.x < nameMinX));
      const namePart = joinPdfTokens(line.filter((i) => i.x >= nameMinX));

      if (officePart === '' || namePart === '') continue;
      if (isClarkContactLine(namePart) || isClarkContactLine(officePart)) {
        droppedContactLines += 1;
        continue;
      }

      const parsedName = cleanCandidateName(namePart);
      if (parsedName.vacant) {
        vacantCount += 1;
        continue;
      }

      const elecYearMatch = /\b(20\d{2})\b/u.exec(elecYearPart);
      const elecYear = elecYearMatch?.[1] ? Number(elecYearMatch[1]) : null;
      const termMatch = /\b([246])\b/u.exec(termPart);
      const termYears = termMatch?.[1] ? Number(termMatch[1]) : null;

      // Skip obsolete pre-2022 constable rows still printed in the county PDF (e.g. Las Vegas 2020, Searchlight 2021).
      if (/\bconstable\b/iu.test(officePart) && elecYear !== null && elecYear <= 2021) {
        continue;
      }

      const holder = holderName(parsedName.cleaned);
      if (holder === null || hasUnsafeComma(parsedName.cleaned, holder)) {
        unread.push(`${officePart} | ${parsedName.cleaned}`);
        continue;
      }

      const classified = classifyClarkOffice(officePart, districtPart);
      if (classified === null) continue;

      if (parsedName.selection === 'appointed') appointedCount += 1;
      const party = normalizeParty(partyPart);
      const electionYears = elecYear !== null ? [elecYear] : [];

      const dedupeKey = `${classified.unit.name.toLowerCase()}|${classified.officeTitle.toLowerCase()}|${(classified.seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      rows.push(
        directoryRow({
          directory: NV_CLARK_ELECTED_OFFICIALS.key,
          unit: classified.unit,
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: classified.seat,
          holder,
          party,
          termYears,
          electionYears,
          selection: parsedName.selection,
          sourceUrl: source.sourceUrl,
          quote: words(
            [
              officePart,
              districtPart,
              holder.full,
              party ?? '',
              parsedName.selection === 'appointed' ? 'Appointed' : '',
            ]
              .filter((s) => s !== '')
              .join(' | '),
          ),
          readOn: source.readOn,
          asOf,
        }),
      );
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()) ||
      byteOrder((a.seat ?? '').toLowerCase(), (b.seat ?? '').toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );

  return {
    rows: cleanRows(rows).rows,
    asOf,
    appointedCount,
    vacantCount,
    droppedContactLines,
    unread: withoutContact(unread),
  };
}

function seatSlotKey(row: DirectoryRow): string {
  return `${row.unit.name.toLowerCase()}|${(row.officeTitle ?? '').toLowerCase()}|${(row.seat ?? '').toLowerCase()}`;
}

/**
 * Merges the weekly Clark sitting-officials list with 2026 elected winners according to Nevada
 * statutory term-start dates:
 * - Before an office's term start date, the outgoing sitting official remains seated and the
 *   incoming 2026 winner is held back.
 * - On or after the office's term start date (`2026-11-04` for legislators and Reno/Sparks,
 *   `2027-01-05` for Regents/State Board of Education, `2027-01-04` for all other NV offices),
 *   the 2026 winner replaces the outgoing sitting official for that office/seat.
 */
export function mergeClarkElectedAndSitting(
  sittingRows: readonly DirectoryRow[],
  winnerRows: readonly DirectoryRow[],
  today: string,
): readonly DirectoryRow[] {
  const activeWinners = new Map<string, DirectoryRow>();
  for (const winner of winnerRows) {
    if (!winner.officeTitle) continue;
    if (!isNvWinnerSeatedOn(winner.officeTitle, today, winner.unit.name)) continue;
    activeWinners.set(seatSlotKey(winner), winner);
  }

  const out: DirectoryRow[] = [];
  const replacedSlots = new Set<string>();
  for (const sitting of sittingRows) {
    const slot = seatSlotKey(sitting);
    const replacement = activeWinners.get(slot);
    if (replacement !== undefined) {
      if (!replacedSlots.has(slot)) {
        out.push(replacement);
        replacedSlots.add(slot);
      }
      continue;
    }
    out.push(sitting);
  }
  for (const [slot, winner] of activeWinners) {
    if (!replacedSlots.has(slot)) out.push(winner);
  }
  return out;
}

type StreamPdfResult =
  | { readonly streamed: true; readonly bytes: Uint8Array; readonly finalUrl: string }
  | { readonly streamed: false; readonly read: DirectoryRead };

async function streamPdfBytes(ctx: RunContext, url: string): Promise<StreamPdfResult> {
  const directory = NV_CLARK_ELECTED_OFFICIALS.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'NV',
      maxBytes: MAX_PDF_BYTES,
      followRedirect: () => true,
    },
    async (stream, meta) => {
      const ct = meta.contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
      if (ct !== '' && ct !== 'application/pdf' && ct !== 'application/octet-stream') {
        return 'abort';
      }
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return { streamed: false, read: readFailure(directory, failureOf(url, result)) };
  }
  if (result.status !== 200 || result.aborted) {
    return { streamed: false, read: { kind: 'format', directory, url: result.finalUrl || url } };
  }
  return {
    streamed: true,
    bytes: new Uint8Array(Buffer.concat(chunks)),
    finalUrl: result.finalUrl,
  };
}

/**
 * Streams Clark County's 2026 Elected Candidates PDF and weekly Sitting Elected Officials PDF
 * without caching, drops all residential addresses/phones/emails at parse time, and merges
 * incoming winners only when their statutory term has begun.
 */
export async function readNvClarkElectedOfficials(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const directory = NV_CLARK_ELECTED_OFFICIALS.key;
  const extract = deps.pdfItems ?? pdfItems;

  const [sittingRes, electedRes] = await Promise.all([
    streamPdfBytes(ctx, NV_CLARK_SITTING_OFFICIALS_URL),
    streamPdfBytes(ctx, NV_CLARK_ELECTED_2026_URL),
  ]);
  if (!sittingRes.streamed && !electedRes.streamed) {
    return sittingRes.read;
  }

  let sittingRows: readonly DirectoryRow[] = [];
  let winnerRows: readonly DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let pagesRead = 0;

  if (sittingRes.streamed) {
    try {
      const pages = await extract(sittingRes.bytes);
      const parsed = parseClarkSittingOfficialsPages(pages, {
        sourceUrl: sittingRes.finalUrl,
        readOn: ctx.today,
      });
      if (parsed !== null) {
        sittingRows = parsed.rows;
        unreadLines.push(...parsed.unread);
        pagesRead += 1;
      }
    } catch {
      if (!electedRes.streamed) {
        return { kind: 'format', directory, url: sittingRes.finalUrl };
      }
    }
  }

  if (electedRes.streamed) {
    try {
      const pages = await extract(electedRes.bytes);
      const parsed = parseClarkElected2026Pages(pages, {
        sourceUrl: electedRes.finalUrl,
        readOn: ctx.today,
      });
      if (parsed !== null) {
        winnerRows = parsed.rows;
        unreadLines.push(...parsed.unread);
        pagesRead += 1;
      }
    } catch {
      if (sittingRows.length === 0) {
        return { kind: 'format', directory, url: electedRes.finalUrl };
      }
    }
  }

  const merged = mergeClarkElectedAndSitting(sittingRows, winnerRows, ctx.today);
  const clean = cleanRows(merged);
  if (clean.rows.length === 0 && pagesRead === 0) {
    return { kind: 'format', directory, url: NV_CLARK_SITTING_OFFICIALS_URL };
  }
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, Math.max(1, pagesRead), clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(unreadLines),
  };
}
