// North Carolina sitting elected County Sheriffs from the North Carolina Sheriffs' Association
// (NCSA) Find a Sheriff directory (`ncsheriffs.org/find-a-sheriff`). Under N.C. Const. art. VII,
// § 2, each of North Carolina's 100 counties elects a Sheriff for a four-year term.
//
// Reads only the county label (`p.county`) and sheriff name (`h2.title a`) from each
// `.partial.-sheriff` card; no contact fields appear on the directory listing.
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

export const SOURCE_IDS = ['nc-ncsa-sheriffs'] as const;

export const NC_NCSA_SHERIFFS_URL = 'https://ncsheriffs.org/find-a-sheriff';
export const NC_COUNTY_COUNT = 100;

export const NC_NCSA_SHERIFFS: DirectorySource = {
  key: 'nc-ncsa-sheriffs',
  state: 'NC',
  name: "North Carolina Sheriffs' Association Directory",
  publisher: "North Carolina Sheriffs' Association",
  url: NC_NCSA_SHERIFFS_URL,
  hosts: ['ncsheriffs.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://ncsheriffs.org/privacy-policy',
    sentence:
      "The North Carolina Sheriffs' Association Privacy Policy addresses visitor privacy with no restriction on automated reading or reuse of published sheriff listings.",
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Single-page public directory of all 100 elected North Carolina county sheriffs published by NCSA. Contains only county names and sheriff names; no contact fields are parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const SHERIFF_PREFIX_RE = /^(?:Sheriff|Hon(?:orable)?\.?)\s+/iu;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,35})(?:\s+County)?$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a North Carolina NCSA sheriff row to its canonical NC county template title. */
export function ncNcsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the North Carolina Sheriffs' Association directory HTML into `DirectoryRow` entries.
 * Returns null if sheriff cards are missing, have duplicate counties, or do not match
 * `expectedCount`.
 */
export function parseNcNcsaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = NC_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.partial.-sheriff').toArray();
  if (cards.length === 0) return null;
  if (expectedCount !== null && cards.length !== expectedCount) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const countyRaw = words(card.find('p.county').first().text());
    const heading = words(card.find('h2.title').first().text());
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
        directory: NC_NCSA_SHERIFFS.key,
        unit: { state: 'NC', name: countyName, kind: 'county', county: null },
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

/** Reads the North Carolina Sheriffs' Association directory through the fetcher. */
export async function readNcNcsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NC_NCSA_SHERIFFS.key;
  const file = await fetchBody(ctx, NC_NCSA_SHERIFFS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NC',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNcNcsaSheriffsHtml(html, {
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
