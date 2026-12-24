// City of San Diego, California sitting elected City Councilmembers from the official City of
// San Diego City Council page (`https://www.sandiego.gov/citycouncil`).
//
// Under San Diego City Charter §§ 12 and 24, the City Council consists of nine Councilmembers
// elected by single-member district (Districts 1-9) to four-year terms, and the Council selects
// a Council President and Council President Pro Tem from among its members.
//
// Reads only each `.card` member's `h2` role/name heading and `District <1-9>` link; contact
// form links and images are never parsed or retained.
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
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['ca-sandiego-council'] as const;

export const CA_SANDIEGO_COUNCIL_URL = 'https://www.sandiego.gov/citycouncil';

export const CA_SANDIEGO_COUNCIL: DirectorySource = {
  key: 'ca-sandiego-council',
  state: 'CA',
  name: 'City of San Diego City Councilmembers Directory',
  publisher: 'City of San Diego',
  url: CA_SANDIEGO_COUNCIL_URL,
  hosts: ['www.sandiego.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of San Diego directory of all nine sitting elected City Councilmembers (Districts 1-9), including Council President and Council President Pro Tem leadership roles; contact links are never parsed.',
};

const SANDIEGO_UNIT: DirectoryUnit = {
  state: 'CA',
  name: 'San Diego city',
  kind: 'city',
  county: 'San Diego',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();
const DISTRICT_RE = /^District\s+([1-9])$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|interim|acting|tbd|pending|unknown|none|open|councilmember|district)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Maps a San Diego City Council row to `San Diego City Council Member, District {N}` in `ca/municipal.yaml`. */
export function caSanDiegoCouncilTitle(_unitName: string, role: string): string | null {
  const m = /^City\s+Council\s+Member,\s+(District\s+[1-9])$/iu.exec(role);
  return m?.[1] ? `San Diego City Council Member, ${m[1]}` : null;
}

/** Parses the City of San Diego City Councilmembers HTML page into `DirectoryRow` entries. */
export function parseCaSanDiegoCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.card').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenSeats = new Set<string>();

  for (const card of cards) {
    const distText = words($(card).find('p.post__author a').first().text());
    const distMatch = DISTRICT_RE.exec(distText);
    if (distMatch === null || !distMatch[1]) continue;

    const seat = `District ${distMatch[1]}`;
    if (seenSeats.has(seat)) continue;

    const h2 = $(card).find('h2').first();
    const h2Html = h2.html() ?? '';
    const parts = h2Html
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<span>${part}</span>`).text()))
      .filter(Boolean);

    if (parts.length < 2) {
      unread.push(`${seat} | ${words(h2.text())}`);
      continue;
    }

    const titleLine = parts[0] ?? '';
    const rawName = parts.slice(1).join(' ');
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    seenSeats.add(seat);
    const role = /^Council\s+President\s+Pro\s+Tem$/iu.test(titleLine)
      ? 'Council President Pro Tem'
      : /^Council\s+President$/iu.test(titleLine)
        ? 'Council President'
        : null;

    rows.push(
      directoryRow({
        directory: CA_SANDIEGO_COUNCIL.key,
        unit: SANDIEGO_UNIT,
        officeTitle: `City Council Member, ${seat}`,
        bodyName: 'City Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `San Diego City Council ${seat} — ${holder.full}${role ? ` (${role})` : ''}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Reads the City of San Diego City Councilmembers page through the fetcher. */
export async function readCaSanDiegoCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SANDIEGO_COUNCIL.key;
  const file = await fetchBody(ctx, CA_SANDIEGO_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaSanDiegoCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 7 || parsed.rows.length > 9) {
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
