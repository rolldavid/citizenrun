// Tennessee sitting elected District Attorneys General from the official Tennessee District
// Attorneys General Conference portal (`tennesseeda.gov/district-1/` through
// `tennesseeda.gov/district-32/`). Under Tenn. Const. art. VI, § 5, Tennessee elects a
// District Attorney General in each of its 32 Judicial Districts for an eight-year term.
//
// Reads only the Judicial District number and sitting District Attorney General name from each
// official district page title (`<N>th Judicial District | <Name>`); street addresses, phone
// numbers, and biographies are never parsed or retained.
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

export const SOURCE_IDS = ['tn-tndagc-attorneys'] as const;

export const TN_TNDAGC_BASE_URL = 'https://tennesseeda.gov/';
export const TN_TNDAGC_HOST = 'tennesseeda.gov';
export const TN_JUDICIAL_DISTRICT_COUNT = 32;
export const TN_TNDAGC_MIN_DISTRICTS = 24;

export const TN_TNDAGC_ATTORNEYS: DirectorySource = {
  key: 'tn-tndagc-attorneys',
  state: 'TN',
  name: 'Tennessee District Attorneys General Conference Directory',
  publisher: 'Tennessee District Attorneys General Conference',
  url: TN_TNDAGC_BASE_URL,
  hosts: [TN_TNDAGC_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'selection'],
  notes:
    'Official .gov portal of all 32 sitting elected Tennessee District Attorneys General across Tennessee Judicial Districts 1 through 32. Reads only the judicial district number and sitting District Attorney General name from each district page; contact details are never parsed.',
};

const MAX_BYTES = 1_000_000;
const TITLE_RE =
  /^(\d{1,2})(?:st|nd|rd|th)\s+Judicial\s+District\s*[|–—-]\s*(.+?)(?:\s*[|–—-]\s*.*)?$/iu;
const PREFIX_RE =
  /^(?:District\s+Attorney\s+General|District\s+Attorney|General|Gen\.|Hon(?:orable)?\.?)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Esq\.?|Esquire|J\.?D\.?))+$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|attorney|district|judicial|tennessee|conference)\b/iu;

const IsoDateSchema = z.iso.date();

/** Canonical Tennessee District Attorney General template title. */
export function tnTndagcAttorneyTitle(_unitName: string, role: string): string | null {
  if (/^District Attorney General, Judicial District (?:[1-9]|[12]\d|3[0-2])$/u.test(role)) {
    return role;
  }
  return null;
}

/** Parses one `tennesseeda.gov/district-<n>/` page into a `DirectoryRow` or unread reason. */
export function parseTnDistrictAttorneyHtml(
  html: string,
  expectedDistrict: number,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly row: DirectoryRow | null; readonly unread: string | null } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (
    !Number.isInteger(expectedDistrict) ||
    expectedDistrict < 1 ||
    expectedDistrict > TN_JUDICIAL_DISTRICT_COUNT
  ) {
    return null;
  }
  const $ = load(html);
  const pageTitle = words($('title').first().text());
  const match = TITLE_RE.exec(pageTitle);
  let rawName = '';

  if (match?.[1] !== undefined && match[2] !== undefined) {
    const parsedNum = Number.parseInt(match[1], 10);
    if (parsedNum !== expectedDistrict) {
      return {
        row: null,
        unread: `district_${String(expectedDistrict)} | mismatched_title_district:${String(parsedNum)}`,
      };
    }
    rawName = words(match[2].replace(PREFIX_RE, '').replace(CREDENTIAL_RE, ''));
  }

  if (rawName === '') {
    const h1s = $('h1')
      .toArray()
      .map((el) => words($(el).text()));
    for (let i = 0; i < h1s.length - 1; i += 1) {
      if (/^district\s+attorney(?:\s+general)?$/iu.test(h1s[i] ?? '')) {
        rawName = words((h1s[i + 1] ?? '').replace(PREFIX_RE, '').replace(CREDENTIAL_RE, ''));
        break;
      }
    }
  }

  if (rawName === '') {
    return { row: null, unread: `district_${String(expectedDistrict)} | missing_name` };
  }
  if (BLOCKED_NAME_RE.test(rawName)) {
    return { row: null, unread: `district_${String(expectedDistrict)} | non_sitting` };
  }
  const holder = holderName(rawName);
  if (holder === null || hasUnsafeComma(rawName, holder)) {
    return { row: null, unread: `district_${String(expectedDistrict)} | invalid_name:${rawName}` };
  }

  const title = `District Attorney General, Judicial District ${String(expectedDistrict)}`;
  return {
    row: directoryRow({
      directory: TN_TNDAGC_ATTORNEYS.key,
      unit: { state: 'TN', name: 'Tennessee', kind: null, county: null },
      officeTitle: title,
      seat: `Judicial District ${String(expectedDistrict)}`,
      holder,
      selection: 'elected',
      sourceUrl: source.sourceUrl,
      quote: `${title} | ${holder.full}`,
      readOn: source.readOn,
    }),
    unread: null,
  };
}

/** Reads all 32 Tennessee Judicial District Attorney General pages from tennesseeda.gov. */
export async function readTnTndagcAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TN_TNDAGC_ATTORNEYS.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let docs = 0;

  for (let district = 1; district <= TN_JUDICIAL_DISTRICT_COUNT; district += 1) {
    const url = `${TN_TNDAGC_BASE_URL}district-${String(district)}/`;
    const page = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'TN',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    if (new URL(page.finalUrl).hostname.toLowerCase() !== TN_TNDAGC_HOST) {
      unread.push(`district_${String(district)} | external_redirect`);
      continue;
    }
    docs += 1;
    const parsed = parseTnDistrictAttorneyHtml(
      new TextDecoder('utf-8').decode(page.bytes),
      district,
      {
        sourceUrl: page.finalUrl,
        readOn: ctx.today,
      },
    );
    if (parsed === null) return { kind: 'format', directory, url: page.finalUrl };
    if (parsed.row !== null) rows.push(parsed.row);
    else if (parsed.unread !== null) unread.push(parsed.unread);
  }

  if (rows.length < TN_TNDAGC_MIN_DISTRICTS) {
    return { kind: 'format', directory, url: TN_TNDAGC_BASE_URL };
  }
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
