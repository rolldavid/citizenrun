// Illinois sitting elected Regional Superintendents of Schools (ROE #1 through ROE #56) from the
// Illinois Association of Regional Superintendents of Schools (IARSS) Web Directory
// (`https://iarss.org/web-directory/`).
//
// Under 105 ILCS 5/3A-6, Illinois elects 35 Regional Superintendents of Schools covering all 101
// non-Cook counties (each single- or multi-county Educational Service Region). Reads only the
// listing title (`<Name> – Regional Superintendent, ROE #<N>`), excluding Assistant
// Superintendents and non-elected Intermediate Service Center (Cook County) Executive Directors.
// Telephone numbers, email addresses, and street addresses are never parsed or retained.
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

export const SOURCE_IDS = ['il-iarss-superintendents'] as const;

export const IL_IARSS_URL = 'https://iarss.org/web-directory/';
export const IL_IARSS_MIN_ROES = 30;

export const IL_IARSS_SUPERINTENDENTS: DirectorySource = {
  key: 'il-iarss-superintendents',
  state: 'IL',
  name: 'Illinois Association of Regional Superintendents of Schools Directory',
  publisher: 'Illinois Association of Regional Superintendents of Schools',
  url: IL_IARSS_URL,
  hosts: ['iarss.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'selection'],
  notes:
    'Public statewide directory of all 35 sitting elected Illinois Regional Superintendents of Schools (ROE #1 through ROE #56) published by IARSS. Excludes assistant superintendents and appointed Cook County ISC executive directors; contact fields are discarded at parse.',
};

const MAX_HTML_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

/** Exact canonical office titles from `data/templates/il/schools.yaml` keyed by ROE number. */
const IL_ROE_OFFICE_TITLES: Readonly<Record<number, string>> = {
  1: 'Regional Superintendent of Schools for Adams, Brown, Cass, Morgan, Pike and Scott Counties',
  3: 'Regional Superintendent of Schools for Bond, Christian, Effingham, Fayette and Montgomery Counties',
  4: 'Regional Superintendent of Schools for Boone and Winnebago Counties',
  8: 'Regional Superintendent of Schools for Carroll, JoDaviess and Stephenson Counties',
  9: 'Regional Superintendent of Schools for Champaign and Ford Counties',
  11: 'Regional Superintendent of Schools for Clark, Coles, Cumberland, Douglas, Edgar, Moultrie and Shelby Counties',
  12: 'Regional Superintendent of Schools for Clay, Crawford, Jasper, Lawrence and Richland Counties',
  13: 'Regional Superintendent of Schools for Clinton, Jefferson, Marion and Washington Counties',
  16: 'Regional Superintendent of Schools for DeKalb County',
  17: 'Regional Superintendent of Schools for DeWitt, Livingston, Logan and McLean Counties',
  19: 'Regional Superintendent of Schools for DuPage County',
  20: 'Regional Superintendent of Schools for Edwards, Gallatin, Hamilton, Hardin, Pope, Saline, Wabash, Wayne and White Counties',
  21: 'Regional Superintendent of Schools for Franklin, Johnson, Massac and Williamson Counties',
  24: 'Regional Superintendent of Schools for Grundy and Kendall Counties',
  26: 'Regional Superintendent of Schools for Fulton, Hancock, McDonough and Schuyler Counties',
  28: 'Regional Superintendent of Schools for Bureau, Henry and Stark Counties',
  30: 'Regional Superintendent of Schools for Alexander, Jackson, Perry, Pulaski and Union Counties',
  31: 'Regional Superintendent of Schools for Kane County',
  32: 'Regional Superintendent of Schools for Iroquois and Kankakee Counties',
  33: 'Regional Superintendent of Schools for Henderson, Knox, Mercer and Warren Counties',
  34: 'Regional Superintendent of Schools for Lake County',
  35: 'Regional Superintendent of Schools for LaSalle, Marshall and Putnam Counties',
  39: 'Regional Superintendent of Schools for Macon and Piatt Counties',
  40: 'Regional Superintendent of Schools for Calhoun, Greene, Jersey and Macoupin Counties',
  41: 'Regional Superintendent of Schools for Madison County',
  44: 'Regional Superintendent of Schools for McHenry County',
  45: 'Regional Superintendent of Schools for Monroe and Randolph Counties',
  47: 'Regional Superintendent of Schools for Lee, Ogle and Whiteside Counties',
  48: 'Regional Superintendent of Schools for Peoria County',
  49: 'Regional Superintendent of Schools for Rock Island County',
  50: 'Regional Superintendent of Schools for St. Clair County',
  51: 'Regional Superintendent of Schools for Menard and Sangamon Counties',
  53: 'Regional Superintendent of Schools for Mason, Tazewell and Woodford Counties',
  54: 'Regional Superintendent of Schools for Vermilion County',
  56: 'Regional Superintendent of Schools for Will County',
};

const VALID_TITLES: ReadonlySet<string> = new Set(Object.values(IL_ROE_OFFICE_TITLES));

const LISTING_TITLE_RE =
  /^(.+?)(?:\s*[–—-]\s*|,\s*)Regional\s+Superintendent\s*,?\s*ROE\s*#?\s*(\d{1,2})\b/iu;
const HONORIFIC_RE = /^(?:Dr\.?|Hon(?:orable)?\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Ed\.?D\.?|Ph\.?D\.?))+$/iu;
const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|assistant|none|n\/a|unknown)\b/iu;

