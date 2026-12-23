// Sitting elected members of the Huntsville City Council (Districts 1–5) from the official
// City of Huntsville City Council directory (`www.huntsvilleal.gov/government/city-council/`).
//
// Reads only each council member card's `h3` name and `.subtitle` (`District N, <Role>`); no
// contact details are parsed or retained.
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

export const SOURCE_IDS = ['al-huntsville-council'] as const;

export const AL_HUNTSVILLE_COUNCIL_URL = 'https://www.huntsvilleal.gov/government/city-council/';
export const AL_HUNTSVILLE_SEAT_COUNT = 5;

export const AL_HUNTSVILLE_COUNCIL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AL',
  name: 'Huntsville City Council Directory',
  publisher: 'City of Huntsville',
  url: AL_HUNTSVILLE_COUNCIL_URL,
  hosts: ['www.huntsvilleal.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.huntsvilleal.gov/privacy-policy/',
    sentence:
      'The City of Huntsville privacy policy describes standard traffic logs with no restriction on reading or reusing public council member listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Huntsville City Council directory covering Districts 1–5. Reads only member names, district labels, and council leadership roles.',
};

const MAX_BYTES = 500_000;
const SUBTITLE_RE = /^District\s+([1-5])(?:,\s*(.+))?$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Huntsville City Council HTML into sitting `DirectoryRow` entries.
 */
export function parseAlHuntsvilleCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.cityofhsv-cg-i').toArray();
  if (cards.length === 0) return null;

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawName = words(card.find('h3').first().text());
    const rawSubtitle = words(card.find('.subtitle').first().text());
    if (rawName === '' && rawSubtitle === '') continue;

    const match = SUBTITLE_RE.exec(rawSubtitle);
    if (match === null) continue;

    const seat = `District ${match[1] ?? ''}`;
    if (seenSeats.has(seat)) return null;
    seenSeats.add(seat);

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

    const roleRaw = words(match[2] ?? '');
    const role = roleRaw !== '' && !/^Council\s+Member$/iu.test(roleRaw) ? roleRaw : null;

    rows.push(
      directoryRow({
        directory: AL_HUNTSVILLE_COUNCIL.key,
        unit: { state: 'AL', name: 'Huntsville', kind: 'city', county: 'Madison' },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`Huntsville City Council | ${rawName} | ${rawSubtitle}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > AL_HUNTSVILLE_SEAT_COUNT) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Reads Huntsville City Council sitting members through the fetcher. */
export async function readAlHuntsvilleCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AL_HUNTSVILLE_COUNCIL.key;
  const file = await fetchBody(ctx, AL_HUNTSVILLE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseAlHuntsvilleCouncilHtml(html, {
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
