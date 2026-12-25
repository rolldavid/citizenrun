// Missouri Secretary of State Official Roster PDF reader.
// Discovers the current Missouri Roster PDF edition from the Secretary of State's publications
// page (falling back to the 2025-2026 edition URL), streams the PDF strictly in memory, and
// extracts statewide executive officials, appellate and circuit/associate circuit judges, and
// county officials while dropping office addresses, PO boxes, phone numbers, and emails.
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { parseRosterPerson, titleCasePlace } from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, failureOf, readFailure, words } from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  FetchFailure,
} from './types.ts';

export const SOURCE_IDS = ['mo-sos-roster'] as const;

export const MO_SOS_ROSTER_INDEX_URL = 'https://www.sos.mo.gov/publications/moroster';
export const MO_SOS_ROSTER_DEFAULT_PDF_URL =
  'https://www.sos.mo.gov/CMSImages/Publications/MORoster/2025-2026_MO_Roster.pdf';

export const MO_SOS_ROSTER: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MO',
  name: 'Missouri Secretary of State Official Roster (Statewide, Judicial, and County Officials)',
  publisher: 'Missouri Secretary of State',
  url: MO_SOS_ROSTER_INDEX_URL,
  hosts: ['www.sos.mo.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.sos.mo.gov/ipolicy',
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'party', 'selection'],
  notes:
    'Discovers the current Missouri Roster PDF from the Secretary of State publications page and streams it in memory to extract sitting statewide executive officials, Supreme Court and Court of Appeals judges, Circuit and Associate Circuit judges across all 46 judicial circuits, and county officials while stripping all contact fields.',
};

const MAX_INDEX_BYTES = 1_500_000;
const MAX_PDF_BYTES = 20_000_000;
const SAME_LINE_PT = 3.0;
const IsoDateSchema = z.iso.date();

const DIVIDED_CIRCUITS: ReadonlySet<number> = new Set([
  5, 11, 13, 17, 20, 23, 24, 25, 26, 29, 32, 38, 42, 43,
]);

export type MoRosterPdfItem = {
  readonly x: number;
  readonly y: number;
  readonly fontName: string;
  readonly str: string;
};

type GroupedLine = {
  readonly y: number;
  readonly firstX: number;
  readonly firstFont: string;
  readonly text: string;
};

const STATEWIDE_TITLES: ReadonlyMap<string, string> = new Map([
  ['governor', 'Governor'],
  ['lieutenant governor', 'Lieutenant Governor'],
  ['secretary of state', 'Secretary of State'],
  ['state auditor', 'State Auditor'],
  ['state treasurer', 'State Treasurer'],
  ['attorney general', 'Attorney General'],
]);

const COUNTY_TITLES: ReadonlyMap<string, string> = new Map([
  ['presiding commissioner', 'Presiding Commissioner'],
  ['commissioner, first district', 'Commissioner, District 1'],
  ['commissioner, second district', 'Commissioner, District 2'],
  ['commissioner, eastern district', 'Commissioner, Eastern District'],
  ['commissioner, western district', 'Commissioner, Western District'],
  ['commissioner, northern district', 'Commissioner, Northern District'],
  ['commissioner, southern district', 'Commissioner, Southern District'],
  ['clerk county commission', 'Clerk of the County Commission'],
  ['county clerk', 'Clerk of the County Commission'],
  ['clerk circuit court', 'Circuit Clerk'],
  ['circuit clerk', 'Circuit Clerk'],
  ['recorder of deeds', 'Recorder of Deeds'],
  ['prosecuting attorney', 'Prosecuting Attorney'],
  ['sheriff', 'Sheriff'],
  ['assessor', 'Assessor'],
  ['collector of revenue', 'Collector of Revenue'],
  ['collector-treasurer', 'Collector-Treasurer'],
  ['treasurer', 'Treasurer'],
  ['auditor', 'Auditor'],
  ['coroner', 'Coroner'],
  ['public administrator', 'Public Administrator'],
  ['county surveyor', 'County Surveyor'],
]);

