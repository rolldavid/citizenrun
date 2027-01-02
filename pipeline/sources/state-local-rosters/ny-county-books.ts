// Dedicated New York county PDF directory parsers for:
// - Chautauqua County Board of Elections Directory of Municipal Officials (fixed-column PDF,
//   updated 12/18/2026, covering countywide elected officers, 19 county legislators, 2 cities,
//   27 towns, and 13 villages).
// - Livingston County Board of Elections Elected Officials Booklet (2026, updated 3/25/2026,
//   covering countywide elected officers, 17 towns, and 9 villages with exact MM/DD/YYYY term-end
//   dates and strict filtering of terms expired on or before 2026-12-31).
//
// Strict zero-PII guarantees: all street addresses, PO boxes, phones, emails, and ZIP codes are
// discarded before any `DirectoryRow` is constructed, and every emitted row is checked against
// `rowCarriesContact` and `withoutContact`.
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

function parseUsDate(raw: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/u.exec(raw.trim());
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000) return null;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function normalizeNyParty(code: string | null): string | null {
  if (code === null) return null;
  const upper = code.trim().toUpperCase();
  switch (upper) {
    case 'R':
    case 'REP':
      return 'Republican';
    case 'D':
    case 'DEM':
      return 'Democratic';
    case 'C':
    case 'CON':
      return 'Conservative';
    case 'W':
    case 'WOR':
    case 'WFP':
      return 'Working Families';
    case 'I':
    case 'IND':
      return 'Independent';
    case 'B':
    case 'BLK':
    case 'NOP':
    case 'OTH':
      return null;
    default:
      return normalizeParty(upper);
  }
}

// ---------------------------------------------------------------------------
// 1. Chautauqua County Board of Elections Municipal Directory PDF
// ---------------------------------------------------------------------------

type ChautauquaRecord = {
  readonly label: string;
  readonly value: string;
};

type ChautauquaUnit = {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
};

const CHAUTAUQUA_PARTY_SUFFIX_RE = /^(.*?)\s+(REP|DEM|CON|WOR|NOP|OTH|BLK|IND)$/u;

function classifyChautauquaUnitHeading(
  label: string,
  value: string,
): ChautauquaUnit | 'skip_section' | null {
  const upper = label.toUpperCase();
  if (/^(?:FEDERAL\s+ELECTED\s+OFFICES|NEW\s+YORK\s+STATE\s+ELECTED\s+OFFICES)$/u.test(upper)) {
    return 'skip_section';
  }
  if (upper === 'CHAUTAUQUA COUNTY' && value.toUpperCase() === 'CHAUTAUQUA COUNTY') {
    return { name: 'Chautauqua', kind: 'county' };
  }
  if (upper === 'CHAUTAUQUA COUNTY LEGISLATURE') {
    return { name: 'Chautauqua', kind: 'county' };
  }
  const city = /^CITY\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(upper);
  if (city?.[1] !== undefined && value.toUpperCase() === upper) {
    return { name: normalizeCase(city[1]), kind: 'city' };
  }
  const town = /^TOWN\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(upper);
  if (town?.[1] !== undefined && value.toUpperCase() === upper) {
    return { name: normalizeCase(town[1]), kind: 'town' };
  }
  const village = /^VILLAGE\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(upper);
  if (village?.[1] !== undefined && value.toUpperCase() === upper) {
    return { name: normalizeCase(village[1]), kind: 'village' };
  }
  return null;
}

type ChautauquaOffice = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly role: string | null;
};

