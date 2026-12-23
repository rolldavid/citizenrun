// Utah sitting elected County Sheriffs from the Utah Sheriffs' Association (USA) public
// Sheriff Directory (`utahsheriffs.org/sheriff-directory`). Under Utah Code § 17-53-101,
// Utah's counties elect a County Sheriff for a four-year term.
//
// Reads only the sheriff heading (`h4.card-title`) and county label (`span.field-value`)
// from each card; contact links, phone numbers, and addresses are never parsed or retained.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ut-usa-sheriffs'] as const;

export const UT_USA_SHERIFFS_URL = 'https://utahsheriffs.org/sheriff-directory';
export const UT_USA_MIN_COUNTIES = 24;

export const UT_USA_SHERIFFS: DirectorySource = {
  key: 'ut-usa-sheriffs',
  state: 'UT',
  name: "Utah Sheriffs' Association Directory",
  publisher: "Utah Sheriffs' Association",
  url: UT_USA_SHERIFFS_URL,
  hosts: ['utahsheriffs.org'],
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
    'Single-page public directory of sitting Utah county sheriffs published by the Utah Sheriffs Association. Reads only the county label and sheriff heading from each card; no contact fields are parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const SHERIFF_PREFIX_RE = /^(?:Sheriff|Hon(?:orable)?\.?)\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

/** Canonical Utah County Sheriff template title (`<County> County Sheriff`). */
export function utUsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses the Utah Sheriffs' Association directory HTML into `DirectoryRow` entries. */
export function parseUtUsaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.card-body').toArray();
  if (cards.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const heading = words(card.find('h4.card-title').first().text());
    const countyRaw = words(card.find('span.field-value').first().text());
    if (heading === '' && countyRaw === '') continue;

    const countyMatch = COUNTY_NAME_RE.exec(countyRaw);
    if (countyMatch?.[1] === undefined) {
      unread.push(`invalid_county:${countyRaw}`);
      continue;
    }
    const countyName = `${words(countyMatch[1])} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const rawName = words(heading.replace(SHERIFF_PREFIX_RE, ''));
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | non_sitting`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | invalid_name:${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: UT_USA_SHERIFFS.key,
        unit: { state: 'UT', name: countyName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | ${heading}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Utah Sheriffs' Association directory through the fetcher. */
export async function readUtUsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = UT_USA_SHERIFFS.key;
  const file = await fetchBody(ctx, UT_USA_SHERIFFS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'UT',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseUtUsaSheriffsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < UT_USA_MIN_COUNTIES) {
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