// Non-charter first- and second-class counties elect treasurers in presidential years
// (RSMo 54.010.2); third- and fourth-class counties elect them in midterm years (RSMo 54.010.3).
const PRESIDENTIAL_TREASURER_COUNTIES: ReadonlySet<string> = new Set([
  'Boone County',
  'Buchanan County',
  'Callaway County',
  'Camden County',
  'Cape Girardeau County',
  'Cass County',
  'Christian County',
  'Cole County',
  'Franklin County',
  'Greene County',
  'Jasper County',
  'Lincoln County',
  'Newton County',
  'Platte County',
  'St. Francois County',
  'Taney County',
]);

const PRESIDENTIAL_COUNTY_TITLES: ReadonlySet<string> = new Set([
  'Sheriff',
  'Coroner',
  'County Surveyor',
  'Public Administrator',
  'Commissioner, District 1',
  'Commissioner, District 2',
  'Commissioner, Eastern District',
  'Commissioner, Western District',
  'Commissioner, Northern District',
  'Commissioner, Southern District',
]);

const MIDTERM_COUNTY_TITLES: ReadonlySet<string> = new Set([
  'Circuit Clerk',
  'Clerk of the County Commission',
  'Presiding Commissioner',
  'Recorder of Deeds',
]);

/** Extracts the edition end year from a Missouri Roster PDF URL (defaults to 2026). */
export function rosterEditionEndYear(sourceUrl: string): number {
  const span = /(20\d\d)-(20\d\d)/u.exec(sourceUrl);
  if (span?.[2]) return Number.parseInt(span[2], 10);
  const years = [...sourceUrl.matchAll(/(20\d\d)/gu)].map((m) => Number.parseInt(m[1] ?? '0', 10));
  return years.length > 0 ? Math.max(...years) : 2026;
}

/**
 * Returns the latest date on which a row from a Missouri Roster PDF edition may be emitted as
 * current, matching Missouri statutory county, statewide, and judicial term cycles so outgoing
 * officials are never stamped as current after their term ends.
 */
export function rosterRoleStop(
  officeTitle: string,
  county: string | null,
  editionEndYear: number,
): string | null {
  if (editionEndYear !== 2026) {
    return editionEndYear > 2026 ? `${String(editionEndYear)}-12-31` : null;
  }
  if (officeTitle === 'Assessor') return '2029-08-31';
  if (PRESIDENTIAL_COUNTY_TITLES.has(officeTitle)) return '2028-12-31';
  if (officeTitle === 'Treasurer') {
    return county !== null && PRESIDENTIAL_TREASURER_COUNTIES.has(county)
      ? '2028-12-31'
      : '2026-12-31';
  }
  if (officeTitle === 'Prosecuting Attorney') {
    return county === 'Jackson County' ? '2028-12-31' : '2026-12-31';
  }
  if (officeTitle === 'Collector of Revenue' || officeTitle === 'Collector-Treasurer') {
    return '2027-02-28';
  }
  if (officeTitle === 'Auditor') return '2027-01-03';
  if (MIDTERM_COUNTY_TITLES.has(officeTitle)) return '2026-12-31';
  if (officeTitle === 'State Auditor') return '2027-01-11';
  if (
    officeTitle === 'Governor' ||
    officeTitle === 'Lieutenant Governor' ||
    officeTitle === 'Secretary of State' ||
    officeTitle === 'State Treasurer' ||
    officeTitle === 'Attorney General'
  ) {
    return '2029-01-08';
  }
  if (
    officeTitle.startsWith('Judge, ') ||
    officeTitle.startsWith('Circuit Judge, ') ||
    officeTitle.startsWith('Associate Circuit Judge, ')
  ) {
    return '2026-12-31';
  }
  return null;
}

