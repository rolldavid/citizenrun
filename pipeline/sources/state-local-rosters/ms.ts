// State & County Directory 2026, p. 45–127 (PDF pages 49–131). The county
// heading, role column, indented district and name column are sufficient.
// The mailing and telephone columns never enter a directory row or a quote.
import { nameKey } from '@citizenrun/shared';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type HolderName,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

export const MS_DIRECTORY: DirectorySource = {
  key: 'ms-sos-county-officials',
  state: 'MS',
  name: '2026 Mississippi State and County Directory, County Elected Officials',
  publisher: 'Mississippi Secretary of State',
  url: 'https://www.sos.ms.gov/sites/default/files/publications/State%20%26%20County%20Officials_2026.pdf',
  hosts: ['www.sos.ms.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.ms.gov/disclaimer',
    sentence: 'Users agree to use the SOS website solely for lawful purposes.',
    readOn: '2026-12-20',
  },
  fields: ['officeTitle', 'holder', 'seat', 'asOf'],
  notes:
    'Dated county register. Validate the 2026 edition structure and publication date. Drop contacts, combined assessor/collector offices, incomplete boards, held seats and justice court counts above the statutory population cap.',
};
export const MS_AS_OF = '2026-04-29';
// County officers serve four-year terms next elected in November 2027, starting
// the first Monday of January 2028 (2028-01-03; Miss. Code Ann. § 23-15-193(1),
// Miss. Const. art. 5, §§ 135, 136). Election commissioners are staggered across
// the 2023/2027 (Districts 2 and 4) and 2024/2028 (Districts 1, 3 and 5) cycles
// (Miss. Code Ann. § 23-15-213(1)–(2)), so no office in this directory turns
// over before January 3, 2028.
export function msCurrent(day: string) {
  return day >= MS_AS_OF && day <= '2028-01-02';
}

/**
 * Statutory maximum number of Mississippi justice court judges by county population
 * (Miss. Code Ann. § 9-11-2). Used only as an upper-bound plausibility check to hold
 * over-cap counts for review, never to infer or write an office's seat count.
 */
export function msJusticeCourtMaxByPopulation(population: number): number {
  if (population <= 35_000) return 2;
  if (population <= 70_000) return 3;
  if (population <= 150_000) return 4;
  return 5;
}

/**
 * True when a Mississippi county's justice court judge count exceeds the statutory
 * population-tier ceiling in Miss. Code Ann. § 9-11-2.
 */
export function msJusticeCourtExceedsPopulationCap(
  count: number,
  population: number | null,
): boolean {
  return population !== null && population > 0 && count > msJusticeCourtMaxByPopulation(population);
}

const roles = new Map([
  ['Chancery Clerk', 'county-row-other'],
  ['Circuit Clerk', 'county-row-other'],
  ['Coroner', 'county-row-other'],
  ['County Surveyor', 'county-row-other'],
  ['Sheriff', 'sheriff'],
  ['Tax Assessor', 'county-assessor'],
  ['Tax Collector', 'county-treasurer'],
]);

const DISTRICT_SEAT_LABEL =
  /^(?:(?:District|Post|Place) [1-5]|(?:Northern|Southern|Eastern|Western|Central|Northeast|Northwest|Southeast|Southwest)(?: District)?)$/u;

export function msOffice(title: string, seat: string | null) {
  if (seat === null) {
    const type = roles.get(title);
    if (!type) return null;
    const suffix = title === 'County Surveyor' ? 'Surveyor' : title;
    return {
      suffix,
      type,
      template: suffix.toLowerCase().replaceAll(' ', '-'),
      district: null,
      multiSeat: false,
    };
  }
  if (title === 'Constables') {
    if (!DISTRICT_SEAT_LABEL.test(seat)) return null;
    return {
      suffix: 'Constable',
      type: 'county-row-other',
      template: 'constables',
      district: null,
      multiSeat: true,
    };
  }
  if (title === 'Justice Court Judges') {
    if (!DISTRICT_SEAT_LABEL.test(seat)) return null;
    return {
      suffix: 'Justice Court Judge',
      type: 'justice-of-the-peace',
      template: 'justice-court-judge',
      district: null,
      multiSeat: true,
    };
  }
  const digit = /^District ([1-5])$/u.exec(seat)?.[1];
  if (!digit) return null;
  if (title === 'Supervisors')
    return {
      suffix: 'Board of Supervisors, ' + seat,
      type: 'county-commission',
      template: 'board-of-supervisors',
      district: digit,
      multiSeat: false,
    };
  if (title === 'Election Commissioners')
    return {
      suffix: 'Election Commissioner, ' + seat,
      type: 'county-clerk',
      template: 'election-commissioner-district-' + digit,
      district: null,
      multiSeat: false,
    };
  return null;
}

