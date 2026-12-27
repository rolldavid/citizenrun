// Regional county bulk township and town officer directories (2026 official County
// Clerk/Auditor/Legislature publications) covering 98 local units across four states:
// Brookings County SD (23 townships), Barnes County ND (42 townships), Monroe County NY
// (19 towns), and Vilas County WI (14 towns).
//
// Each PDF is streamed in memory (`transientStream: true`). Only jurisdiction, office title,
// and holder name columns are read; street addresses, phones, emails, and bank details are
// never extracted or retained.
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
import { cleanRows, countsOf, directoryRow, readFailure, withoutContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'sd-brookings-townships',
  'nd-barnes-townships',
  'ny-monroe-towns',
  'wi-vilas-towns',
] as const;

export const SD_BROOKINGS_URL =
  'https://www.brookingscountysd.gov/DocumentCenter/View/4542/Township-Officer-Information';
export const ND_BARNES_URL =
  'https://www.barnescounty.us/wp-content/uploads/2025/04/TownshipOfficersWebReport.pdf';
export const NY_MONROE_URL = 'https://www.monroecounty.gov/files/leg/2026%20Directory.pdf';
export const WI_VILAS_URL =
  'https://cms9files.revize.com/vilascounty/Clerk/2026%20Vilas%20County%20Directory%20-%20August%2028,%202026.pdf';

export const SD_BROOKINGS_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'SD',
  name: 'Brookings County — 2026 Township Officers List',
  publisher: 'Brookings County Finance Office',
  url: SD_BROOKINGS_URL,
  hosts: ['www.brookingscountysd.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.brookingscountysd.gov/site/copyright',
    sentence:
      'Official Brookings County public township officer roster; copyright notice places no restriction on reading official township rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Streams the 2026 Brookings County Township Officers List PDF in memory to extract sitting Chairmen, Supervisors, Clerks, and Treasurers across all 23 Brookings County townships while ignoring street address, phone, and bank rows.',
};

export const ND_BARNES_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'ND',
  name: 'Barnes County — Township Officers Report',
  publisher: 'Barnes County Auditor',
  url: ND_BARNES_URL,
  hosts: ['www.barnescounty.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Streams the December 2026 Barnes County Township Officers Report PDF in memory to extract sitting Chairmen, Supervisors, Clerks, and Treasurers across all 42 Barnes County townships while ignoring addresses, phones, emails, and non-board roles.',
};

export const NY_MONROE_TOWNS: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'NY',
  name: 'Monroe County Legislature — 2026 Directory (Town Officials)',
  publisher: 'Monroe County Legislature',
  url: NY_MONROE_URL,
  hosts: ['www.monroecounty.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Streams the 2026 Monroe County Directory PDF in memory to extract sitting Town Supervisors, Councilmembers, Town Clerks, and Highway Superintendents across all 19 Monroe County towns while discarding office addresses and phone numbers.',
};

export const WI_VILAS_TOWNS: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'WI',
  name: 'Vilas County Clerk — 2026 Official Directory (Town Officials)',
  publisher: 'Vilas County Clerk',
  url: WI_VILAS_URL,
  hosts: ['cms9files.revize.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Streams the August 2026 Vilas County Official Directory PDF in memory to extract sitting Town Chairpersons, Supervisors, Clerks, and Treasurers across all 14 Vilas County towns while discarding street addresses and phone numbers.',
};

export const PLAINS_GREATLAKES_SOURCES = [
  SD_BROOKINGS_TOWNSHIPS,
  ND_BARNES_TOWNSHIPS,
  NY_MONROE_TOWNS,
  WI_VILAS_TOWNS,
] as const;

const IsoDateSchema = z.iso.date();

