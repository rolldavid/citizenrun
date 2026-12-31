// Minnesota county bulk township officer directories (2026 official County Auditor-Treasurer
// publications) covering 7 Minnesota counties (151 townships): Freeborn, Clay, Crow Wing,
// Benton, Sibley, Fillmore, and Murray.
//
// Each PDF is streamed in memory (`transientStream: true`). Only township name, office/position,
// holder name, and term year are read; street addresses, city/zip, phone numbers, and personal
// email addresses are never extracted or retained.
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

export {
  IN_WAYNE_CUMULATIVE_URL,
  IN_WAYNE_TOWNSHIP_ASSESSOR_UNIT,
  KS_RILEY_RESULTS_URL,
  KS_RILEY_TOWNSHIP_RESULTS,
  MN_BENTON_RESULTS_URL,
  MN_BENTON_YELLOW_PIXEL_MIN,
  evaluateMnBentonElectionResults,
  ksTownshipWriteInAffidavitRequired,
  parseInWayneCumulativeTownships,
  parseKsRileyTownshipResults,
  readKsRileyTownshipResults,
  reconcileBentonResultsWithDirectory,
  type BentonDirectoryPosition,
  type BentonEvaluatedContest,
  type BentonReconciliationResult,
  type BentonResultCandidateRow,
  type InWayneCandidateRow,
  type InWayneContestCase,
  type InWayneTownshipContest,
  type KsRileyContestOutcome,
} from './midwest-township-reconcile.ts';

export const SOURCE_IDS = [
  'mn-freeborn-townships',
  'mn-clay-townships',
  'mn-crowwing-townships',
  'mn-benton-townships',
  'mn-sibley-townships',
  'mn-fillmore-townships',
  'mn-murray-townships',
] as const;

export const MN_FREEBORN_URL =
  'https://www.freeborncountymn.gov/DocumentCenter/View/9144/Township-Officers-2026';
export const MN_CLAY_URL =
  'https://claycountymn.gov/DocumentCenter/View/262/Clay-County-Township-Officials';
export const MN_CROWWING_URL = 'https://www.crowwing.gov/DocumentCenter/View/23643/TWNOFFCR';
export const MN_BENTON_URL =
  'https://www.bentoncountymn.gov/DocumentCenter/View/7294/2026-Township-Contact-Information-PDF';
export const MN_SIBLEY_URL =
  'https://www.sibleycounty.gov/DocumentCenter/View/268/County-Resource-Directory---Contacts';
export const MN_FILLMORE_URL =
  'https://cms9files.revize.com/fillmoremn/TOWNSHIP%20OFFICERS%202026.pdf';
export const MN_MURRAY_URL =
  'https://cms9files.revize.com/murraycounty/County%20Commissioners/Township/_2026%20Township%20Officials%2012-11-26.pdf';

export const MN_FREEBORN_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MN',
  name: 'Freeborn County — 2026 Township Officers',
  publisher: 'Freeborn County Auditor-Treasurer',
  url: MN_FREEBORN_URL,
  hosts: ['www.freeborncountymn.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Streams the 2026 Freeborn County Township Officers PDF in memory to extract sitting Supervisors, Clerks, and Treasurers across all 20 Freeborn County townships while discarding phones, cities, zips, and emails.',
};

export const MN_CLAY_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MN',
  name: 'Clay County — 2026 County Township Officials',
  publisher: 'Clay County Auditor-Treasurer',
  url: MN_CLAY_URL,
  hosts: ['claycountymn.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://claycountymn.gov/disclaimer',
    sentence:
      'Official Clay County public township roster; disclaimer covers translation accuracy only with no restriction on automated reading or civic reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Streams the 2026 Clay County Township Officials PDF in memory to extract sitting Chairmen, Supervisors, Treasurers, and Clerks across all 30 Clay County townships while ignoring street address, phone, and email rows.',
};

