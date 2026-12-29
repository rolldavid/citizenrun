// Washington single-seat Superior Court judges (9 at-large Superior Court judicial districts)
// and county District Court judges from the Washington State Courts Court Directory
// (`www.courts.wa.gov/court_dir/orgs/<id>.html`).
//
// Reads only `<tr class="bgheader">` section headers (`Superior Court`, `District Court`) and
// first-column `<Name>, Judge` cells; phone numbers, street addresses, and email links in sibling
// cells are never read or retained. Appointed Commissioners and Pro Tem judges are excluded.
import { load } from 'cheerio';
import { nameKey, parseName } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { loadWaSuperiorCourtPositions, sameReconciledPerson } from './wa-race-list.ts';

export const SOURCE_IDS = ['wa-courts-directory'] as const;

export const WA_COURTS_INDEX_URL = 'https://www.courts.wa.gov/court_dir/?fa=court_dir.county';

export const WA_COURTS: DirectorySource = {
  key: 'wa-courts-directory',
  state: 'WA',
  name: 'Washington State Courts County Court Directory (Superior and District Judges)',
  publisher: 'Washington State Administrative Office of the Courts',
  url: WA_COURTS_INDEX_URL,
  hosts: ['www.courts.wa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official Washington State Courts county directory pages covering the nine single-seat Superior Court judicial districts and county District Court Judges. Reads only section headings and judge name cells; omits Commissioners, Administrators, and all contact columns.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

export type WaCountyPage = {
  readonly county: string;
  readonly orgId: number;
  readonly singleSeatSuperiorTitle: string | null;
};

/**
 * All 39 Washington counties in the AOC Court Directory with their official org page IDs and, for
 * the 9 single-seat at-large Superior Court judicial districts, the canonical template title.
 * Multi-county single-seat districts (Asotin/Columbia/Garfield, Klickitat/Skamania,
 * Pacific/Wahkiakum) are read from their primary county page to avoid duplicate rows.
 */
export const WA_COUNTY_PAGES: readonly WaCountyPage[] = [
  { county: 'Adams', orgId: 124, singleSeatSuperiorTitle: 'Superior Court Judge, Adams County' },
  {
    county: 'Asotin',
    orgId: 262,
    singleSeatSuperiorTitle: 'Superior Court Judge, Asotin, Columbia and Garfield Counties',
  },
  { county: 'Benton', orgId: 263, singleSeatSuperiorTitle: null },
  { county: 'Chelan', orgId: 264, singleSeatSuperiorTitle: null },
  { county: 'Clallam', orgId: 265, singleSeatSuperiorTitle: null },
  { county: 'Clark', orgId: 266, singleSeatSuperiorTitle: null },
  { county: 'Columbia', orgId: 267, singleSeatSuperiorTitle: null },
  { county: 'Cowlitz', orgId: 268, singleSeatSuperiorTitle: null },
  {
    county: 'Douglas',
    orgId: 269,
    singleSeatSuperiorTitle: 'Superior Court Judge, Douglas County',
  },
  { county: 'Ferry', orgId: 270, singleSeatSuperiorTitle: null },
  { county: 'Franklin', orgId: 271, singleSeatSuperiorTitle: null },
  { county: 'Garfield', orgId: 272, singleSeatSuperiorTitle: null },
  { county: 'Grant', orgId: 273, singleSeatSuperiorTitle: null },
  { county: 'Grays Harbor', orgId: 274, singleSeatSuperiorTitle: null },
  { county: 'Island', orgId: 275, singleSeatSuperiorTitle: null },
  {
    county: 'Jefferson',
    orgId: 276,
    singleSeatSuperiorTitle: 'Superior Court Judge, Jefferson County',
  },
  { county: 'King', orgId: 190, singleSeatSuperiorTitle: null },
  { county: 'Kitsap', orgId: 277, singleSeatSuperiorTitle: null },
  { county: 'Kittitas', orgId: 278, singleSeatSuperiorTitle: null },
  {
    county: 'Klickitat',
    orgId: 279,
    singleSeatSuperiorTitle: 'Superior Court Judge, Klickitat and Skamania Counties',
  },
  { county: 'Lewis', orgId: 280, singleSeatSuperiorTitle: null },
  {
    county: 'Lincoln',
    orgId: 281,
    singleSeatSuperiorTitle: 'Superior Court Judge, Lincoln County',
  },
  { county: 'Mason', orgId: 282, singleSeatSuperiorTitle: null },
  { county: 'Okanogan', orgId: 283, singleSeatSuperiorTitle: null },
  {
    county: 'Pacific',
    orgId: 284,
    singleSeatSuperiorTitle: 'Superior Court Judge, Pacific and Wahkiakum Counties',
  },
  { county: 'Pend Oreille', orgId: 285, singleSeatSuperiorTitle: null },
  { county: 'Pierce', orgId: 286, singleSeatSuperiorTitle: null },
  {
    county: 'San Juan',
    orgId: 287,
    singleSeatSuperiorTitle: 'Superior Court Judge, San Juan County',
  },
  { county: 'Skagit', orgId: 288, singleSeatSuperiorTitle: null },
  { county: 'Skamania', orgId: 289, singleSeatSuperiorTitle: null },
  { county: 'Snohomish', orgId: 290, singleSeatSuperiorTitle: null },
  { county: 'Spokane', orgId: 291, singleSeatSuperiorTitle: null },
  { county: 'Stevens', orgId: 292, singleSeatSuperiorTitle: null },
  { county: 'Thurston', orgId: 293, singleSeatSuperiorTitle: null },
  { county: 'Wahkiakum', orgId: 294, singleSeatSuperiorTitle: null },
  { county: 'Walla Walla', orgId: 295, singleSeatSuperiorTitle: null },
  { county: 'Whatcom', orgId: 296, singleSeatSuperiorTitle: null },
  {
    county: 'Whitman',
    orgId: 297,
    singleSeatSuperiorTitle: 'Superior Court Judge, Whitman County',
  },
  { county: 'Yakima', orgId: 254, singleSeatSuperiorTitle: null },
];

const JUDGE_CELL_RE = /^(.+?),\s*((?:Presiding\s+|Chief\s+|Assistant\s+Presiding\s+)?Judge)$/u;

/** Parses one Washington AOC county directory page into Superior and District Court judge rows. */
export function parseWaCountyCourtHtml(
  html: string,
  page: WaCountyPage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let section: 'superior' | 'district' | 'other' = 'other';

  $('tr').each((_, tr) => {
    const el = $(tr);
    if (el.hasClass('bgheader')) {
      const heading = words(el.text());
      if (/^Superior Court$/iu.test(heading)) section = 'superior';
      else if (/^District Court$/iu.test(heading)) section = 'district';
      else section = 'other';
      return;
    }

    if (section === 'other') return;
    if (section === 'superior' && page.singleSeatSuperiorTitle === null) return;

    const firstCell = words(el.children('td').first().text());
    const match = JUDGE_CELL_RE.exec(firstCell);
    if (match === null) return;

    const rawName = words(match[1] ?? '');
    const role = words(match[2] ?? 'Judge');
    if (isBlockedJudgeText(rawName) || isBlockedJudgeText(role)) return;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${page.county} (${section}) | ${firstCell}`);
      return;
    }

    const countyName = `${page.county} County`;
    if (section === 'superior' && page.singleSeatSuperiorTitle !== null) {
      const officeTitle = page.singleSeatSuperiorTitle;
      const key = `${officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: WA_COURTS.key,
          unit: { state: 'WA', name: 'Washington', kind: null, county: null },
          officeTitle,
          holder,
          role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${officeTitle} | ${firstCell}`,
          readOn: source.readOn,
        }),
      );
      return;
    }

    const officeTitle = `${countyName} District Court Judge`;
    const key = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: WA_COURTS.key,
        unit: { state: 'WA', name: countyName, kind: 'county', county: null },
        officeTitle,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${firstCell}`,
        readOn: source.readOn,
      }),
    );
  });

  return { rows, unread };
}

