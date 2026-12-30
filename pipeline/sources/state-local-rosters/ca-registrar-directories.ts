// California county registrar and auditor local elected-officials directory readers driven by
// `data/county-local-directories.yaml` (`shape: 'ca_registrar_directory'`).
//
// Covers:
// 1. San Bernardino County (`ca-san-bernardino-local-directory`): three undated HTML pages
//    (special districts, cities/towns, schools) paired with the October 6, 2026 Appointments in
//    Lieu of Election PDF notices (special districts + schools). Enforces the three-new-Nov-2026-
//    winners freshness guard before admitting undated HTML rows, while always emitting verified
//    Appointments-in-Lieu rows (terms Dec 2026 – Dec 2028/2030) and letting the notices win over
//    conflicting HTML rows once the roster refreshes.
// 2. Sacramento County (`ca-sacramento-local-directory`): twelve HTML category pages with
//    per-row Next Election filtering (refusing expired Nov 3, 2026 seats and appointed RCDs).
// 3. Santa Cruz County (`ca-santa-cruz-local-directory`): eight category pages discovering all
//    47 board pages, filtering out appointed boards/seats and any expired terms.
// 4. Sonoma County (`ca-sonoma-special-district-directory`): Auditor-Controller Special District
//    Roster PDF, excluding dependent Board-of-Supervisors zones, appointed boards, JPAs, and all
//    terms expiring on or before the read date.
//
// Zero-PII streaming (`rowCarriesContact` + `withoutContact`) is enforced across all four readers.
import { load } from 'cheerio';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  filterRowsForStaleDirectoryEdition,
  isDirectoryEditionCurrent,
  resolveBareYearTermEndIso,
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
import { parseFresnoSpecialDistrictRoster } from './ca-fresno-districts.ts';
import {
  cleanRows,
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
  isTermEndBeyondReaderFloor,
} from './types.ts';

const VACANT_RE =
  /^(?:vacant|vacancy|open(?:\s+seat|\s+position)?|none(?:\s+on\s+record\.?)?|n\/a|tbd|unfilled|pending|to\s+be\s+appointed|no\s+incumbent)$/iu;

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
  return words(raw.replace(/(?:\u200b|\u200c|\u200d|\ufeff)/gu, ''));
}

function flipLastFirst(raw: string): string {
  const cleaned = stripZeroWidth(raw);
  const comma = cleaned.indexOf(',');
  if (comma === -1) return cleaned;
  const before = cleaned.slice(0, comma).trim();
  const after = cleaned.slice(comma + 1).trim();
  if (after === '') return before;
  // Do not flip suffix commas like "John Smith, Jr." or "Jane Doe, III"
  if (/^(?:Jr\.?|Sr\.?|II|III|IV|V|Esq\.?)$/iu.test(after)) return cleaned;
  return `${after} ${before}`;
}

function parseCaPerson(raw: string, opts?: { readonly lastFirst?: boolean }): HolderName | null {
  let text = stripZeroWidth(raw)
    .replace(/[“”]/gu, '"')
    .replace(/[‘’]/gu, "'")
    .replace(/\[email\s*protected\]/giu, ' ')
    .replace(/,\s*ESQ\.?$/iu, '')
    .replace(/^(?:Hon\.|Honorable|Dr\.|Mr\.|Mrs\.|Ms\.)\s+/iu, '')
    .trim();
  if (text === '' || VACANT_RE.test(text)) return null;
  if (/\d|@|https?:\/\/|www\./iu.test(text)) return null;
  if (opts?.lastFirst === true) {
    text = flipLastFirst(text);
  }
  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  const holder = cleanHolder(text) ?? holderName(text);
  if (holder === null || holder.first === null || holder.last === null) return null;
  return holder;
}

function normalizeUnitKey(name: string): string {
  return name
    .toLowerCase()
    .replace(
      /\b(?:the|of|and|county|district|dist|unified|school|elementary|high|joint|water|agency|community|services|csd|fire|protection|recreation|park|airport|municipal|utilities|healthcare|hospital|city|town)\b/gu,
      ' ',
    )
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normalizeSeatKey(seat: string | null): string {
  if (seat === null) return '';
  return seat
    .toLowerCase()
    .replace(/\b(?:trustee\s+area|sub-?area|area|division|district|ward|zone|seat)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, '')
    .trim();
}

function extractSeatLabel(raw: string): {
  readonly seat: string | null;
  readonly stripped: string;
} {
  const m =
    /(?:^|,|\s+-\s+|\s+)(?:[Tt]rustee\s+[Aa]rea|[Ss]ub-?[Aa]rea|[Aa]rea|[Dd]ivision|[Dd]istrict|[Ww]ard|[Zz]one|[Ss]eat)\s+(\d+[A-Za-z]?|[A-H](?![A-Za-z]))\b/u.exec(
      raw,
    );
  if (m?.[0] === undefined) return { seat: null, stripped: words(raw) };
  const label = m[0].replace(/^[\s,-]+/u, '').trim();
  const stripped = words(`${raw.slice(0, m.index)} ${raw.slice(m.index + m[0].length)}`)
    .replace(/^[\s,-]+|[\s,-]+$/gu, '')
    .trim();
  return { seat: label, stripped };
}

function makeCaRow(opts: {
  readonly directory: string;
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName?: string | null;
  readonly seat?: string | null;
  readonly role?: string | null;
  readonly holder: HolderName;
  readonly termStart?: string | null;
  readonly termEnd?: string | null;
  readonly termYears?: number | null;
  readonly electionMonth?: number | null;
  readonly electionYears?: readonly number[];
  readonly electedFrom?: string | null;
  readonly bodySize?: number | null;
  readonly unitSite?: string | null;
  readonly asOf?: string | null;
  readonly readOn: string;
  readonly sourceUrl: string;
  readonly quote: string;
}): DirectoryRow | null {
  const unitName = words(opts.unitName);
  const officeTitle = words(opts.officeTitle);
  if (unitName === '' || officeTitle === '') return null;
  const row = directoryRow({
    directory: opts.directory,
    unit: {
      state: 'CA',
      name: unitName,
      kind: opts.unitKind,
      county: opts.county,
    },
    officeTitle,
    bodyName: opts.bodyName ?? null,
    seat: opts.seat ?? null,
    holder: opts.holder,
    role: opts.role ?? null,
    termStart: opts.termStart ?? null,
    termEnd: opts.termEnd ?? null,
    termYears: opts.termYears ?? null,
    selection: 'elected',
    electionMonth: opts.electionMonth ?? null,
    electionYears: opts.electionYears ?? [],
    electedFrom: opts.electedFrom ?? null,
    bodySize: opts.bodySize ?? null,
    unitSite: opts.unitSite ?? null,
    sourceUrl: opts.sourceUrl,
    quote: words(opts.quote),
    readOn: opts.readOn,
    asOf: opts.asOf ?? null,
  });
  return rowCarriesContact(row) ? null : row;
}

// ============================================================================
// 1. SAN BERNARDINO COUNTY (3 HTML pages + 2 Appointments-in-Lieu PDFs)
// ============================================================================

export const SAN_BERNARDINO_HTML_PAGES: readonly {
  readonly url: string;
  readonly defaultKind: DirectoryUnitKind;
}[] = [
  {
    url: 'https://elections.sbcounty.gov/elected-officials-candidates/special-district/',
    defaultKind: 'special_district',
  },
  {
    url: 'https://elections.sbcounty.gov/elected-officials-candidates/municipal/',
    defaultKind: 'city',
  },
  {
    url: 'https://elections.sbcounty.gov/elected-officials-candidates/school/',
    defaultKind: 'school_district',
  },
];

export const SAN_BERNARDINO_IN_LIEU_PDFS: readonly {
  readonly url: string;
  readonly kind: DirectoryUnitKind;
  readonly lastFirst: boolean;
}[] = [
  {
    url: 'https://uploads.rov.sbcounty.gov/rov/News/2026/1103/PublicNotice_AppointmentsInLieuSpecials.pdf',
    kind: 'special_district',
    lastFirst: false,
  },
  {
    url: 'https://uploads.rov.sbcounty.gov/rov/News/2026/1103/PublicNotice_AppointmentsInLieuSchools.pdf',
    kind: 'school_district',
    lastFirst: true,
  },
];

/**
 * Newly seated (non-incumbent) November 3, 2026 appointees-in-lieu who were NOT present on the
 * pre-turnover undated San Bernardino HTML roster. At least 3 of these `(lastName, unitFragment)`
 * pairs must appear on the undated HTML roster before the undated HTML pages are admitted.
 */
export const SAN_BERNARDINO_NEW_NOV_2026_SENTINELS: readonly {
  readonly last: string;
  readonly unitIncludes: string;
}[] = [
  { last: 'miller', unitIncludes: 'apple valley foothill' },
  { last: 'miller', unitIncludes: 'arrowbear' },
  { last: 'seifert', unitIncludes: 'big bear airport' },
  { last: 'martinez', unitIncludes: 'bighorn' },
  { last: 'carpenter', unitIncludes: 'crestline-lake arrowhead' },
  { last: 'duenas', unitIncludes: 'inland empire utilities' },
  { last: 'fawke', unitIncludes: 'joshua basin' },
  { last: 'cregut', unitIncludes: 'mariana ranchos' },
  { last: 'duran', unitIncludes: 'rim of the world recreation' },
  { last: 'martin', unitIncludes: 'yermo' },
  { last: 'sturgill', unitIncludes: 'yucca valley airport' },
  { last: 'saiz', unitIncludes: 'barstow unified' },
  { last: 'renteria', unitIncludes: 'central school' },
  { last: 'martinez', unitIncludes: 'cucamonga school' },
  { last: 'sweeney', unitIncludes: 'mountain view' },
  { last: 'gonzalez', unitIncludes: 'ontario-montclair' },
  { last: 'boschelli', unitIncludes: 'palo verde' },
  { last: 'warner', unitIncludes: 'yucaipa-calimesa' },
];

export const SAN_BERNARDINO_MIN_NEW_WINNERS = 3;

const SB_LEAD_COUNTY_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/^County\s+of\s+Riverside\b/iu, 'Riverside'],
  [/^County\s+of\s+Kern\b/iu, 'Kern'],
  [/\bEast\s+Kern\s+Healthcare\b/iu, 'Kern'],
  [/\bKern\s+Community\s+College\b/iu, 'Kern'],
  [/\bPalo\s+Verde\s+Community\s+College\b/iu, 'Riverside'],
];

