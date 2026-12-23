// Tennessee sitting elected County Clerks and Registers of Deeds from the University of Tennessee
// County Technical Assistance Service (CTAS) County Directory
// (`https://www.ctas.tennessee.edu/county-clerks` and
// `https://www.ctas.tennessee.edu/registers-of-deeds`).
//
// Under Tenn. Const. art. VII, § 1, every Tennessee county elects a County Clerk and a Register of
// Deeds for four-year terms. Reads only the County and Official Name columns across all 95
// Tennessee counties; street addresses, telephone numbers, and email addresses are never parsed or
// retained, and every emitted row passes `cleanRows`.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['tn-ctas-county-officers'] as const;

export const TN_CTAS_COUNTY_CLERKS_URL = 'https://www.ctas.tennessee.edu/county-clerks';
export const TN_CTAS_REGISTERS_URL = 'https://www.ctas.tennessee.edu/registers-of-deeds';
export const TN_CTAS_OFFICERS_MIN_ROWS = 170;

export const TN_CTAS_COUNTY_OFFICERS: DirectorySource = {
  key: 'tn-ctas-county-officers',
  state: 'TN',
  name: 'Tennessee CTAS County Clerks and Registers of Deeds Directory',
  publisher: 'University of Tennessee County Technical Assistance Service',
  url: 'https://www.ctas.tennessee.edu/county-directory',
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
    'Sitting elected Tennessee County Clerks and Registers of Deeds across all 95 counties from UT CTAS. Reads only the County and Official Name cells; street addresses, phones, and emails are discarded at parse.',
};

const MAX_HTML_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const COUNTY_CANONICAL: Readonly<Record<string, string>> = {
  dekalb: 'DeKalb',
  mcminn: 'McMinn',
  mcnairy: 'McNairy',
  'van buren': 'Van Buren',
};

const HONORIFIC_PREFIX = /^(?:Hon\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|pro\s+tem|temporary|tbd|pending|retired|former|resigned|deceased|elect|deputy|assistant|office|none|n\/a|unknown)\b/iu;

function normalizeGenerationalSuffix(name: string): string {
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes a Tennessee county label from CTAS into canonical `<Name> County` form. */
export function normalizeTnOfficerCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(cleaned)) return null;
  const special = COUNTY_CANONICAL[cleaned.toLowerCase()];
  return `${special ?? cleaned} County`;
}

/** Maps a Tennessee CTAS county officer row to its exact canonical template title. */
export function tnCtasCountyOfficerTitle(unitName: string, role: string): string | null {
  if (!unitName.endsWith(' County')) return null;
  if (role === 'County Clerk') return `${unitName} Clerk`;
  if (role === 'Register of Deeds') return `${unitName} Register of Deeds`;
  return null;
}

/** Parses one UT CTAS county-officer table HTML page into `DirectoryRow` entries. */
export function parseTnCtasOfficerTable(
  html: string,
  officeTitle: 'County Clerk' | 'Register of Deeds',
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const trs = $('table tbody tr').toArray();
  if (trs.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const tr of trs) {
    const countyRaw = words($(tr).find('td.views-field-field-county').first().text());
    const nameRaw = words(
      $(tr).find('td.views-field-field-web-display-name, td.views-field-title').first().text(),
    );
    if (countyRaw === '' && nameRaw === '') continue;

    const county = normalizeTnOfficerCounty(countyRaw);
    if (county === null) {
      unread.push(`invalid_county:${countyRaw}`);
      continue;
    }

    const stripped = normalizeGenerationalSuffix(words(nameRaw.replace(HONORIFIC_PREFIX, '')));
    if (stripped === '' || NON_INCUMBENT.test(stripped)) {
      unread.push(`${county} | non_sitting`);
      continue;
    }

    const holder = holderName(stripped);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(stripped, holder)
    ) {
      unread.push(`${county} | invalid_name:${stripped}`);
      continue;
    }

    const key = `${county.toLowerCase()}|${officeTitle}`;
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: TN_CTAS_COUNTY_OFFICERS.key,
        unit: { state: 'TN', name: county, kind: 'county', county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | ${officeTitle} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  return rows.length === 0 ? null : { rows, unread };
}

/** Fetches and parses all sitting Tennessee County Clerks and Registers of Deeds from UT CTAS. */
export async function readTnCtasCountyOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TN_CTAS_COUNTY_OFFICERS.key;
  const pages: readonly (readonly [string, 'County Clerk' | 'Register of Deeds'])[] = [
    [TN_CTAS_COUNTY_CLERKS_URL, 'County Clerk'],
    [TN_CTAS_REGISTERS_URL, 'Register of Deeds'],
  ];

  const allRows: DirectoryRow[] = [];
  let unread = 0;

  for (const [url, officeTitle] of pages) {
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'TN',
    });
    if (file.kind !== 'ok') return readFailure(directory, file);
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseTnCtasOfficerTable(html, officeTitle, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    unread += parsed.unread.length;
    allRows.push(...parsed.rows);
  }

  allRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.officeTitle ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.officeTitle ?? ''}`,
    ),
  );

  const cleaned = cleanRows(allRows);
  if (cleaned.rows.length < TN_CTAS_OFFICERS_MIN_ROWS) {
    return { kind: 'format', directory, url: TN_CTAS_COUNTY_CLERKS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pages.length, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
