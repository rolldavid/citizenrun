// Wyoming sitting judges from the official Wyoming Judicial Branch (`www.wyocourts.gov`):
// - Wyoming Supreme Court (`/supreme-court/`)
// - Wyoming Chancery Court (`/court/chancery-court/`)
// - First through Ninth Judicial District Courts
// - First through Ninth Judicial District Circuit Courts
//
// Reads only judge headings and term expiration dates from `.judgeCard` / Supreme Court justice
// headings; omits clerk names, physical locations, mailing addresses, voice/fax numbers, and emails.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  isNonSittingJudicial,
  parseJudicialDate,
  parseJudicialHolder,
} from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wy-courts-judges'] as const;

export type WyCourtPage = {
  readonly url: string;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly kind: 'supreme' | 'trial';
};

/** All 20 official Wyoming Judicial Branch roster pages matching `data/templates/wy/courts.yaml`. */
export const WY_COURT_PAGES: readonly WyCourtPage[] = [
  {
    url: 'https://www.wyocourts.gov/supreme-court/',
    officeTitle: 'Justice of the Wyoming Supreme Court',
    bodyName: 'Wyoming Supreme Court',
    kind: 'supreme',
  },
  {
    url: 'https://www.wyocourts.gov/court/chancery-court/',
    officeTitle: 'Judge of the Chancery Court of the State of Wyoming',
    bodyName: 'Wyoming Chancery Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/district-court-1st-judicial-district-laramie-county/',
    officeTitle: 'Judge of the District Court, First Judicial District',
    bodyName: 'First Judicial District Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/district-court-2nd-judicial-district-albany-county/',
    officeTitle: 'Judge of the District Court, Second Judicial District',
    bodyName: 'Second Judicial District Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/district-court-3rd-judicial-district-sweetwater-county/',
    officeTitle: 'Judge of the District Court, Third Judicial District',
    bodyName: 'Third Judicial District Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/district-court-4th-judicial-district-sheridan-county/',
    officeTitle: 'Judge of the District Court, Fourth Judicial District',
    bodyName: 'Fourth Judicial District Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/district-court-5th-judicial-district-park-county/',
    officeTitle: 'Judge of the District Court, Fifth Judicial District',
    bodyName: 'Fifth Judicial District Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/district-court-6th-judicial-district-campbell-county/',
    officeTitle: 'Judge of the District Court, Sixth Judicial District',
    bodyName: 'Sixth Judicial District Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/district-court-7th-judicial-district-natrona-county/',
    officeTitle: 'Judge of the District Court, Seventh Judicial District',
    bodyName: 'Seventh Judicial District Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/district-court-8th-judicial-district-converse-county/',
    officeTitle: 'Judge of the District Court, Eighth Judicial District',
    bodyName: 'Eighth Judicial District Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/district-court-9th-judicial-district-fremont-county/',
    officeTitle: 'Judge of the District Court, Ninth Judicial District',
    bodyName: 'Ninth Judicial District Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/circuit-court-of-the-1st-judicial-district-laramie-county-state-of-wyoming-cheyenne/',
    officeTitle: 'Judge of the Circuit Court, First Judicial District',
    bodyName: 'First Judicial District Circuit Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/circuit-court-of-the-2nd-judicial-district-albany-county-state-of-wyoming-laramie/',
    officeTitle: 'Judge of the Circuit Court, Second Judicial District',
    bodyName: 'Second Judicial District Circuit Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/circuit-court-of-the-3rd-judicial-district-sweetwater-county-state-of-wyoming-rock-springs/',
    officeTitle: 'Judge of the Circuit Court, Third Judicial District',
    bodyName: 'Third Judicial District Circuit Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/circuit-court-of-the-4th-judicial-district-sheridan-county-state-of-wyoming-sheridan/',
    officeTitle: 'Judge of the Circuit Court, Fourth Judicial District',
    bodyName: 'Fourth Judicial District Circuit Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/circuit-court-of-the-5th-judicial-district-park-county-state-of-wyoming-cody/',
    officeTitle: 'Judge of the Circuit Court, Fifth Judicial District',
    bodyName: 'Fifth Judicial District Circuit Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/circuit-court-of-the-6th-judicial-district-campbell-county-state-of-wyoming-gillette/',
    officeTitle: 'Judge of the Circuit Court, Sixth Judicial District',
    bodyName: 'Sixth Judicial District Circuit Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/circuit-court-of-the-7th-judicial-district-natrona-county-state-of-wyoming-casper/',
    officeTitle: 'Judge of the Circuit Court, Seventh Judicial District',
    bodyName: 'Seventh Judicial District Circuit Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/circuit-court-of-the-8th-judicial-district-platte-county-state-of-wyoming-wheatland/',
    officeTitle: 'Judge of the Circuit Court, Eighth Judicial District',
    bodyName: 'Eighth Judicial District Circuit Court',
    kind: 'trial',
  },
  {
    url: 'https://www.wyocourts.gov/court/circuit-court-of-the-9th-judicial-district-fremont-county-state-of-wyoming-lander/',
    officeTitle: 'Judge of the Circuit Court, Ninth Judicial District',
    bodyName: 'Ninth Judicial District Circuit Court',
    kind: 'trial',
  },
];

