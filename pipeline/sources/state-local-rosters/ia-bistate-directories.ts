// Bi-State Regional Commission Public Officials Directory PDF parser for Iowa counties
// (`ia-scott-bistate-directory` and `ia-muscatine-bistate-directory`).
//
// Reads Scott County (19163) and Muscatine County (19139) Board of Supervisors, countywide elected
// officers, and Iowa city mayors and councilmembers from the April 2026 Bi-State PDF while:
// - Strictly excluding every seat whose term ends on or before 2027-01-02 (all expired 12/25 and
//   1/26 city seats and all 1/27 county seats that were on the November 3, 2026 ballot).
// - Excluding appointed city clerks, administrators, department heads, school superintendents, and
//   non-elected county staff.
// - Assigning multi-county Blue Grass (`Scott & Muscatine Counties, Iowa`) to Scott County only,
//   and excluding Cedar-primary Durant (`Muscatine, Scott, and Cedar Counties, Iowa`) to avoid
//   cross-county misassignment.
// - Stripping all phones, emails, street addresses, and economic-development glyphs before
//   constructing any `DirectoryRow`.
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
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRow,
} from './types.ts';

/**
 * Terms ending on or before 2027-01-02 have either already expired (`12/25`, `1/26`) or were voted
 * on in the November 3, 2026 Iowa county general election (`1/27`), after this April 2026 edition.
 */
const IA_BISTATE_CONTINUING_CUTOFF = '2027-01-02';

function lineText(line: PdfLine): string {
  return words(line.map((item) => item.str).join(' '));
}

