// Reader for official Wisconsin municipal and school district Type A Spring Election Notices
// (Wis. Stat. § 10.01(2)(a)) and Notifications of Noncandidacy (Form EL-163, Wis. Stat.
// §§ 8.10(2)(am), 120.06(6)(b)3) published directly on official local government websites.
//
// Delegates parsing, clerk-signature exclusion, school-vs-municipality disambiguation, April/May
// 2027 term-end resolution, and in-memory PII stripping to `extractWisconsinSpringNotice` in
// `pipeline/sources/statutory-notices.ts`.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import { extractText, getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  WI_SPRING_2027_ELECTION_DATE,
  extractWisconsinSpringNotice,
} from '../statutory-notices.ts';
import type {
  WisconsinNoncandidacyFiling,
  WisconsinSpringNoticeExtraction,
  WisconsinTypeASeat,
  WisconsinTypeAUnit,
} from '../statutory-notices.ts';
import { streamTransient } from './batch23-shared.ts';
import { cleanRows, countsOf, directoryRow, holderName, readFailure } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['wi-type-a-spring-notices'] as const;

export const WI_SPRING_NOTICES_FILE = 'wi-spring-notices.json';

const WiSpringNoticeSiteSchema = z.strictObject({
  censusKey: z.string().regex(/^census:\d+$/u),
  state: z.literal('WI'),
  county: z.string().min(1),
  unitKind: z.enum(['city', 'village', 'town', 'school']),
  unitName: z.string().min(1),
  format: z.enum(['html', 'pdf']),
  noticeUrl: z.url().startsWith('https://'),
  mentionsNoncandidacy: z.boolean(),
});

export const WiSpringNoticesRegistrySchema = z.array(WiSpringNoticeSiteSchema).min(1);

export type WiSpringNoticeSite = z.infer<typeof WiSpringNoticeSiteSchema>;

export const WI_TYPE_A_SPRING_NOTICES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WI',
  name: 'Wisconsin Municipal and School District Type A Spring Election and Noncandidacy Notices',
  publisher: 'Wisconsin towns, villages, cities, and school districts',
  url: 'https://www.townofelba.com/news-and-notices/notice-of-spring-election-town-of-elba/',
  hosts: [],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: ['officeTitle', 'seat', 'holder', 'termEnd', 'termYears', 'selection'],
  notes:
    'Reads official Wisconsin Type A Spring Election notices and Form EL-163 Notifications of Noncandidacy directly from verified municipal and school district websites. Strips contact PII in memory, excludes bottom clerk signatures and staff clerks, and keeps sitting incumbents in place until April 2027 even when noncandidacy is filed.',
};

/** Loads the verified Wisconsin municipal and school spring-notice registry from `data/wi-spring-notices.json`. */
export async function loadWiSpringNoticeSites(
  dir: string = dataDir(),
): Promise<readonly WiSpringNoticeSite[]> {
  const raw = await readFile(join(dir, WI_SPRING_NOTICES_FILE), 'utf8');
  return Object.freeze(WiSpringNoticesRegistrySchema.parse(JSON.parse(raw) as unknown));
}

function toDirectoryUnitKind(kind: WiSpringNoticeSite['unitKind']): DirectoryUnitKind {
  switch (kind) {
    case 'city':
      return 'city';
    case 'village':
      return 'village';
    case 'town':
      return 'town';
    case 'school':
      return 'school_district';
  }
}

/** Extracts line-preserved plain text from a municipal or school notice HTML document. */
export function extractHtmlNoticeText(html: string): string {
  const $ = load(html);
  $('script, style, noscript, nav, footer').remove();
  $('br, p, div, tr, li, h1, h2, h3, h4, h5, h6').each((_, el) => {
    $(el).append('\n');
  });
  $('td, th').each((_, el) => {
    $(el).append(' \t ');
  });
  return $.root()
    .text()
    .replace(/\u00a0/gu, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/gu, ' ').trim())
    .filter((line) => line !== '')
    .join('\n');
}

/** Extracts plain text from a PDF notice byte buffer using `unpdf`. */
export async function extractPdfNoticeText(bytes: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(bytes);
  const extracted = await extractText(pdf, { mergePages: true });
  return Array.isArray(extracted.text) ? extracted.text.join('\n') : extracted.text;
}

function isPdfBytes(bytes: Uint8Array, contentType: string | null): boolean {
  if (contentType !== null && contentType.toLowerCase().includes('pdf')) return true;
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  );
}

