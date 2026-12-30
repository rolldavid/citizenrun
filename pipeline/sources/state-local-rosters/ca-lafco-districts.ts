// California LAFCO (Local Agency Formation Commissions) special-district directory link-list reader.
//
// Reads official county LAFCO special-district directories monthly, keeping ONLY the district name,
// county, and validated official website URL (`unitSite`) so California special districts stay
// automatically linked as URLs change.
//
// Strict guardrails:
// 1. Address-only link extraction: NEVER retains mailing addresses, P.O. boxes, phone numbers,
//    email addresses, or director/staff names (LAFCO lists name no directors).
// 2. Elected-only filter: explicitly excludes appointed and dependent special districts (such as
//    East Kern Resource Conservation District and Honey Lake Valley Resource Conservation District).
// 3. Shared multi-district hub support: handles shared multi-district pages (e.g., Ukiah Valley
//    Water Agency `cityofukiah.com/uvwa/` tabs for Calpella, Millview, Redwood Valley, and Willow
//    County Water Districts) by preserving each district's distinct row and tab/label metadata.
import { load } from 'cheerio';
import { z } from 'zod';
import { forbiddenPlatformOfUrl } from '../../crawl/registry-schema.ts';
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

export const SOURCE_IDS = ['ca-lafco-districts'] as const;

export type CaLafcoCommission = {
  readonly county: string;
  readonly name: string;
  readonly directoryUrl: string;
  readonly host: string;
  readonly priorityStarter: boolean;
};

/**
 * Verified official California LAFCO district directory pages, starting with the five priority
 * counties (Kern, Mendocino, Lassen, Trinity, Modoc) and expanding across county commissions
 * already held in the repository.
 */
export const CA_LAFCO_COMMISSIONS: readonly CaLafcoCommission[] = Object.freeze([
  {
    county: 'Kern',
    name: 'Kern County LAFCO',
    directoryUrl: 'https://www.kernlafco.org/',
    host: 'www.kernlafco.org',
    priorityStarter: true,
  },
  {
    county: 'Mendocino',
    name: 'Mendocino County LAFCO',
    directoryUrl: 'https://www.mendolafco.org/',
    host: 'www.mendolafco.org',
    priorityStarter: true,
  },
  {
    county: 'Lassen',
    name: 'Lassen County LAFCO',
    directoryUrl: 'https://www.lassenlafco.org/',
    host: 'www.lassenlafco.org',
    priorityStarter: true,
  },
  {
    county: 'Trinity',
    name: 'Trinity County LAFCO',
    directoryUrl: 'https://www.trinitylafco.org/',
    host: 'www.trinitylafco.org',
    priorityStarter: true,
  },
  {
    county: 'Modoc',
    name: 'Modoc County LAFCO',
    directoryUrl: 'https://www.modoclafco.org/',
    host: 'www.modoclafco.org',
    priorityStarter: true,
  },
  {
    county: 'Calaveras',
    name: 'Calaveras County LAFCO',
    directoryUrl: 'https://www.calaveraslafco.org/',
    host: 'www.calaveraslafco.org',
    priorityStarter: false,
  },
  {
    county: 'Del Norte',
    name: 'Del Norte County LAFCO',
    directoryUrl: 'https://www.delnortelafco.org/',
    host: 'www.delnortelafco.org',
    priorityStarter: false,
  },
  {
    county: 'Humboldt',
    name: 'Humboldt County LAFCO',
    directoryUrl: 'https://humboldtlafco.org/',
    host: 'humboldtlafco.org',
    priorityStarter: false,
  },
  {
    county: 'Lake',
    name: 'Lake County LAFCO',
    directoryUrl: 'https://www.lakelafco.org/',
    host: 'www.lakelafco.org',
    priorityStarter: false,
  },
  {
    county: 'San Joaquin',
    name: 'San Joaquin County LAFCO',
    directoryUrl: 'https://www.sjlafco.org/fire-districts',
    host: 'www.sjlafco.org',
    priorityStarter: false,
  },
  {
    county: 'Solano',
    name: 'Solano County LAFCO',
    directoryUrl: 'https://www.solanolafco.gov/',
    host: 'www.solanolafco.gov',
    priorityStarter: false,
  },
]);

