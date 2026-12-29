// Colorado Municipal League (CML): Municipal Directory PDF reader.
//
// Discovers the current Municipal Directory PDF link on the CML membership page
// (`https://www.cml.org/home/networking-events/membership/membership`) and streams
// both the index page and PDF strictly in memory (`transientStream: true`).
//
// Parses the edition date and the municipal election schedule table to hold any
// municipality whose regular election occurred after the directory's edition date
// (for example, the 47 municipalities holding November 2026 elections relative to a
// May 2026 edition). Keeps only elected Mayors, Councilmembers/Councilors, Town
// Trustees, Selectmen, and Town Board Members (mapping Mayor Pro Tem as a council
// or trustee role rather than a separate office), skips Planning Commission lines
// and all appointed staff, and strips all addresses, phones, faxes, and emails in
// memory.
import {
  CO_MUNICIPAL_ELECTION_DATES_BY_NAME,
  computeCoMunicipalElectionDate,
  normalizeCoMunicipalityName,
} from '@citizenrun/rules/states/co/election-dates';
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['co-cml-municipal'] as const;

export const CO_CML_MEMBERSHIP_URL =
  'https://www.cml.org/home/networking-events/membership/membership';

export const CO_CML_MUNICIPAL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CO',
  name: 'Colorado Municipal League Municipal Directory',
  publisher: 'Colorado Municipal League',
  url: CO_CML_MEMBERSHIP_URL,
  hosts: ['www.cml.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.cml.org/home/privacy-policy',
    sentence:
      'Colorado Municipal League public membership page links the Municipal Directory PDF for public reference with no prohibition on reading public municipal rosters.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'electionMonth', 'selection', 'asOf'],
  notes:
    'Discovers and streams the Colorado Municipal League Municipal Directory PDF strictly in memory (`transientStream: true`), holding municipalities with regular elections after the directory edition date, skipping Planning Commission and appointed staff lines, normalizing Mayor Pro Tem as a council/trustee role, and discarding all contact details.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 20_000_000;
const SAME_LINE_TOLERANCE = 3;

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const SKIP_LINE_RE =
  /\b(?:planning\s+commission|planning\s*(?:&|and)\s*zoning|city\s+manager|town\s+manager|town\s+administrator|city\s+administrator|city\s+clerk|town\s+clerk|deputy\s+clerk|city\s+attorney|town\s+attorney|municipal\s+judge|police\s+chief|chief\s+of\s+police|marshal|fire\s+chief|finance\s+director|treasurer|public\s+works|city\s+engineer|town\s+engineer|building\s+official|parks?\s*(?:&|and)\s*rec|human\s+resources|community\s+development|economic\s+development|water\s+superintendent|utilities\s+director|communications|library\s+director|court\s+clerk|prosecutor)\b/iu;

const VACANT_OR_PLACEHOLDER_RE =
  /\b(?:vacant|vacancy|tbd|open|unknown|unfilled|none|acting|interim|pending|resigned|deceased|former)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Finds the current Municipal Directory PDF URL on the CML membership HTML page. */
export function findCmlDirectoryPdfUrl(
  html: string,
  baseUrl: string = CO_CML_MEMBERSHIP_URL,
): string | null {
  const $ = load(html);
  let fallback: string | null = null;

  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const text = words($(el).text());
    if (href === '') continue;

    let parsed: URL;
    try {
      parsed = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;

    const isPdf =
      /\.pdf(?:$|\?)/iu.test(parsed.pathname) || /\/docs\/default-source\//iu.test(parsed.pathname);
    if (!isPdf) continue;

    const combined = `${text} ${parsed.pathname}`;
    if (
      /\bmunicipal\b.*\bdirectory\b|\bdirectory\b.*\bmunicipal\b|cml[-_ ]*directory/iu.test(
        combined,
      )
    ) {
      return parsed.toString();
    }
    if (fallback === null && /\bdirectory\b/iu.test(combined)) {
      fallback = parsed.toString();
    }
  }

  return fallback;
}

/** Reconstructs ordered horizontal text lines from a single PDF page's positioned text items. */
export function pdfPageLines(items: readonly PdfItem[]): string[] {
  const nonEmpty = items.filter((item) => words(item.str) !== '');
  if (nonEmpty.length === 0) return [];

  // PDF y increases upward; sort top-to-bottom (y descending), then left-to-right (x ascending).
  const sorted = [...nonEmpty].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; items: PdfItem[] }[] = [];
  for (const item of sorted) {
    const last = rows[rows.length - 1];
    if (last !== undefined && Math.abs(last.y - item.y) <= SAME_LINE_TOLERANCE) {
      last.items.push(item);
    } else {
      rows.push({ y: item.y, items: [item] });
    }
  }

  return rows
    .map((row) => {
      row.items.sort((a, b) => a.x - b.x);
      let joined = '';
      for (let i = 0; i < row.items.length; i += 1) {
        const item = row.items[i];
        if (item === undefined) continue;
        const part = words(item.str);
        if (part === '') continue;
        if (joined === '') {
          joined = part;
          continue;
        }
        const prev = row.items[i - 1];
        const gap = prev === undefined ? 0 : item.x - (prev.x + prev.width);
        // Preserve wide column gaps as a double tab/multi-space separator for `Name   Title` rows.
        joined += gap >= 18 ? '   ' + part : ' ' + part;
      }
      return joined.trim();
    })
    .filter((line) => line !== '');
}

