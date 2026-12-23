// North Carolina sitting elected Soil and Water Conservation District (SWCD) supervisors,
// official district websites, and board meeting schedules from the North Carolina Department of
// Agriculture & Consumer Services Division of Soil and Water Conservation District Directory PDF
// (`https://www.ncagr.gov/divisions/soil-water/district-directory/open`).
//
// Under N.C. Gen. Stat. § 139-6, each Soil and Water Conservation District board includes three
// elected supervisors (serving four-year staggered terms) alongside two appointed supervisors.
// This adapter reads only rows marked `Elected` in the `SUPERVISOR INFO` section, strictly
// excluding `Appointed` supervisors, `DISTRICT STAFF INFO`, `NRCS STAFF INFO`, and all phone,
// fax, email, and mailing/physical address fields.
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['nc-swcd-supervisors'] as const;

export const NC_SWCD_URL = 'https://www.ncagr.gov/divisions/soil-water/district-directory/open';

export const NC_SWCD_SUPERVISORS: DirectorySource = {
  key: 'nc-swcd-supervisors',
  state: 'NC',
  name: 'North Carolina Soil and Water Conservation District Directory',
  publisher: 'North Carolina Department of Agriculture and Consumer Services',
  url: NC_SWCD_URL,
  hosts: ['www.ncagr.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nc.gov/disclaimer-terms-use',
    sentence:
      'Unless otherwise noted on an individual document, the State of North Carolina grants permission to copy and distribute non-image files, documents, and information for non-commercial use, provided they are copied and distributed without alteration and appropriately cite to the source.',
    readOn: '2026-12-22',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'selection',
    'termStart',
    'termEnd',
    'unitSite',
    'meetingSchedule',
  ],
  notes:
    'Official statewide PDF directory of all North Carolina Soil and Water Conservation Districts published by NCDA&CS. Extracts only Elected supervisors, official district websites, and board meeting schedules; Appointed supervisors, district/NRCS staff, and all contact details are dropped at parse.',
};