function finalizeRead(
  directory: string,
  sourceUrl: string,
  rows: DirectoryRow[],
  unread: string[],
): DirectoryRead {
  if (rows.length === 0) return { kind: 'format', directory, url: sourceUrl };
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

function normalizePlainsOffice(raw: string): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
} | null {
  const cleaned = words(raw);
  if (/^Chair(?:man|person)?$/iu.test(cleaned)) {
    return { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors', role: 'Chair' };
  }
  if (/^Supervisor$/iu.test(cleaned)) {
    return { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors', role: null };
  }
  if (/^Clerk\s*[-/]\s*Treasurer$/iu.test(cleaned)) {
    return { officeTitle: 'Clerk-Treasurer', bodyName: null, role: null };
  }
  if (/^Clerk$/iu.test(cleaned)) {
    return { officeTitle: 'Clerk', bodyName: null, role: null };
  }
  if (/^Treasurer$/iu.test(cleaned)) {
    return { officeTitle: 'Treasurer', bodyName: null, role: null };
  }
  return null;
}

/**
 * Parses Brookings County SD two-column Township Officers List PDF pages into sitting
 * Supervisor, Clerk, and Treasurer rows across all 23 Brookings County townships.
 */
export function parseSdBrookingsTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = SD_BROOKINGS_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const columns = [
    { headMin: 10, headMax: 160, roleMin: 25, roleMax: 85, nameMin: 86, nameMax: 154 },
    { headMin: 350, headMax: 520, roleMin: 365, roleMax: 418, nameMin: 419, nameMax: 499 },
  ] as const;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const col of columns) {
    let currentTown = '';
    for (const page of pages) {
      for (const line of groupPdfLines(page, 2)) {
        const heading = lineSlice(line, col.headMin, col.headMax);
        const twpMatch = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(heading);
        if (twpMatch !== null) {
          currentTown = titleCasePlace(twpMatch[1] ?? '');
          continue;
        }
        if (currentTown === '') continue;

        const roleText = lineSlice(line, col.roleMin, col.roleMax);
        const nameText = lineSlice(line, col.nameMin, col.nameMax);
        if (roleText === '' || nameText === '' || /^Bank$/iu.test(roleText)) continue;

        const office = normalizePlainsOffice(roleText);
        if (office === null) continue;

        const holder = parseRosterPerson(nameText);
        if (holder === null) {
          unread.push(`${currentTown} | ${roleText} | ${nameText}`);
          continue;
        }
        const key = `${currentTown.toLowerCase()}|${office.officeTitle}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        rows.push(
          directoryRow({
            directory,
            unit: { state: 'SD', name: currentTown, kind: 'township', county: 'Brookings' },
            officeTitle: office.officeTitle,
            bodyName: office.bodyName,
            holder,
            role: office.role,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: words(`${currentTown} Township | ${roleText} | ${holder.full}`),
            readOn: source.readOn,
          }),
        );
      }
    }
  }
  return finalizeRead(directory, source.sourceUrl, rows, unread);
}

function normalizeBarnesCityOffice(raw: string): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
} | null {
  const cleaned = words(raw);
  if (/^Mayor\b/iu.test(cleaned)) {
    return { officeTitle: 'Mayor', bodyName: null, role: null };
  }
  if (/^President\b/iu.test(cleaned)) {
    return { officeTitle: 'President', bodyName: null, role: null };
  }
  if (/^Alderperso/iu.test(cleaned) || /^Alder(?:man|woman|person)?\b/iu.test(cleaned)) {
    return { officeTitle: 'Alderperson', bodyName: null, role: null };
  }
  if (/^Commissio/iu.test(cleaned) || /^Commissi/iu.test(cleaned)) {
    return { officeTitle: 'Commissioner', bodyName: null, role: null };
  }
  if (/^Council/iu.test(cleaned)) {
    return { officeTitle: 'Councilmember', bodyName: null, role: null };
  }
  return null;
}

/**
 * Parses Barnes County ND Township Officers Report PDF pages into sitting Supervisor,
 * Clerk, and Treasurer rows across all 42 Barnes County townships.
 */
export function parseNdBarnesTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = ND_BARNES_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentTown = '';
  let kind: 'township' | 'city' = 'township';

  for (const page of pages) {
    for (const line of groupPdfLines(page, 2)) {
      const full = lineSlice(line, 0, 560);
      const twpMatch = /(?:^Text37:\s*|^)([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(full);
      if (twpMatch !== null) {
        currentTown = titleCasePlace(twpMatch[1] ?? '');
        kind = 'township';
        continue;
      }
      const heading = /^Text37:\s*(.+)$/iu.exec(full);
      if (heading !== null) {
        const city = /^City\s+Of\s+(.+)$/iu.exec(heading[1] ?? '');
        currentTown = city ? titleCasePlace(city[1] ?? '') : '';
        kind = 'city';
        continue;
      }
      if (currentTown === '') continue;

      const roleText = lineSlice(line, 10, 74);
      const nameText = lineSlice(line, 75, 205);
      if (roleText === '' || nameText === '') continue;

      const office =
        kind === 'city' ? normalizeBarnesCityOffice(roleText) : normalizePlainsOffice(roleText);
      if (office === null) continue;

      const holder = parseRosterPerson(nameText);
      if (holder === null) {
        unread.push(`${currentTown} | ${roleText} | ${nameText}`);
        continue;
      }
      // Barnes County often lists the Chair twice (once as Chairman, once as Supervisor); deduplicate by unit+office+holder.
      const key = `${currentTown.toLowerCase()}|${office.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const unitLabel = kind === 'city' ? `City of ${currentTown}` : `${currentTown} Township`;
      rows.push(
        directoryRow({
          directory,
          unit: { state: 'ND', name: currentTown, kind, county: 'Barnes' },
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          holder,
          role: office.role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(`${unitLabel} | ${office.officeTitle} | ${holder.full}`),
          readOn: source.readOn,
        }),
      );
    }
  }
  return finalizeRead(directory, source.sourceUrl, rows, unread);
}

/**
 * Parses the TOWN OFFICIALS section of the 2026 Monroe County NY Directory PDF into sitting
 * Town Supervisor, Councilmember, Town Clerk, and Highway Superintendent rows across all 19 towns.
 */
export function parseNyMonroeTownsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = NY_MONROE_TOWNS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let inTowns = false;
  let kind: 'township' | 'village' = 'township';
  let currentTown = '';

  for (const page of pages) {
    for (const line of groupPdfLines(page, 2)) {
      const full = lineSlice(line, 0, 420);
      if (/^(?:TOWN|VILLAGE)\s+OFFICIALS$/iu.test(full)) {
        inTowns = true;
        kind = /^VILLAGE/iu.test(full) ? 'village' : 'township';
        currentTown = '';
        continue;
      }
      if (
        inTowns &&
        /^(?:CITY\s+OF\s+ROCHESTER|COUNTY\s+DEPARTMENTS|SCHOOL\s+DISTRICTS|STATE\s+OFFICIALS|FEDERAL\s+OFFICIALS)/iu.test(
          full,
        )
      ) {
        inTowns = false;
        currentTown = '';
        continue;
      }
      if (!inTowns) continue;

      const roleCol = lineSlice(line, 40, 210);
      const nameCol = lineSlice(line, 211, 420);

      // Town heading is centered ALL-CAPS single line with no right-column name.
      if (
        nameCol === '' &&
        /^(?:TOWN\/VILLAGE\s+OF\s+)?[A-Z][A-Z .'-]{2,26}$/u.test(full) &&
        !/^(?:VACANT|TOWN\s+OFFICIALS|NEW\s+YORK)$/u.test(full)
      ) {
        currentTown = titleCasePlace(full.replace(/^TOWN\/VILLAGE\s+OF\s+/u, ''));
        continue;
      }
      if (currentTown === '' || roleCol === '' || nameCol === '') continue;

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      if (kind === 'village') {
        if (/^Mayor(?:\/Supervisor)?$/iu.test(roleCol)) officeTitle = 'Mayor';
        else if (/^(?:Deputy\s+Mayor\s*\/\s*)?Trustee$/iu.test(roleCol)) {
          officeTitle = 'Trustee';
          bodyName = 'Village Board';
        } else if (/^(?:Village\s+)?(?:Justice|Judge)$/iu.test(roleCol))
          officeTitle = 'Village Justice';
        else continue;
      } else if (/^(?:Town\s+)?Supervisor$/iu.test(roleCol)) {
        officeTitle = 'Supervisor';
      } else if (
        /^(?:Deputy\s+Supervisor\s*\/\s*)?Council(?:member|man|woman|person)$/iu.test(roleCol)
      ) {
        officeTitle = 'Council Member';
        bodyName = 'Town Board';
      } else if (/^(?:Town\s+)?(?:Justice|Judge)$/iu.test(roleCol)) {
        officeTitle = 'Town Justice';
      } else if (/^(?:Town\s+)?Clerk(?:\/.+)?$/iu.test(roleCol)) {
        officeTitle = 'Town Clerk';
      } else if (
        /^(?:(?:Town\s+)?Highway\s+Superintendent|Superintendent\s+of\s+Highways)$/iu.test(roleCol)
      ) {
        officeTitle = 'Highway Superintendent';
      } else {
        continue;
      }

      if (/^VACANT$/iu.test(nameCol)) {
        unread.push(`${currentTown} | ${officeTitle} | VACANT`);
        continue;
      }
      if (/\b(?:acting|associate|interim|pro\s+tem)\b/iu.test(nameCol)) {
        unread.push(`${currentTown} | ${officeTitle} | ${nameCol}`);
        continue;
      }
      const holder = parseRosterPerson(nameCol);
      if (holder === null) {
        unread.push(`${currentTown} | ${officeTitle} | ${nameCol}`);
        continue;
      }
      const key = `${kind}|${currentTown.toLowerCase()}|${officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory,
          unit: { state: 'NY', name: currentTown, kind, county: 'Monroe' },
          officeTitle,
          bodyName,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(
            `${kind === 'village' ? 'Village' : 'Town'} of ${currentTown} | ${roleCol} | ${holder.full}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
  }
  return finalizeRead(directory, source.sourceUrl, rows, unread);
}

/**
 * Parses the Local Municipal Government Contact Information pages of the 2026 Vilas County WI
 * Official Directory PDF into sitting Town Board and Town Clerk/Treasurer rows across all 14 towns.
 */
export function parseWiVilasTownsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = WI_VILAS_TOWNS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let inLocalGov = false;
  let currentTown = '';
  let kind: 'township' | 'city' = 'township';
  let member = '';

  for (const page of pages) {
    const board = groupPdfLines(page, 2).some((l) =>
      /^SUPERVISORS ELECTED TO THE/u.test(lineSlice(l, 0, 560)),
    );
    for (const line of board ? groupPdfLines(page, 2) : []) {
      const left = lineSlice(line, 100, 340);
      const district = /^District\s+(\d{1,2})$/iu.exec(left)?.[1];
      if (district === undefined) {
        if (
          left !== '' &&
          !/^(?:Town|City|Wards?|SUPERVISORS|COUNTY|(?:\d(?:st|nd)? )?(?:Vice )?Chair\w*)\b/iu.test(
            left,
          )
        )
          member = left;
        continue;
      }
      const holder = parseRosterPerson(member.replace(/\s+([.,])\s*/gu, '$1 '));
      if (holder === null) unread.push(`Vilas County | District ${district} | ${member}`);
      else
        rows.push(
          directoryRow({
            directory,
            unit: { state: 'WI', name: 'Vilas County', kind: 'county', county: 'Vilas' },
            officeTitle: 'County Board Supervisor',
            bodyName: 'County Board',
            seat: `District ${district}`,
            holder,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: words(`Vilas County | Supervisor | District ${district} | ${holder.full}`),
            readOn: source.readOn,
          }),
        );
    }
    for (const line of groupPdfLines(page, 2)) {
      const full = lineSlice(line, 0, 560);
      if (/^LOCAL\s+MUNICIPAL\s+GOVERNMENT\s+CONTACT\s+INFORMATION$/iu.test(full)) {
        inLocalGov = true;
        continue;
      }
      if (
        inLocalGov &&
        /^(?:AREA\s+ZIP\s+CODES|PUBLIC\s+LIBRARIES|SCHOOL\s+DISTRICTS)/iu.test(full)
      ) {
        inLocalGov = false;
        currentTown = '';
        continue;
      }
      if (!inLocalGov) continue;

      const townHeading = /^Town\s+of\s+([A-Za-z][A-Za-z '’.-]+)$/iu.exec(full);
      if (townHeading !== null) {
        currentTown = titleCasePlace((townHeading[1] ?? '').replace(/’/gu, "'"));
        kind = 'township';
        continue;
      }
      const cityHeading = /^City\s+of\s+([A-Za-z .'-]+)$/iu.exec(full);
      if (cityHeading !== null) {
        currentTown = cityHeading[1] ?? '';
        kind = 'city';
        continue;
      }
      if (currentTown === '') continue;

      const roleCol = lineSlice(line, 70, 225);
      const nameCol = lineSlice(line, 226, 440).replace(/\s+\(?\d{3}\)?[ .-]\d{3}.*$/u, '');
      if (roleCol === '' || nameCol === '') continue;

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      let role: string | null = null;
      let seat: string | null = null;
      if (kind === 'city') {
        seat = /^Alder(?:man|person|woman)\s+(Dist\.?\s*\d+)$/iu.exec(roleCol)?.[1] ?? null;
        if (/^Mayor$/iu.test(roleCol)) officeTitle = 'Mayor';
        else if (seat !== null) {
          officeTitle = 'Alderperson';
          bodyName = 'Common Council';
        } else continue;
      } else if (/^Town\s+Chair(?:person|man)?$/iu.test(roleCol)) {
        officeTitle = 'Board Supervisor';
        bodyName = 'Town Board';
        role = 'Chair';
      } else if (/^Supervisor(?:\s+[IVX1-5]+)?$/iu.test(roleCol)) {
        officeTitle = 'Board Supervisor';
        bodyName = 'Town Board';
      } else if (/^Town\s+Clerk\s*\/\s*Treasurer$/iu.test(roleCol)) {
        officeTitle = 'Clerk-Treasurer';
      } else if (/^Town\s+Clerk$/iu.test(roleCol)) {
        officeTitle = 'Clerk';
      } else if (/^Town\s+Treasurer$/iu.test(roleCol)) {
        officeTitle = 'Treasurer';
      } else {
        continue;
      }

      const holder = parseRosterPerson(nameCol);
      if (holder === null) {
        unread.push(`${currentTown} | ${roleCol} | ${nameCol}`);
        continue;
      }
      const key = `${currentTown.toLowerCase()}|${officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory,
          unit: { state: 'WI', name: currentTown, kind, county: 'Vilas' },
          officeTitle,
          seat,
          bodyName,
          holder,
          role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(
            `${kind === 'city' ? 'City' : 'Town'} of ${currentTown} | ${roleCol} | ${holder.full}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
  }
  return finalizeRead(directory, source.sourceUrl, rows, unread);
}

/** Streams and parses Brookings County SD Township Officers List PDF. */
export async function readSdBrookingsTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: SD_BROOKINGS_URL,
    state: 'SD',
    maxBytes: 2_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(SD_BROOKINGS_TOWNSHIPS.key, fetched.failure);
  return parseSdBrookingsTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Streams and parses Barnes County ND Township Officers Report PDF. */
export async function readNdBarnesTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: ND_BARNES_URL,
    state: 'ND',
    maxBytes: 2_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(ND_BARNES_TOWNSHIPS.key, fetched.failure);
  return parseNdBarnesTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Streams and parses Monroe County NY 2026 Directory PDF. */
export async function readNyMonroeTowns(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: NY_MONROE_URL,
    state: 'NY',
    maxBytes: 4_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(NY_MONROE_TOWNS.key, fetched.failure);
  return parseNyMonroeTownsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Streams and parses Vilas County WI 2026 Official Directory PDF. */
export async function readWiVilasTowns(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: WI_VILAS_URL,
    state: 'WI',
    maxBytes: 10_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(WI_VILAS_TOWNS.key, fetched.failure);
  return parseWiVilasTownsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}
