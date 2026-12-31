// Bulk county municipal directory adapters for five New York counties (Chautauqua, Livingston,
// Montgomery, Fulton, and Wayne), covering county boards/legislatures, towns, cities,
// and villages. Each PDF is streamed transiently in memory so personal addresses, phones, and
// emails are never persisted and are discarded at parse time.
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  isTermActive,
  normalizeParty,
  normalizeUnitName,
  pdfPageLines,
  rangeX,
  streamTransient,
} from './batch23-shared.ts';
import type { PdfLine } from './batch23-shared.ts';
import { directoryRow, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = [
  'ny-chautauqua-officials',
  'ny-livingston-officials',
  'ny-montgomery-officials',
  'ny-fulton-officials',
  'ny-wayne-supervisors',
] as const;

export type NyBatch23Id = (typeof SOURCE_IDS)[number];

type NySourceConfig = {
  readonly key: NyBatch23Id;
  readonly county: string;
  readonly url: string;
};

export const NY_BATCH23_CONFIGS: readonly NySourceConfig[] = [
  {
    key: SOURCE_IDS[0],
    county: 'Chautauqua',
    url: 'https://chautauquacountyny.gov/sites/default/files/document-files/2026-09/Municipal%20Directory%2009.24.2026.pdf',
  },
  {
    key: SOURCE_IDS[1],
    county: 'Livingston',
    url: 'https://www.livingstoncountyny.gov/DocumentCenter/View/21367/2026-County-Directory?bidId=',
  },
  {
    key: SOURCE_IDS[2],
    county: 'Montgomery',
    url: 'https://www.montgomerycountyny.gov/documents/government/MontgomeryCountyDirectory.pdf',
  },
  {
    key: SOURCE_IDS[3],
    county: 'Fulton',
    url: 'https://www.fultoncountyny.gov/sites/default/files/Fulton%20County%20Directory.pdf',
  },
  {
    key: SOURCE_IDS[4],
    county: 'Wayne',
    url: 'https://www.waynecountyny.gov/DocumentCenter/View/19490/2026_Supervisors?bidId=',
  },
];

const NY_APPOINTED_SKIP =
  /\b(?:acting|associate|attorney|code\s+enforcement|court\s+clerk|justice\s+(?:court\s+)?clerk|dog\s+warden|historian|health\s+officer|planning\s+board|zoning|deputy|assessor|police\s+chief|fire\s+chief|registrar|supervisor['’]s\s+clerk|legislature\s+clerk|board\s+of\s+elections|commissioner\s+of|administrative|director|treasurer['’]s|engineer|building|water\s+superintendent)\b/iu;

/**
 * Parses Chautauqua County's 73-page Municipal Directory PDF (uniform 3-column grid:
 * Jurisdiction/Office at `x in [25..200]`, Name at `x in [200..434]`, Party at `x in [434..475]`).
 * Handles two-line wrapped left labels (e.g. `COUNTY LEGISLATOR –` / `DISTRICT 05`,
 * `HARMONY TOWN` / `COUNCILMEMBER`).
 */
export function parseChautauquaLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[0];

  // Collect all entry records across pages: each record starts on a line with non-empty left col (`x < 200`).
  type Entry = { labelParts: string[]; name: string; party: string | null };
  const entries: Entry[] = [];

  for (const page of pages) {
    for (const line of page) {
      const full = rangeX(line, 0, 520);
      if (/^Last Updated/iu.test(full)) continue;
      const left = rangeX(line, 25, 200);
      const mid = rangeX(line, 200, 434);
      const partyRaw = rangeX(line, 434, 475);

      if (left === '') continue;

      // Determine whether this line starts a new entry vs continues a wrapped two-line title.
      const midLooksLikeAddressOrHeading =
        mid === '' ||
        /\d|P\.?O\.?\s*BOX|\b(?:STREET|ROAD|AVE|BLVD|LANE|DR|RT|HWY)\b|NY\s+\d{5}|COUNTY|GERACE|MUNICIPAL/iu.test(
          mid,
        );
      const startsNewPlaceOrCounty =
        /^(?:COUNTY\s+|[A-Z][A-Z .'-]+\s+(?:TOWN|CITY|VILLAGE)\b)/u.test(left);
      const prevEntry = entries.at(-1);

      if (prevEntry !== undefined && prevEntry.name === '' && !startsNewPlaceOrCounty) {
        // Second line of a two-line title whose name stands on the continuation line (e.g.
        // `STOCKTON TOWN HIGHWAY` with blank mid, followed by `SUPERINTENDENT` + `JOHN SAMPLE`).
        prevEntry.labelParts.push(left);
        if (!midLooksLikeAddressOrHeading) {
          prevEntry.name = mid;
          if (prevEntry.party === null) prevEntry.party = normalizeParty(partyRaw);
        }
      } else if (mid === '' && startsNewPlaceOrCounty) {
        entries.push({ labelParts: [left], name: '', party: normalizeParty(partyRaw) });
      } else if (entries.length > 0 && midLooksLikeAddressOrHeading) {
        prevEntry?.labelParts.push(left);
      } else {
        entries.push({ labelParts: [left], name: mid, party: normalizeParty(partyRaw) });
      }
    }
  }

  for (const entry of entries) {
    const label = words(entry.labelParts.join(' ')).replace(/\s*[-–]\s*/gu, ' - ');
    if (
      /^(?:BOARD OF ELECTIONS|CHAUTAUQUA COUNTY|TOWN OF |CITY OF |VILLAGE OF |STATE SUPREME|U\.?S\.?|NEW YORK STATE|CONGRESS|GOVERNOR|STATE SENATOR|ASSEMBLY)/iu.test(
        label,
      )
    ) {
      continue;
    }
    if (NY_APPOINTED_SKIP.test(label)) continue;

    const holder = cleanHolder(entry.name);
    if (holder === null) continue;

    // Classify County vs Town vs City vs Village from the prefix of `label`
    let unitKind: DirectoryUnitKind;
    let unitName: string;
    let officeTitle: string;
    let bodyName: string | null = null;
    let seat: string | null = null;
    let role: string | null = null;

    if (/^COUNTY\s+/iu.test(label)) {
      unitKind = 'county';
      unitName = 'Chautauqua';
      if (/COUNTY LEGISLATOR/iu.test(label)) {
        officeTitle = 'County Legislator';
        bodyName = 'County Legislature';
        const d = label.match(/DISTRICT\s+0*(\d+)/iu);
        if (d?.[1] !== undefined) seat = `District ${d[1]}`;
      } else if (/COUNTY LEGISLATURE CHAIR/iu.test(label)) {
        officeTitle = 'County Legislator';
        bodyName = 'County Legislature';
        role = 'Chair';
      } else if (/COUNTY EXECUTIVE/iu.test(label)) {
        officeTitle = 'County Executive';
      } else if (/COUNTY CLERK/iu.test(label)) {
        officeTitle = 'County Clerk';
      } else if (/COUNTY SHERIFF/iu.test(label)) {
        officeTitle = 'Sheriff';
      } else if (/COUNTY DISTRICT ATTORNEY/iu.test(label)) {
        officeTitle = 'District Attorney';
      } else if (/COUNTY COURT JUDGE/iu.test(label)) {
        officeTitle = 'County Court Judge';
      } else if (/FAMILY COURT JUDGE|SURROGATE/iu.test(label)) {
        officeTitle = words(label.replace(/^COUNTY\s+/iu, ''));
      } else {
        continue;
      }
    } else {
      const m = label.match(/^([A-Z][A-Z .'-]+?)\s+(TOWN|CITY|VILLAGE)\s+(.+)$/u);
      if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) continue;
      unitName = normalizeUnitName(m[1]);
      unitKind = m[2] === 'TOWN' ? 'town' : m[2] === 'CITY' ? 'city' : 'village';
      const off = words(m[3]);
      if (NY_APPOINTED_SKIP.test(off)) continue;

      if (/^SUPERVISOR$/iu.test(off)) {
        officeTitle = 'Town Supervisor';
        bodyName = 'Town Board';
      } else if (/^COUNCIL(?:MEMBER|MAN|WOMAN|PERSON)/iu.test(off)) {
        officeTitle = unitKind === 'city' ? 'City Council Member' : 'Town Councilmember';
        bodyName = unitKind === 'city' ? 'City Council' : 'Town Board';
        const w = off.match(/(?:WARD|DISTRICT)\s+0*(\d+)/iu);
        if (w?.[1] !== undefined) seat = `Ward ${w[1]}`;
      } else if (/^MAYOR$/iu.test(off)) {
        officeTitle = 'Mayor';
      } else if (/^TRUSTEE$/iu.test(off)) {
        officeTitle = 'Village Trustee';
        bodyName = 'Village Board of Trustees';
      } else if (/^(?:CLERK|CLERK\s*\/\s*TAX\s*COLLECTOR|CLERK\s*\/\s*TREASURER)$/iu.test(off)) {
        officeTitle = /TREASURER/iu.test(off)
          ? 'Clerk-Treasurer'
          : /TAX/iu.test(off)
            ? 'Town Clerk / Tax Collector'
            : unitKind === 'town'
              ? 'Town Clerk'
              : 'Clerk';
      } else if (
        /^(?:-\s*)?(?:(?:HIGHWAY|HWY\.?)\s+SUP(?:ERINTENDE?NT|T\.?)|SUP(?:ERINTENDE?NT|T\.?)\s+OF\s+HIGHWAYS?)$/iu.test(
          off,
        )
      ) {
        officeTitle = 'Highway Superintendent';
      } else if (/^(?:JUSTICE|COURT\s+JUDGE)$/iu.test(off)) {
        if (unitKind === 'city' && /\b(?:appointed|appt\.?)\b/iu.test(entry.name)) continue;
        officeTitle =
          unitKind === 'town'
            ? 'Town Justice'
            : unitKind === 'village'
              ? 'Village Justice'
              : 'City Court Judge';
      } else if (/^TAX\s+COLLECTOR$/iu.test(off)) {
        officeTitle = 'Tax Collector';
      } else {
        continue;
      }
    }

    rows.push(
      directoryRow({
        directory: dirKey,
        unit: { state: 'NY', county: 'Chautauqua', kind: unitKind, name: unitName },
        officeTitle,
        bodyName,
        seat,
        holder,
        role,
        party: entry.party,
        selection: 'elected',
        sourceUrl,
        quote: `${unitName} | ${officeTitle} | ${holder.full}${entry.party ? ` (${entry.party})` : ''}`,
        readOn,
      }),
    );
  }

  return rows;
}

/**
 * Parses Livingston County's 2026 County Directory PDF (Board of Supervisors Quick Reference Guide
 * + all 17 `TOWN OF ...` pages). Excludes appointed staff and Deputy Supervisors.
 */
export function parseLivingstonLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[1];

  for (const page of pages) {
    const pageJoined = page.map((l) => rangeX(l, 0, 400)).join(' ');

    // Board of Supervisors Quick Reference Guide (page 3)
    if (/BOARD OF SUPERVISORS QUICK REFERENCE GUIDE/iu.test(pageJoined)) {
      for (const line of page) {
        const townRaw = rangeX(line, 15, 73);
        const partyRaw = rangeX(line, 73, 90);
        const termRaw = rangeX(line, 108, 144);
        const nameRaw = rangeX(line, 144, 255);
        if (townRaw === '' || nameRaw === '' || /@|LIVINGSTON|CHAIRMAN|PHONE/iu.test(townRaw)) {
          continue;
        }
        if (!/^[A-Z][A-Z .'-]+$/u.test(townRaw)) continue;
        const termM = termRaw.match(/(20\d{2})/u);
        const termEnd = termM?.[1] !== undefined ? `${termM[1]}-12-31` : null;
        if (!isTermActive(termEnd, readOn)) continue;
        const holder = cleanHolder(nameRaw);
        if (holder === null) continue;
        const town = normalizeUnitName(townRaw);
        rows.push(
          directoryRow({
            directory: dirKey,
            unit: { state: 'NY', county: 'Livingston', kind: 'town', name: town },
            officeTitle: 'Town Supervisor',
            bodyName: 'Town Board',
            holder,
            party: normalizeParty(partyRaw),
            termEnd,
            selection: 'elected',
            sourceUrl,
            quote: `Town of ${town} | Supervisor | ${holder.full}${termEnd ? ` | Term ${termEnd}` : ''}`,
            readOn,
          }),
        );
      }
      continue;
    }

    // Individual `TOWN OF <NAME>` pages
    const townHeadingLine = page.find((l) =>
      /^TOWN\s+OF\s+[A-Z][A-Z .'-]+$/u.test(rangeX(l, 80, 320)),
    );
    if (townHeadingLine === undefined) continue;
    const townName = normalizeUnitName(rangeX(townHeadingLine, 80, 320));
    if (townName === '') continue;

    let currentRole: string | null = null;
    for (const line of page) {
      const left = rangeX(line, 25, 140);
      if (
        left === '' ||
        /@|Town Hall|Town Meeting|Zip Codes|Hamlets|Population|Court Hours/iu.test(left)
      ) {
        continue;
      }
      if (/^[A-Z][A-Z /’'-]+$/u.test(left) && left.length >= 4) {
        if (NY_APPOINTED_SKIP.test(left)) {
          currentRole = null;
        } else if (/^SUPERVISOR$/u.test(left)) {
          currentRole = 'Town Supervisor';
        } else if (/^COUNCILPERSONS?$|^COUNCILMEN$|^COUNCILMEMBERS?$/u.test(left)) {
          currentRole = 'Town Councilmember';
        } else if (/^CLERK\/TAX COLLECTOR$|^TOWN CLERK/u.test(left)) {
          currentRole = 'Town Clerk';
        } else if (/^SUPERINTENDENT OF HIGHWAYS$|^HIGHWAY SUPERINTENDENT$/u.test(left)) {
          currentRole = 'Highway Superintendent';
        } else if (/^TOWN JUSTICES?$|^JUSTICES?$/u.test(left)) {
          currentRole = 'Town Justice';
        } else if (/^TAX COLLECTOR$/u.test(left)) {
          currentRole = 'Tax Collector';
        } else {
          currentRole = null;
        }
        continue;
      }
      if (currentRole === null) continue;
      // Skip Deputy Supervisor / Deputy Town Clerk subheadings and separate deputy lines under Supervisor
      if (
        /^Deputy\b/iu.test(left) ||
        (currentRole === 'Town Supervisor' && /\bDeputy\b/iu.test(left))
      ) {
        continue;
      }

      const holder = cleanHolder(left);
      if (holder === null) continue;

      rows.push(
        directoryRow({
          directory: dirKey,
          unit: { state: 'NY', county: 'Livingston', kind: 'town', name: townName },
          officeTitle: currentRole,
          bodyName:
            currentRole === 'Town Supervisor' || currentRole === 'Town Councilmember'
              ? 'Town Board'
              : null,
          holder,
          selection: 'elected',
          sourceUrl,
          quote: `Town of ${townName} | ${currentRole} | ${holder.full}`,
          readOn,
        }),
      );
    }
  }
  return rows;
}

/**
 * Parses Montgomery County NY's 2026 County Directory PDF (58 pages: Towns, Villages, and City
 * of Amsterdam). Each page lists offices in `x in [20..132]` and names in `x in [132..234]`.
 */
export function parseMontgomeryNyLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[2];

  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;

  for (const page of pages) {
    const pageText = page.map((l) => rangeX(l, 0, 380)).join(' ');
    if (
      /\b•\s*\d+\b/u.test(pageText) &&
      /Mohawk \(Town of\)|Palatine \(Town of\)/iu.test(pageText)
    ) {
      // Index pages at end of PDF
      break;
    }

    for (const line of page) {
      const heading = rangeX(line, 60, 320);
      const unitM = heading.match(/^(TOWN|VILLAGE|CITY)\s+OF\s+([A-Z][A-Z .'-]+)$/u);
      if (unitM?.[1] !== undefined && unitM[2] !== undefined) {
        const kind: DirectoryUnitKind =
          unitM[1] === 'TOWN' ? 'town' : unitM[1] === 'VILLAGE' ? 'village' : 'city';
        currentUnit = { kind, name: normalizeUnitName(unitM[2]) };
        continue;
      }
      if (currentUnit === null) continue;

      const label = rangeX(line, 20, 132);
      const nameRaw = rangeX(line, 132, 234);
      if (label === '' || nameRaw === '' || NY_APPOINTED_SKIP.test(label)) continue;
      if (/\d|@|Phone|Fax|Unless otherwise/iu.test(nameRaw)) continue;

      const holder = cleanHolder(nameRaw);
      if (holder === null) continue;

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      let role: string | null = null;
      let seat: string | null = null;

      if (/^Supervisor$/iu.test(label)) {
        officeTitle = 'Town Supervisor';
        bodyName = 'Town Board';
      } else if (/^Council(?:person|member|man|woman)/iu.test(label)) {
        officeTitle = currentUnit.kind === 'city' ? 'Alderperson' : 'Town Councilmember';
        bodyName = currentUnit.kind === 'city' ? 'Common Council' : 'Town Board';
      } else if (/^Alder/iu.test(label)) {
        officeTitle = 'Alderperson';
        bodyName = 'Common Council';
        const w = label.match(/Ward\s+(\d+)/iu);
        if (w?.[1] !== undefined) seat = `Ward ${w[1]}`;
      } else if (/^Mayor$/iu.test(label)) {
        officeTitle = 'Mayor';
      } else if (/^(?:Deputy Mayor\/)?Trustee$/iu.test(label)) {
        officeTitle = 'Village Trustee';
        bodyName = 'Village Board of Trustees';
        if (/Deputy Mayor/iu.test(label)) role = 'Deputy Mayor';
      } else if (/^(?:Town|Village|City)?\s*Clerk/iu.test(label)) {
        officeTitle = currentUnit.kind === 'town' ? 'Town Clerk' : 'Clerk';
      } else if (/^Superintendent of$/iu.test(label) || /Highways/iu.test(label)) {
        officeTitle = 'Highway Superintendent';
      } else if (/^(?:Town|Village)\s+Justice$/iu.test(label)) {
        officeTitle = currentUnit.kind === 'town' ? 'Town Justice' : 'Village Justice';
      } else if (/^Tax Collector$/iu.test(label)) {
        officeTitle = 'Tax Collector';
      }
      if (officeTitle === null) continue;

      rows.push(
        directoryRow({
          directory: dirKey,
          unit: {
            state: 'NY',
            county: 'Montgomery',
            kind: currentUnit.kind,
            name: currentUnit.name,
          },
          officeTitle,
          bodyName,
          seat,
          holder,
          role,
          selection: 'elected',
          sourceUrl,
          quote: `${currentUnit.name} | ${officeTitle} | ${holder.full}`,
          readOn,
        }),
      );
    }
  }
  return rows;
}

/**
 * Parses Fulton County NY's 2026 County Directory PDF (Village Officers and Town Officers pages,
 * dot-leader lines `Title……Name`).
 */
export function parseFultonLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[3];

  let currentUnit: { readonly kind: DirectoryUnitKind; readonly name: string } | null = null;
  let inLocalSection = false;

  for (const page of pages) {
    const pageText = page.map((l) => rangeX(l, 0, 420)).join(' ');
    if (/^(?:SUPPORTED AND CONTRACTED|EDUCATION)\b/im.test(pageText)) {
      inLocalSection = false;
      currentUnit = null;
      continue;
    }
    if (/(?:VILLAGE|TOWN|CITY)\s+OFFICERS/u.test(pageText)) {
      inLocalSection = true;
    }
    if (!inLocalSection) continue;

    for (const line of page) {
      const full = rangeX(line, 25, 420);
      if (/Water Department|Joint Wastewater|Joint Sewer/iu.test(full)) {
        currentUnit = null;
        continue;
      }
      const unitM = full.match(/^(TOWN|VILLAGE|CITY)\s+OF\s+([A-Z][A-Z .'-]+)$/u);
      if (unitM?.[1] !== undefined && unitM[2] !== undefined) {
        const kind: DirectoryUnitKind =
          unitM[1] === 'TOWN' ? 'town' : unitM[1] === 'VILLAGE' ? 'village' : 'city';
        currentUnit = { kind, name: normalizeUnitName(unitM[2]) };
        continue;
      }
      if (currentUnit === null) continue;

      // Dot-leader officer lines: `Supervisor……Gregory Fagan`
      const m = full.match(/^([A-Za-z /'-]{3,40}?)\s*[.…]{3,}\s*(.+)$/u);
      if (m?.[1] === undefined || m[2] === undefined) continue;
      const rawTitle = words(m[1]);
      const rawName = words(m[2].replace(/^[.…\s]+/u, ''));
      if (NY_APPOINTED_SKIP.test(rawTitle) || /Hours|Meeting|Fax|Phone/iu.test(rawTitle)) continue;

      const holder = cleanHolder(rawName);
      if (holder === null) continue;

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      let seat: string | null = null;

      if (/^Supervisor$/iu.test(rawTitle)) {
        officeTitle = 'Town Supervisor';
        bodyName = 'Town Board';
      } else if (/^Council(?:man|woman|member|person)/iu.test(rawTitle)) {
        officeTitle = currentUnit.kind === 'city' ? 'City Council Member' : 'Town Councilmember';
        bodyName = currentUnit.kind === 'city' ? 'City Council' : 'Town Board';
        const w = rawTitle.match(/Ward\s+(\d+)/iu);
        if (w?.[1] !== undefined) seat = `Ward ${w[1]}`;
      } else if (/^Mayor$/iu.test(rawTitle)) {
        officeTitle = 'Mayor';
      } else if (/^Trustee$/iu.test(rawTitle)) {
        officeTitle = 'Village Trustee';
        bodyName = 'Village Board of Trustees';
      } else if (/^(?:Town\s+)?Clerk$/iu.test(rawTitle)) {
        officeTitle = currentUnit.kind === 'town' ? 'Town Clerk' : 'Clerk';
      } else if (/^Treasurer$/iu.test(rawTitle)) {
        officeTitle = 'Treasurer';
      } else if (/^(?:Town\s+)?Justice$/iu.test(rawTitle)) {
        officeTitle = currentUnit.kind === 'town' ? 'Town Justice' : 'Village Justice';
      } else if (/Highway\s+Super|Superintendent\s+of\s+Highways/iu.test(rawTitle)) {
        officeTitle = 'Highway Superintendent';
      } else if (/^Tax\s+Collector$/iu.test(rawTitle)) {
        officeTitle = 'Tax Collector';
      }
      if (officeTitle === null) continue;

      rows.push(
        directoryRow({
          directory: dirKey,
          unit: { state: 'NY', county: 'Fulton', kind: currentUnit.kind, name: currentUnit.name },
          officeTitle,
          bodyName,
          seat,
          holder,
          selection: 'elected',
          sourceUrl,
          quote: `${currentUnit.name} | ${officeTitle} | ${holder.full}`,
          readOn,
        }),
      );
    }
  }
  return rows;
}

const WAYNE_TOWNS = new Set([
  'Arcadia',
  'Butler',
  'Galen',
  'Huron',
  'Lyons',
  'Macedon',
  'Marion',
  'Ontario',
  'Palmyra',
  'Rose',
  'Savannah',
  'Sodus',
  'Walworth',
  'Williamson',
  'Wolcott',
]);

/**
 * Parses Wayne County NY's 1-page 2026 Board of Supervisors PDF (3-column grid listing all 15
 * Town Supervisors, who jointly constitute the Wayne County Board of Supervisors).
 */
export function parseWayneNyLines(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const dirKey = SOURCE_IDS[4];
  const cols: readonly (readonly [number, number])[] = [
    [50, 200],
    [200, 380],
    [380, 580],
  ];

  const dedupDoubled = (raw: string): string => {
    const toks = words(raw).split(' ');
    if (toks.length >= 2 && toks.length % 2 === 0) {
      const half = toks.length / 2;
      const first = toks.slice(0, half).join(' ');
      const second = toks.slice(half).join(' ');
      if (first === second) return first;
    }
    return words(raw);
  };

  const TOWN_COLS = [
    ['Town Supervisor', 85, 156],
    ['Town Clerk', 156, 228],
    ['Town Justice', 228, 303],
    ['Council Member', 303, 436],
    ['Highway Superintendent', 436, 510],
  ] as const;
  const VILLAGE_COLS = [
    ['Mayor', 100, 196],
    ['Village Trustee', 196, 399],
    ['Village Justice', 399, 476],
  ] as const;
  for (const page of pages) {
    let grid: readonly (readonly [string, number, number])[] | null = null;
    let place = '';
    let cells: string[] = [];
    const flush = () => {
      (grid ?? []).forEach(([office], i) => {
        for (const piece of (cells[i] ?? '').split(/,(?!\s*(?:Jr|Sr|II|III|IV)\b)/u)) {
          if (/\(Appt/iu.test(piece)) continue;
          const holder = cleanHolder(words(piece.replace(/[\u201c"][^\u201d"]*[\u201d"]/gu, ' ')));
          if (holder === null) continue;
          rows.push(
            directoryRow({
              directory: dirKey,
              unit: {
                state: 'NY',
                county: 'Wayne',
                kind: grid === TOWN_COLS ? 'town' : 'village',
                name: place,
              },
              officeTitle: office,
              bodyName: /Supervisor|Council/u.test(office) ? 'Town Board' : null,
              holder,
              selection: 'elected',
              sourceUrl,
              quote: `${place} | ${office} | ${holder.full}`,
              readOn,
            }),
          );
        }
      });
      cells = [];
    };
    for (const line of page) {
      const head = rangeX(line, 30, 85);
      if (/^Town$/u.test(head) || /^Village$/u.test(rangeX(line, 30, 100))) {
        flush();
        grid = /^Town$/u.test(head) ? TOWN_COLS : VILLAGE_COLS;
        place = '';
        continue;
      }
      if (grid === null) continue;
      const name = words(rangeX(line, 30, grid === TOWN_COLS ? 85 : 100));
      if (name !== '') {
        flush();
        place = name;
      }
      if (place === '') continue;
      grid.forEach(([, from, to], i) => {
        cells[i] = words(`${cells[i] ?? ''} ${rangeX(line, from, to)}`);
      });
    }
    flush();
  }
  if (rows.length > 0) return rows;

  for (const page of pages) {
    for (const [minX, maxX] of cols) {
      const colLines = page.map((l) => dedupDoubled(rangeX(l, minX, maxX))).filter((s) => s !== '');
      for (let i = 0; i < colLines.length - 1; i++) {
        const town = colLines[i] ?? '';
        if (!WAYNE_TOWNS.has(town)) continue;
        const nameCandidate = colLines[i + 1] ?? '';
        const holder = cleanHolder(nameCandidate);
        if (holder === null) continue;
        rows.push(
          directoryRow({
            directory: dirKey,
            unit: { state: 'NY', county: 'Wayne', kind: 'town', name: town },
            officeTitle: 'Town Supervisor',
            bodyName: 'Town Board',
            holder,
            selection: 'elected',
            sourceUrl,
            quote: `Town of ${town} | Supervisor | ${holder.full}`,
            readOn,
          }),
        );
      }
    }
  }
  return rows;
}

/** Reads one New York county bulk municipal directory PDF via transient streaming. */
export async function readNyBatch23(
  ctx: RunContext,
  config: NySourceConfig,
): Promise<DirectoryRead> {
  const file = await streamTransient(ctx, config.url, 'NY');
  if (file.kind !== 'ok') return readFailure(config.key, file);
  if (!isPdfBytes(file.bytes)) {
    return { kind: 'format', directory: config.key, url: file.finalUrl };
  }

  const pages = await pdfPageLines(file.bytes, 2);
  let rows: DirectoryRow[];
  if (config.key === SOURCE_IDS[0]) {
    rows = parseChautauquaLines(pages, file.finalUrl, ctx.today);
  } else if (config.key === SOURCE_IDS[1]) {
    rows = parseLivingstonLines(pages, file.finalUrl, ctx.today);
  } else if (config.key === SOURCE_IDS[2]) {
    rows = parseMontgomeryNyLines(pages, file.finalUrl, ctx.today);
  } else if (config.key === SOURCE_IDS[3]) {
    rows = parseFultonLines(pages, file.finalUrl, ctx.today);
  } else {
    rows = parseWayneNyLines(pages, file.finalUrl, ctx.today);
  }

  return finalizeDirectoryRead(config.key, file.finalUrl, rows, 1);
}

/** All 5 New York batch 23 readers ready for local stage registration. */
export const NY_BATCH23_READERS: readonly (readonly [
  string,
  (ctx: RunContext) => Promise<DirectoryRead>,
])[] = NY_BATCH23_CONFIGS.map((cfg) => [cfg.key, (ctx: RunContext) => readNyBatch23(ctx, cfg)]);
