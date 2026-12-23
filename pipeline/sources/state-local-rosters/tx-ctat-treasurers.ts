// Texas sitting elected County Treasurers from the County Treasurers' Association of Texas (CTAT)
// official statewide directory hosted by Denton County, Texas
// (`https://apps.dentoncounty.gov/Website/trs/Directory.asp`).
//
// Under Tex. Const. art. XVI, § 44, Texas counties elect a County Treasurer for a four-year term
// unless the office has been abolished by constitutional amendment (e.g., Bexar, Collin, El Paso,
// Fayette, Galveston, Gregg, Nueces, Tarrant, and Andrews Counties, which the directory explicitly
// marks as "No Elected Treasurer"). Reads only the County Treasurer selector options (`Last, First
// (County Name)`) and drops non-elected/vacant entries and all contact fields at parse.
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

export const SOURCE_IDS = ['tx-ctat-treasurers'] as const;

export const TX_CTAT_DIRECTORY_URL = 'https://apps.dentoncounty.gov/Website/trs/Directory.asp';
export const TX_CTAT_MIN_COUNTIES = 220;

export const TX_CTAT_TREASURERS: DirectorySource = {
  key: 'tx-ctat-treasurers',
  state: 'TX',
  name: "County Treasurers' Association of Texas (CTAT) Directory",
  publisher: 'Denton County, Texas / County Treasurers Association of Texas',
  url: TX_CTAT_DIRECTORY_URL,
  hosts: ['apps.dentoncounty.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.dentoncounty.gov/privacy',
    sentence:
      'Official Denton County government web application publishing the statewide Texas County Treasurers directory; the county privacy policy governs visitor logs and states no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Single-page statewide directory of sitting elected Texas County Treasurers across Texas counties that maintain an elected treasurer. Skips counties explicitly marked No Elected Treasurer, vacant entries, and county auditor stand-ins; contains no contact fields.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const OPTION_RE = /^(.+?)\s*\(([A-Za-z][A-Za-z .'-]{1,40}\s+County)\)$/u;
const COUNTY_NAME_RE = /^[A-Za-z][A-Za-z .'-]{1,40}\s+County$/u;
const BLOCKED_ENTRY_RE =
  /\b(?:no\s+elected\s+treasurer|vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|auditor|office|treasurer|county)\b/iu;
const SUFFIX_RE = /^(Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/u;
const CREDENTIAL_RE = /(?:,?\s+(?:CCT|CIO|CPA|CFE|CGFM|MBA|MPA|JD|Esq\.?))+$/iu;

/** Maps a Texas CTAT county treasurer row to its canonical Texas template title. */
export function txCtatTreasurerTitle(unitName: string, role: string): string | null {
  if (role !== 'Treasurer') return null;
  if (!COUNTY_NAME_RE.test(unitName)) return null;
  return `${unitName} Treasurer`;
}

/** Converts `Last, First [Middle]` (preserving generational suffixes) to first-last order. */
function flipLastFirst(raw: string): string | null {
  const cleaned = words(raw).replace(CREDENTIAL_RE, '').trim();
  if (cleaned === '' || BLOCKED_ENTRY_RE.test(cleaned)) return null;
  const parts = cleaned
    .split(',')
    .map((p) => words(p))
    .filter((p) => p !== '');
  if (parts.length < 2 || parts.length > 3) return null;

  const last = parts[0] ?? '';
  let first = parts[1] ?? '';
  let suffix = '';
  if (parts.length === 3) {
    const mid = parts[1] ?? '';
    const third = parts[2] ?? '';
    if (SUFFIX_RE.test(mid)) {
      suffix = mid;
      first = third;
    } else if (SUFFIX_RE.test(third)) {
      first = mid;
      suffix = third;
    } else {
      return null;
    }
  }
  if (first === '' || last === '') return null;
  return suffix !== '' ? `${first} ${last}, ${suffix}` : `${first} ${last}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the CTAT Texas County Treasurers directory HTML into `DirectoryRow` entries.
 * Returns null if the treasurer selector is absent or yields fewer than `minCounties` rows.
 */
export function parseTxCtatTreasurersHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minCounties: number | null = TX_CTAT_MIN_COUNTIES,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const options = $('option[value*="DirectoryDetail.asp?county="]').toArray();
  if (options.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const opt of options) {
    const text = words($(opt).text());
    const match = OPTION_RE.exec(text);
    if (match === null) continue;

    const rawPerson = match[1] ?? '';
    const county = words(match[2] ?? '');
    if (!COUNTY_NAME_RE.test(county)) continue;

    if (BLOCKED_ENTRY_RE.test(rawPerson)) {
      continue;
    }

    const fullName = flipLastFirst(rawPerson);
    if (fullName === null) {
      unread.push(`${county} | ${rawPerson}`);
      continue;
    }

    const holder = holderName(fullName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(fullName, holder)
    ) {
      unread.push(`${county} | ${fullName}`);
      continue;
    }

    const dedupKey = county.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: TX_CTAT_TREASURERS.key,
        unit: { state: 'TX', name: county, kind: 'county', county: null },
        officeTitle: 'Treasurer',
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | County Treasurer | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minCounties !== null && rawRows.length < minCounties) return null;

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the Texas CTAT County Treasurers directory. */
export async function readTxCtatTreasurers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_CTAT_TREASURERS.key;
  const page = await fetchBody(ctx, TX_CTAT_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'TX',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseTxCtatTreasurersHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
