// South Dakota sitting elected County Sheriffs from the South Dakota Sheriffs' Association
// (SDSA) public County Sheriff directory (`www.southdakotasheriffs.org/county/index.html` and
// its 66 county pages). Under S.D. Const. art. IX, § 1 and SDCL § 7-12-1, each of South
// Dakota's 66 counties elects a Sheriff for a four-year term.
//
// Discovers county page links from the directory index, then reads only the `<h4>` heading
// (`<County> County Sheriff <br> <Name>`) from each county page; street addresses, phone
// numbers, and emails are never parsed or retained.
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

export const SOURCE_IDS = ['sd-sdsa-sheriffs'] as const;

export const SD_SDSA_INDEX_URL = 'https://www.southdakotasheriffs.org/county/index.html';
export const SD_SDSA_HOST = 'www.southdakotasheriffs.org';
export const SD_SDSA_MIN_COUNTIES = 58;

export const SD_SDSA_SHERIFFS: DirectorySource = {
  key: 'sd-sdsa-sheriffs',
  state: 'SD',
  name: "South Dakota Sheriffs' Association County Sheriff Directory",
  publisher: "South Dakota Sheriffs' Association",
  url: SD_SDSA_INDEX_URL,
  hosts: [SD_SDSA_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Public directory of all 66 South Dakota county sheriffs published by the South Dakota Sheriffs Association. Reads county links from county/index.html and only the h4 county/sheriff heading from each county page; addresses, phones, and emails are never parsed or retained.',
};

const MAX_BYTES = 500_000;
const SKIP_FILES: ReadonlySet<string> = new Set([
  'index.html',
  'about.html',
  'board.html',
  'events.html',
  'honorary_member.html',
  'contact.html',
]);
const SHERIFF_PREFIX_RE = /^(?:Sheriff|Hon(?:orable)?\.?)\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

const SD_COUNTY_OVERRIDES: ReadonlyMap<string, string> = new Map([
  ['bon homme', 'Bon Homme County'],
  ['charles mix', 'Charles Mix County'],
  ['fall river', 'Fall River County'],
  ['mccook', 'McCook County'],
  ['mc cook', 'McCook County'],
  ['mcpherson', 'McPherson County'],
  ['mc pherson', 'McPherson County'],
  ['oglala lakota', 'Oglala Lakota County'],
  ['shannon', 'Oglala Lakota County'],
]);

/** Canonical South Dakota County Sheriff template title (`<County> County Sheriff`). */
export function sdSdsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeSdCounty(raw: string): string | null {
  const stem = words(raw.replace(/\s+County$/iu, ''));
  if (stem === '') return null;
  const override = SD_COUNTY_OVERRIDES.get(stem.toLowerCase());
  if (override !== undefined) return override;
  if (!/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(stem)) return null;
  return `${stem} County`;
}

/** Extracts verified southdakotasheriffs.org county page URLs from county/index.html. */
export function parseSdSdsaIndexHtml(
  html: string,
): readonly { readonly county: string; readonly url: string }[] | null {
  const $ = load(html);
  const seen = new Set<string>();
  const results: { readonly county: string; readonly url: string }[] = [];

  for (const el of $('a[href]').toArray()) {
    const link = $(el);
    const rawHref = (link.attr('href') ?? '').trim();
    if (!/^[a-z0-9_-]+\.html$/iu.test(rawHref)) continue;
    if (SKIP_FILES.has(rawHref.toLowerCase())) continue;

    const resolved = officialUrl(new URL(rawHref, SD_SDSA_INDEX_URL).toString());
    if (resolved === null) continue;
    if (new URL(resolved).hostname.toLowerCase() !== SD_SDSA_HOST) continue;

    const county = normalizeSdCounty(link.text());
    if (county === null) continue;
    const key = county.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ county, url: resolved });
  }

  if (results.length === 0) return null;
  results.sort((a, b) => byteOrder(a.county.toLowerCase(), b.county.toLowerCase()));
  return results;
}

/** Parses one South Dakota county sheriff page into a `DirectoryRow` or unread reason. */
export function parseSdSdsaCountyHtml(
  html: string,
  countyName: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly row: DirectoryRow | null; readonly unread: string | null } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  let rawName = '';

  for (const el of $('h4, h3, h2').toArray()) {
    const headingHtml = $(el).html() ?? '';
    const text = words($(el).text());
    if (!/County\s+Sheriff/iu.test(text)) continue;

    const segments = headingHtml
      .split(/<br\s*\/?>/iu)
      .map((seg) => words(load(`<span>${seg}</span>`).text()))
      .filter((seg) => seg !== '');
    if (segments.length >= 2) {
      rawName = words((segments[1] ?? '').replace(SHERIFF_PREFIX_RE, ''));
      break;
    }
    const inline = /County\s+Sheriff\s*[-:–—]?\s*(.+)$/iu.exec(text);
    if (inline?.[1] !== undefined) {
      rawName = words(inline[1].replace(SHERIFF_PREFIX_RE, ''));
      break;
    }
  }

  if (rawName === '') {
    return { row: null, unread: `${countyName} | missing_sheriff_heading` };
  }
  if (BLOCKED_NAME_RE.test(rawName)) {
    return { row: null, unread: `${countyName} | non_sitting` };
  }
  const holder = holderName(rawName);
  if (holder === null || hasUnsafeComma(rawName, holder)) {
    return { row: null, unread: `${countyName} | invalid_name:${rawName}` };
  }
  return {
    row: directoryRow({
      directory: SD_SDSA_SHERIFFS.key,
      unit: { state: 'SD', name: countyName, kind: 'county', county: null },
      officeTitle: 'Sheriff',
      holder,
      selection: 'elected',
      sourceUrl: source.sourceUrl,
      quote: `${countyName} Sheriff | ${holder.full}`,
      readOn: source.readOn,
    }),
    unread: null,
  };
}

/** Reads all South Dakota county sheriff pages through the fetcher. */
export async function readSdSdsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = SD_SDSA_SHERIFFS.key;
  const index = await fetchBody(ctx, SD_SDSA_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'SD',
  });
  if (index.kind !== 'ok') return readFailure(directory, index);

  const targets = parseSdSdsaIndexHtml(new TextDecoder('utf-8').decode(index.bytes));
  if (targets === null || targets.length < SD_SDSA_MIN_COUNTIES) {
    return { kind: 'format', directory, url: index.finalUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let docs = 1;

  for (const target of targets) {
    const page = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'SD',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    docs += 1;
    const parsed = parseSdSdsaCountyHtml(
      new TextDecoder('utf-8').decode(page.bytes),
      target.county,
      {
        sourceUrl: page.finalUrl,
        readOn: ctx.today,
      },
    );
    if (parsed === null) return { kind: 'format', directory, url: page.finalUrl };
    if (parsed.row !== null) rows.push(parsed.row);
    else if (parsed.unread !== null) unread.push(parsed.unread);
  }

  if (rows.length < SD_SDSA_MIN_COUNTIES) {
    return { kind: 'format', directory, url: index.finalUrl };
  }
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  const clean = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, docs, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