function seatToDirectoryRow(
  site: WiSpringNoticeSite,
  seat: WisconsinTypeASeat,
  readOn: string,
  electionDate: string | null,
): DirectoryRow | null {
  const holder = seat.vacant || seat.incumbent === null ? null : holderName(seat.incumbent);
  if (!seat.vacant && holder === null) return null;
  const seatSummary = seat.seatLabel !== null ? `${seat.office} (${seat.seatLabel})` : seat.office;
  const quote = seat.vacant
    ? `${seatSummary}: Vacant (Spring Election ${electionDate ?? WI_SPRING_2027_ELECTION_DATE})`
    : `${seatSummary}: ${holder?.full ?? ''} (term ends ${seat.termEndDate ?? '2027-04'})`;
  return directoryRow({
    directory: SOURCE_IDS[0],
    unit: {
      state: 'WI',
      county: site.county,
      kind: toDirectoryUnitKind(site.unitKind),
      name: site.unitName,
    },
    officeTitle: seat.office,
    seat: seat.seatLabel,
    holder,
    termEnd: seat.termEndDate,
    termYears: seat.termYears,
    selection: 'elected',
    electionMonth: 4,
    electionYears: electionDate !== null ? [Number(electionDate.slice(0, 4))] : [2027],
    sourceUrl: site.noticeUrl,
    quote,
    readOn,
  });
}

export type ParsedWiSpringSiteNotice = {
  readonly site: WiSpringNoticeSite;
  readonly extraction: WisconsinSpringNoticeExtraction;
  readonly rows: readonly DirectoryRow[];
  readonly noncandidacyFilings: readonly WisconsinNoncandidacyFiling[];
};

/**
 * Parses extracted notice text for one verified Wisconsin unit into `DirectoryRow`s (Type A
 * incumbents & explicit vacant seats) plus structured EL-163 noncandidacy filings (which flag
 * upcoming April 2027 open races without emptying the current seat before April 2027).
 */
export function parseWiSpringSiteNoticeText(
  site: WiSpringNoticeSite,
  rawText: string,
  readOn: string,
): ParsedWiSpringSiteNotice {
  const fallbackUnit: WisconsinTypeAUnit = { kind: site.unitKind, name: site.unitName };
  const extraction = extractWisconsinSpringNotice(rawText, { fallbackUnit });

  const rows: DirectoryRow[] = [];
  for (const notice of extraction.typeANotices) {
    // Guard against a municipal site inadvertently hosting a school district notice
    if (notice.isSchoolNotice && site.unitKind !== 'school') continue;
    for (const seat of notice.seats) {
      const row = seatToDirectoryRow(site, seat, readOn, notice.electionDate);
      if (row !== null) rows.push(row);
    }
  }

  const noncandidacyFilings: WisconsinNoncandidacyFiling[] = [];
  for (const nc of extraction.noncandidacyNotices) {
    if (nc.isSchoolNotice && site.unitKind !== 'school') continue;
    noncandidacyFilings.push(...nc.filings);
  }

  return {
    site,
    extraction,
    rows: cleanRows(rows).rows,
    noncandidacyFilings,
  };
}

/**
 * Fetches and parses the verified Wisconsin municipal and school spring-election notices.
 * Respects per-host robots.txt via `streamTransient`, never persists raw pages to storage,
 * skips refused or failed hosts cleanly without clearing prior data, and strips all personal
 * contact data in memory.
 */
export async function readWiSpringNotices(
  ctx: RunContext,
  sites?: readonly WiSpringNoticeSite[],
): Promise<DirectoryRead> {
  const catalog = sites ?? (await loadWiSpringNoticeSites());
  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const decoder = new TextDecoder('utf-8');
  let pagesRead = 0;

  for (const site of catalog) {
    const res = await streamTransient(ctx, site.noticeUrl, 'WI', 6_000_000);
    if (res.kind === 'refused') {
      refused.push(site.noticeUrl);
      continue;
    }
    if (res.kind !== 'ok') {
      failed.push(site.noticeUrl);
      continue;
    }
    pagesRead += 1;

    let text: string;
    try {
      text =
        site.format === 'pdf' || isPdfBytes(res.bytes, null)
          ? await extractPdfNoticeText(res.bytes)
          : extractHtmlNoticeText(decoder.decode(res.bytes));
    } catch {
      failed.push(site.noticeUrl);
      continue;
    }

    const parsed = parseWiSpringSiteNoticeText(site, text, ctx.today);
    allRows.push(...parsed.rows);
  }

  if (pagesRead === 0 && failed.length > 0 && refused.length === 0) {
    return readFailure(SOURCE_IDS[0], {
      kind: 'fetch_error',
      url: catalog[0]?.noticeUrl ?? WI_TYPE_A_SPRING_NOTICES.url,
    });
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory: SOURCE_IDS[0],
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pagesRead, cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