// Hold groups with unresolved first/last-name conflicts from comparison against
// association lists, plus post-publication election notices.
// Rankin County Supervisors were settled after confirming the Dec 2025 District 2
// special election winner took office Jan 5, 2026 (matching the April 2026 register).
// Warren County Election Commissioners Districts 2–5 match the county page; only
// District 1 is held for its November 2026 special election.
// Noxubee County Southern District Constable is held for its November 2026 special election.
const held = new Map([
  [
    'Supervisors',
    new Set([
      'ADAMS COUNTY',
      'LEE COUNTY',
      'FORREST COUNTY',
      'HINDS COUNTY',
      'JACKSON COUNTY',
      'LAFAYETTE COUNTY',
    ]),
  ],
  ['Chancery Clerk', new Set(['JACKSON COUNTY', 'LAFAYETTE COUNTY'])],
  ['Sheriff', new Set(['LAFAYETTE COUNTY'])],
  ['Circuit Clerk', new Set(['LINCOLN COUNTY'])],
  ['Election Commissioners', new Set(['SUNFLOWER COUNTY'])],
]);

const heldSeats = new Map([
  ['WARREN COUNTY|Election Commissioners', new Set(['District 1'])],
  ['NOXUBEE COUNTY|Constables', new Set(['Southern District'])],
]);

export function msHeld(county: string, title: string, seat: string | null = null) {
  if (held.get(title)?.has(county) === true) return true;
  if (seat !== null && heldSeats.get(county + '|' + title)?.has(seat) === true) return true;
  return false;
}

export function msHeldSeatCount(county: string, title: string): number {
  return heldSeats.get(county + '|' + title)?.size ?? 0;
}

export function msName(value: string) {
  if (value.includes(',') && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(value)) return null;

  if (
    /\b(?:vacancy|vacant|office|county|city|court|interim|acting|appointed|unknown|pending|deceased|former|retired|none|unfilled|tbd|resigned|elect|district|collector|sheriff|assessor|clerk|deputy|supervisor)\b/iu.test(
      value,
    )
  )
    return null;
  const h = holderName(value);
  return h?.first && h.last && h.full === value ? h : null;
}

export function msQuote(county: string, title: string, seat: string | null, name: string) {
  return [county, title, seat, name].filter((v) => v !== null).join(' … ');
}

type Page = readonly PdfItem[];
export type CountySheet = { readonly page: Page; readonly number: number };

function joinHorizontal(items: readonly PdfItem[]): string | null {
  if (items.length === 0) return null;
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const first = sorted[0];
  if (!first) return null;
  let text = first.str;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (!prev || !curr) return null;
    const gap = curr.x - (prev.x + prev.width);
    if (gap < -1 || gap > 6) return null;
    text += gap <= 1 ? curr.str : ' ' + curr.str;
  }
  return text.trim();
}

function cell(page: Page, y: number): HolderName | null {
  const values = page
    .filter((i) => Math.abs(i.y - y) <= 1 && i.x >= 113 && i.x < 185 && !i.str.startsWith('.'))
    .sort((a, b) => a.x - b.x);
  const first = values[0];
  if (!first || first.x < 117 || first.x > 143) return null;
  const text = values.length === 1 ? first.str : joinHorizontal(values);
  return text === null ? null : msName(text);
}

function seatLabelAt(page: Page, y: number): string | null {
  const parts = page
    .filter((i) => Math.abs(i.y - y) <= 1 && i.x >= 46 && i.x < 113 && !i.str.startsWith('.'))
    .sort((a, b) => a.x - b.x);
  if (parts.length === 0) return null;
  const pieces = parts.map((p) => p.str.replace(/\.+$/u, '').trim()).filter((s) => s !== '');
  return pieces.length === 0 ? null : pieces.join(' ');
}

function countyPopulation(sheets: readonly CountySheet[]): number | null {
  for (const { page } of sheets) {
    const headerItems = page
      .filter((i) => i.y >= 565 && i.y <= 590)
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const joined = headerItems.map((i) => i.str).join(' ');
    const match = /Population:?\s*([\d,]+)/u.exec(joined);
    if (match?.[1]) {
      const value = Number(match[1].replaceAll(',', ''));
      if (Number.isFinite(value) && value > 0) return value;
    }
  }
  return null;
}

const JUDICIAL_PAIR = new Set(['First Judicial', 'Second Judicial']);

type LabelEntry = {
  readonly title: string;
  readonly page: Page;
  readonly number: number;
  readonly y: number;
  readonly bottomY: number;
};

