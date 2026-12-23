// Michigan sitting elected County Sheriffs from the Michigan Sheriffs' Association (MSA)
// public Sheriff's Offices directory (`www.misheriff.org/sheriffs-offices/` and its 83
// county profile pages). Under Mich. Const. art. VII, § 4, each of Michigan's 83 counties
// elects a Sheriff for a four-year term.
//
// Discovers county profile links from the directory index, then reads only the `Sheriff ...`
// heading from each county page; street addresses, telephone numbers, and biographies are
// never parsed or retained.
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

export const SOURCE_IDS = ['mi-msa-sheriffs'] as const;

export const MI_MSA_DIRECTORY_URL = 'https://www.misheriff.org/sheriffs-offices/';
export const MI_MSA_HOST = 'www.misheriff.org';
export const MI_MSA_MIN_COUNTIES = 75;

export const MI_MSA_SHERIFFS: DirectorySource = {
  key: 'mi-msa-sheriffs',
  state: 'MI',
  name: "Michigan Sheriffs' Association Sheriff's Offices Directory",
  publisher: "Michigan Sheriffs' Association",
  url: MI_MSA_DIRECTORY_URL,
  hosts: [MI_MSA_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.misheriff.org/terms-conditions/',
    sentence:
      'The Michigan Sheriffs Association Terms and Conditions cover store checkout billing and privacy only, with no restriction on automated reading or reuse of published sheriff listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Public directory of Michigan county sheriffs across all 83 Michigan counties published by the Michigan Sheriffs Association. Reads county links from the index and only the Sheriff heading on each county profile; addresses and phone numbers are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const SHERIFF_PREFIX_RE = /^(?:Sheriff|Hon(?:orable)?\.?)\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

/** Canonical Michigan County Sheriff template title (`<County> County Sheriff`). */
export function miMsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeMiCounty(raw: string): string | null {
  const m = COUNTY_NAME_RE.exec(words(raw));
  if (m?.[1] === undefined) return null;
  const stem = words(m[1]);
  if (/^st\.?\s+clair$/iu.test(stem)) return 'St. Clair County';
  if (/^st\.?\s+joseph$/iu.test(stem)) return 'St. Joseph County';
  return `${stem} County`;
}

/** Extracts verified misheriff.org county profile URLs from the MSA index page HTML. */
export function parseMiMsaIndexHtml(
  html: string,
): readonly { readonly county: string; readonly url: string }[] | null {
  const $ = load(html);
  const seen = new Set<string>();
  const results: { readonly county: string; readonly url: string }[] = [];

  for (const el of $('p.uabb-post-heading a[href], a[href*="/sheriffs-offices/"]').toArray()) {
    const link = $(el);
    const href = officialUrl(link.attr('href'));
    if (href === null) continue;
    const parsedUrl = new URL(href);
    if (parsedUrl.hostname.toLowerCase() !== MI_MSA_HOST) continue;
    if (!/^\/sheriffs-offices\/[a-z0-9-]+\/?$/iu.test(parsedUrl.pathname)) continue;

    const county = normalizeMiCounty(link.text());
    if (county === null) continue;
    const key = county.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ county, url: href });
  }

  if (results.length === 0) return null;
  results.sort((a, b) => byteOrder(a.county.toLowerCase(), b.county.toLowerCase()));
  return results;
}

/** Parses one Michigan county sheriff profile page into a `DirectoryRow` or unread reason. */
export function parseMiMsaCountyHtml(
  html: string,
  countyName: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly row: DirectoryRow | null; readonly unread: string | null } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  let sheriffHeading = '';
  for (const el of $('h2, h3, h1').toArray()) {
    const text = words($(el).text());
    if (/^Sheriff\s+/iu.test(text) && !/Michigan\s+Sheriffs/iu.test(text)) {
      sheriffHeading = text;
      break;
    }
  }
  if (sheriffHeading === '') {
    return { row: null, unread: `${countyName} | missing_sheriff_heading` };
  }
  const rawName = words(sheriffHeading.replace(SHERIFF_PREFIX_RE, ''));
  if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
    return { row: null, unread: `${countyName} | non_sitting` };
  }
  const holder = holderName(rawName);
  if (holder === null || hasUnsafeComma(rawName, holder)) {
    return { row: null, unread: `${countyName} | invalid_name:${rawName}` };
  }
  return {
    row: directoryRow({
      directory: MI_MSA_SHERIFFS.key,
      unit: { state: 'MI', name: countyName, kind: 'county', county: null },
      officeTitle: 'Sheriff',
      holder,
      selection: 'elected',
      sourceUrl: source.sourceUrl,
      quote: `${countyName} | ${sheriffHeading}`,
      readOn: source.readOn,
    }),
    unread: null,
  };
}

/** Reads all 83 Michigan county sheriff profile pages through the fetcher. */
export async function readMiMsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MI_MSA_SHERIFFS.key;
  const index = await fetchBody(ctx, MI_MSA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MI',
  });
  if (index.kind !== 'ok') return readFailure(directory, index);

  const targets = parseMiMsaIndexHtml(new TextDecoder('utf-8').decode(index.bytes));
  if (targets === null || targets.length < MI_MSA_MIN_COUNTIES) {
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
      state: 'MI',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    docs += 1;
    const parsed = parseMiMsaCountyHtml(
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

  if (rows.length < MI_MSA_MIN_COUNTIES) {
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
