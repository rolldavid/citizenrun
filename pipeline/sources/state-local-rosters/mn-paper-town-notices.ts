// Full-text newspaper township notice clerk reader for Pope County (Pope County Tribune
// WordPress JSON) and Wabasha County (Lake City Graphic weekly Township Notices HTML pages).
//
// Uses directory key `mn-paper-town-notices` (outside `mn-NNNNN-townships`) so clerks place
// directly via canonical officer matching. Delegates core notice extraction and pre-March-10-2026
// hold enforcement to `extractMnPaperTownNoticeClerks` in `pipeline/sources/statutory-notices.ts`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  MN_MARCH_2026_ELECTION_DATE,
  extractMnPaperTownNoticeClerks,
} from '../statutory-notices.ts';
import type { MnPaperTownNoticeClerk, MnPaperTownNoticeInput } from '../statutory-notices.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mn-paper-town-notices'] as const;

export const POPE_TRIBUNE_API_URL =
  'https://pctribune.com/wp-json/wp/v2/posts?search=township+notice&per_page=100';

export const LAKE_CITY_GRAPHIC_INDEX_URL = 'https://www.lakecitygraphic.com/public-notices';

export const LAKE_CITY_GRAPHIC_DEFAULT_PAGES: readonly {
  readonly url: string;
  readonly publishedDate: string;
}[] = Object.freeze([
  {
    url: 'https://www.lakecitygraphic.com/public-notices/township-notices-december-17-2026-issue',
    publishedDate: '2026-12-17',
  },
  {
    url: 'https://www.lakecitygraphic.com/public-notices/township-notices-december-24-2026-edition',
    publishedDate: '2026-12-24',
  },
]);

/** Verified Pope County township catalog (15 open March townships). */
export const POPE_COUNTY_TOWNS: ReadonlyMap<
  string,
  { readonly town: string; readonly censusKey: string }
> = new Map([
  ['barsness', { town: 'Barsness', censusKey: 'census:168305' }],
  ['ben wade', { town: 'Ben Wade', censusKey: 'census:129034' }],
  ['blue mounds', { town: 'Blue Mounds', censusKey: 'census:168306' }],
  ['chippewa falls', { town: 'Chippewa Falls', censusKey: 'census:168307' }],
  ['gilchrist', { town: 'Gilchrist', censusKey: 'census:129035' }],
  ['glenwood', { town: 'Glenwood', censusKey: 'census:168308' }],
  ['grove lake', { town: 'Grove Lake', censusKey: 'census:168309' }],
  ['leven', { town: 'Leven', censusKey: 'census:129036' }],
  ['minnewaska', { town: 'Minnewaska', censusKey: 'census:186116' }],
  ['new prairie', { town: 'New Prairie', censusKey: 'census:168312' }],
  ['nora', { town: 'Nora', censusKey: 'census:190595' }],
  ['rolling forks', { town: 'Rolling Forks', censusKey: 'census:168314' }],
  ['walden', { town: 'Walden', censusKey: 'census:168315' }],
  ['westport', { town: 'Westport', censusKey: 'census:129037' }],
  ['white bear lake', { town: 'White Bear Lake', censusKey: 'census:107138' }],
]);

/**
 * Verified Wabasha County township catalog (7 open March townships). Restricting Lake City Graphic
 * extraction to this county-scoped set prevents neighboring Goodhue County towns printed on the
 * same page from being misassigned to Wabasha County.
 */
export const WABASHA_COUNTY_TOWNS: ReadonlyMap<
  string,
  { readonly town: string; readonly censusKey: string }
> = new Map([
  ['west albany', { town: 'West Albany', censusKey: 'census:168497' }],
  ['mazeppa', { town: 'Mazeppa', censusKey: 'census:168493' }],
  ['chester', { town: 'Chester', censusKey: 'census:168489' }],
  ['lake', { town: 'Lake', censusKey: 'census:168492' }],
  ['mount pleasant', { town: 'Mount Pleasant', censusKey: 'census:168494' }],
  ['gillford', { town: 'Gillford', censusKey: 'census:129112' }],
  ['pepin', { town: 'Pepin', censusKey: 'census:107192' }],
]);

export const MN_PAPER_TOWN_NOTICES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MN',
  name: 'Minnesota Newspaper Full Township Notices (Pope County Tribune and Lake City Graphic)',
  publisher: 'Pope County Tribune and Lake City Graphic',
  url: POPE_TRIBUNE_API_URL,
  hosts: ['pctribune.com', 'www.lakecitygraphic.com'],
  form: 'json',
  cadence: 'weekly',
  coverage: 'partial',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-26' },
  fields: ['officeTitle', 'holder', 'termEnd', 'selection'],
  notes:
    'Reads full-text township notices from Pope County Tribune WordPress JSON and Lake City Graphic weekly Township Notices pages. Holds all notices printed before 2026-03-10, keeps the newest post-election notice per township, and restricts Wabasha pages strictly to Wabasha County townships.',
};