function resolveSanBernardinoUnit(
  rawUnit: string,
  defaultKind: DirectoryUnitKind,
): { readonly unitName: string; readonly unitKind: DirectoryUnitKind; readonly county: string } {
  const cleaned = stripZeroWidth(rawUnit);
  let county = 'San Bernardino';
  for (const [pattern, lead] of SB_LEAD_COUNTY_PATTERNS) {
    if (pattern.test(cleaned)) {
      county = lead;
      break;
    }
  }
  if (/^Town\s+of\s+/iu.test(cleaned)) {
    return { unitName: words(cleaned.replace(/^Town\s+of\s+/iu, '')), unitKind: 'town', county };
  }
  if (/^City\s+of\s+/iu.test(cleaned)) {
    return { unitName: words(cleaned.replace(/^City\s+of\s+/iu, '')), unitKind: 'city', county };
  }
  if (/^County\s+of\s+([A-Za-z ]+)$/iu.test(cleaned) && defaultKind === 'school_district') {
    const cName = words(cleaned.replace(/^County\s+of\s+/iu, ''));
    return { unitName: `${cName} County Board of Education`, unitKind: 'school_district', county };
  }
  return { unitName: cleaned, unitKind: defaultKind, county };
}

function isSanBernardinoOfficeHeading(text: string): boolean {
  return /^(?:Mayor|Member\b|City\s+(?:Clerk|Treasurer|Attorney|Auditor|Council)|Town\s+(?:Clerk|Treasurer|Council)|Director|Trustee|Board\s+Member|Commissioner|President)/iu.test(
    text,
  );
}

/** Parses one San Bernardino County Elections HTML page (special district, municipal, or school). */
export function parseSanBernardinoHtmlPage(
  html: string,
  opts: {
    readonly directory: string;
    readonly defaultKind: DirectoryUnitKind;
    readonly readOn: string;
    readonly sourceUrl: string;
  },
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  let currentUnit: {
    readonly unitName: string;
    readonly unitKind: DirectoryUnitKind;
    readonly county: string;
    readonly raw: string;
  } | null = null;
  let currentOfficeRaw = '';

  $('table tr').each((index, tr) => {
    if (index === 0) return;
    const cells = $(tr).find('th, td');
    if (cells.length === 1) {
      const label = stripZeroWidth(cells.first().text());
      if (label === '') return;
      const trStyle = ($(tr).attr('style') ?? '').toLowerCase();
      const isBlackHeading = /background-color\s*:\s*black/u.test(trStyle);
      const isGreyHeading = /background-color\s*:\s*gr[ae]y/u.test(trStyle);

      if (isBlackHeading || (!isGreyHeading && !isSanBernardinoOfficeHeading(label))) {
        const resolved = resolveSanBernardinoUnit(label, opts.defaultKind);
        currentUnit = { ...resolved, raw: label };
        currentOfficeRaw = '';
      } else {
        currentOfficeRaw = label;
      }
      return;
    }

    if (cells.length >= 2 && currentUnit !== null && currentOfficeRaw !== '') {
      const rawName = stripZeroWidth(cells.eq(0).text());
      const holder = parseCaPerson(rawName, { lastFirst: true });
      if (holder === null) return;

      // Only read the official website link from column 2 ("Click Here"); never read Phone (col 1) or Email (col 3).
      const siteHref = cells.eq(2).find('a[href]').first().attr('href') ?? null;
      const unitSite = siteHref !== null ? officialUrl(siteHref) : null;

      const seatSplit = extractSeatLabel(currentOfficeRaw);
      const officeTitle = seatSplit.stripped || currentOfficeRaw;
      const bodyName =
        currentUnit.unitKind === 'city'
          ? 'City Council'
          : currentUnit.unitKind === 'town'
            ? 'Town Council'
            : currentUnit.unitKind === 'school_district'
              ? 'Governing Board'
              : 'Board of Directors';

      const row = makeCaRow({
        directory: opts.directory,
        county: currentUnit.county,
        unitName: currentUnit.unitName,
        unitKind: currentUnit.unitKind,
        officeTitle,
        bodyName,
        seat: seatSplit.seat,
        holder,
        unitSite,
        readOn: opts.readOn,
        sourceUrl: opts.sourceUrl,
        quote: `${currentUnit.raw} | ${currentOfficeRaw} | ${holder.full}`,
      });
      if (row !== null) rows.push(row);
    }
  });

  return cleanRows(rows).rows;
}

