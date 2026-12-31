// Indiana Form CAN-17 county small-town candidate filings adapter (`in-can17`): discovers and reads
// county-published Form CAN-17 / town-convention / August small-town filings across Indiana counties
// covering the small town councils not named on the statewide Secretary of State list.
//
// Privacy and robustness rules:
// - Strips residential/mailing addresses, PO boxes, emails, and phone numbers immediately in memory
//   before storing the combined CSV snapshot.
// - Gracefully handles counties and towns with no CAN-17 filing in a given year (pre-August or
//   off-cycle towns): writes a valid empty-body CSV snapshot (`listedEmpty: true`) instead of
//   throwing a format error.
import { PdfUnreadable, extractPdfText, isHtmlAtPdfUrl } from '../../../crawlers/text-pdf.ts';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, RawSnapshot } from '../../types.ts';
import {
  IN_CAN17_SOURCE_ID,
  IN_STATE,
  combineInCan17Records,
  discoverCan17Links,
  parseInCan17Csv,
  parseInCan17Html,
  parseInCan17Text,
} from './parse.ts';
import type { InCan17RawRecord } from './parse.ts';

export * from './parse.ts';

const PDF_MAX_BYTES = 20_000_000;

export type InCan17CountyPage = {
  readonly key: string;
  readonly countyName: string;
  readonly electionPageUrl: string;
  readonly allowedHosts: readonly string[];
};

/**
 * Official Indiana county election pages covering small towns filing Form CAN-17 locally
 * (towns under 3,500 population whose town councils and clerk-treasurers are omitted from the
 * statewide Secretary of State candidate workbooks).
 */
export const IN_CAN17_COUNTY_PAGES: readonly InCan17CountyPage[] = Object.freeze([
  {
    key: 'cass',
    countyName: 'Cass County',
    electionPageUrl: 'https://www.co.cass.in.us/department/division.php?structureid=49',
    allowedHosts: ['www.co.cass.in.us', 'co.cass.in.us'],
  },
  {
    key: 'lake',
    countyName: 'Lake County',
    electionPageUrl: 'https://lakecountyin.gov/departments/voters/candidate-information',
    allowedHosts: ['lakecountyin.gov', 'www.lakecountyin.gov'],
  },
  {
    key: 'parke',
    countyName: 'Parke County',
    electionPageUrl: 'https://www.parkecounty-in.gov/department/index.php?structureid=8',
    allowedHosts: ['www.parkecounty-in.gov', 'parkecounty-in.gov'],
  },
  {
    key: 'warren',
    countyName: 'Warren County',
    electionPageUrl: 'https://www.warrencounty.in.gov/department/index.php?structureid=6',
    allowedHosts: ['www.warrencounty.in.gov', 'warrencounty.in.gov'],
  },
  {
    key: 'union',
    countyName: 'Union County',
    electionPageUrl: 'https://www.unioncountyin.gov/elections',
    allowedHosts: ['www.unioncountyin.gov', 'unioncountyin.gov'],
  },
  {
    key: 'lagrange',
    countyName: 'LaGrange County',
    electionPageUrl: 'https://www.lagrangecounty.org/department/division.php?structureid=36',
    allowedHosts: ['www.lagrangecounty.org', 'lagrangecounty.org'],
  },
  {
    key: 'franklin',
    countyName: 'Franklin County',
    electionPageUrl: 'https://franklincounty.in.gov/clerk/elections/',
    allowedHosts: ['franklincounty.in.gov', 'www.franklincounty.in.gov'],
  },
  {
    key: 'switzerland',
    countyName: 'Switzerland County',
    electionPageUrl: 'https://www.switzerlandcounty.in.gov/elections',
    allowedHosts: ['www.switzerlandcounty.in.gov', 'switzerlandcounty.in.gov'],
  },
  {
    key: 'grant',
    countyName: 'Grant County',
    electionPageUrl: 'https://grantcounty.net/government/clerk/elections',
    allowedHosts: ['grantcounty.net', 'www.grantcounty.net'],
  },
  {
    key: 'randolph',
    countyName: 'Randolph County',
    electionPageUrl: 'https://www.randolph.in.gov/department/division.php?structureid=17',
    allowedHosts: ['www.randolph.in.gov', 'randolph.in.gov'],
  },
  {
    key: 'crawford',
    countyName: 'Crawford County',
    electionPageUrl: 'https://www.crawfordcountyin.com/clerk-elections',
    allowedHosts: ['www.crawfordcountyin.com', 'crawfordcountyin.com'],
  },
  {
    key: 'howard',
    countyName: 'Howard County',
    electionPageUrl: 'https://www.howardcountyin.gov/departments/clerk/elections',
    allowedHosts: ['www.howardcountyin.gov', 'howardcountyin.gov'],
  },
  {
    key: 'benton',
    countyName: 'Benton County',
    electionPageUrl: 'https://www.bentoncounty.in.gov/elections',
    allowedHosts: ['www.bentoncounty.in.gov', 'bentoncounty.in.gov'],
  },
  {
    key: 'carroll',
    countyName: 'Carroll County',
    electionPageUrl: 'https://www.carrollcountygovernment.org/elections',
    allowedHosts: ['www.carrollcountygovernment.org', 'carrollcountygovernment.org'],
  },
  {
    key: 'fountain',
    countyName: 'Fountain County',
    electionPageUrl: 'https://www.fountaincounty.in.gov/elections',
    allowedHosts: ['www.fountaincounty.in.gov', 'fountaincounty.in.gov'],
  },
  {
    key: 'fulton',
    countyName: 'Fulton County',
    electionPageUrl: 'https://www.co.fulton.in.us/department/division.php?structureid=42',
    allowedHosts: ['www.co.fulton.in.us', 'co.fulton.in.us'],
  },
  {
    key: 'jennings',
    countyName: 'Jennings County',
    electionPageUrl: 'https://www.jenningscounty-in.gov/elections',
    allowedHosts: ['www.jenningscounty-in.gov', 'jenningscounty-in.gov'],
  },
  {
    key: 'miami',
    countyName: 'Miami County',
    electionPageUrl: 'https://www.miamicountyin.gov/169/Elections',
    allowedHosts: ['www.miamicountyin.gov', 'miamicountyin.gov'],
  },
  {
    key: 'newton',
    countyName: 'Newton County',
    electionPageUrl: 'https://www.newtoncounty.in.gov/elections',
    allowedHosts: ['www.newtoncounty.in.gov', 'newtoncounty.in.gov'],
  },
  {
    key: 'pulaski',
    countyName: 'Pulaski County',
    electionPageUrl: 'https://pulaskionline.org/government/clerk/elections/',
    allowedHosts: ['pulaskionline.org', 'www.pulaskionline.org'],
  },
]);

