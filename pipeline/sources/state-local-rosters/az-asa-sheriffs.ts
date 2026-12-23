// Arizona sitting elected County Sheriffs from the Arizona Sheriffs' Association (ASA)
// Meet the Sheriffs directory (`www.azsheriffs.org/sheriffs/`). Under Ariz. Const. art. XII,
// § 3, each of Arizona's 15 counties elects a Sheriff for a four-year term.
//
// Reads only the sheriff name (`.sheriff-name`) and county label (`.sheriff-county`) inside each
// `.sheriff-card` element; no contact fields appear on the page.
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

export const SOURCE_IDS = ['az-asa-sheriffs'] as const;

export const AZ_ASA_SHERIFFS_URL = 'https://www.azsheriffs.org/sheriffs/';
export const AZ_COUNTY_MIN = 12;

export const AZ_ASA_SHERIFFS: DirectorySource = {
  key: 'az-asa-sheriffs',
  state: 'AZ',
  name: "Arizona Sheriffs' Association Directory",
  publisher: "Arizona Sheriffs' Association",
  url: AZ_ASA_SHERIFFS_URL,
  hosts: ['www.azsheriffs.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Single-page public directory of sitting Arizona county sheriffs published by the Arizona Sheriffs Association. Contains only county names and sheriff names; no contact fields are parsed or retained.',
};

const MAX_BYTES = 500_000;
const SHERIFF_PREFIX_RE = /^(?:Sheriff|Hon(?:orable)?\.?)\s+/iu;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps an Arizona ASA sheriff row to its canonical Arizona county template title. */
export function azAsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Arizona Sheriffs' Association directory HTML into `DirectoryRow` entries.
 * Returns null if sheriff cards are missing, have duplicate counties, or fewer than `minExpected`.
 */
export function parseAzAsaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = AZ_COUNTY_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.sheriff-card').toArray();
  if (cards.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawNameLine = words(card.find('div.sheriff-name').first().text());
    const countyRaw = words(card.find('div.sheriff-county').first().text());
    const countyMatch = COUNTY_NAME_RE.exec(countyRaw);
    if (countyMatch === null) {
      unread.push(`invalid_county:${countyRaw}`);
      continue;
    }
    const countyName = `${words(countyMatch[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const cleanedName = words(rawNameLine.replace(SHERIFF_PREFIX_RE, ''));
    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unread.push(`${countyName} | ${rawNameLine}`);
      continue;
    }
    const holder = holderName(cleanedName);
    if (holder === null || hasUnsafeComma(cleanedName, holder)) {
      unread.push(`${countyName} | ${rawNameLine}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: AZ_ASA_SHERIFFS.key,
        unit: { state: 'AZ', name: countyName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | ${rawNameLine}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Arizona Sheriffs' Association directory through the fetcher. */
export async function readAzAsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_ASA_SHERIFFS.key;
  const file = await fetchBody(ctx, AZ_ASA_SHERIFFS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AZ',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseAzAsaSheriffsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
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
    unreadLines: [...parsed.unread],
  };
}
