// San Antonio sitting elected Mayor and City Council Members from the City of San Antonio's
// official Mayor & City Council directory (`www.sa.gov/Directory/Departments/Mayor-Council`).
// Under the San Antonio City Charter, voters elect the Mayor at large and 10 Council Members
// from single-member Districts 1 through 10.
//
// Reads only the canonical Mayor and District 1-10 Biography navigation links; staff directories,
// council aides, street addresses, phones, and email addresses are never parsed or retained.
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

export const SOURCE_IDS = ['tx-san-antonio-council'] as const;

export const TX_SAN_ANTONIO_COUNCIL_URL = 'https://www.sa.gov/Directory/Departments/Mayor-Council';
export const TX_SAN_ANTONIO_SEAT_COUNT = 11;

export const TX_SAN_ANTONIO_COUNCIL: DirectorySource = {
  key: 'tx-san-antonio-council',
  state: 'TX',
  name: 'City of San Antonio Mayor & City Council Directory',
  publisher: 'City of San Antonio',
  url: TX_SAN_ANTONIO_COUNCIL_URL,
  hosts: ['www.sa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sa.gov/Disclaimer',
    sentence:
      'The City of San Antonio Privacy Policy & Disclaimer contains standard liability disclaimers with no restriction on reading or reusing published elected official rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official City of San Antonio Mayor & City Council directory listing the sitting Mayor and all 10 single-member Council Districts (Districts 1-10). Staff directory and contact pages are never read.',
};

const MAX_BYTES = 1_000_000;
const MAYOR_BIO_RE = /\/Directory\/Departments\/Mayor-Council\/Mayor\/Biography\/?$/iu;
const DISTRICT_BIO_RE =
  /\/Directory\/Departments\/Mayor-Council\/City-Council\/D([1-9]|10)\/Biography\/?$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|mayor|council|district|biography|staff|san\s+antonio)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a San Antonio Mayor or City Council row to its exact canonical TX municipal template title. */
export function txSanAntonioCouncilTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  if (unitName !== 'San Antonio' && unitName !== 'San Antonio city') return null;
  if (role === 'Mayor' && seat === null) return 'Mayor of San Antonio';
  if (role === 'City Council Member' && seat !== null && /^District\s+([1-9]|10)$/u.test(seat)) {
    return `San Antonio City Council Member, ${seat}`;
  }
  return null;
}

/**
 * Parses the City of San Antonio Mayor & City Council HTML page into `DirectoryRow` entries
 * for the Mayor and Districts 1-10. Returns null if seats are missing or duplicated.
 */
export function parseSanAntonioCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = TX_SAN_ANTONIO_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seenSlots = new Map<string, string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const rawName = words($(el).text());
    if (href === '' || rawName === '') continue;

    let slotKey: string;
    let officeTitle: 'Mayor' | 'City Council Member';
    let bodyName: string | null;
    let seat: string | null;

    if (MAYOR_BIO_RE.test(href)) {
      slotKey = 'mayor';
      officeTitle = 'Mayor';
      bodyName = null;
      seat = null;
    } else {
      const distMatch = DISTRICT_BIO_RE.exec(href);
      if (distMatch?.[1] === undefined) continue;
      slotKey = `district:${distMatch[1]}`;
      officeTitle = 'City Council Member';
      bodyName = 'City Council';
      seat = `District ${distMatch[1]}`;
    }

    // Identical nav links may repeat in mobile and desktop menus; fail only on conflicting names.
    const existing = seenSlots.get(slotKey);
    if (existing !== undefined) {
      if (existing.toLowerCase() !== rawName.toLowerCase()) return null;
      continue;
    }
    seenSlots.set(slotKey, rawName);

    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat ?? 'Mayor'} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat ?? 'Mayor'} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: TX_SAN_ANTONIO_COUNCIL.key,
        unit: { state: 'TX', name: 'San Antonio', kind: 'city', county: null },
        officeTitle,
        bodyName,
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${seat ?? 'Mayor'} | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (seenSlots.size === 0) return null;
  if (expectedCount !== null && seenSlots.size !== expectedCount) return null;

  rows.sort((a, b) => {
    if (a.officeTitle === 'Mayor' && b.officeTitle !== 'Mayor') return -1;
    if (b.officeTitle === 'Mayor' && a.officeTitle !== 'Mayor') return 1;
    const na = Number((a.seat ?? '').replace(/\D+/gu, '')) || 0;
    const nb = Number((b.seat ?? '').replace(/\D+/gu, '')) || 0;
    return na - nb;
  });
  return { rows, unread };
}

/** Reads the City of San Antonio Mayor & City Council directory through the fetcher. */
export async function readSanAntonioCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_SAN_ANTONIO_COUNCIL.key;
  const file = await fetchBody(ctx, TX_SAN_ANTONIO_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'TX',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseSanAntonioCouncilHtml(html, {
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