function parseBiStateShortTermEnd(raw: string): string | null {
  const m = /\b(0?[1-9]|1[0-2])\/(\d{2})\b/u.exec(raw);
  if (m?.[1] === undefined || m[2] === undefined) return null;
  const month = Number(m[1]);
  const year = 2000 + Number(m[2]);
  if (month === 12) return `${String(year)}-12-31`;
  if (month === 1) return `${String(year)}-01-02`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

function cleanBiStateName(raw: string): string {
  return words(
    raw
      .replace(/\uf0aa||[*†‡•]/gu, ' ')
      .replace(/^(?:Dr\.?|Hon\.?)\s+/iu, '')
      .replace(/[“"][^”"]+[”"]/gu, ' ')
      .replace(/\((?:R|D|I|NP|Chair|Vice\s*Chair|Mayor\s+Pro[- ]?Tem)\)/giu, ' ')
      .replace(/\s*[-–—]\s*[A-Za-z .'-]+$/u, (match) => {
        // Strip trailing hometown suffix on Scott County supervisors (e.g. `– Bettendorf`).
        return /^[-–—\s]+(?:Bettendorf|Davenport|Donahue|Eldridge|LeClaire|Walcott|Blue\s+Grass|Buffalo|Long\s+Grove|Princeton|Riverdale|Muscatine|Wilton|West\s+Liberty)\b/iu.test(
          match,
        )
          ? ''
          : match;
      })
      .replace(/\.{2,}.*$/u, '')
      .replace(/\s+/gu, ' '),
  );
}

function extractParty(raw: string): string | null {
  const m = /\(([RDI]|Rep|Dem|Ind)\)/iu.exec(raw);
  return m?.[1] !== undefined ? normalizeParty(m[1]) : null;
}

function extractRole(raw: string): string | null {
  if (/\bVice[- ]?Chair\b/iu.test(raw)) return 'Vice Chair';
  if (/\bChair(?:man|person|woman)?\b/iu.test(raw)) return 'Chair';
  if (/\bMayor\s+Pro[- ]?Tem\b/iu.test(raw)) return 'Mayor Pro Tem';
  return null;
}

function matchesTargetCounty(countyLine: string, targetCounty: 'Scott' | 'Muscatine'): boolean {
  const clean = words(countyLine);
  if (targetCounty === 'Scott') {
    return (
      /^Scott\s+County,\s*Iowa$/iu.test(clean) ||
      /^Scott\s*&\s*Muscatine\s+Counties,\s*Iowa$/iu.test(clean)
    );
  }
  return /^Muscatine\s+County,\s*Iowa$/iu.test(clean);
}

const IA_COUNTY_ELECTED_OFFICE_RE =
  /^(Attorney|Auditor|Recorder|Sheriff|Treasurer)\s*\.{2,}\s*(.+)$/iu;

function canonicalIaCountyOffice(raw: string): string {
  switch (raw.toLowerCase()) {
    case 'attorney':
      return 'County Attorney';
    case 'auditor':
      return 'County Auditor';
    case 'recorder':
      return 'County Recorder';
    case 'sheriff':
      return 'County Sheriff';
    case 'treasurer':
      return 'County Treasurer';
    default:
      return raw;
  }
}

/**
 * Parses Scott County or Muscatine County Iowa rows from the Bi-State Regional Commission Public
 * Officials Directory PDF (`April 2026`).
 */
export function parseIaBiStatePages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const targetCounty: 'Scott' | 'Muscatine' | null =
    entry.county === 'Scott' ? 'Scott' : entry.county === 'Muscatine' ? 'Muscatine' : null;
  if (targetCounty === null) return [];

  const asOf = entry.edition_date ?? '2026-04';
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const pushRow = (params: {
    readonly unitName: string;
    readonly unitKind: 'county' | 'city';
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly role: string | null;
    readonly rawName: string;
    readonly party: string | null;
    readonly termEnd: string;
  }): void => {
    if (params.termEnd <= IA_BISTATE_CONTINUING_CUTOFF) return;
    const cleaned = cleanBiStateName(params.rawName);
    if (cleaned === '' || /^Vacant\b/iu.test(cleaned)) return;
    const holder = cleanHolderWithNameFallback(cleaned);
    if (holder === null) return;
    const quoteParts = [
      params.unitName,
      params.officeTitle,
      params.seat,
      holder.full,
      params.termEnd,
    ].filter((p): p is string => p !== null && p !== '');
    const quote = words(quoteParts.join(' — '));
    const row = directoryRow({
      directory: entry.directory,
      unit: {
        state: 'IA',
        name: params.unitName,
        kind: params.unitKind,
        county: targetCounty,
      },
      officeTitle: params.officeTitle,
      bodyName: params.bodyName,
      seat: params.seat,
      role: params.role,
      holder,
      party: params.party,
      termStart: null,
      termEnd: params.termEnd,
      asOf,
      readOn,
      sourceUrl,
      quote,
    });
    if (rowCarriesContact(row) || withoutContact([row.quote]).length !== 1) return;
    const dedup = `${params.unitKind}|${params.unitName.toLowerCase()}|${params.officeTitle.toLowerCase()}|${(params.seat ?? '').toLowerCase()}|${nameKey(holder.first, holder.last) ?? holder.full.toLowerCase()}`;
    if (seen.has(dedup)) return;
    seen.add(dedup);
    rows.push(row);
  };

  for (const page of pages) {
    const lines = page.map(lineText).filter((l) => l !== '');
    if (lines.length < 4) continue;

    // 1. County Board of Supervisors and Elected County Officials page.
    if (lines[0] === 'Counties' && lines[1] === `${targetCounty} County`) {
      let section: 'none' | 'supervisors' | 'officers' = 'none';
      for (const line of lines) {
        if (/^Board\s+of\s+Supervisors\b/iu.test(line)) {
          section = 'supervisors';
          continue;
        }
        if (/^Elected\s+County\s+Officials\b/iu.test(line)) {
          section = 'officers';
          continue;
        }
        if (/^Non-Elected\s+County\s+Officials\b/iu.test(line)) {
          section = 'none';
          break;
        }
        if (section === 'supervisors') {
          if (/^E-?mail:/iu.test(line)) continue;
          const termEnd = parseBiStateShortTermEnd(line);
          if (termEnd === null) continue;
          const distMatch = /^District\s+(\d+)\s*:\s*\.{2,}\s*(.+)$/iu.exec(line);
          const seat = distMatch?.[1] !== undefined ? `District ${distMatch[1]}` : null;
          const body = distMatch?.[2] ?? line;
          const beforeDots = body.split(/\.{2,}/u)[0] ?? body;
          pushRow({
            unitName: targetCounty,
            unitKind: 'county',
            officeTitle: 'County Supervisor',
            bodyName: 'Board of Supervisors',
            seat,
            role: extractRole(line),
            rawName: beforeDots,
            party: extractParty(beforeDots),
            termEnd,
          });
        } else if (section === 'officers') {
          const m = IA_COUNTY_ELECTED_OFFICE_RE.exec(line);
          if (m?.[1] === undefined || m[2] === undefined) continue;
          const termEnd = parseBiStateShortTermEnd(m[2]);
          if (termEnd === null) continue;
          const beforeDots = m[2].split(/\.{2,}/u)[0] ?? m[2];
          pushRow({
            unitName: targetCounty,
            unitKind: 'county',
            officeTitle: canonicalIaCountyOffice(m[1]),
            bodyName: null,
            seat: null,
            role: null,
            rawName: beforeDots,
            party: extractParty(beforeDots),
            termEnd,
          });
        }
      }
      continue;
    }

    // 2. Iowa Municipality pages.
    if (lines[0] !== 'Municipalities') continue;
    const countyIdx = lines.findIndex((l) => /Count(?:y|ies),\s*Iowa$/iu.test(l));
    if (countyIdx < 1) continue;
    const countyLine = lines[countyIdx] ?? '';
    if (!matchesTargetCounty(countyLine, targetCounty)) continue;

    const placeRaw = lines[countyIdx - 1] ?? '';
    if (placeRaw === '' || /^Municipalities$/iu.test(placeRaw)) continue;
    const placeName = placeRaw === 'LeClaire' ? 'LeClaire' : normalizeCase(placeRaw);

    let mode: 'none' | 'mayor' | 'council' = 'none';
    let byWard = false;

    for (let i = countyIdx + 1; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      if (
        /^(?:City\s+Departments|Boards\s*(?:&|and)\s*Commissions|City\s+Administrator|Assistant\s+City\s+Administrator|City\s+Clerk|City\s+Operations|Village\s+Clerk)/iu.test(
          line,
        )
      ) {
        mode = 'none';
        continue;
      }
      if (/^Mayor\b/iu.test(line)) {
        mode = 'mayor';
        byWard = false;
        continue;
      }
      if (/^City\s+Council\b/iu.test(line)) {
        mode = 'council';
        byWard = /\bby\s+ward\b/iu.test(line);
        continue;
      }
      if (mode === 'none') continue;
      if (
        /^(?:Ward\s+Name|Name\s+Term\s+Ending|City\s+Council\s+Telephone|\d{3}-\d{3}-\d{4}\s*\(cell\))/iu.test(
          line,
        )
      ) {
        if (/^Ward\s+Name\b/iu.test(line)) byWard = true;
        continue;
      }

      const termEnd = parseBiStateShortTermEnd(line);
      if (termEnd === null) continue;

      if (mode === 'mayor') {
        const beforeDots = line.split(/\.{2,}/u)[0] ?? line;
        pushRow({
          unitName: placeName,
          unitKind: 'city',
          officeTitle: 'Mayor',
          bodyName: null,
          seat: null,
          role: null,
          rawName: beforeDots,
          party: null,
          termEnd,
        });
        mode = 'none';
        continue;
      }

      let seat: string | null = null;
      let namePart = line;
      const wardMatch = /^(\d+|At-Large)\s*\.{2,}\s*(.+)$/iu.exec(line);
      if (wardMatch?.[1] !== undefined && wardMatch[2] !== undefined) {
        seat = /^At-Large$/iu.test(wardMatch[1]) ? 'At-Large' : `Ward ${wardMatch[1]}`;
        namePart = wardMatch[2];
      } else if (byWard) {
        const spaceWard = /^(Ward\s+\d+|At-Large)\s+(.+)$/iu.exec(line);
        if (spaceWard?.[1] !== undefined && spaceWard[2] !== undefined) {
          seat = spaceWard[1];
          namePart = spaceWard[2];
        }
      }
      const beforeDots = namePart.split(/\.{2,}/u)[0] ?? namePart;
      pushRow({
        unitName: placeName,
        unitKind: 'city',
        officeTitle: 'Councilmember',
        bodyName: 'City Council',
        seat,
        role: extractRole(line),
        rawName: beforeDots,
        party: null,
        termEnd,
      });
    }
  }

  return rows;
}