function indentedLines(entry: LabelEntry): { readonly seat: string; readonly y: number }[] {
  const anchors = entry.page
    .filter(
      (i) =>
        i.y < entry.y && i.y > entry.bottomY && Math.abs(i.x - 48) <= 2 && !i.str.startsWith('.'),
    )
    .sort((a, b) => b.y - a.y);
  const out: { readonly seat: string; readonly y: number }[] = [];
  for (const anchor of anchors) {
    const seat = seatLabelAt(entry.page, anchor.y);
    if (seat !== null) out.push({ seat, y: anchor.y });
  }
  return out;
}

function resolveSingleHolder(entry: LabelEntry): HolderName | null {
  const direct = cell(entry.page, entry.y);
  if (direct !== null) return direct;
  const sub = indentedLines(entry);
  if (sub.length === 1 && sub[0]?.seat === 'First and Second Judicial') {
    return cell(entry.page, sub[0].y);
  }
  if (sub.length === 2 && sub.every((line) => JUDICIAL_PAIR.has(line.seat))) {
    const first = sub[0] ? cell(entry.page, sub[0].y) : null;
    const second = sub[1] ? cell(entry.page, sub[1].y) : null;
    if (!first || !second) return null;
    const k1 = nameKey(first.first, first.last);
    const k2 = nameKey(second.first, second.last);
    return k1 && k1 === k2 ? first : null;
  }
  return null;
}

export function msCountyPages(
  sheets: readonly CountySheet[],
  county: string,
  day: string,
): DirectoryRow[] {
  const records: DirectoryRow[] = [];
  const allLabels: LabelEntry[] = [];
  for (const { page, number } of sheets) {
    const isContinued = page.some((i) => i.y >= 585 && i.str.includes('(CONTINUED)'));
    const maxY = isContinued ? 585 : 573;
    const sheetLabels = page
      .filter((i) => i.y < maxY && i.y > 20 && Math.abs(i.x - 36) <= 2 && !i.str.startsWith('.'))
      .sort((a, b) => b.y - a.y);
    for (let i = 0; i < sheetLabels.length; i++) {
      const label = sheetLabels[i];
      if (!label) continue;
      const next = sheetLabels[i + 1];
      allLabels.push({
        title: label.str,
        page,
        number,
        y: label.y,
        bottomY: next ? next.y : 20,
      });
    }
  }

  const labelCounts = new Map<string, number>();
  for (const l of allLabels) labelCounts.set(l.title, (labelCounts.get(l.title) ?? 0) + 1);

  const population = countyPopulation(sheets);
  const keys = new Map<string, number>();

  const pushHolder = (
    title: string,
    seat: string | null,
    holder: HolderName,
    pageNumber: number,
  ) => {
    const key = nameKey(holder.first, holder.last);
    if (!key) return;
    keys.set(key, (keys.get(key) ?? 0) + 1);
    if (!msOffice(title, seat) || msHeld(county, title, seat)) return;
    records.push(
      directoryRow({
        directory: MS_DIRECTORY.key,
        unit: { name: county, kind: 'county', state: 'MS', county: null },
        officeTitle: title,
        seat,
        holder,
        sourceUrl: MS_DIRECTORY.url + '#page=' + String(pageNumber),
        quote: msQuote(county, title, seat, holder.full),
        asOf: MS_AS_OF,
        readOn: day,
      }),
    );
  };

  // Resolve Tax Assessor and Tax Collector together so combined assessor/collector
  // offices (same person on both lines) are dropped cleanly, while separate collectors
  // emit both Tax Assessor and Tax Collector.
  const assessorLabels = allLabels.filter((l) => l.title === 'Tax Assessor');
  const collectorLabels = allLabels.filter((l) => l.title === 'Tax Collector');
  const assessorHolder =
    assessorLabels.length === 1 && assessorLabels[0]
      ? resolveSingleHolder(assessorLabels[0])
      : null;
  const collectorHolder =
    collectorLabels.length === 1 && collectorLabels[0]
      ? resolveSingleHolder(collectorLabels[0])
      : null;

  for (const entry of allLabels) {
    const { title } = entry;
    if ((labelCounts.get(title) ?? 0) !== 1) continue;
    if (title === 'Tax Assessor') {
      if (!assessorHolder || !collectorHolder) continue;
      pushHolder(title, null, assessorHolder, entry.number);
    } else if (title === 'Tax Collector') {
      if (!assessorHolder || !collectorHolder) continue;
      pushHolder(title, null, collectorHolder, entry.number);
    } else if (roles.has(title)) {
      const holder = resolveSingleHolder(entry);
      if (holder) pushHolder(title, null, holder, entry.number);
    } else if (title === 'Supervisors' || title === 'Election Commissioners') {
      const lines = indentedLines(entry);
      if (lines.length !== 5 || !lines.every((d, i) => d.seat === 'District ' + String(i + 1)))
        continue;
      for (const line of lines) {
        const holder = cell(entry.page, line.y);
        if (holder) pushHolder(title, line.seat, holder, entry.number);
      }
    } else if (title === 'Constables' || title === 'Justice Court Judges') {
      const lines = indentedLines(entry);
      if (lines.length < 2 || lines.length > 5) continue;
      const seats = lines.map((l) => l.seat);
      if (new Set(seats).size !== lines.length || !seats.every((s) => DISTRICT_SEAT_LABEL.test(s)))
        continue;
      if (
        title === 'Justice Court Judges' &&
        msJusticeCourtExceedsPopulationCap(lines.length, population)
      ) {
        continue;
      }
      for (const line of lines) {
        const holder = cell(entry.page, line.y);
        if (holder) pushHolder(title, line.seat, holder, entry.number);
      }
    }
  }

  const unique = records.filter(
    (r) => keys.get(nameKey(r.holder?.first ?? null, r.holder?.last ?? null) ?? '') === 1,
  );
  return unique.filter((r) => {
    if (!r.seat) return true;
    if (r.officeTitle === 'Supervisors' || r.officeTitle === 'Election Commissioners') {
      const expected = 5 - msHeldSeatCount(county, r.officeTitle);
      return unique.filter((v) => v.officeTitle === r.officeTitle).length === expected;
    }
    return true;
  });
}

