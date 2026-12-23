// Alabama sitting elected county Revenue Commissioners, Tax Assessors, Tax Collectors, and
// License Commissioners plus official county websites from the Alabama Department of Revenue
// County Offices directory (`www.revenue.alabama.gov/property-tax/county-offices-appraisal-assessment-records/`).
//
// Reads only the county `<h2>` headings, `<strong>Name, Title</strong>` officer lines for
// statutory elected county tax/revenue offices, and non-vendor official county website links;
// courthouse street addresses, PO boxes, phone numbers, and fax numbers are never parsed or retained.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['al-dor-county-officers'] as const;

export const AL_DOR_OFFICES_URL =
  'https://www.revenue.alabama.gov/property-tax/county-offices-appraisal-assessment-records/';
export const AL_COUNTY_COUNT = 67;

export const AL_DOR_OFFICERS: DirectorySource = {
  key: 'al-dor-county-officers',
  state: 'AL',
  name: 'Alabama Department of Revenue County Offices Directory',
  publisher: 'Alabama Department of Revenue',
  url: AL_DOR_OFFICES_URL,
  hosts: ['www.revenue.alabama.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.revenue.alabama.gov/tax-policy/open-records-request-policy/',
    sentence:
      'No site terms of use page found; public records directory published by the Alabama Department of Revenue with no restriction on reading or reusing official county officer listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection', 'unitSite'],
  notes:
    'Official directory of sitting elected Alabama county Revenue Commissioners, Tax Assessors, Tax Collectors, and License Commissioners across all 67 counties, plus verified county government websites. Appointed roles, vendor CAMA portals, addresses, phones and faxes are excluded at parse.',
};

const MAX_BYTES = 2_000_000;

export type AlDorRole =
  'Revenue Commissioner' | 'Tax Assessor' | 'Tax Collector' | 'License Commissioner';

const ACCEPTED_ROLES: Readonly<Record<string, AlDorRole>> = Object.freeze({
  'revenue commissioner': 'Revenue Commissioner',
  'tax assessor': 'Tax Assessor',
  'tax collector': 'Tax Collector',
  'license commissioner': 'License Commissioner',
});

const COUNTY_HEADING_RE = /^([A-Za-z][A-Za-z .'-]{1,35})(?:\s+County)?$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|commissioner|assessor|collector|director|assistant|deputy|chief|county|probate)\b/iu;

const BLOCKED_WEBSITE_HOST_SUFFIXES = [
  'revenue.alabama.gov',
  'alabama.gov',
  'capturecama.com',
  'arcgis.com',
  'alabamagis.com',
  'altags.com',
  'countygovservices.com',
  'kcsgis.com',
  'qpublic.net',
  'schneidercorp.com',
  'delta-computer.com',
  'ingenious.com',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'youtube.com',
  'linkedin.com',
  'google.com',
  'outlook.com',
] as const;

const IsoDateSchema = z.iso.date();

/** Maps an Alabama DOR county officer row to its canonical Alabama county template title. */
export function alDorOfficerTitle(unitName: string, role: string): string | null {
  if (!/^[A-Za-z][A-Za-z .'-]{1,35} County$/u.test(unitName)) return null;
  const canonical = ACCEPTED_ROLES[role.toLowerCase()];
  if (canonical === undefined) return null;
  return `${unitName} ${canonical}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeCountyWebsite(rawHref: string): string | null {
  const normalized = officialUrl(rawHref);
  if (normalized === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    BLOCKED_WEBSITE_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
  ) {
    return null;
  }
  // Keep only county-owned domains (exclude third-party GIS/tax-map subdomains).
  if (/^(?:maps|gis|eringcapture|taxmap|parcel|search)\./iu.test(host)) return null;
  return `https://${host}/`;
}

/**
 * Parses the Alabama Department of Revenue County Offices HTML page into `DirectoryRow` entries.
 * Returns null if county headings are missing, duplicate, or do not match `expectedCount`.
 */
export function parseAlDorOfficersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = AL_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const headings = $('h2.wp-block-heading').toArray();
  const countyHeadings = headings.filter((el) => {
    const text = words($(el).text());
    const hasAnchor = $(el).find('a[name], a[id]').length > 0;
    return (hasAnchor || /\s+County$/iu.test(text)) && COUNTY_HEADING_RE.test(text);
  });
  if (countyHeadings.length === 0) return null;
  if (expectedCount !== null && countyHeadings.length !== expectedCount) return null;

  const seenCounties = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const h2El of countyHeadings) {
    const headingText = words($(h2El).text());
    const match = COUNTY_HEADING_RE.exec(headingText);
    if (match?.[1] === undefined) continue;
    const baseCounty = words(match[1].replace(/\s+County$/iu, ''));
    if (baseCounty === '') continue;
    const countyName = `${baseCounty} County`;
    const countyKey = countyName.toLowerCase();
    if (seenCounties.has(countyKey)) return null;
    seenCounties.add(countyKey);

    const sectionNodes = $(h2El).nextUntil('h2.wp-block-heading').toArray();
    const seenCountyRoles = new Set<string>();
    let countySite: string | null = null;
    let countySiteHref = '';

    for (const node of sectionNodes) {
      const el = $(node);

      for (const strongEl of el.find('strong').toArray()) {
        const line = words($(strongEl).text());
        const lastComma = line.lastIndexOf(',');
        if (lastComma < 1) continue;

        const rawName = words(line.slice(0, lastComma));
        const rawRole = words(line.slice(lastComma + 1));
        const canonicalRole = ACCEPTED_ROLES[rawRole.toLowerCase()];
        if (canonicalRole === undefined) continue;

        if (seenCountyRoles.has(canonicalRole)) {
          unread.push(`duplicate_role:${countyName}|${canonicalRole}`);
          continue;
        }
        seenCountyRoles.add(canonicalRole);

        if (rawName === '' || BLOCKED_NAME.test(rawName)) {
          unread.push(`${countyName} | ${line}`);
          continue;
        }
        const holder = holderName(rawName);
        if (holder === null || hasUnsafeComma(rawName, holder)) {
          unread.push(`${countyName} | ${line}`);
          continue;
        }

        rows.push(
          directoryRow({
            directory: AL_DOR_OFFICERS.key,
            unit: { state: 'AL', name: countyName, kind: 'county', county: null },
            officeTitle: canonicalRole,
            holder,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${countyName} | ${line}`,
            readOn: source.readOn,
          }),
        );
      }

      if (countySite === null) {
        for (const aEl of el.find('a[href]').toArray()) {
          const href = ($(aEl).attr('href') ?? '').trim();
          const linkText = words($(aEl).text());
          if (!/^https?:\/\//iu.test(href)) continue;
          if (/record\s+search|citizen\s+access|parcel|gis|map/iu.test(linkText)) continue;
          const site = normalizeCountyWebsite(href);
          if (site !== null) {
            countySite = site;
            countySiteHref = href;
            break;
          }
        }
      }
    }

    if (countySite !== null) {
      rows.push(
        directoryRow({
          directory: AL_DOR_OFFICERS.key,
          unit: { state: 'AL', name: countyName, kind: 'county', county: null },
          unitSite: countySite,
          sourceUrl: source.sourceUrl,
          quote: `${countyName} -> ${countySiteHref}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''),
  );
  return { rows, unread };
}

/** Reads the Alabama Department of Revenue County Offices directory through the fetcher. */
export async function readAlDorOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AL_DOR_OFFICERS.key;
  const file = await fetchBody(ctx, AL_DOR_OFFICES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseAlDorOfficersHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