export const MN_CROWWING_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'MN',
  name: 'Crow Wing County — 2026 Township Officers',
  publisher: 'Crow Wing County',
  url: MN_CROWWING_URL,
  hosts: ['www.crowwing.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.crowwing.gov/site/copyright',
    sentence:
      'Official Crow Wing County public township directory; copyright notice places no restriction on reading official township rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Streams the 2026 Crow Wing County Township Officers PDF in memory to extract sitting Supervisors, Clerks, and Treasurers across all 29 Crow Wing County townships while discarding mailing addresses, phones, and emails.',
};

export const MN_BENTON_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'MN',
  name: 'Benton County — 2026 Township Officers',
  publisher: 'Benton County Auditor-Treasurer',
  url: MN_BENTON_URL,
  hosts: ['www.bentoncountymn.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.bentoncountymn.gov/site/copyright',
    sentence:
      'Official Benton County public township directory; copyright notice places no restriction on reading official township rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Streams the 2026 Benton County Township Officers PDF in memory to extract sitting Chairmen, Supervisors, Clerks, and Treasurers across all 12 Benton County townships while discarding addresses, phones, and emails.',
};

export const MN_SIBLEY_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'MN',
  name: 'Sibley County — 2027 Resource Directory (Township Officers)',
  publisher: 'Sibley County Auditor-Treasurer',
  url: MN_SIBLEY_URL,
  hosts: ['www.sibleycounty.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sibleycounty.gov/site/copyright',
    sentence:
      'Official Sibley County Auditor-Treasurer directory; copyright notice places no restriction on reading official township rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Streams the December 2026 Sibley County Resource Directory PDF in memory to extract sitting Supervisors, Clerks, and Treasurers across all 17 Sibley County townships while discarding street addresses, phones, and emails.',
};

export const MN_FILLMORE_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'MN',
  name: 'Fillmore County — 2026 Township Officers',
  publisher: 'Fillmore County Auditor-Treasurer',
  url: MN_FILLMORE_URL,
  hosts: ['cms9files.revize.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Streams the 2026 Fillmore County Township Officers PDF in memory to extract sitting Clerks, Treasurers, Chairs, and Supervisors across all 23 Fillmore County townships while skipping Address, City, Phone, and Email rows.',
};

export const MN_MURRAY_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[6],
  state: 'MN',
  name: 'Murray County — 2026 Township Officials',
  publisher: 'Murray County',
  url: MN_MURRAY_URL,
  hosts: ['cms9files.revize.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Streams the December 2026 Murray County Township Officials PDF in memory to extract sitting Chairmen, Supervisors, Clerks, and Treasurers across all 20 Murray County townships while ignoring street address, phone, and email columns.',
};

export const MN_BATCH2_SOURCES = [
  MN_FREEBORN_TOWNSHIPS,
  MN_CLAY_TOWNSHIPS,
  MN_CROWWING_TOWNSHIPS,
  MN_BENTON_TOWNSHIPS,
  MN_SIBLEY_TOWNSHIPS,
  MN_FILLMORE_TOWNSHIPS,
  MN_MURRAY_TOWNSHIPS,
] as const;

const IsoDateSchema = z.iso.date();