function classifyChautauquaOffice(
  label: string,
  unit: ChautauquaUnit,
): ChautauquaOffice | 'chair_hint' | null {
  const upper = words(label).toUpperCase();
  // Explicitly reject appointed staff, deputies, and state/federal offices.
  if (
    /\b(?:COUNTY\s+ATTORNEY|PUBLIC\s+DEFENDER|COMMISSIONER\s+OF\s+JURORS|LEGISLATURE\s+CLERK|BOARD\s+OF\s+ELECTIONS|STATE\s+SUPREME|US\s+PRESIDENT|US\s+VICE|US\s+SENATOR|US\s+CONGRESS|NYS\s+|ASSESSOR|CLERK\s+OF\s+ASSESSORS|BUILDING\s+INSPECTOR|CODE\s+ENFORCEMENT|ZONING|STREET\s+SUPERVISOR|ACTING)\b/u.test(
      upper,
    )
  ) {
    return null;
  }

  if (unit.kind === 'county') {
    if (upper === 'COUNTY LEGISLATURE CHAIR') return 'chair_hint';
    if (upper === 'COUNTY EXECUTIVE') {
      return { officeTitle: 'County Executive', bodyName: null, seat: null, role: null };
    }
    if (upper === 'COUNTY CLERK') {
      return { officeTitle: 'County Clerk', bodyName: null, seat: null, role: null };
    }
    if (upper === 'COUNTY DISTRICT ATTORNEY') {
      return { officeTitle: 'District Attorney', bodyName: null, seat: null, role: null };
    }
    if (upper === 'COUNTY SHERIFF') {
      return { officeTitle: 'County Sheriff', bodyName: null, seat: null, role: null };
    }
    if (upper === 'COUNTY COURT JUDGE') {
      return {
        officeTitle: 'County Court Judge',
        bodyName: 'County Court',
        seat: null,
        role: null,
      };
    }
    if (upper === 'FAMILY COURT JUDGE') {
      return {
        officeTitle: 'Family Court Judge',
        bodyName: 'Family Court',
        seat: null,
        role: null,
      };
    }
    if (upper === 'COUNTY SURROGATE COURT JUDGE') {
      return {
        officeTitle: 'Surrogate Court Judge',
        bodyName: 'Surrogate Court',
        seat: null,
        role: null,
      };
    }
    const leg = /^COUNTY\s+LEGISLATOR\s*[–—-]\s*DISTRICT\s+0?(\d+)$/u.exec(upper);
    if (leg?.[1] !== undefined) {
      return {
        officeTitle: 'County Legislator',
        bodyName: 'County Legislature',
        seat: `District ${leg[1]}`,
        role: null,
      };
    }
    return null;
  }

  if (unit.kind === 'city') {
    if (/\bCITY\s+CLERK\b/u.test(upper)) return null;
    if (/\bCITY\s+MAYOR\b/u.test(upper)) {
      return { officeTitle: 'Mayor', bodyName: null, seat: null, role: null };
    }
    if (/\bCITY\s+COURT\s+JUDGE\b/u.test(upper)) {
      return { officeTitle: 'City Court Judge', bodyName: 'City Court', seat: null, role: null };
    }
    if (/\bCOUNCILMEMBER\s+AT\s+LARGE\b/u.test(upper)) {
      return {
        officeTitle: 'Councilmember',
        bodyName: 'City Council',
        seat: 'At-Large',
        role: null,
      };
    }
    const ward = /\bCOUNCILMEMBER\s*[–—-]\s*WARD\s+0?(\d+)\b/u.exec(upper);
    if (ward?.[1] !== undefined) {
      return {
        officeTitle: 'Councilmember',
        bodyName: 'City Council',
        seat: `Ward ${ward[1]}`,
        role: null,
      };
    }
    return null;
  }

  if (unit.kind === 'town') {
    if (/\bTOWN\s+SUPERVISOR\b/u.test(upper)) {
      return { officeTitle: 'Supervisor', bodyName: 'Town Board', seat: null, role: 'Supervisor' };
    }
    if (/\bTOWN\s+CLERK\b/u.test(upper)) {
      return { officeTitle: 'Town Clerk', bodyName: null, seat: null, role: null };
    }
    if (/\bTOWN\s+COUNCILMEMBER\b/u.test(upper)) {
      return { officeTitle: 'Councilmember', bodyName: 'Town Board', seat: null, role: null };
    }
    if (/\bHIGHWAY\s+SUPERINTENDENT\b/u.test(upper)) {
      return { officeTitle: 'Highway Superintendent', bodyName: null, seat: null, role: null };
    }
    if (/\bTOWN\s+JUSTICE\b/u.test(upper)) {
      return { officeTitle: 'Town Justice', bodyName: 'Town Court', seat: null, role: null };
    }
    if (/\bTAX\s+COLLECTOR\b/u.test(upper)) {
      return { officeTitle: 'Tax Collector', bodyName: null, seat: null, role: null };
    }
    return null;
  }

  if (unit.kind === 'village') {
    if (/\bVILLAGE\s+CLERK\b/u.test(upper)) return null;
    if (/\bVILLAGE\s+MAYOR\b/u.test(upper)) {
      return { officeTitle: 'Mayor', bodyName: null, seat: null, role: null };
    }
    if (/\bVILLAGE\s+TRUSTEE\b/u.test(upper)) {
      return { officeTitle: 'Trustee', bodyName: 'Board of Trustees', seat: null, role: null };
    }
    if (/\bVILLAGE\s+JUSTICE\b/u.test(upper)) {
      return { officeTitle: 'Village Justice', bodyName: 'Village Court', seat: null, role: null };
    }
    return null;
  }

  return null;
}

