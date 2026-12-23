// Cleveland sitting elected City Council Members from Cleveland City Council's official Council
// Members directory (`www.clevelandcitycouncil.gov/council/council-members`). Under the Cleveland
// City Charter, voters elect ward council members from single-member wards to four-year terms.
//
// Reads only each `.person-block` card's `<h2>` ward heading and `<p>` member name; no contact
// fields exist on the directory cards.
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

export const SOURCE_IDS = ['oh-cleveland-council-members'] as const;

export const OH_CLEVELAND_COUNCIL_URL =
  'https://www.clevelandcitycouncil.gov/council/council-members';
export const OH_CLEVELAND_WARD_COUNT = 15;

export const OH_CLEVELAND_COUNCIL: DirectorySource = {
  key: 'oh-cleveland-council-members',
  state: 'OH',
  name: 'Cleveland City Council Members Directory',
  publisher: 'Cleveland City Council',
  url: OH_CLEVELAND_COUNCIL_URL,
  hosts: ['www.clevelandcitycouncil.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.clevelandcitycouncil.gov/privacy-security-policy',
    sentence:
      'Cleveland City Council Privacy & Security Policy notes Ohio public records law with no restriction on reading or reusing published council member rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Cleveland City Council directory listing all 15 sitting elected Ward Council Members (Wards 1-15). Zero contact fields exist on the directory cards.',
};

const MAX_BYTES = 1_000_000;
const WARD_RE = /^Ward\s+([1-9]|1\d)$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|ward|cleveland)\b/iu;

const IsoDateSchema = z.iso.date();

/**
 * Parses the Cleveland City Council Members HTML page into `DirectoryRow` entries for Wards 1-15.
 * Returns null if `.person-block` cards are missing, duplicated, or do not match `expectedCount`.
 */
export function parseClevelandCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = OH_CLEVELAND_WARD_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.person-block').toArray();
  if (cards.length === 0) return null;

  const seenWards = new Set<number>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawWard = words(card.find('h2').first().text());
    const rawName = words(card.find('p').first().text());
    const wardMatch = WARD_RE.exec(rawWard);
    if (wardMatch?.[1] === undefined) {
      unread.push(`${rawWard} | ${rawName}`);
      continue;
    }

    const wardNum = Number(wardMatch[1]);
    if (seenWards.has(wardNum)) return null;
    seenWards.add(wardNum);

    const seat = `Ward ${String(wardNum)}`;
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: OH_CLEVELAND_COUNCIL.key,
        unit: { state: 'OH', name: 'Cleveland', kind: 'city', county: null },
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${seat} | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (seenWards.size === 0) return null;
  if (expectedCount !== null && seenWards.size !== expectedCount) return null;

  rows.sort((a, b) => {
    const na = Number((a.seat ?? '').replace(/\D+/gu, '')) || 0;
    const nb = Number((b.seat ?? '').replace(/\D+/gu, '')) || 0;
    return na - nb;
  });
  return { rows, unread };
}

/** Reads the Cleveland City Council Members directory through the fetcher. */
export async function readClevelandCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OH_CLEVELAND_COUNCIL.key;
  const file = await fetchBody(ctx, OH_CLEVELAND_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OH',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseClevelandCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