/** Parses one San Bernardino County Appointments in Lieu of Election PDF notice (special districts or schools). */
export function parseSanBernardinoInLieuPdf(
  pages: readonly (readonly PdfLine[])[],
  opts: {
    readonly directory: string;
    readonly kind: DirectoryUnitKind;
    readonly lastFirst: boolean;
    readonly readOn: string;
    readonly sourceUrl: string;
  },
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let electionYear = 2026;
  let noticeDateIso: string | null = null;

  for (const line of pages[0] ?? []) {
    const text = words(line.map((item) => item.str).join(' '));
    const elecMatch = /NOVEMBER\s+\d{1,2},\s*(20\d{2})\b/iu.exec(text);
    if (elecMatch?.[1]) electionYear = Number(elecMatch[1]);
    const heldMatch = /held\s+on\s+([A-Za-z]+)\s+(\d{1,2}),\s*(20\d{2})\b/iu.exec(text);
    if (heldMatch?.[1] && heldMatch[2] && heldMatch[3]) {
      const month = MONTH_INDEX[heldMatch[1].toLowerCase()];
      if (month !== undefined) {
        noticeDateIso = `${heldMatch[3]}-${String(month).padStart(2, '0')}-${heldMatch[2].padStart(2, '0')}`;
      }
    }
  }
  if (noticeDateIso === null) {
    noticeDateIso = `${String(electionYear)}-10-06`;
  }

  for (const page of pages) {
    const termIndices: number[] = [];
    page.forEach((line, idx) => {
      const termText = words(
        line
          .filter((item) => item.x >= 470)
          .map((item) => item.str)
          .join(' '),
      );
      if (/^[24]\s+years?$/iu.test(termText)) {
        termIndices.push(idx);
      }
    });

    for (let k = 0; k < termIndices.length; k += 1) {
      const ti = termIndices[k];
      if (ti === undefined) continue;
      const anchorLine = page[ti];
      if (anchorLine === undefined) continue;
      const prevTi = k > 0 ? (termIndices[k - 1] ?? -1) : -1;
      const nextTi = k + 1 < termIndices.length ? (termIndices[k + 1] ?? page.length) : page.length;
      const anchorY = anchorLine[0]?.y ?? 0;

      const termText = words(
        anchorLine
          .filter((item) => item.x >= 470)
          .map((item) => item.str)
          .join(' '),
      );
      const termYearsMatch = /^([24])\s+years?$/iu.exec(termText);
      if (!termYearsMatch?.[1]) continue;
      const termYears = Number(termYearsMatch[1]);

      const nameParts: string[] = [];
      const officeParts: string[] = [];
      const start = Math.max(prevTi + 1, ti - 1);
      const end = Math.min(nextTi - 1, ti + 1);

      for (let j = start; j <= end; j += 1) {
        const line = page[j];
        if (line === undefined || line.length === 0) continue;
        const yDiff = Math.abs((line[0]?.y ?? 0) - anchorY);
        if (j !== ti && yDiff > 12) continue;

        const nameCol = words(
          line
            .filter((item) => item.x < 205)
            .map((item) => item.str)
            .join(' '),
        );
        const officeCol = words(
          line
            .filter((item) => item.x >= 205 && item.x < 470)
            .map((item) => item.str)
            .join(' '),
        );
        if (
          nameCol !== '' &&
          !/^(?:Name|PAGE\b|NOVEMBER\b|OCTOBER\b|SPECIAL\s+DISTRICTS|SCHOOL\s+DISTRICT)/iu.test(
            nameCol,
          )
        ) {
          nameParts.push(nameCol);
        }
        if (officeCol !== '' && !/^District\s*\/\s*Office$/iu.test(officeCol)) {
          officeParts.push(officeCol);
        }
      }

      const holder = parseCaPerson(nameParts.join(' '), { lastFirst: opts.lastFirst });
      const districtOffice = words(officeParts.join(' '));
      if (holder === null || districtOffice === '') continue;

      const splitIdx = districtOffice.search(/\bMember,\s+(?:Board|Governing\s+Board)/iu);
      let rawUnit = districtOffice;
      let rawOffice =
        opts.kind === 'school_district' ? 'Member, Governing Board' : 'Member, Board of Directors';
      if (splitIdx > 0) {
        rawUnit = words(districtOffice.slice(0, splitIdx));
        rawOffice = words(districtOffice.slice(splitIdx));
      }

      // Normalize "San Bernardino County" + "Member, Board of Education, Area A"
      if (
        /^San\s+Bernardino\s+County$/iu.test(rawUnit) &&
        /Board\s+of\s+Education/iu.test(rawOffice)
      ) {
        rawUnit = 'County of San Bernardino';
      }

      const resolved = resolveSanBernardinoUnit(rawUnit, opts.kind);
      const cleanedOffice = rawOffice.replace(/,?\s*\(Short\s+Term\)\s*$/iu, '').trim();
      const seatSplit = extractSeatLabel(cleanedOffice);
      const endYear = electionYear + termYears;
      const termEnd = resolveBareYearTermEndIso(endYear, 'CA', resolved.unitKind);
      if (termEnd === null || isTermEndBeyondReaderFloor(termEnd, opts.readOn)) continue;

      const row = makeCaRow({
        directory: opts.directory,
        county: resolved.county,
        unitName: resolved.unitName,
        unitKind: resolved.unitKind,
        officeTitle: seatSplit.stripped || cleanedOffice,
        bodyName:
          resolved.unitKind === 'school_district' ? 'Governing Board' : 'Board of Directors',
        seat: seatSplit.seat,
        holder,
        termStart: `${String(electionYear)}-12`,
        termEnd,
        termYears,
        electionMonth: 11,
        electionYears: [endYear],
        asOf: noticeDateIso,
        readOn: opts.readOn,
        sourceUrl: opts.sourceUrl,
        quote: `${districtOffice} | ${holder.full} | ${termText} (Appointed in lieu of election)`,
      });
      if (row !== null) rows.push(row);
    }
  }

  return cleanRows(rows).rows;
}

/** Counts how many NEW (non-incumbent) Nov 3, 2026 sentinels appear on the undated San Bernardino HTML roster. */
export function countNewSanBernardinoNov2026RosterMatches(
  rosterRows: readonly DirectoryRow[],
): number {
  let matched = 0;
  for (const sentinel of SAN_BERNARDINO_NEW_NOV_2026_SENTINELS) {
    const found = rosterRows.some((row) => {
      const last = row.holder?.last?.toLowerCase() ?? '';
      const unitLower = row.unit.name.toLowerCase();
      return last === sentinel.last && unitLower.includes(sentinel.unitIncludes);
    });
    if (found) matched += 1;
  }
  return matched;
}

/**
 * Merges the San Bernardino undated HTML roster with the October 6, 2026 Appointments-in-Lieu
 * PDF notices:
 * - If fewer than 3 NEW November 3, 2026 winners/appointees appear on the undated HTML roster,
 *   the undated HTML rows are held (preventing stale pre-December-2026 incumbents from leaking)
 *   and ONLY the verified Appointments-in-Lieu rows are returned.
 * - Once at least 3 NEW November 3, 2026 winners/appointees appear on the undated HTML roster,
 *   the HTML rows are admitted and Appointments-in-Lieu rows override conflicting `(unit, seat)`
 *   entries and deduplicate at-large boards by person.
 */
