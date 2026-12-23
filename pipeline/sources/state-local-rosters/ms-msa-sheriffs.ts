// Mississippi sitting elected County Sheriffs from the Mississippi Sheriffs' Association (MSA)
// public directory (`www.mssheriff.org/directory`). Under Miss. Const. art. V, § 135, each of
// Mississippi's 82 counties elects a Sheriff for a four-year term.
//
// Reads only the sheriff name and county line from each directory table cell; street addresses,
// P.O. boxes, phone numbers, and fax numbers are never retained.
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

export const SOURCE_IDS = ['ms-msa-sheriffs'] as const;

export const MS_MSA_DIRECTORY_URL = 'https://www.mssheriff.org/directory';
export const MS_COUNTY_COUNT = 82;

export const MS_MSA_SHERIFFS: DirectorySource = {
  key: 'ms-msa-sheriffs',
  state: 'MS',
  name: "Mississippi Sheriffs' Association Directory",
  publisher: "Mississippi Sheriffs' Association",
  url: MS_MSA_DIRECTORY_URL,
  hosts: ['www.mssheriff.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: MS_MSA_DIRECTORY_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Public statewide directory of sitting elected County Sheriffs across all 82 Mississippi counties. Street addresses, P.O. boxes, phones, and faxes are dropped at parse.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|sheriff|county|non[\s-]?member|n\/a)\b/iu;

const SPECIAL_MS_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  DESOTO: 'DeSoto',
  'DE SOTO': 'DeSoto',
});

const IsoDateSchema = z.iso.date();

/** Normalizes a Mississippi county line into canonical `<Name> County` form. */
export function normalizeMsCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(cleaned)) return null;
  const special = SPECIAL_MS_COUNTIES[cleaned.toUpperCase()];
  if (special !== undefined) return `${special} County`;
  return `${cleaned} County`;
}

/** Maps a Mississippi MSA sheriff row to its canonical template office title. */
export function msMsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,35} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Mississippi Sheriffs' Association directory HTML into `DirectoryRow` entries across
 * Mississippi's 82 counties. Returns null if fewer than `minCounties` valid county cells are found
 * or if a county is duplicated.
 */
export function parseMsMsaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties = 75,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cells = $('td').toArray();
  if (cells.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const td of cells) {
    const cellHtml = $(td).html() ?? '';
    if (!/\bCounty\b/iu.test(cellHtml)) continue;
    const lines = cellHtml
      .split(/<br\s*\/?>|<\/p>|<\/div>/iu)
      .map((part) => words(load(part).text()))
      .filter((part) => part !== '');

    const countyIdx = lines.findIndex((line) =>
      /^[A-Za-z][A-Za-z .'-]{1,35}\s+County$/iu.test(line),
    );
    if (countyIdx <= 0) continue;

    const countyName = normalizeMsCountyName(lines[countyIdx] ?? '');
    if (countyName === null) continue;

    const countyKey = countyName.toLowerCase();
    if (seen.has(countyKey)) return null;
    seen.add(countyKey);

    const rawName = words(lines[countyIdx - 1] ?? '')
      .replace(/^(?:sheriff|hon\.?)\s+/iu, '')
      .replace(/\s+,/gu, ',')
      .trim();
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: MS_MSA_SHERIFFS.key,
        unit: { state: 'MS', name: countyName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${countyName} | Sheriff | ${rawName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (seen.size < minCounties) return null;

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Mississippi Sheriffs' Association Directory through the fetcher. */
export async function readMsMsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MS_MSA_SHERIFFS.key;
  const file = await fetchBody(ctx, MS_MSA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MS',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMsMsaSheriffsHtml(html, {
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
