// Illinois sitting elected County Sheriffs from the Illinois Sheriffs' Association (ISA)
// public Sheriff's Directory (`www.ilsheriff.org/sheriffs-directory/` and its 102 county
// profile pages `www.ilsheriff.org/county/<slug>/`). Under Ill. Const. art. VII, § 4(c),
// each of Illinois's 102 counties elects a Sheriff for a four-year term.
//
// Discovers county profile links from the directory map (`a.isa-county[href]`), then reads
// only the Sheriff heading (`div.emp-content h3`) and optional `Year Elected` from each
// county page; street addresses, phone numbers, and staff names are never parsed or retained.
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

export const SOURCE_IDS = ['il-isa-sheriffs'] as const;

export const IL_ISA_DIRECTORY_URL = 'https://www.ilsheriff.org/sheriffs-directory/';
export const IL_ISA_HOST = 'www.ilsheriff.org';
export const IL_ISA_MIN_COUNTIES = 92;

export const IL_ISA_SHERIFFS: DirectorySource = {
  key: 'il-isa-sheriffs',
  state: 'IL',
  name: "Illinois Sheriffs' Association Sheriff's Directory",
  publisher: "Illinois Sheriffs' Association",
  url: IL_ISA_DIRECTORY_URL,
  hosts: [IL_ISA_HOST],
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
    'Public directory of all 102 Illinois county sheriffs published by the Illinois Sheriffs Association. Reads county links from the directory index and only the Sheriff heading from each county profile; addresses, phones, and staff names are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const SHERIFF_PREFIX_RE = /^(?:Sheriff|Hon(?:orable)?\.?)\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

const IL_COUNTY_OVERRIDES: ReadonlyMap<string, string> = new Map([
  ['dekalb', 'DeKalb County'],
  ['de kalb', 'DeKalb County'],
  ['dewitt', 'De Witt County'],
  ['de witt', 'De Witt County'],
  ['dupage', 'DuPage County'],
  ['du page', 'DuPage County'],
  ['jo daviess', 'Jo Daviess County'],
  ['lasalle', 'LaSalle County'],
  ['la salle', 'LaSalle County'],
  ['mcdonough', 'McDonough County'],
  ['mchenry', 'McHenry County'],
  ['mclean', 'McLean County'],
  ['rock island', 'Rock Island County'],
  ['st. clair', 'St. Clair County'],
  ['st clair', 'St. Clair County'],
]);

/** Canonical Illinois County Sheriff template title (`<County> County Sheriff`). */
export function ilIsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes an Illinois county label from ISA to canonical `<County> County`. */
export function normalizeIlCounty(raw: string): string | null {
  const stem = words(raw.replace(/\s+County$/iu, ''));
  if (stem === '') return null;
  const override = IL_COUNTY_OVERRIDES.get(stem.toLowerCase());
  if (override !== undefined) return override;
  if (!/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(stem)) return null;
  return `${stem} County`;
}

/** Extracts verified county profile URLs from the ISA Sheriffs Directory index HTML. */
export function parseIlIsaIndexHtml(
  html: string,
): readonly { readonly county: string; readonly url: string }[] | null {
  const $ = load(html);
  const seen = new Set<string>();
  const results: { readonly county: string; readonly url: string }[] = [];

  for (const el of $('a.isa-county[href]').toArray()) {
    const link = $(el);
    const href = officialUrl(link.attr('href'));
    if (href === null) continue;
    const parsedUrl = new URL(href);
    if (parsedUrl.hostname.toLowerCase() !== IL_ISA_HOST) continue;
    if (!parsedUrl.pathname.startsWith('/county/')) continue;

    const county = normalizeIlCounty(link.attr('data-name') ?? link.text());
    if (county === null) continue;
    const key = county.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ county, url: href });
  }

  if (results.length === 0) return null;
  results.sort((a, b) => byteOrder(a.county.toLowerCase(), b.county.toLowerCase()));
  return results;
}

/** Parses one Illinois county sheriff profile page into a `DirectoryRow` or unread reason. */
export function parseIlIsaCountyHtml(
  html: string,
  countyName: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly row: DirectoryRow | null; readonly unread: string | null } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const headings = $('div.emp-content h3, div.emp-content h2, h3').toArray();
  let sheriffHeading = '';
  for (const el of headings) {
    const text = words($(el).text());
    if (/^Sheriff\s+/iu.test(text)) {
      sheriffHeading = text;
      break;
    }
  }
  if (sheriffHeading === '') {
    return { row: null, unread: `${countyName} | missing_sheriff_heading` };
  }
  const rawName = words(sheriffHeading.replace(SHERIFF_PREFIX_RE, ''));
  if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
    return { row: null, unread: `${countyName} | non_sitting` };
  }
  const holder = holderName(rawName);
  if (holder === null || hasUnsafeComma(rawName, holder)) {
    return { row: null, unread: `${countyName} | invalid_name:${rawName}` };
  }
  return {
    row: directoryRow({
      directory: IL_ISA_SHERIFFS.key,
      unit: { state: 'IL', name: countyName, kind: 'county', county: null },
      officeTitle: 'Sheriff',
      holder,
      selection: 'elected',
      sourceUrl: source.sourceUrl,
      quote: `${countyName} | ${sheriffHeading}`,
      readOn: source.readOn,
    }),
    unread: null,
  };
}

/** Reads the Illinois Sheriffs' Association county profiles through the fetcher. */
export async function readIlIsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IL_ISA_SHERIFFS.key;
  const index = await fetchBody(ctx, IL_ISA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IL',
  });
  if (index.kind !== 'ok') return readFailure(directory, index);

  const targets = parseIlIsaIndexHtml(new TextDecoder('utf-8').decode(index.bytes));
  if (targets === null || targets.length < IL_ISA_MIN_COUNTIES) {
    return { kind: 'format', directory, url: index.finalUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let docs = 1;

  for (const target of targets) {
    const page = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'IL',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    docs += 1;
    const parsed = parseIlIsaCountyHtml(
      new TextDecoder('utf-8').decode(page.bytes),
      target.county,
      {
        sourceUrl: page.finalUrl,
        readOn: ctx.today,
      },
    );
    if (parsed === null) return { kind: 'format', directory, url: page.finalUrl };
    if (parsed.row !== null) rows.push(parsed.row);
    else if (parsed.unread !== null) unread.push(parsed.unread);
  }

  if (rows.length < IL_ISA_MIN_COUNTIES) {
    return { kind: 'format', directory, url: index.finalUrl };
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
