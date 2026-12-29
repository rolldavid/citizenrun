// Official Kansas county clerk sitting precinct committee rosters (10 counties) plus the Kansas
// Democratic Party statewide county chair roster (K.S.A. 25-3801, 2026-2028 term):
// 1. Shawnee County — Democratic & Republican clerk rosters (strips `**` appointed mark + all PII)
// 2. Harvey County — Democratic & Republican clerk rosters (August 2026-August 2028)
// 3. Sumner County — Combined clerk roster (Updated Dec 2026, elected/appointed)
// 4. Ford County — Four district party rosters (H115 & H119 Dem/Rep, Updated Aug 6, 2026)
// 5. McPherson County — Democratic & Republican clerk rosters (dated Dec 21, 2026)
// 6. Riley County — Democratic & Republican clerk rosters (Oct/Nov 2026)
// 7. Atchison County — 2026 Democratic & Republican clerk rosters
// 8. Thomas County — Clerk HTML precinct committeepersons table (Term Ends Aug 2028)
// 9. Chase County — August 2026 Republican precinct committee roster
// 10. Stevens County — 2026 combined clerk roster
// 11. Kansas Democratic Party — Statewide County Chairs (named + printed vacant across 105 counties)
//
// CRITICAL SAFETY GUARDS:
// - PII: Every PDF/HTML parser clips columns STRICTLY before Address, Mailing Address, City/Zip,
//   Phone, and Email at parse time, and double-checks every row via `rowCarriesContact`.
// - Freshness: `isFreshKsPartyTerm` rejects any stale pre-August-2026 list (such as Stafford 2024,
//   Pottawatomie 2024-2026, or Dickinson Nov 2025) so zero expired 2024-2026 officers enter.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanPartyHolder,
  parseClarityUsDate,
  partyPersonId,
  titleCasePlace,
  validIsoDay,
} from './clarity-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = [
  'ks-shawnee-precinct-committee',
  'ks-harvey-precinct-committee',
  'ks-sumner-precinct-committee',
  'ks-ford-precinct-committee',
  'ks-mcpherson-precinct-committee',
  'ks-riley-precinct-committee',
  'ks-atchison-precinct-committee',
  'ks-thomas-precinct-committee',
  'ks-chase-precinct-committee',
  'ks-stevens-precinct-committee',
  'ks-democratic-county-chairs',
] as const;

export type KsPartyRosterKey = (typeof SOURCE_IDS)[number];

const MAX_HTML_BYTES = 5_000_000;
const MAX_PDF_BYTES = 8_000_000;
const SEP = ' … ';
const TERM_START = '2026-08-05';
const TERM_END = '2028-08-02';

const FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'role',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'asOf',
  'bodyPage',
] as const;

const SHAWNEE_HUB = 'https://www.snco.gov/election/precinct_committee_list.php';
const HARVEY_HUB = 'https://www.hvcoksvote.gov/forms-links';
const SUMNER_PDF =
  'https://webgen1files1.revize.com/sumnercountryks/Precinct%20Committees%20Aug%202026-Updated%2012.22.26.pdf';
const FORD_HUB = 'https://www.fordcounty.net/227/Election-Officer';
const MCPHERSON_DEM_PDF = 'https://mcphersoncountyks.us/DocumentCenter/View/3012';
const MCPHERSON_REP_PDF = 'https://mcphersoncountyks.us/DocumentCenter/View/2711';
const RILEY_DEM_PDF = 'https://www.rileycountyks.gov/DocumentCenter/View/233';
const RILEY_REP_PDF = 'https://www.rileycountyks.gov/DocumentCenter/View/232';
const ATCHISON_DEM_PDF = 'https://www.atchisoncountyks.org/DocumentCenter/View/3871';
const ATCHISON_REP_PDF = 'https://www.atchisoncountyks.org/DocumentCenter/View/3872';
const THOMAS_HTML = 'https://www.thomascountyks.gov/1228/Precinct-Committeepersons';
const CHASE_HUB = 'https://chasecountyks.com/index.php/elections';
const STEVENS_PDF =
  'https://www.stevenscoks.org/2026%20Precinct%20Committee%20List%20-%20Stevens%20Co.pdf';
const KANSAS_DEMS_COUNTIES = 'https://kansasdems.org/counties';

export const KS_SHAWNEE_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'KS',
  name: 'Shawnee County 2026-2028 Precinct Committee Members',
  publisher: 'Shawnee County Election Office',
  url: SHAWNEE_HUB,
  hosts: ['www.snco.gov', 'cdn.snco.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Shawnee County Election Office Democratic and Republican precinct committee PDFs (Elected 8/4/2026, Term ends 7/31/2028). Strips `**` appointment markers into selection=appointed and drops Address, Home/Cell/Work Phone, and Email columns by x-coordinate at parse time.',
};

export const KS_HARVEY_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'KS',
  name: 'Harvey County 2026-2028 Precinct Committee Members',
  publisher: 'Harvey County Election Office',
  url: HARVEY_HUB,
  hosts: ['www.hvcoksvote.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Harvey County Election Office August 2026-August 2028 Democratic and Republican precinct committee PDFs. Reads only Precinct Name and Name columns; drops Address, City/State/Zip, Phone, and Email by x-coordinate at parse time.',
};

export const KS_SUMNER_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'KS',
  name: 'Sumner County 2026-2028 Precinct Committee Members',
  publisher: 'Sumner County Clerk',
  url: SUMNER_PDF,
  hosts: ['webgen1files1.revize.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Sumner County Clerk Precinct Committees Aug 2026 roster PDF (updated Dec 2026). Reads Precinct, Party, Position, Name, Date, and Elected/Appointed columns; drops Address, City, State, and Zip at parse time.',
};

export const KS_FORD_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'KS',
  name: 'Ford County 2026-2028 Precinct Committee Members',
  publisher: 'Ford County Clerk',
  url: FORD_HUB,
  hosts: ['www.fordcounty.net'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Ford County Clerk 2026 Democratic and Republican precinct committee PDFs (115th and 119th House districts, updated August 6, 2026). Drops Address, City, Zip, Phone, and Email columns by x-coordinate at parse time.',
};

export const KS_MCPHERSON_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'KS',
  name: 'McPherson County 2026-2028 Precinct Committee Members',
  publisher: 'McPherson County Clerk',
  url: MCPHERSON_DEM_PDF,
  hosts: ['mcphersoncountyks.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official McPherson County Clerk Democratic and Republican Precinct Committee List PDFs (dated Dec 21, 2026). Reads precinct labels, Elected/Appointed tags, and names only; drops street addresses, phones, and emails at parse time.',
};

export const KS_RILEY_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'KS',
  name: 'Riley County 2026-2028 Precinct Committee Members',
  publisher: 'Riley County Clerk',
  url: RILEY_DEM_PDF,
  hosts: ['www.rileycountyks.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Riley County Clerk Democratic and Republican Precinct Committeeperson List PDFs (updated Oct/Nov 2026). Reads Position, District, Party, Name, and Elected/Appointed columns; drops Address, City/Zip, Phone, and Email at parse time.',
};

export const KS_ATCHISON_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[6],
  state: 'KS',
  name: 'Atchison County 2026-2028 Precinct Committee Members',
  publisher: 'Atchison County Clerk',
  url: ATCHISON_DEM_PDF,
  hosts: ['www.atchisoncountyks.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Atchison County Clerk 2026 Democratic and Republican Precinct Committee People PDFs. Reads only the left name-and-precinct column; drops Address, Phone Number, and Email columns at parse time.',
};