export function msCounty(page: Page, county: string, number: number, day: string) {
  return msCountyPages([{ page, number }], county, day);
}

const EDITION_DATE_2026 =
  /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+2026\b/u;

export function readMississippiPages(pages: readonly Page[], day: string): DirectoryRead {
  const { key: directory, url } = MS_DIRECTORY;
  const invalid = { kind: 'format', directory, url } as const;
  if (
    !msCurrent(day) ||
    pages.length !== 136 ||
    !pages.slice(0, 10).some((p) => p.some((i) => EDITION_DATE_2026.test(i.str)))
  )
    return invalid;
  const counties = new Set<string>();
  const accepted: DirectoryRow[] = [];
  for (let index = 48; index < 131; index++) {
    const page = pages[index];
    const headers = page?.filter((i) => i.y > 590 && /^[A-Z ]+ COUNTY$/u.test(i.str));
    const county = headers?.[0]?.str;
    if (!page || !county || headers.length !== 1) return invalid;
    // Harrison spans two consecutive sheets (pages 72 and 73); join them before parsing.
    if (index === 71) {
      const nextPage = pages[72];
      const nextHeaders = nextPage?.filter((i) => i.y > 590 && /^[A-Z ]+ COUNTY$/u.test(i.str));
      if (
        county !== 'HARRISON COUNTY' ||
        !nextPage ||
        nextHeaders?.length !== 1 ||
        nextHeaders[0]?.str !== 'HARRISON COUNTY'
      )
        return invalid;
      counties.add(county);
      accepted.push(
        ...msCountyPages(
          [
            { page, number: 72 },
            { page: nextPage, number: 73 },
          ],
          county,
          day,
        ),
      );
      index++;
      continue;
    }
    if (counties.has(county) || county === 'HARRISON COUNTY') return invalid;
    counties.add(county);
    accepted.push(...msCounty(page, county, index + 1, day));
  }
  if (!counties.has('ADAMS COUNTY') || !counties.has('YAZOO COUNTY') || !accepted.length)
    return invalid;
  const { rows, droppedContact } = cleanRows(accepted);
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, 82 * 16 - accepted.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readMississippi(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = MS_DIRECTORY;
  if (!msCurrent(ctx.today)) return { kind: 'not_found', directory, url };
  // The host's browser route must download a file, not render a viewer.
  // Use a private run-specific temporary object, removed even on a mismatch.
  const key = bucketKeys.dataset(directory, '2026', 'directory.pdf.part-' + ctx.runId);
  try {
    const result = await ctx.fetcher.download(
      { url, state: 'MS', class: 'adapter', maxBytes: 8_000_000, followRedirect: () => false },
      key,
    );
    if (result.kind !== 'ok') return readFailure(directory, failureOf(url, result));
    const bytes =
      result.cacheKey === key && result.finalUrl === url && result.status === 200
        ? await ctx.bucket.getBytes(key)
        : null;
    if (!bytes) return { kind: 'format', directory, url };
    let pages: readonly Page[];
    try {
      pages = await pdfItems(bytes);
    } catch {
      return { kind: 'format', directory, url };
    }
    return readMississippiPages(pages, ctx.today);
  } finally {
    await ctx.bucket.delete([key]);
  }
}
