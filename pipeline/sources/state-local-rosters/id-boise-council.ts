// Sitting elected members of the Boise City Council (Districts 1–6) from the official City of
// Boise City Council directory (`www.cityofboise.org/departments/city-council/`).
//
// Reads only each council card's `.card-title` (role + name) and `.card-text` (`Council District N
// - Serving since YYYY`); no contact details are parsed or retained.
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

export const SOURCE_IDS = ['id-boise-council'] as const;

export const ID_BOISE_COUNCIL_URL = 'https://www.cityofboise.org/departments/city-council/';
export const ID_BOISE_SEAT_COUNT = 6;

export const ID_BOISE_COUNCIL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ID',
  name: 'Boise City Council Directory',
  publisher: 'City of Boise',
  url: ID_BOISE_COUNCIL_URL,
  hosts: ['www.cityofboise.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termStart', 'selection'],
  notes:
    'Official Boise City Council directory covering Districts 1–6. Reads only member names, council roles, district labels, and start years.',
};

const MAX_BYTES = 500_000;
const TITLE_RE = /^(Council\s+President|Council\s+Pro\s+Tem|Council\s+Member)\s+(.+)$/iu;
const DISTRICT_RE = /^Council\s+District\s+([1-6])(?:\s*[-–—]\s*Serving\s+since\s+(\d{4}))?/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Boise City Council directory HTML into sitting `DirectoryRow` entries.
 */
export function parseIdBoiseCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const bodies = $('.card-body').toArray();
  if (bodies.length === 0) return null;

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of bodies) {
    const card = $(el);
    const rawTitle = words(card.find('.card-title').first().text());
    const rawText = words(card.find('.card-text').first().text());
    const distMatch = DISTRICT_RE.exec(rawText);
    if (distMatch === null) continue;

    const seat = `District ${distMatch[1] ?? ''}`;
    if (seenSeats.has(seat)) return null;
    seenSeats.add(seat);

    const titleMatch = TITLE_RE.exec(rawTitle);
    const roleRaw = titleMatch ? words(titleMatch[1] ?? '') : '';
    const rawName = titleMatch ? words(titleMatch[2] ?? '') : rawTitle;
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawTitle}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${seat} | ${rawTitle}`);
      continue;
    }

    const role = roleRaw !== '' && !/^Council\s+Member$/iu.test(roleRaw) ? roleRaw : null;
    const termStart = distMatch[2] ?? null;

    rows.push(
      directoryRow({
        directory: ID_BOISE_COUNCIL.key,
        unit: { state: 'ID', name: 'Boise City', kind: 'city', county: 'Ada' },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        termStart,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`Boise City Council | ${rawTitle} | ${rawText}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > ID_BOISE_SEAT_COUNT) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Reads Boise City Council sitting members through the fetcher. */
export async function readIdBoiseCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ID_BOISE_COUNCIL.key;
  const file = await fetchBody(ctx, ID_BOISE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ID',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseIdBoiseCouncilHtml(html, {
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