/** True when `day` falls within the valid active window of the given Missouri Roster row. */
export function inRosterPeriod(
  day: string,
  officeTitle: string,
  county: string | null,
  editionEndYear: number,
): boolean {
  if (editionEndYear === 2026 && day < '2025-01-01') return false;
  const stop = rosterRoleStop(officeTitle, county, editionEndYear);
  return stop !== null && day <= stop;
}

const PARTY_TAG_RE = /\(([DRI])\)\s*$/u;
const CIRCUIT_PREFIX_RE = /^No\.\s*(\d+),\s*(.+)$/u;
const CIRCUIT_ENTRY_RE = /^([^,(]+?)(?:,\s*Div\.\s*(\d+))?,\s*\(([A-Za-z][^)]*)\)/u;
const APPELLATE_LINE_RE =
  /^(?:(Chief\s+(?:Justice|Judge)|Presiding\s+Judge|Judge|Justice)\s+)?(.+?)(?:\s*\((?:Chief\s+(?:Justice|Judge)|Judge|Justice)\))?$/u;

function parsePartyCode(code: string | undefined): string | null {
  if (code === 'D') return 'Democratic';
  if (code === 'R') return 'Republican';
  if (code === 'I') return 'Independent';
  return null;
}

function groupPageLines(items: readonly MoRosterPdfItem[]): GroupedLine[] {
  const nonEmpty = items
    .filter((it) => words(it.str) !== '')
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const buckets: MoRosterPdfItem[][] = [];
  for (const item of nonEmpty) {
    const existing = buckets.find((b) => Math.abs((b[0]?.y ?? 0) - item.y) <= SAME_LINE_PT);
    if (existing) existing.push(item);
    else buckets.push([item]);
  }
  return buckets.map((bucket) => {
    bucket.sort((a, b) => a.x - b.x);
    return {
      y: bucket[0]?.y ?? 0,
      firstX: bucket[0]?.x ?? 0,
      firstFont: bucket[0]?.fontName ?? '',
      text: words(bucket.map((it) => it.str).join(' ')),
    };
  });
}

function normalizeMoCounty(raw: string): { readonly name: string; readonly isCity: boolean } {
  const cleaned = words(raw);
  if (/^St\.?\s*Louis\s+City$/iu.test(cleaned) || /^City\s+of\s+St\.?\s*Louis$/iu.test(cleaned)) {
    return { name: 'City of St. Louis', isCity: true };
  }
  const base = titleCasePlace(cleaned.replace(/\s+County$/iu, ''));
  return { name: `${base} County`, isCity: false };
}

/**
 * Discovers the newest official Missouri Roster PDF URL from the Secretary of State's Roster page.
 * Restricts candidates to `https://www.sos.mo.gov/...` and selects the highest edition year.
 */
export function discoverMoRosterPdfUrl(
  html: string,
  baseUrl: string = MO_SOS_ROSTER_INDEX_URL,
): string | null {
  const $ = load(html);
  const candidates: Array<{ readonly url: string; readonly yearScore: number }> = [];
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href')?.trim();
    if (!href) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== 'www.sos.mo.gov') {
      continue;
    }
    if (
      !/MO_Roster\.pdf$/iu.test(resolved.pathname) &&
      !/roster[^/]*\.pdf$/iu.test(resolved.pathname)
    ) {
      continue;
    }
    const years = [...resolved.pathname.matchAll(/(20\d\d)/gu)].map((m) =>
      Number.parseInt(m[1] ?? '0', 10),
    );
    const yearScore = years.length > 0 ? Math.max(...years) : 0;
    candidates.push({ url: resolved.toString(), yearScore });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.yearScore - a.yearScore || byteOrder(b.url, a.url));
  return candidates[0]?.url ?? null;
}

type RosterSection =
  | 'none'
  | 'executive'
  | 'supreme'
  | 'appeals_eastern'
  | 'appeals_southern'
  | 'appeals_western'
  | 'circuit'
  | 'county';