export const KS_THOMAS_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[7],
  state: 'KS',
  name: 'Thomas County 2026-2028 Precinct Committeepersons',
  publisher: 'Thomas County Clerk',
  url: THOMAS_HTML,
  hosts: ['www.thomascountyks.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Thomas County Clerk HTML tables of sitting Precinct Committeepersons with printed Aug 2028 term end. Reads only Precinct/Ward, Position, Name, and Term Ends; drops Address, Phone, and Email columns at parse time.',
};

export const KS_CHASE_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[8],
  state: 'KS',
  name: 'Chase County 2026-2028 Precinct Committee Leaders',
  publisher: 'Chase County Clerk',
  url: CHASE_HUB,
  hosts: ['chasecountyks.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Chase County Clerk August 2026 Two Year Term Precinct Committee Leaders PDF. Reads Township, Position, and Name columns; drops Address, Phone, and Email at parse time.',
};

export const KS_STEVENS_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[9],
  state: 'KS',
  name: 'Stevens County 2026-2028 Precinct Committee People',
  publisher: 'Stevens County Clerk',
  url: STEVENS_PDF,
  hosts: ['www.stevenscoks.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official Stevens County Clerk 2026 Precinct Committee People PDF. Reads Precinct, Party, Position, Name, and Year/Appt columns; drops Address, City, State, Zip, Phone, and Email at parse time.',
};

export const KS_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[10],
  state: 'KS',
  name: 'Kansas Democratic Party County Chairs',
  publisher: 'Kansas Democratic Party',
  url: KANSAS_DEMS_COUNTIES,
  hosts: ['kansasdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'party', 'bodyPage'],
  notes:
    'Kansas Democratic Party county chairs directory covering all 105 Kansas counties, including explicitly printed vacant chair positions. Reads only county name, chair name, or explicit vacant status; drops all email and phone elements at parse time.',
};

export const KS_PARTY_ROSTER_SOURCES: readonly DirectorySource[] = [
  KS_SHAWNEE_PRECINCT_COMMITTEE,
  KS_HARVEY_PRECINCT_COMMITTEE,
  KS_SUMNER_PRECINCT_COMMITTEE,
  KS_FORD_PRECINCT_COMMITTEE,
  KS_MCPHERSON_PRECINCT_COMMITTEE,
  KS_RILEY_PRECINCT_COMMITTEE,
  KS_ATCHISON_PRECINCT_COMMITTEE,
  KS_THOMAS_PRECINCT_COMMITTEE,
  KS_CHASE_PRECINCT_COMMITTEE,
  KS_STEVENS_PRECINCT_COMMITTEE,
  KS_DEMOCRATIC_COUNTY_CHAIRS,
] as const;

export function ksPartyRosterPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-08-05' && day < '2028-09-01';
}

type PartyKind = 'democratic' | 'republican';

const VACANT_RE = /^(?:vacan\w*|open|unfilled|none|n\/a|#n\/a|tbd|no\s+candidate.*)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Term-year freshness guard for Kansas precinct committee rosters (K.S.A. 25-3801).
 * Rejects any document or filename showing the expired 2024-2026 term (e.g. Stafford 2024,
 * Pottawatomie 2024-2026, Dickinson Nov 2025) and requires positive post-August-2026 or 2026-2028
 * term evidence.
 */
export function isFreshKsPartyTerm(headerAndUrlText: string, pdfModDate?: string | null): boolean {
  // Explicit expired 2024-2026 term markers always reject immediately.
  if (
    /\b2024\s*[-–/]\s*2026\b|\b2024_precinct\b|\bterm\s+ends?\s+(?:on\s+)?(?:\d{1,2}\/\d{1,2}\/|aug(?:ust)?\s+)2026\b/iu.test(
      headerAndUrlText,
    )
  ) {
    return false;
  }
  // Explicit 2026-2028 term markers or post-primary 2026 dates accept.
  if (
    /\b2026\s*[-–/]\s*(?:aug(?:ust)?\s+)?2028\b|\bterm\s+ends?\s+(?:on\s+)?(?:7\/31\/2028|aug(?:ust)?\s+2028)\b|\belected\s+(?:on\s+)?0?8[./-]0?4[./-](?:20)?26\b|\baug(?:ust)?\.?\s*(?:4,?\s*)?2026\b/iu.test(
      headerAndUrlText,
    )
  ) {
    return true;
  }
  // Check explicit US dates `MM/DD/2026` or `M-D-26` or `MM.DD.2026` strictly on or after 2026-08-04.
  for (const m of headerAndUrlText.matchAll(
    /\b(0?[1-9]|1[0-2])[./-](0?[1-9]|[12]\d|3[01])[./-](2026|26)\b/gu,
  )) {
    const month = Number(m[1]);
    const day = Number(m[2]);
    if (month > 8 || (month === 8 && day >= 4)) return true;
  }
  // Check PDF metadata ModDate/CreationDate (`D:YYYYMMDD...` or `YYYY-MM-DD`) strictly on or after 2026-08-05.
  if (pdfModDate) {
    const dm = /(?:D:)?(20\d{2})-?(\d{2})-?(\d{2})/u.exec(pdfModDate);
    if (dm?.[1] && dm[2] && dm[3]) {
      const iso = `${dm[1]}-${dm[2]}-${dm[3]}`;
      if (iso >= '2026-08-05' && iso < '2028-08-01') return true;
      if (iso < '2026-08-04') return false;
    }
  }
  // Filename explicitly marked `2026-Precinct-Committee` or `2026 Precinct Committee` (without 2024).
  if (
    /\b2026[\s%20_-]+Precinct[\s%20_-]+Committee/iu.test(headerAndUrlText) &&
    !/\b2024\b/u.test(headerAndUrlText)
  ) {
    return true;
  }
  return false;
}

/** Extracts raw PDF `/ModDate` or `/CreationDate` metadata string without touching content. */
export function extractPdfMetaDate(bytes: Uint8Array): string | null {
  const raw = Buffer.from(bytes).toString('latin1');
  return (
    /\/ModDate\s*\(([^)]+)\)/u.exec(raw)?.[1] ??
    /\/CreationDate\s*\(([^)]+)\)/u.exec(raw)?.[1] ??
    null
  );
}

type PdfRow = { readonly y: number; readonly items: PdfItem[] };

function groupPdfRows(page: readonly PdfItem[], tolerance: number = 2.5): PdfRow[] {
  const rows: PdfRow[] = [];
  for (const item of page) {
    if (!words(item.str)) continue;
    let bucket = rows.find((r) => Math.abs(r.y - item.y) <= tolerance);
    if (!bucket) {
      bucket = { y: item.y, items: [] };
      rows.push(bucket);
    }
    bucket.items.push(item);
  }
  rows.sort((a, b) => b.y - a.y);
  for (const r of rows) r.items.sort((a, b) => a.x - b.x);
  return rows;
}

