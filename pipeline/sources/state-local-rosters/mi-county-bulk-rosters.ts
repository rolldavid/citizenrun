// Michigan county bulk directories covering sitting public school district board members
// and township boards/officers across Macomb County and Livingston County (December 2026
// official County Clerk publications).
//
// Each PDF is streamed in memory (`transientStream: true`) so street addresses, phone numbers,
// and emails are never cached or retained.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  groupPdfLines,
  lineSlice,
  parseRosterPerson,
  streamPdfPages,
  titleCasePlace,
} from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'mi-macomb-school-boards',
  'mi-macomb-townships',
  'mi-livingston-townships',
] as const;

export const MI_MACOMB_SCHOOL_BOARDS_URL =
  'https://macombgovdocs.org/clerk/pdfs/electedschoolboardtrustees.pdf';
export const MI_MACOMB_TOWNSHIPS_URL =
  'https://macombgovdocs.org/clerk/pdfs/electedofficialslist.pdf';
export const MI_LIVINGSTON_TOWNSHIPS_URL =
  'https://milivcounty.gov/wp-content/uploads/County-Directory.pdf';

export const MI_MACOMB_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MI',
  name: 'Macomb County Clerk — 2026 Elected School Board Members',
  publisher: 'Macomb County Clerk / Register of Deeds',
  url: MI_MACOMB_SCHOOL_BOARDS_URL,
  hosts: ['macombgovdocs.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.macombgov.org/terms-use-privacy-policy',
    sentence:
      'Official Macomb County Clerk public roster; county terms of use place no restriction on automated reading or civic reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'termEnd', 'termYears', 'selection'],
  notes:
    'Streams the Macomb County Clerk Elected School Board Trustees PDF in memory to extract sitting elected school board trustees across all 21 Macomb County public school districts and Macomb Community College while stripping all home street addresses at parse time.',
};

export const MI_MACOMB_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MI',
  name: 'Macomb County Clerk — Elected Township Officials',
  publisher: 'Macomb County Clerk / Register of Deeds',
  url: MI_MACOMB_TOWNSHIPS_URL,
  hosts: ['macombgovdocs.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.macombgov.org/terms-use-privacy-policy',
    sentence:
      'Official Macomb County Clerk public roster; county terms of use place no restriction on automated reading or civic reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'party', 'termEnd', 'selection'],
  notes:
    'Streams the Macomb County Clerk Elected Officials List PDF in memory to extract sitting Township Supervisors, Clerks, Treasurers, and Trustees across all 11 Macomb County townships while stripping all addresses and phone numbers.',
};

export const MI_LIVINGSTON_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'MI',
  name: 'Livingston County Clerk — 2025-2026 County Directory (Township Officials)',
  publisher: 'Livingston County Clerk',
  url: MI_LIVINGSTON_TOWNSHIPS_URL,
  hosts: ['milivcounty.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://milivcounty.gov/privacy-policy/',
    sentence:
      'Official Livingston County Clerk public directory; privacy policy places no restriction on reading official public directory facts.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Streams the Livingston County Clerk 2025-2026 Directory PDF in memory to extract sitting Township Supervisors, Clerks, Treasurers, and Trustees across all 16 Livingston County townships while stripping all street addresses and phone numbers.',
};

export const MI_COUNTY_BULK_SOURCES = [
  MI_MACOMB_SCHOOL_BOARDS,
  MI_MACOMB_TOWNSHIPS,
  MI_LIVINGSTON_TOWNSHIPS,
] as const;

const IsoDateSchema = z.iso.date();

