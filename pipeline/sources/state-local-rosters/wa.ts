// Washington's state-published directories of local offices. The Secretary of State publishes no
// list of local officeholders; its County Elections Offices page gives each county's elections
// office and the link to that office's own page, which is what is read here (the page to find the
// county auditor and elections staff on, for the governing-body discovery). Its street addresses,
// post office boxes, phones, emails and hours are dropped at parse (D-084). MRSC's city and town
// profiles hold each city's form of government, class and council meeting time, but MRSC's terms
// forbid reproducing or using its content without written permission, so it gets no request
// (D-331 rule 6).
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

export const WA_COUNTY_OFFICES_PAGE =
  'https://www.sos.wa.gov/elections/voters/voter-registration/county-elections-offices';

export const WA_SOS_COUNTY_OFFICES: DirectorySource = {
  key: 'wa-sos-county-elections-offices',
  state: 'WA',
  name: 'County Elections Offices',
  publisher: 'Washington Secretary of State',
  url: WA_COUNTY_OFFICES_PAGE,
  hosts: ['www.sos.wa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.wa.gov/web-sites-privacy-policy',
    sentence: 'This is a public domain web site.',
    readOn: '2026-12-14',
  },
  fields: ['officeTitle', 'officePage'],
  notes:
    "Each county's elections office with the link to its own page; the page names no officeholder.",
};

export const WA_MRSC_PROFILES: DirectorySource = {
  key: 'wa-mrsc-city-profiles',
  state: 'WA',
  name: 'Washington City and Town Profiles',
  publisher: 'Municipal Research and Services Center of Washington',
  url: 'https://mrsc.org/research-tools/washington-city-and-town-profiles',
  hosts: ['mrsc.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'refuse',
    url: 'https://mrsc.org/privacy-and-terms',
    sentence:
      'Except as allowed by law (such as fair use) or as expressly permitted in connection with specific content, this website and its contents may not be reproduced, modified, distributed, displayed, performed, or used in any way without the prior written permission of MRSC or the third-party owner.',
    readOn: '2026-12-14',
  },
  fields: [],
  notes: 'Not read: its terms forbid use without written permission (D-331 rule 6).',
};

const PAGE_MAX_BYTES = 3_000_000;

/** A first address line that names the office rather than a street (`Auditor's Office`). */
const OFFICE_LABEL = /^[A-Za-z' ]*Office$/u;

/** The County Elections Offices table: one row per office with its own page. */
export function parseCountyOffices(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { rows: DirectoryRow[]; unread: string[] } {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  $('table tbody tr').each((_, tr) => {
    const cells = $(tr).find('td');
    const county = words(cells.eq(0).text());
    if (county === '') return;
    const line1 = words(cells.eq(1).find('.address-line1').first().text());
    const label = OFFICE_LABEL.test(line1) ? line1 : null;
    const link = cells
      .eq(2)
      .find('a[href]')
      .filter((__, a) => words($(a).text()) === 'Location Website')
      .first();
    const officePage = officialUrl(link.attr('href'));
    if (officePage === null) {
      unread.push(county);
      return;
    }
    const key = `${county}|${label ?? ''}|${officePage}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(
      directoryRow({
        directory: WA_SOS_COUNTY_OFFICES.key,
        unit: { state: 'WA', name: county, kind: 'county', county: null },
        officeTitle: label,
        officePage,
        sourceUrl: source.sourceUrl,
        quote: words(`${county} ${label ?? ''} Location Website`),
        readOn: source.readOn,
      }),
    );
  });
  return { rows, unread };
}

/** Reads the County Elections Offices page through the fetcher. */
export async function readWashingtonCountyOffices(ctx: RunContext): Promise<DirectoryRead> {
  const key = WA_SOS_COUNTY_OFFICES.key;
  const page = await fetchBody(ctx, WA_COUNTY_OFFICES_PAGE, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'WA',
  });
  if (page.kind !== 'ok') return readFailure(key, page);
  const parsed = parseCountyOffices(Buffer.from(page.bytes).toString('utf8'), {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed.rows.length === 0) return { kind: 'not_found', directory: key, url: page.finalUrl };
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}

/** MRSC's profiles: its terms refuse automated use, so nothing is requested. */
export function readWashingtonMrsc(): DirectoryRead {
  return {
    kind: 'terms_refused',
    directory: WA_MRSC_PROFILES.key,
    sentence: WA_MRSC_PROFILES.terms.sentence ?? '',
  };
}
