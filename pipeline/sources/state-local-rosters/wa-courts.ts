// Washington single-seat Superior Court judges (9 at-large Superior Court judicial districts)
// and county District Court judges from the Washington State Courts Court Directory
// (`www.courts.wa.gov/court_dir/orgs/<id>.html`).
//
// Reads only `<tr class="bgheader">` section headers (`Superior Court`, `District Court`) and
// first-column `<Name>, Judge` cells; phone numbers, street addresses, and email links in sibling
// cells are never read or retained. Appointed Commissioners and Pro Tem judges are excluded.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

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

/** Reads all 39 Washington county court directory pages through the fetcher. */
export async function readWaCourts(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_COURTS.key;
  const allRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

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
    const parsed = parseWaCountyCourtHtml(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed !== null) {
      allRows.push(...parsed.rows);
      unread.push(...parsed.unread);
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
