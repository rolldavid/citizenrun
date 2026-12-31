// South Carolina Upper Savannah Council of Governments Regional Directory parser (April 2026
// edition: `https://www.uppersavannah.com/wp-content/uploads/2026/04/REG2026-1.pdf`).
//
// Covers the 30 local governments across Abbeville, Edgefield, Greenwood, Laurens, McCormick,
// and Saluda counties (6 county councils + 24 municipalities).
//
// Strict privacy and precedence guards:
// 1. NEVER reads legislative delegation / legislator pages (which contain home addresses).
// 2. Takes ONLY the `Mayor:` line and the block strictly between `Council Members` and
//    `Departments` on each government's page.
// 3. Strips all street addresses, PO Boxes, phone numbers, and email addresses prior to row
//    construction and enforces `rowCarriesContact` + `cleanRows`.
// 4. Emits explicit vacant seats (`holder: null, vacant: true, asOf: '2026-04-01'`) for lines such
//    as `Mayor: Vacant` (Abbeville) — never invents a person.
// 5. Stamps every row `asOf: '2026-04-01'` so November 3, 2026 county election results strictly
//    supersede the April 2026 directory.
import { cleanHolder, normalizeCase, type PdfLine } from './batch23-shared.ts';
import {
  cleanRows,
  directoryRow,
  holderName,
  rowCarriesContact,
  words,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

export const UPPER_SAVANNAH_URL =
  'https://www.uppersavannah.com/wp-content/uploads/2026/04/REG2026-1.pdf';
export const UPPER_SAVANNAH_DIRECTORY = 'sc-upper-savannah-regional-directory';
export const UPPER_SAVANNAH_EDITION_DATE = '2026-04-01';
export const UPPER_SAVANNAH_COUNTY_ELECTION_DATE = '2026-11-03';

/** Counties in the Upper Savannah COG region mapped to their canonical names. */
export const UPPER_SAVANNAH_COUNTIES: readonly string[] = Object.freeze([
  'Abbeville County',
  'Edgefield County',
  'Greenwood County',
  'Laurens County',
  'McCormick County',
  'Saluda County',
]);

/** Known Upper Savannah municipalities mapped to their county and unit kind. */
const MUNICIPALITY_COUNTY: Readonly<
  Record<string, { readonly county: string; readonly kind: DirectoryUnitKind }>
> = Object.freeze({
  abbeville: { county: 'Abbeville County', kind: 'city' },
  'calhoun falls': { county: 'Abbeville County', kind: 'town' },
  donalds: { county: 'Abbeville County', kind: 'town' },
  'due west': { county: 'Abbeville County', kind: 'town' },
  lowndesville: { county: 'Abbeville County', kind: 'town' },
  edgefield: { county: 'Edgefield County', kind: 'town' },
  johnston: { county: 'Edgefield County', kind: 'town' },
  trenton: { county: 'Edgefield County', kind: 'town' },
  greenwood: { county: 'Greenwood County', kind: 'city' },
  hodges: { county: 'Greenwood County', kind: 'town' },
  'ninety six': { county: 'Greenwood County', kind: 'town' },
  troy: { county: 'Greenwood County', kind: 'town' },
  'ware shoals': { county: 'Greenwood County', kind: 'town' },
  clinton: { county: 'Laurens County', kind: 'city' },
  'cross hill': { county: 'Laurens County', kind: 'town' },
  'gray court': { county: 'Laurens County', kind: 'town' },
  laurens: { county: 'Laurens County', kind: 'city' },
  waterloo: { county: 'Laurens County', kind: 'town' },
  mccormick: { county: 'McCormick County', kind: 'town' },
  parksville: { county: 'McCormick County', kind: 'town' },
  'plum branch': { county: 'McCormick County', kind: 'town' },
  ridge: { county: 'Saluda County', kind: 'town' },
  'ridge spring': { county: 'Saluda County', kind: 'town' },
  saluda: { county: 'Saluda County', kind: 'town' },
  ward: { county: 'Saluda County', kind: 'town' },
  'batesburg-leesville': { county: 'Saluda County', kind: 'town' },
  monetta: { county: 'Saluda County', kind: 'town' },
});

const LEGISLATOR_PAGE_RE =
  /\b(?:legislative\s+delegation|general\s+assembly|south\s+carolina\s+(?:senate|house)|u\.?\s*s\.?\s+(?:senate|senator|congress|representative|house)|state\s+(?:senators?|representatives?)|congressional\s+delegation|federal\s+delegation|house\s+district\s+\d+|senate\s+district\s+\d+)\b/iu;

const COUNCIL_START_RE = /^(?:(?:County|City|Town)\s+)?Council\s+Members?\s*:?$/iu;
const DEPARTMENTS_STOP_RE =
  /^(?:Departments?|Department\s+Heads?|Staff|Administration|Appointed\s+Officials?|Contacts?|Office\s+Hours|Meeting\s+Schedule|Board\s+Members?)\s*:?$/iu;

const MAYOR_LINE_RE = /^Mayor\s*:\s*(?<value>.+)$/iu;
const VACANT_RE = /^(?:vacant|vacancy|open(?:\s+seat)?|unfilled|none|tbd)$/iu;

const NON_MEMBER_LINE_RE =
  /\b(?:administrator|manager|clerk|attorney|solicitor|police\s+chief|fire\s+chief|superintendent|treasurer|finance\s+director|public\s+works|utilities|zoning|planning|inspector|building\s+official|municipal\s+judge|recorder|secretary|assistant|telephone|phone|fax|email|website|www\.|http|p\.?\s*o\.?\s*box|meeting|monday|tuesday|wednesday|thursday|friday|\d{3}[-.)]\s*\d{3})\b/iu;

