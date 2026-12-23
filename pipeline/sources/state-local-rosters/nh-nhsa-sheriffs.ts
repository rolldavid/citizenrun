// New Hampshire sitting elected County Sheriffs from the New Hampshire Sheriffs' Association
// (`https://nh-sheriffs.org/`). Under N.H. Const. pt. 2, art. 71 and RSA 104:6, each of New
// Hampshire's 10 counties elects a County Sheriff.
//
// Reads only the sheriff name, county name, and official county sheriff department URL from the
// Association Membership list; association officer titles (President, Vice President, Treasurer,
// Secretary) are stripped from the holder name and zero personal contact data is retained.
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

export const SOURCE_IDS = ['nh-nhsa-sheriffs'] as const;

export const NH_NHSA_SHERIFFS_URL = 'https://nh-sheriffs.org/';
export const NH_COUNTY_MIN = 9;

export const NH_NHSA_SHERIFFS: DirectorySource = {
  key: 'nh-nhsa-sheriffs',
  state: 'NH',
  name: "New Hampshire Sheriffs' Association Membership Directory",
  publisher: "New Hampshire Sheriffs' Association",
  url: NH_NHSA_SHERIFFS_URL,
  hosts: ['nh-sheriffs.org'],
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
    "Single-page public directory of all 10 sitting elected New Hampshire County Sheriffs published by the New Hampshire Sheriffs' Association. Reads only sheriff names, county names, and official sheriff department URLs.",
};

const MAX_BYTES = 1_000_000;
const NH_COUNTIES: ReadonlySet<string> = new Set([
  'belknap',
  'carroll',
  'cheshire',
  'coos',
  'grafton',
  'hillsborough',
  'merrimack',
  'rockingham',
  'strafford',
  'sullivan',
]);
const ITEM_RE = /^(.+?)\s*[-–—]\s*([A-Za-z]+)\s+County$/iu;
const ASSOC_ROLE_RE =
  /,\s*(?:President|Vice\s+President|Treasurer|Secretary|Immediate\s+Past\s+President)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county)\b/iu;
const IsoDateSchema = z.iso.date();

/** Maps a New Hampshire NHSA sheriff row to its canonical NH county template title. */
export function nhNhsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z]+ County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function validSheriffPage(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (
    host === 'nh-sheriffs.org' ||
    host.endsWith('.nh-sheriffs.org') ||
    host === 'facebook.com' ||
    host.endsWith('.facebook.com')
  ) {
    return null;
  }
  return url;
}

/**
 * Parses the New Hampshire Sheriffs' Association homepage into sitting County Sheriff rows across
 * New Hampshire's 10 counties.
 */
export function parseNhNhsaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = NH_COUNTY_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const items = $('li').toArray();
  if (items.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const li of items) {
    const text = words($(li).text());
    const match = ITEM_RE.exec(text);
    if (match === null) continue;

    const countyRaw = words(match[2] ?? '');
    const countyKey = countyRaw.toLowerCase();
    if (!NH_COUNTIES.has(countyKey)) continue;
    if (seen.has(countyKey)) return null;
    seen.add(countyKey);

    const countyName = `${countyKey[0]?.toUpperCase() ?? ''}${countyKey.slice(1)} County`;
    const rawName = words((match[1] ?? '').replace(ASSOC_ROLE_RE, ''));
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${text}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${text}`);
      continue;
    }

    let officePage: string | null = null;
    for (const a of $(li).find('a[href]').toArray()) {
      const aText = words($(a).text());
      if (aText === '') continue;
      const candidate = validSheriffPage($(a).attr('href'));
      if (candidate !== null) {
        officePage = candidate;
        break;
      }
    }

    rows.push(
      directoryRow({
        directory: NH_NHSA_SHERIFFS.key,
        unit: { state: 'NH', name: countyName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        officePage,
        sourceUrl: source.sourceUrl,
        quote: `${holder.full} - ${countyName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Fetches and parses the New Hampshire Sheriffs' Association membership directory. */
export async function readNhNhsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NH_NHSA_SHERIFFS.key;
  const file = await fetchBody(ctx, NH_NHSA_SHERIFFS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NH',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNhNhsaSheriffsHtml(html, {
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
