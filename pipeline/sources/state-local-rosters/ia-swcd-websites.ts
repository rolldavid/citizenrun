// Iowa Soil and Water Conservation Districts directory from the Iowa Department of Agriculture
// and Land Stewardship (IDALS) Financial and Reports Management System
// (`https://costshare.iowaagriculture.gov/districts`).
//
// Reads the statewide district dropdown listing all 100 Iowa Soil and Water Conservation Districts
// and maps each district to its official IDALS district page URL. Zero personal contact data is
// read or retained.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ia-idals-swcd-websites'] as const;

export const IA_SWCD_WEBSITES_URL = 'https://costshare.iowaagriculture.gov/districts';

export const IA_IDALS_SWCD_WEBSITES: DirectorySource = {
  key: 'ia-idals-swcd-websites',
  state: 'IA',
  name: 'Iowa Soil and Water Conservation Districts Directory',
  publisher: 'Iowa Department of Agriculture and Land Stewardship',
  url: IA_SWCD_WEBSITES_URL,
  hosts: ['costshare.iowaagriculture.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.iowa.gov/policies',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officePage'],
  notes:
    'Single-page statewide index of all 100 Iowa Soil and Water Conservation Districts on IDALS costshare.iowaagriculture.gov; emits each district name and official IDALS district page URL with zero personal contact data.',
};

const MAX_BYTES = 1_500_000;
const SLUG_RE = /^[a-z0-9-]+-swcd$/u;
const SWCD_LABEL_RE = /^(.+?)\s+SWCD$/iu;
const DIRECTIONAL_COUNTY_RE = /^(?:East|West|North|South)\s+(.+)$/iu;

function titleCaseWord(token: string): string {
  return token
    .split(/(['’-])/u)
    .map((part) => {
      if (part === "'" || part === '’' || part === '-' || part === '') return part;
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join('');
}

/** Converts an IDALS all-caps SWCD label (`ADAIR SWCD`, `O'BRIEN SWCD`) into title case. */
export function normalizeIaSwcdName(rawLabel: string): {
  readonly districtName: string;
  readonly county: string;
} | null {
  const cleaned = words(rawLabel);
  const match = SWCD_LABEL_RE.exec(cleaned);
  if (!match?.[1]) return null;
  const base = words(match[1]).split(' ').map(titleCaseWord).join(' ');
  if (base === '') return null;
  const dirMatch = DIRECTIONAL_COUNTY_RE.exec(base);
  const county = dirMatch?.[1] ? words(dirMatch[1]) : base;
  return {
    districtName: `${base} Soil and Water Conservation District`,
    county,
  };
}

/** Parses the IDALS Districts index HTML into one DirectoryRow per Iowa SWCD. */
export function parseIaSwcdWebsites(
  html: string,
  day: string,
  sourceUrl: string = IA_SWCD_WEBSITES_URL,
): DirectoryRead {
  const directory = IA_IDALS_SWCD_WEBSITES.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const options = $('select option[value]').toArray();
  if (options.length === 0) return invalid;

  const seenSlugs = new Set<string>();
  const candidates: DirectoryRow[] = [];

  for (const el of options) {
    const slug = words($(el).attr('value') ?? '').toLowerCase();
    const label = words($(el).text());
    if (!SLUG_RE.test(slug) || !SWCD_LABEL_RE.test(label)) continue;
    if (seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);

    const parsed = normalizeIaSwcdName(label);
    if (parsed === null) continue;

    const officePage = officialUrl(`https://costshare.iowaagriculture.gov/districts/${slug}`);
    if (officePage === null) continue;

    candidates.push(
      directoryRow({
        directory,
        unit: {
          state: 'IA',
          name: parsed.districtName,
          kind: 'special_district',
          county: parsed.county,
        },
        officePage,
        sourceUrl,
        quote: `${label} -> /districts/${slug}`,
        readOn: day,
      }),
    );
  }

  if (candidates.length === 0) return invalid;
  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Reads the Iowa IDALS Soil and Water Conservation Districts index through the fetcher. */
export async function readIaSwcdWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IA_IDALS_SWCD_WEBSITES.key;
  const res = await fetchBody(ctx, IA_SWCD_WEBSITES_URL, {
    class: 'adapter',
    state: 'IA',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    const html = new TextDecoder('utf-8', { fatal: true }).decode(res.bytes);
    return parseIaSwcdWebsites(html, ctx.today, res.finalUrl);
  } catch {
    return { kind: 'format', directory, url: res.finalUrl };
  }
}
