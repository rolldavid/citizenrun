// Texas sitting elected County Sheriffs from the Sheriffs' Association of Texas (SAT)
// public Sheriff Directory (`txsheriffs.org/directory/` and its six alphabetical subpages
// `directory-a-c`, `directory-d-g`, `directory-h-k`, `directory-l-o`, `directory-p-t`,
// `directory-u-z`). Under Tex. Const. art. V, § 23, each of Texas's 254 counties elects a
// Sheriff for a four-year term.
//
// Reads only the county heading (`<strong>... County</strong>`) and the immediately following
// Sheriff line inside each Elementor text-editor card; street addresses, cities, ZIP codes,
// phone numbers, fax numbers, and mailto email links are never parsed or retained.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['tx-sat-sheriffs'] as const;

export const TX_SAT_INDEX_URL = 'https://txsheriffs.org/directory/';
export const TX_SAT_PAGE_URLS = [
  'https://txsheriffs.org/directory-a-c/',
  'https://txsheriffs.org/directory-d-g/',
  'https://txsheriffs.org/directory-h-k/',
  'https://txsheriffs.org/directory-l-o/',
  'https://txsheriffs.org/directory-p-t/',
  'https://txsheriffs.org/directory-u-z/',
] as const;
export const TX_SAT_MIN_COUNTIES = 240;

export const TX_SAT_SHERIFFS: DirectorySource = {
  key: 'tx-sat-sheriffs',
  state: 'TX',
  name: "Sheriffs' Association of Texas County Sheriff Directory",
  publisher: "Sheriffs' Association of Texas",
  url: TX_SAT_INDEX_URL,
  hosts: ['txsheriffs.org'],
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
    'Public six-page alphabetical directory of all 254 elected Texas county sheriffs published by the Sheriffs Association of Texas. Reads only the county heading and Sheriff name line from each card; street addresses, phones, faxes, and email links are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const SHERIFF_PREFIX_RE = /^(?:Sheriff|Hon(?:orable)?\.?)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV|V))$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

/** Canonical Texas county Sheriff template title (`<County> County Sheriff`). */
export function txSatSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeCountyName(raw: string): string | null {
  const m = COUNTY_NAME_RE.exec(words(raw));
  if (m?.[1] === undefined) return null;
  const base = words(m[1]);
  if (/^de\s*witt$/iu.test(base)) return 'DeWitt County';
  if (/^mc\s*culloch$/iu.test(base)) return 'McCulloch County';
  if (/^mc\s*lennan$/iu.test(base)) return 'McLennan County';
  if (/^mc\s*mullen$/iu.test(base)) return 'McMullen County';
  if (/^la\s*salle$/iu.test(base)) return 'La Salle County';
  return `${base} County`;
}

function normalizeGenerationalSuffix(name: string): string {
  // Ensure `Jr` without period or stray trailing punctuation becomes standard `Jr.` / `Sr.`
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

/**
 * Extracts only the county heading and sheriff name line from one alphabetical page of the
 * Sheriffs' Association of Texas directory. Contact lines below the sheriff line are ignored.
 */
export function parseTxSatSheriffsPageHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const paragraphs = $('div.elementor-widget-text-editor p, p').toArray();
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let matchedCountyHeadings = 0;

  for (const el of paragraphs) {
    const p = $(el);
    const strong = p.find('strong').first();
    if (strong.length === 0) continue;
    const countyName = normalizeCountyName(strong.text());
    if (countyName === null) continue;
    matchedCountyHeadings += 1;

    const key = countyName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    // Split paragraph HTML on `<br>` tags so only line 2 (the Sheriff name) is read.
    const innerHtml = p.html() ?? '';
    const segments = innerHtml.split(/<br\s*\/?>/iu);
    const secondLineRaw = segments[1] ?? '';
    const secondLine = words(load(`<span>${secondLineRaw}</span>`).text());
    if (secondLine === '' || !SHERIFF_PREFIX_RE.test(secondLine)) {
      unread.push(`${countyName} | missing_sheriff_line`);
      continue;
    }
    const rawName = normalizeGenerationalSuffix(words(secondLine.replace(SHERIFF_PREFIX_RE, '')));
    const checkBase = rawName.replace(CREDENTIAL_RE, '').trim();
    if (checkBase === '' || BLOCKED_NAME_RE.test(checkBase)) {
      unread.push(`${countyName} | non_sitting`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | invalid_name:${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: TX_SAT_SHERIFFS.key,
        unit: { state: 'TX', name: countyName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | Sheriff ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (matchedCountyHeadings === 0) return null;
  return { rows, unread };
}

/** Reads all six alphabetical pages of the Texas SAT County Sheriff Directory. */
export async function readTxSatSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_SAT_SHERIFFS.key;
  const seen = new Set<string>();
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  let pagesRead = 0;

  for (const url of TX_SAT_PAGE_URLS) {
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'TX',
    });
    if (file.kind !== 'ok') return readFailure(directory, file);
    pagesRead += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseTxSatSheriffsPageHtml(html, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    allUnread.push(...parsed.unread);
    for (const row of parsed.rows) {
      const key = row.unit.name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        allRows.push(row);
      }
    }
  }

  if (allRows.length < TX_SAT_MIN_COUNTIES) {
    return { kind: 'format', directory, url: TX_SAT_INDEX_URL };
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
    unreadLines: withoutContact(allUnread),
  };
}