const WpPostSchema = z.object({
  date: z.string().optional(),
  link: z.string().optional(),
  title: z.object({ rendered: z.string() }).optional(),
  content: z.object({ rendered: z.string() }).optional(),
});

const WpPostsArraySchema = z.array(WpPostSchema);

function stripHtmlText(html: string): string {
  const $ = load(html);
  $('script, style, noscript').remove();
  return words($.root().text());
}

function noticeClerkToDirectoryRow(
  rec: MnPaperTownNoticeClerk,
  readOn: string,
): DirectoryRow | null {
  const holder = holderName(rec.name);
  if (holder === null) return null;
  return directoryRow({
    directory: SOURCE_IDS[0],
    unit: {
      state: 'MN',
      county: rec.county,
      kind: 'township',
      name: rec.town,
    },
    officeTitle: rec.office,
    holder,
    termEnd: rec.termEnd,
    selection: 'elected',
    asOf: rec.publishedDate,
    readOn,
    sourceUrl: rec.sourceUrl ?? POPE_TRIBUNE_API_URL,
    quote: rec.quote,
  });
}

/** Parses Pope County Tribune WordPress JSON posts into post-March-2026 town clerk rows. */
export function parsePopeTribunePosts(
  jsonText: string,
  readOn: string,
  minPublishedDate = MN_MARCH_2026_ELECTION_DATE,
): { readonly rows: readonly DirectoryRow[]; readonly heldCount: number } {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return { rows: [], heldCount: 0 };
  }
  const parsed = WpPostsArraySchema.safeParse(raw);
  if (!parsed.success) return { rows: [], heldCount: 0 };

  const inputs: MnPaperTownNoticeInput[] = [];
  for (const post of parsed.data) {
    const title = post.title?.rendered ? stripHtmlText(post.title.rendered) : '';
    const body = post.content?.rendered ? stripHtmlText(post.content.rendered) : '';
    const publishedDate = post.date?.slice(0, 10) ?? null;
    if (title === '' || body === '') continue;
    inputs.push({
      county: 'Pope',
      allowedTowns: POPE_COUNTY_TOWNS,
      title,
      body,
      publishedDate,
      url: post.link ?? POPE_TRIBUNE_API_URL,
    });
  }

  const extracted = extractMnPaperTownNoticeClerks(inputs, minPublishedDate);
  const rows = extracted.records
    .map((rec) => noticeClerkToDirectoryRow(rec, readOn))
    .filter((row): row is DirectoryRow => row !== null);

  return { rows: cleanRows(rows).rows, heldCount: extracted.held.length };
}

const MONTH_NUM: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
});

/** Extracts an ISO date from a Lake City Graphic weekly township-notices slug. */
export function parseLakeCityGraphicSlugDate(url: string): string | null {
  const m =
    /township-notices-(january|february|march|april|may|june|july|august|september|october|november|december)-(\d{1,2})-(20\d{2})/iu.exec(
      url,
    );
  if (m === null) return null;
  const month = MONTH_NUM[(m[1] ?? '').toLowerCase()];
  const year = m[3];
  if (month === undefined || year === undefined) return null;
  const day = (m[2] ?? '').padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Discovers Lake City Graphic weekly Township Notices URLs printed on or after `minPublishedDate`. */
export function discoverLakeCityGraphicNoticeUrls(
  indexHtml: string,
  baseUrl = LAKE_CITY_GRAPHIC_INDEX_URL,
  minPublishedDate = MN_MARCH_2026_ELECTION_DATE,
): readonly { readonly url: string; readonly publishedDate: string }[] {
  const $ = load(indexHtml);
  const byUrl = new Map<string, string>();
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/township-notices-/iu.test(href)) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).href;
    } catch {
      return;
    }
    const publishedDate = parseLakeCityGraphicSlugDate(resolved);
    if (publishedDate === null || publishedDate < minPublishedDate) return;
    byUrl.set(resolved, publishedDate);
  });
  return [...byUrl.entries()]
    .map(([url, publishedDate]) => ({ url, publishedDate }))
    .sort((a, b) => a.publishedDate.localeCompare(b.publishedDate));
}

/**
 * Splits a Lake City Graphic weekly Township Notices page into per-town notice sections and
 * extracts sitting Wabasha County town clerks (handling both `Clerk: Name` and `Name, Clerk`,
 * including Gillford and Pepin, while ignoring neighboring Goodhue County townships).
 */
