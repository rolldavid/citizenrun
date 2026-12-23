// Nebraska sitting elected County Attorneys from the Nebraska County Attorneys Association
// (NECAA) statewide directory (`necaa.org/county-attorneys/`). Under Neb. Rev. Stat. § 32-522,
// Nebraska counties elect a County Attorney for a four-year term.
//
// Reads only each `#board-member` card's county heading (`h3`) and the single line following
// `<strong>County Attorney</strong><br>`; addresses, phone/fax numbers, emails, and deputy
// county attorney lists are never parsed or retained.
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

export const SOURCE_IDS = ['ne-necaa-county-attorneys'] as const;

export const NE_NECAA_ATTORNEYS_URL = 'https://necaa.org/county-attorneys/';
export const NE_ATTORNEY_MIN = 85;

export const NE_NECAA_COUNTY_ATTORNEYS: DirectorySource = {
  key: 'ne-necaa-county-attorneys',
  state: 'NE',
  name: 'Nebraska County Attorneys Association Directory',
  publisher: 'Nebraska County Attorneys Association',
  url: NE_NECAA_ATTORNEYS_URL,
  hosts: ['necaa.org'],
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
    'Single-page statewide directory of sitting elected Nebraska County Attorneys published by NECAA. Reads only county names and the County Attorney line; addresses, phone/fax numbers, emails, and deputies are excluded at parse.',
};

const MAX_BYTES = 1_500_000;
const COUNTY_NAME_RE = /^[A-Za-z][A-Za-z .'-]{1,35}$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|attorney|county|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Nebraska County Attorneys Association directory HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minExpected` counties are parsed or duplicate counties appear.
 */
export function parseNeNecaaHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = NE_ATTORNEY_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div[id="board-member"]').toArray();
  if (cards.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawCounty = words(card.find('h3').first().text()).replace(/\s+county$/iu, '');
    if (rawCounty === '' || !COUNTY_NAME_RE.test(rawCounty)) continue;

    const countyName = `${rawCounty} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const attorneyP = card
      .find('p')
      .filter((_, p) => /^county\s+attorney$/iu.test(words($(p).find('strong').first().text())))
      .first();

    if (attorneyP.length === 0) {
      unread.push(`${countyName} | missing_county_attorney`);
      continue;
    }

    const pHtml = attorneyP.html() ?? '';
    const segments = pHtml.split(/<br\s*\/?>/iu);
    const nameSegment = segments[1] ?? '';
    const rawName = words(load(`<span>${nameSegment}</span>`).text())
      .replace(/,?\s*(?:Esq\.?|J\.?D\.?)$/iu, '')
      .trim();

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: NE_NECAA_COUNTY_ATTORNEYS.key,
        unit: { state: 'NE', name: countyName, kind: 'county', county: null },
        officeTitle: 'County Attorney',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} — County Attorney: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Nebraska County Attorneys Association directory through the fetcher. */
export async function readNeNecaaCountyAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NE_NECAA_COUNTY_ATTORNEYS.key;
  const file = await fetchBody(ctx, NE_NECAA_ATTORNEYS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NE',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNeNecaaHtml(html, {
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
