// Kentucky sitting elected county officials from the Kentucky Association of Counties (KACo)
// County Officials Directory (`www.kaco.org/county-information/county-officials-directory/`).
// Covers all 120 Kentucky counties across constitutional and statutory elected county offices
// (County Judge/Executive, County Sheriff, County Clerk, County Attorney, Commonwealth's Attorney,
// Circuit Court Clerk, County Coroner, County Jailer, Property Valuation Administrator, County
// Magistrate, and County Commissioner).
//
// Reads only the county heading, official name, and office title from each card; street addresses,
// cities, ZIP codes, and phone numbers are ignored at parse and every row passes `cleanRows`.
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

export const SOURCE_IDS = ['ky-kaco-officials'] as const;

export const KY_KACO_DIRECTORY_URL =
  'https://www.kaco.org/county-information/county-officials-directory/?coId=All&title=All';
export const KY_KACO_PAGE_URL =
  'https://www.kaco.org/county-information/county-officials-directory/';
export const KY_COUNTY_COUNT = 120;

export const KY_KACO_OFFICIALS: DirectorySource = {
  key: 'ky-kaco-officials',
  state: 'KY',
  name: 'Kentucky Association of Counties County Officials Directory',
  publisher: 'Kentucky Association of Counties (KACo)',
  url: KY_KACO_DIRECTORY_URL,
  hosts: ['www.kaco.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: KY_KACO_PAGE_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Public statewide directory of sitting elected county officials across all 120 Kentucky counties. Street addresses and phone numbers are dropped at parse.',
};

const MAX_BYTES = 6_000_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|to\s+be\s+determined|no\s+listing|n\/a)\b/iu;

const HONORIFIC_PREFIX = /^(?:hon\.?|honorable|judge|sheriff|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu;

const IsoDateSchema = z.iso.date();

type KyOfficeSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
};

const KY_OFFICE_MAP: Readonly<Record<string, KyOfficeSpec>> = Object.freeze({
  'county sheriff': { officeTitle: 'Sheriff', bodyName: null },
  'county judge/executive': { officeTitle: 'Judge/Executive', bodyName: null },
  'county clerk': { officeTitle: 'Clerk', bodyName: null },
  'county attorney': { officeTitle: 'Attorney', bodyName: null },
  'circuit court clerk': { officeTitle: 'Circuit Court Clerk', bodyName: null },
  'county coroner': { officeTitle: 'Coroner', bodyName: null },
  'county jailer': { officeTitle: 'Jailer', bodyName: null },
  'county pva': { officeTitle: 'Property Valuation Administrator', bodyName: null },
  'commonwealth attorney': { officeTitle: "Commonwealth's Attorney", bodyName: null },
  'county magistrate': { officeTitle: 'Magistrate', bodyName: 'Fiscal Court' },
  'county commissioner': { officeTitle: 'Commissioner', bodyName: 'Fiscal Court' },
});

const SPECIAL_KY_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  MCCRACKEN: 'McCracken',
  MCCREARY: 'McCreary',
  MCLEAN: 'McLean',
  LARUE: 'LaRue',
});

/** Normalizes a Kentucky county heading into canonical `<Name> County` form. */
export function normalizeKyCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(cleaned)) return null;
  const special = SPECIAL_KY_COUNTIES[cleaned.toUpperCase()];
  if (special !== undefined) return `${special} County`;
  return `${cleaned} County`;
}

/** Maps a KACo Kentucky county official row to its canonical template office title. */
export function kyKacoOfficialTitle(unitName: string, role: string): string | null {
  if (!/^[A-Za-z][A-Za-z .'-]{1,35} County$/u.test(unitName)) return null;
  switch (role) {
    case 'Sheriff':
    case 'Judge/Executive':
    case 'Clerk':
    case 'Attorney':
    case 'Circuit Court Clerk':
    case 'Coroner':
    case 'Jailer':
    case 'Property Valuation Administrator':
    case 'Magistrate':
      return `${unitName} ${role}`;
    case "Commonwealth's Attorney":
      return `${unitName} Commonwealth's Attorney`;
    default:
      return null;
  }
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cleanPersonName(raw: string): string {
  return words(raw).replace(HONORIFIC_PREFIX, '').replace(/\s+,/gu, ',').trim();
}

/**
 * Parses the KACo County Officials Directory HTML into `DirectoryRow` entries across all 120
 * Kentucky counties. Returns null if the expected `.contact-county` cards are missing or below the
 * minimum county threshold.
 */
export function parseKyKacoOfficialsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties = 100,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.contact-county').toArray();
  if (cards.length === 0) return null;

  const counties = new Set<string>();
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const card of cards) {
    const rawCounty = words($(card).find('.title-county-name-all').first().text());
    const countyName = normalizeKyCountyName(rawCounty);
    if (countyName === null) {
      if (rawCounty !== '') unread.push(`invalid_county:${rawCounty}`);
      continue;
    }

    const rawTitle = words($(card).find('.official-title').first().text());
    const spec = KY_OFFICE_MAP[rawTitle.toLowerCase()];
    if (spec === undefined) {
      if (rawTitle !== '') unread.push(`unknown_title:${countyName}:${rawTitle}`);
      continue;
    }

    const rawName = cleanPersonName($(card).find('.official-name').first().text());
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawTitle} | ${rawName}`);
      continue;
    }

    counties.add(countyName);
    const dedupKey = `${countyName.toLowerCase()}|${spec.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: KY_KACO_OFFICIALS.key,
        unit: { state: 'KY', name: countyName, kind: 'county', county: null },
        officeTitle: spec.officeTitle,
        bodyName: spec.bodyName,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${countyName} | ${rawTitle} | ${rawName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (counties.size < minCounties) return null;

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Kentucky Association of Counties County Officials Directory through the fetcher. */
export async function readKyKacoOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = KY_KACO_OFFICIALS.key;
  const file = await fetchBody(ctx, KY_KACO_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'KY',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseKyKacoOfficialsHtml(html, {
    sourceUrl: KY_KACO_PAGE_URL,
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
