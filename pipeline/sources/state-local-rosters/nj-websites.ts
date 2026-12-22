// New Jersey: the State of New Jersey's County and Municipal Web Sites directory on nj.gov.
// One HTML accordion page lists official web sites for New Jersey's counties and municipalities
// (cities, boroughs, townships, towns and villages), alongside a small number of police, fire,
// utility and county-office entries that are excluded so only general-purpose local units enter
// governing-body site discovery (B1). No personal contact data is read or retained (D-084).
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const NJ_WEBSITES_URL = 'https://www.nj.gov/nj/gov/county/localgov.shtml';

export const NJ_GOV_WEBSITES: DirectorySource = {
  key: 'nj-gov-websites',
  state: 'NJ',
  name: 'County and Municipal Web Sites',
  publisher: 'State of New Jersey',
  url: NJ_WEBSITES_URL,
  hosts: ['www.nj.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nj.gov/nj/legal.shtml',
    sentence:
      'The State of New Jersey has made the content of these pages available to the public and anyone may view, copy or distribute State information found here without obligation to the State, unless otherwise stated on particular material or information to which a restriction on free use may apply.',
    readOn: '2026-12-21',
  },
  fields: ['unitSite'],
  notes:
    'Single-page statewide A-Z directory of New Jersey county and municipal web sites; excludes police, fire, EMS, utilities, clerk, sheriff and social-media links so only local government units enter site discovery.',
};

const PAGE_MAX_BYTES = 2_000_000;

/** Sub-unit departments, special authorities and public-safety entries listed alongside municipalities. */
const NON_UNIT_LABEL =
  /\b(?:police|fire|ems|first\s+aid|ambulance|rescue|emergency\s+management|9-1-1|public\s+safety|utilities\s+authority|sewerage|clerks?'?s?\s+office|county\s+clerk|sheriff|recycling|library|school|chamber|historical|museum|housing\s+authority|parking\s+authority|transit|department|commission|division|bureau|board\s+of|fire\s+district)\b/iu;

const SOCIAL_HOSTS = new Set([
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'twitter.com',
  'www.twitter.com',
  'x.com',
  'www.x.com',
  'instagram.com',
  'www.instagram.com',
  'youtube.com',
  'www.youtube.com',
  'linkedin.com',
  'www.linkedin.com',
]);

function isExcludedHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return SOCIAL_HOSTS.has(host) || host === 'nj.gov' || host === 'www.nj.gov';
  } catch {
    return true;
  }
}

const TRAILING_COUNTY = /\s*\(([^()]+?)\s+County\)\s*$/iu;
const FORMERLY_NOTE = /\s*\(formerly\s+[^()]+\)\s*$/iu;
const BOROUGH_PAREN = /\s*\(Borough\)\s*$/iu;

/** Parses one NJ directory entry's label into a DirectoryUnit, or null when it is not a local unit. */
export function parseNjUnitLabel(rawLabel: string): DirectoryUnit | null {
  let label = words(rawLabel);
  if (label === '' || NON_UNIT_LABEL.test(label)) return null;

  let county: string | null = null;
  const countyMatch = TRAILING_COUNTY.exec(label);
  if (countyMatch !== null) {
    county = words(countyMatch[1] ?? '');
    label = words(label.slice(0, countyMatch.index));
  }

  label = words(label.replace(FORMERLY_NOTE, ''));

  let explicitBorough = false;
  if (BOROUGH_PAREN.test(label)) {
    explicitBorough = true;
    label = words(label.replace(BOROUGH_PAREN, ''));
  }

  if (label === '') return null;

  if (/\s+County$/iu.test(label)) {
    const name = words(label.replace(/\s+County$/iu, ''));
    return name === '' ? null : { state: 'NJ', name, kind: 'county', county: null };
  }
  if (/\s+Township$/iu.test(label)) {
    const name = words(label.replace(/\s+Township$/iu, ''));
    return name === '' ? null : { state: 'NJ', name, kind: 'township', county };
  }
  if (explicitBorough || /\s+Borough$/iu.test(label)) {
    const name = words(label.replace(/\s+Borough$/iu, ''));
    return name === '' ? null : { state: 'NJ', name, kind: 'borough', county };
  }
  if (/,\s*City\s+of$/iu.test(label)) {
    const name = words(label.replace(/,\s*City\s+of$/iu, ''));
    return name === '' ? null : { state: 'NJ', name, kind: 'city', county };
  }
  if (/\s+Town$/iu.test(label)) {
    const name = words(label.replace(/\s+Town$/iu, ''));
    return name === '' ? null : { state: 'NJ', name, kind: 'town', county };
  }
  if (/\s+Village$/iu.test(label)) {
    const name = words(label.replace(/\s+Village$/iu, ''));
    return name === '' ? null : { state: 'NJ', name, kind: 'village', county };
  }

  return { state: 'NJ', name: label, kind: 'municipality', county };
}

/** Parses the NJ.gov County and Municipal Web Sites HTML page into site-candidate DirectoryRows. */
export function parseNjWebsites(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: DirectoryRow[]; readonly unread: string[] } {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('#accordion li').each((_, element) => {
    const li = $(element);
    const anchor = li.find('a[href]').first();
    if (anchor.length === 0) return;

    const href = words(anchor.attr('href') ?? '');
    const fullText = words(li.text());
    if (fullText === '') return;

    if (NON_UNIT_LABEL.test(fullText)) return;

    const unitSite = officialUrl(href);
    if (unitSite === null || isExcludedHost(unitSite)) {
      if (href !== '' && !NON_UNIT_LABEL.test(fullText) && !isExcludedHost(unitSite ?? href)) {
        unread.push(`${fullText} -> ${href}`);
      }
      return;
    }

    const unit = parseNjUnitLabel(fullText);
    if (unit === null) {
      unread.push(`${fullText} -> ${href}`);
      return;
    }

    const dedupeKey = `${unit.name.toLowerCase()}|${unit.kind ?? ''}|${(unit.county ?? '').toLowerCase()}|${unitSite}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: NJ_GOV_WEBSITES.key,
        unit,
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${fullText} -> ${href}`,
        readOn: source.readOn,
      }),
    );
  });

  return { rows, unread };
}

/** Reads the NJ.gov County and Municipal Web Sites directory through the fetcher. */
export async function readNjWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const key = NJ_GOV_WEBSITES.key;
  const page = await fetchBody(ctx, NJ_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'NJ',
  });
  if (page.kind !== 'ok') return readFailure(key, page);

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseNjWebsites(html, { sourceUrl: page.finalUrl, readOn: ctx.today });
  if (parsed.rows.length === 0) return { kind: 'not_found', directory: key, url: page.finalUrl };

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