/**
 * Fetches configured Indiana county election pages, discovers CAN-17 / small-town candidate list
 * PDF/HTML links, extracts candidates while stripping personal addresses in memory, and writes one
 * deterministic CSV snapshot.
 *
 * When county pages load cleanly but carry no CAN-17 filings yet (e.g. pre-August or an off-cycle
 * year), writes a valid empty-body CSV snapshot instead of throwing.
 */
export async function fetchInCan17(
  ctx: AdapterContext,
  opts: { readonly counties?: readonly InCan17CountyPage[] } = {},
): Promise<RawSnapshot> {
  const counties = opts.counties ?? IN_CAN17_COUNTY_PAGES;
  const electionYear = Number(ctx.run.today.slice(0, 4)) || 2026;
  const allRecords: InCan17RawRecord[] = [];
  const fetchedParts: string[] = [];
  let countiesLoaded = 0;
  let lastRefusalReason: 'challenge' | 'disallowed' | 'fetch_failed' = 'fetch_failed';

  for (const county of counties) {
    const pageAnswer = await readInMemory(
      ctx.run.fetcher,
      {
        url: county.electionPageUrl,
        class: 'adapter',
        method: 'GET',
        state: IN_STATE,
        purpose: `snapshot:${IN_CAN17_SOURCE_ID}`,
      },
      PAGE_MAX_BYTES,
    );
    if (pageAnswer.kind !== 'read') {
      if (pageAnswer.kind === 'challenge') lastRefusalReason = 'challenge';
      else if (pageAnswer.kind === 'disallowed') lastRefusalReason = 'disallowed';
      continue;
    }

    countiesLoaded += 1;
    fetchedParts.push(county.electionPageUrl);
    const html = Buffer.from(pageAnswer.bytes).toString('utf8');

    // Also parse any inline CAN-17 tables/lists directly on the county election page.
    allRecords.push(
      ...parseInCan17Html(html, {
        county: county.countyName,
        sourceUrl: county.electionPageUrl,
        electionYear,
      }),
    );

    const links = discoverCan17Links(html, county.electionPageUrl, county.allowedHosts);
    for (const link of links) {
      const docAnswer = await readInMemory(
        ctx.run.fetcher,
        {
          url: link.url,
          class: 'adapter',
          method: 'GET',
          state: IN_STATE,
          purpose: `snapshot:${IN_CAN17_SOURCE_ID}`,
        },
        link.format === 'pdf' ? PDF_MAX_BYTES : PAGE_MAX_BYTES,
      );
      if (docAnswer.kind !== 'read') continue;
      fetchedParts.push(link.url);

      if (link.format === 'pdf') {
        if (isHtmlAtPdfUrl(link.url, docAnswer.contentType, docAnswer.bytes, true)) {
          continue;
        }
        try {
          const pdf = await extractPdfText(docAnswer.bytes);
          allRecords.push(
            ...parseInCan17Text(pdf.text, {
              county: county.countyName,
              sourceUrl: link.url,
              electionYear,
            }),
          );
        } catch (err) {
          if (err instanceof PdfUnreadable) continue;
          throw err;
        }
      } else {
        const subHtml = Buffer.from(docAnswer.bytes).toString('utf8');
        allRecords.push(
          ...parseInCan17Html(subHtml, {
            county: county.countyName,
            sourceUrl: link.url,
            electionYear,
          }),
        );
      }
    }
  }

  if (countiesLoaded === 0) {
    throw new FilingFetchError(
      lastRefusalReason,
      'no Indiana county CAN-17 election page could be fetched',
    );
  }

  const body = combineInCan17Records(allRecords);
  const anchorUrl = counties[0]?.electionPageUrl ?? 'https://www.in.gov/sos/elections/';
  return putRawSnapshot(ctx.run.bucket, {
    state: IN_STATE,
    source: IN_CAN17_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url: anchorUrl,
    status: 200,
    parts: fetchedParts,
  });
}

/** Indiana Form CAN-17 county small-town candidate filings adapter. */
export const inCan17: FilingAdapter = {
  id: IN_CAN17_SOURCE_ID,
  state: IN_STATE,
  class: 'fragmented',
  conditional: false,
  coversLocalOffices: true,
  fetch: fetchInCan17,
  parse: parseInCan17Csv,
};
