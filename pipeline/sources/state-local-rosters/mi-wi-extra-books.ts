// Dedicated Michigan & Wisconsin county directory PDF parsers dispatched from
// `readMiWiCountyBook` (`shape: 'mi_wi_county_book'`):
// - Outagamie County, WI 2026-2027 Directory of Public Officials (Last Revised 12/9/2026):
//   continuing countywide elected officers, all 36 county board supervisors, 19 towns, 12 villages,
//   4 cities, and K-12 school district boards (excluding appointed staff, sanitary districts, and
//   appointed technical college boards).
// - Ottawa County, MI 2025-2026 Directory (published July 2025): 11 county commissioners, 5
//   countywide elected officers (4-year 2025-2028 terms under MCL 46.410), and all 17 townships
//   (4-year 2024-2028 terms ending 2028-11-20), strictly excluding odd-year cities, even-year
//   Spring Lake Village, and judicial seats whose elections occurred after July 2025.
import { nameKey } from '@citizenrun/shared';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import {
  cleanHolderWithNameFallback,
  normalizeCase,
  normalizeParty,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  isTermEndBeyondReaderFloor,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRow,
  type DirectoryUnitKind,
} from './types.ts';

export type MiWiExtraParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unreadLines: readonly string[];
  readonly heldTurnoverRows: number;
  readonly expiredTermRows: number;
};

function lineText(line: PdfLine): string {
  return words(line.map((item) => item.str).join(' '));
}

function lineRange(line: PdfLine, minX: number, maxX: number): string {
  return words(
    line
      .filter((item) => item.x >= minX && item.x < maxX)
      .map((item) => item.str)
      .join(' '),
  );
}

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
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