function detectSectionHeader(text: string): RosterSection | null {
  if (
    /^Missouri\s+Executive\s+Officials\b|^Executive\s+Branch\b|^Statewide\s+Officials\b/iu.test(
      text,
    )
  ) {
    return 'executive';
  }
  if (/^Supreme\s+Court\s+of\s+Missouri\b/iu.test(text)) return 'supreme';
  if (/^Missouri\s+Court\s+of\s+Appeals[,\s—–-]+Eastern\s+District\b/iu.test(text)) {
    return 'appeals_eastern';
  }
  if (/^Missouri\s+Court\s+of\s+Appeals[,\s—–-]+Southern\s+District\b/iu.test(text)) {
    return 'appeals_southern';
  }
  if (/^Missouri\s+Court\s+of\s+Appeals[,\s—–-]+Western\s+District\b/iu.test(text)) {
    return 'appeals_western';
  }
  if (/^Circuit\s+and\s+Associate\s+Circuit\s+Judges\b/iu.test(text)) return 'circuit';
  if (/^County\s+Officials\b/iu.test(text)) return 'county';
  if (
    /^Alphabetical\s+List\s+of\s+Missouri\s+Judges\b|^Classification\s+of\s+Municipalities\b|^Missouri\s+General\s+Assembly\b/iu.test(
      text,
    )
  ) {
    return 'none';
  }
  return null;
}

const APPELLATE_SECTION_META: Readonly<
  Record<
    'supreme' | 'appeals_eastern' | 'appeals_southern' | 'appeals_western',
    { readonly officeTitle: string; readonly bodyName: string; readonly defaultRole: string }
  >
> = {
  supreme: {
    officeTitle: 'Judge, Supreme Court of Missouri',
    bodyName: 'Supreme Court of Missouri',
    defaultRole: 'Judge',
  },
  appeals_eastern: {
    officeTitle: 'Judge, Missouri Court of Appeals, Eastern District',
    bodyName: 'Missouri Court of Appeals, Eastern District',
    defaultRole: 'Judge',
  },
  appeals_southern: {
    officeTitle: 'Judge, Missouri Court of Appeals, Southern District',
    bodyName: 'Missouri Court of Appeals, Southern District',
    defaultRole: 'Judge',
  },
  appeals_western: {
    officeTitle: 'Judge, Missouri Court of Appeals, Western District',
    bodyName: 'Missouri Court of Appeals, Western District',
    defaultRole: 'Judge',
  },
};

const CONTACT_LINE_RE =
  /^(?:P\.?\s*O\.?\s*Box|\d+\s+[A-Z]|Room\s+\d|Suite\s+\d|\(\d{3}\)|Telephone|Phone|Fax|Email|www\.|https?:|Jefferson\s+City,\s+MO|Courthouse)/iu;

/**
 * Parses extracted pages of the official Missouri Secretary of State Roster PDF into `DirectoryRow`
 * records covering statewide executives, appellate judges, circuit/associate judges, and county
 * officials, dropping all contact details at parse time.
 */