export const WA_SUPERIOR_COURT_SEAT_COUNTS: Readonly<Record<string, number>> = Object.freeze({
  King: 58,
  Pierce: 24,
  Snohomish: 17,
  Spokane: 13,
  Clark: 12,
  Thurston: 9,
  Yakima: 9,
  Kitsap: 8,
  'Benton and Franklin': 7,
  Cowlitz: 5,
  Skagit: 5,
  Whatcom: 5,
  Chelan: 4,
  Clallam: 3,
  'Ferry, Pend Oreille and Stevens': 3,
  Grant: 3,
  'Grays Harbor': 3,
  Lewis: 3,
  Mason: 3,
  Island: 2,
  Kittitas: 2,
  Okanogan: 2,
  'Walla Walla': 2,
  Adams: 1,
  'Asotin, Columbia and Garfield': 1,
  Douglas: 1,
  Jefferson: 1,
  'Klickitat and Skamania': 1,
  Lincoln: 1,
  'Pacific and Wahkiakum': 1,
  'San Juan': 1,
  Whitman: 1,
});

export type WaBenchJudgePosition = {
  readonly county: string;
  readonly position: number;
  readonly holderFull: string;
};

const SUPERIOR_ANNEX_HEADER_RE =
  /^(?:Superior Court|King County Superior Court|Maleng Regional Justice Center|Family Law(?:\s+Annex)?|Juvenile Court(?:\s+Annex)?)\b/iu;