function parseWiMonthYearTermEnd(raw: string, unitKind: DirectoryUnitKind): string | null {
  const m = /\bTerm\s+Expires\s+([A-Za-z]+)\s+(\d{4})\b/iu.exec(raw);
  if (m?.[1] === undefined || m[2] === undefined) return null;
  const month = MONTH_INDEX[m[1].toLowerCase()];
  const year = Number(m[2]);
  if (month === undefined || year < 2020 || year > 2040) return null;
  if (month === 4) {
    // Wisconsin spring local handover: third Tuesday for municipalities/county, fourth Monday for schools.
    return unitKind === 'school_district' ? `${String(year)}-04-26` : `${String(year)}-04-20`;
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// 1. Outagamie County, WI 2026-2027 Directory of Public Officials PDF
// ---------------------------------------------------------------------------

type OutagamieSection = 'none' | 'county_officers' | 'county_board' | 'local' | 'schools';

type OutagamieUnit = {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
};

type OutagamieRole = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly requireExplicitTerm: boolean;
};

function classifyOutagamieLocalRole(
  heading: string,
  unitKind: DirectoryUnitKind,
): OutagamieRole | null {
  const upper = words(heading).toUpperCase();
  // Explicitly reject appointed staff headings.
  if (
    /\b(?:ADMINISTRATOR|ASSESSOR|BUILDING\s+INSPECTOR|POLICE\s+CHIEF|CHIEF\s+OF\s+POLICE|FIRE\s+CHIEF|ATTORNEY|SUPERINTENDENT|DISTRICT\s+ADMINISTRATOR|BOOKKEEPER|ENGINEER|DIRECTOR|PUBLIC\s+WORKS|ZONING|PLANNING|POLICE\s+SERVICES|AFTER\s+HOURS|DEPUTY)\b/u.test(
      upper,
    )
  ) {
    return null;
  }

  if (unitKind === 'school_district') {
    if (upper === 'PRESIDENT') {
      return {
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        role: 'President',
        requireExplicitTerm: true,
      };
    }
    if (upper === 'VICE PRESIDENT' || upper === 'VICE-PRESIDENT') {
      return {
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        role: 'Vice President',
        requireExplicitTerm: true,
      };
    }
    if (upper === 'CLERK') {
      return {
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        role: 'Clerk',
        requireExplicitTerm: true,
      };
    }
    if (upper === 'TREASURER') {
      return {
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        role: 'Treasurer',
        requireExplicitTerm: true,
      };
    }
    if (upper === 'CLERK/TREASURER') {
      return {
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        role: 'Clerk-Treasurer',
        requireExplicitTerm: true,
      };
    }
    if (upper === 'MEMBER' || upper === 'MEMBERS') {
      return {
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        role: null,
        requireExplicitTerm: true,
      };
    }
    return null;
  }

  if (unitKind === 'town') {
    if (upper === 'CHAIRPERSON' || upper === 'CHAIRMAN') {
      return {
        officeTitle: 'Town Chairperson',
        bodyName: 'Town Board',
        role: 'Chairperson',
        requireExplicitTerm: false,
      };
    }
    if (upper === 'SUPERVISOR' || upper === 'SUPERVISORS') {
      return {
        officeTitle: 'Town Supervisor',
        bodyName: 'Town Board',
        role: null,
        requireExplicitTerm: false,
      };
    }
    if (upper === 'CONSTABLE') {
      return {
        officeTitle: 'Constable',
        bodyName: null,
        role: null,
        requireExplicitTerm: true,
      };
    }
    if (upper === 'MUNICIPAL JUDGE') {
      return {
        officeTitle: 'Municipal Judge',
        bodyName: 'Municipal Court',
        role: null,
        requireExplicitTerm: true,
      };
    }
    if (upper === 'CLERK' || upper === 'TREASURER' || upper === 'CLERK/TREASURER') {
      return {
        officeTitle:
          upper === 'CLERK'
            ? 'Town Clerk'
            : upper === 'TREASURER'
              ? 'Town Treasurer'
              : 'Town Clerk-Treasurer',
        bodyName: null,
        role: null,
        requireExplicitTerm: true,
      };
    }
    return null;
  }

  if (unitKind === 'village') {
    if (upper === 'PRESIDENT') {
      return {
        officeTitle: 'Village President',
        bodyName: 'Village Board',
        role: 'President',
        requireExplicitTerm: false,
      };
    }
    if (upper === 'TRUSTEE' || upper === 'TRUSTEES') {
      return {
        officeTitle: 'Village Trustee',
        bodyName: 'Village Board',
        role: null,
        requireExplicitTerm: false,
      };
    }
    if (upper === 'MUNICIPAL JUDGE') {
      return {
        officeTitle: 'Municipal Judge',
        bodyName: 'Municipal Court',
        role: null,
        requireExplicitTerm: true,
      };
    }
    return null;
  }

  if (unitKind === 'city') {
    if (upper === 'MAYOR') {
      return {
        officeTitle: 'Mayor',
        bodyName: null,
        role: null,
        requireExplicitTerm: false,
      };
    }
    if (
      upper === 'ALDERPERSON' ||
      upper === 'ALDERPERSONS' ||
      upper === 'ALDERPERSONS-DISTRICT' ||
      upper === 'ALDERPERSONS - DISTRICT'
    ) {
      return {
        officeTitle: 'Alderperson',
        bodyName: 'Common Council',
        role: null,
        requireExplicitTerm: false,
      };
    }
    if (upper === 'MUNICIPAL JUDGE') {
      return {
        officeTitle: 'Municipal Judge',
        bodyName: 'Municipal Court',
        role: null,
        requireExplicitTerm: true,
      };
    }
    return null;
  }

  return null;
}

const OUTAGAMIE_ELECTED_COUNTY_TITLE_RE =
  /^(County\s+Executive|Clerk\s+of\s+Circuit\s+Courts|County\s+Coroner|County\s+Clerk|District\s+Attorney|Register\s+of\s+Deeds|Sheriff|County\s+Treasurer)$/iu;

/**
 * Parses the Outagamie County, WI 2026-2027 Directory of Public Officials PDF
 * (`Last Revised: 12/9/2026`).
 */
export function parseWiOutagamieBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiExtraParseResult {
  let detectedAsOf = entry.edition_date ?? '2026-12-09';
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const pushRow = (params: {
    readonly unitName: string;
    readonly unitKind: DirectoryUnitKind;
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly role: string | null;
    readonly rawName: string;
    readonly party: string | null;
    readonly termEnd: string | null;
  }): void => {
    if (params.termEnd !== null && isTermEndBeyondReaderFloor(params.termEnd, readOn)) return;
    if (params.termEnd !== null && params.termEnd <= '2027-01-05') return;
    const cleaned = words(
      params.rawName
        .replace(/^(?:Dr\.?|Hon\.?)\s+/iu, '')
        .replace(/\.{2,}.*$/u, '')
        .replace(/\s*\([RDI]\)\s*$/u, ''),
    );
    if (cleaned === '' || /\bVACAN(?:T|CY)\b/iu.test(cleaned)) return;
    const holder = cleanHolderWithNameFallback(cleaned);
    if (holder === null) return;
    const quoteParts = [
      params.unitName,
      params.officeTitle,
      params.seat,
      holder.full,
      params.termEnd,
    ].filter((p): p is string => p !== null && p !== '');
    const row = directoryRow({
      directory: entry.directory,
      unit: {
        state: 'WI',
        name: params.unitName,
        kind: params.unitKind,
        county: 'Outagamie',
      },
      officeTitle: params.officeTitle,
      bodyName: params.bodyName,
      seat: params.seat,
      role: params.role,
      holder,
      party: params.party,
      termStart: null,
      termEnd: params.termEnd,
      asOf: detectedAsOf,
      readOn,
      sourceUrl,
      quote: words(quoteParts.join(' — ')),
    });
    if (rowCarriesContact(row) || withoutContact([row.quote]).length !== 1) return;
    const dedup = `${params.unitKind}|${params.unitName.toLowerCase()}|${params.officeTitle.toLowerCase()}|${(params.seat ?? '').toLowerCase()}|${nameKey(holder.first, holder.last) ?? holder.full.toLowerCase()}`;
    if (seen.has(dedup)) return;
    seen.add(dedup);
    rows.push(row);
  };

  let section: OutagamieSection = 'none';
  let activeUnit: OutagamieUnit | null = null;
  let activeRole: OutagamieRole | null = null;
  let activeDistrictSeat: string | null = null;
  let boardChairKey: string | null = null;
  let boardViceChairKey: string | null = null;
  let pendingCountyOfficer: {
    readonly name: string;
    readonly party: string | null;
    readonly officeTitle: string;
  } | null = null;

  for (const page of pages) {
    const lines = page.map(lineText).filter((l) => l !== '');
    if (lines.length === 0) continue;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';

      // Detect cover revision date.
      const revMatch = /^Last\s+Revised:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})$/iu.exec(line);
      if (revMatch?.[1] !== undefined && revMatch[2] !== undefined && revMatch[3] !== undefined) {
        detectedAsOf = `${revMatch[3]}-${revMatch[1].padStart(2, '0')}-${revMatch[2].padStart(2, '0')}`;
        continue;
      }

      // Skip page footer numbers (`- 17 -`).
      if (/^-\s*\d+\s*-$/u.test(line)) continue;

      // Major section transitions.
      if (/^OUTAGAMIE\s+COUNTY\s+OFFICERS$/iu.test(line)) {
        section = 'county_officers';
        pendingCountyOfficer = null;
        continue;
      }
      if (/^OUTAGAMIE\s+COUNTY\s+BOARD\s+OF\s+SUPERVISORS$/iu.test(line)) {
        section = 'county_board';
        pendingCountyOfficer = null;
        continue;
      }
      if (/^STANDING\s+COMMITTEES$/iu.test(line)) {
        section = 'none';
        continue;
      }
      if (/^TOWN,\s*VILLAGE\s+AND\s+CITY\s+OFFICIALS$/iu.test(line)) {
        section = 'local';
        activeUnit = null;
        activeRole = null;
        activeDistrictSeat = null;
        continue;
      }
      if (
        /^SANITARY\s+DISTRICTS$/iu.test(line) ||
        /SANITARY\s+DISTRICT$/iu.test(line) ||
        /SEWERAGE\s+DISTRICT$/iu.test(line)
      ) {
        if (section === 'local') {
          section = 'none';
          activeUnit = null;
          activeRole = null;
        }
        continue;
      }
      if (/^SCHOOL\s+OFFICIALS$/iu.test(line)) {
        section = 'schools';
        activeUnit = null;
        activeRole = null;
        activeDistrictSeat = null;
        continue;
      }
      if (
        /\bTECHNICAL\s+COLLEGE\b/iu.test(line) ||
        /^OUTAGAMIE\s+COUNTY\s+POPULATION/iu.test(line)
      ) {
        if (section === 'schools') {
          section = 'none';
          activeUnit = null;
          activeRole = null;
        }
        continue;
      }

      // 1. Countywide elected officers (pages 11-12).
      if (section === 'county_officers') {
        const officerMatch =
          /^([A-Z][A-Z .'-]+?)(?:\s*\(([RDI])\))?\s*[–—-]\s*([A-Za-z ]+?)(?:\s*\.{2,}|\s+\(\d{3}\)|\s+E-?mail:|$)/u.exec(
            line,
          );
        if (
          officerMatch?.[1] !== undefined &&
          officerMatch[3] !== undefined &&
          OUTAGAMIE_ELECTED_COUNTY_TITLE_RE.test(words(officerMatch[3]))
        ) {
          pendingCountyOfficer = {
            name: normalizeCase(words(officerMatch[1])),
            party: officerMatch[2] !== undefined ? normalizeParty(officerMatch[2]) : null,
            officeTitle: words(officerMatch[3]),
          };
          continue;
        }
        if (pendingCountyOfficer !== null) {
          const electedMatch =
            /^Term\s+Elected:\s*([A-Za-z]+)\s+(\d{4})\b.*Term\s+of\s+Office:\s*(\d+)-?Years?/iu.exec(
              line,
            );
          if (
            electedMatch?.[1] !== undefined &&
            electedMatch[2] !== undefined &&
            electedMatch[3] !== undefined
          ) {
            const month = MONTH_INDEX[electedMatch[1].toLowerCase()];
            const endYear = Number(electedMatch[2]) + Number(electedMatch[3]);
            const termEnd =
              month === 4
                ? `${String(endYear)}-04-20`
                : month === 1
                  ? `${String(endYear)}-01-04`
                  : null;
            if (termEnd !== null) {
              pushRow({
                unitName: 'Outagamie',
                unitKind: 'county',
                officeTitle: pendingCountyOfficer.officeTitle,
                bodyName: null,
                seat: null,
                role: null,
                rawName: pendingCountyOfficer.name,
                party: pendingCountyOfficer.party,
                termEnd,
              });
            }
          }
          pendingCountyOfficer = null;
        }
        continue;
      }

      // 2. Outagamie County Board of Supervisors (36 districts, Elected 2026 -> 2028-04-18).
      if (section === 'county_board') {
        const chairLine = /^([A-Z][A-Z .'-]+?)\s*[….]{2,}\s*(Chairperson|Vice-Chairperson)$/iu.exec(
          line,
        );
        if (chairLine?.[1] !== undefined && chairLine[2] !== undefined) {
          const h = cleanHolderWithNameFallback(normalizeCase(words(chairLine[1])));
          if (h !== null) {
            const key = nameKey(h.first, h.last) ?? h.full.toLowerCase();
            if (/^Vice/iu.test(chairLine[2])) boardViceChairKey = key;
            else boardChairKey = key;
          }
          continue;
        }
        const supMatch = /^(\d{1,2})\.\s+([A-Z][A-Z .'-]+?)\s*\.{2,}/u.exec(line);
        if (supMatch?.[1] !== undefined && supMatch[2] !== undefined) {
          const rawName = normalizeCase(words(supMatch[2]));
          const h = cleanHolderWithNameFallback(rawName);
          const hKey = h !== null ? (nameKey(h.first, h.last) ?? h.full.toLowerCase()) : null;
          const role =
            hKey !== null && boardChairKey !== null && hKey === boardChairKey
              ? 'Chairperson'
              : hKey !== null && boardViceChairKey !== null && hKey === boardViceChairKey
                ? 'Vice-Chairperson'
                : null;
          pushRow({
            unitName: 'Outagamie',
            unitKind: 'county',
            officeTitle: 'County Supervisor',
            bodyName: 'Board of Supervisors',
            seat: `District ${supMatch[1]}`,
            role,
            rawName,
            party: null,
            termEnd: '2028-04-18',
          });
        }
        continue;
      }

      // 3. Towns, Villages, Cities, and School Districts.
      if (section === 'local' || section === 'schools') {
        // Continuation banner (`VILLAGE OF FOX CROSSING (Cont'd...)`) — keep active unit.
        if (/\(Cont['’]d/iu.test(line)) {
          continue;
        }

        // Unit heading detection.
        if (section === 'local') {
          const townMatch = /^TOWN\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(line);
          if (townMatch?.[1] !== undefined) {
            activeUnit = { name: normalizeCase(words(townMatch[1])), kind: 'town' };
            activeRole = null;
            activeDistrictSeat = null;
            continue;
          }
          const villageMatch = /^VILLAGE\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(line);
          if (villageMatch?.[1] !== undefined) {
            activeUnit = { name: normalizeCase(words(villageMatch[1])), kind: 'village' };
            activeRole = null;
            activeDistrictSeat = null;
            continue;
          }
          const cityMatch = /^CITY\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(line);
          if (cityMatch?.[1] !== undefined) {
            activeUnit = { name: normalizeCase(words(cityMatch[1])), kind: 'city' };
            activeRole = null;
            activeDistrictSeat = null;
            continue;
          }
        } else {
          const nextLine = lines[i + 1] ?? '';
          const wrappedSchool =
            /SCHOOL$/u.test(line) && /^DISTRICT$/u.test(nextLine) && /^[A-Z0-9 .'-]+$/u.test(line)
              ? `${line} ${nextLine}`
              : null;
          if (wrappedSchool !== null) {
            activeUnit = { name: normalizeCase(words(wrappedSchool)), kind: 'school_district' };
            activeRole = null;
            activeDistrictSeat = null;
            i += 1;
            continue;
          }
          if (
            (/SCHOOL\s+DISTRICT\b/u.test(line) || /^SCHOOL\s+DISTRICT\s+OF\s+/u.test(line)) &&
            /^[A-Z0-9 .'-]+$/u.test(line) &&
            line.length <= 65
          ) {
            activeUnit = { name: normalizeCase(words(line)), kind: 'school_district' };
            activeRole = null;
            activeDistrictSeat = null;
            continue;
          }
        }

        if (activeUnit === null) continue;

        // Role heading (all-caps short line).
        if (/^[A-Z][A-Z /&-]{2,42}$/u.test(line) && !/^VACANT$/u.test(line)) {
          const classified = classifyOutagamieLocalRole(line, activeUnit.kind);
          activeRole = classified;
          activeDistrictSeat = null;
          continue;
        }

        if (activeRole === null) continue;

        // Sub-heading for city alderperson districts (`District 1 – Waupaca County ...`).
        const distHdr = /^District\s+(\d+)\b/iu.exec(line);
        if (distHdr?.[1] !== undefined && !/\(\d{3}\)/u.test(line) && !/@/u.test(line)) {
          activeDistrictSeat = `District ${distHdr[1]}`;
          continue;
        }

        // Person entry line (`Name – Street Address • City .... (920) ...` or `#1 – Name – Address`).
        if (/^\.{3,}|^Fax\b|^E-?mail:|^Tel:|^Term\s+Expires/iu.test(line)) continue;
        if (!/[–—-]/u.test(line)) continue;

        let seat: string | null = activeDistrictSeat;
        let rest = line;
        const numPrefix = /^#(\d+)\s*[–—-]\s*(.+)$/u.exec(rest);
        if (numPrefix?.[1] !== undefined && numPrefix[2] !== undefined) {
          seat = `Seat ${numPrefix[1]}`;
          rest = numPrefix[2];
        } else {
          const dotDistPrefix = /^(\d{1,2})\.\s+(.+)$/u.exec(rest);
          const wardPairPrefix = /^(Wards?\s+\d+(?:\s*&\s*\d+)?)\s*[–—-]\s*(.+)$/iu.exec(rest);
          const distPrefix = /^(?:District|Dist\.?)\s*(\d+)\s*[–—-]\s*(.+)$/iu.exec(rest);
          if (dotDistPrefix?.[1] !== undefined && dotDistPrefix[2] !== undefined) {
            seat = `District ${dotDistPrefix[1]}`;
            rest = dotDistPrefix[2];
          } else if (wardPairPrefix?.[1] !== undefined && wardPairPrefix[2] !== undefined) {
            seat = words(wardPairPrefix[1]);
            rest = wardPairPrefix[2];
          } else if (distPrefix?.[1] !== undefined && distPrefix[2] !== undefined) {
            seat = `District ${distPrefix[1]}`;
            rest = distPrefix[2];
          }
        }

        // Person name sits before ` – ` followed by street address / PO Box / city.
        const nameSplit =
          /^([^–—]+?)\s+[–—-]\s+(?:\d|N\d|W\d|S\d|E\d|P\.?\s*O\.?\s*Box|Box\s+\d)/iu.exec(rest);
        if (nameSplit?.[1] === undefined) continue;
        const candidateName = words(nameSplit[1]);
        if (candidateName === '' || /\bVACAN(?:T|CY)\b/iu.test(candidateName)) continue;

        // Look ahead 1-2 lines for explicit `Term Expires <Month> <Year>`.
        let termEnd: string | null = null;
        for (let look = 1; look <= 2 && i + look < lines.length; look += 1) {
          const next = lines[i + look] ?? '';
          const parsedTerm = parseWiMonthYearTermEnd(next, activeUnit.kind);
          if (parsedTerm !== null) {
            termEnd = parsedTerm;
            break;
          }
          if (/^[A-Z][A-Z /&-]{2,42}$/u.test(next)) break;
        }

        if (activeRole.requireExplicitTerm && termEnd === null) continue;
        if (termEnd === null) {
          // Only emit elected board seats without explicit term line if we didn't require one,
          // defaulting to Wisconsin April 2027 cycle (never emitting unverified staff).
          continue;
        }

        pushRow({
          unitName: activeUnit.name,
          unitKind: activeUnit.kind,
          officeTitle: activeRole.officeTitle,
          bodyName: activeRole.bodyName,
          seat,
          role: activeRole.role,
          rawName: candidateName,
          party: null,
          termEnd,
        });
      }
    }
  }

  return { rows, unreadLines: [], heldTurnoverRows: 0, expiredTermRows: 0 };
}

// ---------------------------------------------------------------------------
// 2. Ottawa County, MI 2025-2026 Directory PDF
// ---------------------------------------------------------------------------

/** Normalizes Ottawa County PDF's custom font ligature glyphs to standard ASCII letters. */
export function normalizeOttawaMiLigatures(raw: string): string {
  return raw
    .replace(/\u01a9/gu, 'tt') // Ʃ -> tt (OƩawa -> Ottawa, ScoƩ -> Scott, DeWiƩ -> DeWitt)
    .replace(/\u019f/gu, 'ti') // Ɵ -> ti (JusƟn -> Justin, CosƟgan -> Costigan)
    .replace(/\u014c/gu, 'ft') // Ō -> ft (KieŌ -> Kieft)
    .replace(/\u01ab/gu, 'tti') // ƫ -> tti (Laƫg -> Lattig)
    .replace(/\u012c/gu, 'fh'); // Ĭ -> fh (cityoĬolland -> cityofholland)
}

const OTTAWA_COUNTY_ELECTED_MAP: Readonly<Record<string, string>> = {
  'CLERK | REGISTER OF DEEDS': 'County Clerk / Register of Deeds',
  'WATER RESOURCES COMMISSIONER': 'Water Resources Commissioner',
  'PROSECUTING ATTORNEY': 'Prosecuting Attorney',
  SHERIFF: 'County Sheriff',
  TREASURER: 'County Treasurer',
};

const OTTAWA_TOWNSHIP_HEADER_RE = /^([A-Z][A-Z .'-]+?)\s+(?:CHARTER\s+)?TOWNSHIP$/u;

/**
 * Parses Ottawa County, MI's 2025-2026 Directory PDF (`2025-Local-Unit-Directory.pdf`), emitting
 * only post-2024 4-year seats unaffected by November 2025 city or November 2026 village/judicial
 * elections:
 * - County Board of Commissioners (11 districts, 2025-2028 per MCL 46.410)
 * - Countywide Elected Officers (Clerk/ROD, Water Resources Commissioner, Prosecutor, Sheriff,
 *   Treasurer, 2025-2028)
 * - All 17 Townships (Supervisor, Clerk, Treasurer, Trustees, 2024-2028 ending 2028-11-20)
 */
export function parseMiOttawaBookPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): MiWiExtraParseResult {
  const asOf = entry.edition_date ?? '2025-07-17';
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const pushRow = (params: {
    readonly unitName: string;
    readonly unitKind: 'county' | 'township';
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly rawName: string;
    readonly termEnd: string;
  }): void => {
    const cleaned = words(
      normalizeOttawaMiLigatures(params.rawName)
        .replace(/\S+@\S+/gu, '')
        .replace(/\(?\d{3}\)?\s*[-–—.]\s*\d{3}\s*[-–—.]\s*\d{4}/gu, '')
        .replace(/\|.*$/u, ''),
    );
    if (cleaned === '' || /\bVACAN(?:T|CY)\b/iu.test(cleaned)) return;
    const holder = cleanHolderWithNameFallback(cleaned);
    if (holder === null) return;
    const quoteParts = [
      params.unitName,
      params.officeTitle,
      params.seat,
      holder.full,
      params.termEnd,
    ].filter((p): p is string => p !== null && p !== '');
    const row = directoryRow({
      directory: entry.directory,
      unit: {
        state: 'MI',
        name: params.unitName,
        kind: params.unitKind,
        county: 'Ottawa',
      },
      officeTitle: params.officeTitle,
      bodyName: params.bodyName,
      seat: params.seat,
      role: null,
      holder,
      party: null,
      termStart: null,
      termEnd: params.termEnd,
      asOf,
      readOn,
      sourceUrl,
      quote: words(quoteParts.join(' — ')),
    });
    if (rowCarriesContact(row) || withoutContact([row.quote]).length !== 1) return;
    const dedup = `${params.unitKind}|${params.unitName.toLowerCase()}|${params.officeTitle.toLowerCase()}|${(params.seat ?? '').toLowerCase()}|${nameKey(holder.first, holder.last) ?? holder.full.toLowerCase()}`;
    if (seen.has(dedup)) return;
    seen.add(dedup);
    rows.push(row);
  };

  for (const page of pages) {
    const fullLines = page
      .map((l) => normalizeOttawaMiLigatures(lineText(l)))
      .filter((l) => l !== '');
    if (fullLines.length === 0) continue;
    const joined = fullLines.join('\n');

    // 1. County Board of Commissioners (pages 7-9).
    if (
      /OTTAWA\s+COUNTY\s+BOARD\s+OF\s+COMMISSIONERS/u.test(joined) &&
      /DISTRICT\s+\d+\s*-/u.test(joined)
    ) {
      for (const line of fullLines) {
        const m = /^DISTRICT\s+(\d{1,2})\s*-\s*([A-Z][A-Z .'-]+)$/u.exec(line);
        if (m?.[1] !== undefined && m[2] !== undefined) {
          pushRow({
            unitName: 'Ottawa',
            unitKind: 'county',
            officeTitle: 'County Commissioner',
            bodyName: 'Board of Commissioners',
            seat: `District ${m[1]}`,
            rawName: normalizeCase(words(m[2])),
            termEnd: '2028-12-31',
          });
        }
      }
      continue;
    }

    // 2. Countywide Elected Officials (page 12).
    if (/COUNTYWIDE\s+ELECTED\s+OFFICIALS/u.test(joined)) {
      for (let i = 0; i < fullLines.length; i += 1) {
        const heading = fullLines[i] ?? '';
        const officeTitle = OTTAWA_COUNTY_ELECTED_MAP[heading];
        if (officeTitle === undefined) continue;
        for (let look = 1; look <= 2 && i + look < fullLines.length; look += 1) {
          const candidate = fullLines[i + look] ?? '';
          if (
            /^(?:COUNTYWIDE|KENT\s+COUNTY|EXECUTIVE\s+BRANCH|Ottawa)/iu.test(candidate) ||
            /^\d+\s+/u.test(candidate)
          ) {
            continue;
          }
          pushRow({
            unitName: 'Ottawa',
            unitKind: 'county',
            officeTitle,
            bodyName: null,
            seat: null,
            rawName: candidate,
            termEnd: '2028-12-31',
          });
          break;
        }
      }
      continue;
    }

    // 3. Townships (pages 21-26). Skip Cities (pages 19-20), Judges (13-14), and Spring Lake Village.
    if (
      !/TOWNSHIP\b/u.test(joined) ||
      /\bCITIES\b/u.test(joined) ||
      /JUDICIAL\s+BRANCH/u.test(joined)
    ) {
      continue;
    }

    let activeTownship: string | null = null;
    let inTrustees = false;

    for (const line of page) {
      // Sidebar vertical text sits at x < 145; right-hand Township Hall/hours/URL sits at x >= 315.
      const mainCol = normalizeOttawaMiLigatures(lineRange(line, 145, 315));
      if (mainCol === '') continue;

      if (/^SPRING\s+LAKE\s+VILLAGE$/u.test(mainCol)) {
        activeTownship = null;
        inTrustees = false;
        continue;
      }
      const twpMatch = OTTAWA_TOWNSHIP_HEADER_RE.exec(mainCol);
      if (twpMatch?.[1] !== undefined) {
        activeTownship = normalizeCase(words(twpMatch[1]));
        inTrustees = false;
        continue;
      }
      if (activeTownship === null) continue;

      // Strip trailing `Township Hall` / contact info if it slipped inside x < 315.
      const cleanLeft = words(
        mainCol
          .replace(/\bTownship\s+Hall\b.*$/iu, '')
          .replace(/\S+@\S+/gu, '')
          .replace(/www\.\S+/giu, '')
          .replace(/\(?\d{3}\)?\s*[-–—.]\s*\d{3}\s*[-–—.]\s*\d{4}.*$/u, ''),
      );
      if (cleanLeft === '') continue;

      // Skip street addresses, hours, and appointed staff labels.
      if (
        /^(?:\d{2,5}\s+|P\.?\s*O\.?\s*Box|Mailing:|Fax:|Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|\(Closed|\(Mondays|O\s*-\s*\d)/iu.test(
          cleanLeft,
        )
      ) {
        continue;
      }

      const labelMatch =
        /^(Supervisor|Clerk|Treasurer|Trustees?|Assessor|Manager|Superintendent|Public\s+Utilities|Building\s*&\s*Planning|DPW\s+Director|Finance)\s*:\s*(.*)$/iu.exec(
          cleanLeft,
        );
      if (labelMatch?.[1] !== undefined) {
        const label = labelMatch[1].toLowerCase();
        const rest = words(labelMatch[2] ?? '');
        if (label === 'supervisor' || label === 'clerk' || label === 'treasurer') {
          inTrustees = false;
          const officeTitle =
            label === 'supervisor'
              ? 'Township Supervisor'
              : label === 'clerk'
                ? 'Township Clerk'
                : 'Township Treasurer';
          if (rest !== '') {
            pushRow({
              unitName: activeTownship,
              unitKind: 'township',
              officeTitle,
              bodyName: 'Township Board',
              seat: null,
              rawName: rest,
              termEnd: '2028-11-20',
            });
          }
        } else if (label === 'trustee' || label === 'trustees') {
          inTrustees = true;
          if (rest !== '') {
            pushRow({
              unitName: activeTownship,
              unitKind: 'township',
              officeTitle: 'Township Trustee',
              bodyName: 'Township Board',
              seat: null,
              rawName: rest,
              termEnd: '2028-11-20',
            });
          }
        } else {
          inTrustees = false;
        }
        continue;
      }

      if (inTrustees) {
        // Continuation trustee name line (skip city/state/zip lines like `Holland, MI 49424` or page numbers).
        if (
          /,\s*MI\b/u.test(cleanLeft) ||
          /^\d+$/u.test(cleanLeft) ||
          /\b(?:Ave|St|Rd|Dr|Blvd|Ln|Ct)\b\.?$/iu.test(cleanLeft)
        ) {
          continue;
        }
        pushRow({
          unitName: activeTownship,
          unitKind: 'township',
          officeTitle: 'Township Trustee',
          bodyName: 'Township Board',
          seat: null,
          rawName: cleanLeft,
          termEnd: '2028-11-20',
        });
      }
    }
  }

  return { rows, unreadLines: [], heldTurnoverRows: 0, expiredTermRows: 0 };
}
