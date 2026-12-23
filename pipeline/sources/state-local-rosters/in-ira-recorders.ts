// Indiana sitting elected County Recorders and official recorder office links from the Indiana
// Recorders Association (IRA) interactive map directory
// (`indianarecorders.org/about-us/map-of-indiana-counties/`). Under Ind. Const. art. 6, § 2,
// each of Indiana's 92 counties elects a County Recorder for a four-year term.
//
// Reads only the `us_in_config` map entry hover label (`COUNTY - Recorder Name - Software`) and
// validated official recorder URL; no contact fields exist in the map config.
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

export const SOURCE_IDS = ['in-ira-recorders'] as const;

export const IN_IRA_RECORDERS_URL =
  'https://indianarecorders.org/about-us/map-of-indiana-counties/';
export const IN_COUNTY_MIN = 88;

export const IN_IRA_RECORDERS: DirectorySource = {
  key: 'in-ira-recorders',
  state: 'IN',
  name: 'Indiana Recorders Association County Map Directory',
  publisher: 'Indiana Recorders Association',
  url: IN_IRA_RECORDERS_URL,
  hosts: ['indianarecorders.org'],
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
    'Single-page statewide directory of sitting elected Indiana County Recorders across all 92 counties published by IRA. Reads only county names, recorder names, and official county recorder URLs from the embedded map config; no contact data is present or retained.',
};

const MAX_BYTES = 1_500_000;
const ENTRY_RE =
  /'us_in_\d+'\s*:\s*\{[\s\S]*?'hover'\s*:\s*'((?:\\'|[^'])*)'[\s\S]*?'url'\s*:\s*'((?:\\'|[^'])*)'/gu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|recorder|county)\b/iu;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'indianarecorders.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
]);

const COUNTY_SPECIAL: Readonly<Record<string, string>> = {
  dekalb: 'DeKalb',
  lagrange: 'LaGrange',
  laporte: 'LaPorte',
  'st. joseph': 'St. Joseph',
  'st joseph': 'St. Joseph',
};

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeInCounty(raw: string): string {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  const special = COUNTY_SPECIAL[cleaned.toLowerCase()];
  if (special !== undefined) return `${special} County`;
  const titled = cleaned
    .split(/\s+/u)
    .map((w) => `${w.slice(0, 1).toUpperCase()}${w.slice(1).toLowerCase()}`)
    .join(' ');
  return `${titled} County`;
}

function officialInRecorderUrl(raw: string): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

/**
 * Parses the Indiana Recorders Association interactive map page into `DirectoryRow` entries.
 * Returns null if fewer than `minExpected` counties are parsed or duplicate counties appear.
 */
export function parseInIraRecordersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = IN_COUNTY_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const match of html.matchAll(ENTRY_RE)) {
    const hoverRaw = (match[1] ?? '').replace(/\\'/gu, "'");
    const urlRaw = (match[2] ?? '').replace(/\\'/gu, "'").trim();
    const hoverText = words(load(`<div>${hoverRaw}</div>`).text());
    const parts = hoverText
      .split(/\s+[-–—]\s+/u)
      .map((p) => words(p))
      .filter((p) => p !== '');
    if (parts.length < 2) {
      if (hoverText !== '') unread.push(`invalid_hover:${hoverText}`);
      continue;
    }

    let rawCountyPart = parts[0] ?? '';
    let rawNamePart = parts[1] ?? '';
    // Handle occasional missing dash between uppercase county label and mixed-case recorder name
    // (e.g. `LAGRANGE Sheila Getz - Fidlar; ...`).
    const gluedMatch = /^([A-Z][A-Z .]+?)\s+([A-Z][a-z]+(?:\s+.+))$/u.exec(rawCountyPart);
    if (gluedMatch !== null) {
      rawCountyPart = words(gluedMatch[1] ?? '');
      rawNamePart = words(gluedMatch[2] ?? '');
    }

    const countyName = normalizeInCounty(rawCountyPart);
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const rawName = words(rawNamePart);
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    const officePage = officialInRecorderUrl(urlRaw);

    rows.push(
      directoryRow({
        directory: IN_IRA_RECORDERS.key,
        unit: { state: 'IN', name: countyName, kind: 'county', county: null },
        officeTitle: 'County Recorder',
        holder,
        selection: 'elected',
        officePage,
        sourceUrl: source.sourceUrl,
        quote: `${countyName} — County Recorder: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Indiana Recorders Association county map directory through the fetcher. */
export async function readInIraRecorders(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IN_IRA_RECORDERS.key;
  const file = await fetchBody(ctx, IN_IRA_RECORDERS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IN',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseInIraRecordersHtml(html, {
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