function normalizeGenerationalSuffix(name: string): string {
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

/** Exact canonical Illinois Regional Superintendent of Schools template title matcher. */
export function ilIarssSuperintendentTitle(_unitName: string, role: string): string | null {
  return VALID_TITLES.has(role) ? role : null;
}

/** Parses the IARSS Web Directory HTML page into `DirectoryRow` entries for all 35 elected ROEs. */
export function parseIlIarssHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const headings = $('.directorist-listing-title').toArray();
  if (headings.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenRoes = new Set<number>();

  for (const el of headings) {
    const rawTitle = words($(el).text());
    if (/\bAssistant\b|\bExecutive\s+Director\b/iu.test(rawTitle)) continue;

    const m = LISTING_TITLE_RE.exec(rawTitle);
    if (!m?.[1] || !m[2]) continue;

    const roeNum = Number(m[2]);
    const officeTitle = IL_ROE_OFFICE_TITLES[roeNum];
    if (officeTitle === undefined) continue;
    if (seenRoes.has(roeNum)) continue;

    const stripped = normalizeGenerationalSuffix(
      words(m[1].replace(HONORIFIC_RE, '').replace(CREDENTIAL_RE, '')),
    );
    if (stripped === '' || NON_INCUMBENT.test(stripped)) {
      unread.push(`ROE ${String(roeNum)} | non_sitting`);
      continue;
    }

    const holder = holderName(stripped);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(stripped, holder)
    ) {
      unread.push(`ROE ${String(roeNum)} | invalid_name:${stripped}`);
      continue;
    }

    seenRoes.add(roeNum);
    rows.push(
      directoryRow({
        directory: IL_IARSS_SUPERINTENDENTS.key,
        unit: { state: 'IL', name: 'Illinois', kind: null, county: null },
        officeTitle,
        seat: `ROE #${String(roeNum)}`,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `ROE #${String(roeNum)} | ${officeTitle} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  rows.sort((a, b) => {
    const na = Number((a.seat ?? '').replace(/\D+/gu, ''));
    const nb = Number((b.seat ?? '').replace(/\D+/gu, ''));
    return na - nb;
  });

  return rows.length === 0 ? null : { rows, unread };
}

/** Fetches and parses all 35 sitting elected Illinois Regional Superintendents from IARSS. */
export async function readIlIarssSuperintendents(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IL_IARSS_SUPERINTENDENTS.key;
  const file = await fetchBody(ctx, IL_IARSS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'IL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseIlIarssHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const cleaned = cleanRows(parsed.rows);
  if (cleaned.rows.length < IL_IARSS_MIN_ROES) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
