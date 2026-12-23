// Ohio sitting elected County Prosecuting Attorneys from the Ohio Prosecuting Attorneys
// Association (OPAA) Roster of Elected Prosecutors (`www.ohiopa.org/roster.html`). Under Ohio
// Revised Code § 309.01, each of Ohio's 88 counties elects a Prosecuting Attorney for a four-year
// term.
//
// Reads only the county heading, status badge (skipping Acting/Interim/Vacant entries), and
// prosecutor name line from each `.county-card` element; street addresses, phone numbers, fax
// numbers, and email addresses are never parsed or retained.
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

export const SOURCE_IDS = ['oh-opaa-prosecutors'] as const;

export const OH_OPAA_ROSTER_URL = 'https://www.ohiopa.org/roster.html';
export const OH_OPAA_COUNTY_COUNT = 88;

export const OH_OPAA_PROSECUTORS: DirectorySource = {
  key: 'oh-opaa-prosecutors',
  state: 'OH',
  name: 'Ohio Prosecuting Attorneys Association Roster of Elected Prosecutors',
  publisher: 'Ohio Prosecuting Attorneys Association',
  url: OH_OPAA_ROSTER_URL,
  hosts: ['www.ohiopa.org'],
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
    'Single-page public roster of elected Ohio county prosecuting attorneys across all 88 counties. Skips acting, interim, or vacant designations and reads only county and prosecutor names; addresses, phones, faxes, and emails are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,40})\s+County$/iu;
const HONORIFIC_RE = /^(?:The\s+)?Hon(?:orable)?\.?\s+/iu;
const BLOCKED_BADGE_RE = /\b(?:acting|interim|vacant|vacancy|appointed|unfilled|open|tbd)\b/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|prosecut(?:or|ing)|attorney|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps an Ohio OPAA prosecutor row to its canonical Ohio county template title. */
export function ohOpaaProsecutorTitle(unitName: string, role: string): string | null {
  if (role !== 'Prosecuting Attorney') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Prosecuting Attorney`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the OPAA Roster of Elected Prosecutors HTML into `DirectoryRow` entries.
 * Returns null if `.county-card` blocks are missing, have duplicate counties, or do not match
 * `expectedCount`.
 */
export function parseOhOpaaProsecutorsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = OH_OPAA_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('#countyGrid div.county-card').toArray();
  const elements = cards.length > 0 ? cards : $('div.county-card').toArray();
  if (elements.length === 0) return null;
  if (expectedCount !== null && elements.length !== expectedCount) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of elements) {
    const card = $(el);
    const header = card.find('div.border-b').first();
    const countyRaw = words(header.find('a').first().text() || card.find('a').first().text());
    const countyMatch = COUNTY_NAME_RE.exec(countyRaw);
    if (countyMatch === null) {
      unread.push(`invalid_county:${countyRaw}`);
      continue;
    }
    const countyName = `${words(countyMatch[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const badge = words(header.find('span').first().text());
    const nameLine = words(card.find('p.font-semibold').first().text());
    if (badge !== '' && BLOCKED_BADGE_RE.test(badge)) {
      unread.push(`${countyName} | ${badge}`);
      continue;
    }

    const cleanedName = words(nameLine.replace(HONORIFIC_RE, ''));
    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unread.push(`${countyName} | ${nameLine}`);
      continue;
    }

    const holder = holderName(cleanedName);
    if (holder === null || hasUnsafeComma(cleanedName, holder)) {
      unread.push(`${countyName} | ${nameLine}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: OH_OPAA_PROSECUTORS.key,
        unit: { state: 'OH', name: countyName, kind: 'county', county: null },
        officeTitle: 'Prosecuting Attorney',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | ${nameLine}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Ohio OPAA Roster of Elected Prosecutors through the fetcher. */
export async function readOhOpaaProsecutors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OH_OPAA_PROSECUTORS.key;
  const file = await fetchBody(ctx, OH_OPAA_ROSTER_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OH',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseOhOpaaProsecutorsHtml(html, {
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
