// Kansas sitting elected County Registers of Deeds from the Kansas Register of Deeds Association
// (KRODA) statewide directory (`ksrods.com/contact-information/`). Under Kan. Stat. Ann. § 19-1201,
// each of Kansas's 105 counties elects a Register of Deeds for a four-year term.
//
// Reads ONLY column 0 (County) and column 1 (Register of Deeds Name) from the directory table;
// phone numbers (column 2) and email addresses (column 3) are never parsed or retained.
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

export const SOURCE_IDS = ['ks-kroda-registers-of-deeds'] as const;

export const KS_KRODA_DIRECTORY_URL = 'https://ksrods.com/contact-information/';
export const KS_COUNTY_MIN = 100;

export const KS_KRODA_REGISTERS_OF_DEEDS: DirectorySource = {
  key: 'ks-kroda-registers-of-deeds',
  state: 'KS',
  name: 'Kansas Register of Deeds Association Directory',
  publisher: 'Kansas Register of Deeds Association',
  url: KS_KRODA_DIRECTORY_URL,
  hosts: ['ksrods.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'termYears'],
  notes:
    'Single-page statewide table of sitting elected Kansas County Registers of Deeds across all 105 counties published by KRODA. Reads only County and Name columns; phone and email columns are ignored at parse.',
};

const MAX_BYTES = 1_000_000;
const COUNTY_NAME_RE = /^[A-Za-z][A-Za-z .'-]{1,30}$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|register|county|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Ensures single-letter middle initials without a period (e.g. `Sandra J Baugher`) normalize cleanly. */
function normalizeInitials(raw: string): string {
  return words(raw)
    .split(' ')
    .map((token, idx, arr) =>
      idx > 0 && idx < arr.length - 1 && /^[A-Z]$/u.test(token) ? `${token}.` : token,
    )
    .join(' ');
}

/**
 * Parses the Kansas Register of Deeds Association directory HTML table into `DirectoryRow`
 * entries. Returns null if fewer than `minExpected` counties are parsed or duplicate counties
 * appear.
 */
export function parseKsKrodaHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = KS_COUNTY_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const trs = $('table tr').toArray();
  if (trs.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const tr of trs) {
    const cells = $(tr).find('td, th').toArray();
    if (cells.length < 2) continue;

    const rawCounty = words($(cells[0]).text()).replace(/\s+county$/iu, '');
    const rawNameCell = words($(cells[1]).text());
    if (/^county$/iu.test(rawCounty) && /^name$/iu.test(rawNameCell)) continue;
    if (rawCounty === '' || !COUNTY_NAME_RE.test(rawCounty)) continue;

    const countyName = `${rawCounty} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    if (rawNameCell === '' || BLOCKED_NAME_RE.test(rawNameCell)) {
      unread.push(`${countyName} | ${rawNameCell}`);
      continue;
    }

    const normalizedName = normalizeInitials(rawNameCell);
    const holder = holderName(normalizedName);
    if (holder === null || hasUnsafeComma(normalizedName, holder)) {
      unread.push(`${countyName} | ${rawNameCell}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: KS_KRODA_REGISTERS_OF_DEEDS.key,
        unit: { state: 'KS', name: countyName, kind: 'county', county: null },
        officeTitle: 'Register of Deeds',
        holder,
        selection: 'elected',
        termYears: 4,
        sourceUrl: source.sourceUrl,
        quote: `${countyName} — Register of Deeds: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Kansas Register of Deeds Association directory through the fetcher. */
export async function readKsKrodaRegistersOfDeeds(ctx: RunContext): Promise<DirectoryRead> {
  const directory = KS_KRODA_REGISTERS_OF_DEEDS.key;
  const file = await fetchBody(ctx, KS_KRODA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'KS',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseKsKrodaHtml(html, {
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
