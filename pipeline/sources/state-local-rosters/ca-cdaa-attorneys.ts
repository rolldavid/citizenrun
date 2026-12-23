// California sitting elected County District Attorneys from the California District Attorneys
// Association (CDAA) directory (`www.cdaa.org/CDAAweb/About-Us/California-District-Attorney-Offices.aspx`).
// Under Cal. Gov't Code § 24000(a) and Cal. Const. art. XI, § 1(b), each of California's 58
// counties elects a District Attorney for a four-year term.
//
// Reads only county headings (skipping municipal city attorney entries), the bold District Attorney
// name, and the official office website link; no contact fields are parsed or retained.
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

export const SOURCE_IDS = ['ca-cdaa-attorneys'] as const;

export const CA_CDAA_ATTORNEYS_URL =
  'https://www.cdaa.org/CDAAweb/About-Us/California-District-Attorney-Offices.aspx';
export const CA_COUNTY_COUNT = 58;

export const CA_CDAA_ATTORNEYS: DirectorySource = {
  key: 'ca-cdaa-attorneys',
  state: 'CA',
  name: 'California District Attorneys Association Offices Directory',
  publisher: 'California District Attorneys Association',
  url: CA_CDAA_ATTORNEYS_URL,
  hosts: ['www.cdaa.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'officePage', 'selection'],
  notes:
    'Single-page public directory of California county district attorneys published by CDAA. Filters to the 58 counties (skipping city attorneys) and reads only county name, district attorney name, and official office website URL.',
};

const MAX_BYTES = 1_000_000;
const COUNTY_HEADING_RE =
  /^(?:City\s+and\s+County\s+of\s+)?([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const SF_CITY_COUNTY_RE = /^City\s+and\s+County\s+of\s+San\s+Francisco$/iu;
const HONORIFIC_RE = /^(?:The\s+)?Hon(?:orable)?\.?\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|district\s+attorney|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a California CDAA district attorney row to its canonical CA county template title. */
export function caCdaaAttorneyTitle(unitName: string, role: string): string | null {
  if (role !== 'District Attorney') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} District Attorney`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseCountyHeading(raw: string): string | null {
  const text = words(raw);
  if (text === '' || /\bCity\s+Attorney\b/iu.test(text)) return null;
  if (SF_CITY_COUNTY_RE.test(text)) return 'San Francisco County';
  const match = COUNTY_HEADING_RE.exec(text);
  if (match === null) return null;
  return `${words(match[1] ?? '')} County`;
}

/**
 * Parses the California District Attorneys Association directory HTML into `DirectoryRow` entries.
 * Returns null if county headings are missing, duplicated, or fewer than `minExpected`.
 */
export function parseCaCdaaAttorneysHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = CA_COUNTY_COUNT - 2,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const paragraphs = $('p').toArray();
  if (paragraphs.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (let i = 0; i < paragraphs.length; i += 1) {
    const p = $(paragraphs[i]);
    if (p.find('strong').length > 0) continue;
    const countyName = parseCountyHeading(p.text());
    if (countyName === null) continue;

    // Look ahead to the next non-empty paragraph for the prosecutor's name and website.
    let detailIdx = i + 1;
    while (detailIdx < paragraphs.length && words($(paragraphs[detailIdx]).text()) === '') {
      detailIdx += 1;
    }
    if (detailIdx >= paragraphs.length) break;
    const detail = $(paragraphs[detailIdx]);
    const rawNameLine = words(detail.find('strong').first().text());
    if (rawNameLine === '') continue;

    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const cleanedName = words(rawNameLine.replace(HONORIFIC_RE, ''));
    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unread.push(`${countyName} | ${rawNameLine}`);
      continue;
    }
    const holder = holderName(cleanedName);
    if (holder === null || hasUnsafeComma(cleanedName, holder)) {
      unread.push(`${countyName} | ${rawNameLine}`);
      continue;
    }

    const href = words(detail.find('a[href]').first().attr('href') ?? '');
    const officePage = officialUrl(href);

    rows.push(
      directoryRow({
        directory: CA_CDAA_ATTORNEYS.key,
        unit: { state: 'CA', name: countyName, kind: 'county', county: null },
        officeTitle: 'District Attorney',
        holder,
        officePage,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | ${rawNameLine}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the California District Attorneys Association directory through the fetcher. */
export async function readCaCdaaAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_CDAA_ATTORNEYS.key;
  const file = await fetchBody(ctx, CA_CDAA_ATTORNEYS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaCdaaAttorneysHtml(html, {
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
