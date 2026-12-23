// Sitting Cook County Democratic Party Ward and Township Committeepersons
// (10 ILCS 5/7-8(b), 50 Chicago Wards and 30 suburban Cook County Townships).
// Published directory contains only ward/township title and sitting committeeperson name
// with zero personal contact fields.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['il-cook-democratic-committeepersons'] as const;

const COOK_DEM_URL = 'https://www.cookcountydems.com/committeepersons/';
const SEP = ' … ';

export const IL_COOK_DEMOCRATIC_COMMITTEEPERSONS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IL',
  name: 'Committeepersons - Cook County Democratic Party',
  publisher: 'Cook County Democratic Party',
  url: COOK_DEM_URL,
  hosts: ['www.cookcountydems.com'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Democratic Ward Committeepersons (50 Chicago wards) and Township Committeepersons (30 suburban Cook County townships) under 10 ILCS 5/7-8(b). Page contains zero personal contact fields.',
};

export const IL_PARTY_BATCH4_SOURCES: readonly DirectorySource[] = [
  IL_COOK_DEMOCRATIC_COMMITTEEPERSONS,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

const SEAT_RE = /^(?:[1-9]\d?(?:st|nd|rd|th) Ward|[A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)* Township)$/u;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function ilCookPeriod(day: string): boolean {
  return validDay(day) && day >= '2024-04-01' && day < '2028-05-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

export function parseCookDemocraticCommitteepersons(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: COOK_DEM_URL } as const;
  if (!ilCookPeriod(day)) return invalid;

  const $ = load(html);
  if (!/Committeepersons/iu.test(words($('title').text()))) return invalid;

  const items = $('.pt-cv-content-item').toArray();
  const seenSeats = new Set<string>();
  const duplicateSeats = new Set<string>();
  const parsed: {
    readonly seat: string;
    readonly isWard: boolean;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];

  for (const el of items) {
    const seat = words($(el).find('.pt-cv-title').first().text());
    const nameRaw = words($(el).find('.pt-cv-ctf-value').first().text());
    if (!SEAT_RE.test(seat) || !nameRaw) continue;

    const holder = cleanPerson(nameRaw);
    if (!holder) continue;

    const seatKey = seat.toLowerCase();
    if (seenSeats.has(seatKey)) {
      duplicateSeats.add(seatKey);
      continue;
    }
    seenSeats.add(seatKey);

    parsed.push({
      seat,
      isWard: seat.endsWith(' Ward'),
      holder,
      quote: ['Cook County Democratic Party', seat, holder.full].join(SEP),
    });
  }

  if (parsed.length < 50 || parsed.length > 80) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pk = personId(item.holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateSeats.has(item.seat.toLowerCase()) || ambiguousPeople.has(personId(item.holder))) {
      continue;
    }
    const officeTitle = item.isWard
      ? `Ward Committeeperson, ${item.seat}`
      : `Township Committeeperson, ${item.seat}`;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'IL',
        kind: null,
        name: 'Cook County Democratic Party',
        county: 'Cook County',
      },
      officeTitle,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: COOK_DEM_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, items.length - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readCookDemocraticCommitteepersons(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!ilCookPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: COOK_DEM_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 1_500_000;
  const result = await ctx.fetcher.stream(
    {
      url: COOK_DEM_URL,
      state: 'IL',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(key, failureOf(COOK_DEM_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== COOK_DEM_URL) {
    return { kind: 'fetch_error', directory: key, url: COOK_DEM_URL };
  }
  return parseCookDemocraticCommitteepersons(
    new TextDecoder().decode(Buffer.concat(parts)),
    ctx.today,
  );
}
