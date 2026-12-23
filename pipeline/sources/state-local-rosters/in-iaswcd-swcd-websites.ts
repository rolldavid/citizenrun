// Indiana Soil and Water Conservation District Official Websites from the Indiana
// Association of Soil and Water Conservation Districts (IASWCD) directory
// (`https://iaswcd.org/districts/find-local-district/`).
//
// Reads only the district name and validated official district website link inside each
// table cell; all street addresses, PO boxes, and telephone numbers are discarded at parse,
// and every emitted row passes `cleanRows`.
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

export const IN_IASWCD_WEBSITES_URL = 'https://iaswcd.org/districts/find-local-district/';

export const IN_IASWCD_SWCD_WEBSITES: DirectorySource = {
  key: 'in-iaswcd-swcd-websites',
  state: 'IN',
  name: 'Indiana Association of Soil and Water Conservation Districts Directory',
  publisher: 'Indiana Association of Soil and Water Conservation Districts',
  url: IN_IASWCD_WEBSITES_URL,
  hosts: ['iaswcd.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['unitSite'],
  notes:
    'Official Indiana Soil and Water Conservation District websites from the IASWCD local district directory; street addresses, PO boxes, and phone numbers are dropped at parse.',
};

const MAX_HTML_BYTES = 1_500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'iaswcd.org',
  'in.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'wikipedia.org',
  'google.com',
  'usda.gov',
  'nrcs.usda.gov',
]);

function validatedDistrictSite(raw: string | null | undefined): string | null {
  const safe = officialUrl(raw);
  if (safe === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      // Allow individual county subdomains of in.gov (e.g. boonecounty.in.gov) while excluding www.in.gov.
      if (blocked === 'in.gov' && host !== 'in.gov' && host !== 'www.in.gov') continue;
      return null;
    }
  }
  return safe;
}

/** Normalizes an Indiana SWCD heading (e.g. "Adams County SWCD") into its canonical special-district name + county. */
export function parseInSwcdLabel(raw: string): {
  readonly name: string;
  readonly county: string | null;
} | null {
  const label = words(raw);
  const match =
    /^([A-Za-z][A-Za-z .'-]{1,35}?)\s+(?:County\s+)?(?:SWCD|Soil\s+and\s+Water\s+Conservation\s+District)$/iu.exec(
      label,
    );
  if (!match?.[1]) return null;
  const base = words(match[1]).replace(/\s+County$/iu, '');
  if (base === '') return null;
  const canonicalBase = /^De\s*Kalb$/iu.test(base)
    ? 'DeKalb'
    : /^La\s*Grange$/iu.test(base)
      ? 'LaGrange'
      : /^La\s*Porte$/iu.test(base)
        ? 'LaPorte'
        : /^St\.?\s+Joseph$/iu.test(base)
          ? 'St. Joseph'
          : base;
  return {
    name: `${canonicalBase} County Soil and Water Conservation District`,
    county: `${canonicalBase} County`,
  };
}

/** Parses the IASWCD local districts table into `DirectoryRow` records with validated `unitSite` URLs. */
export function parseInIaswcdWebsites(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
} | null {
  const $ = load(html);
  const cells = $('figure.wp-block-table table td, table td');
  if (cells.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let unread = 0;

  cells.each((_, td) => {
    const links = $(td).find('a[href]').toArray();
    for (const a of links) {
      const text = words($(a).text());
      if (text === '') continue;
      const parsedLabel = parseInSwcdLabel(text);
      if (parsedLabel === null) continue;

      const site = validatedDistrictSite($(a).attr('href'));
      if (site === null) {
        unread += 1;
        break;
      }

      const key = parsedLabel.name.toLowerCase();
      if (seen.has(key)) break;
      seen.add(key);

      rawRows.push(
        directoryRow({
          directory: IN_IASWCD_SWCD_WEBSITES.key,
          unit: {
            state: 'IN',
            name: parsedLabel.name,
            kind: 'special_district',
            county: parsedLabel.county,
          },
          unitSite: site,
          sourceUrl: opts.sourceUrl,
          quote: `${parsedLabel.name} | ${site}`,
          readOn: opts.readOn,
        }),
      );
      break;
    }
  });

  if (rawRows.length === 0) return null;
  rawRows.sort((a, b) => a.unit.name.localeCompare(b.unit.name));
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses Indiana SWCD official websites from IASWCD. */
export async function readInIaswcdSwcdWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IN_IASWCD_SWCD_WEBSITES.key;
  const file = await fetchBody(ctx, IN_IASWCD_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'IN',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseInIaswcdWebsites(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
