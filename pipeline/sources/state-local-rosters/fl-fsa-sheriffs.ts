// Florida sitting elected County Sheriffs from the Florida Sheriffs Association (FSA)
// directory (`flsheriffs.org/staff-type/sheriff/`). Under Fla. Const. art. VIII, § 1(d), each of
// Florida's 67 counties elects a Sheriff for a four-year term.
//
// Reads only the sheriff heading and county label inside each `.card:post` entry; no contact
// fields are parsed or retained.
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

export const SOURCE_IDS = ['fl-fsa-sheriffs'] as const;

export const FL_FSA_SHERIFFS_URL = 'https://flsheriffs.org/staff-type/sheriff/';
export const FL_COUNTY_COUNT = 67;

export const FL_FSA_SHERIFFS: DirectorySource = {
  key: 'fl-fsa-sheriffs',
  state: 'FL',
  name: 'Florida Sheriffs Association Directory of Sheriffs',
  publisher: 'Florida Sheriffs Association',
  url: FL_FSA_SHERIFFS_URL,
  hosts: ['flsheriffs.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://flsheriffs.org/privacy-refund-policy/',
    sentence:
      'The Florida Sheriffs Association Privacy and Refund Policy states no restriction on automated reading or reuse of published sheriff listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Single-page public directory of all 67 elected Florida county sheriffs published by the Florida Sheriffs Association. Reads only the county label and sheriff name from each card; no contact fields are parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const SHERIFF_PREFIX_RE = /^(?:Sheriff|Hon(?:orable)?\.?)\s+/iu;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,35})(?:\s+County)?$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a Florida FSA sheriff row to its canonical Florida county template title. */
export function flFsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Florida Sheriffs Association directory HTML into `DirectoryRow` entries.
 * Returns null if sheriff cards are missing, have duplicate counties, or do not match
 * `expectedCount`.
 */
export function parseFlFsaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = FL_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const headings = $('h2[class*="card:post::heading"]').toArray();
  if (headings.length === 0) return null;
  if (expectedCount !== null && headings.length !== expectedCount) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of headings) {
    const h2 = $(el);
    const heading = words(h2.text());
    const roleEl = h2.siblings('div[class*="card:post::role"]').first();
    const countyRaw = words(roleEl.text());
    const countyMatch = COUNTY_NAME_RE.exec(countyRaw);
    if (countyMatch === null) {
      unread.push(`invalid_county:${countyRaw}`);
      continue;
    }
    const countyName = `${words(countyMatch[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const cleanedName = words(heading.replace(SHERIFF_PREFIX_RE, ''));
    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unread.push(`${countyName} | ${heading}`);
      continue;
    }
    const holder = holderName(cleanedName);
    if (holder === null || hasUnsafeComma(cleanedName, holder)) {
      unread.push(`${countyName} | ${heading}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: FL_FSA_SHERIFFS.key,
        unit: { state: 'FL', name: countyName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | ${heading}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Florida Sheriffs Association directory through the fetcher. */
export async function readFlFsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_FSA_SHERIFFS.key;
  const file = await fetchBody(ctx, FL_FSA_SHERIFFS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFlFsaSheriffsHtml(html, {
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
