// Wisconsin sitting elected County Clerks from the Wisconsin County Clerks Association (WCCA)
// public WordPress counties REST endpoint
// (`wisconsincountyclerks.org/wp-json/wp/v2/counties?per_page=100&_fields=title,link,content`).
// Under Wis. Const. art. VI, § 4, each of Wisconsin's 72 counties elects a County Clerk for a
// four-year term.
//
// Reads only the county title (`title.rendered`), county permalink (`link`), and the clerk name
// heading (`h3.single-section__name`) from each item; street addresses, phones, faxes, and
// emails are never parsed or retained.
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

export const SOURCE_IDS = ['wi-wcca-clerks'] as const;

export const WI_WCCA_DIRECTORY_URL = 'https://wisconsincountyclerks.org/wisconsin-counties/';
export const WI_WCCA_API_URL =
  'https://wisconsincountyclerks.org/wp-json/wp/v2/counties?per_page=100&_fields=title,link,content';
export const WI_WCCA_MIN_COUNTIES = 68;

export const WI_WCCA_CLERKS: DirectorySource = {
  key: 'wi-wcca-clerks',
  state: 'WI',
  name: 'Wisconsin County Clerks Association Directory',
  publisher: 'Wisconsin County Clerks Association',
  url: WI_WCCA_DIRECTORY_URL,
  hosts: ['wisconsincountyclerks.org'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Public single-request WordPress JSON feed of all 72 Wisconsin county clerks published by the Wisconsin County Clerks Association. Reads only the county name and h3.single-section__name clerk heading; street addresses, phones, faxes, and emails are never parsed or retained.',
};

const MAX_BYTES = 25_000_000;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|clerk|county|deputy)\b/iu;

const IsoDateSchema = z.iso.date();
const WpCountyItemSchema = z.object({
  title: z.object({ rendered: z.string() }),
  link: z.string().optional(),
  content: z.object({ rendered: z.string() }),
});
const WpCountyListSchema = z.array(WpCountyItemSchema);

/** Canonical Wisconsin County Clerk template title (`<County> County Clerk`). */
export function wiWccaClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'Clerk') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Clerk`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses the WCCA counties REST JSON payload into `DirectoryRow` entries. */
export function parseWiWccaClerksJson(
  rawJson: unknown,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const parsed = WpCountyListSchema.safeParse(rawJson);
  if (!parsed.success || parsed.data.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const item of parsed.data) {
    const titleText = words(load(`<span>${item.title.rendered}</span>`).text());
    const countyMatch = COUNTY_NAME_RE.exec(titleText);
    if (countyMatch?.[1] === undefined) {
      unread.push(`invalid_county:${titleText}`);
      continue;
    }
    const countyName = `${words(countyMatch[1])} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const $ = load(item.content.rendered);
    const rawName = words($('h3.single-section__name').first().text());
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | non_sitting`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | invalid_name:${rawName}`);
      continue;
    }

    const linkUrl = officialUrl(item.link) ?? source.sourceUrl;
    rows.push(
      directoryRow({
        directory: WI_WCCA_CLERKS.key,
        unit: { state: 'WI', name: countyName, kind: 'county', county: null },
        officeTitle: 'Clerk',
        holder,
        selection: 'elected',
        sourceUrl: linkUrl,
        quote: `${countyName} | County Clerk: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads all 72 Wisconsin county clerks from the WCCA REST endpoint through the fetcher. */
export async function readWiWccaClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WI_WCCA_CLERKS.key;
  const file = await fetchBody(ctx, WI_WCCA_API_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8').decode(file.bytes));
  } catch {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const parsed = parseWiWccaClerksJson(json, {
    sourceUrl: WI_WCCA_DIRECTORY_URL,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < WI_WCCA_MIN_COUNTIES) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