const PDF_JUDGE_LINE_RE = /^(.+?),\s*((?:Presiding\s+|Chief\s+|Assistant\s+Presiding\s+)?Judge)$/u;

function canonicalSuperiorDistrictName(county: string): string {
  const c = words(county).replace(/\s+County$/iu, '');
  if (c === 'Benton' || c === 'Franklin') return 'Benton and Franklin';
  if (c === 'Ferry' || c === 'Pend Oreille' || c === 'Stevens') {
    return 'Ferry, Pend Oreille and Stevens';
  }
  if (c === 'Asotin' || c === 'Columbia' || c === 'Garfield') {
    return 'Asotin, Columbia and Garfield';
  }
  if (c === 'Klickitat' || c === 'Skamania') return 'Klickitat and Skamania';
  if (c === 'Pacific' || c === 'Wahkiakum') return 'Pacific and Wahkiakum';
  return c;
}

/**
 * Parses multi-seat Superior Court judges (including King County's three directory sections: main
 * courthouse, Maleng Regional Justice Center, and Family/Juvenile annex) and joins them against
 * known position numbers from the state race list (`positionByJudgeName`).
 *
 * Excludes appointed Commissioners, Administrators, and Pro Tem entries, and deduplicates
 * multi-county shared benches (such as Benton and Franklin).
 */
export function parseWaSuperiorBenchWithPositions(
  htmlOrText: string,
  county: string,
  options: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly positionByJudgeName: ReadonlyMap<string, number>;
  },
): readonly DirectoryRow[] {
  if (!IsoDateSchema.safeParse(options.readOn).success) return [];
  const districtName = canonicalSuperiorDistrictName(county);
  const maxSeats = WA_SUPERIOR_COURT_SEAT_COUNTS[districtName] ?? 0;
  if (maxSeats <= 0) return [];

  const extracted: { readonly rawLine: string; readonly name: string; readonly role: string }[] =
    [];

  if (/<tr\b/iu.test(htmlOrText)) {
    const $ = load(htmlOrText);
    let inSuperior = false;
    $('tr').each((_, tr) => {
      const el = $(tr);
      if (el.hasClass('bgheader')) {
        const heading = words(el.text());
        inSuperior = SUPERIOR_ANNEX_HEADER_RE.test(heading);
        return;
      }
      if (!inSuperior) return;
      const firstCell = words(el.children('td').first().text());
      const m = JUDGE_CELL_RE.exec(firstCell);
      if (m !== null) {
        extracted.push({
          rawLine: firstCell,
          name: words(m[1] ?? ''),
          role: words(m[2] ?? 'Judge'),
        });
      }
    });
  } else {
    let inSuperior = false;
    for (const rawLine of htmlOrText.split(/\r?\n/u)) {
      const line = words(rawLine);
      if (line === '') continue;
      if (SUPERIOR_ANNEX_HEADER_RE.test(line)) {
        inSuperior = true;
        continue;
      }
      if (/^(?:District Court|Municipal Court|County Clerk|Juvenile Department)\b/iu.test(line)) {
        inSuperior = false;
        continue;
      }
      if (!inSuperior) continue;
      const m = PDF_JUDGE_LINE_RE.exec(line);
      if (m !== null) {
        extracted.push({
          rawLine: line,
          name: words(m[1] ?? ''),
          role: words(m[2] ?? 'Judge'),
        });
      }
    }
  }

  const rows: DirectoryRow[] = [];
  const seenNames = new Set<string>();
  const seenPositions = new Set<number>();

  // Build an unambiguous first+last fallback index so middle-initial differences between the AOC
  // court directory and the state race list ("Maureen McKee" vs "Maureen A. McKee") resolve
  // cleanly without risking collisions between judges who share a first and last name.
  const positionByFirstLast = new Map<string, number | null>();
  for (const [rawJudgeName, pos] of options.positionByJudgeName) {
    const parsedName = parseName(rawJudgeName);
    const fl = nameKey(parsedName.first, parsedName.last);
    if (fl === null || fl === '') continue;
    const prev = positionByFirstLast.get(fl);
    if (prev === undefined) positionByFirstLast.set(fl, pos);
    else if (prev !== pos) positionByFirstLast.set(fl, null);
  }

  for (const item of extracted) {
    if (isBlockedJudgeText(item.name) || isBlockedJudgeText(item.role)) continue;
    const holder = parseJudgeName(item.name);
    if (holder === null) continue;
    const normKey = holder.full.toLowerCase();
    if (seenNames.has(normKey)) continue;
    seenNames.add(normKey);

    const flKey = nameKey(holder.first, holder.last);
    const fallbackPos = flKey !== null && flKey !== '' ? positionByFirstLast.get(flKey) : undefined;
    let position =
      options.positionByJudgeName.get(normKey) ??
      (fallbackPos !== null && fallbackPos !== undefined ? fallbackPos : undefined);
    if (position === undefined) {
      const matchedPositions = new Set<number>();
      for (const [rawJudgeName, pos] of options.positionByJudgeName) {
        if (sameReconciledPerson(holder.full, rawJudgeName)) {
          matchedPositions.add(pos);
        }
      }
      if (matchedPositions.size === 1) {
        position = [...matchedPositions][0];
      }
    }
    const labelBase = districtName.includes(' and ')
      ? `${districtName} Counties`
      : `${districtName} County`;

    if (maxSeats === 1) {
      const officeTitle = `Superior Court Judge, ${labelBase}`;
      rows.push(
        directoryRow({
          directory: WA_COURTS.key,
          unit: { state: 'WA', name: 'Washington', kind: null, county: null },
          officeTitle,
          holder,
          role: item.role,
          selection: 'elected',
          sourceUrl: options.sourceUrl,
          quote: `${officeTitle} | ${item.rawLine}`,
          readOn: options.readOn,
        }),
      );
      continue;
    }

    if (
      position === undefined ||
      position < 1 ||
      position > maxSeats ||
      seenPositions.has(position)
    ) {
      continue;
    }
    seenPositions.add(position);
    const officeTitle = `Superior Court Judge, ${labelBase}, Position ${String(position)}`;
    rows.push(
      directoryRow({
        directory: WA_COURTS.key,
        unit: { state: 'WA', name: 'Washington', kind: null, county: null },
        officeTitle,
        seat: `Position ${String(position)}`,
        holder,
        role: item.role,
        selection: 'elected',
        sourceUrl: options.sourceUrl,
        quote: `${officeTitle} | ${item.rawLine}`,
        readOn: options.readOn,
      }),
    );
  }

  return rows;
}

