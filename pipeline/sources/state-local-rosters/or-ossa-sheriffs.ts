// Oregon sitting elected County Sheriffs from the Oregon State Sheriffs' Association (OSSA)
// public directory (`oregonsheriffs.org/` and its 36 `/sheriff/<county>-county/` pages).
// Under Or. Const. art. VI, § 6, each of Oregon's 36 counties elects a Sheriff for a four-year
// term.
//
// Discovers the 36 county profile links from the OSSA homepage, then reads only the Sheriff
// headline (`h3.ct-headline`) from each county page; street addresses, phones, faxes, and
// biographies are never parsed or retained.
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

export const SOURCE_IDS = ['or-ossa-sheriffs'] as const;

export const OR_OSSA_INDEX_URL = 'https://oregonsheriffs.org/';
export const OR_OSSA_HOST = 'oregonsheriffs.org';
export const OR_OSSA_MIN_COUNTIES = 32;

export const OR_OSSA_SHERIFFS: DirectorySource = {
  key: 'or-ossa-sheriffs',
  state: 'OR',
  name: "Oregon State Sheriffs' Association Sheriff Directory",
  publisher: "Oregon State Sheriffs' Association",
  url: OR_OSSA_INDEX_URL,
  hosts: [OR_OSSA_HOST],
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
    'Public directory of all 36 Oregon county sheriffs published by the Oregon State Sheriffs Association. Discovers county links on the homepage and reads only the Sheriff headline on each county page; addresses and phone numbers are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const SLUG_RE = /^\/sheriff\/([a-z0-9-]+-county)\/?$/iu;
const SHERIFF_PREFIX_RE = /^(?:Sheriff|Hon(?:orable)?\.?)\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

/** Canonical Oregon County Sheriff template title (`<County> County Sheriff`). */
export function orOssaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function countyFromSlug(slug: string): string {
  return slug
    .split('-')
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1).toLowerCase()}`)
    .join(' ');
}

/** Extracts verified oregonsheriffs.org `/sheriff/<county>-county/` URLs from the homepage HTML. */
export function parseOrOssaIndexHtml(
  html: string,
): readonly { readonly county: string; readonly url: string }[] | null {
  const $ = load(html);
  const seen = new Set<string>();
  const results: { readonly county: string; readonly url: string }[] = [];

  for (const el of $('a[href*="/sheriff/"]').toArray()) {
    const rawHref = ($(el).attr('href') ?? '').trim();
    if (rawHref === '') continue;
    const resolved = officialUrl(new URL(rawHref, OR_OSSA_INDEX_URL).toString());
    if (resolved === null) continue;
    const parsedUrl = new URL(resolved);
    if (parsedUrl.hostname.toLowerCase() !== OR_OSSA_HOST) continue;

    const match = SLUG_RE.exec(parsedUrl.pathname);
    if (match?.[1] === undefined) continue;
    const county = countyFromSlug(match[1]);
    const key = county.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ county, url: resolved });
  }

  if (results.length === 0) return null;
  results.sort((a, b) => byteOrder(a.county.toLowerCase(), b.county.toLowerCase()));
  return results;
}

/** Parses one Oregon county sheriff profile page into a `DirectoryRow` or unread reason. */
export function parseOrOssaCountyHtml(
  html: string,
  countyName: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly row: DirectoryRow | null; readonly unread: string | null } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  let sheriffHeading = '';

  for (const el of $('h3.ct-headline, h2.ct-headline, h3, h2').toArray()) {
    const text = words($(el).text());
    if (/^Sheriff\s+/iu.test(text) && !/Oregon\s+State\s+Sheriffs/iu.test(text)) {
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
      directory: OR_OSSA_SHERIFFS.key,
      unit: { state: 'OR', name: countyName, kind: 'county', county: null },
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

/** Reads all 36 Oregon county sheriff pages through the fetcher. */
export async function readOrOssaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OR_OSSA_SHERIFFS.key;
  const index = await fetchBody(ctx, OR_OSSA_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OR',
  });
  if (index.kind !== 'ok') return readFailure(directory, index);

  const targets = parseOrOssaIndexHtml(new TextDecoder('utf-8').decode(index.bytes));
  if (targets === null || targets.length < OR_OSSA_MIN_COUNTIES) {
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
      state: 'OR',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    docs += 1;
    const parsed = parseOrOssaCountyHtml(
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

  if (rows.length < OR_OSSA_MIN_COUNTIES) {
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