function finalizeRoster(
  directory: KsPartyRosterKey,
  url: string,
  candidates: readonly DirectoryRow[],
  documents: number,
  unreadLines: readonly string[] = [],
): DirectoryRead {
  const clean = cleanRows(candidates);
  if (clean.rows.length === 0) return { kind: 'format', directory, url };
  clean.rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.party ?? ''}|${a.seat ?? ''}|${a.role ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.party ?? ''}|${b.seat ?? ''}|${b.role ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines: [...unreadLines],
  };
}

function makePrecinctRow(input: {
  readonly directory: KsPartyRosterKey;
  readonly county: string;
  readonly publisher: string;
  readonly party: PartyKind;
  readonly role: 'Precinct Committeeman' | 'Precinct Committeewoman' | 'Precinct Committeeperson';
  readonly seat: string;
  readonly holder: NonNullable<DirectoryRow['holder']>;
  readonly selection: 'elected' | 'appointed';
  readonly asOf: string;
  readonly bodyPage: string;
  readonly sourceUrl: string;
  readonly day: string;
}): DirectoryRow {
  const partyLabel = input.party === 'democratic' ? 'Democratic' : 'Republican';
  return directoryRow({
    directory: input.directory,
    unit: {
      state: 'KS',
      kind: null,
      name: `${input.county} County ${partyLabel} Party`,
      county: `${input.county} County`,
    },
    officeTitle: `${partyLabel} ${input.role}`,
    bodyName: `${input.county} County ${partyLabel} Party Central Committee`,
    seat: input.seat,
    holder: input.holder,
    role: input.role,
    party: input.party,
    selection: input.selection,
    termStart: TERM_START,
    termEnd: TERM_END,
    asOf: input.asOf,
    bodyPage: input.bodyPage,
    sourceUrl: input.sourceUrl,
    quote: [input.publisher, input.seat, `${partyLabel} ${input.role}`, input.holder.full].join(
      SEP,
    ),
    readOn: input.day,
  });
}

// --- 1. Shawnee County ---

export function extractShawneePdfUrls(html: string): {
  readonly democratic: string | null;
  readonly republican: string | null;
} {
  const $ = load(html);
  let democratic: string | null = null;
  let republican: string | null = null;
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const text = words($(el).text());
    if (!/\.pdf$/iu.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href.replaceAll(' ', '%20'), SHAWNEE_HUB);
    } catch {
      continue;
    }
    if (
      resolved.protocol !== 'https:' ||
      (resolved.hostname !== 'cdn.snco.gov' && resolved.hostname !== 'www.snco.gov')
    ) {
      continue;
    }
    if (/Democratic\s+Precinct\s+Committee/iu.test(text) || /DEMOCRATIC.*Precinct/iu.test(href)) {
      democratic = resolved.href;
    } else if (
      /Republican\s+Precinct\s+Committee/iu.test(text) ||
      /REPUBLICAN.*Precinct/iu.test(href)
    ) {
      republican = resolved.href;
    }
  }
  return { democratic, republican };
}

