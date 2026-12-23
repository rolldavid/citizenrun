// South Dakota sitting elected Conservation District Supervisors from the South Dakota Department
// of Agriculture and Natural Resources (DANR) Conservation District Directory PDF
// (`apps.sd.gov/ag60consdistdir/Print.ashx?type=Directory`).
//
// Under SDCL § 38-8-39, each South Dakota conservation district is governed by a five-member
// elected Board of Supervisors. The DANR alphabetical directory prints only Name, Title, and
// District (zero contact columns). Appointed Advisors, USDA District Conservationists (`DC`), and
// district `Employee` rows are strictly excluded so only elected Supervisors (`Chairman`,
// `Vice Chairman`, `Supervisor`, `Treasurer`, `Secretary`) are emitted.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['sd-danr-conservation'] as const;

export const SD_DANR_CONSERVATION_URL =
  'https://apps.sd.gov/ag60consdistdir/Print.ashx?type=Directory';

export const SD_DANR_CONSERVATION: DirectorySource = {
  key: 'sd-danr-conservation',
  state: 'SD',
  name: 'South Dakota DANR Conservation District Supervisors Directory',
  publisher: 'South Dakota Department of Agriculture and Natural Resources',
  url: SD_DANR_CONSERVATION_URL,
  hosts: ['apps.sd.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://danr.sd.gov/ContactUs/default.aspx',
    sentence:
      'Official public South Dakota DANR conservation district supervisor directory published with no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'asOf'],
  notes:
    'Single-request PDF alphabetical listing of South Dakota Conservation District officials (Name, Title, District only; zero contact columns). Emits only elected Board of Supervisors members (SDCL § 38-8-39) and excludes Employees, District Conservationists (DC), and Advisors.',
};

const PDF_MAX_BYTES = 10_000_000;
const SAME_LINE = 3;
const NAME_COL_MAX_X = 220;
const TITLE_COL_MAX_X = 340;

const ELECTED_TITLES: ReadonlySet<string> = new Set([
  'Chairman',
  'Vice Chairman',
  'Vice-Chairman',
  'Chair',
  'Vice Chair',
  'Chairperson',
  'Vice Chairperson',
  'Supervisor',
  'Secretary',
  'Treasurer',
  'Secretary/Treasurer',
  'Secretary-Treasurer',
]);

const EXCLUDED_TITLES: ReadonlySet<string> = new Set([
  'Advisor',
  'DC',
  'Employee',
  'Manager',
  'District Manager',
  'Technician',
  'Clerk',
  'Staff',
]);

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|supervisor|district|office|commissioner)\b/iu;