export function parseMoSosRosterPages(
  pages: readonly (readonly MoRosterPdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) return null;

  const editionEndYear = rosterEditionEndYear(source.sourceUrl);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let section: RosterSection = 'none';
  let currentCircuit: number | null = null;
  let boldFont: string | null = null;
  let currentCounty: { readonly name: string; readonly isCity: boolean } | null = null;

  const pushUnique = (row: DirectoryRow): void => {
    const title = row.officeTitle ?? '';
    const countyName = row.unit.kind === 'county' ? row.unit.name : null;
    if (!inRosterPeriod(source.readOn, title, countyName, editionEndYear)) return;
    const key = [
      row.unit.name.toLowerCase(),
      title.toLowerCase(),
      (row.holder?.full ?? '').toLowerCase(),
    ].join('|');
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(row);
  };

  for (const pageItems of pages) {
    const lines = groupPageLines(pageItems);
    const pageJoined = lines.map((l) => l.text).join('\n');

    // Auto-enter circuit section if the table header appears directly (as in the Roster PDF).
    if (
      section !== 'circuit' &&
      /\bNo\.\s*1,\s*/u.test(pageJoined) &&
      /Name,\s*County/iu.test(pageJoined)
    ) {
      section = 'circuit';
    }

    for (const line of lines) {
      const text = line.text;
      if (
        text === '' ||
        /^Missouri\s+Roster\b/iu.test(text) ||
        /^Circuit\s+Name,\s*County/iu.test(text) ||
        /^\d+$/u.test(text)
      ) {
        continue;
      }

      const nextSection = detectSectionHeader(text);
      if (nextSection !== null) {
        section = nextSection;
        if (section !== 'circuit') currentCircuit = null;
        if (section !== 'county') currentCounty = null;
        continue;
      }

      if (section === 'none' || CONTACT_LINE_RE.test(text)) continue;

      if (section === 'executive') {
        const split = /^([A-Za-z ]+?)\s*[:–—-]\s*(.+)$/u.exec(text);
        if (!split?.[1] || !split[2]) continue;
        const canonicalTitle = STATEWIDE_TITLES.get(words(split[1]).toLowerCase());
        if (canonicalTitle === undefined) continue;
        const rest = words(split[2]);
        const partyMatch = PARTY_TAG_RE.exec(rest.split(',')[0] ?? rest);
        const party = parsePartyCode(partyMatch?.[1]);
        const rawName = words((rest.split(',')[0] ?? rest).replace(PARTY_TAG_RE, ''));
        const holder = parseRosterPerson(rawName);
        if (holder === null) {
          unread.push(`${canonicalTitle} | ${rawName}`);
          continue;
        }
        pushUnique(
          directoryRow({
            directory: MO_SOS_ROSTER.key,
            unit: { state: 'MO', name: 'Missouri', kind: null, county: null },
            officeTitle: canonicalTitle,
            holder,
            party,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${canonicalTitle} | ${holder.full}`,
            readOn: source.readOn,
          }),
        );
        continue;
      }

      if (
        section === 'supreme' ||
        section === 'appeals_eastern' ||
        section === 'appeals_southern' ||
        section === 'appeals_western'
      ) {
        if (/\b(?:clerk|marshal|reporter|administrator|commissioner)\b/iu.test(text)) continue;
        const meta = APPELLATE_SECTION_META[section];
        const beforeContact = words(text.split(',')[0] ?? text);
        const m = APPELLATE_LINE_RE.exec(beforeContact);
        const rolePrefix = m?.[1] ? words(m[1]) : null;
        const rawName = words(
          (m?.[2] ?? beforeContact)
            .replace(/\s*\((?:Chief\s+(?:Justice|Judge)|Judge|Justice)\)\s*/giu, '')
            .replace(PARTY_TAG_RE, ''),
        );
        const holder = parseJudgeName(rawName);
        if (holder === null) continue;
        const role =
          rolePrefix !== null && /chief/iu.test(rolePrefix)
            ? rolePrefix
            : /\(Chief\s+Justice\)/iu.test(text)
              ? 'Chief Justice'
              : /\(Chief\s+Judge\)/iu.test(text)
                ? 'Chief Judge'
                : meta.defaultRole;
        pushUnique(
          directoryRow({
            directory: MO_SOS_ROSTER.key,
            unit: { state: 'MO', name: 'Missouri', kind: null, county: null },
            officeTitle: meta.officeTitle,
            bodyName: meta.bodyName,
            holder,
            role,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${meta.officeTitle} | ${holder.full}`,
            readOn: source.readOn,
          }),
        );
        continue;
      }

      if (section === 'circuit') {
        let body = text;
        let isCircuitJudge = false;

        const circMatch = CIRCUIT_PREFIX_RE.exec(body);
        if (circMatch?.[1] && circMatch[2]) {
          currentCircuit = Number.parseInt(circMatch[1], 10);
          if (boldFont === null && line.firstFont !== '') {
            boldFont = line.firstFont;
          }
          isCircuitJudge = true;
          body = words(circMatch[2]);
        } else if (currentCircuit === null) {
          continue;
        } else {
          isCircuitJudge = boldFont !== null && line.firstFont === boldFont;
        }

        const entryMatch = CIRCUIT_ENTRY_RE.exec(body);
        if (entryMatch === null || !entryMatch[1] || !entryMatch[3]) continue;

        const rawName = words(entryMatch[1]);
        const division = entryMatch[2] ?? null;
        const countiesText = words(entryMatch[3]);
        const circuitStr = String(currentCircuit);

        const holder = parseJudgeName(rawName);
        if (holder === null) {
          unread.push(`Circuit ${circuitStr} | ${rawName}`);
          continue;
        }

        let officeTitle: string;
        let unit: DirectoryUnit;
        let role: string;

        if (isCircuitJudge) {
          officeTitle =
            division !== null && DIVIDED_CIRCUITS.has(currentCircuit)
              ? `Circuit Judge, Circuit ${circuitStr}, Division ${division}`
              : `Circuit Judge, Circuit ${circuitStr}`;
          unit = { state: 'MO', name: 'Missouri', kind: null, county: null };
          role = 'Circuit Judge';
        } else {
          const firstCounty = words(countiesText.split(',')[0] ?? '');
          if (firstCounty === '') continue;
          const normalized = normalizeMoCounty(firstCounty);
          if (normalized.isCity) {
            officeTitle = 'Associate Circuit Judge, City of St. Louis';
            unit = { state: 'MO', name: 'Missouri', kind: null, county: null };
          } else {
            officeTitle = `Associate Circuit Judge, ${normalized.name}`;
            unit = { state: 'MO', name: normalized.name, kind: 'county', county: null };
          }
          role = 'Associate Circuit Judge';
        }

        pushUnique(
          directoryRow({
            directory: MO_SOS_ROSTER.key,
            unit,
            officeTitle,
            seat: division !== null ? `Division ${division}` : null,
            holder,
            role,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${officeTitle} | ${holder.full}`,
            readOn: source.readOn,
          }),
        );
        continue;
      }

      // County Officials section
      if (/^(?:[A-Z][A-Za-z.' -]{1,30}\s+County|City\s+of\s+St\.?\s*Louis)$/u.test(text)) {
        currentCounty = normalizeMoCounty(text);
        continue;
      }
      if (currentCounty === null) continue;
      const sepIdx = text.indexOf(':');
      const commaIdx = text.indexOf(',');
      const matchedEntry = [...COUNTY_TITLES.entries()].find(([prefix]) =>
        text.toLowerCase().startsWith(prefix),
      );
      let rawOffice = '';
      let rest = '';
      if (matchedEntry !== undefined) {
        rawOffice = matchedEntry[1];
        rest = words(text.slice(matchedEntry[0].length).replace(/^[,:\s–—-]+/u, ''));
      } else if (sepIdx > 0 || commaIdx > 0) {
        const idx = sepIdx > 0 ? sepIdx : commaIdx;
        const candidateTitle = words(text.slice(0, idx)).toLowerCase();
        const mapped = COUNTY_TITLES.get(candidateTitle);
        if (mapped === undefined) continue;
        rawOffice = mapped;
        rest = words(text.slice(idx + 1));
      } else {
        continue;
      }

      const firstSegment = words(
        rest.replace(/^([^,]+,\s*(?:Jr\.?|Sr\.?|II|III|IV|V)),.*$/iu, '$1').split(',')[0] ?? rest,
      );
      const partyMatch = PARTY_TAG_RE.exec(firstSegment);
      const party = parsePartyCode(partyMatch?.[1]);
      const rawName = words(firstSegment.replace(PARTY_TAG_RE, ''));
      const holder = parseRosterPerson(rawName);
      if (holder === null) {
        unread.push(`${currentCounty.name} ${rawOffice} | ${rawName}`);
        continue;
      }
      pushUnique(
        directoryRow({
          directory: MO_SOS_ROSTER.key,
          unit: currentCounty.isCity
            ? { state: 'MO', name: currentCounty.name, kind: 'city', county: null }
            : { state: 'MO', name: currentCounty.name, kind: 'county', county: null },
          officeTitle: rawOffice,
          holder,
          party,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${currentCounty.name} | ${rawOffice} | ${holder.full}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Extracts text items with x/y coordinates and font names from all pages of a Missouri Roster PDF. */
export async function extractMoRosterPdfPages(
  bytes: Uint8Array,
): Promise<readonly (readonly MoRosterPdfItem[])[]> {
  const doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const pages: MoRosterPdfItem[][] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: MoRosterPdfItem[] = [];
    for (const raw of content.items) {
      if (!('str' in raw) || typeof raw.str !== 'string') continue;
      const str = words(raw.str);
      if (str === '') continue;
      const transform = 'transform' in raw && Array.isArray(raw.transform) ? raw.transform : null;
      const x = typeof transform?.[4] === 'number' ? transform[4] : 0;
      const y = typeof transform?.[5] === 'number' ? transform[5] : 0;
      const fontName = 'fontName' in raw && typeof raw.fontName === 'string' ? raw.fontName : '';
      items.push({ x, y, fontName, str });
    }
    pages.push(items);
  }
  return pages;
}

async function streamBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<
  { readonly kind: 'ok'; readonly finalUrl: string; readonly bytes: Uint8Array } | FetchFailure
> {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'MO',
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
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', url: result.finalUrl };
  }
  return { kind: 'ok', finalUrl: result.finalUrl, bytes: new Uint8Array(Buffer.concat(chunks)) };
}

/**
 * Reads the official Missouri Secretary of State Roster PDF. Attempts to discover the latest
 * edition from the SOS Roster index page and falls back to `MO_SOS_ROSTER_DEFAULT_PDF_URL`.
 */
export async function readMoSosRoster(
  ctx: RunContext,
  opts?: {
    readonly pdfUrl?: string;
    readonly extractPages?: (bytes: Uint8Array) => Promise<readonly (readonly MoRosterPdfItem[])[]>;
  },
): Promise<DirectoryRead> {
  const directory = MO_SOS_ROSTER.key;
  let pdfUrl = opts?.pdfUrl ?? null;
  let documents = 0;

  if (pdfUrl === null) {
    const indexRes = await streamBytes(ctx, MO_SOS_ROSTER_INDEX_URL, MAX_INDEX_BYTES);
    if (indexRes.kind === 'ok') {
      documents += 1;
      const html = new TextDecoder().decode(indexRes.bytes);
      pdfUrl = discoverMoRosterPdfUrl(html, indexRes.finalUrl) ?? MO_SOS_ROSTER_DEFAULT_PDF_URL;
    } else if (indexRes.kind === 'deferred') {
      return { kind: 'deferred', directory };
    } else {
      pdfUrl = MO_SOS_ROSTER_DEFAULT_PDF_URL;
    }
  }

  const pdfRes = await streamBytes(ctx, pdfUrl, MAX_PDF_BYTES);
  if (pdfRes.kind !== 'ok') return readFailure(directory, pdfRes);
  documents += 1;

  let pages: readonly (readonly MoRosterPdfItem[])[];
  try {
    pages = opts?.extractPages
      ? await opts.extractPages(pdfRes.bytes)
      : await extractMoRosterPdfPages(pdfRes.bytes);
  } catch {
    return { kind: 'format', directory, url: pdfRes.finalUrl };
  }

  const parsed = parseMoSosRosterPages(pages, {
    sourceUrl: pdfRes.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: pdfRes.finalUrl };
  }

  const { rows, droppedContact } = cleanRows(parsed.rows);
  if (rows.length === 0) {
    return { kind: 'format', directory, url: pdfRes.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