export const CA_LAFCO_DISTRICTS: DirectorySource = {
  key: 'ca-lafco-districts',
  state: 'CA',
  name: 'California County LAFCO Special District Directories (Websites)',
  publisher: 'California County Local Agency Formation Commissions (LAFCO)',
  url: 'https://www.kernlafco.org/',
  hosts: CA_LAFCO_COMMISSIONS.map((c) => c.host),
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['unitSite'],
  notes:
    'Monthly link-list reader for California county LAFCO special-district directories (starting with Kern, Mendocino, Lassen, Trinity, and Modoc). Keeps only elected district names, counties, and validated website URLs; strictly excludes appointed districts, mailing addresses, phone numbers, emails, and person names.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

/** Known appointed/non-elected California districts that must never be emitted as elected boards. */
const KNOWN_APPOINTED_DISTRICT_RE =
  /\b(?:east\s+kern\s+resource\s+conservation|honey\s+lake\s+valley\s+resource\s+conservation|appointed\s+(?:board|district)|dependent\s+(?:special\s+)?district|county\s+service\s+area|lighting\s+(?:and\s+landscaping\s+)?maintenance\s+district)\b/iu;

/** District name keywords identifying California special districts. */
const SPECIAL_DISTRICT_NAME_RE =
  /\b(?:fire\s+protection\s+dist(?:rict)?|community\s+services?\s+dist(?:rict)?|water\s+dist(?:rict)?|public\s+utility\s+dist(?:rict)?|sanitary\s+dist(?:rict)?|sanitation\s+dist(?:rict)?|recreation(?:\s+(?:and|&)\s+park)?\s+dist(?:rict)?|park(?:\s+(?:and|&)\s+recreation)?\s+dist(?:rict)?|harbor\s+dist(?:rict)?|hospital\s+dist(?:rict)?|healthcare\s+dist(?:rict)?|health\s+care\s+dist(?:rict)?|irrigation\s+dist(?:rict)?|cemetery\s+dist(?:rict)?|airport\s+dist(?:rict)?|library\s+dist(?:rict)?|mosquito(?:\s+(?:and|&)\s+vector)?\s+(?:abatement|control)\s+dist(?:rict)?|resource\s+conservation\s+dist(?:rict)?|levee\s+dist(?:rict)?|reclamation\s+dist(?:rict)?|flood\s+control\s+dist(?:rict)?|transit\s+dist(?:rict)?|memorial\s+dist(?:rict)?|csd|fpd|pud|cwd)\b/iu;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'google.com',
  'maps.google.com',
  'calafco.org',
]);

/** Known multi-district shared pages (e.g., Ukiah Valley Water Agency tabs for 4 Mendocino water districts). */
export const CA_LAFCO_SHARED_HUB_PAGES: readonly {
  readonly urlPrefix: string;
  readonly county: string;
  readonly districts: readonly string[];
}[] = Object.freeze([
  {
    urlPrefix: 'https://cityofukiah.com/uvwa',
    county: 'Mendocino',
    districts: [
      'Calpella County Water District',
      'Millview County Water District',
      'Redwood Valley County Water District',
      'Willow County Water District',
    ],
  },
]);

export type LafcoDistrictLink = {
  readonly districtName: string;
  readonly normalizedKey: string;
  readonly county: string;
  readonly districtKind: string;
  readonly websiteUrl: string;
  readonly isSharedHub: boolean;
};

function inferDistrictKind(name: string): string {
  const lower = name.toLowerCase();
  if (/\bfire\b|\bfpd\b/u.test(lower)) return 'fire_protection';
  if (/\bwater\b|\birrigation\b|\bcwd\b/u.test(lower)) return 'water';
  if (/\bcommunity\s+services?\b|\bcsd\b/u.test(lower)) return 'community_services';
  if (/\bpublic\s+utility\b|\bpud\b/u.test(lower)) return 'public_utility';
  if (/\bsanit(?:ary|ation)\b/u.test(lower)) return 'sanitation';
  if (/\bhospital\b|\bhealth\s?care\b/u.test(lower)) return 'healthcare';
  if (/\b(?:recreation|park)\b/u.test(lower)) return 'recreation_park';
  if (/\bharbor\b|\bport\b/u.test(lower)) return 'harbor';
  if (/\bcemetery\b/u.test(lower)) return 'cemetery';
  if (/\bresource\s+conservation\b/u.test(lower)) return 'resource_conservation';
  return 'special_district';
}

