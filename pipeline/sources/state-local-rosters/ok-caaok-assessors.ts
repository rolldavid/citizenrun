// Oklahoma sitting elected County Assessors across all 77 Oklahoma counties from the County
// Assessor Association of Oklahoma (CAAOK) directory (`https://caaok.org/current-assessors/`).
//
// Under Okla. Const. art. XVII, § 2 and 19 O.S. § 131, each of Oklahoma's 77 counties elects a
// County Assessor for a four-year term. Reads only the County column (`.dvmd_tm_col_0`) and Name
// column (`.dvmd_tm_col_2`) from the Divi Table Maker grid; street addresses, email addresses, and
// phone numbers are never parsed or retained, and every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['ok-caaok-assessors'] as const;

export const OK_CAAOK_ASSESSORS_URL = 'https://caaok.org/current-assessors/';
export const OK_CAAOK_MIN_COUNTIES = 72;

export const OK_CAAOK_ASSESSORS: DirectorySource = {
  key: 'ok-caaok-assessors',
  state: 'OK',
  name: 'County Assessor Association of Oklahoma (CAAOK) Current Assessors Directory',
  publisher: 'County Assessor Association of Oklahoma',
  url: OK_CAAOK_ASSESSORS_URL,
  hosts: ['caaok.org'],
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
    'Public single-page directory of sitting elected County Assessors across all 77 Oklahoma counties. Reads only county and assessor name cells; addresses, emails, and phones are discarded at parse.',
};

const MAX_BYTES = 1_500_000;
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
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|assessor|county)\b/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:CPA|CAE|CMA|AAS|RES|MBA|MPA|JD|Esq\.?))+$/iu;
const ROW_CLASS_RE = /\bdvmd_tm_row_(\d+)\b/u;
const COL_CLASS_RE = /\bdvmd_tm_col_(\d+)\b/u;

function canonicalOkCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '') return null;
  const override = COUNTY_CANONICAL_OVERRIDES[cleaned.toLowerCase()];
  if (override !== undefined) return override;
  const full = `${cleaned} County`;
  return COUNTY_NAME_RE.test(full) ? full : null;
}

/** Maps an Oklahoma CAAOK County Assessor row to its canonical Oklahoma template title. */
export function okCaaokAssessorTitle(unitName: string, role: string): string | null {
  if (role !== 'Assessor') return null;
  if (!COUNTY_NAME_RE.test(unitName)) return null;
  return `${unitName} Assessor`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the CAAOK Current Assessors Divi Table Maker HTML into `DirectoryRow` entries.
 * Returns null if the expected grid cells are absent or fewer than `minCounties` counties parse.
 */
export function parseOkCaaokAssessorsHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minCounties: number | null = OK_CAAOK_MIN_COUNTIES,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const cells = $('.dvmd_tm_tcell.dvmd_tm_tdata').toArray();
  if (cells.length === 0) return null;

  // Group Divi grid cells by row index (`dvmd_tm_row_<n>`), keeping only col 0 (County) and col 2 (Name).
  const byRow = new Map<number, { county?: string; name?: string }>();
  for (const cell of cells) {
    const className = $(cell).attr('class') ?? '';
    const rowMatch = ROW_CLASS_RE.exec(className);
    const colMatch = COL_CLASS_RE.exec(className);
    if (!rowMatch?.[1] || !colMatch?.[1]) continue;
    const rowIdx = Number(rowMatch[1]);
    const colIdx = Number(colMatch[1]);
    if (rowIdx === 0) continue;
    if (colIdx !== 0 && colIdx !== 2) continue;

    const entry = byRow.get(rowIdx) ?? {};
    const text = words($(cell).find('.dvmd_tm_cdata').text() || $(cell).text());
    if (colIdx === 0) entry.county = text;
    else entry.name = text;
    byRow.set(rowIdx, entry);
  }

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const [, entry] of [...byRow.entries()].sort((a, b) => a[0] - b[0])) {
    const rawCounty = entry.county ?? '';
    const rawName = (entry.name ?? '').replace(CREDENTIAL_RE, '').trim();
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
        directory: OK_CAAOK_ASSESSORS.key,
        unit: { state: 'OK', name: county, kind: 'county', county: null },
        officeTitle: 'Assessor',
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | County Assessor | ${holder.full}`,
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

/** Fetches and parses the County Assessor Association of Oklahoma directory. */
export async function readOkCaaokAssessors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OK_CAAOK_ASSESSORS.key;
  const page = await fetchBody(ctx, OK_CAAOK_ASSESSORS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OK',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseOkCaaokAssessorsHtml(html, {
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
