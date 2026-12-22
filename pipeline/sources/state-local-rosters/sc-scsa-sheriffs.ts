// South Carolina sitting elected County Sheriffs from the South Carolina Sheriffs' Association
// (SCSA) Find a Sheriff directory (`sheriffsc.org/find-a-sheriff/`). Under S.C. Const. art. V,
// § 24, each of South Carolina's 46 counties elects a Sheriff for a four-year term.
//
// Reads only the county and sheriff name from each interactive map path `aria-label` attribute
// (`<County> County, Sheriff <Name>`); no contact fields appear on the directory listing.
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

export const SOURCE_IDS = ['sc-scsa-sheriffs'] as const;

export const SC_SCSA_SHERIFFS_URL = 'https://sheriffsc.org/find-a-sheriff/';
export const SC_COUNTY_MIN = 44;

export const SC_SCSA_SHERIFFS: DirectorySource = {
  key: 'sc-scsa-sheriffs',
  state: 'SC',
  name: "South Carolina Sheriffs' Association Directory",
  publisher: "South Carolina Sheriffs' Association",
  url: SC_SCSA_SHERIFFS_URL,
  hosts: ['sheriffsc.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Single-page public directory of sitting South Carolina county sheriffs published by SCSA. Reads only county and sheriff names from SVG map path aria-label attributes; no contact fields are parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const ARIA_LABEL_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County,\s*Sheriff\s+(.+)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a South Carolina SCSA sheriff row to its canonical SC county template title. */
export function scScsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the South Carolina Sheriffs' Association directory HTML into `DirectoryRow` entries.
 * Returns null if county paths are missing, duplicated, or fewer than `minExpected`.
 */
export function parseScScsaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = SC_COUNTY_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const paths = $('path.scsa-c[aria-label]').toArray();
  const elements = paths.length > 0 ? paths : $('path[data-county][aria-label]').toArray();
  if (elements.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of elements) {
    const label = words($(el).attr('aria-label') ?? '');
    const match = ARIA_LABEL_RE.exec(label);
    if (match === null) {
      if (label !== '') unread.push(`invalid_label:${label}`);
      continue;
    }
    const countyName = `${words(match[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const rawName = words(match[2] ?? '');
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${label}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${label}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: SC_SCSA_SHERIFFS.key,
        unit: { state: 'SC', name: countyName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: label,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the South Carolina Sheriffs' Association directory through the fetcher. */
export async function readScScsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = SC_SCSA_SHERIFFS.key;
  const file = await fetchBody(ctx, SC_SCSA_SHERIFFS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'SC',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseScScsaSheriffsHtml(html, {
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