function parseSlashDate(raw: string): string | null {
  const m = /(\d{1,2})\/(\d{1,2})\/(20\d\d)/u.exec(raw);
  if (m === null) return null;
  const [, month = '', day = '', year = ''] = m;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function normalizeMacombParty(raw: string): string | null {
  if (/\(\s*R\s*\)/iu.test(raw)) return 'Republican';
  if (/\(\s*D\s*\)/iu.test(raw)) return 'Democratic';
  return null;
}

/**
 * Parses the Macomb County Clerk Elected School Board Trustees PDF pages into sitting
 * `DirectoryRow` entries across all Macomb County public school districts.
 */
export function parseMiMacombSchoolBoardsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MI_MACOMB_SCHOOL_BOARDS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentDistrict = '';
  let currentTermYears: number | null = null;
  let pendingName: string | null = null;

  const flushPending = (termEnd: string | null) => {
    if (pendingName === null || currentDistrict === '') return;
    const rawName = pendingName;
    pendingName = null;
    if (isTermEndBeyondReaderFloor(termEnd, source.readOn)) return;
    const holder = parseRosterPerson(rawName);
    if (holder === null) {
      unread.push(`${currentDistrict} | ${rawName}`);
      return;
    }
    const key = `${currentDistrict.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(
      directoryRow({
        directory,
        unit: {
          state: 'MI',
          name: currentDistrict,
          kind: 'school_district',
          county: 'Macomb',
        },
        officeTitle: 'Board Member',
        bodyName: 'Board of Education',
        holder,
        termEnd,
        termYears: currentTermYears,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(
          `${currentDistrict} | Board of Education | ${holder.full}${termEnd ? ` | Term ending ${termEnd}` : ''}`,
        ),
        readOn: source.readOn,
      }),
    );
  };

  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    for (const line of lines) {
      const fullLine = lineSlice(line, 0, 500);
      if (/^MACOMB\s+COUNTY\s+SCHOOL\s+BOARD\s+MEMBERS/iu.test(fullLine)) continue;

      const distMatch = /^([A-Z0-9][A-Z0-9 .'-]+?)\s*\((\d+)\s+year\s+terms?\)$/iu.exec(fullLine);
      if (distMatch !== null) {
        flushPending(null);
        const rawDist = words(distMatch[1] ?? '');
        // Skip intermediate school district (appointed) and non-district notes.
        if (/INTERMEDIATE\s+SCHOOL\s+DISTRICT/iu.test(rawDist)) {
          currentDistrict = '';
          continue;
        }
        currentDistrict = titleCasePlace(rawDist);
        currentTermYears = Number(distMatch[2]);
        continue;
      }

      if (currentDistrict === '') continue;
      // Read ONLY the left name/term column (x <= 165) — addresses start at x >= 220.
      const left = lineSlice(line, 15, 165);
      if (left === '') continue;

      if (/^Term\s+ending/iu.test(left)) {
        const termEnd = parseSlashDate(left);
        flushPending(termEnd);
        continue;
      }
      if (/^\*?(?:Partial|Appt|Elected|Appointed|Note|Will\s+appear|Vacant)/iu.test(left)) {
        if (/Vacant/iu.test(left)) {
          flushPending(null);
          unread.push(`${currentDistrict} | ${left}`);
        }
        continue;
      }

      flushPending(null);
      pendingName = left;
    }
  }
  flushPending(null);

  if (rows.length === 0) return { kind: 'format', directory, url: source.sourceUrl };
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) || byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

/**
 * Parses the TOWNSHIP OFFICIALS section of the Macomb County Clerk Elected Officials PDF
 * into sitting Supervisor, Clerk, Treasurer, and Trustee rows across all 11 Macomb townships.
 */
export function parseMiMacombTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MI_MACOMB_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let inTownships = false;
  let currentTownship = '';
  let currentOffice: 'Supervisor' | 'Clerk' | 'Treasurer' | 'Trustee' | null = null;

  let place: 'city' | 'village' | null = null;
  let placeName = '';
  let placeOffice = '';
  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    for (const line of lines) {
      const fullLine = lineSlice(line, 0, 560);
      const section = /^(CITY|VILLAGE|TOWNSHIP)\s+OFFICIALS\b/iu.exec(fullLine)?.[1]?.toUpperCase();
      if (section !== undefined) {
        place = section === 'CITY' ? 'city' : section === 'VILLAGE' ? 'village' : null;
        if (!/cont'd/iu.test(fullLine)) placeName = '';
      }
      if (place !== null && section === undefined) {
        if (
          /\(\d{3}\)\s*\d{3}-\d{4}/u.test(lineSlice(line, 440, 560)) &&
          lineSlice(line, 20, 40) !== ''
        ) {
          placeName = words(
            lineSlice(line, 20, 250).replace(/^Village of |,? A Michigan City$/giu, ''),
          );
          placeOffice = '';
          continue;
        }
        const label = lineSlice(line, 60, 147);
        if (label !== '' && !/^(?:At[- ]Large|\d(?:st|nd|rd|th) District)/iu.test(label))
          placeOffice = label;
        const office = {
          Mayor: 'Mayor',
          President: 'President',
          Clerk: 'Clerk',
          Treasurer: 'Treasurer',
          Council: 'Council Member',
          Commission: 'Commissioner',
          Commissioners: 'Commissioner',
          Trustees: 'Trustee',
        }[placeOffice];
        const term = /term\s+ending\s+(20\d\d)/iu.exec(lineSlice(line, 215, 560))?.[1];
        if (placeName === '' || office === undefined || term === undefined) continue;
        const who = parseRosterPerson(
          words(lineSlice(line, 145, 254).replace(/\*|\s*Appt'd.*$/giu, '')),
        );
        if (who === null) unread.push(`${placeName} | ${office} | ${fullLine}`);
        else
          rows.push(
            directoryRow({
              directory,
              unit: { state: 'MI', name: placeName, kind: place, county: 'Macomb' },
              officeTitle: office,
              holder: who,
              termEnd: term,
              selection: /Appt'd/iu.test(fullLine) ? 'appointed' : 'elected',
              sourceUrl: source.sourceUrl,
              quote: words(`${placeName} | ${office} | ${who.full} | term ending ${term}`),
              readOn: source.readOn,
            }),
          );
        continue;
      }
      if (/^TOWNSHIP\s+OFFICIALS\b/iu.test(fullLine)) {
        inTownships = true;
        continue;
      }
      if (
        inTownships &&
        /^(?:VILLAGE\s+OFFICIALS|CITY\s+OFFICIALS|SCHOOL\s+BOARD)/iu.test(fullLine)
      ) {
        inTownships = false;
        currentTownship = '';
        currentOffice = null;
        continue;
      }
      if (!inTownships) continue;

      const unitCol = lineSlice(line, 20, 88);
      if (unitCol !== '' && /\bTwp\.?$/iu.test(unitCol)) {
        currentTownship = words(unitCol.replace(/\s+Twp\.?$/iu, ''));
        currentOffice = null;
        continue;
      }
      if (currentTownship === '') continue;

      const officeCol = lineSlice(line, 85, 144);
      if (officeCol !== '') {
        if (/^Supervisor$/iu.test(officeCol)) currentOffice = 'Supervisor';
        else if (/^Clerk$/iu.test(officeCol)) currentOffice = 'Clerk';
        else if (/^Treasurer$/iu.test(officeCol)) currentOffice = 'Treasurer';
        else if (/^Trustees?$/iu.test(officeCol)) currentOffice = 'Trustee';
        else currentOffice = null;
      }
      if (currentOffice === null) continue;

      const nameCol = lineSlice(line, 145, 248);
      if (nameCol === '' || /^Appt/iu.test(nameCol)) continue;
      const termCol = lineSlice(line, 250, 380);
      const termMatch = /term\s+ending\s+(20\d\d)/iu.exec(termCol);
      const termEnd = termMatch?.[1] ?? null;
      if (isTermEndBeyondReaderFloor(termEnd, source.readOn)) continue;

      const party = normalizeMacombParty(nameCol);
      const cleanedNameCol = words(nameCol.replace(/\s+Appt'd\s+\d{1,2}\/\d{4}.*$/iu, ''));
      const holder = parseRosterPerson(cleanedNameCol);
      if (holder === null) {
        unread.push(`${currentTownship} | ${currentOffice} | ${nameCol}`);
        continue;
      }
      const key = `${currentTownship.toLowerCase()}|${currentOffice}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory,
          unit: { state: 'MI', name: currentTownship, kind: 'township', county: 'Macomb' },
          officeTitle: currentOffice,
          bodyName: currentOffice === 'Trustee' ? 'Township Board' : null,
          holder,
          party,
          termEnd,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(
            `${currentTownship} Township | ${currentOffice} | ${holder.full}${termEnd ? ` | term ending ${termEnd}` : ''}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return { kind: 'format', directory, url: source.sourceUrl };
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

/**
 * Parses the Livingston County Clerk 2025-2026 County Directory PDF pages into sitting
 * Township Supervisor, Clerk, Treasurer, and Trustee rows across all 16 Livingston townships.
 */
export function parseMiLivingstonTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MI_LIVINGSTON_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    if (lines.length === 0) continue;

    let townshipName = '';
    for (const line of lines.slice(0, 3)) {
      const full = lineSlice(line, 100, 500);
      const charterOf = /^CHARTER\s+TOWNSHIP\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(full);
      if (charterOf !== null) {
        townshipName = titleCasePlace(charterOf[1] ?? '');
        break;
      }
      const standard = /^([A-Z][A-Z .'-]+?)(?:\s+CHARTER)?\s+TOWNSHIP$/u.exec(full);
      if (standard !== null) {
        townshipName = titleCasePlace(standard[1] ?? '');
        break;
      }
    }
    if (townshipName === '') continue;

    for (const line of lines) {
      // Read ONLY label + name at x <= 420 (phone numbers sit at x >= 450).
      const text = lineSlice(line, 60, 420);
      const match = /^(Supervisor|Clerk|Treasurer|Trustee):\s*(.+)$/iu.exec(text);
      if (match === null) continue;
      const officeRaw = words(match[1] ?? '');
      const nameRaw = words(match[2] ?? '');
      const officeTitle = officeRaw.charAt(0).toUpperCase() + officeRaw.slice(1).toLowerCase();

      const holder = parseRosterPerson(nameRaw);
      if (holder === null) {
        unread.push(`${townshipName} | ${officeTitle} | ${nameRaw}`);
        continue;
      }
      const key = `${townshipName.toLowerCase()}|${officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory,
          unit: { state: 'MI', name: townshipName, kind: 'township', county: 'Livingston' },
          officeTitle,
          bodyName: officeTitle === 'Trustee' ? 'Township Board' : null,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(`${townshipName} Township | ${officeTitle} | ${holder.full}`),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return { kind: 'format', directory, url: source.sourceUrl };
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

/** Reads Macomb County MI Elected School Board Trustees PDF in memory. */
export async function readMiMacombSchoolBoards(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: MI_MACOMB_SCHOOL_BOARDS_URL,
    state: 'MI',
    maxBytes: 2_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(MI_MACOMB_SCHOOL_BOARDS.key, fetched.failure);
  return parseMiMacombSchoolBoardsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Reads Macomb County MI Elected Township Officials PDF in memory. */
export async function readMiMacombTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: MI_MACOMB_TOWNSHIPS_URL,
    state: 'MI',
    maxBytes: 3_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(MI_MACOMB_TOWNSHIPS.key, fetched.failure);
  return parseMiMacombTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Reads Livingston County MI 2025-2026 County Directory PDF in memory. */
export async function readMiLivingstonTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: MI_LIVINGSTON_TOWNSHIPS_URL,
    state: 'MI',
    maxBytes: 8_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(MI_LIVINGSTON_TOWNSHIPS.key, fetched.failure);
  return parseMiLivingstonTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}
