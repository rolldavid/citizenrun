// Maryland sitting elected County and Baltimore City Sheriffs plus official Sheriff office
// websites from the Maryland Sheriffs' Association (`www.mdsheriffs.org/meet-the-sheriffs`).
// Under Md. Const. art. IV, § 44, each of Maryland's 23 counties and the independent City of
// Baltimore elects a Sheriff for a four-year term.
//
// Reads only the Sheriff name, jurisdiction line, and official office website link from each
// profile block; contains no personal contact information.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['md-msa-sheriffs'] as const;

export const MD_MSA_DIRECTORY_URL = 'https://www.mdsheriffs.org/meet-the-sheriffs';
export const MD_JURISDICTION_COUNT = 24;

export const MD_MSA_SHERIFFS: DirectorySource = {
  key: 'md-msa-sheriffs',
  state: 'MD',
  name: "Maryland Sheriffs' Association Meet The Sheriffs Directory",
  publisher: "Maryland Sheriffs' Association",
  url: MD_MSA_DIRECTORY_URL,
  hosts: ['www.mdsheriffs.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: MD_MSA_DIRECTORY_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'officePage', 'selection'],
  notes:
    'Public statewide directory of sitting elected Sheriffs and official Sheriff office websites across all 23 Maryland counties and Baltimore City.',
};

const MAX_BYTES = 500_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|sheriff|county|n\/a)\b/iu;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'mdsheriffs.org',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'google.com',
]);

const SPECIAL_MD_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  "PRINCE GEORGE'S": "Prince George's",
  'PRINCE GEORGES': "Prince George's",
  "QUEEN ANNE'S": "Queen Anne's",
  'QUEEN ANNES': "Queen Anne's",
  "ST. MARY'S": "St. Mary's",
  "ST MARY'S": "St. Mary's",
  'ST. MARYS': "St. Mary's",
});

const IsoDateSchema = z.iso.date();

/** Normalizes a Maryland sheriff jurisdiction line into canonical county or Baltimore City form. */
export function normalizeMdJurisdiction(
  raw: string,
): { readonly name: string; readonly kind: 'county' | 'city' } | null {
  const cleaned = words(raw).replace(/[’`]/gu, "'");
  if (/^Baltimore City$/iu.test(cleaned)) {
    return { name: 'Baltimore', kind: 'city' };
  }
  const match = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu.exec(cleaned);
  if (match === null) return null;
  const base = words(match[1] ?? '');
  const special = SPECIAL_MD_COUNTIES[base.toUpperCase()];
  return { name: `${special ?? base} County`, kind: 'county' };
}

/** Maps a Maryland MSA Sheriff row to its canonical Maryland template office title. */
export function mdMsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (unitName === 'Baltimore') return 'Sheriff of Baltimore City';
  if (!/^[A-Za-z][A-Za-z .'-]{1,35} County$/u.test(unitName)) return null;
  return `Sheriff of ${unitName}`;
}

function validatedOfficeUrl(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Maryland Sheriffs' Association Meet The Sheriffs HTML page into `DirectoryRow`
 * entries across Maryland's 23 counties and Baltimore City.
 */
export function parseMdMsaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minJurisdictions = 20,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const p of $('p').toArray()) {
    const pHtml = $(p).html() ?? '';
    if (!/\bSheriff\b/iu.test(pHtml)) continue;
    const lines = pHtml
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(part).text()))
      .filter((part) => part !== '');

    const sheriffIdx = lines.findIndex((line) => /^Sheriff\s+/iu.test(line));
    if (sheriffIdx < 0) continue;

    const rawName = (lines[sheriffIdx] ?? '')
      .replace(/^Sheriff\s+/iu, '')
      .replace(/\s+,/gu, ',')
      .trim();

    let unit: { readonly name: string; readonly kind: 'county' | 'city' } | null = null;
    for (let j = sheriffIdx + 1; j < lines.length; j++) {
      unit = normalizeMdJurisdiction(lines[j] ?? '');
      if (unit !== null) break;
    }
    if (unit === null) continue;

    const unitKey = `${unit.kind}|${unit.name.toLowerCase()}`;
    if (seen.has(unitKey)) return null;
    seen.add(unitKey);

    if (rawName === '' || BLOCKED_NAME.test(rawName)) continue;

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${unit.name} | ${rawName}`);
      continue;
    }

    const officePage = validatedOfficeUrl($(p).find('a[href]').first().attr('href'));

    rows.push(
      directoryRow({
        directory: MD_MSA_SHERIFFS.key,
        unit: { state: 'MD', name: unit.name, kind: unit.kind, county: null },
        officeTitle: 'Sheriff',
        holder,
        officePage,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(
          `${unit.kind === 'city' ? 'Baltimore City' : unit.name} | Sheriff | ${rawName}`,
        ),
        readOn: source.readOn,
      }),
    );
  }

  if (seen.size < minJurisdictions) return null;

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.unit.kind ?? '', b.unit.kind ?? ''),
  );
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Maryland Sheriffs' Association Meet The Sheriffs directory through the fetcher. */
export async function readMdMsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MD_MSA_SHERIFFS.key;
  const file = await fetchBody(ctx, MD_MSA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MD',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMdMsaSheriffsHtml(html, {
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