export const WY_JUDGES: DirectorySource = {
  key: 'wy-courts-judges',
  state: 'WY',
  name: 'Wyoming Judicial Branch: Supreme, Chancery, District, and Circuit Court Judges',
  publisher: 'Wyoming Judicial Branch',
  url: WY_COURT_PAGES[0]?.url ?? 'https://www.wyocourts.gov/supreme-court/',
  hosts: ['www.wyocourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd'],
  notes:
    'Official Wyoming Judicial Branch directory covering the Supreme Court, Chancery Court, all 9 Judicial District Courts, and all 9 Circuit Courts. Reads only judge names and Term Expires metadata from .judgeCard blocks; omits clerk names, addresses, phones, and emails.',
};

const MAX_HTML_BYTES = 800_000;
const MIN_EXPECTED_JUDGES = 40;
const IsoDateSchema = z.iso.date();

/** Parses the Wyoming Supreme Court page or a Wyoming trial court `.judgeCard` page. */
export function parseWyCourtPage(
  html: string,
  page: WyCourtPage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  if (page.kind === 'supreme') {
    $('h2, h3, h4').each((_, el) => {
      const heading = words($(el).text());
      const match = /^(Chief Justice|Justice)\s+([A-Z][\p{L}.'’ -]{3,70})$/u.exec(heading);
      if (match === null) return;
      const role = match[1] ?? 'Justice';
      const rawName = words(match[2] ?? '');
      if (rawName.split(' ').length < 2) return;
      const holder = parseJudicialHolder(rawName);
      if (holder === null) {
        unread.push(`${page.bodyName} | ${heading}`);
        return;
      }
      const key = holder.full.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      rows.push(
        directoryRow({
          directory: WY_JUDGES.key,
          unit: { state: 'WY', name: 'Wyoming', kind: null, county: null },
          officeTitle: page.officeTitle,
          bodyName: page.bodyName,
          holder,
          role,
          sourceUrl: source.sourceUrl,
          quote: `${page.bodyName} | ${heading}`,
          readOn: source.readOn,
        }),
      );
    });
  } else {
    $('.judgeCard').each((_, card) => {
      const heading = words($(card).find('h2, h3, h4').first().text());
      if (heading === '' || isNonSittingJudicial(heading)) return;
      const holder = parseJudicialHolder(heading);
      if (holder === null) {
        unread.push(`${page.bodyName} | ${heading}`);
        return;
      }
      const key = holder.full.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);

      let termEnd: string | null = null;
      let termRaw = '';
      for (const p of $(card).find('p').toArray()) {
        const text = words($(p).text());
        const m = /^Term Expires:\s*(.+)$/iu.exec(text);
        if (m !== null && m[1] !== undefined) {
          termRaw = words(m[1]);
          const parsedDate = parseJudicialDate(termRaw);
          termEnd =
            parsedDate !== null && IsoDateSchema.safeParse(parsedDate).success ? parsedDate : null;
        }
      }

      rows.push(
        directoryRow({
          directory: WY_JUDGES.key,
          unit: { state: 'WY', name: 'Wyoming', kind: null, county: null },
          officeTitle: page.officeTitle,
          bodyName: page.bodyName,
          holder,
          termEnd,
          sourceUrl: source.sourceUrl,
          quote:
            termRaw === ''
              ? `${page.bodyName} | ${heading}`
              : `${page.bodyName} | ${heading} | Term Expires: ${termRaw}`,
          readOn: source.readOn,
        }),
      );
    });
  }

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Fetches and parses all 20 Wyoming Judicial Branch roster pages. */
export async function readWyJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WY_JUDGES.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  let documents = 0;

  for (const page of WY_COURT_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'WY',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseWyCourtPage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: WY_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: WY_JUDGES.url };
  }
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
