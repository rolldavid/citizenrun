// Sitting elected Mayor and Council Members of the City of Tacoma (Mayor + Positions 1–8) from
// the official City of Tacoma City Council directory
// (`tacoma.gov/government/departments/city-council/`).
//
// Reads only the `.featured-profile-card` Mayor heading and `.image-card-profile` council member
// label and name; contact details and bios are never parsed or retained.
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

export const SOURCE_IDS = ['wa-tacoma-council'] as const;

export const WA_TACOMA_COUNCIL_URL = 'https://tacoma.gov/government/departments/city-council/';
export const WA_TACOMA_SEAT_COUNT = 9;

export const WA_TACOMA_COUNCIL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WA',
  name: 'Tacoma Mayor and City Council Directory',
  publisher: 'City of Tacoma',
  url: WA_TACOMA_COUNCIL_URL,
  hosts: ['tacoma.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://tacoma.gov/city-of-tacoma-website-disclaimer/',
    sentence:
      'The City of Tacoma website disclaimer addresses automated translations and warranties with no restriction on reading or reusing public official listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Tacoma City Council directory covering the Mayor and 8 Council Members (5 district seats and 3 at-large seats). Reads only names and position labels.',
};

const MAX_BYTES = 1_500_000;
const POSITION_RE = /^Position\s+([1-8])$/iu;
const MAYOR_OFFICE_RE = /^(?:Office\s+of\s+)?Mayor\s+/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Tacoma City Council HTML page into sitting `DirectoryRow` entries for the Mayor and
 * Council Members.
 */
export function parseWaTacomaCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenHolders = new Set<string>();
  const seenPositions = new Set<string>();

  const mayorCard = $('.featured-profile-card').first();
  if (mayorCard.length > 0) {
    const label = words(mayorCard.find('.label').first().text());
    const rawHeading = words(mayorCard.find('h3').first().text());
    if (/^mayor$/iu.test(label) && rawHeading !== '') {
      const rawName = words(rawHeading.replace(MAYOR_OFFICE_RE, ''));
      if (rawName === '' || BLOCKED_NAME.test(rawName)) {
        unread.push(`Mayor | ${rawHeading}`);
      } else {
        const holder = holderName(rawName);
        if (
          holder === null ||
          holder.first === null ||
          holder.last === null ||
          hasUnsafeComma(rawName, holder)
        ) {
          unread.push(`Mayor | ${rawHeading}`);
        } else {
          seenHolders.add(holder.full.toLowerCase());
          rows.push(
            directoryRow({
              directory: WA_TACOMA_COUNCIL.key,
              unit: { state: 'WA', name: 'Tacoma', kind: 'city', county: 'Pierce' },
              officeTitle: 'Mayor',
              bodyName: null,
              seat: null,
              holder,
              selection: 'elected',
              sourceUrl: source.sourceUrl,
              quote: words(`Tacoma Mayor | ${rawName}`),
              readOn: source.readOn,
            }),
          );
        }
      }
    }
  }

  for (const el of $('.image-card-profile').toArray()) {
    const card = $(el);
    const rawLabel = words(card.find('.label').first().text());
    const rawName = words(card.find('h3').first().text());
    if (rawLabel === '' && rawName === '') continue;

    const posMatch = POSITION_RE.exec(rawLabel);
    const isDeputyMayor = /^Deputy\s+Mayor$/iu.test(rawLabel);
    if (posMatch === null && !isDeputyMayor) continue;

    const seat = posMatch !== null ? `Position ${posMatch[1] ?? ''}` : null;
    if (seat !== null) {
      if (seenPositions.has(seat)) return null;
      seenPositions.add(seat);
    }

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${rawLabel} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${rawLabel} | ${rawName}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seenHolders.has(key)) return null;
    seenHolders.add(key);

    rows.push(
      directoryRow({
        directory: WA_TACOMA_COUNCIL.key,
        unit: { state: 'WA', name: 'Tacoma', kind: 'city', county: 'Pierce' },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        role: isDeputyMayor ? 'Deputy Mayor' : null,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`Tacoma City Council | ${rawLabel} | ${rawName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > WA_TACOMA_SEAT_COUNT) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Reads Tacoma Mayor and City Council sitting members through the fetcher. */
export async function readWaTacomaCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_TACOMA_COUNCIL.key;
  const file = await fetchBody(ctx, WA_TACOMA_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWaTacomaCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 5) {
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
