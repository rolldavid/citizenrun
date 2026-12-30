// West Virginia, South Carolina, Virginia, Maryland, and Delaware county, regional, and
// municipal elected-officials directory readers driven by `data/county-local-directories.yaml`
// (`shape: 'midatlantic_local_directory'`).
//
// Enforces across every Mid-Atlantic directory:
// - Transient in-memory streaming (`streamTransient`) so raw contact blocks are never stored.
// - Zero-PII stripping before row construction plus `cleanRows` / `rowCarriesContact` validation.
// - Strict exclusion of appointed staff, planning commissions, boards of appeals, county
//   planning liaisons, ex-officio seats, private-sector representatives, and vacant seats.
// - Per-row and per-municipality term-end / post-election expiry filtering so expired or
//   lame-duck cohorts (2026 votes already held) are dropped until a post-election edition lands.
// - Exact X-coordinate PDF spread & column splitting for the BCDCOG 2026 Regional Directory,
//   WV Region 3 2026 Directory, Frederick County MD Directory, and Anderson County SC PDF.
// - Two-source official cross-check for West Virginia county Boards of Education: intersects the
//   WV Secretary of State 2025 Official Register with certified May 2024 county Clarity ENR
//   full-term contests so only verified 2024-2028 members are emitted.
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  filterRowsForStaleDirectoryEdition,
  isDirectoryEditionCurrent,
} from '../../stages/local/roster-retention.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';
import type { PdfItem } from './va.ts';

export type MidAtlanticParseContext = {
  readonly directory: string;
  readonly state: 'DE' | 'MD' | 'SC' | 'VA' | 'WV';
  readonly county: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly editionDate?: string | null;
  readonly lastElectionDate?: string | null;
};

const VACANT_RE =
  /^(?:vacant|vacancy|open(?:\s+seat|\s+position)?|none(?:\s+on\s+record\.?)?|n\/a|tbd|tba|unfilled|pending|to\s+be\s+appointed|no\s+incumbent|seat\s+vacant)\b/iu;

const REJECT_ROLE_OR_BOILERPLATE_RE =
  /\b(?:city\s+manager|town\s+manager|village\s+manager|county\s+administrator|county\s+manager|assistant\s+(?:city|town|county|district|general)\s+manager|general\s+manager|business\s+manager|district\s+manager|office\s+manager|city\s+clerk|town\s+clerk|village\s+clerk|clerk\s+to\s+council|clerk\s+of\s+council|municipality\s+clerk|municipal\s+clerk|city\s+attorney|town\s+attorney|village\s+attorney|county\s+attorney|solicitor|police\s+chief|chief\s+of\s+police|fire\s+chief|zoning\s+administrator|building\s+(?:official|inspector)|code\s+enforcement|planning\s+(?:commission|director|liaison)|town\s+planner|city\s+planner|engineer|superintendent|executive\s+director|administrative\s+assistant|staff\s+liaison|council\s+liaison|commissioner\s+liaison|board\s+liaison|mayor['’]?s\s+designee|private\s+sector|appointee|appointed|ex[- ]officio|tax\s+collector|finance\s+director|public\s+works\s+director|human\s+resources|public\s+information|sanitary\s+board|board\s+of\s+appeals|historic\s+(?:preservation|district)|agricultural\s+preservation)\b/iu;

const STREET_OR_CONTACT_RE =
  /(?:\b\d{1,5}\s+[NSEW]\.?\s|\b\d{2,5}\s+[A-Za-z]|\bp\.?\s*o\.?\s*box\b|\bpost\s+office\s+box\b|\bpo\s+b\s+\d|\b(?:ave|avenue|blvd|boulevard|rd|road|street|drive|ln|lane|ct|court|cir|circle|hwy|highway|pkwy|parkway|terrace|trl|trail|way|suite|ste)\b\.?(?:\s|,|$)|\b(?:DE|MD|SC|VA|WV)\s+\d{5}|\(\d{3}\)\s*\d{3}|\d{3}[-.]\d{3}[-.]\d{4})/iu;

const MONTH_INDEX: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

function stripZeroWidth(raw: string): string {
  return words(
    raw.replace(/(?:\u200b|\u200c|\u200d|\ufeff)/gu, '').replace(/(?:\u00a0|\u2002|\u2003)/gu, ' '),
  );
}

function lastDayOfMonth(year: number, month: number): string {
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Joins PDF items on one horizontal line, omitting spaces across kerning-split fragments. */
export function joinPdfItems(items: readonly PdfItem[]): string {
  if (items.length === 0) return '';
  let out = items[0]?.str ?? '';
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1];
    const curr = items[i];
    if (!prev || !curr) continue;
    const gap = curr.x - (prev.x + prev.width);
    const joinTight =
      gap <= 2 &&
      !/[:;,.]$/u.test(prev.str) &&
      !/^[-–—(]$/u.test(curr.str) &&
      !/^[-–—)]$/u.test(prev.str);
    out += joinTight ? curr.str : ` ${curr.str}`;
  }
  return stripZeroWidth(out);
}

/** True when a term end date is still current and not in a post-election expired window. */
export function isMidAtlanticTermCurrent(termEndIso: string, readOn: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(termEndIso)) return false;
  if (termEndIso < readOn) return false;
  // Once a November general election has passed in the same year, terms ending in November or
  // December of that year belong to the outgoing lame-duck cohort and are held until updated.
  const readYear = Number(readOn.slice(0, 4));
  const readMonth = Number(readOn.slice(5, 7));
  const endYear = Number(termEndIso.slice(0, 4));
  const endMonth = Number(termEndIso.slice(5, 7));
  if (endYear === readYear && readMonth >= 11 && endMonth <= 12) return false;
  return true;
}

/** Parses and validates a person name, strictly rejecting contact tokens, staff, and vacancies. */
export function parseMidAtlanticPerson(raw: string): HolderName | null {
  let text = stripZeroWidth(raw)
    .replace(/[“”]/gu, '"')
    .replace(/[‘’]/gu, "'")
    // Normalize known PDF OCR digit-for-letter glitch in all-caps surname (e.g. BR0OKS -> BROOKS).
    .replace(/\b([A-Z]{2,})0([A-Z]{2,})\b/gu, '$1O$2')
    .replace(/\[email\s*protected\]/giu, ' ')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/,\s*(?:M\.?P\.?A\.?|Esq\.?|Ph\.?D\.?|Ed\.?\s*D\.?|M\.?D\.?|CPA|CMC|PE|AICP)$/iu, '')
    .replace(
      /,\s*(?:Council\s+)?(?:Vice[- ]?)?(?:Chair(?:man|woman|person)?|President|Pro[- ]?Tem(?:pore)?|Secretary|Treasurer|Mayor(?:\s+Pro\s+Tem(?:pore)?)?|Commissioner|Member|Representative)$/iu,
      '',
    )
    .replace(
      /^(?:The\s+Honorable|Hon\.|Honorable|Dr\.|Rev\.|Mr\.|Mrs\.|Ms\.|Mayor|Council(?:man|woman|member)?)\s+/iu,
      '',
    )
    .replace(/\s*,\s*$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();

  // Preserve dotted initials / suffixes like "Jr." while stripping a stray trailing period on surname.
  if (/\.[A-Za-z]*$/u.test(text) && !/\b(?:Jr|Sr|[A-Z])\.$/u.test(text)) {
    text = text.replace(/\.$/u, '').trim();
  }
  if (text === '' || text.length < 4 || text.length > 75) return null;
  if (VACANT_RE.test(text) || REJECT_ROLE_OR_BOILERPLATE_RE.test(text)) return null;
  if (STREET_OR_CONTACT_RE.test(text) || looksPersonal(text)) return null;
  if (/\d|@|https?:\/\/|www\.|\/|\|/iu.test(text)) return null;

  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  const clean = cleanHolder(text) ?? holderName(text);
  if (clean === null || clean.first === '' || clean.last === '') return null;
  if (VACANT_RE.test(clean.full) || REJECT_ROLE_OR_BOILERPLATE_RE.test(clean.full)) return null;
  return clean;
}

function pushCleanRow(
  out: DirectoryRow[],
  seen: Set<string>,
  input: Parameters<typeof directoryRow>[0],
): void {
  const row = directoryRow(input);
  if (rowCarriesContact(row)) return;
  const dedupKey = [
    row.unit.state,
    row.unit.kind ?? '',
    row.unit.name.toLowerCase(),
    (row.unit.county ?? '').toLowerCase(),
    (row.officeTitle ?? '').toLowerCase(),
    (row.seat ?? '').toLowerCase(),
    row.holder ? nameKey(row.holder.first, row.holder.last) : '',
  ].join('|');
  if (seen.has(dedupKey)) return;
  seen.add(dedupKey);
  out.push(row);
}

// ---------------------------------------------------------------------------
// 1. Delaware — University of Delaware IPA Delaware Municipal Officials
// ---------------------------------------------------------------------------

const DE_ELECTED_ROLE_RE =
  /^(?:mayor|vice[- ]?mayor|deputy\s+mayor|mayor\s+pro\s+tem|president\s+of\s+(?:city\s+|town\s+)?council|council\s+president|president\s+pro\s+tem|president|vice\s+president|council(?:man|woman|member|\s+member|\s+secretary|\s+treasurer|\s+at[- ]large|\s*,\s*(?:district|ward)\s+\w+|\s+(?:district|ward)\s+\w+)?|commissioner(?:\/(?:treasurer|secretary|town\s+clerk))?|alderman|alderwoman|trustee|village\s+chair|town\s+chair|chairman\s+of\s+town\s+assembly|advisory\s+chair)$/iu;

function splitDeNameAndRole(line: string): { readonly name: string; readonly role: string } | null {
  const cleaned = stripZeroWidth(line);
  if (!cleaned.includes(',')) return null;
  // Preserve generational suffixes before the role comma: "John Doe, Sr., Mayor".
  const suffixSplit = /^(.+?,\s*(?:Jr\.?|Sr\.?|II|III|IV|V))\s*,\s*(.+)$/iu.exec(cleaned);
  if (suffixSplit?.[1] && suffixSplit[2]) {
    return { name: suffixSplit[1].trim(), role: suffixSplit[2].trim() };
  }
  const idx = cleaned.indexOf(',');
  if (idx <= 0) return null;
  return { name: cleaned.slice(0, idx).trim(), role: cleaned.slice(idx + 1).trim() };
}

