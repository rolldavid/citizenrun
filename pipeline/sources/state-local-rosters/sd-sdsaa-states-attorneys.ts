// South Dakota sitting elected County State's Attorneys from the South Dakota State's Attorneys
// Association (SDSAA) public directory (`https://sdstatesattorneys.org/sd-states-attorneys/`).
//
// Under S.D. Const. art. IX, § 1 and SDCL § 7-16-1, South Dakota counties elect a State's Attorney
// for a four-year term. Reads only the county heading (`h4.et_pb_module_header`) and the first
// name line of each Divi blurb description; street addresses, PO boxes, phone numbers, and fax
// numbers are never parsed or retained, and every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['sd-sdsaa-states-attorneys'] as const;

export const SD_SDSAA_URL = 'https://sdstatesattorneys.org/sd-states-attorneys/';
export const SD_SDSAA_MIN_COUNTIES = 55;

export const SD_SDSAA_STATES_ATTORNEYS: DirectorySource = {
  key: 'sd-sdsaa-states-attorneys',
  state: 'SD',
  name: "South Dakota State's Attorneys Association Directory",
  publisher: "South Dakota State's Attorneys Association",
  url: SD_SDSAA_URL,
  hosts: ['sdstatesattorneys.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    "Public statewide directory of sitting elected South Dakota County State's Attorneys across all 66 counties published by SDSAA. Reads only the county heading and first name line of each card; addresses, phones, and faxes are discarded at parse.",
};

const MAX_HTML_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const COUNTY_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const HONORIFIC_RE = /^(?:Hon(?:orable)?\.?|State'?s\s+Attorney|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Esq\.?|J\.?D\.?))+$/iu;
const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|deputy|assistant|office|none|n\/a|unknown|contract)\b/iu;

function normalizeGenerationalSuffix(name: string): string {
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes a South Dakota county heading into canonical `<Name> County` form. */
export function normalizeSdCounty(raw: string): string | null {
  const m = COUNTY_RE.exec(words(raw));
  if (!m?.[1]) return null;
  const base = words(m[1]);
  if (/^mc\s*cook$/iu.test(base)) return 'McCook County';
  if (/^mc\s*pherson$/iu.test(base)) return 'McPherson County';
  if (/^oglala\s+lakota$/iu.test(base)) return 'Oglala Lakota County';
  return `${base} County`;
}

/** Canonical South Dakota County State's Attorney template title. */
export function sdSdsaaStatesAttorneyTitle(unitName: string, role: string): string | null {
  if (!unitName.endsWith(' County') || role !== "State's Attorney") return null;
  return `${unitName} State's Attorney`;
}

/** Parses the SDSAA State's Attorneys directory HTML page into `DirectoryRow` entries. */
export function parseSdSdsaaHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const cards = $('.et_pb_blurb_container').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of cards) {
    const card = $(el);
    const countyRaw = words(card.find('h4.et_pb_module_header, h4').first().text());
    const county = normalizeSdCounty(countyRaw);
    if (county === null) continue;

    const key = county.toLowerCase();
    if (seen.has(key)) continue;

    const descHtml = card.find('.et_pb_blurb_description').first().html() ?? '';
    const firstSeg = descHtml.split(/<br\s*\/?>|<\/p>/iu)[0] ?? '';
    const firstLine = words(load(`<span>${firstSeg}</span>`).text());

    const stripped = normalizeGenerationalSuffix(
      words(firstLine.replace(HONORIFIC_RE, '').replace(CREDENTIAL_RE, '')),
    );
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

    seen.add(key);
    rows.push(
      directoryRow({
        directory: SD_SDSAA_STATES_ATTORNEYS.key,
        unit: { state: 'SD', name: county, kind: 'county', county: null },
        officeTitle: "State's Attorney",
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | State's Attorney | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  return rows.length === 0 ? null : { rows, unread };
}

/** Fetches and parses all sitting South Dakota County State's Attorneys from SDSAA. */
export async function readSdSdsaaStatesAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = SD_SDSAA_STATES_ATTORNEYS.key;
  const file = await fetchBody(ctx, SD_SDSAA_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'SD',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseSdSdsaaHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const sorted = [...parsed.rows].sort((a, b) =>
    byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()),
  );
  const cleaned = cleanRows(sorted);
  if (cleaned.rows.length < SD_SDSAA_MIN_COUNTIES) {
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
