// New York sitting elected County Sheriffs from the New York State Sheriffs' Association (NYSSA)
// directory (`nysheriffs.org/sheriffs/`). Under N.Y. Const. art. XIII, § 13, each of New York's
// 57 counties outside New York City elects a Sheriff (the five NYC boroughs share an appointed
// City Sheriff and are excluded here).
//
// Reads only the sheriff title (`p.title`), county caption (`p.caption`), and external official
// office website link (`href`) from each `.gallery-item` card; undersheriff lines and contact
// fields are never parsed or retained.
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

export const SOURCE_IDS = ['ny-nyssa-sheriffs'] as const;

export const NY_NYSSA_SHERIFFS_URL = 'https://nysheriffs.org/sheriffs/';
export const NY_ELECTED_SHERIFF_MIN = 55;

/** The five New York City counties, which share an appointed City Sheriff rather than electing a county sheriff. */
const NYC_APPOINTED_COUNTIES: ReadonlySet<string> = new Set([
  'bronx county',
  'kings county',
  'new york county',
  'queens county',
  'richmond county',
]);

export const NY_NYSSA_SHERIFFS: DirectorySource = {
  key: 'ny-nyssa-sheriffs',
  state: 'NY',
  name: "New York State Sheriffs' Association Directory",
  publisher: "New York State Sheriffs' Association",
  url: NY_NYSSA_SHERIFFS_URL,
  hosts: ['nysheriffs.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'officePage', 'selection'],
  notes:
    'Single-page public directory of sitting New York county sheriffs published by NYSSA. Excludes the five New York City boroughs (appointed NYC Sheriff) and reads only county name, sheriff name, and official office URL; no contact fields are parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const SHERIFF_PREFIX_RE = /^(?:Sheriff|Hon(?:orable)?\.?)\s+/iu;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|undersheriff|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a New York NYSSA sheriff row to its canonical NY county template title. */
export function nyNyssaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (NYC_APPOINTED_COUNTIES.has(unitName.toLowerCase())) return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function officialOfficeUrl(raw: string): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (host === 'nysheriffs.org' || host.endsWith('.nysheriffs.org')) return null;
  return url;
}

/**
 * Parses the New York State Sheriffs' Association directory HTML into `DirectoryRow` entries.
 * Excludes the five NYC boroughs (appointed sheriff) and returns null if gallery items are missing,
 * have duplicate counties, or yield fewer than `minExpected` counties.
 */
export function parseNyNyssaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = NY_ELECTED_SHERIFF_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const items = $('a.gallery-item').toArray();
  if (items.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of items) {
    const item = $(el);
    const titleRaw = words(item.find('p.title').first().text());
    const captionRaw = words(item.find('p.caption').first().text());
    const countyMatch = COUNTY_NAME_RE.exec(captionRaw);
    if (countyMatch === null) {
      unread.push(`invalid_county:${captionRaw}`);
      continue;
    }
    const countyName = `${words(countyMatch[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (NYC_APPOINTED_COUNTIES.has(key)) continue;
    if (seen.has(key)) return null;
    seen.add(key);

    const cleanedName = words(titleRaw.replace(SHERIFF_PREFIX_RE, ''));
    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unread.push(`${countyName} | ${titleRaw}`);
      continue;
    }
    const holder = holderName(cleanedName);
    if (holder === null || hasUnsafeComma(cleanedName, holder)) {
      unread.push(`${countyName} | ${titleRaw}`);
      continue;
    }

    const href = words(item.attr('href') ?? '');
    const officePage = officialOfficeUrl(href);

    rows.push(
      directoryRow({
        directory: NY_NYSSA_SHERIFFS.key,
        unit: { state: 'NY', name: countyName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        officePage,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | ${titleRaw}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the New York State Sheriffs' Association directory through the fetcher. */
export async function readNyNyssaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NY_NYSSA_SHERIFFS.key;
  const file = await fetchBody(ctx, NY_NYSSA_SHERIFFS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NY',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNyNyssaSheriffsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
