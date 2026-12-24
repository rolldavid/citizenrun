// Illinois county bulk township directories (2025-2026 official County Clerk Yearbooks)
// covering 41 Illinois townships across DeKalb County (19 townships) and Whiteside County
// (22 townships).
//
// Each PDF is streamed in memory (`transientStream: true`). Street addresses and phone numbers
// are stripped at parse time so zero personal contact data enters any record or quote.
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

export const SOURCE_IDS = ['il-dekalb-townships', 'il-whiteside-townships'] as const;

export const IL_DEKALB_URL =
  'https://dekalbcountyclerkil.gov/wp-content/uploads/2025/11/2025-2026_Yearbook_Web.pdf';
export const IL_WHITESIDE_URL =
  'https://www.whitesidecountyil.gov/DocumentCenter/View/236/County-Clerk-Year-Book-PDF';

export const IL_DEKALB_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IL',
  name: 'DeKalb County Clerk — 2025-2026 Yearbook (Township Officials)',
  publisher: 'DeKalb County Clerk & Recorder',
  url: IL_DEKALB_URL,
  hosts: ['dekalbcountyclerkil.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams the 2025-2026 DeKalb County Yearbook PDF in memory to extract sitting Township Supervisors, Clerks, Highway Commissioners, and Trustees across all 19 DeKalb County townships while stripping all phone numbers and street addresses.',
};

export const IL_WHITESIDE_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'IL',
  name: 'Whiteside County Clerk — 2025-2026 Yearbook (Township Officials)',
  publisher: 'Whiteside County Clerk',
  url: IL_WHITESIDE_URL,
  hosts: ['www.whitesidecountyil.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.whitesidecountyil.gov/copyright',
    sentence:
      'Official Whiteside County Clerk Yearbook PDF; copyright notice places no restriction on reading official township rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Streams the 2025-2026 Whiteside County Yearbook PDF in memory to extract sitting Township Supervisors, Clerks, Highway Commissioners, and Trustees across all 22 Whiteside County townships while stripping all street addresses and phone numbers.',
};

export const IL_BATCH2_SOURCES = [IL_DEKALB_TOWNSHIPS, IL_WHITESIDE_TOWNSHIPS] as const;

const IsoDateSchema = z.iso.date();

function stripInlinePhone(raw: string): string {
  return words(
    raw
      .replace(/\(\d{3}\)\s*\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\d{3}[-.\s]\d{3}[-.\s]\d{4}.*$/u, ''),
  );
}