export function mergeSanBernardinoRosterAndInLieu(
  rosterRows: readonly DirectoryRow[],
  inLieuRows: readonly DirectoryRow[],
  opts?: {
    /**
     * Optional predicate identifying HTML roster rows proven NOT voted in the November 2026
     * election (e.g. staggered 2024-2028 seats). When supplied and the HTML roster is still on its
     * pre-election edition, ONLY those unvoted seats are admitted alongside Appointments-in-Lieu
     * rows so contested Nov 2026 seats are never overwritten by old boards.
     */
    readonly isUnvotedSeat?: (row: DirectoryRow) => boolean;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly rosterAdmitted: boolean;
  readonly newWinnerMatches: number;
} {
  const newWinnerMatches = countNewSanBernardinoNov2026RosterMatches(rosterRows);
  const rosterAdmitted = newWinnerMatches >= SAN_BERNARDINO_MIN_NEW_WINNERS;

  const inLieuByUnitSeat = new Set<string>();
  const inLieuByUnitPerson = new Set<string>();
  for (const row of inLieuRows) {
    const uKey = normalizeUnitKey(row.unit.name);
    const sKey = normalizeSeatKey(row.seat);
    if (sKey !== '') inLieuByUnitSeat.add(`${uKey}|${sKey}`);
    const last = row.holder?.last?.toLowerCase() ?? '';
    const first = row.holder?.first?.toLowerCase().slice(0, 3) ?? '';
    if (last !== '') inLieuByUnitPerson.add(`${uKey}|${last}|${first}`);
  }

  if (!rosterAdmitted) {
    if (opts?.isUnvotedSeat === undefined) {
      return { rows: cleanRows(inLieuRows).rows, rosterAdmitted: false, newWinnerMatches };
    }
    const partial: DirectoryRow[] = [...inLieuRows];
    for (const row of rosterRows) {
      if (!opts.isUnvotedSeat(row)) continue;
      const uKey = normalizeUnitKey(row.unit.name);
      const sKey = normalizeSeatKey(row.seat);
      if (sKey !== '' && inLieuByUnitSeat.has(`${uKey}|${sKey}`)) continue;
      const last = row.holder?.last?.toLowerCase() ?? '';
      const first = row.holder?.first?.toLowerCase().slice(0, 3) ?? '';
      if (last !== '' && inLieuByUnitPerson.has(`${uKey}|${last}|${first}`)) continue;
      partial.push(row);
    }
    return { rows: cleanRows(partial).rows, rosterAdmitted: false, newWinnerMatches };
  }

  const merged: DirectoryRow[] = [...inLieuRows];
  for (const row of rosterRows) {
    const uKey = normalizeUnitKey(row.unit.name);
    const sKey = normalizeSeatKey(row.seat);
    if (sKey !== '' && inLieuByUnitSeat.has(`${uKey}|${sKey}`)) continue;
    const last = row.holder?.last?.toLowerCase() ?? '';
    const first = row.holder?.first?.toLowerCase().slice(0, 3) ?? '';
    if (last !== '' && inLieuByUnitPerson.has(`${uKey}|${last}|${first}`)) continue;
    merged.push(row);
  }

  return { rows: cleanRows(merged).rows, rosterAdmitted: true, newWinnerMatches };
}

// ============================================================================
// 2. SACRAMENTO COUNTY (12 HTML pages on elections.saccounty.gov)
// ============================================================================

export const SACRAMENTO_OFFICIALS_PAGES: readonly {
  readonly url: string;
  readonly kind: DirectoryUnitKind;
}[] = [
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--cities.html',
    kind: 'city',
  },
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--community-services-districts.html',
    kind: 'special_district',
  },
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--fire-districts.html',
    kind: 'special_district',
  },
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--flood-control-districts.html',
    kind: 'special_district',
  },
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--municipal-utility-districts.html',
    kind: 'special_district',
  },
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--recreation-and-park-districts.html',
    kind: 'special_district',
  },
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--resource-conservation-districts.html',
    kind: 'special_district',
  },
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--board-of-education.html',
    kind: 'school_district',
  },
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--community-college-districts.html',
    kind: 'school_district',
  },
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--school-districts.html',
    kind: 'school_district',
  },
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--water-and-irrigation-districts.html',
    kind: 'special_district',
  },
  {
    url: 'https://elections.saccounty.gov/content/vre/us/en/list-of-elected-officials/list-of-elected-officials--geologic-hazard-abatement-district.html',
    kind: 'special_district',
  },
];

function parseEarliestSlashDate(
  raw: string,
): { readonly iso: string; readonly year: number; readonly month: number } | null {
  const cleaned = stripZeroWidth(raw);
  const matches = [
    ...cleaned.matchAll(/\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/gu),
  ];
  let earliest: { readonly iso: string; readonly year: number; readonly month: number } | null =
    null;
  for (const m of matches) {
    if (!m[1] || !m[2] || !m[3]) continue;
    const month = Number(m[1]);
    const day = Number(m[2]);
    const year = Number(m[3]);
    const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (earliest === null || iso < earliest.iso) {
      earliest = { iso, year, month };
    }
  }
  return earliest;
}

/** Parses one Sacramento County Elections category HTML page into active zero-PII rows. */
export function parseSacramentoOfficialsPage(
  html: string,
  opts: {
    readonly directory: string;
    readonly kind: DirectoryUnitKind;
    readonly readOn: string;
    readonly sourceUrl: string;
  },
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];

  $('table').each((_, tbl) => {
    const trs = $(tbl).find('tr');
    if (trs.length < 2) return;

    const headerCells = trs
      .first()
      .find('th, td')
      .map((__, c) => stripZeroWidth($(c).text()).toLowerCase())
      .get();
    if (headerCells.length < 4) return;

    // Require an elected "Next Election" column; skip appointed RCD tables ("Date Appointed**" / "Term Ends").
    const hasNextElection = headerCells.some((cell) => /next\s+election/u.test(cell));
    const isAppointedOnly = headerCells.some((cell) => /^date\s+appointed/u.test(cell));
    if (!hasNextElection || isAppointedOnly) return;

    const rawCaption = stripZeroWidth($(tbl).find('caption').text());
    const rawH2 = stripZeroWidth($(tbl).prevAll('h2').first().text());
    const useCaption = rawCaption !== '' && !/telephone\s+number|facsimile/iu.test(rawCaption);
    let rawHeading = useCaption ? rawCaption : rawH2;
    if (rawHeading === '') return;

    // Extract cross-county lead-county note from either caption or h2
    const controlledMatch =
      /\(Controlled\s+by\s+([A-Za-z ]+?)\s+County\)/iu.exec(rawCaption) ??
      /\(Controlled\s+by\s+([A-Za-z ]+?)\s+County\)/iu.exec(rawH2);
    const county = controlledMatch?.[1] ? words(controlledMatch[1]) : 'Sacramento';

    rawHeading = words(
      rawHeading
        .replace(/\(Controlled\s+by\s+[^)]+\)/giu, '')
        .replace(/\(CSD\)/giu, '')
        .replace(/\bDisrict\b/gu, 'District'),
    );

    let unitKind: DirectoryUnitKind = opts.kind;
    let unitName = rawHeading;
    if (/^City\s+of\s+/iu.test(unitName)) {
      unitKind = 'city';
      unitName = words(unitName.replace(/^City\s+of\s+/iu, ''));
    } else if (/^Town\s+of\s+/iu.test(unitName)) {
      unitKind = 'town';
      unitName = words(unitName.replace(/^Town\s+of\s+/iu, ''));
    }

    trs.slice(1).each((__, tr) => {
      const cells = $(tr)
        .find('td, th')
        .map((___, c) => stripZeroWidth($(c).text()))
        .get();
      if (cells.length < 4) return;

      const rawPos = cells[0] ?? '';
      let rawHolder = cells[1] ?? '';
      const rawNext = cells[3] ?? '';

      let electedFrom: string | null = null;
      if (/\s*-\s*At\s+Large\s*$/iu.test(rawHolder)) {
        electedFrom = 'At large';
        rawHolder = rawHolder.replace(/\s*-\s*At\s+Large\s*$/iu, '').trim();
      }
      // Strip inline vacancy/resignation parenthetical notes like "(Gina Jamerson resigned 02/17/2024)"
      // while preserving short nicknames like "(BJ)".
      rawHolder = words(
        rawHolder.replace(/\([^)]*(?:resigned|deceased|vacated|replaced|appointed)[^)]*\)/giu, ''),
      );

      const holder = parseCaPerson(rawHolder);
      if (holder === null) return;

      const nextElection = parseEarliestSlashDate(rawNext);
      if (nextElection === null || nextElection.iso <= opts.readOn) return;

      const termEnd = resolveBareYearTermEndIso(nextElection.year, 'CA', unitKind);
      if (termEnd === null || isTermEndBeyondReaderFloor(termEnd, opts.readOn)) return;

      const seatSplit = extractSeatLabel(rawPos);
      const officeTitle = seatSplit.stripped || rawPos;
      const bodyName =
        unitKind === 'city'
          ? 'City Council'
          : unitKind === 'town'
            ? 'Town Council'
            : unitKind === 'school_district'
              ? 'Governing Board'
              : 'Board of Directors';

      const row = makeCaRow({
        directory: opts.directory,
        county,
        unitName,
        unitKind,
        officeTitle,
        bodyName,
        seat: seatSplit.seat,
        holder,
        termEnd,
        electionMonth: nextElection.month,
        electionYears: [nextElection.year],
        electedFrom: seatSplit.seat === null ? electedFrom : null,
        readOn: opts.readOn,
        sourceUrl: opts.sourceUrl,
        quote: `${rawHeading} | ${rawPos} | ${holder.full} | Next Election: ${nextElection.iso}`,
      });
      if (row !== null) rows.push(row);
    });
  });

  return cleanRows(rows).rows;
}