/**
 * Parses the Chautauqua County Board of Elections Directory of Municipal Officials PDF
 * (`Last Updated 12/18/2026`).
 */
export function parseNyChautauquaPdfPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  let detectedAsOf = entry.edition_date ?? null;
  const records: ChautauquaRecord[] = [];

  for (const page of pages) {
    let curLabelParts: string[] = [];
    let curValue = '';
    let prevLabelY: number | null = null;

    const flush = (): void => {
      if (curLabelParts.length > 0 && curValue !== '') {
        records.push({ label: words(curLabelParts.join(' ')), value: curValue });
      }
      curLabelParts = [];
      curValue = '';
      prevLabelY = null;
    };

    for (const line of page) {
      if (line.length === 0) continue;
      const y = line[0]?.y ?? 0;
      const full = lineText(line);
      const updated = /^Last\s+Updated\s+(\d{1,2}\/\d{1,2}\/\d{4})$/iu.exec(full);
      if (updated?.[1] !== undefined) {
        detectedAsOf = parseUsDate(updated[1]) ?? detectedAsOf;
        continue;
      }
      const left = lineRange(line, 0, 195);
      const mid = lineRange(line, 195, 445);
      if (left === '') continue;

      if (prevLabelY !== null && prevLabelY - y <= 20) {
        curLabelParts.push(left);
        prevLabelY = y;
      } else {
        flush();
        curLabelParts = [left];
        curValue = mid;
        prevLabelY = y;
      }
    }
    flush();
  }

  let activeUnit: ChautauquaUnit | null = { name: 'Chautauqua', kind: 'county' };
  let chairNameKey: string | null = null;
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const rec of records) {
    const unitChange = classifyChautauquaUnitHeading(rec.label, rec.value);
    if (unitChange === 'skip_section') {
      activeUnit = null;
      continue;
    }
    if (unitChange !== null) {
      activeUnit = unitChange;
      continue;
    }
    if (activeUnit === null) continue;

    // Skip vacancies and acting placeholders.
    if (/\b(?:VACAN(?:T|CY)|ACTING)\b/iu.test(rec.value)) continue;

    const office = classifyChautauquaOffice(rec.label, activeUnit);
    if (office === null) continue;

    let rawName = rec.value;
    let party: string | null = null;
    const partyMatch = CHAUTAUQUA_PARTY_SUFFIX_RE.exec(rawName);
    if (partyMatch?.[1] !== undefined && partyMatch[2] !== undefined) {
      rawName = words(partyMatch[1]);
      party = normalizeNyParty(partyMatch[2]);
    }
    const holder = cleanHolderWithNameFallback(normalizeCase(rawName));
    if (holder === null) continue;

    const holderKey = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (office === 'chair_hint') {
      chairNameKey = holderKey;
      continue;
    }

    const role =
      office.officeTitle === 'County Legislator' &&
      chairNameKey !== null &&
      holderKey === chairNameKey
        ? 'Chair'
        : office.role;

    const quoteParts = [activeUnit.name, office.officeTitle, office.seat, holder.full].filter(
      (p): p is string => p !== null && p !== '',
    );
    const row = directoryRow({
      directory: entry.directory,
      unit: {
        state: 'NY',
        name: activeUnit.name,
        kind: activeUnit.kind,
        county: 'Chautauqua',
      },
      officeTitle: office.officeTitle,
      bodyName: office.bodyName,
      seat: office.seat,
      role,
      holder,
      party,
      termStart: null,
      termEnd: null,
      asOf: detectedAsOf,
      readOn,
      sourceUrl,
      quote: words(quoteParts.join(' — ')),
    });
    if (rowCarriesContact(row) || withoutContact([row.quote]).length !== 1) return rows;
    const dedup = `${activeUnit.kind}|${activeUnit.name.toLowerCase()}|${office.officeTitle.toLowerCase()}|${(office.seat ?? '').toLowerCase()}|${holderKey}`;
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    rows.push(row);
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 2. Livingston County Board of Elections Elected Officials Booklet PDF (2026)
// ---------------------------------------------------------------------------

/** Terms ending on or before 2026-12-31 were voted on in Nov 2026 (after the March 2026 booklet). */
const LIVINGSTON_CONTINUING_FLOOR = '2026-12-31';

type LivingstonOffice = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
};