function normalizeMnOffice(raw: string): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
} | null {
  const cleaned = words(raw.replace(/:/gu, ' ').replace(/\bCHAIRPERS\s+ON\b/u, 'CHAIRPERSON'));
  if (/^(?:Chair(?:man|person)?|CHM)$/iu.test(cleaned)) {
    return { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors', role: 'Chair' };
  }
  if (/^(?:Vice\s+Chair(?:man|person)?)$/iu.test(cleaned)) {
    return { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors', role: 'Vice Chair' };
  }
  if (/^Supervisor(?:\s*[-–—]?\s*[A-E1-5])?$/iu.test(cleaned)) {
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

function finalizeMnRead(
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

/** Parses Freeborn County 2026 Township Officers PDF pages. */
export function parseMnFreebornTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MN_FREEBORN_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentTown = '';

  for (const page of pages) {
    for (const line of groupPdfLines(page, 2)) {
      const nameCol = lineSlice(line, 0, 114);
      const posCol = lineSlice(line, 230, 309);
      const termCol = lineSlice(line, 575, 640);

      const twpMatch = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/u.exec(nameCol);
      if (twpMatch !== null) {
        currentTown = titleCasePlace(twpMatch[1] ?? '');
        continue;
      }
      if (currentTown === '' || posCol === '' || nameCol === '' || /^Name$/iu.test(nameCol)) {
        continue;
      }
      if (/^Deputy\b/iu.test(posCol) || /\*\*\s*please\b/iu.test(nameCol)) continue;

      const office = normalizeMnOffice(posCol);
      if (office === null) continue;

      const isChair = nameCol.startsWith('**');
      const holder = parseRosterPerson(nameCol);
      if (holder === null) {
        unread.push(`${currentTown} | ${posCol} | ${nameCol}`);
        continue;
      }

      const yearMatch = /\b(20\d\d)\b/u.exec(termCol);
      const termEnd = yearMatch?.[1] ?? null;
      const selection = /appt/iu.test(termCol) ? 'appointed' : 'elected';
      const role = isChair && office.officeTitle === 'Supervisor' ? 'Chair' : office.role;

      const key = `${currentTown.toLowerCase()}|${office.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory,
          unit: { state: 'MN', name: currentTown, kind: 'township', county: 'Freeborn' },
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          holder,
          role,
          termEnd,
          selection,
          sourceUrl: source.sourceUrl,
          quote: words(
            `${currentTown} Township | ${posCol} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
  }
  return finalizeMnRead(directory, source.sourceUrl, rows, unread);
}

/** Parses Clay County 2026 County Township Officials PDF pages. */
export function parseMnClayTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MN_CLAY_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const columns = [
    { minX: 110, maxX: 204, title: 'Supervisor', body: 'Board of Supervisors', role: 'Chair' },
    { minX: 205, maxX: 298, title: 'Supervisor', body: 'Board of Supervisors', role: null },
    { minX: 299, maxX: 394, title: 'Supervisor', body: 'Board of Supervisors', role: null },
    { minX: 395, maxX: 469, title: 'Treasurer', body: null, role: null },
    { minX: 470, maxX: 590, title: 'Clerk', body: null, role: null },
  ] as const;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    let inTable = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (line === undefined) continue;
      const col0 = lineSlice(line, 10, 108);
      const col1 = lineSlice(line, 110, 204);
      if (col0 === 'Township' && /Chairman/iu.test(col1)) {
        inTable = true;
        continue;
      }
      if (!inTable) continue;
      if (col0 === '' || /\d|@|District|County|Board/iu.test(col0)) continue;
      // Check if col1 looks like a person name (not a street address starting with digits or PO Box).
      if (col1 === '' || /^\d|^PO\s+Box/iu.test(col1)) continue;

      let townName = col0;
      const nextLine = lines[i + 1];
      if (nextLine !== undefined) {
        const nextCol0 = lineSlice(nextLine, 10, 108);
        const nextCol1 = lineSlice(nextLine, 110, 204);
        if (
          nextCol0 !== '' &&
          /^[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?$/u.test(nextCol0) &&
          /^\d|^PO\s+Box/iu.test(nextCol1)
        ) {
          townName = words(`${townName} ${nextCol0}`);
        }
      }
      townName = titleCasePlace(townName.replace(/\s+Township$/iu, ''));

      for (const col of columns) {
        const rawCell = lineSlice(line, col.minX, col.maxX);
        if (rawCell === '') continue;
        const termMatch = /['’]\s*(\d{2})\s*$/u.exec(rawCell);
        const termEnd = termMatch?.[1] !== undefined ? `20${termMatch[1]}` : null;
        const nameOnly = words(rawCell.replace(/\s*['’]\s*\d{2}\s*$/u, ''));
        const holder = parseRosterPerson(nameOnly);
        if (holder === null) {
          unread.push(`${townName} | ${col.title} | ${nameOnly}`);
          continue;
        }
        const key = `${townName.toLowerCase()}|${col.title}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        rows.push(
          directoryRow({
            directory,
            unit: { state: 'MN', name: townName, kind: 'township', county: 'Clay' },
            officeTitle: col.title,
            bodyName: col.body,
            holder,
            role: col.role,
            termEnd,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: words(
              `${townName} Township | ${col.role ?? col.title} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
            ),
            readOn: source.readOn,
          }),
        );
      }
    }
  }
  return finalizeMnRead(directory, source.sourceUrl, rows, unread);
}

/** Parses Crow Wing County 2026 Township Officers PDF pages. */
export function parseMnCrowWingTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MN_CROWWING_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentTown = '';

  for (const page of pages) {
    for (const line of groupPdfLines(page, 2)) {
      const full = lineSlice(line, 0, 580);
      const townMatch = /^TOWN\s+OF\s+([A-Z][A-Z .'-]+?)(?:\s+[–—-]\s+|\s+DISTRICT\b|$)/u.exec(
        full,
      );
      if (townMatch !== null) {
        currentTown = titleCasePlace(townMatch[1] ?? '');
        continue;
      }
      if (currentTown === '') continue;

      const labelCol = lineSlice(line, 40, 134);
      const nameCol = lineSlice(line, 135, 340);
      if (labelCol === '' || nameCol === '') continue;
      const office = normalizeMnOffice(labelCol);
      if (office === null) continue;

      const cleaned = nameCol.replace(/\s*\([^)]*\)\s*$/u, '').trim();
      const holder = parseRosterPerson(cleaned);
      if (holder === null) {
        unread.push(`${currentTown} | ${labelCol} | ${nameCol}`);
        continue;
      }
      const key = `${currentTown.toLowerCase()}|${office.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory,
          unit: { state: 'MN', name: currentTown, kind: 'township', county: 'Crow Wing' },
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          holder,
          role: office.role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(`${currentTown} Township | ${office.officeTitle} | ${holder.full}`),
          readOn: source.readOn,
        }),
      );
    }
  }
  return finalizeMnRead(directory, source.sourceUrl, rows, unread);
}

/**
 * Parses Benton County 2026 Township Officers PDF pages:
 * - Reconstructs split two-line township headings (e.g. `SAUK RAPIDS` / `TOWNSHIP` on pp. 6-7)
 *   before the role loop so the preceding township never absorbs another township's rows.
 * - Consumes trailing parenthesized chair titles `(Chair)` / `(Chairman)` without corrupting names.
 * - Reads the term/appointment column (preserving `termEnd` years and marking `Appointed` / `Appt`
 *   clerk/treasurer rows as `selection: 'appointed'` instead of defaulting to elected).
 * - Excludes Deputy roles and strictly rejects contact columns (phones, emails, addresses).
 * - Preserves separate supervisor rows sharing the same end year (e.g. Maywood 2029).
 */
export function parseMnBentonTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MN_BENTON_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentTown = '';

  const PAREN_TAG_RE =
    /\s*\(([^)]*(?:chair(?:man|person)?|chm|vice\s+chair(?:man|person)?|appointed|appt\.?|app'?t|elected)[^)]*)\)\s*/giu;
  const BENTON_HEADING_SKIP_RE =
    /^(?:BENTON\s+COUNTY|TOWNSHIP\s+OFFICERS?|TOWNSHIP:?|POSITION|NAME|ADDRESS|PHONE|EMAIL|MEETING|TERM|ELECTED|APPOINTED)\b/iu;

  const extractParenMeta = (
    raw: string,
  ): { readonly cleaned: string; readonly role: string | null; readonly appointed: boolean } => {
    let role: string | null = null;
    let appointed = false;
    const cleaned = raw
      .replace(PAREN_TAG_RE, (_match, inner: string) => {
        if (/\bvice\s+chair(?:man|person)?\b/iu.test(inner)) {
          role = 'Vice Chair';
        } else if (/\b(?:chair(?:man|person)?|chm)\b/iu.test(inner)) {
          role = 'Chair';
        }
        if (/\b(?:appointed|appt\.?|app'?t)\b/iu.test(inner)) {
          appointed = true;
        }
        return ' ';
      })
      .replace(/\s+/gu, ' ')
      .trim();
    return { cleaned, role, appointed };
  };

  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    const consumedTownshipCol0 = new Set<number>();

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (line === undefined) continue;
      const col0 = lineSlice(line, 50, 194);
      const colPosRaw = lineSlice(line, 195, 284);
      const colNameRaw = lineSlice(line, 285, 465);

      if (!consumedTownshipCol0.has(i) && col0 !== '') {
        const twpMatch = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP\b/u.exec(col0);
        if (twpMatch !== null) {
          currentTown = titleCasePlace(twpMatch[1] ?? '');
        } else if (
          /^[A-Z][A-Z .'-]+$/u.test(col0) &&
          !BENTON_HEADING_SKIP_RE.test(col0) &&
          i + 1 < lines.length
        ) {
          const nextLine = lines[i + 1];
          const nextCol0 = nextLine === undefined ? '' : lineSlice(nextLine, 50, 194);
          const splitMatch = /^(?:([A-Z][A-Z .'-]+?)\s+)?TOWNSHIP\b/u.exec(nextCol0);
          if (splitMatch !== null) {
            const combined = [col0, splitMatch[1] ?? '']
              .filter((part) => part.trim() !== '')
              .join(' ');
            currentTown = titleCasePlace(combined);
            consumedTownshipCol0.add(i + 1);
          }
        }
      }
      if (
        currentTown === '' ||
        colPosRaw === '' ||
        colNameRaw === '' ||
        /^POSITION$/iu.test(colPosRaw)
      ) {
        continue;
      }

      const posMeta = extractParenMeta(colPosRaw);
      if (/^Deputy\b/iu.test(posMeta.cleaned)) continue;
      const nameMeta = extractParenMeta(colNameRaw);
      const office = normalizeMnOffice(posMeta.cleaned);
      if (office === null) continue;

      const holder = parseRosterPerson(nameMeta.cleaned);
      if (holder === null) {
        unread.push(`${currentTown} | ${colPosRaw} | ${colNameRaw}`);
        continue;
      }

      // Inspect term/appointment column items (to the right of name) without retaining PII.
      let appointed = posMeta.appointed || nameMeta.appointed;
      let extractedTermEnd: string | null = null;
      for (const pdfItem of line) {
        if (pdfItem.x < 465) continue;
        const tok = pdfItem.str.trim();
        if (tok === '') continue;
        if (/\b(?:appointed|appt\.?|app'?t)\b/iu.test(tok)) {
          appointed = true;
        }
        const termYearMatch =
          /^(?:\d{1,2}\/(?:\d{1,2}\/)?)?(20[2-4]\d)$|^20\d\d\s*[-–—]\s*(20[2-4]\d)$|^term(?:\s+ends?)?\s*:?\s*(20[2-4]\d)$|^(?:elected|appt\.?|appointed)\s*[-/:]?\s*(20[2-4]\d)$/iu.exec(
            tok,
          );
        const year =
          termYearMatch?.[1] ?? termYearMatch?.[2] ?? termYearMatch?.[3] ?? termYearMatch?.[4];
        if (year !== undefined) {
          extractedTermEnd = year;
        }
      }

      const termEnd = appointed ? null : extractedTermEnd;
      const role = posMeta.role ?? nameMeta.role ?? office.role;
      const selection = appointed ? 'appointed' : 'elected';

      const key = `${currentTown.toLowerCase()}|${office.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory,
          unit: { state: 'MN', name: currentTown, kind: 'township', county: 'Benton' },
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          holder,
          role,
          termEnd,
          selection,
          sourceUrl: source.sourceUrl,
          quote: words(
            `${currentTown} Township | ${role ?? office.officeTitle} | ${holder.full}${appointed ? ' | Appointed' : termEnd ? ` | ${termEnd}` : ''}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
  }
  return finalizeMnRead(directory, source.sourceUrl, rows, unread);
}

/** Parses Sibley County Resource Directory PDF township pages. */
export function parseMnSibleyTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MN_SIBLEY_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let inTownships = false;
  let currentTown = '';

  for (const page of pages) {
    for (const line of groupPdfLines(page, 2)) {
      const full = lineSlice(line, 0, 760);
      if (/SIBLEY\s+COUNTY\s+TOWNSHIP\s+OFFICERS/iu.test(full)) {
        inTownships = true;
        continue;
      }
      if (!inTownships) continue;
      if (/^(?:Township\b|Street\/Mailing|Prepared\s+by)/iu.test(full)) continue;

      const colTown = lineSlice(line, 0, 92);
      const colPos = lineSlice(line, 93, 154);
      const colName = lineSlice(line, 170, 244);

      if (
        colTown !== '' &&
        colPos === '' &&
        colName === '' &&
        /^[A-Z][A-Za-z .'-]+$/u.test(colTown) &&
        !/^(?:Monthly|7:00|7:30|no\s+meeting|unless|winter)/iu.test(colTown)
      ) {
        currentTown = titleCasePlace(colTown.replace(/\s+Township$/iu, ''));
        continue;
      }
      if (currentTown === '' || colPos === '' || colName === '') continue;
      if (/^20\d\d\s+Annual/iu.test(colPos)) continue;

      const office = normalizeMnOffice(colPos);
      if (office === null) continue;

      const holder = parseRosterPerson(colName);
      if (holder === null) {
        unread.push(`${currentTown} | ${colPos} | ${colName}`);
        continue;
      }
      const key = `${currentTown.toLowerCase()}|${office.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory,
          unit: { state: 'MN', name: currentTown, kind: 'township', county: 'Sibley' },
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          holder,
          role: office.role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(`${currentTown} Township | ${office.officeTitle} | ${holder.full}`),
          readOn: source.readOn,
        }),
      );
    }
  }
  return finalizeMnRead(directory, source.sourceUrl, rows, unread);
}

/** Parses Fillmore County 2026 Township Officers grid PDF pages. */
export function parseMnFillmoreTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MN_FILLMORE_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const columns = [
    { minX: 155, maxX: 338, title: 'Clerk', body: null, role: null },
    { minX: 339, maxX: 520, title: 'Treasurer', body: null, role: null },
    { minX: 521, maxX: 670, title: 'Supervisor', body: 'Board of Supervisors', role: 'Chair' },
    { minX: 671, maxX: 822, title: 'Supervisor', body: 'Board of Supervisors', role: null },
    { minX: 823, maxX: 980, title: 'Supervisor', body: 'Board of Supervisors', role: null },
  ] as const;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    for (const line of groupPdfLines(page, 2)) {
      const col0 = lineSlice(line, 10, 154);
      const twpMatch = /^([A-Z][A-Z .'-]+?)\s+TWP\.?$/u.exec(col0);
      if (twpMatch === null) continue;
      const townName = titleCasePlace(twpMatch[1] ?? '');

      for (const col of columns) {
        const rawCell = lineSlice(line, col.minX, col.maxX);
        if (rawCell === '') continue;
        const holder = parseRosterPerson(rawCell);
        if (holder === null) {
          unread.push(`${townName} | ${col.title} | ${rawCell}`);
          continue;
        }
        const key = `${townName.toLowerCase()}|${col.title}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        rows.push(
          directoryRow({
            directory,
            unit: { state: 'MN', name: townName, kind: 'township', county: 'Fillmore' },
            officeTitle: col.title,
            bodyName: col.body,
            holder,
            role: col.role,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: words(`${townName} Township | ${col.role ?? col.title} | ${holder.full}`),
            readOn: source.readOn,
          }),
        );
      }
    }
  }
  return finalizeMnRead(directory, source.sourceUrl, rows, unread);
}

/** Parses Murray County 2026 Township Officials PDF pages. */
export function parseMnMurrayTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MN_MURRAY_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentTown = '';

  for (const page of pages) {
    for (const line of groupPdfLines(page, 2)) {
      const colTitle = lineSlice(line, 25, 118);
      const colName = lineSlice(line, 119, 210);
      const colTerm = lineSlice(line, 685, 750);

      if (colTitle === '' || /^Title$/iu.test(colTitle)) continue;
      if (colName === '' && /^[A-Z][A-Za-z .'-]+$/u.test(colTitle)) {
        if (!/^20\d\d\b/u.test(colTitle)) {
          currentTown = titleCasePlace(colTitle.replace(/\s+Township$/iu, ''));
        }
        continue;
      }
      if (currentTown === '' || colName === '') continue;

      const office = normalizeMnOffice(colTitle);
      if (office === null) continue;

      const holder = parseRosterPerson(colName);
      if (holder === null) {
        unread.push(`${currentTown} | ${colTitle} | ${colName}`);
        continue;
      }
      const termEnd = /^20\d\d$/u.test(colTerm) ? colTerm : null;
      const key = `${currentTown.toLowerCase()}|${office.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory,
          unit: { state: 'MN', name: currentTown, kind: 'township', county: 'Murray' },
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          holder,
          role: office.role,
          termEnd,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(
            `${currentTown} Township | ${colTitle} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
  }
  return finalizeMnRead(directory, source.sourceUrl, rows, unread);
}

/** Streams and parses Freeborn County MN Township Officers PDF. */
export async function readMnFreebornTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: MN_FREEBORN_URL,
    state: 'MN',
    maxBytes: 2_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(MN_FREEBORN_TOWNSHIPS.key, fetched.failure);
  return parseMnFreebornTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Streams and parses Clay County MN Township Officials PDF. */
export async function readMnClayTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: MN_CLAY_URL,
    state: 'MN',
    maxBytes: 2_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(MN_CLAY_TOWNSHIPS.key, fetched.failure);
  return parseMnClayTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Streams and parses Crow Wing County MN Township Officers PDF. */
export async function readMnCrowWingTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: MN_CROWWING_URL,
    state: 'MN',
    maxBytes: 2_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(MN_CROWWING_TOWNSHIPS.key, fetched.failure);
  return parseMnCrowWingTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Streams and parses Benton County MN Township Officers PDF. */
export async function readMnBentonTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: MN_BENTON_URL,
    state: 'MN',
    maxBytes: 2_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(MN_BENTON_TOWNSHIPS.key, fetched.failure);
  return parseMnBentonTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Streams and parses Sibley County MN Resource Directory PDF. */
export async function readMnSibleyTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: MN_SIBLEY_URL,
    state: 'MN',
    maxBytes: 3_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(MN_SIBLEY_TOWNSHIPS.key, fetched.failure);
  return parseMnSibleyTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Streams and parses Fillmore County MN Township Officers PDF. */
export async function readMnFillmoreTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: MN_FILLMORE_URL,
    state: 'MN',
    maxBytes: 2_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(MN_FILLMORE_TOWNSHIPS.key, fetched.failure);
  return parseMnFillmoreTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Streams and parses Murray County MN Township Officials PDF. */
export async function readMnMurrayTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: MN_MURRAY_URL,
    state: 'MN',
    maxBytes: 2_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(MN_MURRAY_TOWNSHIPS.key, fetched.failure);
  return parseMnMurrayTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}