/**
 * True when a November 3, 2026 (or later) county election result strictly supersedes a county
 * council seat from the April 2026 Upper Savannah directory.
 */
export function isSupersededByCountyElection(
  row: Pick<DirectoryRow, 'unit' | 'asOf'>,
  countyElectionDate: string = UPPER_SAVANNAH_COUNTY_ELECTION_DATE,
): boolean {
  if (row.unit.kind !== 'county') return false;
  if (row.asOf === null) return true;
  return row.asOf < countyElectionDate;
}

/** True when a PDF page belongs to federal or state legislators (which print home addresses and must be skipped). */
export function isUpperSavannahLegislatorPage(pageLines: readonly string[]): boolean {
  const sample = pageLines.slice(0, 20).join('\n');
  return LEGISLATOR_PAGE_RE.test(sample);
}

/** Strips any postal address, PO Box, phone, or email from a line. */
function stripContacts(raw: string): string {
  return words(
    raw
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]*\w/giu, ' ')
      .replace(/\(?\d{3}\)?[\s.-]+\d{3}[\s.-]+\d{4}/gu, ' ')
      .replace(/\bP\.?\s*O\.?\s*Box\s+\S+/giu, ' ')
      .replace(
        /(?<![/-])\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){1,5}(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Way|Ct|Court|Pl|Place|Cir|Circle|Hwy|Highway|Pkwy|Parkway|Loop|Trl|Trail)\b\.?/giu,
        ' ',
      ),
  );
}

function parsePerson(raw: string): HolderName | null {
  let cleaned = stripContacts(raw)
    .replace(/^(?:Hon\.|Honorable|Dr\.|Mr\.|Mrs\.|Ms\.|Rev\.)\s+/iu, '')
    .replace(
      /\s*[-–—,]\s*(?:Mayor\s+Pro\s+Tem(?:pore)?|Chair(?:man|woman|person)?|Vice[- ]?Chair(?:man|woman|person)?|At[- ]Large|District\s+\d+|Ward\s+\d+|Seat\s+\d+).*$/iu,
      '',
    )
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .trim();
  if (cleaned === '' || VACANT_RE.test(cleaned)) return null;
  if (/\d|@|https?:\/\/|www\./iu.test(cleaned)) return null;
  if (cleaned === cleaned.toUpperCase() && /[A-Z]{2}/u.test(cleaned)) {
    cleaned = normalizeCase(cleaned);
  }
  const holder = cleanHolder(cleaned) ?? holderName(cleaned);
  if (holder === null || holder.first === null || holder.last === null) return null;
  return holder;
}