export function parseShawneePartyPages(
  party: PartyKind,
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): readonly DirectoryRow[] | null {
  if (!ksPartyRosterPeriod(day) || pages.length === 0) return null;
  const firstRows = groupPdfRows(pages[0] ?? []);
  const headerText = firstRows
    .slice(0, 5)
    .map((r) => words(r.items.map((i) => i.str).join(' ')))
    .join(' ');
  if (!isFreshKsPartyTerm(`${headerText} ${sourceUrl}`)) return null;

  const dateMatch = /\b(\d{1,2}\/\d{1,2}\/2026)\b/gu;
  let asOf = '2026-08-04';
  for (const m of headerText.matchAll(dateMatch)) {
    const parsed = m[1] ? parseClarityUsDate(m[1]) : null;
    if (parsed && parsed > asOf) asOf = parsed;
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    const pdfRows = groupPdfRows(page);
    let nameColX = 185;
    let addrColX = 300;
    let precNameColX = 75;
    for (const r of pdfRows.slice(0, 8)) {
      for (const it of r.items) {
        const s = words(it.str);
        if (/^Township\s+Name$/iu.test(s)) precNameColX = it.x;
        if (/^Commite?e?man\/Woman$/iu.test(s)) nameColX = it.x;
        if (/^Address$/iu.test(s)) addrColX = it.x;
      }
    }

    for (const r of pdfRows) {
      const codeCell = words(
        r.items
          .filter((i) => i.x < precNameColX - 4)
          .map((i) => i.str)
          .join(' '),
      );
      const codeMatch = /^([A-Z]{2}-\d+[A-Z]?)\s*\(([MF])\)$/iu.exec(codeCell);
      if (!codeMatch?.[1] || !codeMatch[2]) continue;

      const precinctName = words(
        r.items
          .filter((i) => i.x >= precNameColX - 4 && i.x < nameColX - 4)
          .map((i) => i.str)
          .join(' '),
      );
      // Strictly clip before Address column so home address/phone/email never enter memory.
      const rawName = words(
        r.items
          .filter((i) => i.x >= nameColX - 4 && i.x < addrColX - 6)
          .map((i) => i.str)
          .join(' '),
      );
      if (!rawName || VACANT_RE.test(rawName)) continue;

      const appointed = /\*+/u.test(rawName);
      const cleanedName = words(rawName.replace(/\*+/gu, ''));
      const holder = cleanPartyHolder(cleanedName);
      if (!holder) continue;

      const role =
        codeMatch[2].toUpperCase() === 'F' ? 'Precinct Committeewoman' : 'Precinct Committeeman';
      const seat = precinctName || codeMatch[1];
      const dedupe = `${party}|${role}|${seat.toLowerCase()}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = makePrecinctRow({
        directory: SOURCE_IDS[0],
        county: 'Shawnee',
        publisher: 'Shawnee County Election Office',
        party,
        role,
        seat,
        holder,
        selection: appointed ? 'appointed' : 'elected',
        asOf,
        bodyPage: SHAWNEE_HUB,
        sourceUrl,
        day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return rows.length > 0 ? rows : null;
}

// --- 2. Harvey County ---

export function extractHarveyPdfUrls(html: string): {
  readonly democratic: string | null;
  readonly republican: string | null;
} {
  const $ = load(html);
  let democratic: string | null = null;
  let republican: string | null = null;
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const compactText = words($(el).text()).replace(/\s+/gu, '').toLowerCase();
    if (!/\.pdf$/iu.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, HARVEY_HUB);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname !== 'www.hvcoksvote.gov') continue;
    if (compactText.includes('precinctcommitteelist-democrat')) democratic = resolved.href;
    else if (compactText.includes('precinctcommitteelist-republican')) republican = resolved.href;
  }
  return { democratic, republican };
}

export function parseHarveyPartyPages(
  party: PartyKind,
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): readonly DirectoryRow[] | null {
  if (!ksPartyRosterPeriod(day) || pages.length === 0) return null;
  const firstText = groupPdfRows(pages[0] ?? [])
    .slice(0, 4)
    .map((r) => words(r.items.map((i) => i.str).join(' ')))
    .join(' ');
  if (!isFreshKsPartyTerm(firstText)) return null;

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    const pdfRows = groupPdfRows(page);
    let nameColX = 108;
    let addrColX = 225;
    for (const r of pdfRows.slice(0, 6)) {
      for (const it of r.items) {
        const s = words(it.str);
        if (/^Name$/iu.test(s) && it.x > 60) nameColX = it.x - 10;
        if (/^Address$/iu.test(s)) addrColX = it.x - 10;
      }
    }

    for (const r of pdfRows) {
      const seatRaw = words(
        r.items
          .filter((i) => i.x < nameColX)
          .map((i) => i.str)
          .join(' '),
      );
      const nameRaw = words(
        r.items
          .filter((i) => i.x >= nameColX && i.x < addrColX)
          .map((i) => i.str)
          .join(' '),
      );
      if (!seatRaw || !nameRaw || /^Precinct Name$/iu.test(seatRaw) || VACANT_RE.test(nameRaw)) {
        continue;
      }
      const holder = cleanPartyHolder(nameRaw);
      if (!holder) continue;
      const dedupe = `${party}|${seatRaw.toLowerCase()}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = makePrecinctRow({
        directory: SOURCE_IDS[1],
        county: 'Harvey',
        publisher: 'Harvey County Election Office',
        party,
        role: 'Precinct Committeeperson',
        seat: seatRaw,
        holder,
        selection: 'elected',
        asOf: '2026-08-04',
        bodyPage: HARVEY_HUB,
        sourceUrl,
        day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return rows.length > 0 ? rows : null;
}

// --- 3 & 10. Sumner & Stevens County (shared ELVIS clerk table layout) ---

export function parseKsElvisRosterPages(
  opts: {
    readonly key: (typeof SOURCE_IDS)[2] | (typeof SOURCE_IDS)[9];
    readonly county: 'Sumner' | 'Stevens';
    readonly publisher: string;
  },
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
  pdfModDate?: string | null,
): DirectoryRead {
  const invalid = { kind: 'format', directory: opts.key, url: sourceUrl } as const;
  if (!ksPartyRosterPeriod(day) || pages.length === 0) return invalid;

  const allText = pages
    .flatMap((p) => groupPdfRows(p))
    .slice(0, 15)
    .map((r) => words(r.items.map((i) => i.str).join(' ')))
    .join(' ');
  if (!isFreshKsPartyTerm(`${allText} ${sourceUrl}`, pdfModDate)) return invalid;

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let partyColX = 85;
  let firstColX = 210;
  let addrColX = 355;
  let dateColX = 680;

  for (const page of pages) {
    const pdfRows = groupPdfRows(page);
    for (const r of pdfRows.slice(0, 6)) {
      for (const it of r.items) {
        const s = words(it.str);
        if (/^Party$/iu.test(s)) partyColX = it.x - 16;
        if (/^First$/iu.test(s)) firstColX = it.x - 16;
        if (/^Address$/iu.test(s)) addrColX = it.x - 32;
        if (/^(?:Date|Year)$/iu.test(s)) dateColX = it.x - 8;
      }
    }

    for (const r of pdfRows) {
      const seatRaw = words(
        r.items
          .filter((i) => i.x < partyColX)
          .map((i) => i.str)
          .join(' '),
      );
      const partyPos = words(
        r.items
          .filter((i) => i.x >= partyColX && i.x < firstColX)
          .map((i) => i.str)
          .join(' '),
      );
      const nameRaw = words(
        r.items
          .filter((i) => i.x >= firstColX && i.x < addrColX)
          .map((i) => i.str)
          .join(' '),
      );
      const tailMeta = words(
        r.items
          .filter((i) => i.x >= dateColX)
          .map((i) => i.str)
          .join(' '),
      );
      if (
        !seatRaw ||
        !partyPos ||
        !nameRaw ||
        /^Precinct$/iu.test(seatRaw) ||
        VACANT_RE.test(nameRaw)
      ) {
        continue;
      }
      const pm = /^(Democratic|Democrat|Republican)\s+Committee(man|woman)$/iu.exec(partyPos);
      if (!pm?.[1] || !pm[2]) continue;
      const party: PartyKind = pm[1].toLowerCase().startsWith('dem') ? 'democratic' : 'republican';
      const role =
        pm[2].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman';

      const holder = cleanPartyHolder(nameRaw);
      if (!holder) continue;
      const selection = /appoint/iu.test(tailMeta) ? 'appointed' : 'elected';
      const dateM = /(\d{1,2}\/\d{1,2}\/20\d{2})/u.exec(tailMeta);
      const asOf = (dateM?.[1] ? parseClarityUsDate(dateM[1]) : null) ?? '2026-08-04';
      if (asOf < '2026-08-04') continue;

      const seat = titleCasePlace(seatRaw);
      const dedupe = `${party}|${role}|${seat.toLowerCase()}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = makePrecinctRow({
        directory: opts.key,
        county: opts.county,
        publisher: opts.publisher,
        party,
        role,
        seat,
        holder,
        selection,
        asOf,
        bodyPage: sourceUrl,
        sourceUrl,
        day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRoster(opts.key, sourceUrl, rows, 1);
}

// --- 4. Ford County (4 PDFs discovered from Election-Officer page) ---

export function extractFordPdfUrls(
  html: string,
): readonly { readonly party: PartyKind; readonly url: string }[] {
  const $ = load(html);
  const out: { readonly party: PartyKind; readonly url: string }[] = [];
  const seen = new Set<string>();
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const text = words($(el).text());
    if (!/DocumentCenter\/View\//iu.test(href)) continue;
    if (!/Committeemen|Committeewomen/iu.test(`${href} ${text}`)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, FORD_HUB);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname !== 'www.fordcounty.net') continue;
    if (seen.has(resolved.href)) continue;
    const isDem = /dem/iu.test(`${href} ${text}`);
    const isRep = /rep/iu.test(`${href} ${text}`);
    if (isDem === isRep) continue;
    seen.add(resolved.href);
    out.push({ party: isDem ? 'democratic' : 'republican', url: resolved.href });
  }
  return out;
}

export function parseFordPartyPages(
  party: PartyKind,
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): readonly DirectoryRow[] | null {
  if (!ksPartyRosterPeriod(day) || pages.length === 0) return null;
  const headText = groupPdfRows(pages[0] ?? [])
    .slice(0, 5)
    .map((r) => words(r.items.map((i) => i.str).join(' ')))
    .join(' ');
  if (!isFreshKsPartyTerm(`${headText} ${sourceUrl}`)) return null;

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let nameColX = 285;
  let addrColX = 365;

  for (const page of pages) {
    const pdfRows = groupPdfRows(page);
    for (const r of pdfRows.slice(0, 6)) {
      for (const it of r.items) {
        const s = words(it.str);
        if (/^NAME$/iu.test(s)) nameColX = it.x - 14;
        if (/^ADDRESS$/iu.test(s)) addrColX = it.x - 14;
      }
    }

    for (const r of pdfRows) {
      const leftText = words(
        r.items
          .filter((i) => i.x < nameColX)
          .map((i) => i.str)
          .join(' '),
      );
      const nameRaw = words(
        r.items
          .filter((i) => i.x >= nameColX && i.x < addrColX)
          .map((i) => i.str)
          .join(' '),
      );
      if (!leftText || !nameRaw || VACANT_RE.test(nameRaw)) continue;
      const lm = /^(.+?)\s+Commit+e{1,2}(man|woman)$/iu.exec(leftText);
      if (!lm?.[1] || !lm[2]) continue;

      const holder = cleanPartyHolder(nameRaw);
      if (!holder) continue;
      const role =
        lm[2].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman';
      const seat = words(lm[1].replace(/\bPrecint\b/giu, 'Precinct'));
      const dedupe = `${party}|${role}|${seat.toLowerCase()}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = makePrecinctRow({
        directory: SOURCE_IDS[3],
        county: 'Ford',
        publisher: 'Ford County Clerk',
        party,
        role,
        seat,
        holder,
        selection: 'elected',
        asOf: '2026-08-06',
        bodyPage: FORD_HUB,
        sourceUrl,
        day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return rows;
}

// --- 5. McPherson County (two-column Committeeman / Committeewoman PDFs dated 12/21/2026) ---

export function parseMcPhersonPartyPages(
  party: PartyKind,
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
  pdfModDate?: string | null,
): readonly DirectoryRow[] | null {
  if (!ksPartyRosterPeriod(day) || pages.length === 0) return null;
  const fullHead = pages
    .flatMap((p) => groupPdfRows(p))
    .map((r) => words(r.items.map((i) => i.str).join(' ')))
    .filter((l) => /202\d|McPherson County/iu.test(l))
    .slice(0, 10)
    .join(' ');
  if (!isFreshKsPartyTerm(fullHead, pdfModDate)) return null;

  const dateM = /\b(\d{1,2}\/\d{1,2}\/2026)\b/u.exec(fullHead);
  const asOf = (dateM?.[1] ? parseClarityUsDate(dateM[1]) : null) ?? '2026-12-21';

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentCity = '';
  let manX = 185;
  let womanX = 385;

  for (const page of pages) {
    const pdfRows = groupPdfRows(page, 3);
    for (const r of pdfRows) {
      const mIt = r.items.find((i) => /^Committeeman$/iu.test(words(i.str)));
      const wIt = r.items.find((i) => /^Committeewoman$/iu.test(words(i.str)));
      if (mIt && wIt) {
        manX = Math.min(manX, mIt.x - 50);
        womanX = Math.min(womanX, wIt.x - 45);
      }
    }

    for (let idx = 0; idx < pdfRows.length; idx++) {
      const r = pdfRows[idx];
      if (!r) continue;
      const lineText = words(r.items.map((i) => i.str).join(' '));
      if (
        /^(?:McPherson County|CHAIRMAN|Vice Chairman|Secretary|Treasurer|\(E\)|\(A\)|Page \d|\d{1,2}\/\d{1,2}\/20)/iu.test(
          lineText,
        )
      ) {
        const cityMatch =
          /\b((?:McPHERSON|LINDSBORG|MOUNDRIDGE|INMAN|CANTON|GALVA|MARQUETTE|WINDOM)\s+CITY|TOWNSHIPS)\b/iu.exec(
            lineText,
          );
        if (cityMatch?.[1]) {
          currentCity = /TOWNSHIPS/iu.test(cityMatch[1])
            ? ''
            : titleCasePlace(cityMatch[1].replace(/\s+CITY$/iu, ''));
        }
        continue;
      }
      if (
        /^(?:McPHERSON|LINDSBORG|MOUNDRIDGE|INMAN|CANTON|GALVA|MARQUETTE|WINDOM)\s+CITY$/iu.test(
          lineText,
        )
      ) {
        currentCity = titleCasePlace(lineText.replace(/\s+CITY$/iu, ''));
        continue;
      }
      if (/^TOWNSHIPS$/iu.test(lineText)) {
        currentCity = '';
        continue;
      }
      if (/^Committeeman\s+Committeewoman$/iu.test(lineText)) continue;

      const leftItems = r.items.filter((i) => i.x < manX);
      const manText = words(
        r.items
          .filter((i) => i.x >= manX && i.x < womanX)
          .map((i) => i.str)
          .join(' '),
      );
      const womanText = words(
        r.items
          .filter((i) => i.x >= womanX)
          .map((i) => i.str)
          .join(' '),
      );
      // Name lines end in standalone `E` (Elected) or `A` (Appointed); address lines sit below and lack that tag.
      const manMatch = /^(.+?)\s+([EA])$/u.exec(manText);
      const womanMatch = /^(.+?)\s+([EA])$/u.exec(womanText);
      if (!manMatch && !womanMatch) continue;

      // Precinct label appears on this row or on the row immediately below in the left margin.
      let seatRaw = words(leftItems.map((i) => i.str).join(' '));
      const nextLeft =
        idx + 1 < pdfRows.length &&
        pdfRows[idx + 1] &&
        Math.abs(r.y - (pdfRows[idx + 1]?.y ?? 0)) <= 18
          ? words(
              (pdfRows[idx + 1]?.items ?? [])
                .filter((i) => i.x < manX)
                .map((i) => i.str)
                .join(' '),
            )
          : '';
      if (!seatRaw) {
        seatRaw = nextLeft;
      } else if (/^City$/iu.test(seatRaw) && nextLeft) {
        seatRaw = nextLeft;
      } else if (nextLeft && /^Ward\b/iu.test(nextLeft) && !/^Ward\b/iu.test(seatRaw)) {
        seatRaw = `${seatRaw} ${nextLeft}`;
      }
      if (!seatRaw) continue;
      const seat = currentCity && /^Ward\b/iu.test(seatRaw) ? `${currentCity} ${seatRaw}` : seatRaw;

      const pairs: readonly (readonly [
        RegExpExecArray | null,
        'Precinct Committeeman' | 'Precinct Committeewoman',
      ])[] = [
        [manMatch, 'Precinct Committeeman'],
        [womanMatch, 'Precinct Committeewoman'],
      ];
      for (const [m, role] of pairs) {
        if (!m?.[1] || !m[2]) continue;
        const holder = cleanPartyHolder(m[1]);
        if (!holder) continue;
        const dedupe = `${party}|${role}|${seat.toLowerCase()}|${partyPersonId(holder)}`;
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        const row = makePrecinctRow({
          directory: SOURCE_IDS[4],
          county: 'McPherson',
          publisher: 'McPherson County Clerk',
          party,
          role,
          seat,
          holder,
          selection: m[2] === 'A' ? 'appointed' : 'elected',
          asOf,
          bodyPage: sourceUrl,
          sourceUrl,
          day,
        });
        if (!rowCarriesContact(row)) rows.push(row);
      }
    }
  }
  return rows.length > 0 ? rows : null;
}

// --- 6. Riley County (Democratic & Republican PDFs) ---

export function parseRileyPartyPages(
  party: PartyKind,
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
  pdfModDate?: string | null,
): readonly DirectoryRow[] | null {
  if (!ksPartyRosterPeriod(day) || pages.length === 0) return null;
  const allMetaText = pages
    .flatMap((p) => groupPdfRows(p))
    .map((r) => words(r.items.map((i) => i.str).join(' ')))
    .filter((l) => /Updated|202\d/iu.test(l))
    .join(' ');
  if (!isFreshKsPartyTerm(allMetaText, pdfModDate)) return null;

  const updM = /Updated\s+(\d{1,2}-\d{1,2}-20\d{2})/iu.exec(allMetaText);
  const asOf =
    (updM?.[1] ? parseClarityUsDate(updM[1].replaceAll('-', '/')) : null) ?? '2026-10-19';

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    const pdfRows = groupPdfRows(page);
    let distColX = 158;
    let partyColX = 285;
    let fnameColX = 345;
    let addrColX = 485;
    const statusColX = 1020;
    for (const r of pdfRows.slice(0, 6)) {
      for (const it of r.items) {
        const s = words(it.str);
        if (/^District$/iu.test(s)) distColX = it.x - 6;
        if (/^Party$/iu.test(s)) partyColX = it.x - 6;
        if (/^Fname$/iu.test(s)) fnameColX = it.x - 6;
        if (/^Address$/iu.test(s)) addrColX = it.x - 6;
      }
    }

    for (const r of pdfRows) {
      const posText = words(
        r.items
          .filter((i) => i.x < distColX)
          .map((i) => i.str)
          .join(' '),
      );
      const pm = /^Prec\.?\s*Comm\.?\s*(Man|Woman)$/iu.exec(posText);
      if (!pm?.[1]) continue;

      const seat = words(
        r.items
          .filter((i) => i.x >= distColX && i.x < partyColX)
          .map((i) => i.str)
          .join(' '),
      );
      const nameRaw = words(
        r.items
          .filter((i) => i.x >= fnameColX && i.x < addrColX)
          .map((i) => i.str)
          .join(' '),
      );
      const statusText = words(
        r.items
          .filter((i) => i.x >= statusColX)
          .map((i) => i.str)
          .join(' '),
      );
      if (!seat || !nameRaw || VACANT_RE.test(nameRaw)) continue;

      const holder = cleanPartyHolder(nameRaw);
      if (!holder) continue;
      const role =
        pm[1].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman';
      const dedupe = `${party}|${role}|${seat.toLowerCase()}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = makePrecinctRow({
        directory: SOURCE_IDS[5],
        county: 'Riley',
        publisher: 'Riley County Clerk',
        party,
        role,
        seat,
        holder,
        selection: /appoint/iu.test(statusText) ? 'appointed' : 'elected',
        asOf,
        bodyPage: sourceUrl,
        sourceUrl,
        day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return rows.length > 0 ? rows : null;
}

// --- 7. Atchison County (Democratic & Republican 2026 PDFs) ---

export function parseAtchisonPartyPages(
  party: PartyKind,
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
  pdfModDate?: string | null,
): readonly DirectoryRow[] | null {
  if (!ksPartyRosterPeriod(day) || pages.length === 0) return null;
  if (!isFreshKsPartyTerm(sourceUrl, pdfModDate)) return null;

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let curRole: 'Precinct Committeeman' | 'Precinct Committeewoman' = 'Precinct Committeewoman';

  for (const page of pages) {
    const pdfRows = groupPdfRows(page);
    let addrColX = 205;
    for (const r of pdfRows) {
      const addrIt = r.items.find((i) => /^Address$/iu.test(words(i.str)));
      if (addrIt) {
        addrColX = Math.min(addrColX, addrIt.x - 45);
        break;
      }
    }

    for (const r of pdfRows) {
      const col1 = words(
        r.items
          .filter((i) => i.x < addrColX)
          .map((i) => i.str)
          .join(' '),
      );
      if (!col1) continue;
      if (/^PRECINCT\s+COMMITTEEWOMAN$/iu.test(col1)) {
        curRole = 'Precinct Committeewoman';
        continue;
      }
      if (/^PRECINCT\s+COMMITTEEMAN$/iu.test(col1)) {
        curRole = 'Precinct Committeeman';
        continue;
      }
      const m = /^(.+?)\s*\(([^)]+)\)$/u.exec(col1);
      if (!m?.[1] || !m[2]) continue;
      const holder = cleanPartyHolder(m[1]);
      const seat = words(m[2]);
      if (!holder || !seat) continue;
      const dedupe = `${party}|${curRole}|${seat.toLowerCase()}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = makePrecinctRow({
        directory: SOURCE_IDS[6],
        county: 'Atchison',
        publisher: 'Atchison County Clerk',
        party,
        role: curRole,
        seat,
        holder,
        selection: 'elected',
        asOf: '2026-08-04',
        bodyPage: sourceUrl,
        sourceUrl,
        day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return rows.length > 0 ? rows : null;
}

// --- 8. Thomas County (HTML tables with Term Ends column) ---

export function parseThomasCountyHtml(html: string, sourceUrl: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[7];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!ksPartyRosterPeriod(day)) return invalid;

  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('table').each((_, table) => {
    const caption = words($(table).prevAll('h2, h3, h4, p, strong').first().text());
    const headers = $(table)
      .find('tr')
      .first()
      .find('th, td')
      .toArray()
      .map((c) => words($(c).text()).toLowerCase());
    const posIdx = headers.findIndex((h) => h === 'position');
    const nameIdx = headers.findIndex((h) => h === 'name');
    const termIdx = headers.findIndex((h) => h.includes('term'));
    const wardIdx = headers.findIndex((h) => h === 'ward' || h === 'precinct');
    if (posIdx < 0 || nameIdx < 0 || termIdx < 0) return;

    $(table)
      .find('tr')
      .slice(1)
      .each((__, tr) => {
        const cells = $(tr)
          .find('td, th')
          .toArray()
          .map((c) => words($(c).text()));
        const pos = cells[posIdx] ?? '';
        const nameRaw = cells[nameIdx] ?? '';
        const termRaw = cells[termIdx] ?? '';
        const wardVal = wardIdx >= 0 ? (cells[wardIdx] ?? '') : '';

        if (!pos || !nameRaw || VACANT_RE.test(nameRaw)) return;
        // Freshness guard: only accept rows whose printed Term Ends is 2028 or later.
        if (!/\b2028\b/u.test(termRaw)) return;

        const pm = /^(DEM|REP)\s*-\s*Committee(man|woman)$/iu.exec(pos);
        if (!pm?.[1] || !pm[2]) return;
        const party: PartyKind = pm[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
        const role =
          pm[2].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman';

        const cleanedName = words(nameRaw.replace(/\([^)]*\)/gu, ' '));
        const holder = cleanPartyHolder(cleanedName);
        if (!holder) return;

        const seat = wardVal
          ? `${caption ? `${caption.replace(/\s+Wards$/iu, '')} ` : ''}Ward ${wardVal}`
          : caption;
        if (!seat) return;
        const dedupe = `${party}|${role}|${seat.toLowerCase()}|${partyPersonId(holder)}`;
        if (seen.has(dedupe)) return;
        seen.add(dedupe);

        const row = makePrecinctRow({
          directory: key,
          county: 'Thomas',
          publisher: 'Thomas County Clerk',
          party,
          role,
          seat,
          holder,
          selection: 'elected',
          asOf: '2026-08-04',
          bodyPage: sourceUrl,
          sourceUrl,
          day,
        });
        if (!rowCarriesContact(row)) rows.push(row);
      });
  });

  return finalizeRoster(key, sourceUrl, rows, 1);
}

// --- 9. Chase County (PDF discovered from Elections page) ---

export function extractChasePdfUrl(html: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const text = words($(el).text());
    if (/Committeemen/iu.test(text) || /PrecinctCommittee/iu.test(href)) {
      try {
        const resolved = new URL(href, CHASE_HUB);
        if (resolved.protocol === 'https:' && resolved.hostname === 'chasecountyks.com') {
          return resolved.href;
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}

export function parseChasePartyPages(
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[8];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!ksPartyRosterPeriod(day) || pages.length === 0) return invalid;

  const headText = groupPdfRows(pages[0] ?? [])
    .slice(0, 4)
    .map((r) => words(r.items.map((i) => i.str).join(' ')))
    .join(' ');
  if (!isFreshKsPartyTerm(headText)) return invalid;

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let party: PartyKind = /Democratic/iu.test(headText) ? 'democratic' : 'republican';
  let currentTownship = '';

  for (const page of pages) {
    const pdfRows = groupPdfRows(page);
    for (const r of pdfRows) {
      const fullLine = words(r.items.map((i) => i.str).join(' '));
      if (/Democratic\s+Precinct\s+Committeemen/iu.test(fullLine)) {
        party = 'democratic';
        continue;
      }
      if (/Republican\s+Precinct\s+Committeemen/iu.test(fullLine)) {
        party = 'republican';
        continue;
      }
      const twp = words(
        r.items
          .filter((i) => i.x < 55)
          .map((i) => i.str)
          .join(' '),
      );
      if (twp && !/^Township$/iu.test(twp)) currentTownship = twp;

      const roleCell = words(
        r.items
          .filter((i) => i.x >= 55 && i.x < 190)
          .map((i) => i.str)
          .join(' '),
      );
      const rm = /Committee(man|woman)/iu.exec(roleCell);
      if (!rm?.[1] || !currentTownship) continue;

      const nameRaw = words(
        r.items
          .filter((i) => i.x >= 190 && i.x < 292)
          .map((i) => i.str)
          .join(' '),
      );
      if (!nameRaw || VACANT_RE.test(nameRaw)) continue;
      const holder = cleanPartyHolder(nameRaw);
      if (!holder) continue;

      const role =
        rm[1].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman';
      const seat = `${currentTownship} Township`;
      const dedupe = `${party}|${role}|${seat.toLowerCase()}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = makePrecinctRow({
        directory: key,
        county: 'Chase',
        publisher: 'Chase County Clerk',
        party,
        role,
        seat,
        holder,
        selection: 'elected',
        asOf: '2026-08-04',
        bodyPage: CHASE_HUB,
        sourceUrl,
        day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRoster(key, sourceUrl, rows, 1);
}

// --- 11. Kansas Democratic Party County Chairs (statewide HTML, named + vacant) ---

export function parseKansasDemCountyChairsHtml(
  html: string,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[10];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!ksPartyRosterPeriod(day)) return invalid;

  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('h2').each((_, h2) => {
    const heading = words($(h2).text());
    const cm = /^([A-Za-z][A-Za-z\s.'-]+?)\s+County$/iu.exec(heading);
    if (!cm?.[1]) return;
    const county = words(cm[1]);
    const countyKey = county.toLowerCase();
    if (seen.has(countyKey)) return;

    const infoDiv = $(h2).next('div');
    if (infoDiv.length === 0) return;
    const paragraphs = infoDiv
      .find('p')
      .toArray()
      .map((p) => words($(p).text()));

    const vacantLine = paragraphs.find((p) => /^Chair\s+position\s+vacant$/iu.test(p));
    const chairLine = paragraphs.find((p) => /^Chair:\s*/iu.test(p));
    if (!vacantLine && !chairLine) return;
    seen.add(countyKey);

    if (vacantLine) {
      const row = directoryRow({
        directory: key,
        unit: {
          state: 'KS',
          kind: null,
          name: `${county} County Democratic Party`,
          county: `${county} County`,
        },
        officeTitle: 'County Chair',
        bodyName: `${county} County Democratic Party Central Committee`,
        seat: `${county} County`,
        holder: null,
        role: 'Vacant',
        party: 'democratic',
        bodyPage: sourceUrl,
        sourceUrl,
        quote: ['Kansas Democratic Party', `${county} County`, 'Chair position vacant'].join(SEP),
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
      return;
    }

    const rawName = words((chairLine ?? '').replace(/^Chair:\s*/iu, ''));
    if (!rawName || VACANT_RE.test(rawName)) return;
    const holder = cleanPartyHolder(rawName);
    if (!holder) return;

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'KS',
        kind: null,
        name: `${county} County Democratic Party`,
        county: `${county} County`,
      },
      officeTitle: 'County Chair',
      bodyName: `${county} County Democratic Party Central Committee`,
      seat: `${county} County`,
      holder,
      role: 'County Chair',
      party: 'democratic',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Kansas Democratic Party', `${county} County Chair`, holder.full].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  });

  return finalizeRoster(key, sourceUrl, rows, 1);
}

// --- Network Readers (strictly transient in-memory streaming; raw rosters with residential addresses never touch the bucket) ---

type TransientBytes =
  { readonly kind: 'ok'; readonly bytes: Uint8Array; readonly finalUrl: string } | FetchFailure;

async function streamTransientKs(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<TransientBytes> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'KS',
      class: 'adapter',
      transientStream: true,
      maxBytes,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.aborted || result.status !== 200 || total > maxBytes) {
    return { kind: 'fetch_error', url };
  }
  return { kind: 'ok', bytes: Buffer.concat(parts), finalUrl: result.finalUrl };
}

async function fetchPdf(
  ctx: RunContext,
  directory: KsPartyRosterKey,
  url: string,
  readItems: PdfItemsReader,
): Promise<
  | {
      readonly pages: readonly (readonly PdfItem[])[];
      readonly finalUrl: string;
      readonly modDate: string | null;
    }
  | DirectoryRead
> {
  const res = await streamTransientKs(ctx, url, MAX_PDF_BYTES);
  if (res.kind !== 'ok') return readFailure(directory, res);
  if (Buffer.from(res.bytes.slice(0, 5)).toString('ascii') !== '%PDF-') {
    return { kind: 'format', directory, url: res.finalUrl };
  }
  try {
    return {
      pages: await readItems(res.bytes),
      finalUrl: res.finalUrl,
      modDate: extractPdfMetaDate(res.bytes),
    };
  } catch {
    return { kind: 'format', directory, url: res.finalUrl };
  }
}

export async function readKsShawneePrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!ksPartyRosterPeriod(ctx.today))
    return { kind: 'not_found', directory: key, url: SHAWNEE_HUB };
  const hub = await streamTransientKs(ctx, SHAWNEE_HUB, MAX_HTML_BYTES);
  if (hub.kind !== 'ok') return readFailure(key, hub);
  const urls = extractShawneePdfUrls(new TextDecoder('utf-8').decode(hub.bytes));
  if (!urls.democratic && !urls.republican)
    return { kind: 'format', directory: key, url: SHAWNEE_HUB };
  const allRows: DirectoryRow[] = [];
  let docs = 1;
  for (const [party, url] of [
    ['democratic', urls.democratic],
    ['republican', urls.republican],
  ] as const) {
    if (!url) continue;
    const fetched = await fetchPdf(ctx, key, url, deps.pdfItems ?? pdfItems);
    if (!('pages' in fetched)) return fetched;
    docs++;
    const parsed = parseShawneePartyPages(party, fetched.pages, fetched.finalUrl, ctx.today);
    if (parsed) allRows.push(...parsed);
  }
  return finalizeRoster(key, SHAWNEE_HUB, allRows, docs);
}

export async function readKsHarveyPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  if (!ksPartyRosterPeriod(ctx.today))
    return { kind: 'not_found', directory: key, url: HARVEY_HUB };
  const hub = await streamTransientKs(ctx, HARVEY_HUB, MAX_HTML_BYTES);
  if (hub.kind !== 'ok') return readFailure(key, hub);
  const urls = extractHarveyPdfUrls(new TextDecoder('utf-8').decode(hub.bytes));
  if (!urls.democratic && !urls.republican)
    return { kind: 'format', directory: key, url: HARVEY_HUB };
  const allRows: DirectoryRow[] = [];
  let docs = 1;
  for (const [party, url] of [
    ['democratic', urls.democratic],
    ['republican', urls.republican],
  ] as const) {
    if (!url) continue;
    const fetched = await fetchPdf(ctx, key, url, deps.pdfItems ?? pdfItems);
    if (!('pages' in fetched)) return fetched;
    docs++;
    const parsed = parseHarveyPartyPages(party, fetched.pages, fetched.finalUrl, ctx.today);
    if (parsed) allRows.push(...parsed);
  }
  return finalizeRoster(key, HARVEY_HUB, allRows, docs);
}

export async function readKsSumnerPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[2];
  if (!ksPartyRosterPeriod(ctx.today))
    return { kind: 'not_found', directory: key, url: SUMNER_PDF };
  const fetched = await fetchPdf(ctx, key, SUMNER_PDF, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseKsElvisRosterPages(
    { key, county: 'Sumner', publisher: 'Sumner County Clerk' },
    fetched.pages,
    fetched.finalUrl,
    ctx.today,
    fetched.modDate,
  );
}

export async function readKsFordPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[3];
  if (!ksPartyRosterPeriod(ctx.today)) return { kind: 'not_found', directory: key, url: FORD_HUB };
  const hub = await streamTransientKs(ctx, FORD_HUB, MAX_HTML_BYTES);
  if (hub.kind !== 'ok') return readFailure(key, hub);
  const links = extractFordPdfUrls(new TextDecoder('utf-8').decode(hub.bytes));
  if (links.length === 0) return { kind: 'format', directory: key, url: FORD_HUB };
  const allRows: DirectoryRow[] = [];
  let docs = 1;
  for (const link of links) {
    const fetched = await fetchPdf(ctx, key, link.url, deps.pdfItems ?? pdfItems);
    if (!('pages' in fetched)) return fetched;
    docs++;
    const parsed = parseFordPartyPages(link.party, fetched.pages, fetched.finalUrl, ctx.today);
    if (parsed) allRows.push(...parsed);
  }
  return finalizeRoster(key, FORD_HUB, allRows, docs);
}

export async function readKsMcPhersonPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[4];
  if (!ksPartyRosterPeriod(ctx.today))
    return { kind: 'not_found', directory: key, url: MCPHERSON_DEM_PDF };
  const allRows: DirectoryRow[] = [];
  let docs = 0;
  for (const [party, url] of [
    ['democratic', MCPHERSON_DEM_PDF],
    ['republican', MCPHERSON_REP_PDF],
  ] as const) {
    const fetched = await fetchPdf(ctx, key, url, deps.pdfItems ?? pdfItems);
    if (!('pages' in fetched)) return fetched;
    docs++;
    const parsed = parseMcPhersonPartyPages(
      party,
      fetched.pages,
      fetched.finalUrl,
      ctx.today,
      fetched.modDate,
    );
    if (parsed) allRows.push(...parsed);
  }
  return finalizeRoster(key, MCPHERSON_DEM_PDF, allRows, docs);
}

export async function readKsRileyPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[5];
  if (!ksPartyRosterPeriod(ctx.today))
    return { kind: 'not_found', directory: key, url: RILEY_DEM_PDF };
  const allRows: DirectoryRow[] = [];
  let docs = 0;
  for (const [party, url] of [
    ['democratic', RILEY_DEM_PDF],
    ['republican', RILEY_REP_PDF],
  ] as const) {
    const fetched = await fetchPdf(ctx, key, url, deps.pdfItems ?? pdfItems);
    if (!('pages' in fetched)) return fetched;
    docs++;
    const parsed = parseRileyPartyPages(
      party,
      fetched.pages,
      fetched.finalUrl,
      ctx.today,
      fetched.modDate,
    );
    if (parsed) allRows.push(...parsed);
  }
  return finalizeRoster(key, RILEY_DEM_PDF, allRows, docs);
}

export async function readKsAtchisonPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[6];
  if (!ksPartyRosterPeriod(ctx.today))
    return { kind: 'not_found', directory: key, url: ATCHISON_DEM_PDF };
  const allRows: DirectoryRow[] = [];
  let docs = 0;
  for (const [party, url] of [
    ['democratic', ATCHISON_DEM_PDF],
    ['republican', ATCHISON_REP_PDF],
  ] as const) {
    const fetched = await fetchPdf(ctx, key, url, deps.pdfItems ?? pdfItems);
    if (!('pages' in fetched)) return fetched;
    docs++;
    const parsed = parseAtchisonPartyPages(
      party,
      fetched.pages,
      fetched.finalUrl,
      ctx.today,
      fetched.modDate,
    );
    if (parsed) allRows.push(...parsed);
  }
  return finalizeRoster(key, ATCHISON_DEM_PDF, allRows, docs);
}

export async function readKsThomasPrecinctCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[7];
  if (!ksPartyRosterPeriod(ctx.today))
    return { kind: 'not_found', directory: key, url: THOMAS_HTML };
  const res = await streamTransientKs(ctx, THOMAS_HTML, MAX_HTML_BYTES);
  if (res.kind !== 'ok') return readFailure(key, res);
  return parseThomasCountyHtml(new TextDecoder('utf-8').decode(res.bytes), res.finalUrl, ctx.today);
}

export async function readKsChasePrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[8];
  if (!ksPartyRosterPeriod(ctx.today)) return { kind: 'not_found', directory: key, url: CHASE_HUB };
  const hub = await streamTransientKs(ctx, CHASE_HUB, MAX_HTML_BYTES);
  if (hub.kind !== 'ok') return readFailure(key, hub);
  const pdfUrl = extractChasePdfUrl(new TextDecoder('utf-8').decode(hub.bytes));
  if (!pdfUrl) return { kind: 'format', directory: key, url: CHASE_HUB };
  const fetched = await fetchPdf(ctx, key, pdfUrl, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseChasePartyPages(fetched.pages, fetched.finalUrl, ctx.today);
}

export async function readKsStevensPrecinctCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[9];
  if (!ksPartyRosterPeriod(ctx.today))
    return { kind: 'not_found', directory: key, url: STEVENS_PDF };
  const fetched = await fetchPdf(ctx, key, STEVENS_PDF, deps.pdfItems ?? pdfItems);
  if (!('pages' in fetched)) return fetched;
  return parseKsElvisRosterPages(
    { key, county: 'Stevens', publisher: 'Stevens County Clerk' },
    fetched.pages,
    fetched.finalUrl,
    ctx.today,
    fetched.modDate,
  );
}

export async function readKsDemocraticCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[10];
  if (!ksPartyRosterPeriod(ctx.today))
    return { kind: 'not_found', directory: key, url: KANSAS_DEMS_COUNTIES };
  const res = await streamTransientKs(ctx, KANSAS_DEMS_COUNTIES, MAX_HTML_BYTES);
  if (res.kind !== 'ok') return readFailure(key, res);
  return parseKansasDemCountyChairsHtml(
    new TextDecoder('utf-8').decode(res.bytes),
    res.finalUrl,
    ctx.today,
  );
}
