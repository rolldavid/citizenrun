// New Jersey sitting elected County Sheriffs, County Surrogates, and County Registers of Deeds
// and Mortgages from the Constitutional Officers Association of New Jersey (COANJ) member lists
// (`coanj.com/member-list/sheriffs/`, `/surrogates/`, `/registers/`). Under N.J. Const. art. VII,
// § II, ¶ 2, each of New Jersey's 21 counties elects a Sheriff (3-year term) and Surrogate (5-year
// term), and qualifying counties also elect a Register of Deeds and Mortgages (5-year term).
//
// Reads only the officer's name (`<strong>`), county-and-office label, and optional official office
// link (`officePage`); street addresses, phone numbers, and email addresses are never parsed or
// retained.
import { load } from 'cheerio';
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

export const SOURCE_IDS = ['nj-coanj-officers'] as const;

export const NJ_COANJ_SHERIFFS_URL = 'https://coanj.com/member-list/sheriffs/';
export const NJ_COANJ_SURROGATES_URL = 'https://coanj.com/member-list/surrogates/';
export const NJ_COANJ_REGISTERS_URL = 'https://coanj.com/member-list/registers/';

export const NJ_COANJ_PAGES = [
  {
    url: NJ_COANJ_SHERIFFS_URL,
    officeTitle: 'Sheriff',
    termYears: 3,
    minExpected: 19,
  },
  {
    url: NJ_COANJ_SURROGATES_URL,
    officeTitle: 'Surrogate',
    termYears: 5,
    minExpected: 19,
  },
  {
    url: NJ_COANJ_REGISTERS_URL,
    officeTitle: 'Register of Deeds and Mortgages',
    termYears: 5,
    minExpected: 2,
  },
] as const;

export const NJ_COANJ_OFFICERS: DirectorySource = {
  key: 'nj-coanj-officers',
  state: 'NJ',
  name: 'Constitutional Officers Association of New Jersey Member Directories',
  publisher: 'Constitutional Officers Association of New Jersey',
  url: NJ_COANJ_SHERIFFS_URL,
  hosts: ['coanj.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'termYears', 'officePage'],
  notes:
    'Public statewide directories of sitting elected New Jersey County Sheriffs (21 counties), County Surrogates (21 counties), and County Registers published by COANJ. Reads only officer names, counties, and official office URLs; addresses, phones, and emails are dropped at parse.',
};

const MAX_BYTES = 1_000_000;
const COUNTY_OFFICE_RE =
  /^([A-Za-z][A-Za-z .'-]{1,25})\s+County\s+(?:Sheriff|Surrogate|Register(?:\s+of\s+Deeds(?:\s+and\s+Mortgages)?)?)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|surrogate|register|county)\b/iu;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'coanj.com',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function officialNjOfficeUrl(raw: string | undefined): string | null {
  if (raw === undefined || raw.trim() === '' || /^mailto:/iu.test(raw.trim())) return null;
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

/**
 * Parses one COANJ member-list page (Sheriffs, Surrogates, or Registers) into `DirectoryRow`
 * entries. Handles both table cells (`td`) and paragraph blocks (`p`).
 */
export function parseNjCoanjPageHtml(
  html: string,
  page: {
    readonly officeTitle: string;
    readonly termYears: number;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
  minExpected: number,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(page.readOn).success) return null;
  const $ = load(html);
  const content = $('.td-page-content').first();
  const root = content.length > 0 ? content : $('body');

  const tableCells = root.find('table td').toArray();
  const blocks = tableCells.length > 0 ? tableCells : root.find('p').toArray();
  if (blocks.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of blocks) {
    const block = $(el);
    const blockHtml = block.html() ?? '';
    const lines = blockHtml
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<span>${part}</span>`).text()))
      .filter((line) => line !== '');
    if (lines.length < 2) continue;

    let countyMatch: RegExpExecArray | null = null;
    let countyIdx = -1;
    for (let i = 1; i < Math.min(lines.length, 4); i += 1) {
      const m = COUNTY_OFFICE_RE.exec(lines[i] ?? '');
      if (m !== null) {
        countyMatch = m;
        countyIdx = i;
        break;
      }
    }
    if (countyMatch === null || countyIdx < 1) continue;

    const countyName = `${words(countyMatch[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const rawName = words(lines[countyIdx - 1] ?? '').replace(/^(?:Hon\.?|Sheriff)\s+/iu, '');
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    const officeLink = block
      .find('a[href]')
      .filter((_, a) => COUNTY_OFFICE_RE.test(words($(a).text())))
      .first()
      .attr('href');
    const officePage = officialNjOfficeUrl(officeLink);

    rows.push(
      directoryRow({
        directory: NJ_COANJ_OFFICERS.key,
        unit: { state: 'NJ', name: countyName, kind: 'county', county: null },
        officeTitle: page.officeTitle,
        holder,
        selection: 'elected',
        termYears: page.termYears,
        officePage,
        sourceUrl: page.sourceUrl,
        quote: `${countyName} — ${page.officeTitle}: ${holder.full}`,
        readOn: page.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the COANJ Sheriffs, Surrogates, and Registers pages through the fetcher. */
export async function readNjCoanjOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NJ_COANJ_OFFICERS.key;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  let fetched = 0;

  for (const page of NJ_COANJ_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'NJ',
    });
    if (file.kind !== 'ok') return readFailure(directory, file);
    fetched += 1;

    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseNjCoanjPageHtml(
      html,
      {
        officeTitle: page.officeTitle,
        termYears: page.termYears,
        sourceUrl: file.finalUrl,
        readOn: ctx.today,
      },
      page.minExpected,
    );
    if (parsed === null || parsed.rows.length === 0) {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()),
  );
  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, fetched, clean.droppedContact, allUnread.length),
    refused: [],
    failed: [],
    unreadLines: allUnread,
  };
}