function classifyDeOffice(
  roleRaw: string,
  unitKind: DirectoryUnitKind,
  unitName: string,
): { readonly officeTitle: string; readonly seat: string | null } | null {
  const role = stripZeroWidth(roleRaw).replace(/\.$/u, '');
  if (role === '' || REJECT_ROLE_OR_BOILERPLATE_RE.test(role)) return null;
  if (/\b(?:solicitor|police|clerk|manager|engineer|collector|inspector|director)\b/iu.test(role)) {
    // Allow elected Commissioner/Town Clerk dual roles in small Delaware towns.
    if (!/^commissioner\//iu.test(role)) return null;
  }
  if (!DE_ELECTED_ROLE_RE.test(role)) return null;

  if (unitKind === 'special_district') {
    if (/^(?:president|vice\s+president|commissioner|director|treasurer|secretary)$/iu.test(role)) {
      return { officeTitle: unitName, seat: null };
    }
    return null;
  }

  if (/^mayor$/iu.test(role)) return { officeTitle: 'Mayor', seat: null };
  if (/^(?:village\s+chair|town\s+chair|chairman\s+of\s+town\s+assembly)$/iu.test(role)) {
    return { officeTitle: 'Village Chair', seat: null };
  }
  if (/^advisory\s+chair$/iu.test(role)) {
    return { officeTitle: 'Town Assembly', seat: null };
  }

  const distMatch = /\b(district|ward)\s+(\d+|[A-H])\b/iu.exec(role);
  const seat =
    distMatch?.[1] && distMatch[2]
      ? `${distMatch[1].charAt(0).toUpperCase()}${distMatch[1].slice(1).toLowerCase()} ${distMatch[2].toUpperCase()}`
      : /\bat[- ]large\b/iu.test(role)
        ? 'At-Large'
        : null;

  if (/^commissioner/iu.test(role)) {
    return { officeTitle: 'Board of Commissioners', seat };
  }
  if (/^alder/iu.test(role)) {
    return { officeTitle: 'Board of Aldermen', seat };
  }
  const councilTitle = unitKind === 'city' ? 'City Council' : 'Town Council';
  return { officeTitle: councilTitle, seat };
}

/** Parses the University of Delaware IPA Delaware Municipal Officials HTML directory. */
export function parseDeUdelMunicipalDirectory(
  html: string,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('.panel').each((_, panel) => {
    const rawHeading = stripZeroWidth($(panel).find('.panel-heading').first().text());
    if (rawHeading === '') return;
    // Skip county government panels (covered separately) and appointed municipal utilities.
    if (/\bcounty$/iu.test(rawHeading)) return;

    const body = $(panel).find('.panel-body').first();
    const metaClone = body.clone();
    metaClone.find('br').replaceWith('\n');
    const bodyText = metaClone.text().replace(/\u00a0/gu, ' ');
    const electionLine = /Date of Election:\s*([^\n]+)/iu.exec(bodyText)?.[1]?.trim() ?? '';
    if (/\bappointed\b/iu.test(electionLine)) return;

    const countyRaw = /County:\s*([^\n]+)/iu.exec(bodyText)?.[1]?.trim() ?? '';
    const county = /^(New Castle|Kent|Sussex)\b/iu.exec(countyRaw)?.[1] ?? null;
    const desigRaw = /Designation:\s*([^\n]+)/iu.exec(bodyText)?.[1]?.trim().toLowerCase() ?? '';

    let unitKind: DirectoryUnitKind;
    if (desigRaw === 'city') unitKind = 'city';
    else if (desigRaw === 'town') unitKind = 'town';
    else if (desigRaw === 'village') unitKind = 'village';
    else if (/board of public works/iu.test(rawHeading)) unitKind = 'special_district';
    else return;

    const unitName = rawHeading.replace(/^(?:City|Town|Village)\s+of\s+/iu, '').trim();

    let inOfficials = false;
    body.find('h2, h3, h4, p').each((__, el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
        const hText = stripZeroWidth($(el).text());
        if (/^officials$/iu.test(hText)) inOfficials = true;
        else if (inOfficials && hText !== '') inOfficials = false;
        return;
      }
      if (!inOfficials) return;

      // Replace <br> with newlines before extracting only the first "Name, Role" line so
      // street addresses, phones, and emails on subsequent lines are never even touched.
      const clone = $(el).clone();
      clone.find('br').replaceWith('\n');
      const firstLine = stripZeroWidth((clone.text().split('\n')[0] ?? '').trim());
      if (firstLine === '' || /^(?:phone|email|office|address|fax):/iu.test(firstLine)) return;

      const split = splitDeNameAndRole(firstLine);
      if (split === null) return;
      const office = classifyDeOffice(split.role, unitKind, unitName);
      if (office === null) return;
      const holder = parseMidAtlanticPerson(split.name);
      if (holder === null) return;

      pushCleanRow(rows, seen, {
        directory: ctx.directory,
        unit: { state: 'DE', kind: unitKind, name: unitName, county },
        officeTitle: office.officeTitle,
        seat: office.seat,
        holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
        quote: `${unitName} | ${office.officeTitle}: ${holder.full}`,
      });
    });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 2. Maryland — Frederick County Municipal & County Officials Directory PDF
// ---------------------------------------------------------------------------

type FrederickUnit = {
  readonly kind: DirectoryUnitKind;
  readonly name: string;
  readonly county: string | null;
};

const MD_FREDERICK_UNITS: Readonly<Record<string, FrederickUnit>> = {
  BRUNSWICK: { kind: 'city', name: 'Brunswick', county: 'Frederick' },
  BURKITTSVILLE: { kind: 'town', name: 'Burkittsville', county: 'Frederick' },
  EMMITSBURG: { kind: 'town', name: 'Emmitsburg', county: 'Frederick' },
  'CITY OF FREDERICK': { kind: 'city', name: 'Frederick', county: 'Frederick' },
  'FREDERICK COUNTY': { kind: 'county', name: 'Frederick County', county: null },
  MIDDLETOWN: { kind: 'town', name: 'Middletown', county: 'Frederick' },
  'MOUNT AIRY': { kind: 'town', name: 'Mount Airy', county: 'Frederick' },
  MYERSVILLE: { kind: 'town', name: 'Myersville', county: 'Frederick' },
  'NEW MARKET': { kind: 'town', name: 'New Market', county: 'Frederick' },
  ROSEMONT: { kind: 'village', name: 'Rosemont', county: 'Frederick' },
  THURMONT: { kind: 'town', name: 'Thurmont', county: 'Frederick' },
  WALKERSVILLE: { kind: 'town', name: 'Walkersville', county: 'Frederick' },
  WOODSBORO: { kind: 'town', name: 'Woodsboro', county: 'Frederick' },
};

const MD_FREDERICK_ELECTED_SECTIONS: Readonly<Record<string, string>> = {
  'COUNTY EXECUTIVE': 'County Executive',
  'COUNTY COUNCIL': 'County Council',
  MAYOR: 'Mayor',
  BURGESS: 'Burgess',
  COUNCIL: 'Town Council',
  'CITY COUNCIL': 'City Council',
  'TOWN COUNCIL': 'Town Council',
  'BOARD OF COMMISSIONERS': 'Board of Commissioners',
  COMMISSIONERS: 'Board of Commissioners',
};

const MD_FREDERICK_CLOSE_SECTION_RE =
  /^(?:PLANNING|BOARD OF APPEALS|HISTORIC|AGRICULTURAL|COUNTY PLANNING|CARROLL PLANNING|STAFF LIAISON|TOWN STAFF|CITY STAFF|WALKERSVILLE TOWN STAFF|CITY ATTORNEY|COUNTY ATTORNEY|DIVISION DIRECTOR|DEPUTY DIVISION|LIVABLE FREDERICK|TOWN PLANNER|BRUNSWICK CITY HALL|BURKITTSVILLE TOWN HALL|EMMITSBURG TOWN HALL|FREDERICK CITY HALL|MIDDLETOWN TOWN HALL|MOUNT AIRY TOWN OFFICE|MYERSVILLE MUNICIPAL|NEW MARKET TOWN HALL|ROSEMONT TOWN OFFICE|THURMONT TOWN OFFICE|WALKERSVILLE TOWN HALL|WOODSBORO TOWN OFFICE)\b/u;

/** Parses the Frederick County MD County & Municipal Officials Directory PDF. */
export function parseMdFrederickLocalDirectory(
  pages: readonly (readonly PdfLine[])[],
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentUnit: FrederickUnit | null = null;
  let currentOffice: string | null = null;

  for (const page of pages) {
    for (const line of page) {
      const text = joinPdfItems(line);
      if (text === '' || /^Page\s+\d+$/iu.test(text)) continue;

      const upper = text.toUpperCase();
      if (upper in MD_FREDERICK_UNITS) {
        currentUnit = MD_FREDERICK_UNITS[upper] ?? null;
        currentOffice = null;
        continue;
      }
      if (currentUnit === null) continue;

      if (upper in MD_FREDERICK_ELECTED_SECTIONS) {
        let officeTitle = MD_FREDERICK_ELECTED_SECTIONS[upper] ?? null;
        if (officeTitle === 'Town Council' && currentUnit.kind === 'city') {
          officeTitle = 'City Council';
        }
        currentOffice = officeTitle;
        continue;
      }
      if (MD_FREDERICK_CLOSE_SECTION_RE.test(upper)) {
        currentOffice = null;
        continue;
      }
      // Close immediately on any other all-caps section header.
      if (/^[A-Z][A-Z &/-]{4,}$/u.test(text) && !/[a-z]/u.test(text)) {
        currentOffice = null;
        continue;
      }
      if (currentOffice === null) continue;

      // Skip email, phone, fax, and address lines inside active sections (e.g. County Council).
      if (/^(?:e-?mail|fax|phone|tel)/iu.test(text) || /@/u.test(text)) continue;
      if (STREET_OR_CONTACT_RE.test(text) || /^\d{3}[-\s]\d{3}[-\s]\d{4}/u.test(text)) continue;

      const seatMatch = /\((District\s+\d+|At[- ]Large)\)/iu.exec(text);
      const seat = seatMatch?.[1]
        ? seatMatch[1].replace(/\s+/gu, ' ').replace(/At-Large/iu, 'At-Large')
        : null;
      const namePart = text.replace(/\([^)]*\)/gu, '').trim();
      const holder = parseMidAtlanticPerson(namePart);
      if (holder === null) continue;

      pushCleanRow(rows, seen, {
        directory: ctx.directory,
        unit: {
          state: 'MD',
          kind: currentUnit.kind,
          name: currentUnit.name,
          county: currentUnit.county,
        },
        officeTitle: currentOffice,
        seat,
        holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
        quote: `${currentUnit.name} | ${currentOffice}: ${holder.full}`,
      });
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 3. Maryland — Carroll County Board of Elections Mayors & Councils
// ---------------------------------------------------------------------------

const MD_CARROLL_CITIES = new Set(['taneytown', 'westminster']);

/** Parses the Carroll County MD Board of Elections Mayors & Council Members page. */
export function parseMdCarrollLocalDirectory(
  html: string,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('h3').each((_, heading) => {
    const town = stripZeroWidth($(heading).text());
    if (town === '') return;
    // Mount Airy straddles Carroll & Frederick; Frederick County's dated Dec 2026 PDF carries
    // the post-2025 election roster whereas Carroll BOE still lists the prior mayor.
    if (/^mount\s+airy$/iu.test(town)) return;

    const box = $(heading).next('div.indent');
    if (box.length === 0) return;
    const clone = box.clone();
    clone.find('br').replaceWith('\n');
    const lines = clone
      .text()
      .split('\n')
      .map((l) => stripZeroWidth(l))
      .filter((l) => l !== '');

    const isCity = MD_CARROLL_CITIES.has(town.toLowerCase());
    const unitKind: DirectoryUnitKind = isCity ? 'city' : 'town';
    const councilTitle = isCity ? 'City Council' : 'Town Council';

    let inCouncil = false;
    for (const line of lines) {
      if (/^(?:phone|fax|e-?mail|web\s*site|for the mayor)/iu.test(line)) {
        inCouncil = false;
        continue;
      }
      const mayorMatch = /^Mayor:\s*(.+)$/iu.exec(line);
      if (mayorMatch?.[1]) {
        inCouncil = false;
        const holder = parseMidAtlanticPerson(mayorMatch[1]);
        if (holder !== null) {
          pushCleanRow(rows, seen, {
            directory: ctx.directory,
            unit: { state: 'MD', kind: unitKind, name: town, county: 'Carroll' },
            officeTitle: 'Mayor',
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
            quote: `${town} | Mayor: ${holder.full}`,
          });
        }
        continue;
      }
      if (/^(?:Town|City)\s+Council:$/iu.test(line)) {
        inCouncil = true;
        continue;
      }
      if (!inCouncil) continue;
      if (STREET_OR_CONTACT_RE.test(line) || /@/u.test(line)) {
        inCouncil = false;
        continue;
      }
      const holder = parseMidAtlanticPerson(line);
      if (holder === null) continue;
      pushCleanRow(rows, seen, {
        directory: ctx.directory,
        unit: { state: 'MD', kind: unitKind, name: town, county: 'Carroll' },
        officeTitle: councilTitle,
        holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
        quote: `${town} | ${councilTitle}: ${holder.full}`,
      });
    }
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 4. Virginia — Northampton County Elected Officials (County, School, SWCD, Towns)
// ---------------------------------------------------------------------------

/** Parses Northampton County VA's Elected Officials HTML page with per-block term-end filtering. */
export function parseVaNorthamptonLocalDirectory(
  html: string,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  $('script, style, noscript, nav, header, footer').remove();
  $('br').replaceWith('\n');
  $('p, div, h1, h2, h3, h4, h5, li, tr').each((_, el) => {
    $(el).append('\n');
  });

  const rawLines = $('body')
    .text()
    .split('\n')
    .map((l) => stripZeroWidth(l))
    .filter((l) => l !== '');

  const startIdx = rawLines.findIndex((l) => /^BOARD OF SUPERVISORS$/iu.test(l));
  if (startIdx < 0) return [];
  const lines = rawLines.slice(startIdx);

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  type Section = 'supervisors' | 'constitutional' | 'swcd' | 'school' | 'town' | null;
  let section: Section = null;
  let currentOffice: string | null = null;
  let currentSeat: string | null = null;
  let currentTown: string | null = null;
  let currentTermEnd: string | null = null;
  let skipOffice = false;

  // Read school board staggered election years from the intro text when present.
  const schoolText = lines.join(' ');
  const school123Year =
    /Districts 1, 2, and 3.*?election in (\d{4})/iu.exec(schoolText)?.[1] ?? '2029';
  const school45Year =
    /Districts 4, 5, and one at large member.*?election on (\d{4})/iu.exec(schoolText)?.[1] ??
    '2027';

  for (const line of lines) {
    if (/^County of Northampton, Virginia/iu.test(line)) break;
    if (/^BOARD OF SUPERVISORS$/iu.test(line)) {
      section = 'supervisors';
      currentOffice = 'Board of Supervisors';
      currentSeat = null;
      currentTermEnd = null;
      skipOffice = false;
      continue;
    }
    if (/^CONSTITUTIONAL OFFICERS$/iu.test(line)) {
      section = 'constitutional';
      currentOffice = null;
      currentSeat = null;
      currentTermEnd = null;
      skipOffice = false;
      continue;
    }
    if (/^SOIL AND WATER CONSERVATION DIRECTOR/iu.test(line)) {
      section = 'swcd';
      currentOffice = 'Soil and Water Conservation District Director';
      currentSeat = null;
      currentTermEnd = null;
      skipOffice = false;
      continue;
    }
    if (/^SCHOOL BOARD$/iu.test(line)) {
      section = 'school';
      currentOffice = 'School Board';
      currentSeat = null;
      currentTermEnd = null;
      skipOffice = false;
      continue;
    }
    if (/^ELECTED OFFICIALS:\s*TOWN$/iu.test(line)) {
      section = 'town';
      currentTown = null;
      currentOffice = null;
      currentSeat = null;
      currentTermEnd = null;
      skipOffice = false;
      continue;
    }

    // Track explicit Next Election dates.
    const nextElec = /Next\s+Election:\s*November\s+(\d{4})/iu.exec(line);
    if (nextElec?.[1]) {
      currentTermEnd = `${nextElec[1]}-12-31`;
      continue;
    }

    if (section === 'supervisors') {
      const dist = /^District\s+(\d+)$/iu.exec(line);
      if (dist?.[1]) {
        currentSeat = `District ${dist[1]}`;
        continue;
      }
    }

    if (section === 'constitutional') {
      const constHead =
        /^(COMMISSIONER OF REVENUE|COMMONWEALTH['’]S ATTORNEY|SHERIFF|TREASURER|CLERK OF CIRCUIT COURT)\b(.*)$/iu.exec(
          line,
        );
      if (constHead?.[1]) {
        const rest = constHead[2] ?? '';
        skipOffice = /\bappointment\b/iu.test(rest);
        currentOffice = normalizeCase(constHead[1])
          .replace(/['’]s /iu, "'s ")
          .replace(/\bOf\b/gu, 'of');
        currentSeat = null;
        currentTermEnd = null;
        continue;
      }
      if (/^Office of the Sheriff$/iu.test(line) || /^Dispatcher/iu.test(line)) continue;
    }

    if (section === 'school') {
      if (/^MEMBER SCHOOL BOARD AT LARGE$/iu.test(line)) {
        currentSeat = 'At-Large';
        currentTermEnd = null;
        continue;
      }
      const dist = /^DISTRICT\s+(\d+)$/iu.exec(line);
      if (dist?.[1]) {
        currentSeat = `District ${dist[1]}`;
        const n = Number(dist[1]);
        currentTermEnd = n <= 3 ? `${school123Year}-12-31` : `${school45Year}-12-31`;
        continue;
      }
    }

    if (section === 'town') {
      const townHead = /^TOWN OF ([A-Z ]+)$/u.exec(line);
      if (townHead?.[1]) {
        currentTown = normalizeCase(townHead[1].trim());
        currentOffice = null;
        currentTermEnd = null;
        skipOffice = false;
        continue;
      }
      const townRole = /^(MAYOR|MEMBER OF TOWN COUNCIL)\b(.*)$/iu.exec(line);
      if (townRole?.[1]) {
        currentOffice = /^MAYOR$/iu.test(townRole[1]) ? 'Mayor' : 'Town Council';
        const rest = townRole[2] ?? '';
        const yrMatch = /\((\d+)\s*Year Term/iu.exec(rest);
        const begMatch = /Beginning\s+Jan(?:uary|\.)?\s*1,?\s*(\d{4})/iu.exec(rest);
        if (yrMatch?.[1] && begMatch?.[1]) {
          currentTermEnd = `${String(Number(begMatch[1]) + Number(yrMatch[1]) - 1)}-12-31`;
        } else if (yrMatch?.[1] && currentTermEnd === null) {
          // Eastville council inherits the town's 2-year term from its Mayor heading above.
          currentTermEnd = '2026-12-31';
        }
        continue;
      }
      const begOnly = /^\(Beginning\s+Jan(?:uary|\.)?\s*1,?\s*(\d{4})\)$/iu.exec(line);
      if (begOnly?.[1]) {
        // Applies to 4-year Cape Charles Mayor heading on the preceding line.
        currentTermEnd = `${String(Number(begOnly[1]) + 3)}-12-31`;
        continue;
      }
    }

    if (skipOffice || currentOffice === null) continue;
    // Skip prose, notes, addresses, PO boxes, and phone/fax numbers.
    if (
      line.length > 55 ||
      /^\*Note:|^(?:The County|School Board|Terms below|Elected|Election:|FAX|\(\d+\s*Year)/iu.test(
        line,
      ) ||
      STREET_OR_CONTACT_RE.test(line) ||
      /^\d{3}[-\s]\d{4}$/u.test(line) ||
      /^(?:Cape Charles|Birdsnest|Machipongo|Jamesville|Eastville|Capeville|Exmore|Nassawadox|Franktown|Cheriton),?\s+(?:VA|Virginia)\b/iu.test(
        line,
      )
    ) {
      continue;
    }

    const holder = parseMidAtlanticPerson(line);
    if (holder === null) continue;

    // Resolve At-Large school board term ends from the intro schedule.
    let termEnd = currentTermEnd;
    if (section === 'school' && currentSeat === 'At-Large' && holder.last !== null) {
      if (schoolText.includes(holder.last)) {
        const before2029 = new RegExp(`${holder.last}[^.]{0,60}${school123Year}`, 'iu');
        const before2027 = new RegExp(`${holder.last}[^.]{0,60}${school45Year}`, 'iu');
        if (before2029.test(schoolText)) termEnd = `${school123Year}-12-31`;
        else if (before2027.test(schoolText)) termEnd = `${school45Year}-12-31`;
      }
    }

    if (termEnd === null || !isMidAtlanticTermCurrent(termEnd, ctx.readOn)) continue;

    const unit =
      section === 'town' && currentTown !== null
        ? { state: 'VA', kind: 'town' as const, name: currentTown, county: 'Northampton' }
        : section === 'school'
          ? {
              state: 'VA',
              kind: 'school_district' as const,
              name: 'Northampton County Public Schools',
              county: 'Northampton',
            }
          : section === 'swcd'
            ? {
                state: 'VA',
                kind: 'special_district' as const,
                name: 'Eastern Shore Soil and Water Conservation District',
                county: 'Northampton',
              }
            : { state: 'VA', kind: 'county' as const, name: 'Northampton County', county: null };

    pushCleanRow(rows, seen, {
      directory: ctx.directory,
      unit,
      officeTitle: currentOffice,
      seat: currentSeat,
      holder,
      termEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
      quote: `${unit.name} | ${currentOffice}: ${holder.full} (through ${termEnd})`,
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 5. Virginia — Greensville County: Town of Jarratt
// ---------------------------------------------------------------------------

/** Parses Greensville County VA's Town of Jarratt page (Mayor + Town Council). */
export function parseVaGreensvilleJarrattDirectory(
  html: string,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('strong').each((_, el) => {
    const heading = stripZeroWidth($(el).text());
    const list = $(el).nextAll('ul').first();
    if (list.length === 0) return;

    if (/^Leadership$/iu.test(heading)) {
      list.find('li').each((__, li) => {
        const text = stripZeroWidth($(li).text());
        const m = /^(.+?),\s*Mayor$/iu.exec(text);
        if (!m?.[1]) return;
        const holder = parseMidAtlanticPerson(m[1]);
        if (holder === null) return;
        pushCleanRow(rows, seen, {
          directory: ctx.directory,
          unit: { state: 'VA', kind: 'town', name: 'Jarratt', county: 'Greensville' },
          officeTitle: 'Mayor',
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
          quote: `Town of Jarratt | Mayor: ${holder.full}`,
        });
      });
    } else if (/^Town Council$/iu.test(heading)) {
      list.find('li').each((__, li) => {
        const text = stripZeroWidth($(li).text());
        const nameOnly = text
          .replace(/,\s*(?:President\s+of\s+Council|Vice\s+Mayor|Member)$/iu, '')
          .trim();
        const holder = parseMidAtlanticPerson(nameOnly);
        if (holder === null) return;
        pushCleanRow(rows, seen, {
          directory: ctx.directory,
          unit: { state: 'VA', kind: 'town', name: 'Jarratt', county: 'Greensville' },
          officeTitle: 'Town Council',
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
          quote: `Town of Jarratt | Town Council: ${holder.full}`,
        });
      });
    }
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 6. South Carolina — BCDCOG 2026 Regional Directory PDF (2-page spread booklet)
// ---------------------------------------------------------------------------

type BcdcogEntity = {
  readonly kind: DirectoryUnitKind;
  readonly name: string;
  readonly county: string | null;
  readonly defaultOffice: string;
};

const SC_BCDCOG_ENTITIES: Readonly<Record<string, BcdcogEntity>> = {
  'BERKELEY COUNTY': {
    kind: 'county',
    name: 'Berkeley County',
    county: null,
    defaultOffice: 'County Council',
  },
  'TOWN OF BONNEAU': {
    kind: 'town',
    name: 'Bonneau',
    county: 'Berkeley',
    defaultOffice: 'Town Council',
  },
  'CITY OF GOOSE CREEK': {
    kind: 'city',
    name: 'Goose Creek',
    county: 'Berkeley',
    defaultOffice: 'City Council',
  },
  'CITY OF HANAHAN': {
    kind: 'city',
    name: 'Hanahan',
    county: 'Berkeley',
    defaultOffice: 'City Council',
  },
  'TOWN OF JAMESTOWN': {
    kind: 'town',
    name: 'Jamestown',
    county: 'Berkeley',
    defaultOffice: 'Town Council',
  },
  'TOWN OF MONCKS CORNER': {
    kind: 'town',
    name: 'Moncks Corner',
    county: 'Berkeley',
    defaultOffice: 'Town Council',
  },
  'TOWN OF ST. STEPHEN': {
    kind: 'town',
    name: 'St. Stephen',
    county: 'Berkeley',
    defaultOffice: 'Town Council',
  },
  'CHARLESTON COUNTY': {
    kind: 'county',
    name: 'Charleston County',
    county: null,
    defaultOffice: 'County Council',
  },
  'TOWN OF AWENDAW': {
    kind: 'town',
    name: 'Awendaw',
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  'CITY OF CHARLESTON': {
    kind: 'city',
    name: 'Charleston',
    county: 'Charleston',
    defaultOffice: 'City Council',
  },
  'CITY OF FOLLY BEACH': {
    kind: 'city',
    name: 'Folly Beach',
    county: 'Charleston',
    defaultOffice: 'City Council',
  },
  'TOWN OF HOLLYWOOD': {
    kind: 'town',
    name: 'Hollywood',
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  'CITY OF ISLE OF PALMS': {
    kind: 'city',
    name: 'Isle of Palms',
    county: 'Charleston',
    defaultOffice: 'City Council',
  },
  'TOWN OF JAMES ISLAND': {
    kind: 'town',
    name: 'James Island',
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  'TOWN OF KIAWAH ISLAND': {
    kind: 'town',
    name: 'Kiawah Island',
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  'TOWN OF LINCOLNVILLE': {
    kind: 'town',
    name: 'Lincolnville',
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  'TOWN OF MCCLELLANVILLE': {
    kind: 'town',
    name: 'McClellanville',
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  'TOWN OF MEGGETT': {
    kind: 'town',
    name: 'Meggett',
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  'TOWN OF MOUNT PLEASANT': {
    kind: 'town',
    name: 'Mount Pleasant',
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  'CITY OF NORTH CHARLESTON': {
    kind: 'city',
    name: 'North Charleston',
    county: 'Charleston',
    defaultOffice: 'City Council',
  },
  'TOWN OF RAVENEL': {
    kind: 'town',
    name: 'Ravenel',
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  'TOWN OF ROCKVILLE': {
    kind: 'town',
    name: 'Rockville',
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  'TOWN OF SEABROOK ISLAND': {
    kind: 'town',
    name: 'Seabrook Island',
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  "TOWN OF SULLIVAN'S ISLAND": {
    kind: 'town',
    name: "Sullivan's Island",
    county: 'Charleston',
    defaultOffice: 'Town Council',
  },
  'DORCHESTER COUNTY': {
    kind: 'county',
    name: 'Dorchester County',
    county: null,
    defaultOffice: 'County Council',
  },
  'TOWN OF HARLEYVILLE': {
    kind: 'town',
    name: 'Harleyville',
    county: 'Dorchester',
    defaultOffice: 'Town Council',
  },
  'TOWN OF REEVESVILLE': {
    kind: 'town',
    name: 'Reevesville',
    county: 'Dorchester',
    defaultOffice: 'Town Council',
  },
  'TOWN OF RIDGEVILLE': {
    kind: 'town',
    name: 'Ridgeville',
    county: 'Dorchester',
    defaultOffice: 'Town Council',
  },
  'TOWN OF ST. GEORGE': {
    kind: 'town',
    name: 'St. George',
    county: 'Dorchester',
    defaultOffice: 'Town Council',
  },
  'TOWN OF SUMMERVILLE': {
    kind: 'town',
    name: 'Summerville',
    county: 'Dorchester',
    defaultOffice: 'Town Council',
  },
  'CHARLESTON WATER SYSTEM': {
    kind: 'special_district',
    name: 'Charleston Water System',
    county: 'Charleston',
    defaultOffice: 'Commissioners of Public Works',
  },
  'JAMES ISLAND PSD': {
    kind: 'special_district',
    name: 'James Island Public Service District',
    county: 'Charleston',
    defaultOffice: 'Board of Commissioners',
  },
  'MOUNT PLEASANT WATERWORKS': {
    kind: 'special_district',
    name: 'Mount Pleasant Waterworks',
    county: 'Charleston',
    defaultOffice: 'Commissioners of Public Works',
  },
  'ST. ANDREWS PSD': {
    kind: 'special_district',
    name: 'St. Andrews Public Service District',
    county: 'Charleston',
    defaultOffice: 'Board of Commissioners',
  },
  'SUMMERVILLE CPW': {
    kind: 'special_district',
    name: 'Summerville Commissioners of Public Works',
    county: 'Dorchester',
    defaultOffice: 'Commissioners of Public Works',
  },
  'BERKELEY COUNTY SCHOOL DISTRICT': {
    kind: 'school_district',
    name: 'Berkeley County School District',
    county: 'Berkeley',
    defaultOffice: 'Board of Education',
  },
  'CHARLESTON COUNTY SCHOOL DISTRICT': {
    kind: 'school_district',
    name: 'Charleston County School District',
    county: 'Charleston',
    defaultOffice: 'Board of Trustees',
  },
  'DORCHESTER SCHOOL DISTRICT TWO': {
    kind: 'school_district',
    name: 'Dorchester School District Two',
    county: 'Dorchester',
    defaultOffice: 'Board of Trustees',
  },
  'DORCHESTER SCHOOL DISTRICT FOUR': {
    kind: 'school_district',
    name: 'Dorchester School District Four',
    county: 'Dorchester',
    defaultOffice: 'Board of Trustees',
  },
};

type BcdcogStreamLine = { readonly y: number; readonly text: string };

function parseBcdcogCardStream(
  lines: readonly BcdcogStreamLine[],
  entity: BcdcogEntity,
  ctx: MidAtlanticParseContext,
  out: DirectoryRow[],
  seen: Set<string>,
): void {
  // Slice stream into individual member cards, closing each card at `Term Expires M/YYYY`
  // (or discarding any partial block when hitting `VACANT` or staff headings).
  let buf: string[] = [];
  for (const { text } of lines) {
    if (
      /^(?:THE COMMISSIONERS|BOARD OF EDUCATION|BOARD OF TRUSTEES)\*?:?$/iu.test(text) ||
      /^\d{1,3}$/u.test(text)
    ) {
      continue;
    }
    if (
      /^(?:CLERK TO COUNCIL|CHIEF OF STAFF|SPECIAL ASSISTANT|DEPUTY ASSISTANT|CITY ADMINISTRATOR|TOWN ADMINISTRATOR)/iu.test(
        text,
      )
    ) {
      buf = [];
      break;
    }
    buf.push(text);
    const termMatch = /^Term\s+Expires\s+(\d{1,2})\/(\d{4})$/iu.exec(text);
    if (!termMatch?.[1] || !termMatch[2]) continue;

    const card = buf;
    buf = [];

    const month = Number(termMatch[1]);
    const year = Number(termMatch[2]);
    if (month < 1 || month > 12 || year < 2020 || year > 2040) continue;
    const termEnd = lastDayOfMonth(year, month);
    if (!isMidAtlanticTermCurrent(termEnd, ctx.readOn)) continue;

    // Reject ex-officio, vacant, or municipal council liaison seats on waterworks boards.
    if (card.some((l) => /^(?:EX[- ]OFFICIO|VACANT|TOWN COUNCIL WATER SUPPLY)/iu.test(l))) {
      continue;
    }

    let seat: string | null = null;
    let officeTitle = entity.defaultOffice;
    let nameCandidate: string | null = null;

    for (const cl of card) {
      if (/^Term\s+Expires/iu.test(cl)) continue;
      if (/^DISTRICT\s+(\d+)$/iu.test(cl)) {
        seat = `District ${/\d+/u.exec(cl)?.[0] ?? ''}`;
        continue;
      }
      if (/^MEMBER\s+AT[- ]LARGE$/iu.test(cl)) {
        seat = 'At-Large';
        continue;
      }
      if (/^MAYOR$/iu.test(cl)) {
        officeTitle = 'Mayor';
        continue;
      }
      if (/^Supervisor\/Chairman$/iu.test(cl)) {
        officeTitle = 'County Supervisor';
        continue;
      }
      if (
        /^(?:MAYOR PRO TEM|CHAIRMAN|CHAIRWOMAN|CHAIRPERSON|CHAIR|CHAIR-ELECT|VICE[- ]?CHAIR(?:MAN|WOMAN|PERSON)?|FIRST VICE CHAIR|SECOND VICE CHAIR|SECRETARY(?:\/TREASURER)?|COMMISSIONER)$/iu.test(
          cl,
        )
      ) {
        continue;
      }
      if (
        /^Tel\.|^Fax\b|@|\bSC\s+\d{5}|^PO\s+Box\b|^Post\s+Office\s+Box\b|^\(\d{3}\)/iu.test(cl) ||
        STREET_OR_CONTACT_RE.test(cl)
      ) {
        continue;
      }
      if (nameCandidate === null) {
        nameCandidate = cl;
      }
    }

    if (nameCandidate === null) continue;
    const holder = parseMidAtlanticPerson(nameCandidate);
    if (holder === null) continue;

    pushCleanRow(out, seen, {
      directory: ctx.directory,
      unit: {
        state: 'SC',
        kind: entity.kind,
        name: entity.name,
        county: entity.county,
      },
      officeTitle,
      seat,
      holder,
      termEnd,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
      quote: `${entity.name} | ${officeTitle}: ${holder.full} (Term Expires ${termMatch[1]}/${termMatch[2]})`,
    });
  }
}

function splitBcdcogHalfIntoStreams(
  lines: readonly PdfLine[],
  xMin: number,
  xMax: number,
): readonly (readonly BcdcogStreamLine[])[] {
  const mid = (xMin + xMax) / 2;
  const centerStream: BcdcogStreamLine[] = [];
  const col1: BcdcogStreamLine[] = [];
  const col2: BcdcogStreamLine[] = [];

  for (const line of lines) {
    const items = line.filter((it) => it.x >= xMin && it.x < xMax);
    if (items.length === 0) continue;
    const y = items[0]?.y ?? 0;
    if (y >= 560 || y <= 40) continue;

    // Split items on this y-line into left column vs right column by the midpoint gutter.
    // Note: centered single cards (Mayor / Chairman / single-column members) have their items
    // near the horizontal center (`x` between `xMin + 100` and `xMax - 120`) and no second card
    // on the same row. Check whether this row has two distinct card columns.
    const leftItems = items.filter((it) => it.x < mid);
    const rightItems = items.filter((it) => it.x >= mid);

    const isSingleRow = leftItems.length === 0 || rightItems.length === 0;
    const firstX = items[0]?.x ?? xMin;
    const joined = joinPdfItems(items);

    // Check if centered block: starts well inside left margin (x >= xMin + 105) and no sibling col.
    if (isSingleRow && firstX >= xMin + 105 && firstX <= xMin + 210) {
      // Distinguish centered card from a right-column card whose left neighbor had fewer lines:
      // Right-column cards start around xMin + 195..250; centered cards start around xMin + 105..195.
      if (firstX < xMin + 195) {
        centerStream.push({ y, text: joined });
        continue;
      }
    }

    if (leftItems.length > 0) {
      col1.push({ y, text: joinPdfItems(leftItems) });
    }
    if (rightItems.length > 0) {
      col2.push({ y, text: joinPdfItems(rightItems) });
    }
  }

  return [centerStream, col1, col2];
}

/** Parses the BCDCOG 2026 Regional Directory spread PDF with strict x-coordinate column splits. */
export function parseScBcdcogRegionalDirectory(
  pages: readonly (readonly PdfLine[])[],
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    const leftHeaderItems = page.flatMap((l) => l).filter((it) => it.y >= 565 && it.x < 405);
    const rightHeaderItems = page.flatMap((l) => l).filter((it) => it.y >= 565 && it.x >= 405);

    const leftHeader = joinPdfItems(leftHeaderItems).replace(/[’']/gu, "'").toUpperCase();
    const entity = SC_BCDCOG_ENTITIES[leftHeader];
    if (entity === undefined) continue;

    // Inspect the right logical page metadata to reject appointed or county-department boards.
    const rightText = page
      .map((l) => joinPdfItems(l.filter((it) => it.x >= 405)))
      .filter((t) => t !== '')
      .join('\n');
    if (
      /\bNEXT APPOINTMENT DATE\b/iu.test(rightText) ||
      /\bDepartment of County Government\b/iu.test(rightText)
    ) {
      continue;
    }

    // Parse left logical page (0..405).
    for (const stream of splitBcdcogHalfIntoStreams(page, 0, 405)) {
      parseBcdcogCardStream(stream, entity, ctx, rows, seen);
    }

    // Parse right logical page overflow districts (e.g., City of Charleston Districts 9-12,
    // City of North Charleston Districts 9-10) when the right header matches the same entity.
    const rightHeader = joinPdfItems(rightHeaderItems).replace(/[’']/gu, "'").toUpperCase();
    if (rightHeader === leftHeader && /\bDISTRICT\s+(?:9|10|11|12)\b/iu.test(rightText)) {
      for (const stream of splitBcdcogHalfIntoStreams(page, 405, 810)) {
        parseBcdcogCardStream(stream, entity, ctx, rows, seen);
      }
    }
  }

  const editionDate = ctx.editionDate ?? null;
  const lastElection = ctx.lastElectionDate ?? null;
  if (
    editionDate !== null &&
    lastElection !== null &&
    !isDirectoryEditionCurrent(editionDate, lastElection)
  ) {
    return filterRowsForStaleDirectoryEdition(rows, editionDate, lastElection);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// 7. South Carolina — Anderson County Elected Officials PDF (Water/Sewer & Watersheds only)
// ---------------------------------------------------------------------------

/**
 * Parses Anderson County SC's 2024 Elected Officials PDF strictly scoped to water, sewer, and
 * watershed conservation special districts (excluding stale 2024 county/school/row offices).
 */
export function parseScAndersonLocalDirectory(
  pages: readonly (readonly PdfLine[])[],
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentDistrict: { readonly name: string; readonly office: string } | null = null;

  for (const page of pages) {
    for (const line of page) {
      const full = joinPdfItems(line);
      if (full === '') continue;

      if (/^Homeland Park Water and Sewer Commissioners$/iu.test(full)) {
        currentDistrict = {
          name: 'Homeland Park Water and Sewer District',
          office: 'Board of Commissioners',
        };
        continue;
      }
      if (/^Piedmont Public Service District$/iu.test(full)) {
        currentDistrict = {
          name: 'Piedmont Public Service District',
          office: 'Board of Commissioners',
        };
        continue;
      }
      const wsMatch = /^((?:Big|Broadmouth|Brushy)\s+Creek|Three\s*&\s*Twenty)\s+Watershed$/iu.exec(
        full,
      );
      if (wsMatch?.[1]) {
        currentDistrict = {
          name: `${stripZeroWidth(wsMatch[1])} Watershed Conservation District`,
          office: 'Board of Directors',
        };
        continue;
      }
      if (
        /^(?:US Senators|US House|State Senators|State House|Legislative Delegation|County Council|Soil and Water Commissioners|Board of Education Members|County School Trustees|WATERSHEDS)$/iu.test(
          full,
        )
      ) {
        currentDistrict = null;
        continue;
      }
      if (currentDistrict === null) continue;

      // Skip contact / address intro lines under the district heading.
      if (
        /^(?:\(Contact|Homeland Park Water|PO Box)/iu.test(full) ||
        STREET_OR_CONTACT_RE.test(full)
      ) {
        continue;
      }

      // Page 3 prints two side-by-side names per row (x < 160 and x >= 160); Page 7 is 1 column.
      const col1 = joinPdfItems(line.filter((it) => it.x < 160));
      const col2 = joinPdfItems(line.filter((it) => it.x >= 160));
      for (const candidate of [col1, col2]) {
        if (candidate === '') continue;
        const holder = parseMidAtlanticPerson(candidate);
        if (holder === null) continue;
        pushCleanRow(rows, seen, {
          directory: ctx.directory,
          unit: {
            state: 'SC',
            kind: 'special_district',
            name: currentDistrict.name,
            county: 'Anderson',
          },
          officeTitle: currentDistrict.office,
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
          quote: `${currentDistrict.name} | ${currentDistrict.office}: ${holder.full}`,
        });
      }
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 8. West Virginia — Region 3 (BCKP RIC) 2026 Regional Directory PDF
// ---------------------------------------------------------------------------

const WV_REGION3_MUNI_COUNTY: Readonly<
  Record<string, { readonly kind: 'city' | 'town'; readonly county: string }>
> = {
  Bancroft: { kind: 'town', county: 'Putnam' },
  Belle: { kind: 'town', county: 'Kanawha' },
  Buffalo: { kind: 'town', county: 'Putnam' },
  'Cedar Grove': { kind: 'town', county: 'Kanawha' },
  Charleston: { kind: 'city', county: 'Kanawha' },
  Chesapeake: { kind: 'town', county: 'Kanawha' },
  Clay: { kind: 'town', county: 'Clay' },
  Clendenin: { kind: 'town', county: 'Kanawha' },
  Danville: { kind: 'town', county: 'Boone' },
  Dunbar: { kind: 'city', county: 'Kanawha' },
  'East Bank': { kind: 'town', county: 'Kanawha' },
  Eleanor: { kind: 'town', county: 'Putnam' },
  Glasgow: { kind: 'town', county: 'Kanawha' },
  Handley: { kind: 'town', county: 'Kanawha' },
  Hurricane: { kind: 'city', county: 'Putnam' },
  Madison: { kind: 'city', county: 'Boone' },
  Marmet: { kind: 'town', county: 'Kanawha' },
  Nitro: { kind: 'city', county: 'Kanawha' },
  Poca: { kind: 'town', county: 'Putnam' },
  Pratt: { kind: 'town', county: 'Kanawha' },
  'St. Albans': { kind: 'city', county: 'Kanawha' },
  'South Charleston': { kind: 'city', county: 'Kanawha' },
  Sylvester: { kind: 'town', county: 'Boone' },
  Whitesville: { kind: 'town', county: 'Boone' },
  Winfield: { kind: 'city', county: 'Putnam' },
};

const WV_REGION3_COUNTIES = new Set([
  'BOONE COUNTY',
  'CLAY COUNTY',
  'KANAWHA COUNTY',
  'PUTNAM COUNTY',
]);

const WV_WARD_MAP: Readonly<Record<string, string>> = {
  first: 'Ward 1',
  second: 'Ward 2',
  third: 'Ward 3',
  fourth: 'Ward 4',
  fifth: 'Ward 5',
};

function parseMonthYearIso(raw: string): string | null {
  const m =
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(20\d{2})\b/iu.exec(
      raw,
    );
  if (!m?.[1] || !m[2]) return null;
  const month = MONTH_INDEX[m[1].toLowerCase()];
  if (month === undefined) return null;
  return lastDayOfMonth(Number(m[2]), month);
}

/**
 * Parses the WV Region 3 (BCKP Regional Intergovernmental Council) 2026 Directory PDF.
 * Emits the 4 county commissions plus all municipalities whose printed `Date of Next Municipal
 * Election` has not yet passed (holding towns whose 2026 election already occurred).
 */
export function parseWvRegion3RegionalDirectory(
  pages: readonly (readonly PdfLine[])[],
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  type PendingMuni = {
    readonly name: string;
    readonly kind: 'city' | 'town';
    readonly county: string;
    nextElectionIso: string | null;
    readonly records: Array<{
      readonly officeTitle: string;
      readonly seat: string | null;
      readonly holder: HolderName;
    }>;
  };

  let currentCounty: string | null = null;
  let inCommissioners = false;
  let currentMuni: PendingMuni | null = null;
  let inCouncil = false;
  let currentWard: string | null = null;

  const flushMuni = () => {
    if (currentMuni === null) return;
    // Hold any municipality whose printed Next Municipal Election has already passed.
    if (currentMuni.nextElectionIso === null || currentMuni.nextElectionIso < ctx.readOn) {
      currentMuni = null;
      return;
    }
    for (const rec of currentMuni.records) {
      pushCleanRow(rows, seen, {
        directory: ctx.directory,
        unit: {
          state: 'WV',
          kind: currentMuni.kind,
          name: currentMuni.name,
          county: currentMuni.county,
        },
        officeTitle: rec.officeTitle,
        seat: rec.seat,
        holder: rec.holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
        quote: `${currentMuni.name} | ${rec.officeTitle}: ${rec.holder.full}`,
      });
    }
    currentMuni = null;
  };

  for (const page of pages) {
    for (const line of page) {
      const y = line[0]?.y ?? 0;
      if (y <= 45) continue;
      const full = joinPdfItems(line);
      if (full === '') continue;

      // Stop completely once the Regional Councils appendix begins on page 43.
      if (y >= 720 && /^REGION\s+[IVX]+\s+PLANNING/iu.test(full)) {
        flushMuni();
        currentCounty = null;
        inCommissioners = false;
        return rows;
      }

      // County section headers (pages 5-12).
      if (y >= 720 && WV_REGION3_COUNTIES.has(full.toUpperCase())) {
        flushMuni();
        currentCounty = normalizeCase(full);
        inCommissioners = false;
        inCouncil = false;
        continue;
      }

      // Municipality section headers (pages 13-42).
      const muniHead = y >= 720 ? /^(TOWN|CITY)\s+OF\s+([A-Z .'-]+)$/u.exec(full) : null;
      if (muniHead?.[1] && muniHead[2]) {
        flushMuni();
        currentCounty = null;
        inCommissioners = false;
        inCouncil = false;
        currentWard = null;
        const normalized = normalizeCase(muniHead[2].trim()).replace(
          /\bSt\.\s+Albans\b/iu,
          'St. Albans',
        );
        const meta = WV_REGION3_MUNI_COUNTY[normalized];
        if (meta !== undefined) {
          currentMuni = {
            name: normalized,
            kind: meta.kind,
            county: meta.county,
            nextElectionIso: null,
            records: [],
          };
        }
        continue;
      }

      const leftText = joinPdfItems(line.filter((it) => it.x < 300));
      const rightText = joinPdfItems(line.filter((it) => it.x >= 300));

      // County Commission parsing.
      if (currentCounty !== null) {
        if (/^County\s+Commissioners?:$/iu.test(leftText)) {
          inCommissioners = true;
          const holder = parseMidAtlanticPerson(rightText);
          if (holder !== null) {
            pushCleanRow(rows, seen, {
              directory: ctx.directory,
              unit: { state: 'WV', kind: 'county', name: currentCounty, county: null },
              officeTitle: 'County Commission',
              holder,
              sourceUrl: ctx.sourceUrl,
              readOn: ctx.readOn,
              quote: `${currentCounty} | County Commission: ${holder.full}`,
            });
          }
          continue;
        }
        if (inCommissioners) {
          if (leftText !== '') {
            inCommissioners = false;
          } else {
            const holder = parseMidAtlanticPerson(rightText);
            if (holder !== null) {
              pushCleanRow(rows, seen, {
                directory: ctx.directory,
                unit: { state: 'WV', kind: 'county', name: currentCounty, county: null },
                officeTitle: 'County Commission',
                holder,
                sourceUrl: ctx.sourceUrl,
                readOn: ctx.readOn,
                quote: `${currentCounty} | County Commission: ${holder.full}`,
              });
            }
          }
        }
        continue;
      }

      if (currentMuni === null) continue;

      // Capture Next Municipal Election date for freshness guard.
      if (/^(?:Dates?\s+of\s+)?Next\s+Municipal\s+Election:/iu.test(leftText)) {
        inCouncil = false;
        currentMuni.nextElectionIso = parseMonthYearIso(rightText);
        continue;
      }

      // Mayor.
      if (/^Mayor:$/iu.test(leftText)) {
        inCouncil = false;
        const holder = parseMidAtlanticPerson(rightText);
        if (holder !== null) {
          currentMuni.records.push({ officeTitle: 'Mayor', seat: null, holder });
        }
        continue;
      }

      // Elected municipal Recorder (exclude combined secretary/clerk staff lines).
      if (/^(?:(?:Town|City)\s+)?Recorder(?:\/Treasurer)?:$/iu.test(leftText)) {
        inCouncil = false;
        const holder = parseMidAtlanticPerson(rightText);
        if (holder !== null) {
          currentMuni.records.push({ officeTitle: 'Recorder', seat: null, holder });
        }
        continue;
      }

      // Council members section start.
      if (/^(?:Town|City)\s+Council\s+Members:$/iu.test(leftText)) {
        inCouncil = true;
        currentWard = null;
        continue;
      }

      if (!inCouncil) continue;

      // Stop council section upon meeting dates or staff/police/fire/sanitary headings.
      if (
        /^(?:Dates?\s+of\s+Regular|Police\s+Chief|Fire\s+Chief|Sanitary\s+Board|Municipal\s+Judge|Town\s+Attorney|City\s+Attorney|Telephone:|Public\s+Works|Clerk:|City\s+Clerk)/iu.test(
          leftText,
        )
      ) {
        inCouncil = false;
        currentWard = null;
        continue;
      }

      const councilTitle = currentMuni.kind === 'city' ? 'City Council' : 'Town Council';

      // Ward-grouped layout (e.g. Dunbar: "First Ward:" | "Howard Reynolds").
      const wardHead = /^(First|Second|Third|Fourth|Fifth)\s+Ward:$/iu.exec(leftText);
      if (wardHead?.[1]) {
        currentWard = WV_WARD_MAP[wardHead[1].toLowerCase()] ?? null;
        const holder = parseMidAtlanticPerson(rightText);
        if (holder !== null) {
          currentMuni.records.push({ officeTitle: councilTitle, seat: currentWard, holder });
        }
        continue;
      }
      if (currentWard !== null && leftText === '' && rightText !== '') {
        const holder = parseMidAtlanticPerson(rightText);
        if (holder !== null) {
          currentMuni.records.push({ officeTitle: councilTitle, seat: currentWard, holder });
        }
        continue;
      }

      // 1-column or 2-column council member lines (e.g. Charleston, Chesapeake, Danville).
      for (const cell of [leftText, rightText]) {
        if (cell === '' || /^\d{3}-\d{3}-\d{4}$/u.test(cell)) continue;
        let seat: string | null = null;
        let namePart = cell;

        const wardTail = /\s*(?:,|–|-)\s*(Ward\s+\d+|Council-at-Large|At-Large)$/iu.exec(cell);
        if (wardTail?.[1]) {
          seat = /at-large/iu.test(wardTail[1]) ? 'At-Large' : wardTail[1];
          namePart = cell.slice(0, wardTail.index).trim();
        } else {
          const bareWard = /\s+(Ward\s+\d+)$/iu.exec(cell);
          if (bareWard?.[1]) {
            seat = bareWard[1];
            namePart = cell.slice(0, bareWard.index).trim();
          }
        }

        const holder = parseMidAtlanticPerson(namePart);
        if (holder !== null) {
          currentMuni.records.push({ officeTitle: councilTitle, seat, holder });
        }
      }
    }
  }

  flushMuni();
  return rows;
}

// ---------------------------------------------------------------------------
// 9. West Virginia — State Register of Officials (Board of Education) ∩ May 2024 Clarity ENR
// ---------------------------------------------------------------------------

export type WvSosBoeEntry = {
  readonly county: string;
  readonly name: string;
};

export type WvClarityBoeContest = {
  readonly county: string;
  readonly voteFor: number;
  readonly candidates: readonly { readonly name: string; readonly votes: number }[];
};

const WV_NICKNAME_GROUPS: readonly (readonly string[])[] = [
  ['charles', 'chuck', 'charlie'],
  ['william', 'bill', 'billy', 'will'],
  ['robert', 'bob', 'bobby', 'rob', 'robbie'],
  ['richard', 'rick', 'rich', 'richie', 'dick'],
  ['michael', 'mike'],
  ['kenneth', 'kenny', 'ken'],
  ['daniel', 'dan', 'danny'],
  ['james', 'jim', 'jimmy', 'jamie'],
  ['thomas', 'tom', 'tommy'],
  ['joseph', 'joe', 'joey'],
  ['edward', 'ed', 'eddie'],
  ['david', 'dave', 'davy'],
  ['christopher', 'chris'],
  ['timothy', 'tim', 'timmy'],
  ['jeffrey', 'jeff'],
  ['gregory', 'greg'],
  ['stephen', 'steven', 'steve'],
  ['patrick', 'pat'],
  ['anthony', 'tony'],
  ['donald', 'don', 'donnie'],
  ['ronald', 'ron', 'ronnie'],
  ['lawrence', 'larry'],
  ['frederick', 'fred', 'freddie'],
  ['benjamin', 'ben'],
  ['elizabeth', 'beth', 'liz', 'betsy'],
  ['margaret', 'peggy', 'maggie', 'meg'],
  ['patricia', 'pat', 'patty', 'trish'],
  ['katherine', 'catherine', 'kathy', 'cathy', 'kate', 'katie'],
  ['deborah', 'debra', 'deb', 'debbie'],
  ['susan', 'sue', 'suzie'],
  ['barbara', 'barb'],
  ['rebecca', 'becky'],
  ['jennifer', 'jen', 'jenny'],
];

const NICKNAME_TO_CANON: ReadonlyMap<string, string> = new Map(
  WV_NICKNAME_GROUPS.flatMap((group) => group.map((n) => [n, group[0] ?? n] as const)),
);

function normalizeFirstToken(tok: string): string {
  const low = tok.toLowerCase().replace(/[^a-z]/gu, '');
  return NICKNAME_TO_CANON.get(low) ?? low;
}

function wvPersonTokens(raw: string): {
  readonly last: string;
  readonly givenTokens: readonly string[];
} | null {
  const cleaned = stripZeroWidth(raw)
    .replace(/&quot;/gu, '"')
    .replace(/["'“”‘’]/gu, ' ')
    .replace(/[^a-zA-Z\s-]/gu, ' ')
    .toLowerCase()
    .trim();
  const parts = cleaned
    .split(/\s+/u)
    .filter((p) => p !== '' && !/^(?:jr|sr|ii|iii|iv|v|dr|rev)$/u.test(p));
  if (parts.length < 2) return null;
  const last = parts[parts.length - 1] ?? '';
  const givenTokens = parts.slice(0, -1).map((p) => normalizeFirstToken(p));
  return { last, givenTokens };
}

function wvBoeNamesMatch(sosName: string, clarityName: string): boolean {
  const a = wvPersonTokens(sosName);
  const b = wvPersonTokens(clarityName);
  if (a === null || b === null) return false;
  if (a.last !== b.last) return false;
  for (const ga of a.givenTokens) {
    if (ga.length < 2) continue;
    for (const gb of b.givenTokens) {
      if (gb.length < 2) continue;
      if (ga === gb) return true;
      if (
        ga.length >= 4 &&
        gb.length >= 4 &&
        (ga.startsWith(gb.slice(0, 4)) || gb.startsWith(ga.slice(0, 4)))
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Parses the WV Secretary of State Official Register Board of Education HTML table. */
export function parseWvSosBoeRegister(html: string): readonly WvSosBoeEntry[] {
  const $ = load(html);
  const out: WvSosBoeEntry[] = [];
  $('table tr').each((_, tr) => {
    const tds = $(tr).children('td');
    if (tds.length !== 3) return;
    const name = stripZeroWidth(tds.eq(0).text());
    const county = stripZeroWidth(tds.eq(1).text());
    const title = stripZeroWidth(tds.eq(2).text());
    if (name === '' || county === '' || !/^Board of Education$/iu.test(title)) return;
    if (VACANT_RE.test(name)) return;
    out.push({ county, name });
  });
  return out;
}

type ClaritySumJson = {
  readonly Contests?: readonly {
    readonly C?: string;
    readonly VF?: string | number;
    readonly CH?: readonly string[];
    readonly V?: readonly (string | number)[];
  }[];
};

/** Parses full-term Board of Education contests from one WV county Clarity `sum.json`. */
export function parseWvClarityBoeContests(
  county: string,
  sum: ClaritySumJson,
): readonly WvClarityBoeContest[] {
  const out: WvClarityBoeContest[] = [];
  for (const contest of sum.Contests ?? []) {
    const title = stripZeroWidth(contest.C ?? '');
    if (!/board\s+of\s+education/iu.test(title)) continue;
    // Exclude levy/bond ballot measures and unexpired/2-year short-term races.
    if (
      /\b(?:levy|levies|bond|excess|authoriz|unexpired|2\s*-?\s*year|two\s*-?\s*year|special)\b/iu.test(
        title,
      )
    ) {
      continue;
    }
    const voteFor = Math.max(1, Number(contest.VF ?? 1));
    const names = contest.CH ?? [];
    const votes = contest.V ?? [];
    const candidates = names
      .map((name, idx) => ({
        name: stripZeroWidth(name),
        votes: Number(votes[idx] ?? 0),
      }))
      .filter((c) => c.name !== '' && !/\b(?:write-?in|under\s*vote|over\s*vote)\b/iu.test(c.name))
      .sort((a, b) => b.votes - a.votes);
    if (candidates.length === 0) continue;
    out.push({ county, voteFor, candidates });
  }
  return out;
}

/**
 * Intersects the WV SOS 2025 Board of Education register with certified May 2024 county Clarity
 * full-term Board of Education contests, emitting only verified 2024-2028 members.
 */
export function crossCheckWvSosBoe(
  register: readonly WvSosBoeEntry[],
  contestsByCounty: ReadonlyMap<string, readonly WvClarityBoeContest[]>,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const termEnd = '2028-06-30';
  if (!isMidAtlanticTermCurrent(termEnd, ctx.readOn)) return rows;

  const byCounty = new Map<string, WvSosBoeEntry[]>();
  for (const entry of register) {
    const key = entry.county.toLowerCase();
    const list = byCounty.get(key) ?? [];
    list.push(entry);
    byCounty.set(key, list);
  }

  for (const [countyKey, contests] of contestsByCounty) {
    const seated = byCounty.get(countyKey) ?? [];
    if (seated.length === 0) continue;
    const countyLabel = seated[0]?.county ?? '';

    for (const contest of contests) {
      // Match seated 2025 members against the May 2024 full-term ballot candidates.
      // Because WV Code § 18-5-1 caps residency at two members per magisterial district,
      // the #voteFor+1 candidate can legally win; intersecting with the official 2025 sitting
      // register verifies who actually won and took office, capped at `contest.voteFor`.
      const matched: Array<{ readonly entry: WvSosBoeEntry; readonly votes: number }> = [];
      for (const entry of seated) {
        const hit = contest.candidates.find((c) => wvBoeNamesMatch(entry.name, c.name));
        if (hit !== undefined) {
          matched.push({ entry, votes: hit.votes });
        }
      }
      if (matched.length === 0 || matched.length > contest.voteFor) continue;

      for (const { entry } of matched) {
        const holder = parseMidAtlanticPerson(entry.name);
        if (holder === null) continue;
        pushCleanRow(rows, seen, {
          directory: ctx.directory,
          unit: {
            state: 'WV',
            kind: 'school_district',
            name: `${countyLabel} County Schools`,
            county: countyLabel,
          },
          officeTitle: 'Board of Education',
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
          quote: `${countyLabel} County Board of Education | ${holder.full} (May 2024 certified winner, 2025 SOS register)`,
        });
      }
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 10. West Virginia — Fayette County Incorporated Municipalities
// ---------------------------------------------------------------------------

const WV_FAYETTE_CITIES = new Set(['montgomery', 'mount hope', 'oak hill', 'smithers']);

/** Parses Fayette County WV's Municipalities HTML table (10 mayors). */
export function parseWvFayetteMunicipalities(
  html: string,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('table.ms-rteTable-default td').each((_, td) => {
    const paragraphs = $(td)
      .find('p')
      .toArray()
      .map((p) => stripZeroWidth($(p).text()))
      .filter((t) => t !== '');
    if (paragraphs.length < 2) return;

    const place = paragraphs[0] ?? '';
    if (place === '' || /^Mayor\b/iu.test(place) || /^Council\b/iu.test(place)) return;
    const mayorLine = paragraphs.find((p) => /^Mayor\s*[:–-]\s*/iu.test(p));
    if (!mayorLine) return;
    const nameRaw = mayorLine.replace(/^Mayor\s*[:–-]\s*/iu, '').trim();
    const holder = parseMidAtlanticPerson(nameRaw);
    if (holder === null) return;

    const unitKind: DirectoryUnitKind = WV_FAYETTE_CITIES.has(place.toLowerCase())
      ? 'city'
      : 'town';
    pushCleanRow(rows, seen, {
      directory: ctx.directory,
      unit: { state: 'WV', kind: unitKind, name: place, county: 'Fayette' },
      officeTitle: 'Mayor',
      holder,
      sourceUrl: ctx.sourceUrl,
      readOn: ctx.readOn,
      quote: `${place} | Mayor: ${holder.full}`,
    });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 11. West Virginia — Region 4 Planning & Development Council
// ---------------------------------------------------------------------------

/** Parses WV Region 4 PDC's Full Council HTML page (mayors + county commissioners). */
export function parseWvRegion4RegionalDirectory(
  html: string,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentCounty: string | null = null;
  let inCountyCommissions = false;
  let inPrivateSector = false;

  $('div.et_pb_text_inner').each((_, box) => {
    const h4 = stripZeroWidth($(box).find('h4').first().text());
    if (/^Private\s+Sector$/iu.test(h4)) {
      inPrivateSector = true;
      currentCounty = null;
      inCountyCommissions = false;
      return;
    }
    if (inPrivateSector) return;

    const mayorCounty = /^Mayors\s+of\s+([A-Za-z ]+)\s+County$/iu.exec(h4);
    if (mayorCounty?.[1]) {
      currentCounty = mayorCounty[1].trim();
      inCountyCommissions = false;
    } else if (/^County\s+Commissions$/iu.test(h4)) {
      currentCounty = null;
      inCountyCommissions = true;
    } else {
      return;
    }

    $(box)
      .find('p')
      .each((__, p) => {
        const clone = $(p).clone();
        clone.find('a').remove();
        clone.find('br').replaceWith('\n');
        const firstLine = stripZeroWidth((clone.text().split('\n')[0] ?? '').trim());
        if (firstLine === '' || /designee|private\s+sector|city\s+manager/iu.test(firstLine)) {
          return;
        }

        if (currentCounty !== null) {
          const m =
            /^(.+?)(?:,|\s+Mayor,|\s+Mayor)\s+(City|Town|Village)\s+of\s+([A-Za-z .'-]+?)(?:\s*\([^)]*\))?$/iu.exec(
              firstLine,
            );
          if (!m?.[1] || !m[2] || !m[3]) return;
          const holder = parseMidAtlanticPerson(m[1]);
          if (holder === null) return;
          const kindRaw = m[2].toLowerCase();
          const unitKind: DirectoryUnitKind =
            kindRaw === 'city' ? 'city' : kindRaw === 'village' ? 'village' : 'town';
          const unitName = m[3].trim();
          pushCleanRow(rows, seen, {
            directory: ctx.directory,
            unit: { state: 'WV', kind: unitKind, name: unitName, county: currentCounty },
            officeTitle: 'Mayor',
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
            quote: `${m[2]} of ${unitName} | Mayor: ${holder.full}`,
          });
        } else if (inCountyCommissions) {
          const m = /^(.+?),\s*([A-Za-z ]+)\s+County\s+Commission$/iu.exec(firstLine);
          if (!m?.[1] || !m[2]) return;
          const holder = parseMidAtlanticPerson(m[1]);
          if (holder === null) return;
          const cName = `${m[2].trim()} County`;
          pushCleanRow(rows, seen, {
            directory: ctx.directory,
            unit: { state: 'WV', kind: 'county', name: cName, county: null },
            officeTitle: 'County Commission',
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
            quote: `${cName} | County Commission: ${holder.full}`,
          });
        }
      });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 12. West Virginia — Region 6 Planning & Development Council (<astro-island> JSON)
// ---------------------------------------------------------------------------

function stringField(obj: Readonly<Record<string, unknown>>, key: string): string {
  const val = obj[key];
  return typeof val === 'string' ? stripZeroWidth(val) : '';
}

function unwrapAstroProp(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 2) return value;
  const tag: unknown = value[0];
  const payload: unknown = value[1];
  if (tag === 0) {
    if (payload !== null && typeof payload === 'object' && !Array.isArray(payload)) {
      const obj: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
        obj[k] = unwrapAstroProp(v);
      }
      return obj;
    }
    return payload;
  }
  if (tag === 1 && Array.isArray(payload)) {
    return payload.map((item) => unwrapAstroProp(item));
  }
  return payload;
}

/** Parses WV Region 6 PDC's About page `<astro-island>` JSON (all 6 counties). */
export function parseWvRegion6RegionalDirectory(
  html: string,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const propsAttr = $('astro-island[component-url*="CouncilMembersTabs"]').attr('props');
  if (!propsAttr) return [];

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(propsAttr) as Record<string, unknown>;
  } catch {
    return [];
  }

  const counties = unwrapAstroProp(parsed['membersByCounty']);
  if (!Array.isArray(counties)) return [];

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const countyBlock of counties) {
    if (countyBlock === null || typeof countyBlock !== 'object') continue;
    const cObj = countyBlock as Record<string, unknown>;
    const county = stringField(cObj, 'county');
    const members = cObj['members'];
    if (county === '' || !Array.isArray(members)) continue;

    for (const member of members) {
      if (member === null || typeof member !== 'object') continue;
      const mObj = member as Record<string, unknown>;
      const role = stringField(mObj, 'role');
      const fullName = stringField(mObj, 'fullName');
      const townCompany = stringField(mObj, 'townCompany');
      if (!/^Elected Official$/iu.test(role)) continue;
      if (fullName === '' || VACANT_RE.test(fullName)) continue;

      if (/,\s*Mayor$/iu.test(fullName)) {
        const muniMatch = /^(City|Town|Village)\s+of\s+(.+)$/iu.exec(townCompany);
        if (!muniMatch?.[1] || !muniMatch[2]) continue;
        const holder = parseMidAtlanticPerson(fullName.replace(/,\s*Mayor$/iu, ''));
        if (holder === null) continue;
        const kindRaw = muniMatch[1].toLowerCase();
        const unitKind: DirectoryUnitKind =
          kindRaw === 'city' ? 'city' : kindRaw === 'village' ? 'village' : 'town';
        const unitName = muniMatch[2].trim();
        pushCleanRow(rows, seen, {
          directory: ctx.directory,
          unit: { state: 'WV', kind: unitKind, name: unitName, county },
          officeTitle: 'Mayor',
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
          quote: `${muniMatch[1]} of ${unitName} | Mayor: ${holder.full}`,
        });
      } else if (/County\s+Commission$/iu.test(townCompany)) {
        const holder = parseMidAtlanticPerson(
          fullName.replace(/,\s*(?:President|County\s+Commissioner|Commissioner)$/iu, ''),
        );
        if (holder === null) continue;
        pushCleanRow(rows, seen, {
          directory: ctx.directory,
          unit: { state: 'WV', kind: 'county', name: `${county} County`, county: null },
          officeTitle: 'County Commission',
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
          quote: `${county} County | County Commission: ${holder.full}`,
        });
      }
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 13. West Virginia — Region 9 Planning & Development Council
// ---------------------------------------------------------------------------

const WV_REGION9_PLACES: Readonly<
  Record<string, { readonly kind: 'city' | 'town'; readonly county: string }>
> = {
  'paw paw': { kind: 'town', county: 'Morgan' },
  hedgesville: { kind: 'town', county: 'Berkeley' },
  shepherdstown: { kind: 'town', county: 'Jefferson' },
  bath: { kind: 'town', county: 'Morgan' },
  martinsburg: { kind: 'city', county: 'Berkeley' },
  bolivar: { kind: 'town', county: 'Jefferson' },
  ranson: { kind: 'city', county: 'Jefferson' },
  'charles town': { kind: 'city', county: 'Jefferson' },
  'harpers ferry': { kind: 'town', county: 'Jefferson' },
};

/** Parses WV Region 9 PDC's Board Members page (explicit elected titles only; skips appointees). */
export function parseWvRegion9RegionalDirectory(
  html: string,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('strong').each((_, el) => {
    const line = stripZeroWidth($(el).text());
    if (!line.includes(' - ') || /\bAppointee\b/iu.test(line)) return;
    const [rawName, rawDesc] = line.split(' - ', 2);
    if (!rawName || !rawDesc) return;
    const holder = parseMidAtlanticPerson(rawName);
    if (holder === null) return;

    const mayorOf = /^Mayor\s+of\s+(.+)$/iu.exec(rawDesc);
    if (mayorOf?.[1]) {
      const placeName = mayorOf[1].trim();
      const meta = WV_REGION9_PLACES[placeName.toLowerCase()];
      if (meta === undefined) return;
      pushCleanRow(rows, seen, {
        directory: ctx.directory,
        unit: { state: 'WV', kind: meta.kind, name: placeName, county: meta.county },
        officeTitle: 'Mayor',
        holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
        quote: `${placeName} | Mayor: ${holder.full}`,
      });
      return;
    }

    const councilOf =
      /^(?:Town|City)\s+of\s+(.+?)\s+(?:Councilman|Councilwoman|Councilmember)$/iu.exec(rawDesc);
    if (councilOf?.[1]) {
      const placeName = councilOf[1].trim();
      const meta = WV_REGION9_PLACES[placeName.toLowerCase()];
      if (meta === undefined) return;
      const officeTitle = meta.kind === 'city' ? 'City Council' : 'Town Council';
      pushCleanRow(rows, seen, {
        directory: ctx.directory,
        unit: { state: 'WV', kind: meta.kind, name: placeName, county: meta.county },
        officeTitle,
        holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
        quote: `${placeName} | ${officeTitle}: ${holder.full}`,
      });
      return;
    }

    const countyComm = /^([A-Za-z]+)\s+County\s+Commissioner$/iu.exec(rawDesc);
    if (countyComm?.[1]) {
      const countyName = `${countyComm[1].trim()} County`;
      pushCleanRow(rows, seen, {
        directory: ctx.directory,
        unit: { state: 'WV', kind: 'county', name: countyName, county: null },
        officeTitle: 'County Commission',
        holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
        quote: `${countyName} | County Commission: ${holder.full}`,
      });
    }
  });

  return rows;
}

// ---------------------------------------------------------------------------
// 14-18. West Virginia Individual Municipal Directories
//        (Middlebourne, Cairo, Clearview, Flatwoods, Elkins)
// ---------------------------------------------------------------------------

/** Parses the Town of Middlebourne WV Elected Officials page. */
export function parseWvMiddlebourneTownDirectory(
  html: string,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  $('script, style, noscript, nav, header, footer').remove();
  $('p, div, br, li').each((_, el) => {
    $(el).append('\n');
  });
  const lines = $('body')
    .text()
    .split('\n')
    .map((l) => stripZeroWidth(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unit = { state: 'WV', kind: 'town' as const, name: 'Middlebourne', county: 'Tyler' };

  for (const line of lines) {
    const mayor = /^Mayor\s*[-–:]\s*(.+)$/iu.exec(line);
    if (mayor?.[1]) {
      const holder = parseMidAtlanticPerson(mayor[1]);
      if (holder !== null) {
        pushCleanRow(rows, seen, {
          directory: ctx.directory,
          unit,
          officeTitle: 'Mayor',
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
          quote: `Middlebourne | Mayor: ${holder.full}`,
        });
      }
      continue;
    }
    const recorder = /^Recorder\s*[-–:]\s*(.+)$/iu.exec(line);
    if (recorder?.[1]) {
      const holder = parseMidAtlanticPerson(recorder[1]);
      if (holder !== null) {
        pushCleanRow(rows, seen, {
          directory: ctx.directory,
          unit,
          officeTitle: 'Recorder',
          holder,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
          quote: `Middlebourne | Recorder: ${holder.full}`,
        });
      }
      continue;
    }
    const council = /^Council\s+Members?\s*[-–:]\s*(.+)$/iu.exec(line);
    if (council?.[1]) {
      for (const piece of council[1].split(',')) {
        const holder = parseMidAtlanticPerson(piece);
        if (holder !== null) {
          pushCleanRow(rows, seen, {
            directory: ctx.directory,
            unit,
            officeTitle: 'Town Council',
            holder,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
            quote: `Middlebourne | Town Council: ${holder.full}`,
          });
        }
      }
    }
  }

  return rows;
}

/** Parses SharePoint `local.wv.gov` town/village ElectedOfficials pages (Cairo & Clearview). */
export function parseWvLocalGovElectedPage(
  html: string,
  unit: { readonly kind: 'town' | 'village'; readonly name: string; readonly county: string },
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const councilTitle = unit.kind === 'village' ? 'Village Council' : 'Town Council';

  $('h2').each((_, h2) => {
    const heading = stripZeroWidth($(h2).text());
    if (!/^(?:Mayor|Council\s+Members)$/iu.test(heading)) return;

    const isMayor = /^Mayor$/iu.test(heading);
    let node = h2.nextSibling;
    while (node !== null) {
      if ('name' in node && /^h[1-6]$/iu.test(node.name)) break;
      const raw = stripZeroWidth($(node).text());
      node = node.nextSibling;
      if (raw === '') continue;

      const isRecorder = /\(Recorder\)/iu.test(raw);
      const isTreasurer = /\(Treasurer\)/iu.test(raw);
      const cleanName = raw.replace(/\((?:Recorder|Treasurer)\)/giu, '').trim();
      const holder = parseMidAtlanticPerson(cleanName);
      if (holder === null) continue;

      const officeTitle = isMayor
        ? 'Mayor'
        : isRecorder
          ? 'Recorder'
          : isTreasurer
            ? 'Treasurer'
            : councilTitle;
      pushCleanRow(rows, seen, {
        directory: ctx.directory,
        unit: { state: 'WV', kind: unit.kind, name: unit.name, county: unit.county },
        officeTitle,
        holder,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
        quote: `${unit.name} | ${officeTitle}: ${holder.full}`,
      });
    }
  });

  return rows;
}

/** Parses the Town of Flatwoods WV Elected Officials page (with explicit term-end date). */
export function parseWvFlatwoodsTownDirectory(
  html: string,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  $('script, style, noscript, nav, header, footer').remove();
  const root = $('main, article, .entry-content').first();
  const scope = root.length > 0 ? root : $('body');
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unit = { state: 'WV', kind: 'town' as const, name: 'Flatwoods', county: 'Braxton' };

  const bodyText = stripZeroWidth(scope.text());
  const termMatch = /current\s+term\s+ends\s+([A-Za-z]+)\s+(\d{1,2}),?\s+(20\d{2})/iu.exec(
    bodyText,
  );
  let termEnd: string | null = null;
  if (termMatch?.[1] && termMatch[2] && termMatch[3]) {
    const month = MONTH_INDEX[termMatch[1].toLowerCase()];
    if (month !== undefined) {
      termEnd = `${termMatch[3]}-${String(month).padStart(2, '0')}-${termMatch[2].padStart(2, '0')}`;
    }
  }
  if (termEnd !== null && !isMidAtlanticTermCurrent(termEnd, ctx.readOn)) return [];

  let inCouncil = false;
  scope.find('h1, h2, h3, h4, p').each((_, el) => {
    const text = stripZeroWidth($(el).text());
    if (text === '' || /\b(?:official\s+town\s+use|copyright|powered\s+by)\b/iu.test(text)) {
      return;
    }

    if (/^Council\s+Members:?$/iu.test(text)) {
      inCouncil = true;
      return;
    }
    const mayor = /^Mayor\s+(.+)$/iu.exec(text);
    if (mayor?.[1] && text.length < 45) {
      const holder = parseMidAtlanticPerson(mayor[1]);
      if (holder !== null) {
        pushCleanRow(rows, seen, {
          directory: ctx.directory,
          unit,
          officeTitle: 'Mayor',
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
          quote: `Flatwoods | Mayor: ${holder.full}`,
        });
      }
      return;
    }
    const recorder = /^Recorder(?:\/Treasurer)?\s+(.+)$/iu.exec(text);
    if (recorder?.[1] && text.length < 55) {
      const holder = parseMidAtlanticPerson(recorder[1]);
      if (holder !== null) {
        pushCleanRow(rows, seen, {
          directory: ctx.directory,
          unit,
          officeTitle: 'Recorder',
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
          quote: `Flatwoods | Recorder: ${holder.full}`,
        });
      }
      return;
    }
    if (!inCouncil) return;

    const comingSoon =
      /new\s+council\s+members?\s+([A-Z][a-z]+\s+[A-Z][a-z]+)\s+and\s+([A-Z][a-z]+\s+[A-Z][a-z]+)/u.exec(
        text,
      );
    if (comingSoon?.[1] && comingSoon[2]) {
      for (const rawName of [comingSoon[1], comingSoon[2]]) {
        const holder = parseMidAtlanticPerson(rawName);
        if (holder !== null) {
          pushCleanRow(rows, seen, {
            directory: ctx.directory,
            unit,
            officeTitle: 'Town Council',
            holder,
            termEnd,
            sourceUrl: ctx.sourceUrl,
            readOn: ctx.readOn,
            quote: `Flatwoods | Town Council: ${holder.full}`,
          });
        }
      }
      return;
    }

    // Individual council member heading paragraphs (short name lines, not biography paragraphs).
    if (text.length <= 45 && !/[.!?]/u.test(text) && !/@|\d/u.test(text)) {
      const holder = parseMidAtlanticPerson(text);
      if (holder !== null) {
        pushCleanRow(rows, seen, {
          directory: ctx.directory,
          unit,
          officeTitle: 'Town Council',
          holder,
          termEnd,
          sourceUrl: ctx.sourceUrl,
          readOn: ctx.readOn,
          quote: `Flatwoods | Town Council: ${holder.full}`,
        });
      }
    }
  });

  return rows;
}

/** Parses the City of Elkins WV Meet City Council page (Wards 1-5 with explicit term-end dates). */
export function parseWvElkinsCityDirectory(
  html: string,
  ctx: MidAtlanticParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unit = { state: 'WV', kind: 'city' as const, name: 'Elkins', county: 'Randolph' };

  $('.card-title').each((_, titleEl) => {
    const wardText = stripZeroWidth($(titleEl).find('h3, h2').first().text());
    const wardHead = /^(First|Second|Third|Fourth|Fifth)\s+Ward$/iu.exec(wardText);
    if (!wardHead?.[1]) return;
    const ward = WV_WARD_MAP[wardHead[1].toLowerCase()] ?? null;
    if (ward === null) return;

    const content = $(titleEl).next('.card-content');
    content.find('.cell').each((__, cell) => {
      const role = stripZeroWidth($(cell).find('h6.meta-team-title').first().text());
      if (!/^City\s+Council\s+Member$/iu.test(role)) return;
      const nameLine = stripZeroWidth($(cell).find('h4').first().text());
      const termLine = stripZeroWidth($(cell).find('p.term').first().text());
      const termMatch = /^Term\s+ends:\s*([A-Za-z]+)\s+(\d{1,2}),?\s+(20\d{2})$/iu.exec(termLine);
      let termEnd: string | null = null;
      if (termMatch?.[1] && termMatch[2] && termMatch[3]) {
        const month = MONTH_INDEX[termMatch[1].toLowerCase()];
        if (month !== undefined) {
          termEnd = `${termMatch[3]}-${String(month).padStart(2, '0')}-${termMatch[2].padStart(2, '0')}`;
        }
      }
      if (termEnd === null || !isMidAtlanticTermCurrent(termEnd, ctx.readOn)) return;
      const holder = parseMidAtlanticPerson(nameLine);
      if (holder === null) return;

      pushCleanRow(rows, seen, {
        directory: ctx.directory,
        unit,
        officeTitle: 'City Council',
        seat: ward,
        holder,
        termEnd,
        sourceUrl: ctx.sourceUrl,
        readOn: ctx.readOn,
        quote: `Elkins | City Council (${ward}): ${holder.full} (Term ends ${termEnd})`,
      });
    });
  });

  return rows;
}

// ---------------------------------------------------------------------------
// Live Dispatcher (`shape: 'midatlantic_local_directory'`)
// ---------------------------------------------------------------------------

const WV_CLARITY_2024_BASE = 'https://results.enr.clarityelections.com/WV/120641';

async function readWvSosSchoolBoards(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const url = entry.edition_link.direct_url;
  const maxBytes = entry.max_bytes ?? 5_000_000;
  const regFetch = await streamTransient(ctx, url, 'WV', maxBytes);
  if (regFetch.kind !== 'ok') return readFailure(entry.directory, regFetch);

  const register = parseWvSosBoeRegister(regFetch.bytes.toString('utf8'));
  if (register.length < 100) {
    return { kind: 'format', directory: entry.directory, url: regFetch.finalUrl };
  }

  // Discover the certified May 2024 Clarity ENR statewide version and all 55 county endpoints.
  const verFetch = await streamTransient(
    ctx,
    `${WV_CLARITY_2024_BASE}/current_ver.txt`,
    'WV',
    100_000,
  );
  if (verFetch.kind !== 'ok') return readFailure(entry.directory, verFetch);
  const version = verFetch.bytes.toString('utf8').trim();
  if (!/^\d+$/u.test(version)) {
    return {
      kind: 'format',
      directory: entry.directory,
      url: `${WV_CLARITY_2024_BASE}/current_ver.txt`,
    };
  }

  const settingsUrl = `${WV_CLARITY_2024_BASE}/${version}/json/en/electionsettings.json`;
  const settingsFetch = await streamTransient(ctx, settingsUrl, 'WV', 2_000_000);
  if (settingsFetch.kind !== 'ok') return readFailure(entry.directory, settingsFetch);

  let participating: readonly string[] = [];
  try {
    const parsed = JSON.parse(settingsFetch.bytes.toString('utf8')) as {
      readonly settings?: {
        readonly electiondetails?: { readonly participatingcounties?: readonly string[] };
      };
    };
    participating = parsed.settings?.electiondetails?.participatingcounties ?? [];
  } catch {
    return { kind: 'format', directory: entry.directory, url: settingsUrl };
  }
  if (participating.length === 0) {
    return { kind: 'format', directory: entry.directory, url: settingsUrl };
  }

  const contestsByCounty = new Map<string, readonly WvClarityBoeContest[]>();
  const failed: string[] = [];
  let documents = 3;

  // Fetch county Clarity JSONs in small polite batches.
  const BATCH = 8;
  for (let i = 0; i < participating.length; i += BATCH) {
    const slice = participating.slice(i, i + BATCH);
    const results = await Promise.all(
      slice.map(async (item) => {
        const [countyName, eid, cver] = item.split('|');
        if (!countyName || !eid || !cver) return null;
        const cUrl = `https://results.enr.clarityelections.com/WV/${encodeURIComponent(countyName)}/${eid}/${cver}/json/sum.json`;
        const cFetch = await streamTransient(ctx, cUrl, 'WV', 1_500_000);
        if (cFetch.kind !== 'ok') {
          failed.push(cUrl);
          return null;
        }
        try {
          const sum = JSON.parse(cFetch.bytes.toString('utf8')) as ClaritySumJson;
          return { countyName, contests: parseWvClarityBoeContests(countyName, sum) };
        } catch {
          failed.push(cUrl);
          return null;
        }
      }),
    );
    for (const r of results) {
      if (r === null) continue;
      documents += 1;
      if (r.contests.length > 0) {
        contestsByCounty.set(r.countyName.toLowerCase(), r.contests);
      }
    }
  }

  const parseCtx: MidAtlanticParseContext = {
    directory: entry.directory,
    state: 'WV',
    county: entry.county,
    sourceUrl: regFetch.finalUrl,
    readOn: ctx.today,
  };
  const rows = crossCheckWvSosBoe(register, contestsByCounty, parseCtx);
  if (rows.length === 0) {
    return { kind: 'format', directory: entry.directory, url: regFetch.finalUrl };
  }
  const finalized = finalizeDirectoryRead(entry.directory, regFetch.finalUrl, rows, documents);
  if (finalized.kind === 'ok' && failed.length > 0) {
    return { ...finalized, failed };
  }
  return finalized;
}

/** Reads any registered Mid-Atlantic directory entry (`shape: 'midatlantic_local_directory'`). */
export async function readMidAtlanticLocalDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  if (entry.directory === 'wv-sos-school-boards') {
    return readWvSosSchoolBoards(ctx, entry);
  }

  const url = entry.edition_link.direct_url;
  const maxBytes = entry.max_bytes ?? (entry.format === 'pdf' ? 10_000_000 : 5_000_000);
  const fetched = await streamTransient(ctx, url, entry.state, maxBytes);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);

  const parseCtx: MidAtlanticParseContext = {
    directory: entry.directory,
    state: entry.state as MidAtlanticParseContext['state'],
    county: entry.county,
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    editionDate: entry.edition_date,
    lastElectionDate: entry.last_election_date,
  };

  let rows: readonly DirectoryRow[];
  if (entry.format === 'pdf') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(new Uint8Array(fetched.bytes));
    switch (entry.directory) {
      case 'md-frederick-local-directory':
        rows = parseMdFrederickLocalDirectory(pages, parseCtx);
        break;
      case 'sc-bcdcog-regional-directory':
        rows = parseScBcdcogRegionalDirectory(pages, parseCtx);
        break;
      case 'sc-anderson-local-directory':
        rows = parseScAndersonLocalDirectory(pages, parseCtx);
        break;
      case 'wv-region3-regional-directory':
        rows = parseWvRegion3RegionalDirectory(pages, parseCtx);
        break;
      default:
        return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
  } else {
    const html = fetched.bytes.toString('utf8');
    switch (entry.directory) {
      case 'de-udel-municipal-directory':
        rows = parseDeUdelMunicipalDirectory(html, parseCtx);
        break;
      case 'md-carroll-local-directory':
        rows = parseMdCarrollLocalDirectory(html, parseCtx);
        break;
      case 'va-northampton-local-directory':
        rows = parseVaNorthamptonLocalDirectory(html, parseCtx);
        break;
      case 'va-greensville-jarratt-directory':
        rows = parseVaGreensvilleJarrattDirectory(html, parseCtx);
        break;
      case 'wv-fayette-municipalities':
        rows = parseWvFayetteMunicipalities(html, parseCtx);
        break;
      case 'wv-region4-regional-directory':
        rows = parseWvRegion4RegionalDirectory(html, parseCtx);
        break;
      case 'wv-region6-regional-directory':
        rows = parseWvRegion6RegionalDirectory(html, parseCtx);
        break;
      case 'wv-region9-regional-directory':
        rows = parseWvRegion9RegionalDirectory(html, parseCtx);
        break;
      case 'wv-middlebourne-town-directory':
        rows = parseWvMiddlebourneTownDirectory(html, parseCtx);
        break;
      case 'wv-cairo-town-directory':
        rows = parseWvLocalGovElectedPage(
          html,
          { kind: 'town', name: 'Cairo', county: 'Ritchie' },
          parseCtx,
        );
        break;
      case 'wv-clearview-village-directory':
        rows = parseWvLocalGovElectedPage(
          html,
          { kind: 'village', name: 'Clearview', county: 'Ohio' },
          parseCtx,
        );
        break;
      case 'wv-flatwoods-town-directory':
        rows = parseWvFlatwoodsTownDirectory(html, parseCtx);
        break;
      case 'wv-elkins-city-directory':
        rows = parseWvElkinsCityDirectory(html, parseCtx);
        break;
      default:
        return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
  }

  const staleEdition =
    entry.edition_date !== null &&
    entry.last_election_date !== null &&
    !isDirectoryEditionCurrent(entry.edition_date, entry.last_election_date);
  const filteredRows = staleEdition
    ? filterRowsForStaleDirectoryEdition(rows, entry.edition_date, entry.last_election_date)
    : rows;

  if (filteredRows.length === 0) {
    if (staleEdition) {
      return finalizeDirectoryRead(entry.directory, fetched.finalUrl, [], 1);
    }
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, filteredRows, 1);
}