function extractSeatAndRole(raw: string): {
  readonly seat: string | null;
  readonly role: string | null;
  readonly namePart: string;
} {
  let working = words(raw);
  let role: string | null = null;
  let seat: string | null = null;

  const roleMatch =
    /\b(Mayor\s+Pro\s+Tem(?:pore)?|Vice[- ]?Chair(?:man|woman|person)?|Chair(?:man|woman|person)?)\b/iu.exec(
      working,
    );
  if (roleMatch?.[1]) {
    role = words(roleMatch[1]);
    working = words(working.replace(roleMatch[0], ' '));
  }

  const seatMatch = /\b((?:District|Ward|Seat)\s+[A-Za-z0-9-]+|At[- ]Large)\b/iu.exec(working);
  if (seatMatch?.[1]) {
    seat = words(seatMatch[1]);
    working = words(working.replace(seatMatch[0], ' '));
  }

  // Strip leading/trailing punctuation left after removing seat/role tokens.
  const namePart = working
    .replace(/^[\s,:;–—-]+|[\s,:;–—-]+$/gu, '')
    .replace(/\(\s*\)/gu, '')
    .trim();
  return { seat, role, namePart };
}

type DetectedGovernment = {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly county: string;
};

function detectPageGovernment(pageLines: readonly string[]): DetectedGovernment | null {
  for (const raw of pageLines.slice(0, 12)) {
    const line = words(raw);
    const cityTown = /^(?<kind>City|Town)\s+of\s+(?<name>[A-Za-z][A-Za-z .'-]+)$/iu.exec(line);
    if (cityTown?.groups?.['name'] && cityTown.groups['kind']) {
      const name = normalizeCase(cityTown.groups['name'].trim());
      const key = name.toLowerCase();
      const known = MUNICIPALITY_COUNTY[key];
      return {
        name,
        kind: known?.kind ?? (cityTown.groups['kind'].toLowerCase() === 'city' ? 'city' : 'town'),
        county: known?.county ?? 'Greenwood County',
      };
    }
    const countyMatch =
      /^(?<name>Abbeville|Edgefield|Greenwood|Laurens|McCormick|Saluda)\s+County(?:\s+Government|\s+Council)?$/iu.exec(
        line,
      );
    if (countyMatch?.groups?.['name']) {
      const canonical = `${normalizeCase(countyMatch.groups['name'])} County`;
      return {
        name: canonical,
        kind: 'county',
        county: canonical,
      };
    }
  }
  return null;
}

export type ParseUpperSavannahOptions = {
  readonly directory?: string;
  readonly sourceUrl?: string;
  readonly readOn: string;
  readonly editionDate?: string;
};

/**
 * Parses per-page lines from the Upper Savannah Regional Directory (April 2026) into zero-PII
 * `DirectoryRow` records. Strictly skips legislator pages and reads only `Mayor:` and the
 * `Council Members`..`Departments` block on each government page.
 */
export function parseUpperSavannahPages(
  pagesLines: readonly (readonly string[])[],
  opts: ParseUpperSavannahOptions,
): readonly DirectoryRow[] {
  const directory = opts.directory ?? UPPER_SAVANNAH_DIRECTORY;
  const sourceUrl = opts.sourceUrl ?? UPPER_SAVANNAH_URL;
  const editionDate = opts.editionDate ?? UPPER_SAVANNAH_EDITION_DATE;
  const rows: DirectoryRow[] = [];

  for (const rawPage of pagesLines) {
    const lines = rawPage.map((l) => words(l)).filter((l) => l !== '');
    if (lines.length === 0) continue;

    // Hard privacy guard: never read legislator / delegation pages (they print home addresses).
    if (isUpperSavannahLegislatorPage(lines)) continue;

    const gov = detectPageGovernment(lines);
    if (gov === null) continue;

    let inCouncilBlock = false;
    for (const rawLine of lines) {
      if (DEPARTMENTS_STOP_RE.test(rawLine)) {
        inCouncilBlock = false;
        break;
      }

      // 1. Mayor: line (municipal pages only)
      const mayorMatch = MAYOR_LINE_RE.exec(rawLine);
      if (mayorMatch?.groups?.['value'] && gov.kind !== 'county') {
        const value = stripContacts(mayorMatch.groups['value']).trim();
        if (VACANT_RE.test(value)) {
          const vacantRow = directoryRow({
            directory,
            unit: { state: 'SC', name: gov.name, kind: gov.kind, county: gov.county },
            officeTitle: 'Mayor',
            bodyName: null,
            seat: null,
            holder: null,
            vacant: true,
            selection: 'elected',
            sourceUrl,
            quote: `${gov.name} Mayor: Vacant (Upper Savannah Regional Directory, ${editionDate})`,
            readOn: opts.readOn,
            asOf: editionDate,
          });
          if (!rowCarriesContact(vacantRow)) rows.push(vacantRow);
        } else {
          const holder = parsePerson(value);
          if (holder !== null) {
            const row = directoryRow({
              directory,
              unit: { state: 'SC', name: gov.name, kind: gov.kind, county: gov.county },
              officeTitle: 'Mayor',
              bodyName: null,
              seat: null,
              holder,
              selection: 'elected',
              sourceUrl,
              quote: `${gov.name} Mayor: ${holder.full}`,
              readOn: opts.readOn,
              asOf: editionDate,
            });
            if (!rowCarriesContact(row)) rows.push(row);
          }
        }
        continue;
      }

      // 2. Council Members block start
      if (COUNCIL_START_RE.test(rawLine)) {
        inCouncilBlock = true;
        continue;
      }

      if (!inCouncilBlock) continue;
      if (NON_MEMBER_LINE_RE.test(rawLine)) continue;

      const sanitized = stripContacts(rawLine);
      if (sanitized === '') continue;

      const { seat, role, namePart } = extractSeatAndRole(sanitized);
      const bodyName =
        gov.kind === 'county'
          ? 'County Council'
          : gov.kind === 'city'
            ? 'City Council'
            : 'Town Council';
      const officeTitle = gov.kind === 'county' ? 'County Council' : 'Council Member';

      if (VACANT_RE.test(namePart)) {
        const vacantRow = directoryRow({
          directory,
          unit: { state: 'SC', name: gov.name, kind: gov.kind, county: gov.county },
          officeTitle,
          bodyName,
          seat,
          role,
          holder: null,
          vacant: true,
          selection: 'elected',
          sourceUrl,
          quote: words(`${gov.name} ${bodyName}${seat ? ` ${seat}` : ''}: Vacant (${editionDate})`),
          readOn: opts.readOn,
          asOf: editionDate,
        });
        if (!rowCarriesContact(vacantRow)) rows.push(vacantRow);
        continue;
      }

      const holder = parsePerson(namePart);
      if (holder === null) continue;

      const row = directoryRow({
        directory,
        unit: { state: 'SC', name: gov.name, kind: gov.kind, county: gov.county },
        officeTitle,
        bodyName,
        seat,
        role,
        holder,
        selection: 'elected',
        sourceUrl,
        quote: words(`${gov.name} ${bodyName}${seat ? ` ${seat}` : ''}: ${holder.full}`),
        readOn: opts.readOn,
        asOf: editionDate,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }

  return cleanRows(rows).rows;
}

/** Parses extracted `PdfLine` pages from `REG2026-1.pdf`. */
export function parseScUpperSavannahRegionalDirectoryPdf(
  pages: readonly (readonly PdfLine[])[],
  opts: ParseUpperSavannahOptions,
): readonly DirectoryRow[] {
  return parseUpperSavannahPages(
    pages.map((page) => page.map((line) => words(line.map((item) => item.str).join(' ')))),
    opts,
  );
}
