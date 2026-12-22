// Ohio sitting elected county sheriffs from the Ohio Attorney General's Printable Law
// Enforcement Directory (`www.ohioattorneygeneral.gov`). Under Ohio Revised Code § 311.01, each
// of Ohio's 88 counties elects a Sheriff for a four-year term.
//
// Reads only the `<h2>` county office heading and `<strong>` sheriff name line inside each
// `.lePrint` entry; street addresses, PO boxes, phone numbers, fax numbers, and email addresses
// inside the nested contact table are never parsed or retained.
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

export const SOURCE_IDS = ['oh-ag-county-sheriffs'] as const;

export const OH_AG_SHERIFFS_URL =
  'https://www.ohioattorneygeneral.gov/Law-Enforcement/Law-Enforcement-Directory/Printable-Law-Enforcement-Directory/Printable-Law-Enforcement-Directory-Sheriffs';
export const OH_COUNTY_COUNT = 88;

export const OH_AG_SHERIFFS: DirectorySource = {
  key: 'oh-ag-county-sheriffs',
  state: 'OH',
  name: 'Ohio Attorney General Printable Law Enforcement Directory (Sheriffs)',
  publisher: 'Ohio Attorney General',
  url: OH_AG_SHERIFFS_URL,
  hosts: ['www.ohioattorneygeneral.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ohioattorneygeneral.gov/Files/Services/OAGPrivacyNotice',
    sentence:
      'The Ohio Attorney General Privacy Notice addresses visitor privacy and Ohio Public Records Act (ORC 149.43) disclosures with no restriction on reading or reusing published officer listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official printable directory of all 88 elected Ohio county sheriffs published by the Ohio Attorney General. Reads only the county heading and sheriff name line; addresses, phones, faxes and emails are dropped at parse.',
};

const MAX_BYTES = 1_000_000;

const OFFICE_HEADING_RE = /^([A-Za-z][A-Za-z .'-]{1,40})\s+County\s+Sheriff['’]s\s+Office$/iu;
const SHERIFF_LINE_RE = /^(.+?)\s*[-–—]\s*Sheriff$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|chief\s+deputy|deputy|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps an Ohio AG Sheriff directory row to its canonical Ohio county template title (`<County> Sheriff`). */
export function ohAgSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Ohio Attorney General Printable Sheriffs Directory HTML into `DirectoryRow` entries.
 * Returns null if `.lePrint` blocks are missing, malformed, have duplicate counties, or do not
 * match `expectedCount`.
 */
export function parseOhAgSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = OH_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const blocks = $('div.lePrint').toArray();
  if (blocks.length === 0) return null;
  if (expectedCount !== null && blocks.length !== expectedCount) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of blocks) {
    const block = $(el);
    const heading = words(block.find('h2').first().text());
    const strong = words(block.find('strong').first().text());
    const countyMatch = OFFICE_HEADING_RE.exec(heading);
    if (countyMatch === null) {
      unread.push(`invalid_heading:${heading}`);
      continue;
    }
    const countyName = `${words(countyMatch[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const roleMatch = SHERIFF_LINE_RE.exec(strong);
    if (roleMatch === null) {
      unread.push(`${countyName} | ${strong}`);
      continue;
    }
    const rawName = words(roleMatch[1] ?? '');
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${countyName} | ${strong}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${strong}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: OH_AG_SHERIFFS.key,
        unit: { state: 'OH', name: countyName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${heading} | ${strong}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Ohio Attorney General Printable Sheriffs Directory through the fetcher. */
export async function readOhAgSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OH_AG_SHERIFFS.key;
  const file = await fetchBody(ctx, OH_AG_SHERIFFS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OH',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseOhAgSheriffsHtml(html, {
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
