// Madison, Wisconsin sitting elected Common Council Alderpersons from the City of Madison's
// official Council Members directory (`https://www.cityofmadison.com/council/council-members`).
// Madison's Common Council consists of 20 elected Alderpersons representing Districts 1 through 20.
//
// Reads only each member card's name, district number, and optional leadership role (`Council
// President`, `Council Vice President`); no contact data is retained.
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

export const SOURCE_IDS = ['wi-madison-council'] as const;

export const WI_MADISON_COUNCIL_URL = 'https://www.cityofmadison.com/council/council-members';
export const WI_MADISON_SEAT_COUNT = 20;

export const WI_MADISON_COUNCIL: DirectorySource = {
  key: 'wi-madison-council',
  state: 'WI',
  name: 'City of Madison Common Council Members Directory',
  publisher: 'City of Madison',
  url: WI_MADISON_COUNCIL_URL,
  hosts: ['www.cityofmadison.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.cityofmadison.com/policy/conditions',
    sentence:
      'Unless stated to the contrary, data on this website is public information and is generally available to copy or distribute.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Madison Common Council directory listing all 20 sitting elected Alderpersons (Districts 1-20) and Council President / Vice President leadership roles. Zero contact data retained.',
};

const MAX_BYTES = 1_000_000;
const DISTRICT_HREF_RE = /\/council\/district([1-9]|1\d|20)(?:\/|$)/iu;
const DISTRICT_TEXT_RE = /\bDistrict\s+([1-9]|1\d|20)\b/iu;
const ROLE_RE = /\b(Council\s+Vice\s+President|Council\s+President)\b/iu;
const BLOCKED_NAME =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Madison Common Council Members directory HTML into `DirectoryRow` entries
 * for Districts 1–20.
 */
export function parseMadisonCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = WI_MADISON_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const links = $('a[href*="/council/district"]').toArray();
  if (links.length === 0) return null;

  const seenDistricts = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of links) {
    const a = $(el);
    const href = words(a.attr('href') ?? '');
    const hrefMatch = DISTRICT_HREF_RE.exec(href);
    if (hrefMatch?.[1] === undefined) continue;

    const distNum = hrefMatch[1];
    if (seenDistricts.has(distNum)) continue;

    const rawLinkText = words(a.text());
    const rawName = words(rawLinkText.replace(/^Alder(?:person|man|woman)?\s+/iu, ''));
    if (rawName === '') continue;

    const card = a.closest(
      'article, li, .views-row, .card, div[class*="teaser"], div[class*="item"]',
    );
    const cardText = words(card.length > 0 ? card.text() : a.parent().parent().text());
    const textDist = DISTRICT_TEXT_RE.exec(cardText)?.[1];
    if (textDist !== undefined && textDist !== distNum) return null;

    seenDistricts.add(distNum);
    const seat = `District ${distNum}`;
    const role = ROLE_RE.exec(cardText)?.[1] ?? null;

    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const quote = role !== null ? `${holder.full} | ${seat} | ${role}` : `${holder.full} | ${seat}`;
    rows.push(
      directoryRow({
        directory: WI_MADISON_COUNCIL.key,
        unit: { state: 'WI', name: 'Madison', kind: 'city', county: null },
        officeTitle: 'Alderperson',
        bodyName: 'Common Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && seenDistricts.size !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the City of Madison Common Council Members directory. */
export async function readMadisonCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WI_MADISON_COUNCIL.key;
  const file = await fetchBody(ctx, WI_MADISON_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMadisonCouncilHtml(html, {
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