const MAX_PDF_BYTES = 10_000_000;
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|pending|none|tbd|open|office|district|supervisor|appointed|staff|deceased|resigned|retired)\b/iu;
const BLOCKED_SITE_HOSTS = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'ncagr.gov',
]);
const TERM_RE = /^(\d{2})-(\d{2})$/u;
const ROLE_SET = new Set([
  'chair',
  'chairman',
  'chairperson',
  'chairwoman',
  'vice chair',
  'vice-chair',
  'vice chairman',
  'vice-chairman',
  'secretary',
  'treasurer',
  'secretary-treasurer',
  'secretary/treasurer',
  'sec/treas',
  'sec-treas',
]);
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeDistrictUnitName(raw: string): string | null {
  const cleaned = words(raw).replace(/\s+SWCD$/iu, '');
  if (cleaned === '' || !/^[A-Za-z][A-Za-z0-9 .&'-]{1,80}$/u.test(cleaned)) return null;
  if (/Conservation\s+District$/iu.test(cleaned)) return cleaned;
  return `${cleaned} Soil and Water Conservation District`;
}

function normalizeCounty(raw: string): string | null {
  const cleaned = words(raw).replace(/\s+County$/iu, '');
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

function cleanDistrictWebsite(raw: string): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

function cleanMeetingSchedule(raw: string): string | null {
  const text = words(raw);
  if (text === '' || text.length > 160 || looksPersonal(text)) return null;
  return text;
}

function lineText(items: readonly PdfItem[]): string {
  return words(
    [...items]
      .sort((a, b) => a.x - b.x)
      .map((item) => item.str)
      .join(' '),
  );
}

/**
 * Parses positioned PDF text items from the NCDA&CS Soil & Water Conservation District Directory
 * into `DirectoryRow` entries for sitting elected supervisors.
 */
export function parseNcSwcdPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (pages.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenKeys = new Set<string>();
  let supervisorPages = 0;

  for (const page of pages) {
    const supHeader = page.find((item) => item.str === 'SUPERVISOR INFO');
    if (supHeader === undefined) continue;
    supervisorPages += 1;

    const countyLabel = page.find((item) => item.str === 'SWCD County:');
    if (countyLabel === undefined) continue;

    // District heading appears above `SWCD County:` on the left margin.
    const headingItems = page.filter(
      (item) => item.x < 250 && item.y > countyLabel.y + 6 && item.y < countyLabel.y + 40,
    );
    const unitName = normalizeDistrictUnitName(lineText(headingItems));
    if (unitName === null) continue;

    const countyItems = page.filter(
      (item) => item.x >= 135 && item.x < 430 && Math.abs(item.y - countyLabel.y) <= 5,
    );
    const county = normalizeCounty(lineText(countyItems));

    const websiteLabel = page.find((item) => item.str === 'Website Address:');
    let unitSite: string | null = null;
    if (websiteLabel !== undefined) {
      const siteItems = page.filter(
        (item) => item.x >= 135 && item.x < 440 && Math.abs(item.y - websiteLabel.y) <= 6,
      );
      unitSite = cleanDistrictWebsite(lineText(siteItems));
    }

    const meetingLabel = page.find((item) => item.str === 'Set Meeting Date:');
    let meetingSchedule: string | null = null;
    if (meetingLabel !== undefined) {
      const meetItems = page.filter(
        (item) => item.x >= 550 && item.y <= meetingLabel.y + 5 && item.y >= meetingLabel.y - 26,
      );
      const sorted = [...meetItems].sort((a, b) =>
        Math.abs(b.y - a.y) > 4 ? b.y - a.y : a.x - b.x,
      );
      meetingSchedule = cleanMeetingSchedule(sorted.map((item) => item.str).join(' '));
    }

    // Stop before footer timestamp/page number and any staff section that starts lower on the page.
    const staffHeader = page.find(
      (item) =>
        (item.str === 'DISTRICT STAFF INFO' || item.str === 'NRCS STAFF INFO') &&
        item.y < supHeader.y,
    );
    const minY = Math.max(60, staffHeader !== undefined ? staffHeader.y + 5 : 60);

    // Find every supervisor row anchored by an `Elected` marker in the Elect/Appoint column.
    const electedMarkers = page
      .filter(
        (item) =>
          item.str === 'Elected' &&
          item.x >= 430 &&
          item.x <= 540 &&
          item.y < supHeader.y - 20 &&
          item.y > minY,
      )
      .sort((a, b) => b.y - a.y);

    // Also locate all supervisor row anchors (Elected + Appointed) to bound vertical slices cleanly.
    const allRowYs = page
      .filter(
        (item) =>
          (item.str === 'Elected' || item.str === 'Appointed') &&
          item.x >= 430 &&
          item.x <= 540 &&
          item.y < supHeader.y - 20 &&
          item.y > minY,
      )
      .map((item) => item.y)
      .sort((a, b) => b - a);

    for (const marker of electedMarkers) {
      const ey = marker.y;
      const nextLowerY = allRowYs.find((y) => y < ey - 10) ?? minY;
      const rowBottom = Math.max(minY, Math.max(nextLowerY + 8, ey - 32));

      const firstItems = page.filter(
        (item) => item.x < 140 && item.y <= ey + 8 && item.y >= ey - 8,
      );
      const lastItems = page.filter(
        (item) => item.x < 140 && item.y < ey - 8 && item.y >= rowBottom,
      );
      const firstPart = lineText(firstItems);
      const lastPart = lineText(lastItems);
      if (firstPart === '' || lastPart === '') {
        unread.push(`${unitName} | incomplete_name`);
        continue;
      }

      const rawName = words(`${firstPart} ${lastPart}`);
      if (BLOCKED_NAME.test(rawName)) {
        unread.push(`${unitName} | ${rawName}`);
        continue;
      }
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(`${unitName} | ${rawName}`);
        continue;
      }

      const officeItems = page.filter(
        (item) => item.x >= 140 && item.x < 255 && item.y <= ey + 10 && item.y >= rowBottom,
      );
      const rawOffice = lineText(officeItems);
      const role = ROLE_SET.has(rawOffice.toLowerCase()) ? rawOffice : null;

      const termItems = page.filter(
        (item) => item.x >= 430 && item.x <= 540 && item.y < ey - 5 && item.y >= rowBottom,
      );
      let termStart: string | null = null;
      let termEnd: string | null = null;
      const termMatch = TERM_RE.exec(lineText(termItems));
      if (termMatch?.[1] && termMatch[2]) {
        termStart = `20${termMatch[1]}`;
        termEnd = `20${termMatch[2]}`;
      }

      const dedupeKey = `${unitName.toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const quoteParts = [unitName, 'Elected Supervisor', holder.full];
      if (role !== null) quoteParts.push(role);
      if (termStart !== null && termEnd !== null) quoteParts.push(`${termStart}-${termEnd}`);

      rows.push(
        directoryRow({
          directory: NC_SWCD_SUPERVISORS.key,
          unit: { state: 'NC', name: unitName, kind: 'special_district', county },
          officeTitle: 'Supervisor',
          bodyName: 'Board of Supervisors',
          holder,
          role,
          selection: 'elected',
          termStart,
          termEnd,
          unitSite,
          meetingSchedule,
          sourceUrl: source.sourceUrl,
          quote: quoteParts.join(' | '),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (supervisorPages === 0 || rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the NCDA&CS Soil and Water Conservation District Directory PDF. */
export async function readNcSwcdSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NC_SWCD_SUPERVISORS.key;
  const file = await fetchBody(ctx, NC_SWCD_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'NC',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let pages: PdfItem[][];
  try {
    pages = await pdfItems(file.bytes);
  } catch {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const parsed = parseNcSwcdPages(pages, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