function classifyLivingstonOffice(
  rawLabel: string,
  unitKind: DirectoryUnitKind,
): LivingstonOffice | null {
  const clean = words(rawLabel).toLowerCase();
  if (unitKind === 'county') {
    if (clean === 'county judge') {
      return { officeTitle: 'County Court Judge', bodyName: 'County Court', role: null };
    }
    if (clean === 'county clerk') {
      return { officeTitle: 'County Clerk', bodyName: null, role: null };
    }
    if (clean === 'county treasurer') {
      return { officeTitle: 'County Treasurer', bodyName: null, role: null };
    }
    if (clean === 'district attorney') {
      return { officeTitle: 'District Attorney', bodyName: null, role: null };
    }
    if (clean === 'sheriff') {
      return { officeTitle: 'County Sheriff', bodyName: null, role: null };
    }
    if (clean === 'county coroner') {
      return { officeTitle: 'County Coroner', bodyName: null, role: null };
    }
    return null;
  }

  if (unitKind === 'town') {
    if (clean === 'supervisor') {
      return { officeTitle: 'Supervisor', bodyName: 'Town Board', role: 'Supervisor' };
    }
    if (clean === 'clerk') {
      return { officeTitle: 'Town Clerk', bodyName: null, role: null };
    }
    if (clean === 'justice' || clean === 'justices') {
      return { officeTitle: 'Town Justice', bodyName: 'Town Court', role: null };
    }
    if (clean === 'council members' || clean === 'council member') {
      return { officeTitle: 'Councilmember', bodyName: 'Town Board', role: null };
    }
    if (clean === 'supt. of highways' || clean === 'superintendent of highways') {
      return { officeTitle: 'Highway Superintendent', bodyName: null, role: null };
    }
    if (clean === 'tax collector') {
      return { officeTitle: 'Tax Collector', bodyName: null, role: null };
    }
    return null;
  }

  if (unitKind === 'village') {
    if (clean === 'mayor') {
      return { officeTitle: 'Mayor', bodyName: null, role: null };
    }
    if (clean === 'justice' || clean === 'justices') {
      return { officeTitle: 'Village Justice', bodyName: 'Village Court', role: null };
    }
    if (clean === 'trustees' || clean === 'trustee') {
      return { officeTitle: 'Trustee', bodyName: 'Board of Trustees', role: null };
    }
    return null;
  }

  return null;
}

