// Pennsylvania sitting elected District Attorneys from the Pennsylvania District Attorneys
// Association (PDAA) District Attorneys Directory (`www.pdaa.org/da-directory/`). Under Pa. Const.
// art. IX, § 4, each of Pennsylvania's 67 counties elects a District Attorney for a four-year term.
//
// Reads only the `<h3>` prosecutor name and `<strong>` county heading inside each `.districtBox`
// entry across the paginated directory pages (7 pages covering all 67 counties); street addresses
// and phone numbers are never parsed or retained.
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
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['pa-pdaa-attorneys'] as const;

export const PA_PDAA_DIRECTORY_URL = 'https://www.pdaa.org/da-directory/';
export const PA_COUNTY_MIN = 64;
const MAX_PAGES = 12;

export const PA_PDAA_ATTORNEYS: DirectorySource = {
  key: 'pa-pdaa-attorneys',
  state: 'PA',
  name: 'Pennsylvania District Attorneys Association Directory',
  publisher: 'Pennsylvania District Attorneys Association',
  url: PA_PDAA_DIRECTORY_URL,
  hosts: ['www.pdaa.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.pdaa.org/privacy-policy/',
    sentence:
      'The PDAA Privacy Policy addresses visitor privacy with no restriction on automated reading or reuse of published district attorney listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Paginated public directory of all 67 elected Pennsylvania district attorneys published by PDAA. Reads only the county name and district attorney name in each .districtBox card; street addresses and phone numbers are never parsed or retained.',
};

const MAX_BYTES = 1_000_000;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,40})\s+County$/iu;
const HONORIFIC_RE = /^(?:The\s+)?Hon(?:orable)?\.?\s+/iu;
const CREDENTIAL_RE = /,?\s+(?:Esq\.?|Esquire)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|district\s+attorney|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a Pennsylvania PDAA district attorney row to its canonical PA county template title. */
export function paPdaaAttorneyTitle(unitName: string, role: string): string | null {
  if (role !== 'District Attorney') return null;
  if (unitName === 'Philadelphia County') return 'Philadelphia District Attorney';
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} District Attorney`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Reads `data-max-pages` from the PDAA directory pagination button on page 1. */
export function maxPaPdaaPages(html: string): number {
  const $ = load(html);
  const raw = $('#loadmore-directory').attr('data-max-pages') ?? '';
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 1) return 1;
  return Math.min(parsed, MAX_PAGES);
}

/** Parses one HTML page of the PDAA District Attorneys Directory into `DirectoryRow` entries. */
export function parsePaPdaaPageHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const boxes = $('div.districtBox').toArray();
  if (boxes.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of boxes) {
    const box = $(el);
    const nameLine = words(box.find('aside.districtText h3').first().text());
    const countyRaw = words(box.find('div.desc p strong').first().text());
    const countyMatch = COUNTY_NAME_RE.exec(countyRaw);
    if (countyMatch === null) {
      unread.push(`invalid_county:${countyRaw}`);
      continue;
    }
    const countyName = `${words(countyMatch[1] ?? '')} County`;

    const cleanedName = words(nameLine.replace(HONORIFIC_RE, '').replace(CREDENTIAL_RE, ''));
    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unread.push(`${countyName} | ${nameLine}`);
      continue;
    }
    const holder = holderName(cleanedName);
    if (holder === null || hasUnsafeComma(cleanedName, holder)) {
      unread.push(`${countyName} | ${nameLine}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: PA_PDAA_ATTORNEYS.key,
        unit: { state: 'PA', name: countyName, kind: 'county', county: null },
        officeTitle: 'District Attorney',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | ${nameLine}`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Reads all pages of the Pennsylvania PDAA District Attorneys Directory through the fetcher. */
export async function readPaPdaaAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_PDAA_ATTORNEYS.key;
  const first = await fetchBody(ctx, PA_PDAA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'PA',
  });
  if (first.kind !== 'ok') return readFailure(directory, first);

  const firstHtml = new TextDecoder('utf-8').decode(first.bytes);
  const totalPages = maxPaPdaaPages(firstHtml);
  const firstParsed = parsePaPdaaPageHtml(firstHtml, {
    sourceUrl: first.finalUrl,
    readOn: ctx.today,
  });
  if (firstParsed === null) return { kind: 'format', directory, url: first.finalUrl };

  const seen = new Set<string>();
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [...firstParsed.unread];
  for (const row of firstParsed.rows) {
    const key = row.unit.name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      allRows.push(row);
    }
  }

  let pagesRead = 1;
  for (let page = 2; page <= totalPages; page += 1) {
    const url = `${PA_PDAA_DIRECTORY_URL}page/${String(page)}/`;
    const res = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'PA',
    });
    if (res.kind !== 'ok') return readFailure(directory, res);
    pagesRead += 1;
    const html = new TextDecoder('utf-8').decode(res.bytes);
    const parsed = parsePaPdaaPageHtml(html, {
      sourceUrl: res.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) return { kind: 'format', directory, url: res.finalUrl };
    allUnread.push(...parsed.unread);
    for (const row of parsed.rows) {
      const key = row.unit.name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        allRows.push(row);
      }
    }
  }

  if (allRows.length + allUnread.length < PA_COUNTY_MIN) {
    return { kind: 'format', directory, url: first.finalUrl };
  }
  allRows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesRead, clean.droppedContact, allUnread.length),
    refused: [],
    failed: [],
    unreadLines: allUnread,
  };
}