/** Parses an edition date like `May 7, 2026` or `Published May 2026` into ISO `YYYY-MM-DD`. */
export function parseCmlEditionDate(lines: readonly string[]): string | null {
  for (const line of lines) {
    const full =
      /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(20\d{2})\b/iu.exec(
        line,
      );
    if (full?.[1] && full[2] && full[3]) {
      const m = MONTHS[full[1].toLowerCase()];
      if (m !== undefined) {
        return `${full[3]}-${String(m).padStart(2, '0')}-${full[2].padStart(2, '0')}`;
      }
    }
  }
  return null;
}

/**
 * Parses the election schedule table lines (pages 7-9 of the CML directory)
 * to map each normalized municipality name to its regular election month and any
 * explicit scheduled election ISO date or cadence (`even` / `odd` / `each`).
 * Handles both single-column and two-column dot-leader rows separated by wide gaps.
 */
export function parseCmlElectionSchedule(lines: readonly string[]): ReadonlyMap<
  string,
  {
    readonly month: number;
    readonly date: string | null;
    readonly years?: 'even' | 'odd' | 'each' | null;
  }
> {
  const map = new Map<
    string,
    {
      readonly month: number;
      readonly date: string | null;
      readonly years?: 'even' | 'odd' | 'each' | null;
    }
  >();
  for (const rawLine of lines) {
    // Pages 7-9 render the schedule table in two side-by-side columns separated by wide spaces.
    const segments = rawLine
      .split(/\s{3,}/u)
      .map((part) => part.trim())
      .filter((part) => part !== '');
    const candidates = segments.length > 1 ? segments : [rawLine.trim()];

    for (const line of candidates) {
      // Dot-leader or spaced schedule table format on pages 7-9:
      // `Boulder ...... November ...... even ...... 1st Tues. after 1st Mon.`
      const dotLeader =
        /^([\p{L}][\p{L} .'!*-]{1,42}?)(?:\s*\.{2,}\s*|\s{2,})(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?(?:\s*\.{2,}\s*|\s+)(even|odd|each)\b/iu.exec(
          line,
        );
      if (dotLeader?.[1] && dotLeader[2] && dotLeader[3]) {
        const unitKey = normalizeCoMunicipalityKey(dotLeader[1].replace(/\*+$/u, ''));
        const month = MONTHS[dotLeader[2].toLowerCase()];
        const years = dotLeader[3].toLowerCase() as 'even' | 'odd' | 'each';
        if (unitKey !== '' && month !== undefined) {
          map.set(unitKey, { month, date: null, years });
        }
        continue;
      }

      // Pattern: `Boulder    November 3, 2026` or `Aspen   March 2027` or `City of Aurora - November`.
      const dated =
        /^([\p{L}][\p{L} .'-]{1,40}?)\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(?:(\d{1,2}),?\s+)?(20\d{2})\b/iu.exec(
          line,
        );
      if (dated?.[1] && dated[2] && dated[4]) {
        const unitKey = normalizeCoMunicipalityKey(dated[1]);
        const month = MONTHS[dated[2].toLowerCase()];
        if (unitKey !== '' && month !== undefined) {
          const day = dated[3] ? dated[3].padStart(2, '0') : '01';
          map.set(unitKey, {
            month,
            date: `${dated[4]}-${String(month).padStart(2, '0')}-${day}`,
            years: null,
          });
        }
        continue;
      }

      const monthOnly =
        /^([\p{L}][\p{L} .'-]{1,40}?)\s+(April|November|March|May|August|January|June)\s+(Even|Odd|Each|Every\s+2|Biennial)/iu.exec(
          line,
        );
      if (monthOnly?.[1] && monthOnly[2] && monthOnly[3]) {
        const unitKey = normalizeCoMunicipalityKey(monthOnly[1]);
        const month = MONTHS[monthOnly[2].toLowerCase()];
        const cadenceRaw = monthOnly[3].toLowerCase();
        const years =
          cadenceRaw === 'even' || cadenceRaw === 'odd' || cadenceRaw === 'each'
            ? cadenceRaw
            : null;
        if (unitKey !== '' && month !== undefined && !map.has(unitKey)) {
          map.set(unitKey, { month, date: null, years });
        }
      }
    }
  }
  return map;
}

function normalizeCoMunicipalityKey(raw: string): string {
  return normalizeCoMunicipalityName(raw.replace(/(?:,\s*|\s+)(?:CO|Colorado)$/iu, ''));
}

function normalizeHeadingName(raw: string): string {
  const cleaned = words(raw);
  if (cleaned === '' || cleaned !== cleaned.toUpperCase() || !/\p{L}/u.test(cleaned)) {
    return cleaned;
  }
  return cleaned
    .toLowerCase()
    .replace(/(^|[\s.-])(\p{L})/gu, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

const HEADING_EDITION_TAIL_RE =
  /\s+(?:Printed|Published|Updated|As\s+of)\s*:\s*((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2})\s*$/iu;

function parseMunicipalityHeading(line: string): {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly county: string | null;
  readonly editionDate: string | null;
} | null {
  let headingLine = line;
  let editionDate: string | null = null;
  const tail = HEADING_EDITION_TAIL_RE.exec(line);
  if (tail?.[1]) {
    editionDate = parseCmlEditionDate([tail[1]]);
    headingLine = line.slice(0, tail.index).trim();
  }
  const match =
    /^(City\s+and\s+County\s+of|City\s+of|Town\s+of)\s+([\p{L}][\p{L} .'-]{1,45}?)(?:\s*\(([^)]+?)\s+County\))?$/iu.exec(
      headingLine,
    );
  if (!match?.[1] || !match[2]) return null;
  const prefix = match[1].toLowerCase();
  const name = normalizeHeadingName(match[2]);
  if (name === '' || /\d/u.test(name)) return null;
  const kind: DirectoryUnitKind = prefix.startsWith('town') ? 'town' : 'city';
  const county = match[3] ? words(match[3]) : null;
  return { name, kind, county, editionDate };
}

function stripContact(raw: string): string {
  return words(
    raw
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, ' ')
      .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
      .replace(/\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/gu, ' ')
      .replace(/\bP\.?\s*O\.?\s*Box\s+\d+\b/giu, ' '),
  );
}

type ClassifiedOfficial = {
  readonly holder: NonNullable<ReturnType<typeof holderName>>;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly role: string | null;
  readonly full: string;
  readonly isExecutive: boolean;
};

const CML_ELECTED_TITLE_PART =
  '(?:Mayor\\s+Pro\\s+Tem|Mayor|Council\\s*member|Councilor|Council\\s+Member|Councilman|Councilwoman|Alder(?:man|woman|person)|Town\\s+Trustee|Trustee|Town\\s+Board\\s+Member|Selectman|Board\\s+Member)';

const TITLE_FIRST_RE = new RegExp(`^(${CML_ELECTED_TITLE_PART})\\s*[:\\-–]\\s*(.+)$`, 'iu');
const NAME_FIRST_RE = new RegExp(
  `^(.+?)\\s{2,}(${CML_ELECTED_TITLE_PART})(?:\\s*[,\\-–]?\\s*(?:District|Ward)\\s+\\w+)?$`,
  'iu',
);

function parseCmlOfficialLine(
  line: string,
  unitKind: DirectoryUnitKind,
): ClassifiedOfficial | null {
  if (SKIP_LINE_RE.test(line)) return null;

  const stripped = line
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, ' ')
    .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
    .replace(/\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/gu, ' ')
    .replace(/\bP\.?\s*O\.?\s*Box\s+\d+\b/giu, ' ')
    .trim();
  const cleaned = stripContact(line);
  if (cleaned === '') return null;

  let rawTitle: string | null = null;
  let rawNamePart: string | null = null;

  const titleFirst = TITLE_FIRST_RE.exec(cleaned);
  if (titleFirst?.[1] && titleFirst[2]) {
    rawTitle = words(titleFirst[1]);
    rawNamePart = titleFirst[2];
  } else {
    const nameFirst = NAME_FIRST_RE.exec(stripped);
    if (nameFirst?.[1] && nameFirst[2]) {
      rawNamePart = nameFirst[1];
      rawTitle = words(nameFirst[2]);
    }
  }
  if (rawTitle === null || rawNamePart === null) return null;

  const rawName = words(rawNamePart)
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/\b(?:District|Ward)\s+\w+\b/giu, ' ')
    .replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
  if (rawName === '' || VACANT_OR_PLACEHOLDER_RE.test(rawName)) return null;

  const parsed = holderName(rawName);
  if (parsed === null || hasUnsafeComma(rawName, parsed)) return null;

  if (/^Mayor$/iu.test(rawTitle)) {
    return {
      holder: parsed,
      officeTitle: 'Mayor',
      bodyName: 'Office of the Mayor',
      role: null,
      full: parsed.full,
      isExecutive: true,
    };
  }

  const isTown = unitKind === 'town';
  if (/^Mayor\s+Pro\s+Tem$/iu.test(rawTitle)) {
    return {
      holder: parsed,
      officeTitle: isTown ? 'Town Trustee' : 'Council Member',
      bodyName: isTown ? 'Board of Trustees' : 'City Council',
      role: 'Mayor Pro Tem',
      full: parsed.full,
      isExecutive: false,
    };
  }

  if (
    /^(?:Town\s+Trustee|Trustee|Town\s+Board\s+Member|Selectman|Board\s+Member)$/iu.test(rawTitle)
  ) {
    return {
      holder: parsed,
      officeTitle: isTown ? 'Town Trustee' : 'Council Member',
      bodyName: isTown ? 'Board of Trustees' : 'City Council',
      role: null,
      full: parsed.full,
      isExecutive: false,
    };
  }

  return {
    holder: parsed,
    officeTitle: 'Council Member',
    bodyName: isTown ? 'Town Council' : 'City Council',
    role: null,
    full: parsed.full,
    isExecutive: false,
  };
}

export type ParseCmlDirectoryOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly editionAsOf?: string | null | undefined;
};

export type ParsedCmlDirectory = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
};

/**
 * Parses positioned text pages of the Colorado Municipal League Municipal Directory PDF.
 */
export function parseCmlDirectoryPages(
  pages: readonly (readonly PdfItem[])[],
  opts: ParseCmlDirectoryOptions,
): ParsedCmlDirectory {
  const pageLines = pages.map((page) => pdfPageLines(page));
  const allLines = pageLines.flat();
  let headingEditionDate: string | null = null;
  for (const line of allLines) {
    const heading = parseMunicipalityHeading(line);
    if (heading?.editionDate) {
      headingEditionDate = heading.editionDate;
      break;
    }
  }
  const editionAsOf =
    opts.editionAsOf ??
    headingEditionDate ??
    parseCmlEditionDate(allLines.slice(0, 80)) ??
    parseCmlEditionDate(allLines.filter((line) => /\bPrinted\s*:/iu.test(line)));

  // Extract election schedule from early schedule pages (pages 7-9 or any Election Schedule/Dates page).
  const scheduleLines: string[] = [];
  for (let i = 0; i < pageLines.length; i += 1) {
    const lines = pageLines[i] ?? [];
    const header = lines.slice(0, 6).join(' ');
    if (/\bElection\s+(?:Schedule|Dates|Calendar)\b/iu.test(header) || (i >= 5 && i <= 8)) {
      scheduleLines.push(...lines);
    }
  }
  const electionSchedule = parseCmlElectionSchedule(scheduleLines);

  type MunicipalityBucket = {
    readonly name: string;
    readonly kind: DirectoryUnitKind;
    county: string | null;
    readonly mayors: Map<string, ClassifiedOfficial>;
    readonly members: Map<string, ClassifiedOfficial>;
  };

  const municipalities: MunicipalityBucket[] = [];
  let current: MunicipalityBucket | null = null;
  let inSkippedSection = false;

  for (const lines of pageLines) {
    const header = lines.slice(0, 5).join(' ');
    if (
      /\bElection\s+(?:Schedule|Dates|Calendar)\b|\bMunicipalities\s+by\s+District\b|\bClassification\s+of\s+Cities\b|\bNonmember\s+Municipalities\b/iu.test(
        header,
      )
    )
      continue;

    for (const line of lines) {
      const heading = parseMunicipalityHeading(line);
      if (heading !== null) {
        current = {
          name: heading.name,
          kind: heading.kind,
          county: heading.county,
          mayors: new Map(),
          members: new Map(),
        };
        municipalities.push(current);
        inSkippedSection = false;
        continue;
      }

      if (current === null) continue;

      const countyLine = /^County\s*:\s*([A-Za-z .'-]+?)(?:\s+County)?$/iu.exec(line);
      if (countyLine?.[1] && current.county === null) {
        current.county = words(countyLine[1]);
        continue;
      }

      if (/^Planning\s+Commission\b|^Staff\b|^Appointed\s+Officials\b/iu.test(line)) {
        inSkippedSection = true;
        continue;
      }
      if (
        /^(?:Elected\s+Officials|Governing\s+Body|Mayor\s+and\s+Council|Board\s+of\s+Trustees)\b/iu.test(
          line,
        )
      ) {
        inSkippedSection = false;
        continue;
      }
      if (inSkippedSection) continue;

      const official = parseCmlOfficialLine(line, current.kind);
      if (official === null) continue;
      const key =
        nameKey(official.holder.first, official.holder.last) ?? official.full.toLowerCase();

      if (official.isExecutive) {
        if (!current.mayors.has(key)) current.mayors.set(key, official);
      } else if (!current.members.has(key)) {
        current.members.set(key, official);
      }
    }
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  const postEditionElectionDate = (
    muniKey: string,
    sched:
      | {
          readonly month: number;
          readonly date: string | null;
          readonly years?: 'even' | 'odd' | 'each' | null;
        }
      | undefined,
  ): { readonly electionMonth: number | null; readonly heldElectionDate: string | null } => {
    const verifiedRule = CO_MUNICIPAL_ELECTION_DATES_BY_NAME.get(muniKey);
    const electionMonth = sched?.month ?? verifiedRule?.month ?? null;
    if (editionAsOf === null) {
      return { electionMonth, heldElectionDate: null };
    }
    if (sched?.date !== undefined && sched.date !== null) {
      if (sched.date > editionAsOf && sched.date <= opts.readOn) {
        return { electionMonth, heldElectionDate: sched.date };
      }
      return { electionMonth, heldElectionDate: null };
    }
    const startYear = Number(editionAsOf.slice(0, 4));
    const endYear = Number(opts.readOn.slice(0, 4));
    if (verifiedRule !== undefined) {
      for (let yr = startYear; yr <= endYear; yr += 1) {
        if (yr === 2026 && verifiedRule.noNovember2026Turnover === true) continue;
        const date = computeCoMunicipalElectionDate(verifiedRule, yr);
        if (date !== null && date > editionAsOf && date <= opts.readOn) {
          return { electionMonth, heldElectionDate: date };
        }
      }
      return { electionMonth, heldElectionDate: null };
    }
    if (sched?.years != null) {
      for (let yr = startYear; yr <= endYear; yr += 1) {
        const matches =
          sched.years === 'each' ||
          (sched.years === 'even' && yr % 2 === 0) ||
          (sched.years === 'odd' && yr % 2 === 1);
        if (!matches) continue;
        const approxDate = `${String(yr)}-${String(sched.month).padStart(2, '0')}-01`;
        if (approxDate > editionAsOf && approxDate <= opts.readOn) {
          return { electionMonth, heldElectionDate: approxDate };
        }
      }
    }
    return { electionMonth, heldElectionDate: null };
  };

  for (const muni of municipalities) {
    const muniKey = normalizeCoMunicipalityKey(muni.name);
    const sched = electionSchedule.get(muniKey);
    const { electionMonth, heldElectionDate } = postEditionElectionDate(muniKey, sched);

    // Hold any municipality whose regular election occurred after the directory edition date
    // and on or before `readOn` (for example, November 2026 elections relative to May 2026 edition).
    if (heldElectionDate !== null) {
      unread.push(
        `CO CML ${muni.name}: held municipality with post-edition election on ${heldElectionDate}`,
      );
      continue;
    }

    if (muni.mayors.size > 1) {
      unread.push(
        `CO CML ${muni.name}: held ambiguous mayor block (${String(muni.mayors.size)} > 1)`,
      );
    } else {
      for (const mayor of muni.mayors.values()) {
        const parsed = holderName(mayor.full);
        if (parsed === null) continue;
        rows.push(
          directoryRow({
            directory: CO_CML_MUNICIPAL.key,
            unit: { state: 'CO', name: muni.name, kind: muni.kind, county: muni.county },
            officeTitle: mayor.officeTitle,
            bodyName: mayor.bodyName,
            holder: parsed,
            role: mayor.role,
            electionMonth,
            selection: 'elected',
            sourceUrl: opts.sourceUrl,
            quote: `${muni.name} | Mayor | ${parsed.full}`,
            readOn: opts.readOn,
            asOf: editionAsOf,
          }),
        );
      }
    }

    if (muni.members.size > 15) {
      unread.push(
        `CO CML ${muni.name}: held oversized governing body (${String(muni.members.size)} > 15)`,
      );
      continue;
    }

    const sortedMembers = [...muni.members.values()].sort((a, b) => byteOrder(a.full, b.full));
    for (const member of sortedMembers) {
      const parsed = holderName(member.full);
      if (parsed === null) continue;
      rows.push(
        directoryRow({
          directory: CO_CML_MUNICIPAL.key,
          unit: { state: 'CO', name: muni.name, kind: muni.kind, county: muni.county },
          officeTitle: member.officeTitle,
          bodyName: member.bodyName,
          holder: parsed,
          role: member.role,
          electionMonth,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: `${muni.name} | ${member.officeTitle} | ${parsed.full}`,
          readOn: opts.readOn,
          asOf: editionAsOf,
        }),
      );
    }
  }

  return { rows, unread };
}

type StreamBytesOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<StreamBytesOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'CO',
      maxBytes,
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
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return { kind: 'ok', url: res.finalUrl, bytes: Buffer.concat(chunks) };
}

export type CoCmlMunicipalOptions = {
  readonly readPdf?: PdfItemsReader;
  readonly editionAsOf?: string | null;
};

/**
 * Discovers the Colorado Municipal League Municipal Directory PDF from the public
 * membership page and streams it strictly in memory.
 */
export async function readCoCmlMunicipal(
  ctx: RunContext,
  options: CoCmlMunicipalOptions = {},
): Promise<DirectoryRead> {
  const directory = CO_CML_MUNICIPAL.key;
  const readPdf = options.readPdf ?? pdfItems;

  const indexRes = await streamBytes(ctx, CO_CML_MEMBERSHIP_URL, MAX_HTML_BYTES);
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  const indexHtml = Buffer.from(indexRes.bytes).toString('utf8');
  const pdfUrl = findCmlDirectoryPdfUrl(indexHtml, indexRes.url);
  if (pdfUrl === null) {
    return { kind: 'not_found', directory, url: indexRes.url };
  }

  const pdfRes = await streamBytes(ctx, pdfUrl, MAX_PDF_BYTES);
  if (pdfRes.kind !== 'ok') return readFailure(directory, pdfRes);

  let pages: PdfItem[][];
  try {
    pages = await readPdf(pdfRes.bytes);
  } catch {
    return { kind: 'format', directory, url: pdfRes.url };
  }

  const parsed = parseCmlDirectoryPages(pages, {
    sourceUrl: pdfRes.url,
    readOn: ctx.today,
    editionAsOf: options.editionAsOf,
  });

  const cleaned = cleanRows(parsed.rows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory, url: pdfRes.url };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 2, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