/**
 * Reads all 39 Washington county court directory pages through the fetcher, emitting single-seat
 * Superior Court judges, county District Court judges, and position-joined multi-seat Superior
 * Court benches (including King County's main courthouse, Maleng Regional Justice Center, and
 * Juvenile/Family annex sections) whenever position numbers are available from stored
 * `wa-scheduled-races` exports.
 */
export async function readWaCourts(
  ctx: RunContext,
  options?: {
    readonly positionsByDistrict?: ReadonlyMap<string, ReadonlyMap<string, number>> | undefined;
  },
): Promise<DirectoryRead> {
  const directory = WA_COURTS.key;
  const allRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  const positionsByDistrict =
    options?.positionsByDistrict ?? (await loadWaSuperiorCourtPositions(ctx));
  const parsedMultiSeatDistricts = new Set<string>();

  for (const page of WA_COUNTY_PAGES) {
    const url = `https://www.courts.wa.gov/court_dir/orgs/${String(page.orgId)}.html`;
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'WA',
    });
    if (file.kind === 'deferred') return { kind: 'deferred', directory };
    if (file.kind === 'refused') {
      refused.push(url);
      continue;
    }
    if (file.kind !== 'ok') {
      failed.push(url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseWaCountyCourtHtml(html, page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed !== null) {
      allRows.push(...parsed.rows);
      unread.push(...parsed.unread);
    }

    if (page.singleSeatSuperiorTitle === null) {
      const districtName = canonicalSuperiorDistrictName(page.county);
      const positionByJudgeName = positionsByDistrict.get(districtName);
      if (
        positionByJudgeName !== undefined &&
        positionByJudgeName.size > 0 &&
        !parsedMultiSeatDistricts.has(districtName)
      ) {
        const benchRows = parseWaSuperiorBenchWithPositions(html, page.county, {
          sourceUrl: file.finalUrl,
          readOn: ctx.today,
          positionByJudgeName,
        });
        if (benchRows.length > 0) {
          parsedMultiSeatDistricts.add(districtName);
          allRows.push(...benchRows);
        }
      }
    }
  }

  if (documents === 0) {
    return { kind: 'fetch_error', directory, url: WA_COURTS_INDEX_URL };
  }
  allRows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: unread,
  };
}