const PRINTED_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;
const COUNTY_DISTRICT =
  /^([A-Za-z][A-Za-z .'-]+?)\s+County\s+(?:Soil\s+)?Conservation\s+District$/iu;
const IsoDateSchema = z.iso.date();

function linesOf(items: readonly PdfItem[]): PdfItem[][] {
  const lines: PdfItem[][] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find((l) => Math.abs((l[0]?.y ?? 0) - item.y) <= SAME_LINE);
    if (line === undefined) lines.push([item]);
    else line.push(item);
  }
  return lines.map((line) => line.sort((a, b) => a.x - b.x));
}

function parsePrintedDate(raw: string): string | null {
  const match = PRINTED_DATE.exec(words(raw));
  if (match === null) return null;
  const [, m = '', d = '', y = ''] = match;
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** Converts `Last, First [Middle]` (preserving generational suffixes) into `First [Middle] Last`. */
export function flipLastFirstName(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || !cleaned.includes(',')) return null;
  const parts = cleaned.split(',').map((p) => words(p));
  if (parts.length === 2) {
    const [last = '', first = ''] = parts;
    if (last === '' || first === '') return null;
    const suffixMatch = /\s+(Jr\.?|Sr\.?|II|III|IV|V)$/iu.exec(last);
    if (suffixMatch !== null) {
      const baseLast = words(last.slice(0, suffixMatch.index));
      const suffix = suffixMatch[1] ?? '';
      return words(`${first} ${baseLast}, ${suffix}`);
    }
    return words(`${first} ${last}`);
  }
  if (parts.length === 3) {
    const [last = '', second = '', third = ''] = parts;
    if (/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(second) && last !== '' && third !== '') {
      return words(`${third} ${last}, ${second}`);
    }
    if (/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(third) && last !== '' && second !== '') {
      return words(`${second} ${last}, ${third}`);
    }
  }
  return null;
}

function countyOfDistrict(district: string): string | null {
  const match = COUNTY_DISTRICT.exec(district);
  return match === null ? null : `${words(match[1] ?? '')} County`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the South Dakota DANR `Print.ashx?type=Directory` PDF pages into sitting elected
 * Conservation District Supervisor `DirectoryRow` entries.
 */
export function parseSdConservationPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  let sawHeader = false;
  let asOf: string | null = null;
  for (const page of pages) {
    for (const line of linesOf(page)) {
      const texts = line.map((i) => words(i.str)).filter((s) => s !== '');
      if (texts[0] === 'Name' && texts[1] === 'Title' && texts[2] === 'District') {
        sawHeader = true;
      }
      if (texts[0] === 'Printed:' && texts[1] !== undefined) {
        asOf = parsePrintedDate(texts[1]) ?? asOf;
      }
    }
  }
  if (!sawHeader) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let lastRawName = '';

  for (const page of pages) {
    for (const line of linesOf(page)) {
      const namePart = words(
        line
          .filter((i) => i.x < NAME_COL_MAX_X)
          .map((i) => i.str)
          .join(' '),
      );
      const titlePart = words(
        line
          .filter((i) => i.x >= NAME_COL_MAX_X && i.x < TITLE_COL_MAX_X)
          .map((i) => i.str)
          .join(' '),
      );
      const districtPart = words(
        line
          .filter((i) => i.x >= TITLE_COL_MAX_X)
          .map((i) => i.str)
          .join(' '),
      );

      if (
        namePart === 'Alphabetical Listing' ||
        (namePart === 'Name' && titlePart === 'Title' && districtPart === 'District') ||
        namePart.startsWith('Printed:') ||
        (titlePart === '' && districtPart === '')
      ) {
        continue;
      }

      if (namePart !== '') lastRawName = namePart;
      if (titlePart === '' || districtPart === '') continue;

      if (EXCLUDED_TITLES.has(titlePart)) continue;
      if (!ELECTED_TITLES.has(titlePart)) {
        unread.push(`${lastRawName} | ${titlePart} | ${districtPart}`);
        continue;
      }

      if (!/Conservation\s+District$/iu.test(districtPart)) {
        unread.push(`${lastRawName} | ${titlePart} | ${districtPart}`);
        continue;
      }

      const flipped = flipLastFirstName(lastRawName);
      if (flipped === null || BLOCKED_NAME.test(flipped)) {
        unread.push(`${lastRawName} | ${titlePart} | ${districtPart}`);
        continue;
      }

      const holder = holderName(flipped);
      if (holder === null || holder.first === null || holder.last === null) {
        unread.push(`${lastRawName} | ${titlePart} | ${districtPart}`);
        continue;
      }
      if (hasUnsafeComma(holder.full, holder)) {
        unread.push(`${lastRawName} | ${titlePart} | ${districtPart}`);
        continue;
      }

      const dedupKey = `${districtPart.toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      rows.push(
        directoryRow({
          directory: SD_DANR_CONSERVATION.key,
          unit: {
            state: 'SD',
            name: districtPart,
            kind: 'special_district',
            county: countyOfDistrict(districtPart),
          },
          officeTitle: 'Supervisor',
          bodyName: 'Board of Supervisors',
          holder,
          role: titlePart === 'Supervisor' ? null : titlePart,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(`${lastRawName} | ${titlePart} | ${districtPart}`),
          readOn: source.readOn,
          asOf,
        }),
      );
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  return { rows, unread };
}

/** Reads the South Dakota DANR Conservation District Supervisors PDF through the fetcher. */
export async function readSdConservation(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const directory = SD_DANR_CONSERVATION.key;
  const file = await fetchBody(ctx, SD_DANR_CONSERVATION_URL, {
    class: 'adapter',
    maxBytes: PDF_MAX_BYTES,
    state: 'SD',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(file.bytes);
  } catch {
    return { kind: 'fetch_error', directory, url: SD_DANR_CONSERVATION_URL };
  }

  const parsed = parseSdConservationPages(pages, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
