// Michigan sitting elected County Prosecuting Attorneys from the Prosecuting Attorneys Association
// of Michigan (PAAM) Prosecutor Directory (`michiganprosecutor.org/about-us/prosecutor-directory/`).
// Under Mich. Const. art. VII, § 4, each of Michigan's 83 counties elects a Prosecuting Attorney
// for a four-year term.
//
// Reads only the county `<h2>` heading and the bold `<strong>` prosecutor name inside the
// immediately following `<p>` block (skipping statewide Attorney General and federal U.S. Attorney
// entries); street addresses, PO boxes, phone numbers, and fax numbers are never parsed or
// retained.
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

export const SOURCE_IDS = ['mi-paam-prosecutors'] as const;

export const MI_PAAM_DIRECTORY_URL =
  'https://michiganprosecutor.org/about-us/prosecutor-directory/';
export const MI_COUNTY_COUNT = 83;

export const MI_PAAM_PROSECUTORS: DirectorySource = {
  key: 'mi-paam-prosecutors',
  state: 'MI',
  name: 'Prosecuting Attorneys Association of Michigan Prosecutor Directory',
  publisher: 'Prosecuting Attorneys Association of Michigan',
  url: MI_PAAM_DIRECTORY_URL,
  hosts: ['michiganprosecutor.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://michiganprosecutor.org/terms-of-service/',
    sentence:
      'The PAAM Terms of Service state no restriction on automated reading or reuse of published public prosecutor listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Single-page public directory of all 83 elected Michigan county prosecuting attorneys published by PAAM. Skips statewide Attorney General and U.S. Attorney entries and reads only county and prosecutor names; addresses, PO boxes, phones, and faxes are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const NON_COUNTY_HEADING_RE = /\b(?:attorney\s+general|u\.?s\.?\s+attorney|federal|district)\b/iu;
const COUNTY_HEADING_RE = /^([A-Za-z][A-Za-z .'-]{1,35})(?:\s+County)?$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|prosecut(?:or|ing)|attorney|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a Michigan PAAM prosecutor row to its canonical Michigan county template title. */
export function miPaamProsecutorTitle(unitName: string, role: string): string | null {
  if (role !== 'Prosecuting Attorney') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Prosecuting Attorney`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the PAAM Prosecutor Directory HTML into `DirectoryRow` entries.
 * Returns null if county columns are missing, have duplicate counties, or do not match
 * `expectedCount`.
 */
export function parseMiPaamProsecutorsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = MI_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const headings = $('div.wp-block-column h2.wp-block-heading').toArray();
  if (headings.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let countyBlocks = 0;

  for (const el of headings) {
    const h2 = $(el);
    const heading = words(h2.text());
    if (heading === '' || NON_COUNTY_HEADING_RE.test(heading)) continue;

    const match = COUNTY_HEADING_RE.exec(heading);
    if (match === null) {
      unread.push(`invalid_county:${heading}`);
      continue;
    }
    const baseName = words(match[1] ?? '');
    const countyName = `${baseName} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    countyBlocks += 1;

    const para = h2.nextAll('p').first();
    const rawName = words(para.find('strong').first().text()).replace(/\s*\([^)]*\)\s*$/u, '');
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: MI_PAAM_PROSECUTORS.key,
        unit: { state: 'MI', name: countyName, kind: 'county', county: null },
        officeTitle: 'Prosecuting Attorney',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && countyBlocks !== expectedCount) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Michigan PAAM Prosecutor Directory through the fetcher. */
export async function readMiPaamProsecutors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MI_PAAM_PROSECUTORS.key;
  const file = await fetchBody(ctx, MI_PAAM_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMiPaamProsecutorsHtml(html, {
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
