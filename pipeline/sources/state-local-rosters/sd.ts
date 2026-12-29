// The biennial Blue Book lists serving officers (SDCL 2-7-3). Read only the
// labeled office lines by heading. Street addresses and unnumbered boards share each column.
import { createHash } from 'node:crypto';
import type { RunContext } from '../../lib/runner.ts';
import {
  acceptEdition,
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SD_MANUAL: DirectorySource = {
  key: 'sd-sos-county-officials',
  state: 'SD',
  name: '2025 South Dakota Legislative Manual, County Officials',
  publisher: 'South Dakota Secretary of State',
  url: 'https://sdsos.gov/general-information/assets/bluebook-docs/2025BlueBook.pdf',
  hosts: ['sdsos.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'no_terms_found',
    url: 'https://sdsos.gov/general-information/blue-book-legislative-manual.aspx',
    sentence: null,
    readOn: '2026-12-17',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'County officer roster for the biennial manual, read by County Officials headings rather than fixed page numbers.',
};

const EDITION = '03308809051609f272a11a56f30a193278f18eb03663e4ee7e0a26f3532c881d';
export const SD_MANUAL_BASELINE_YEAR = 2025;
export const SD_MANUAL_BASELINE_DATE = '2025-12-02';

// Statutory four-year cycles and term starts matching data/templates/sd/counties.yaml (SDCL 7-7-1, 7-7-1.1, 7-8-1):
// - Sheriff and Register of Deeds (2022/2026 cycle): terms start first Monday in January (through 2027-01-03).
// - County Commissioners (staggered 2022/2026 and 2024/2028 cycles): terms start first Tuesday in
//   January (2022/2026 seats run through Monday 2027-01-04; certified 2026 winners beat the book).
// - Auditor (2022/2026 cycle): term starts first Monday in March (through 2027-02-28).
// - Treasurer, State's Attorney, and Coroner (2024/2028 cycle): serve through 2028-12-31.
export const SD_MANUAL_AS_OF = '2025-12-02';
export const SD_COMMISSIONER_STOP = '2027-01-04';
export const SD_MANUAL_MAX_STOP = '2028-12-31';

export function southDakotaRoleStop(role?: string): string {
  if (role === 'Commissioner' || role === 'Commissioners') return SD_COMMISSIONER_STOP;
  if (role === 'Auditor') return '2027-02-28';
  if (
    role === 'Treasurer' ||
    role === 'States Attorney' ||
    role === "State's Attorney" ||
    role === 'Coroner'
  )
    return '2028-12-31';
  return '2027-01-03';
}

export function inSouthDakotaManualPeriod(day: string, role?: string): boolean {
  if (day < SD_MANUAL_BASELINE_DATE) return false;
  return day <= (role === undefined ? SD_MANUAL_MAX_STOP : southDakotaRoleStop(role));
}

/** Active term window plus the 60-day post-term-end hold window for saved or re-read rows. */
export function inSouthDakotaManualHoldPeriod(day: string, role?: string, holdDays = 60): boolean {
  if (inSouthDakotaManualPeriod(day, role)) return true;
  if (day < SD_MANUAL_BASELINE_DATE) return false;
  const stop = role === undefined ? SD_MANUAL_MAX_STOP : southDakotaRoleStop(role);
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${stop}T00:00:00.000Z`)) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}

const titles = new Map([
  ['Auditor', 'Auditor'],
  ['Treasurer', 'Treasurer'],
  ['Register of Deeds', 'Register of Deeds'],
  ['States Attorney', "State's Attorney"],
  ['Sheriff', 'Sheriff'],
  ['Coroner', 'Coroner'],
]);

// Hold disagreements with the state auditor directory, the state's attorneys
// association directory and more recent county records for the 2025 edition only.
const held = new Map([
  [
    'Auditor',
    new Set([
      'Brule',
      'Clay',
      'Day',
      'Douglas',
      'Hutchinson',
      'Kingsbury',
      'Lyman',
      'Meade',
      'Pennington',
      'Potter',
      'Stanley',
      'Ziebach',
    ]),
  ],
  [
    'States Attorney',
    new Set(['Bon Homme', 'Butte', 'Codington', 'Deuel', 'Douglas', 'Potter', 'Walworth']),
  ],
  ['Register of Deeds', new Set(['Clay'])],
  ['Sheriff', new Set(['Grant', 'Kingsbury', 'Mellette', 'Minnehaha', 'Moody'])],
]);

export function southDakotaOfficeTitle(
  county: string,
  role: string,
  opts?: { readonly lapseHeld?: boolean } | string | null,
): string | null {
  if (!county.endsWith(' County')) return null;
  if (role === 'Commissioner' || role === 'Commissioners') {
    return county + ' Board of Commissioners';
  }
  if (county === 'Todd County' || county === 'Oglala Lakota County') return null;
  const title = titles.get(role);
  if (!title) return null;
  const lapseHeld = typeof opts === 'object' && opts !== null && opts.lapseHeld === true;
  if (!lapseHeld && held.get(role)?.has(county.slice(0, -7))) return null;
  return county + ' ' + title;
}

const UNSAFE_NAME_WORD =
  /\b(?:vacant|vacancy|acting|interim|appointed|office|county|court|street|road|box|p\.?\s*o\.?\s*box|building|department|contract|and)\b/iu;
const UNSAFE_NAME_PUNCT = /,(?! (?:Jr\.|Sr\.|II|III|IV)$)|[@;:]/u;

/**
 * Splits a comma-separated South Dakota Blue Book commissioner list into individual names.
 * Keeps trailing generational suffixes (`Name, Jr.`) attached to their holder while still
 * splitting when a following commissioner's given name starts with `Jr.` (e.g. `Jr. Sample`).
 */
export function splitSouthDakotaCommissionerNames(raw: string): string[] {
  const cleaned = raw.replace(/^:\s*/u, '').replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return [];
  return cleaned
    .split(/,(?!\s*(?:Jr\.?|Sr\.?|II|III|IV)(?:\s*,|\s*$))/iu)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function isSafeBlueBookName(raw: string): ReturnType<typeof holderName> {
  const holder = holderName(raw);
  if (!holder || holder.full !== raw || UNSAFE_NAME_WORD.test(raw) || UNSAFE_NAME_PUNCT.test(raw)) {
    return null;
  }
  return holder;
}

/** Extracts the printed Blue Book / Legislative Manual edition year when present in the PDF text. */
export function extractSouthDakotaEditionYear(
  pages: readonly (readonly PdfItem[])[],
): number | null {
  for (const page of pages) {
    for (const item of page) {
      const m =
        /\b(20\d{2})(?:\s*[-–]\s*20\d{2})?\s+(?:South Dakota\s+)?(?:Legislative Manual|Blue Book)\b/iu.exec(
          item.str,
        ) ??
        /\b(?:South Dakota\s+)?(?:Legislative Manual|Blue Book)\s+(20\d{2})\b/iu.exec(item.str);
      if (m?.[1]) {
        const year = Number(m[1]);
        if (Number.isSafeInteger(year)) return year;
      }
    }
  }
  return null;
}

function column(page: readonly PdfItem[], left: number): PdfItem[] {
  return page
    .filter((t) => t.x >= left && t.x < left + 180 && t.y < 580 && t.y > 40)
    .sort((a, b) => b.y - a.y || a.x - b.x);
}

function pageHasCountyOfficialsContent(page: readonly PdfItem[]): boolean {
  return (
    page.some((t) => /^[A-Z][A-Za-z ]+ County$/u.test(t.str)) ||
    page.some((t) => t.str.endsWith(':') && titles.has(t.str.slice(0, -1)))
  );
}

export function readSouthDakotaPages(
  pages: readonly (readonly PdfItem[])[],
  today: string,
): DirectoryRead {
  const { key: directory, url } = SD_MANUAL;
  const invalid = { kind: 'format', directory, url } as const;
  if (!inSouthDakotaManualPeriod(today)) return invalid;

  const editionYear = extractSouthDakotaEditionYear(pages);
  const editionDate =
    editionYear === null
      ? null
      : editionYear === SD_MANUAL_BASELINE_YEAR
        ? SD_MANUAL_BASELINE_DATE
        : `${String(editionYear)}-01-01`;
  if (editionDate !== null) {
    const dateCheck = acceptEdition({
      today,
      editionDate,
      minEditionDate: SD_MANUAL_BASELINE_DATE,
      requireEditionDate: true,
    });
    if (!dateCheck.ok) return invalid;
  }

  // Locate the County Officials section by its heading and content rather than fixed page numbers.
  const start = pages.findIndex(
    (p) =>
      p.some((t) => t.str === 'County Officials') &&
      p.some((t) => /^[A-Z][A-Za-z ]+ County$/u.test(t.str)) &&
      p.some((t) => t.str.endsWith(':') && titles.has(t.str.slice(0, -1))),
  );
  if (start < 0) return invalid;

  const counties = new Map<string, Map<string, DirectoryRow>>();
  const countyCommissioners = new Map<string, DirectoryRow[]>();
  let unread = 0;
  for (let n = start; n < pages.length && n <= start + 14; n++) {
    const page = pages[n] ?? [];
    if (n > start && !pageHasCountyOfficialsContent(page)) break;
    for (const left of [36, 234]) {
      const items = column(page, left);
      let county: string | null = null;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (!item) continue;
        if (item.x > left + 25 && /^[A-Z][A-Za-z ]+ County$/u.test(item.str)) {
          county = item.str;
          if (counties.has(county)) return invalid;
          counties.set(county, new Map());
          continue;
        }
        if (item.x === left && /^Commissioners?:?$/u.test(item.str)) {
          if (!county || countyCommissioners.has(county)) return invalid;
          const parts: string[] = [];
          let j = i + 1;
          for (; j < items.length; j++) {
            const next = items[j];
            if (!next) continue;
            if (next.x > left + 25 && /^[A-Z][A-Za-z ]+ County$/u.test(next.str)) break;
            if (
              next.y < item.y &&
              next.x === left &&
              (next.str.endsWith(':') || /^Commissioners?:?$/u.test(next.str))
            ) {
              break;
            }
            parts.push(next.str);
          }
          i = j - 1;
          const joined = parts.join(' ').replace(/^:\s*/u, '').replace(/\s+/gu, ' ').trim();
          const names = splitSouthDakotaCommissionerNames(joined);
          if (names.length === 0) return invalid;
          const seen = new Set<string>();
          const boardRows: DirectoryRow[] = [];
          for (const rawName of names) {
            const holder = isSafeBlueBookName(rawName);
            if (!holder || seen.has(holder.full)) return invalid;
            seen.add(holder.full);
            boardRows.push(
              directoryRow({
                directory,
                unit: { state: 'SD', kind: 'county', name: county, county: null },
                officeTitle: 'Commissioner',
                holder,
                sourceUrl: url + '#page=' + String(n + 1),
                quote: 'Commissioners: ' + joined,
                readOn: today,
                asOf: SD_MANUAL_AS_OF,
              }),
            );
          }
          countyCommissioners.set(county, boardRows);
          continue;
        }
        if (item.x !== left || !item.str.endsWith(':')) continue;
        const officeTitle = item.str.slice(0, -1);
        if (!titles.has(officeTitle)) continue;
        if (!county) return invalid;
        const offices = counties.get(county);
        if (!offices || offices.has(officeTitle)) return invalid;
        const values = items.filter((t) => t.y === item.y && t.x > left);
        const raw = values[0]?.str ?? '';
        const holder = values.length === 1 ? isSafeBlueBookName(raw) : null;
        if (!holder) {
          unread++;
          continue;
        }
        offices.set(
          officeTitle,
          directoryRow({
            directory,
            unit: { state: 'SD', kind: 'county', name: county, county: null },
            officeTitle,
            holder,
            sourceUrl: url + '#page=' + String(n + 1),
            quote: item.str + ' ' + raw,
            readOn: today,
            asOf: SD_MANUAL_AS_OF,
          }),
        );
      }
    }
  }
  const lapseHeld = editionYear !== null && editionYear > SD_MANUAL_BASELINE_YEAR;
  const accepted: DirectoryRow[] = [];
  for (const [county, offices] of counties) {
    if (!offices.size) return invalid;
    // A repeated name can indicate a combined office. A spelling error in
    // Moody's coroner label also prevents a reliable separation of these roles.
    const rows = [...offices.values()];
    for (const [role, row] of offices) {
      if (
        !inSouthDakotaManualHoldPeriod(today, role) ||
        !southDakotaOfficeTitle(county, role, { lapseHeld }) ||
        rows.some((other) => other !== row && other.holder?.full === row.holder?.full)
      ) {
        unread++;
        continue;
      }
      accepted.push(row);
    }
    const commissioners = countyCommissioners.get(county) ?? [];
    for (const row of commissioners) {
      if (
        !inSouthDakotaManualHoldPeriod(today, 'Commissioner') ||
        !southDakotaOfficeTitle(county, 'Commissioner')
      ) {
        unread++;
        continue;
      }
      accepted.push(row);
    }
  }
  const { rows, droppedContact } = cleanRows(accepted);
  const check = acceptEdition({
    today,
    editionDate,
    minEditionDate: SD_MANUAL_BASELINE_DATE,
    rows,
    minRowCount: 1,
    units: [...counties.keys()],
    expectedUnitCount: 66,
    requiredUnits: ['Aurora County', 'Ziebach County'],
    knownOfficeTitles: new Set([...titles.keys(), 'Commissioner']),
  });
  if (!check.ok) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readSouthDakotaManual(
  ctx: RunContext,
  parsePdf: (bytes: Uint8Array) => Promise<PdfItem[][]> = pdfItems,
): Promise<DirectoryRead> {
  const { key: directory, url } = SD_MANUAL;
  if (!inSouthDakotaManualPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const body = await fetchBody(ctx, url, { class: 'adapter', state: 'SD', maxBytes: 16_000_000 });
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== url) return { kind: 'format', directory, url };
  const digest = createHash('sha256').update(body.bytes).digest('hex');
  if (digest !== EDITION) {
    ctx.log.info('local.sd_manual_edition_changed', { directory, digest });
  }
  let pages: PdfItem[][];
  try {
    pages = await parsePdf(body.bytes);
  } catch {
    return { kind: 'format', directory, url };
  }
  return readSouthDakotaPages(pages, ctx.today);
}
