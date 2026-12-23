// City of Oklahoma City sitting elected Mayor and 8 Ward City Council Members from the official
// City of Oklahoma City City Council page (`www.okc.gov/Government/Elected-Officials/City-Council`).
// Under the Oklahoma City Charter, voters elect a Mayor at large and one Council member from each
// of eight wards for four-year terms.
//
// Reads only the member name and seat (`Mayor` or `Ward 1`..`Ward 8`); phone numbers, street
// addresses, and emails are never retained.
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

export const SOURCE_IDS = ['ok-okc-council'] as const;

export const OK_OKC_COUNCIL_URL = 'https://www.okc.gov/Government/Elected-Officials/City-Council';
export const OKC_WARD_COUNT = 8;

export const OK_OKC_COUNCIL: DirectorySource = {
  key: 'ok-okc-council',
  state: 'OK',
  name: 'City of Oklahoma City Mayor and City Council',
  publisher: 'City of Oklahoma City',
  url: OK_OKC_COUNCIL_URL,
  hosts: ['www.okc.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.okc.gov/Government/About-OKC/Website-Privacy-Policy',
    sentence:
      'City of Oklahoma City Website Privacy Policies state no restriction on automated reading or reuse of public elected official listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termYears', 'selection', 'bodyPage'],
  notes:
    'Official City of Oklahoma City page listing the sitting Mayor and all 8 Ward Councilmembers. Phone numbers, street addresses and emails are dropped at parse.',
};

const MAX_BYTES = 1_500_000;

const WARD_ROLE_PATTERN = /\bWard\s+([1-8])\s+Council(?:man|woman|member|person)\b/iu;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|ward|council|member|mayor|city)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps an Oklahoma City Mayor or Council row to its exact template office title. */
export function okOkcTitle(unitName: string, role: string, seat: string | null): string | null {
  if (unitName !== 'Oklahoma City' && unitName !== 'Oklahoma City city') return null;
  if (role === 'Mayor' && seat === null) return 'Oklahoma City Mayor';
  if (role === 'City Council' && seat !== null && /^Ward [1-8]$/u.test(seat)) {
    return `Oklahoma City Council, ${seat}`;
  }
  return null;
}

/**
 * Parses the Oklahoma City Council page HTML into sitting Mayor and Ward Councilmember rows.
 * Returns null if fewer than `expectedMin` valid officials are found or if a seat is duplicated.
 */
export function parseOkcCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedMin = 6,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const bySeat = new Map<string, DirectoryRow>();
  const unread: string[] = [];

  for (const el of $('article').toArray()) {
    const card = $(el);
    const rawName = words(card.find('h2.list-item-title, h2, h3').first().text());
    if (rawName === '') continue;

    const cardText = words(
      card
        .children()
        .toArray()
        .map((child) => words($(child).text()))
        .join(' '),
    );
    const wardMatch = WARD_ROLE_PATTERN.exec(cardText);
    const isMayor = wardMatch === null && /\bMayor\b/iu.test(cardText);
    if (wardMatch === null && !isMayor) continue;

    const seatLabel = wardMatch?.[1] !== undefined ? `Ward ${wardMatch[1]}` : 'Mayor';
    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${seatLabel} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seatLabel} | ${rawName}`);
      continue;
    }

    if (isMayor) {
      if (bySeat.has('Mayor')) return null;
      bySeat.set(
        'Mayor',
        directoryRow({
          directory: OK_OKC_COUNCIL.key,
          unit: { state: 'OK', name: 'Oklahoma City', kind: 'city', county: null },
          officeTitle: 'Mayor',
          holder,
          termYears: 4,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `Oklahoma City | Mayor | ${rawName}`,
          readOn: source.readOn,
        }),
      );
      continue;
    }

    const wardNum = Number.parseInt(wardMatch?.[1] ?? '', 10);
    if (!Number.isInteger(wardNum) || wardNum < 1 || wardNum > OKC_WARD_COUNT) continue;
    const seat = `Ward ${String(wardNum)}`;
    if (bySeat.has(seat)) return null;
    bySeat.set(
      seat,
      directoryRow({
        directory: OK_OKC_COUNCIL.key,
        unit: { state: 'OK', name: 'Oklahoma City', kind: 'city', county: null },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat,
        holder,
        termYears: 4,
        selection: 'elected',
        bodyPage: source.sourceUrl,
        sourceUrl: source.sourceUrl,
        quote: `Oklahoma City Council | ${seat} | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (bySeat.size < expectedMin) return null;

  const rows = [...bySeat.entries()]
    .sort((a, b) => {
      if (a[0] === 'Mayor') return -1;
      if (b[0] === 'Mayor') return 1;
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    })
    .map(([, row]) => row);
  return { rows, unread: withoutContact(unread) };
}

/** Reads the City of Oklahoma City Council page through the fetcher. */
export async function readOkcCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OK_OKC_COUNCIL.key;
  const file = await fetchBody(ctx, OK_OKC_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OK',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseOkcCouncilHtml(html, {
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