function finalizeIlRead(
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

/**
 * Parses the Townships of DeKalb County section of the 2025-2026 DeKalb County Yearbook PDF
 * into sitting Supervisor, Clerk, Highway Commissioner, and Trustee rows.
 */
export function parseIlDeKalbTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = IL_DEKALB_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let inTownships = false;
  let currentTown = '';
  let currentTermEnd: string | null = null;
  let city: { kind: 'city' | 'village'; name: string } | null = null;

  for (const page of pages) {
    for (const line of groupPdfLines(page, 2)) {
      const full = lineSlice(line, 0, 500);
      const place = /^(City|Village|Town) of ([A-Z][A-Za-z .'-]+)$/u.exec(full);
      if (place !== null) {
        city = { kind: place[1] === 'City' ? 'city' : 'village', name: place[2] ?? '' };
        continue;
      }
      if (/ Township$/u.test(full)) city = null;
      const seat =
        /^(?:(\d{1,2})\s+Ward\s+)?(Mayor|President|Clerk|Trustee|Alder(?:man|woman|person))\s+(.+?)\s+\d{1,2}\/\d{1,2}\/(20\d\d)$/u.exec(
          full,
        );
      if (city !== null && seat !== null) {
        const who = parseRosterPerson(seat[3] ?? '');
        if (who === null) unread.push(`${city.name} | ${full}`);
        else
          rows.push(
            directoryRow({
              directory,
              unit: { state: 'IL', name: city.name, kind: city.kind, county: 'DeKalb' },
              officeTitle: seat[2] ?? '',
              seat: seat[1] ? `Ward ${seat[1]}` : null,
              holder: who,
              termEnd: seat[4] ?? null,
              selection: 'elected',
              sourceUrl: source.sourceUrl,
              quote: words(`${city.name} | ${seat[2] ?? ''} | ${who.full} | ${seat[4] ?? ''}`),
              readOn: source.readOn,
            }),
          );
        continue;
      }
      if (/^Townships\s+of\s+DeKalb\s+County$/iu.test(full)) {
        inTownships = true;
        continue;
      }
      if (
        inTownships &&
        /^(?:Community\s+Unit\s+School|Municipalities|School\s+Districts|Library\s+Districts|Fire\s+Protection|Park\s+Districts|Kishwaukee\s+College|Local\s+and\s+State)/iu.test(
          full,
        )
      ) {
        inTownships = false;
        currentTown = '';
        continue;
      }
      if (!inTownships) continue;

      const twpMatch = /^([A-Z][A-Za-z .'-]+?)\s+Township$/u.exec(full);
      if (twpMatch !== null && !/\d/u.test(full)) {
        currentTown = titleCasePlace(twpMatch[1] ?? '');
        currentTermEnd = null;
        continue;
      }
      if (currentTown === '') continue;

      const nextElec = /Next\s+Election:\s*\d{1,2}\/\d{1,2}\/(20\d\d)/iu.exec(full);
      if (nextElec !== null) {
        currentTermEnd = nextElec[1] ?? null;
        continue;
      }

      const roleLineMatch =
        /^(Supervisor|Town\s+Clerk|Clerk|Highway\s+Comm\.?(?:issioner)?|Trustee)\s+(.+)$/iu.exec(
          full,
        );
      if (roleLineMatch === null) continue;
      const posCol = words(roleLineMatch[1] ?? '');
      const nameCol = stripInlinePhone(roleLineMatch[2] ?? '');
      if (nameCol === '') continue;

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      if (/^Supervisor$/iu.test(posCol)) {
        officeTitle = 'Supervisor';
      } else if (/^(?:Town\s+)?Clerk$/iu.test(posCol)) {
        officeTitle = 'Clerk';
      } else if (/^Highway\s+Comm\.?(?:issioner)?$/iu.test(posCol)) {
        officeTitle = 'Highway Commissioner';
      } else if (/^Trustee$/iu.test(posCol)) {
        officeTitle = 'Trustee';
        bodyName = 'Township Board';
      } else {
        continue;
      }

      const holder = parseRosterPerson(nameCol);
      if (holder === null) {
        unread.push(`${currentTown} | ${officeTitle} | ${nameCol}`);
        continue;
      }
      const key = `${currentTown.toLowerCase()}|${officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory,
          unit: { state: 'IL', name: currentTown, kind: 'township', county: 'DeKalb' },
          officeTitle,
          bodyName,
          holder,
          termEnd: currentTermEnd,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(
            `${currentTown} Township | ${officeTitle} | ${holder.full}${currentTermEnd ? ` | ${currentTermEnd}` : ''}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
  }
  return finalizeIlRead(directory, source.sourceUrl, rows, unread);
}

/**
 * Parses the Township Supervisors, Clerks, Highway Commissioners, and Trustees sections of the
 * 2025-2026 Whiteside County Yearbook PDF while stripping street addresses and phone lines.
 */
export function parseIlWhitesideTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = IL_WHITESIDE_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentOffice: 'Supervisor' | 'Clerk' | 'Highway Commissioner' | 'Trustee' | null = null;
  let currentTown = '';

  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    for (const line of lines) {
      const full = lineSlice(line, 0, 560);
      if (full === '' || /^\d{1,3}$/u.test(full) || /^WHITESIDE\s+COUNTY$/iu.test(full)) continue;
      if (/^TOWNSHIP\s+SUPERVISORS$/iu.test(full)) {
        currentOffice = 'Supervisor';
        currentTown = '';
        continue;
      }
      if (/^TOWNSHIP\s+CLERKS?$/iu.test(full)) {
        currentOffice = 'Clerk';
        currentTown = '';
        continue;
      }
      if (/^TOWNSHIP\s+COMMISSIONERS\s+OF\s+HIGHWAYS?$/iu.test(full)) {
        currentOffice = 'Highway Commissioner';
        currentTown = '';
        continue;
      }
      if (/^TOWNSHIP\s+TRUSTEES$/iu.test(full)) {
        currentOffice = 'Trustee';
        currentTown = '';
        continue;
      }
      if (
        /^(?:TOWNSHIP\s+ASSESSORS|CITY\s+|VILLAGE\s+|REGIONAL\s+BOARD|COUNTY\s+BOARD|MULTI-TOWNSHIP|MAYORS|SCHOOL)/iu.test(
          full,
        )
      ) {
        currentOffice = null;
        currentTown = '';
        continue;
      }
      if (currentOffice === null) continue;
      if (/^(?:Phone:|Cell:|Email:|Fax:|Home:|Office:|PO\s+Box|\d|(?:st|nd|rd|th)$)/iu.test(full))
        continue;

      // Township heading sits flush left (x < 65 or x in [225, 245]) without a comma.
      const firstX = line[0]?.x ?? 0;
      const isHeadingIndent = (firstX >= 45 && firstX <= 68) || (firstX >= 224 && firstX <= 248);
      if (
        isHeadingIndent &&
        !full.includes(',') &&
        !/\d/u.test(full) &&
        /^[A-Z][A-Za-z .'-]{2,28}$/u.test(full)
      ) {
        currentTown = titleCasePlace(full.replace(/\s+Township$/iu, ''));
        continue;
      }

      if (currentTown === '') continue;
      // Officer line has format "<Name>, <Street Address>, <City>, <Zip>" — take ONLY text before first comma
      // (preserving ", Jr." / ", Sr." / ", II" / ", III" suffixes before the street address).
      const suffixMatch = /^([^,]+,\s*(?:Jr\.?|Sr\.?|II|III|IV|V)),/u.exec(full);
      const rawName =
        suffixMatch !== null ? words(suffixMatch[1] ?? '') : words(full.split(',')[0] ?? '');
      if (rawName === '' || /\d/u.test(rawName)) continue;

      const holder = parseRosterPerson(rawName);
      if (holder === null) {
        unread.push(`${currentTown} | ${currentOffice} | ${rawName}`);
        continue;
      }
      const key = `${currentTown.toLowerCase()}|${currentOffice}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory,
          unit: { state: 'IL', name: currentTown, kind: 'township', county: 'Whiteside' },
          officeTitle: currentOffice,
          bodyName: currentOffice === 'Trustee' ? 'Township Board' : null,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(`${currentTown} Township | ${currentOffice} | ${holder.full}`),
          readOn: source.readOn,
        }),
      );
    }
  }
  return finalizeIlRead(directory, source.sourceUrl, rows, unread);
}

/** Streams and parses DeKalb County IL 2025-2026 Yearbook PDF. */
export async function readIlDeKalbTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: IL_DEKALB_URL,
    state: 'IL',
    maxBytes: 10_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(IL_DEKALB_TOWNSHIPS.key, fetched.failure);
  return parseIlDeKalbTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Streams and parses Whiteside County IL 2025-2026 Yearbook PDF. */
export async function readIlWhitesideTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: IL_WHITESIDE_URL,
    state: 'IL',
    maxBytes: 3_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(IL_WHITESIDE_TOWNSHIPS.key, fetched.failure);
  return parseIlWhitesideTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}
