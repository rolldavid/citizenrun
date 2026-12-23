// South Carolina sitting elected County Auditors and County Treasurers from the South Carolina
// Association of Auditors, Treasurers, and Tax Collectors (SCATT) public directories
// (`https://www.scatt.org/auditors/` and `https://www.scatt.org/treasurers/`).
//
// Under S.C. Code §§ 12-39-10 and 12-45-10, South Carolina counties elect a County Auditor and a
// County Treasurer for four-year terms. Reads only the county heading and official name from each
// table cell; email links and images are discarded at parse, and every emitted row passes
// `cleanRows`.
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

export const SOURCE_IDS = ['sc-scatt-officers'] as const;

export const SC_SCATT_AUDITORS_URL = 'https://www.scatt.org/auditors/';
export const SC_SCATT_TREASURERS_URL = 'https://www.scatt.org/treasurers/';
export const SC_SCATT_MIN_ROWS = 75;

export const SC_SCATT_OFFICERS: DirectorySource = {
  key: 'sc-scatt-officers',
  state: 'SC',
  name: 'South Carolina Association of Auditors, Treasurers, and Tax Collectors Directory',
  publisher: 'South Carolina Association of Auditors, Treasurers, and Tax Collectors',
  url: SC_SCATT_AUDITORS_URL,
  hosts: ['www.scatt.org'],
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
    'Public statewide directories of sitting elected South Carolina county Auditors and county Treasurers across all 46 counties from SCATT. Reads only the county and official name lines; email links are discarded at parse.',
};

const MAX_HTML_BYTES = 500_000;
const IsoDateSchema = z.iso.date();

const COUNTY_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const HONORIFIC_RE = /^(?:Hon(?:orable)?\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:CPA|CGFO|MPA|Jr\.?|Sr\.?|II|III|IV|V))+$/iu;
const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|deputy|assistant|office|none|n\/a|unknown)\b/iu;

function normalizeGenerationalSuffix(name: string): string {
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

function stripNonGenerationalCredentials(name: string): string {
  return words(name.replace(/(?:,?\s+(?:CPA|CGFO|MPA|MBA|Ph\.?D\.?))+$/iu, ''));
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes a South Carolina county label into canonical `<Name> County` form. */
export function normalizeScCounty(raw: string): string | null {
  const m = COUNTY_RE.exec(words(raw));
  if (!m?.[1]) return null;
  const base = words(m[1]);
  if (/^mc\s*cormick$/iu.test(base)) return 'McCormick County';
  return `${base} County`;
}

/** Canonical South Carolina County Auditor / Treasurer template title. */
export function scScattOfficerTitle(unitName: string, role: string): string | null {
  if (!unitName.endsWith(' County')) return null;
  if (role === 'Auditor' || role === 'Treasurer') return `${unitName} ${role}`;
  return null;
}

/** Parses one SCATT Auditors or Treasurers HTML table page into `DirectoryRow` entries. */
export function parseScScattPageHtml(
  html: string,
  officeTitle: 'Auditor' | 'Treasurer',
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const cells = $('table td').toArray();
  if (cells.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const td of cells) {
    const cell = $(td).clone();
    // Strip mailto links and images before splitting lines so email text is never read.
    cell.find('a[href^="mailto:"], img, script, style').remove();
    const lines = (cell.html() ?? '')
      .split(/<br\s*\/?>|<\/p>|<\/div>/iu)
      .map((seg) => words(load(`<span>${seg}</span>`).text()))
      .filter((line) => line !== '' && !line.includes('@'));

    const countyIdx = lines.findIndex((line) => COUNTY_RE.test(line));
    if (countyIdx === -1) continue;

    const county = normalizeScCounty(lines[countyIdx] ?? '');
    if (county === null) continue;

    const key = `${county.toLowerCase()}|${officeTitle}`;
    if (seen.has(key)) continue;

    const rawNameLine = lines[countyIdx + 1] ?? '';
    const cleanedName = normalizeGenerationalSuffix(
      stripNonGenerationalCredentials(words(rawNameLine.replace(HONORIFIC_RE, ''))),
    );
    const checkBase = cleanedName.replace(CREDENTIAL_RE, '').trim();
    if (checkBase === '' || NON_INCUMBENT.test(checkBase)) {
      unread.push(`${county} | non_sitting`);
      continue;
    }

    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      unread.push(`${county} | invalid_name:${cleanedName}`);
      continue;
    }

    seen.add(key);
    rows.push(
      directoryRow({
        directory: SC_SCATT_OFFICERS.key,
        unit: { state: 'SC', name: county, kind: 'county', county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | ${officeTitle} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  return rows.length === 0 ? null : { rows, unread };
}

/** Fetches and parses all sitting South Carolina County Auditors and Treasurers from SCATT. */
export async function readScScattOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = SC_SCATT_OFFICERS.key;
  const pages: readonly (readonly [string, 'Auditor' | 'Treasurer'])[] = [
    [SC_SCATT_AUDITORS_URL, 'Auditor'],
    [SC_SCATT_TREASURERS_URL, 'Treasurer'],
  ];

  const allRows: DirectoryRow[] = [];
  let unread = 0;

  for (const [url, officeTitle] of pages) {
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'SC',
    });
    if (file.kind !== 'ok') return readFailure(directory, file);
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseScScattPageHtml(html, officeTitle, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    unread += parsed.unread.length;
    allRows.push(...parsed.rows);
  }

  allRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.officeTitle ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.officeTitle ?? ''}`,
    ),
  );

  const cleaned = cleanRows(allRows);
  if (cleaned.rows.length < SC_SCATT_MIN_ROWS) {
    return { kind: 'format', directory, url: SC_SCATT_AUDITORS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pages.length, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