// ============================================================================
// 3. SANTA CRUZ COUNTY (8 category pages -> 47 board pages)
// ============================================================================

export const SANTA_CRUZ_CATEGORIES: readonly {
  readonly slug: string;
  readonly url: string;
  readonly kind: DirectoryUnitKind;
}[] = [
  {
    slug: 'city',
    url: 'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/city.aspx',
    kind: 'city',
  },
  {
    slug: 'CommunityCollege',
    url: 'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/CommunityCollege.aspx',
    kind: 'school_district',
  },
  {
    slug: 'BoardsofEducation',
    url: 'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/BoardsofEducation.aspx',
    kind: 'school_district',
  },
  {
    slug: 'SchoolDistricts',
    url: 'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/SchoolDistricts.aspx',
    kind: 'school_district',
  },
  {
    slug: 'FireDistricts',
    url: 'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/FireDistricts.aspx',
    kind: 'special_district',
  },
  {
    slug: 'WaterDistricts',
    url: 'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/WaterDistricts.aspx',
    kind: 'special_district',
  },
  {
    slug: 'RecreationDistricts',
    url: 'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/RecreationDistricts.aspx',
    kind: 'special_district',
  },
  {
    slug: 'OtherDistricts',
    url: 'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/OtherDistricts.aspx',
    kind: 'special_district',
  },
];

const SANTA_CRUZ_CANONICAL_ORIGIN = 'https://votescount.santacruzcountyca.gov';
const SANTA_CRUZ_ROSTER_PREFIX = '/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/';

const SANTA_CRUZ_CATEGORY_KIND_BY_SLUG: Readonly<Record<string, DirectoryUnitKind>> = {
  city: 'city',
  cities: 'city',
  communitycollege: 'school_district',
  boardsofeducation: 'school_district',
  schooldistricts: 'school_district',
  firedistricts: 'special_district',
  waterdistricts: 'special_district',
  recreationdistricts: 'special_district',
  otherdistricts: 'special_district',
};

const SANTA_CRUZ_CATEGORY_INDEX_SLUGS: ReadonlySet<string> = new Set(
  SANTA_CRUZ_CATEGORIES.map((c) => `${c.slug.toLowerCase()}.aspx`),
);

/**
 * Normalizes any Santa Cruz County public officials roster URL to one canonical spelling:
 * - Forces `https://votescount.santacruzcountyca.gov` for Santa Cruz elections hosts.
 * - Normalizes the `/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/` prefix casing.
 * - Collapses duplicate slashes, strips trailing slash, query string, and hash fragment.
 * - Preserves canonical percent-encoding so duplicate links with different spellings collapse to one URL.
 */
export function canonicalizeSantaCruzUrl(rawHref: string, baseUrl: string): string | null {
  const trimmed = rawHref.trim();
  if (trimmed === '' || /^(?:mailto:|tel:|javascript:|#)/iu.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed, baseUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host !== 'votescount.santacruzcountyca.gov' &&
    host !== 'www.votescount.santacruzcountyca.gov' &&
    host !== 'votescount.us' &&
    host !== 'www.votescount.us'
  ) {
    return null;
  }
  let pathname = parsed.pathname.replace(/\/{2,}/gu, '/').replace(/\/+$/u, '');
  try {
    pathname = decodeURIComponent(pathname)
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  } catch {
    // Keep original pathname if percent-encoding is malformed.
  }
  const prefixIdx = pathname
    .toLowerCase()
    .indexOf('/home/publicofficialsroster/electedofficialsofsantacruzcounty/');
  if (prefixIdx >= 0) {
    const tail = pathname.slice(
      prefixIdx + '/home/publicofficialsroster/electedofficialsofsantacruzcounty/'.length,
    );
    pathname = `${SANTA_CRUZ_ROSTER_PREFIX}${tail}`;
  }
  return `${SANTA_CRUZ_CANONICAL_ORIGIN}${pathname}`;
}

function inferSantaCruzBoardKind(
  canonicalUrl: string,
  fallback: DirectoryUnitKind,
): DirectoryUnitKind {
  const match = /\/ElectedOfficialsofSantaCruzCounty\/([^/]+)\//iu.exec(canonicalUrl);
  const folder = match?.[1]?.toLowerCase() ?? '';
  return SANTA_CRUZ_CATEGORY_KIND_BY_SLUG[folder] ?? fallback;
}

/** Extracts all unique canonical board page URLs from a Santa Cruz category HTML page. */
export function parseSantaCruzCategoryLinks(
  html: string,
  baseUrl: string,
  categorySlug: string,
): readonly string[] {
  const $ = load(html);
  const escapedSlug = categorySlug.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = new RegExp(`/ElectedOfficialsofSantaCruzCounty/${escapedSlug}/.+\\.aspx$`, 'iu');
  const seen = new Set<string>();
  const urls: string[] = [];

  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') ?? '';
    const canonical = canonicalizeSantaCruzUrl(href, baseUrl);
    if (canonical === null || !pattern.test(canonical)) return;
    const key = canonical.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      urls.push(canonical);
    }
  });
  return urls;
}

/**
 * Extracts EVERY unique board page URL under `/ElectedOfficialsofSantaCruzCounty/` from
 * any Santa Cruz landing or category page, normalizing each URL to one canonical spelling
 * and excluding top-level category index pages themselves.
 */
export function parseSantaCruzAllBoardLinks(
  html: string,
  baseUrl: string,
  fallbackKind: DirectoryUnitKind = 'special_district',
): readonly { readonly url: string; readonly kind: DirectoryUnitKind }[] {
  const $ = load(html);
  const seen = new Set<string>();
  const results: { readonly url: string; readonly kind: DirectoryUnitKind }[] = [];

  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') ?? '';
    const canonical = canonicalizeSantaCruzUrl(href, baseUrl);
    if (canonical === null) return;
    const match = /\/ElectedOfficialsofSantaCruzCounty\/(.+\.aspx)$/iu.exec(canonical);
    if (match?.[1] === undefined) return;
    const relPath = match[1];
    // Exclude the top-level category index pages (single segment like `city.aspx` or `FireDistricts.aspx`).
    if (!relPath.includes('/') && SANTA_CRUZ_CATEGORY_INDEX_SLUGS.has(relPath.toLowerCase())) {
      return;
    }
    if (!relPath.includes('/')) return;
    const key = canonical.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    results.push({
      url: canonical,
      kind: inferSantaCruzBoardKind(canonical, fallbackKind),
    });
  });

  return results;
}

function normalizeSantaCruzSeat(rawSeat: string, headerLabel: string): string | null {
  const cleaned = stripZeroWidth(rawSeat)
    .replace(/\([^)]*counties?[^)]*\)/giu, '')
    .replace(/\([^)]*voters[^)]*\)/giu, '')
    .trim();
  if (cleaned === '') return null;
  if (/^(?:District|Division|Trustee\s+Area|Area|Ward|Zone)\s+/iu.test(cleaned)) {
    return cleaned;
  }
  if (/^[A-Z0-9]+(?:-[A-Z0-9]+)?$/iu.test(cleaned)) {
    if (/trustee\s+area/iu.test(headerLabel)) return `Trustee Area ${cleaned}`;
    if (/division/iu.test(headerLabel)) return `Division ${cleaned}`;
    if (/ward/iu.test(headerLabel)) return `Ward ${cleaned}`;
    if (/zone/iu.test(headerLabel)) return `Zone ${cleaned}`;
    return `District ${cleaned}`;
  }
  return cleaned;
}

