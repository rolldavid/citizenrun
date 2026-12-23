// Tennessee County Mayors and County Executives from the University of Tennessee
// County Technical Assistance Service (CTAS) County Directory
// (`https://www.ctas.tennessee.edu/county-executives-and-mayors`).
//
// Reads only the County and Official Name columns across all 95 Tennessee counties.
// Street addresses, PO boxes, telephone numbers, and email addresses are never parsed,
// and every emitted row passes `cleanRows`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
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

export const TN_CTAS_COUNTY_MAYORS_URL =
  'https://www.ctas.tennessee.edu/county-executives-and-mayors';

export const TN_CTAS_COUNTY_MAYORS: DirectorySource = {
  key: 'tn-ctas-county-mayors',
  state: 'TN',
  name: 'Tennessee CTAS County Executives and Mayors Directory',
  publisher: 'University of Tennessee County Technical Assistance Service',
  url: TN_CTAS_COUNTY_MAYORS_URL,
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
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Sitting elected Tennessee County Mayors and County Executives across all 95 counties from UT CTAS; street addresses, phones, and emails are discarded at parse.',
};

const MAX_HTML_BYTES = 1_500_000;

const COUNTY_CANONICAL: Readonly<Record<string, string>> = {
  dekalb: 'DeKalb',
  mcminn: 'McMinn',
  mcnairy: 'McNairy',
  'van buren': 'Van Buren',
};

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|pro\s+tem|temporary|tbd|pending|retired|former|resigned|deceased|elect|deputy|assistant|office|none|n\/a|unknown)\b/iu;

const HONORIFIC_PREFIX = /^(?:Hon\.?|Mayor|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

/** Normalizes a Tennessee county label from CTAS into canonical `<Name> County` form. */
export function normalizeTnCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(cleaned)) return null;
  const special = COUNTY_CANONICAL[cleaned.toLowerCase()];
  const base = special ?? cleaned;
  return `${base} County`;
}

/** Maps a Tennessee CTAS County Mayor row to `{jurisdiction} Mayor` in `tn/counties.yaml`. */
export function tnCtasCountyMayorTitle(unitName: string, role: string): string | null {
  if (!unitName.endsWith(' County') || role !== 'County Mayor') return null;
  return `${unitName} Mayor`;
}

/** Parses the CTAS County Executives and Mayors HTML table into `DirectoryRow` entries. */
export function parseTnCtasCountyMayors(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
} | null {
  const $ = load(html);
  const trs = $('table tbody tr');
  if (trs.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const seenCounties = new Set<string>();
  let unread = 0;

  trs.each((_, tr) => {
    const countyRaw = words($(tr).find('td.views-field-field-county').first().text());
    const nameRaw = words($(tr).find('td.views-field-title').first().text());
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

    const dedupKey = county.toLowerCase();
    if (seenCounties.has(dedupKey)) return;
    seenCounties.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: TN_CTAS_COUNTY_MAYORS.key,
        unit: { state: 'TN', name: county, kind: 'county', county: null },
        officeTitle: 'County Mayor',
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | County Mayor | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  });

  if (rawRows.length === 0) return null;
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses all sitting Tennessee County Mayors/Executives from UT CTAS. */
export async function readTnCtasCountyMayors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TN_CTAS_COUNTY_MAYORS.key;
  const file = await fetchBody(ctx, TN_CTAS_COUNTY_MAYORS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'TN',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseTnCtasCountyMayors(html, {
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