export function normalizeLafcoDistrictName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\bdist\.?\b/gu, 'district')
    .replace(/\bcomm\.?\b/gu, 'community')
    .replace(/\bco\.?\b/gu, 'county')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function isBlockedHost(host: string, commissionHost: string): boolean {
  const bare = host.toLowerCase().replace(/^www\./u, '');
  const bareComm = commissionHost.toLowerCase().replace(/^www\./u, '');
  if (bare === bareComm) return true;
  for (const blocked of BLOCKED_HOSTS) {
    if (bare === blocked || bare.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/** Validates an extracted CA special-district website URL (keeping paths for multi-district hubs). */
export function normalizeLafcoDistrictUrl(
  raw: string | null | undefined,
  commissionHost: string,
): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!/^https?:\/\//iu.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol === 'http:') parsed.protocol = 'https:';
  parsed.hash = '';
  const safe = officialUrl(parsed.href);
  if (safe === null) return null;
  if (forbiddenPlatformOfUrl(safe) !== null) return null;
  const host = new URL(safe).hostname.toLowerCase();
  if (isBlockedHost(host, commissionHost)) return null;
  return safe;
}

/** Strips any trailing mailing address, P.O. box, phone number, or email from a link label. */
function cleanDistrictLabel(raw: string): string {
  return words(raw)
    .replace(/\bP\.?\s*O\.?\s*Box\b.*$/iu, '')
    .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b.*$/u, '')
    .replace(/\S+@\S+.*$/u, '')
    .replace(/\s*[-–—|]\s*(?:website|home\s*page|official\s+site|click\s+here)$/iu, '')
    .trim();
}

/**
 * Parses a California county LAFCO district directory HTML page into clean elected special-district
 * link rows. Strictly discards mailing addresses, contacts, person names, and appointed districts.
 */
export function parseCaLafcoDirectoryHtml(
  html: string,
  opts: {
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): {
  readonly links: readonly LafcoDistrictLink[];
  readonly rows: readonly DirectoryRow[];
  readonly excludedAppointed: number;
} {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { links: [], rows: [], excludedAppointed: 0 };
  }
  const commissionHost = (() => {
    try {
      return new URL(opts.sourceUrl).hostname.toLowerCase();
    } catch {
      return '';
    }
  })();

  const $ = load(html);
  const links: LafcoDistrictLink[] = [];
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let excludedAppointed = 0;

  const countyLabel = opts.county.endsWith('County') ? opts.county : `${opts.county} County`;

  const consider = (rawName: string, rawHref: string, contextText: string) => {
    const districtName = cleanDistrictLabel(rawName);
    if (districtName === '' || !SPECIAL_DISTRICT_NAME_RE.test(districtName)) return;
    if (
      KNOWN_APPOINTED_DISTRICT_RE.test(districtName) ||
      KNOWN_APPOINTED_DISTRICT_RE.test(contextText)
    ) {
      excludedAppointed += 1;
      return;
    }

    const websiteUrl = normalizeLafcoDistrictUrl(rawHref, commissionHost);
    if (websiteUrl === null) return;

    const normalizedKey = normalizeLafcoDistrictName(districtName);
    const dedupeKey = `${normalizedKey}|${websiteUrl}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const isSharedHub = CA_LAFCO_SHARED_HUB_PAGES.some((hub) =>
      websiteUrl.toLowerCase().startsWith(hub.urlPrefix.toLowerCase()),
    );
    const districtKind = inferDistrictKind(districtName);
    links.push({
      districtName,
      normalizedKey,
      county: opts.county,
      districtKind,
      websiteUrl,
      isSharedHub,
    });
    rows.push(
      directoryRow({
        directory: CA_LAFCO_DISTRICTS.key,
        unit: {
          state: 'CA',
          name: districtName,
          kind: 'special_district',
          county: countyLabel,
        },
        unitSite: websiteUrl,
        sourceUrl: opts.sourceUrl,
        quote: `${districtName} (${countyLabel}) — ${websiteUrl}`,
        readOn: opts.readOn,
      }),
    );
  };

  // 1. Table rows: first cell holds district name, any external link in the row holds website URL.
  $('tr').each((_, tr) => {
    const rowText = words($(tr).text());
    const cells = $(tr).find('td, th').toArray();
    if (cells.length >= 2) {
      const firstCellText = words($(cells[0]).text());
      $(tr)
        .find('a[href]')
        .each((__, a) => {
          const href = ($(a).attr('href') ?? '').trim();
          const anchorText = words($(a).text());
          const candidateName = SPECIAL_DISTRICT_NAME_RE.test(firstCellText)
            ? firstCellText
            : anchorText;
          consider(candidateName, href, rowText);
        });
    }
  });

  // 2. Standalone anchor lists (`<li>`, `<p>`, `<div>`) not already captured.
  $('a[href]').each((_, a) => {
    const href = ($(a).attr('href') ?? '').trim();
    const anchorText = words($(a).text());
    const parentText = words($(a).parent().text());
    consider(anchorText, href, parentText);
  });

  links.sort((a, b) =>
    a.normalizedKey < b.normalizedKey ? -1 : a.normalizedKey > b.normalizedKey ? 1 : 0,
  );
  rows.sort((a, b) =>
    a.unit.name.toLowerCase() < b.unit.name.toLowerCase()
      ? -1
      : a.unit.name.toLowerCase() > b.unit.name.toLowerCase()
        ? 1
        : 0,
  );

  return { links, rows, excludedAppointed };
}

/** Reads the configured California county LAFCO district directory link lists through the fetcher. */
export async function readCaLafcoDistricts(
  ctx: RunContext,
  commissions: readonly CaLafcoCommission[] = CA_LAFCO_COMMISSIONS,
): Promise<DirectoryRead> {
  const directory = CA_LAFCO_DISTRICTS.key;
  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let pagesRead = 0;
  let totalExcludedAppointed = 0;

  for (const commission of commissions) {
    const file = await fetchBody(ctx, commission.directoryUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'CA',
    });
    if (file.kind !== 'ok') {
      const failure = readFailure(directory, file);
      if (failure.kind === 'refused') refused.push(commission.directoryUrl);
      else failed.push(commission.directoryUrl);
      continue;
    }
    pagesRead += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseCaLafcoDirectoryHtml(html, {
      county: commission.county,
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    totalExcludedAppointed += parsed.excludedAppointed;
    allRows.push(...parsed.rows);
  }

  if (pagesRead === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? CA_LAFCO_DISTRICTS.url,
        status: null,
      };
    }
    return { kind: 'failed', directory };
  }

  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesRead, clean.droppedContact, totalExcludedAppointed),
    refused,
    failed,
    unreadLines: [],
  };
}
