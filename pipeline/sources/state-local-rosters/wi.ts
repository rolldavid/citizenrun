// Wisconsin: the Elections Commission's Directory of Wisconsin Clerks. The directory page links two
// PDF reports, County Clerks and Municipal Clerks, each listing every county or city, village and
// town with its clerk, the unit's web site and the date the entry was last updated (municipal
// entries also carry the unit's code and county). Clerks are read as officeholders of their unit;
// deputy clerks, addresses, phones and faxes are never read (D-084). The Commission's host answers
// an automated request with a challenge, so a refused page or report is read from the Internet
// Archive's latest capture of it when there is one (its rows cite the capture and carry its date as
// `asOf` when the report states none); a report with no capture is listed as refused for the
// owner's local fetch. The Commission's terms could not be read for the same reason.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { fetchOrMirror } from './oh.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const WI_DIRECTORY_PAGE = 'https://elections.wi.gov/clerks/directory';

export const WI_WEC_CLERKS: DirectorySource = {
  key: 'wi-wec-clerks',
  state: 'WI',
  name: 'Directory of Wisconsin Clerks',
  publisher: 'Wisconsin Elections Commission',
  url: WI_DIRECTORY_PAGE,
  hosts: ['elections.wi.gov', 'archive.org', 'web.archive.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-14' },
  fields: ['officeTitle', 'holder', 'unitSite', 'asOf'],
  notes:
    "Every county, city, village and town clerk with the unit's web site, from the County Clerks and Municipal Clerks reports. The host challenges automated requests, so the Internet Archive's captures are read in their place and its terms were not read.",
};

const PAGE_MAX_BYTES = 2_000_000;
const PDF_MAX_BYTES = 30_000_000;

/** The reports the directory page links, by their link text. */
const REPORT_LINK = /^WI (County|Municipal) Clerks Updated .*\.pdf$/u;

/** The County Clerks and Municipal Clerks reports the page links (https, resolved on `base`). */
export function findClerkReports(
  html: string,
  base: string = WI_DIRECTORY_PAGE,
): { readonly kind: 'county' | 'municipal'; readonly url: string }[] {
  const $ = load(html);
  const found: { kind: 'county' | 'municipal'; url: string }[] = [];
  $('a[href]').each((_, a) => {
    const match = REPORT_LINK.exec(words($(a).text()));
    if (match === null) return;
    let url: URL;
    try {
      url = new URL(($(a).attr('href') ?? '').trim(), base);
    } catch {
      return;
    }
    if (url.protocol !== 'https:' || !/\.pdf$/iu.test(url.pathname)) return;
    const kind = match[1] === 'County' ? 'county' : 'municipal';
    if (!found.some((report) => report.kind === kind)) found.push({ kind, url: url.toString() });
  });
  return found;
}

/** Items on one line when their baselines are this close. */
const SAME_LINE = 4;
const NAME_COLUMN_MAX = 140;
const CODE_COLUMN_MAX = 170;
const SITE_COLUMN = { min: 370, max: 500 } as const;
const DATE_COLUMN_MIN = 500;
/** Page furniture below this baseline (the printed date and page number). */
const FOOTER_Y = 40;

const COUNTY_ANCHOR = /^(.+) COUNTY - \d+$/u;
const MUNICIPAL_ANCHOR = /^(TOWN|VILLAGE|CITY) OF\b/u;
const KINDS: Readonly<Record<string, DirectoryUnitKind>> = {
  TOWN: 'town',
  VILLAGE: 'village',
  CITY: 'city',
};
const CLERK = /^(COUNTY CLERK|CLERK): (.+)$/u;
const DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;