export function parseLakeCityGraphicPage(
  html: string,
  pageUrl: string,
  publishedDate: string,
  readOn: string,
  minPublishedDate = MN_MARCH_2026_ELECTION_DATE,
): { readonly rows: readonly DirectoryRow[]; readonly heldCount: number } {
  const $ = load(html);
  $('script, style, noscript, nav, footer, aside').remove();

  // Group consecutive paragraphs under each township heading so each town's full notice is parsed
  // in isolation and neighboring towns cannot bleed across boundaries.
  const sections: { title: string; bodyParts: string[] }[] = [];
  const townHeadingRe =
    /^(?:NOTICE\s+OF\s+[^-–—:]{0,40}?\s*[-–—:]\s*)?([A-Z][A-Za-z .'-]{1,30}\s+(?:TOWNSHIP|TOWN))\b/iu;

  $('h2, h3, h4, p, div.notice, article p').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (text === '') return;

    const isHeadingTag = tag === 'h2' || tag === 'h3' || tag === 'h4';
    const strongHead = words($(el).children('strong, b').first().text());
    const startsWithTown =
      (isHeadingTag && townHeadingRe.test(text)) ||
      (strongHead !== '' && townHeadingRe.test(strongHead) && text.startsWith(strongHead)) ||
      (/^[A-Z][A-Z .'-]{2,30}\s+TOWNSHIP\b/u.test(text) && text.length <= 160);

    if (startsWithTown) {
      sections.push({ title: text.slice(0, 120), bodyParts: [text] });
    } else if (sections.length > 0) {
      sections.at(-1)?.bodyParts.push(text);
    }
  });

  const inputs: MnPaperTownNoticeInput[] = sections.map((section) => ({
    county: 'Wabasha',
    allowedTowns: WABASHA_COUNTY_TOWNS,
    title: section.title,
    body: section.bodyParts.join('\n'),
    publishedDate,
    url: pageUrl,
  }));

  const extracted = extractMnPaperTownNoticeClerks(inputs, minPublishedDate);
  const rows = extracted.records
    .map((rec) => noticeClerkToDirectoryRow(rec, readOn))
    .filter((row): row is DirectoryRow => row !== null);

  return { rows: cleanRows(rows).rows, heldCount: extracted.held.length };
}

/** Reads Pope County Tribune JSON and Lake City Graphic weekly Township Notices pages. */
export async function readMnPaperTownNotices(ctx: RunContext): Promise<DirectoryRead> {
  const newestByUnit = new Map<string, DirectoryRow>();
  const failed: string[] = [];
  const decoder = new TextDecoder('utf-8');
  let pagesRead = 0;

  const mergeRows = (rows: readonly DirectoryRow[]) => {
    for (const row of rows) {
      const key = `${row.unit.county ?? ''}|${row.unit.name.toLowerCase()}|${row.officeTitle ?? ''}`;
      const prev = newestByUnit.get(key);
      if (prev === undefined || (row.asOf ?? '') >= (prev.asOf ?? '')) {
        newestByUnit.set(key, row);
      }
    }
  };

  // 1. Pope County Tribune WP JSON
  const popeRes = await fetchBody(ctx, POPE_TRIBUNE_API_URL, {
    class: 'adapter',
    maxBytes: 4_000_000,
    state: 'MN',
  });
  if (popeRes.kind === 'ok') {
    pagesRead += 1;
    mergeRows(parsePopeTribunePosts(decoder.decode(popeRes.bytes), ctx.today).rows);
  } else {
    failed.push(POPE_TRIBUNE_API_URL);
  }

  // 2. Lake City Graphic weekly Township Notices pages (discover from index, fallback to known issues)
  let wabashaPages = [...LAKE_CITY_GRAPHIC_DEFAULT_PAGES];
  const indexRes = await fetchBody(ctx, LAKE_CITY_GRAPHIC_INDEX_URL, {
    class: 'adapter',
    maxBytes: 4_000_000,
    state: 'MN',
  });
  if (indexRes.kind === 'ok') {
    pagesRead += 1;
    const discovered = discoverLakeCityGraphicNoticeUrls(decoder.decode(indexRes.bytes));
    if (discovered.length > 0) {
      const byUrl = new Map(wabashaPages.map((p) => [p.url, p.publishedDate]));
      for (const page of discovered) byUrl.set(page.url, page.publishedDate);
      wabashaPages = [...byUrl.entries()]
        .map(([url, publishedDate]) => ({ url, publishedDate }))
        .sort((a, b) => a.publishedDate.localeCompare(b.publishedDate))
        .slice(-6);
    }
  }

  for (const page of wabashaPages) {
    const res = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: 4_000_000,
      state: 'MN',
    });
    if (res.kind !== 'ok') {
      failed.push(page.url);
      continue;
    }
    pagesRead += 1;
    mergeRows(
      parseLakeCityGraphicPage(decoder.decode(res.bytes), page.url, page.publishedDate, ctx.today)
        .rows,
    );
  }

  if (pagesRead === 0 && failed.length > 0) {
    return readFailure(SOURCE_IDS[0], { kind: 'fetch_error', url: POPE_TRIBUNE_API_URL });
  }

  const cleaned = cleanRows([...newestByUnit.values()]);
  return {
    kind: 'ok',
    directory: SOURCE_IDS[0],
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pagesRead, cleaned.droppedContact, 0),
    refused: [],
    failed,
    unreadLines: [],
  };
}
