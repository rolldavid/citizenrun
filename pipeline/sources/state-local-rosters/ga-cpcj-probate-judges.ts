// Georgia sitting elected Probate Court Judges from the official Council of Probate Court
// Judges of Georgia directory (`gaprobate.gov/probate-courts-directory/` and its public
// WordPress REST listing `gaprobate.gov/wp-json/wp/v2/probate_ch_dir_ltg`). Under Ga. Const.
// art. VI, § VII, Para. I, each of Georgia's 159 counties elects a Probate Court Judge for a
// four-year term.
//
// Discovers the 159 probate court detail URLs via the two REST listing pages, then reads only
// the county title and `Judge's Name` field from each court page; phone numbers, street
// addresses, chief clerks, and emails are never parsed or retained.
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
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ga-cpcj-probate-judges'] as const;

export const GA_CPCJ_DIRECTORY_URL = 'https://gaprobate.gov/probate-courts-directory/';
export const GA_CPCJ_API_PAGES = [
  'https://gaprobate.gov/wp-json/wp/v2/probate_ch_dir_ltg?per_page=100&page=1&_fields=title,link',
  'https://gaprobate.gov/wp-json/wp/v2/probate_ch_dir_ltg?per_page=100&page=2&_fields=title,link',
] as const;
export const GA_CPCJ_HOST = 'gaprobate.gov';
export const GA_CPCJ_MIN_COUNTIES = 140;

export const GA_CPCJ_PROBATE_JUDGES: DirectorySource = {
  key: 'ga-cpcj-probate-judges',
  state: 'GA',
  name: 'Council of Probate Court Judges of Georgia Directory',
  publisher: 'Council of Probate Court Judges of Georgia',
  url: GA_CPCJ_DIRECTORY_URL,
  hosts: [GA_CPCJ_HOST],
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
    'Official .gov directory of sitting elected Probate Court Judges across all 159 Georgia counties. Lists court URLs via the public WordPress REST endpoint and reads only the county title and Judge Name field from each court page; phones, addresses, and staff are dropped.',
};

const MAX_BYTES = 1_500_000;
const JUDGE_PREFIX_RE = /^(?:Chief\s+)?(?:Judge|Hon(?:orable)?\.?)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Esq\.?|Esquire|J\.?D\.?))+$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|judge|court|probate|county|clerk)\b/iu;

const IsoDateSchema = z.iso.date();
const WpListingSchema = z.array(
  z.object({
    title: z.object({ rendered: z.string() }),
    link: z.string(),
  }),
);

// Consolidated city-county labels normalized to Georgia Census county names.
const GA_COUNTY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['athens-clarke', 'Clarke County'],
  ['augusta-richmond', 'Richmond County'],
  ['columbus-muscogee', 'Muscogee County'],
  ['cusseta-chattahoochee', 'Chattahoochee County'],
  ['georgetown-quitman', 'Quitman County'],
  ['macon-bibb', 'Bibb County'],
  ['dekalb', 'DeKalb County'],
  ['mcduffie', 'McDuffie County'],
  ['mcintosh', 'McIntosh County'],
]);

/** Canonical Georgia Probate Court Judge template title. */
export function gaCpcjProbateJudgeTitle(unitName: string, role: string): string | null {
  if (role !== 'Probate Judge') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `Judge of the Probate Court of ${unitName}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes a Georgia probate court title or county label to canonical `<County> County`. */
export function normalizeGaCounty(raw: string): string | null {
  const cleaned = words(raw.replace(/\s+Probate\s+Court$/iu, '').replace(/\s+County$/iu, ''));
  if (cleaned === '') return null;
  const alias = GA_COUNTY_ALIASES.get(cleaned.toLowerCase());
  if (alias !== undefined) return alias;
  if (!/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

/** Extracts verified gaprobate.gov court page URLs from a WordPress REST listing payload. */
export function parseGaProbateListingJson(
  rawJson: unknown,
): readonly { readonly county: string; readonly url: string }[] | null {
  const parsed = WpListingSchema.safeParse(rawJson);
  if (!parsed.success) return null;
  const results: { readonly county: string; readonly url: string }[] = [];
  for (const item of parsed.data) {
    const safe = officialUrl(item.link);
    if (safe === null) continue;
    if (new URL(safe).hostname.toLowerCase() !== GA_CPCJ_HOST) continue;
    const titleText = words(load(`<span>${item.title.rendered}</span>`).text());
    const county = normalizeGaCounty(titleText);
    if (county === null) continue;
    results.push({ county, url: safe });
  }
  return results;
}

/** Parses one Georgia Probate Court detail page into a single `DirectoryRow` or unread reason. */
export function parseGaProbateCourtHtml(
  html: string,
  countyName: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly row: DirectoryRow | null; readonly unread: string | null } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const judgeValue = words(
    $('div[data-name="entity_field_field_judge_s_name"] div.drts-entity-field-value')
      .first()
      .text(),
  );
  if (judgeValue === '') {
    return { row: null, unread: `${countyName} | missing_judge_name` };
  }
  const rawName = words(judgeValue.replace(JUDGE_PREFIX_RE, '').replace(CREDENTIAL_RE, ''));
  if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
    return { row: null, unread: `${countyName} | non_sitting` };
  }
  const holder = holderName(rawName);
  if (holder === null || hasUnsafeComma(rawName, holder)) {
    return { row: null, unread: `${countyName} | invalid_name:${rawName}` };
  }
  return {
    row: directoryRow({
      directory: GA_CPCJ_PROBATE_JUDGES.key,
      unit: { state: 'GA', name: countyName, kind: 'county', county: null },
      officeTitle: 'Probate Judge',
      holder,
      selection: 'elected',
      sourceUrl: source.sourceUrl,
      quote: `${countyName} Probate Court | Judge: ${holder.full}`,
      readOn: source.readOn,
    }),
    unread: null,
  };
}

/** Reads all 159 Georgia Probate Court Judge pages from gaprobate.gov through the fetcher. */
export async function readGaCpcjProbateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = GA_CPCJ_PROBATE_JUDGES.key;
  const targets = new Map<string, string>();
  let docs = 0;

  for (const apiUrl of GA_CPCJ_API_PAGES) {
    const file = await fetchBody(ctx, apiUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'GA',
    });
    if (file.kind !== 'ok') return readFailure(directory, file);
    docs += 1;
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder('utf-8').decode(file.bytes));
    } catch {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    const items = parseGaProbateListingJson(json);
    if (items === null) return { kind: 'format', directory, url: file.finalUrl };
    for (const item of items) {
      if (!targets.has(item.county)) targets.set(item.county, item.url);
    }
  }

  if (targets.size < GA_CPCJ_MIN_COUNTIES) {
    return { kind: 'format', directory, url: GA_CPCJ_DIRECTORY_URL };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  for (const [county, url] of [...targets.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    const page = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'GA',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    docs += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    const parsed = parseGaProbateCourtHtml(html, county, {
      sourceUrl: page.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) return { kind: 'format', directory, url: page.finalUrl };
    if (parsed.row !== null) rows.push(parsed.row);
    else if (parsed.unread !== null) unread.push(parsed.unread);
  }

  if (rows.length < GA_CPCJ_MIN_COUNTIES) {
    return { kind: 'format', directory, url: GA_CPCJ_DIRECTORY_URL };
  }
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  const clean = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, docs, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