/** Parses one Santa Cruz County board page into zero-PII `DirectoryRow` records. */
export function parseSantaCruzBoardPage(
  html: string,
  opts: {
    readonly directory: string;
    readonly kind: DirectoryUnitKind;
    readonly readOn: string;
    readonly sourceUrl: string;
  },
): readonly DirectoryRow[] {
  const $ = load(html);
  const table = $('table').first();
  if (table.length === 0) return [];

  // Extract board heading and subtitle from main content lines above the table
  const clone = load(html);
  clone('script, style, nav, header, footer').remove();
  const bodyLines = clone('body')
    .text()
    .split('\n')
    .map((line) => stripZeroWidth(line))
    .filter((line) => line !== '');
  const kidsIdx = bodyLines.findIndex((line) => /^Kids\s+Page$/iu.test(line));
  const headerLines =
    kidsIdx >= 0 ? bodyLines.slice(kidsIdx + 1, kidsIdx + 14) : bodyLines.slice(0, 14);
  const titleLine = headerLines[0] ?? '';
  if (titleLine === '') return [];

  const subtitleBlock = headerLines.slice(1, 5).join(' ');
  // Skip completely appointed boards (e.g. Resource Conservation District of Santa Cruz County)
  if (/Appointed\s+by\s+the\s+Board\s+of\s+Supervisors/iu.test(subtitleBlock)) {
    return [];
  }

  // Determine lead county if explicitly stated ("San Benito is the lead county.")
  const leadCountyMatch = /\b([A-Za-z ]+?)\s+is\s+the\s+lead\s+county\b/iu.exec(subtitleBlock);
  const county = leadCountyMatch?.[1] ? words(leadCountyMatch[1]) : 'Santa Cruz';

  // Extract official website from header lines (never email/phone)
  let unitSite: string | null = null;
  for (const line of headerLines) {
    if (/@/u.test(line)) continue;
    const urlMatch = /(?:https?:\/\/|www\.)[^\s]+/iu.exec(line);
    if (urlMatch?.[0]) {
      const candidate = /^https?:\/\//iu.test(urlMatch[0]) ? urlMatch[0] : `https://${urlMatch[0]}`;
      unitSite = officialUrl(candidate);
      if (unitSite !== null) break;
    }
  }

  // Extract optional board size like "(7) Members" or "(5) Directors"
  const sizeMatch = /\((\d{1,2})\s*(?:members?|directors?|commissioners?)?\)/iu.exec(titleLine);
  const bodySize = sizeMatch?.[1] ? Number(sizeMatch[1]) : null;

  // Clean unit name from title line
  const unitName = words(
    titleLine
      .replace(/\s*[-–—]\s*(?:\(\d+\).*|Elected\b.*)$/iu, '')
      .replace(/\s+City\s+Council\s*$/iu, ''),
  );
  if (unitName === '') return [];

  const electedFrom = /elected\s+at\s+large/iu.test(`${titleLine} ${subtitleBlock}`)
    ? 'At large'
    : null;

  const trs = table.find('tr');
  if (trs.length === 0) return [];

  const firstCells = trs
    .first()
    .find('th, td')
    .map((_, c) => stripZeroWidth($(c).text()))
    .get();

  // Detect whether row 0 is a header row or a data row (e.g. Capitola has no header row!)
  const firstRowIsHeader =
    !firstCells.some((cell) => /Next\s+Election\s*:/iu.test(cell)) &&
    firstCells.some((cell) =>
      /\b(?:Term\s+of\s+[Oo]ffice|Council\s+Member|Board\s+Members?|Director|Commissioner|District|Division|Trustee\s+Area|Ward|Zone)\b/iu.test(
        cell,
      ),
    );

  let nameCol = 0;
  let seatCol: number | null = null;
  let termCol = firstCells.length - 1;
  let seatHeaderLabel = '';
  let defaultOfficeTitle =
    opts.kind === 'city'
      ? 'Council Member'
      : opts.kind === 'school_district'
        ? 'Board Member'
        : 'Director';
  let termYears: number | null = null;

  if (firstRowIsHeader) {
    const hdrText = firstCells.join(' ');
    const termLenMatch = /Term\s+of\s+office\s*[-–—]?\s*(\d+)\s*years?/iu.exec(hdrText);
    if (termLenMatch?.[1]) termYears = Number(termLenMatch[1]);

    if (firstCells.length >= 3) {
      const c0 = firstCells[0] ?? '';
      const c1 = firstCells[1] ?? '';
      if (/^(?:District|Division|Trustee\s+Area|Area|Ward|Zone)\b/iu.test(c0)) {
        seatCol = 0;
        seatHeaderLabel = c0;
        nameCol = 1;
        defaultOfficeTitle = c1 || defaultOfficeTitle;
      } else {
        nameCol = 0;
        defaultOfficeTitle = c0 || defaultOfficeTitle;
        seatCol = 1;
        seatHeaderLabel = c1;
      }
      termCol = 2;
    } else if (firstCells.length === 2) {
      nameCol = 0;
      termCol = 1;
      defaultOfficeTitle = firstCells[0] || defaultOfficeTitle;
    }
  } else {
    nameCol = 0;
    termCol = Math.max(1, firstCells.length - 1);
  }

  defaultOfficeTitle = words(
    defaultOfficeTitle.replace(/s$/u, (m) =>
      defaultOfficeTitle.toLowerCase().endsWith('members') ? '' : m,
    ),
  );

  const bodyName =
    opts.kind === 'city'
      ? 'City Council'
      : opts.kind === 'school_district'
        ? 'Governing Board'
        : /Commissioner/iu.test(defaultOfficeTitle)
          ? 'Board of Port Commissioners'
          : 'Board of Directors';

  const rows: DirectoryRow[] = [];
  let stoppedAtAppointed = false;
  const dataTrs = firstRowIsHeader ? trs.slice(1) : trs;

  dataTrs.each((_, tr) => {
    if (stoppedAtAppointed) return;
    const cells = $(tr)
      .find('th, td')
      .map((__, c) => stripZeroWidth($(c).text()))
      .get();
    const joined = cells.join(' ');
    if (/the\s+following\s+were\s+appointed/iu.test(joined)) {
      stoppedAtAppointed = true;
      return;
    }
    if (cells.length < 2) return;
    if (/^Appointed\s+by\b/iu.test(cells[0] ?? '')) return;

    let rawName = cells[nameCol] ?? '';
    let role: string | null = null;
    const roleMatch =
      /\((President|Vice\s+President|Mayor|Vice\s+Mayor|Chair|Vice\s+Chair|Clerk)\)\s*$/iu.exec(
        rawName,
      );
    if (roleMatch?.[1]) {
      role = words(roleMatch[1]);
      rawName = words(rawName.slice(0, roleMatch.index));
    }

    const holder = parseCaPerson(rawName);
    if (holder === null) return;

    const termCell = cells[termCol] ?? '';
    const nextMatch = /Next\s+Election\s*:?\s*(?:General|Primary|Special)?\s*(20\d{2})\b/iu.exec(
      termCell,
    );
    if (!nextMatch?.[1]) return;
    const nextYear = Number(nextMatch[1]);
    const termEnd = resolveBareYearTermEndIso(nextYear, 'CA', opts.kind);
    if (termEnd === null || isTermEndBeyondReaderFloor(termEnd, opts.readOn)) return;

    const seat =
      seatCol !== null ? normalizeSantaCruzSeat(cells[seatCol] ?? '', seatHeaderLabel) : null;
    const electionMonth = /Primary/iu.test(termCell) ? 6 : 11;

    const row = makeCaRow({
      directory: opts.directory,
      county,
      unitName,
      unitKind: opts.kind,
      officeTitle: defaultOfficeTitle,
      bodyName,
      seat,
      role,
      holder,
      termEnd,
      termYears,
      electionMonth,
      electionYears: [nextYear],
      electedFrom: seat === null ? electedFrom : null,
      bodySize,
      unitSite,
      readOn: opts.readOn,
      sourceUrl: opts.sourceUrl,
      quote: `${unitName} | ${defaultOfficeTitle}${seat ? ` (${seat})` : ''} | ${holder.full} | ${termCell}`,
    });
    if (row !== null) rows.push(row);
  });

  return cleanRows(rows).rows;
}