/**
 * Parses the Livingston County Board of Elections Elected Officials Booklet PDF (2026), emitting
 * only county, town, and village officials whose explicit `Term expires: MM/DD/YYYY` date extends
 * past 2026-12-31.
 */
export function parseNyLivingstonPdfPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  let detectedAsOf = entry.edition_date ?? '2026-03-25';
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    if (page.length === 0) continue;

    // Check TOC/cover for `updated M/D/YY`.
    for (const line of page) {
      const m = /\bupdated\s+(\d{1,2}\/\d{1,2}\/\d{2,4})\b/iu.exec(lineText(line));
      if (m?.[1] !== undefined) {
        detectedAsOf = parseUsDate(m[1]) ?? detectedAsOf;
      }
    }

    const header = lineText(page[0] ?? []);
    let unitName: string | null = null;
    let unitKind: DirectoryUnitKind | null = null;

    if (/^Livingston\s+County\s+Elected\s+Officials$/iu.test(header)) {
      unitName = 'Livingston';
      unitKind = 'county';
    } else {
      const town = /^Town\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(header);
      if (town?.[1] !== undefined) {
        unitName = words(town[1]);
        unitKind = 'town';
      } else {
        const village = /^Village\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(header);
        if (village?.[1] !== undefined) {
          unitName = words(village[1]);
          unitKind = 'village';
        }
      }
    }
    if (unitName === null || unitKind === null) continue;

    let activeOffice: LivingstonOffice | null = null;

    for (let i = 1; i < page.length; i += 1) {
      const line = page[i];
      if (line === undefined || line.length === 0) continue;
      const full = lineText(line);
      const termMatch = /\bTerm\s+expires\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})\b/iu.exec(full);
      if (termMatch?.[1] === undefined) continue;

      const left = lineRange(line, 0, 175);
      if (left !== '') {
        const classified = classifyLivingstonOffice(left, unitKind);
        if (classified !== null) {
          activeOffice = classified;
        }
      }
      if (activeOffice === null) continue;

      const termEnd = parseUsDate(termMatch[1]);
      if (
        termEnd === null ||
        termEnd <= LIVINGSTON_CONTINUING_FLOOR ||
        isTermEndBeyondReaderFloor(termEnd, readOn)
      ) {
        continue;
      }

      const midRaw = lineRange(line, 175, 355);
      if (midRaw === '' || /\bVACAN(?:T|CY)\b/iu.test(midRaw)) continue;

      let party: string | null = null;
      const partyMatch = /\(([RDCWB])\)\s*$/u.exec(midRaw);
      if (partyMatch?.[1] !== undefined) {
        party = normalizeNyParty(partyMatch[1]);
      }
      const rawName = words(midRaw.replace(/\s*\([RDCWB]\)\s*$/u, ''));
      const holder = cleanHolderWithNameFallback(rawName);
      if (holder === null) continue;

      const quote = words(
        `${unitName} — ${activeOffice.officeTitle} — ${holder.full} — ${termEnd}`,
      );
      const row = directoryRow({
        directory: entry.directory,
        unit: {
          state: 'NY',
          name: unitName,
          kind: unitKind,
          county: 'Livingston',
        },
        officeTitle: activeOffice.officeTitle,
        bodyName: activeOffice.bodyName,
        seat: null,
        role: activeOffice.role,
        holder,
        party,
        termStart: null,
        termEnd,
        asOf: detectedAsOf,
        readOn,
        sourceUrl,
        quote,
      });
      if (rowCarriesContact(row) || withoutContact([row.quote]).length !== 1) continue;
      const dedup = `${unitKind}|${unitName.toLowerCase()}|${activeOffice.officeTitle.toLowerCase()}|${nameKey(holder.first, holder.last) ?? holder.full.toLowerCase()}`;
      if (seen.has(dedup)) continue;
      seen.add(dedup);
      rows.push(row);
    }
  }

  return rows;
}
