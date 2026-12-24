// Oklahoma sitting elected County Treasurers across all 77 Oklahoma counties from the County
// Treasurers Association of Oklahoma (CTAO) directory
// (`https://okctao.com/index.php/treasurers-by-county-alphabetical/`).
//
// Under Okla. Const. art. XVII, § 2 and 19 O.S. § 131, each of Oklahoma's 77 counties elects a
// County Treasurer for a four-year term. The published table contains only Treasurer Name and
// County columns with zero personal contact data; every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['ok-ctao-treasurers'] as const;

export const OK_CTAO_TREASURERS_URL =
  'https://okctao.com/index.php/treasurers-by-county-alphabetical/';
export const OK_CTAO_MIN_COUNTIES = 72;

export const OK_CTAO_TREASURERS: DirectorySource = {
  key: 'ok-ctao-treasurers',
  state: 'OK',
  name: 'County Treasurers Association of Oklahoma (CTAO) Directory',
  publisher: 'County Treasurers Association of Oklahoma',
  url: OK_CTAO_TREASURERS_URL,
  hosts: ['okctao.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://okctao.com/index.php/privacy-policy/',
    sentence:
      'Public alphabetical table of Oklahoma County Treasurers; the privacy policy governs website visitor cookies and states no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Public single-page table of sitting elected County Treasurers across all 77 Oklahoma counties. Contains only treasurer name and county columns with zero contact fields.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const COUNTY_CANONICAL_OVERRIDES: Readonly<Record<string, string>> = {
  leflore: 'Le Flore County',
  'le flore': 'Le Flore County',
  mcclain: 'McClain County',
  mccurtain: 'McCurtain County',
  mcintosh: 'McIntosh County',
  'roger mills': 'Roger Mills County',
};

const COUNTY_NAME_RE = /^[A-Za-z][A-Za-z .'-]{1,40}\s+County$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|treasurer|county)\b/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:CPA|CFE|CGFM|MBA|MPA|JD|Esq\.?))+$/iu;

function titleCaseCounty(raw: string): string {
  return raw.toLowerCase().replace(/\b[a-z]/gu, (ch) => ch.toUpperCase());
}

function canonicalOkCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '') return null;
  const override = COUNTY_CANONICAL_OVERRIDES[cleaned.toLowerCase()];
  if (override !== undefined) return override;
  const full = `${titleCaseCounty(cleaned)} County`;
  return COUNTY_NAME_RE.test(full) ? full : null;
}

/** Maps an Oklahoma CTAO County Treasurer row to its canonical Oklahoma template title. */
export function okCtaoTreasurerTitle(unitName: string, role: string): string | null {
  if (role !== 'Treasurer') return null;
  if (!COUNTY_NAME_RE.test(unitName)) return null;
  return `${unitName} Treasurer`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the CTAO Oklahoma County Treasurers HTML table into `DirectoryRow` entries.
 * Returns null if the `Treasurer Name | County` table is absent or falls below `minCounties`.
 */
export function parseOkCtaoTreasurersHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minCounties: number | null = OK_CTAO_MIN_COUNTIES,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);

  const targetTables: ReturnType<typeof $>[] = [];
  for (const table of $('table').toArray()) {
    const headers = $(table)
      .find('thead th, tr:first-child th, tr:first-child td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    if (headers.some((h) => h.includes('treasurer')) && headers.some((h) => h.includes('county'))) {
      targetTables.push($(table));
    }
  }
  if (targetTables.length === 0) return null;

  const trs = targetTables.flatMap((t) => t.find('tbody tr').toArray());
  if (trs.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const tr of trs) {
    const cells = $(tr)
      .find('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (cells.length < 2) continue;

    const rawName = (cells[0] ?? '').replace(CREDENTIAL_RE, '').trim();
    const rawCounty = cells[1] ?? '';
    if (rawCounty === '') continue;

    const county = canonicalOkCounty(rawCounty);
    if (county === null) {
      unread.push(`${rawCounty} | ${rawName}`);
      continue;
    }

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${county} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${county} | ${rawName}`);
      continue;
    }

    const dedupKey = county.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: OK_CTAO_TREASURERS.key,
        unit: { state: 'OK', name: county, kind: 'county', county: null },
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

/** Fetches and parses the County Treasurers Association of Oklahoma directory. */
export async function readOkCtaoTreasurers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OK_CTAO_TREASURERS.key;
  const page = await fetchBody(ctx, OK_CTAO_TREASURERS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OK',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseOkCtaoTreasurersHtml(html, {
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