// ============================================================================
// 4. SONOMA COUNTY AUDITOR SPECIAL DISTRICT ROSTER PDF
// ============================================================================

const SONOMA_NON_ELECTED_DISTRICT_RE =
  /\b(?:cemetery|mosquito|vector\s+control|library|life\s+support|air\s+quality|air\s+pollution|sanitation\s+zone|county\s+sanitation|sanitation\s+district|bridge\s+highway|redwood\s+trail|groundwater\s+sustainability|redcom|renewal\s+enterprise|public\s+safety\s+consortium|climate\s+protection|transportation\s+authority|area\s+rail\s+transit|zero\s+waste|open\s+space|sonoma\s+water)\b/iu;

const SONOMA_EX_OFFICIO_LINE_RE =
  /^(?:Supervisor\s+|The\s+Honorable\s+|City\s+of\s+|\(County\s+of\s+|\(City\s+of\s+)/iu;

function parseSonomaTermEnd(
  raw: string,
): { readonly termEnd: string; readonly year: number } | null {
  const cleaned = words(raw);
  if (cleaned === '') return null;
  const monthYear = /^([A-Za-z]+)\s+(20\d{2})$/u.exec(cleaned);
  if (monthYear?.[1] && monthYear[2]) {
    const month = MONTH_INDEX[monthYear[1].toLowerCase()];
    const year = Number(monthYear[2]);
    if (month === undefined) return null;
    if (month === 12) {
      const iso = resolveBareYearTermEndIso(year, 'CA', 'special_district');
      return iso !== null ? { termEnd: iso, year } : null;
    }
    const lastDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    return { termEnd: lastDay, year };
  }
  const bareYear = /^(20\d{2})$/u.exec(cleaned);
  if (bareYear?.[1]) {
    const year = Number(bareYear[1]);
    const iso = resolveBareYearTermEndIso(year, 'CA', 'special_district');
    return iso !== null ? { termEnd: iso, year } : null;
  }
  return null;
}

/** Parses the Sonoma County Auditor Special District Roster PDF into current, elected zero-PII rows. */
export function parseSonomaSpecialDistrictRoster(
  pages: readonly (readonly PdfLine[])[],
  opts: {
    readonly directory: string;
    readonly readOn: string;
    readonly sourceUrl: string;
    readonly editionDate?: string | null;
    readonly lastElectionDate?: string | null;
  },
): readonly DirectoryRow[] {
  // Cover page edition date ("Updated March 2026")
  let asOf: string | null = null;
  for (const line of pages[0] ?? []) {
    const text = words(line.map((item) => item.str).join(' '));
    const m = /Updated\s+([A-Za-z]+)\s+(20\d{2})\b/iu.exec(text);
    if (m?.[1] && m[2]) {
      const month = MONTH_INDEX[m[1].toLowerCase()];
      if (month !== undefined) {
        asOf = `${m[2]}-${String(month).padStart(2, '0')}`;
      }
    }
  }

  const rows: DirectoryRow[] = [];

  // District pages start after Cover (1), Introduction (2), and Table of Contents (3).
  for (let p = 3; p < pages.length; p += 1) {
    const page = pages[p] ?? [];
    if (page.length === 0) continue;

    const fullLines = page.map((line) => words(line.map((item) => item.str).join(' ')));
    const hdrIdx = fullLines.findIndex((line) => /DIRECTOR\s+NAME/iu.test(line));
    if (hdrIdx < 1) continue;

    const contactIdx = fullLines.findIndex(
      (line, idx) => idx > hdrIdx && /^CONTACT\s+INFORMATION$/iu.test(line),
    );
    const titleLines = fullLines
      .slice(0, hdrIdx)
      .filter(
        (line) => line !== '' && !/^Sonoma\s+County\s+Special\s+District\s+Roster$/iu.test(line),
      );
    const districtName = words(titleLines.join(' '));
    if (districtName === '' || SONOMA_NON_ELECTED_DISTRICT_RE.test(districtName)) continue;

    // Extract optional official website from Contact Information (never street address or phone)
    let unitSite: string | null = null;
    if (contactIdx >= 0) {
      for (let i = contactIdx + 1; i < fullLines.length; i += 1) {
        const l = fullLines[i] ?? '';
        const siteMatch = /\bWebsite:\s*(https?:\/\/\S+)/iu.exec(l);
        if (siteMatch?.[1]) {
          unitSite = officialUrl(siteMatch[1]);
          break;
        }
      }
    }

    const dirLines = page.slice(hdrIdx + 1, contactIdx >= 0 ? contactIdx : page.length);
    const dirTexts = dirLines.map((line) => words(line.map((item) => item.str).join(' ')));
    // Skip any dependent / JPA / ex-officio district governed by county supervisors or municipal reps
    if (dirTexts.some((t) => SONOMA_EX_OFFICIO_LINE_RE.test(t) || /\(Representing\s+/iu.test(t))) {
      continue;
    }

    for (const line of dirLines) {
      const nameCol = words(
        line
          .filter((item) => item.x < 340)
          .map((item) => item.str)
          .join(' '),
      );
      const termCol = words(
        line
          .filter((item) => item.x >= 340)
          .map((item) => item.str)
          .join(' '),
      );
      if (nameCol === '' || /^Back\s+to\s+Table\s+of\s+Contents$/iu.test(nameCol)) continue;

      // Require a printed future term expiration on the March 2026 roster so zero Dec 2026 terms leak
      const parsedTerm = parseSonomaTermEnd(termCol);
      if (parsedTerm === null || isTermEndBeyondReaderFloor(parsedTerm.termEnd, opts.readOn))
        continue;

      let rawName = nameCol;
      let role: string | null = null;
      const roleMatch =
        /\s*[-–—]\s*(President|Vice\s+President|1st\s+Vice\s+Chair|2nd\s+Vice\s+Chair|Vice\s+Chair|Vice\s+Char|Board\s+Chair|Chair(?:person)?|Secretary|Treasurer|Director)\s*$/iu.exec(
          rawName,
        );
      if (roleMatch?.[1]) {
        const cleanedRole = words(roleMatch[1].replace(/\bChar\b/iu, 'Chair'));
        if (!/^Director$/iu.test(cleanedRole)) role = cleanedRole;
        rawName = words(rawName.slice(0, roleMatch.index));
      }

      const holder = parseCaPerson(rawName);
      if (holder === null) continue;

      const row = makeCaRow({
        directory: opts.directory,
        county: 'Sonoma',
        unitName: districtName,
        unitKind: 'special_district',
        officeTitle: 'Director',
        bodyName: 'Board of Directors',
        role,
        holder,
        termEnd: parsedTerm.termEnd,
        electionMonth: 11,
        electionYears: [parsedTerm.year],
        unitSite,
        asOf,
        readOn: opts.readOn,
        sourceUrl: opts.sourceUrl,
        quote: `${districtName} | Director | ${holder.full} | Term Expires: ${termCol}`,
      });
      if (row !== null) rows.push(row);
    }
  }

  const cleanedRows = cleanRows(rows).rows;
  const effectiveEdition = asOf ?? opts.editionDate ?? null;
  const lastElection = opts.lastElectionDate ?? null;
  if (
    effectiveEdition !== null &&
    lastElection !== null &&
    !isDirectoryEditionCurrent(effectiveEdition, lastElection)
  ) {
    return filterRowsForStaleDirectoryEdition(cleanedRows, effectiveEdition, lastElection);
  }
  return cleanedRows;
}

// ============================================================================
// UNIFIED DISPATCHER (`shape: 'ca_registrar_directory'`)
// ============================================================================

async function readSanBernardinoDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const rosterRows: DirectoryRow[] = [];
  const inLieuRows: DirectoryRow[] = [];
  let documents = 0;

  for (const page of SAN_BERNARDINO_HTML_PAGES) {
    const fetched = await streamTransient(ctx, page.url, 'CA', entry.max_bytes ?? 5_000_000);
    if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
    documents += 1;
    const html = fetched.bytes.toString('utf8');
    rosterRows.push(
      ...parseSanBernardinoHtmlPage(html, {
        directory: entry.directory,
        defaultKind: page.defaultKind,
        readOn,
        sourceUrl: fetched.finalUrl,
      }),
    );
  }

  for (const pdf of SAN_BERNARDINO_IN_LIEU_PDFS) {
    const fetched = await streamTransient(ctx, pdf.url, 'CA', entry.max_bytes ?? 10_000_000);
    if (fetched.kind !== 'ok') continue;
    documents += 1;
    const bytes = new Uint8Array(fetched.bytes);
    if (!isPdfBytes(bytes)) continue;
    const pages = await pdfPageLines(bytes);
    inLieuRows.push(
      ...parseSanBernardinoInLieuPdf(pages, {
        directory: entry.directory,
        kind: pdf.kind,
        lastFirst: pdf.lastFirst,
        readOn,
        sourceUrl: fetched.finalUrl,
      }),
    );
  }

  const merged = mergeSanBernardinoRosterAndInLieu(rosterRows, inLieuRows);
  return finalizeDirectoryRead(entry.directory, entry.landing_url, merged.rows, documents);
}

async function readSacramentoDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const rows: DirectoryRow[] = [];
  let documents = 0;

  for (const page of SACRAMENTO_OFFICIALS_PAGES) {
    const fetched = await streamTransient(ctx, page.url, 'CA', entry.max_bytes ?? 5_000_000);
    if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
    documents += 1;
    const html = fetched.bytes.toString('utf8');
    rows.push(
      ...parseSacramentoOfficialsPage(html, {
        directory: entry.directory,
        kind: page.kind,
        readOn,
        sourceUrl: fetched.finalUrl,
      }),
    );
  }

  return finalizeDirectoryRead(entry.directory, entry.landing_url, rows, documents);
}

async function readSantaCruzDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const rows: DirectoryRow[] = [];
  const failedUrls: string[] = [];
  let documents = 0;

  // Canonical deduplicated map of every board page discovered across the landing page and all 8 category pages.
  const discoveredBoards = new Map<
    string,
    { readonly url: string; readonly kind: DirectoryUnitKind }
  >();
  const registerBoard = (url: string, kind: DirectoryUnitKind): void => {
    const key = url.toLowerCase();
    if (!discoveredBoards.has(key)) {
      discoveredBoards.set(key, { url, kind });
    }
  };

  // Check the landing page first in case any board or cross-category links are published there.
  const landingFetched = await streamTransient(
    ctx,
    entry.landing_url,
    'CA',
    entry.max_bytes ?? 5_000_000,
  );
  if (landingFetched.kind === 'ok') {
    documents += 1;
    const landingHtml = landingFetched.bytes.toString('utf8');
    for (const board of parseSantaCruzAllBoardLinks(landingHtml, landingFetched.finalUrl)) {
      registerBoard(board.url, board.kind);
    }
  }

  for (const category of SANTA_CRUZ_CATEGORIES) {
    const catFetched = await streamTransient(ctx, category.url, 'CA', entry.max_bytes ?? 5_000_000);
    if (catFetched.kind !== 'ok') {
      if (catFetched.kind === 'refused') return readFailure(entry.directory, catFetched);
      failedUrls.push(category.url);
      continue;
    }
    documents += 1;
    const catHtml = catFetched.bytes.toString('utf8');
    for (const url of parseSantaCruzCategoryLinks(catHtml, catFetched.finalUrl, category.slug)) {
      registerBoard(url, category.kind);
    }
    for (const board of parseSantaCruzAllBoardLinks(catHtml, catFetched.finalUrl, category.kind)) {
      registerBoard(board.url, board.kind);
    }
  }

  const orderedBoards = [...discoveredBoards.values()].sort((a, b) =>
    a.url < b.url ? -1 : a.url > b.url ? 1 : 0,
  );
  for (const board of orderedBoards) {
    const boardFetched = await streamTransient(ctx, board.url, 'CA', entry.max_bytes ?? 5_000_000);
    if (boardFetched.kind !== 'ok') {
      if (boardFetched.kind === 'refused') return readFailure(entry.directory, boardFetched);
      failedUrls.push(board.url);
      continue;
    }
    documents += 1;
    const boardHtml = boardFetched.bytes.toString('utf8');
    const canonicalSourceUrl =
      canonicalizeSantaCruzUrl(boardFetched.finalUrl, board.url) ?? board.url;
    rows.push(
      ...parseSantaCruzBoardPage(boardHtml, {
        directory: entry.directory,
        kind: board.kind,
        readOn,
        sourceUrl: canonicalSourceUrl,
      }),
    );
  }

  const finalized = finalizeDirectoryRead(entry.directory, entry.landing_url, rows, documents);
  if (finalized.kind === 'ok' && failedUrls.length > 0) {
    return {
      ...finalized,
      failed: [...finalized.failed, ...failedUrls],
    };
  }
  return finalized;
}

async function readSonomaSpecialDistrictDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const targetUrl = entry.edition_link.direct_url;
  const fetched = await streamTransient(ctx, targetUrl, 'CA', entry.max_bytes ?? 15_000_000);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);

  const bytes = new Uint8Array(fetched.bytes);
  if (!isPdfBytes(bytes)) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  const pages = await pdfPageLines(bytes);
  const readOn = ctx.now.toISOString().slice(0, 10);
  const rows = parseSonomaSpecialDistrictRoster(pages, {
    directory: entry.directory,
    readOn,
    sourceUrl: fetched.finalUrl,
    editionDate: entry.edition_date,
    lastElectionDate: entry.last_election_date,
  });

  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1);
}

async function readFresnoSpecialDistrictDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const targetUrl = entry.edition_link.direct_url;
  const fetched = await streamTransient(ctx, targetUrl, 'CA', entry.max_bytes ?? 15_000_000);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);

  const bytes = new Uint8Array(fetched.bytes);
  if (!isPdfBytes(bytes)) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  const pages = await pdfPageLines(bytes);
  const readOn = ctx.now.toISOString().slice(0, 10);
  const rows = parseFresnoSpecialDistrictRoster(pages, {
    directory: entry.directory,
    readOn,
    sourceUrl: fetched.finalUrl,
  });

  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1);
}

/** Dispatches a `shape: 'ca_registrar_directory'` entry to its county registrar/auditor reader. */
export async function readCaRegistrarDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  switch (entry.directory) {
    case 'ca-san-bernardino-local-directory':
      return readSanBernardinoDirectory(ctx, entry);
    case 'ca-sacramento-local-directory':
      return readSacramentoDirectory(ctx, entry);
    case 'ca-santa-cruz-local-directory':
      return readSantaCruzDirectory(ctx, entry);
    case 'ca-sonoma-special-district-directory':
      return readSonomaSpecialDistrictDirectory(ctx, entry);
    case 'ca-fresno-special-district-directory':
      return readFresnoSpecialDistrictDirectory(ctx, entry);
    default:
      return { kind: 'format', directory: entry.directory, url: entry.landing_url };
  }
}
