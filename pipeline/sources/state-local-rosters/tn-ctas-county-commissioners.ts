// Tennessee County Commissioners from the University of Tennessee County Technical
// Assistance Service (CTAS) County Directory (`https://www.ctas.tennessee.edu/county-commissioners`).
//
// Reads only the County and Official Name columns across the paginated directory table.
// Mailing addresses and email addresses in the contact column are never parsed, and every
// emitted row passes `cleanRows`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { normalizeTnCounty } from './tn-ctas-county-mayors.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const TN_CTAS_COUNTY_COMMISSIONERS_URL =
  'https://www.ctas.tennessee.edu/county-commissioners';

export const TN_CTAS_COUNTY_COMMISSIONERS: DirectorySource = {
  key: 'tn-ctas-county-commissioners',
  state: 'TN',
  name: 'Tennessee CTAS County Commissioners Directory',
  publisher: 'University of Tennessee County Technical Assistance Service',
  url: TN_CTAS_COUNTY_COMMISSIONERS_URL,
  hosts: ['www.ctas.tennessee.edu'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ctas.tennessee.edu/privacy-statement',
    sentence:
      'State university public service directory; the privacy statement restricts only graphics/image reproduction and places no limit on reading or reusing public county official listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Sitting elected Tennessee County Commissioners across all 95 counties from UT CTAS; street addresses and email columns are discarded at parse.',
};

const MAX_HTML_BYTES = 3_000_000;
const MAX_PAGES = 10;

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|elect|deputy|assistant|office|none|n\/a|unknown|commissioner)\b/iu;

const HONORIFIC_PREFIX = /^(?:Hon\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Rev\.?)\s+/iu;

/** Parses one page of the CTAS County Commissioners table and locates the next page link, if any. */
export function parseTnCtasCountyCommissionersPage(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
  readonly nextUrl: string | null;
} | null {
  const $ = load(html);
  const trs = $('table tbody tr');
  if (trs.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  trs.each((_, tr) => {
    const countyRaw = words($(tr).find('td.views-field-field-county').first().text());
    const nameRaw = words($(tr).find('td.views-field-field-web-display-name').first().text());
    if (countyRaw === '' && nameRaw === '') return;

    const county = normalizeTnCounty(countyRaw);
    if (county === null) {
      unread += 1;
      return;
    }

    const stripped = words(nameRaw.replace(HONORIFIC_PREFIX, ''));
    if (stripped === '' || NON_INCUMBENT.test(stripped)) {
      unread += 1;
      return;
    }

    const holder = holderName(stripped);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(stripped, holder)
    ) {
      unread += 1;
      return;
    }

    rawRows.push(
      directoryRow({
        directory: TN_CTAS_COUNTY_COMMISSIONERS.key,
        unit: { state: 'TN', name: county, kind: 'county', county: null },
        officeTitle: 'County Commission',
        bodyName: 'County Commission',
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | County Commissioner | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  });

  const nextHref = $('nav.pager a[rel="next"], ul.pager__items a[rel="next"]').first().attr('href');
  let nextUrl: string | null = null;
  if (nextHref) {
    try {
      const resolved = new URL(nextHref, TN_CTAS_COUNTY_COMMISSIONERS_URL);
      if (
        resolved.origin === 'https://www.ctas.tennessee.edu' &&
        resolved.pathname === '/county-commissioners'
      ) {
        nextUrl = resolved.toString();
      }
    } catch {
      nextUrl = null;
    }
  }

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread, nextUrl };
}

/** Fetches and parses all pages of sitting Tennessee County Commissioners from UT CTAS. */
export async function readTnCtasCountyCommissioners(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TN_CTAS_COUNTY_COMMISSIONERS.key;
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const visited = new Set<string>();
  let documents = 0;
  let droppedContact = 0;
  let unread = 0;
  let nextUrl: string | null = TN_CTAS_COUNTY_COMMISSIONERS_URL;

  for (let page = 0; page < MAX_PAGES && nextUrl !== null; page += 1) {
    if (visited.has(nextUrl)) break;
    visited.add(nextUrl);

    const file = await fetchBody(ctx, nextUrl, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'TN',
    });
    if (file.kind !== 'ok') {
      if (documents === 0) return readFailure(directory, file);
      break;
    }

    documents += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseTnCtasCountyCommissionersPage(html, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      if (documents === 1) return { kind: 'format', directory, url: file.finalUrl };
      break;
    }

    droppedContact += parsed.droppedContact;
    unread += parsed.unread;
    for (const row of parsed.rows) {
      const key = `${row.unit.name.toLowerCase()}|${(row.holder?.full ?? '').toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
    nextUrl = parsed.nextUrl;
  }

  if (rows.length === 0) {
    return { kind: 'format', directory, url: TN_CTAS_COUNTY_COMMISSIONERS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