function isoDate(value: string): string | null {
  const match = DATE.exec(value);
  if (match === null) return null;
  const [, month = '', day = '', year = ''] = match;
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** The baseline of the column headings: everything above it is the report's heading. */
function headingY(items: readonly PdfItem[]): number | null {
  const heading = items.find((item) => item.str === 'Clerk Contact Information');
  return heading === undefined ? null : heading.y;
}

/**
 * One report's pages: one row per county or municipality with its clerk. An entry runs from its
 * name line (the clerk's line sits on it) to the next entry; a name or a web site that wraps onto
 * the next line is joined. Entries whose clerk or name cannot be read are listed as unread.
 */
export function parseClerkReport(
  pages: readonly (readonly PdfItem[])[],
  kind: 'county' | 'municipal',
  source: { readonly sourceUrl: string; readonly readOn: string; readonly asOf: string | null },
): { rows: DirectoryRow[]; unread: string[] } {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  for (const page of pages) {
    const top = headingY(page);
    if (top === null) continue;
    const items = page
      .filter((item) => item.y < top - SAME_LINE && item.y > FOOTER_Y)
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const anchors = items.filter(
      (item) =>
        item.x < NAME_COLUMN_MAX &&
        (kind === 'county' ? COUNTY_ANCHOR.test(item.str) : MUNICIPAL_ANCHOR.test(item.str)),
    );
    anchors.forEach((anchor, index) => {
      const next = anchors[index + 1];
      const upper = anchor.y + SAME_LINE;
      const lower = next === undefined ? -Infinity : next.y + SAME_LINE;
      const entry = items.filter((item) => item.y <= upper && item.y > lower);
      // The name lines run to the unit's county; a county heading of the next group may follow.
      const names: string[] = [];
      for (const item of entry) {
        if (item.x >= NAME_COLUMN_MAX || item.y > anchor.y) continue;
        names.push(item.str);
        if (/COUNTY$/u.test(item.str)) break;
      }
      const nameText = words(names.join(' '));
      const clerkItem = entry.find(
        (item) => item.x >= CODE_COLUMN_MAX && item.x < SITE_COLUMN.min && CLERK.test(item.str),
      );
      const clerk = clerkItem === undefined ? null : CLERK.exec(clerkItem.str);
      const site = entry
        .filter((item) => item.x >= SITE_COLUMN.min && item.x < SITE_COLUMN.max)
        .map((item) => item.str)
        .join('');
      const updated = entry.find((item) => item.x >= DATE_COLUMN_MIN && DATE.test(item.str));
      let unitName: string | null = null;
      let unitKind: DirectoryUnitKind | null = null;
      let county: string | null = null;
      if (kind === 'county') {
        unitName = COUNTY_ANCHOR.exec(anchor.str)?.[1] ?? null;
        unitKind = 'county';
      } else {
        const match = /^(TOWN|VILLAGE|CITY) OF (.+?)\s*-\s*(.+?) COUNTY$/u.exec(nameText);
        if (match !== null) {
          unitKind = KINDS[match[1] ?? ''] ?? null;
          unitName = match[2] ?? null;
          county = match[3] ?? null;
        }
      }
      const holder = clerk === null ? null : holderName(clerk[2] ?? '');
      if (unitName === null || clerk === null || holder === null) {
        unread.push(kind === 'county' ? anchor.str : nameText);
        return;
      }
      const unitSite = officialUrl(site === '' ? null : site);
      rows.push(
        directoryRow({
          directory: WI_WEC_CLERKS.key,
          unit: { state: 'WI', name: unitName, kind: unitKind, county },
          officeTitle: clerk[1] ?? null,
          holder,
          unitSite,
          sourceUrl: source.sourceUrl,
          quote: words(
            `${kind === 'county' ? anchor.str : nameText} ${clerkItem?.str ?? ''} ${site}`,
          ),
          readOn: source.readOn,
          asOf: (updated === undefined ? null : isoDate(updated.str)) ?? source.asOf,
        }),
      );
    });
  }
  return { rows, unread };
}

/** Reads the directory page and both reports, each live or from its latest capture. */
export async function readWisconsinClerks(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = WI_WEC_CLERKS.key;
  const readItems = deps.pdfItems ?? pdfItems;
  const page = await fetchOrMirror(ctx, WI_DIRECTORY_PAGE, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'WI',
  });
  if (page.body.kind !== 'ok') return readFailure(key, page.body);
  // A capture keeps the page's own links, which resolve on the page's own address.
  const base = page.capture === null ? page.body.finalUrl : WI_DIRECTORY_PAGE;
  const reports = findClerkReports(Buffer.from(page.body.bytes).toString('utf8'), base);
  if (reports.length === 0) return { kind: 'not_found', directory: key, url: WI_DIRECTORY_PAGE };
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;
  for (const report of reports) {
    const file = await fetchOrMirror(ctx, report.url, {
      class: 'adapter',
      maxBytes: PDF_MAX_BYTES,
      state: 'WI',
    });
    if (file.body.kind === 'deferred') return readFailure(key, file.body);
    if (file.body.kind === 'refused') {
      refused.push(report.url);
      continue;
    }
    if (file.body.kind === 'fetch_error') {
      failed.push(report.url);
      continue;
    }
    let pages: PdfItem[][];
    try {
      pages = await readItems(file.body.bytes);
    } catch {
      failed.push(report.url);
      continue;
    }
    documents += 1;
    const parsed = parseClerkReport(pages, report.kind, {
      sourceUrl: file.capture?.url ?? file.body.finalUrl,
      readOn: ctx.today,
      asOf: file.capture === null ? null : file.capture.capturedAt.slice(0, 10),
    });
    if (parsed.rows.length === 0) failed.push(report.url);
    rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }
  const clean = cleanRows(rows);
  const unreadLines = withoutContact(unread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
