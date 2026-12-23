// Kansas sitting elected County Sheriffs from the Kansas Sheriffs' Association (KSA) County Map
// and Sheriff Directory (`https://www.kansassheriffs.org/county_map/`). Under K.S.A. § 19-801a,
// each of Kansas's 105 counties (except Riley County's consolidated police department) elects a
// County Sheriff to a four-year term.
//
// Reads the county link index from `/county_map/` and parses only the county heading (`h1.ptitles`)
// and sheriff line (`<Name> • <County> County Sheriff`) plus official sheriff website link on each
// county detail page; addresses, phone/fax numbers, and jail staff are never parsed or retained.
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

export const SOURCE_IDS = ['ks-ksa-sheriffs'] as const;

export const KS_KSA_MAP_URL = 'https://www.kansassheriffs.org/county_map/';
export const KS_KSA_MIN_COUNTIES = 95;

export const KS_KSA_SHERIFFS: DirectorySource = {
  key: 'ks-ksa-sheriffs',
  state: 'KS',
  name: "Kansas Sheriffs' Association County Map & Sheriff Directory",
  publisher: "Kansas Sheriffs' Association",
  url: KS_KSA_MAP_URL,
  hosts: ['www.kansassheriffs.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'officePage'],
  notes:
    "Official Kansas Sheriffs' Association directory covering Kansas's 105 counties. Reads only county names, sitting Sheriff names, and official sheriff office URLs; addresses, phones, faxes, and jail staff are ignored.",
};

const MAX_BYTES = 500_000;
const COUNTY_LINK_RE = /^county\/(\d+)$/iu;
const COUNTY_TITLE_RE = /^([A-Za-z][A-Za-z .'-]{1,30})\s+County,\s*Kansas$/iu;
const SHERIFF_LINE_RE = /^(.+?)\s*[•·\-–—]\s*([A-Za-z][A-Za-z .'-]{1,30})\s+County\s+Sheriff$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county|director|police|chief|administrator)\b/iu;
const IsoDateSchema = z.iso.date();

/** Maps a Kansas KSA sheriff row to its canonical KS county template title. */
export function ksKsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Extracts all unique `county/<id>` detail page URLs from the KSA county map index HTML. */
export function parseKsKsaIndexLinks(html: string, baseUrl: string = KS_KSA_MAP_URL): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const urls: string[] = [];

  $('a[href]').each((_, el) => {
    const href = words($(el).attr('href') ?? '');
    const m = COUNTY_LINK_RE.exec(href);
    if (m === null) return;
    const abs = new URL(href, baseUrl).href;
    if (seen.has(abs)) return;
    seen.add(abs);
    urls.push(abs);
  });
  return urls;
}

function validSheriffUrl(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (
    host === 'kansassheriffs.org' ||
    host.endsWith('.kansassheriffs.org') ||
    host === 'maps.google.com' ||
    host === 'google.com' ||
    host === 'facebook.com' ||
    host.endsWith('.facebook.com')
  ) {
    return null;
  }
  return url;
}

/** Parses one KSA county detail page into a sitting County Sheriff `DirectoryRow`. */
export function parseKsKsaCountyHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly row: DirectoryRow | null; readonly unread: string | null } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { row: null, unread: null };
  const $ = load(html);

  const heading = words($('h1.ptitles, h1').first().text());
  const hm = COUNTY_TITLE_RE.exec(heading);
  const headingCounty = hm?.[1] !== undefined ? `${words(hm[1])} County` : null;

  let countyName = headingCounty;
  let rawName: string | null = null;
  for (const el of $('main strong, main p').toArray()) {
    const text = words($(el).text());
    const m = SHERIFF_LINE_RE.exec(text);
    if (m?.[1] === undefined || m[2] === undefined) continue;
    rawName = words(m[1]).replace(/^Sheriff\s+/iu, '');
    countyName = countyName ?? `${words(m[2])} County`;
    break;
  }

  if (countyName === null || rawName === null) {
    return { row: null, unread: `${countyName ?? 'unknown'} | sheriff_not_found` };
  }
  if (BLOCKED_NAME_RE.test(rawName)) {
    return { row: null, unread: `${countyName} | ${rawName}` };
  }
  const holder = holderName(rawName);
  if (holder === null || hasUnsafeComma(rawName, holder)) {
    return { row: null, unread: `${countyName} | ${rawName}` };
  }

  let officePage: string | null = null;
  $('main p').each((_, p) => {
    const pText = words($(p).text());
    if (!/^Visit\s+Us\s+At\s*:/iu.test(pText)) return;
    const href = $(p).find('a[href]').first().attr('href');
    officePage = validSheriffUrl(href);
  });

  return {
    row: directoryRow({
      directory: KS_KSA_SHERIFFS.key,
      unit: { state: 'KS', name: countyName, kind: 'county', county: null },
      officeTitle: 'Sheriff',
      holder,
      selection: 'elected',
      officePage,
      sourceUrl: source.sourceUrl,
      quote: `${holder.full} | ${countyName} Sheriff`,
      readOn: source.readOn,
    }),
    unread: null,
  };
}

/** Fetches the KSA county index and parses all Kansas county sheriff pages. */
export async function readKsKsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = KS_KSA_SHERIFFS.key;
  const indexFile = await fetchBody(ctx, KS_KSA_MAP_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'KS',
  });
  if (indexFile.kind !== 'ok') return readFailure(directory, indexFile);

  const indexHtml = new TextDecoder('utf-8').decode(indexFile.bytes);
  const countyUrls = parseKsKsaIndexLinks(indexHtml, indexFile.finalUrl);
  if (countyUrls.length < KS_KSA_MIN_COUNTIES) {
    return { kind: 'format', directory, url: indexFile.finalUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const seenCounties = new Set<string>();
  let documents = 1;

  for (const url of countyUrls) {
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'KS',
    });
    if (file.kind !== 'ok') {
      if (file.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseKsKsaCountyHtml(html, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.row !== null) {
      const key = parsed.row.unit.name.toLowerCase();
      if (!seenCounties.has(key)) {
        seenCounties.add(key);
        rows.push(parsed.row);
      }
    } else if (parsed.unread !== null) {
      unread.push(parsed.unread);
    }
  }

  const clean = cleanRows(rows);
  if (clean.rows.length < KS_KSA_MIN_COUNTIES) {
    return { kind: 'format', directory, url: KS_KSA_MAP_URL };
  }
  clean.rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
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
