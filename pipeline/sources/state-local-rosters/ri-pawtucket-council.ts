// Pawtucket, Rhode Island sitting elected City Councilors from the City of Pawtucket's official
// City Council page (`https://pawtucketri.gov/city-council/`). Under the Pawtucket City Charter,
// voters elect 9 City Councilors (3 At-Large and 6 single-member Districts) to two-year terms.
//
// Reads only each Elementor image-box card title (`h3.elementor-image-box-title`) and district
// description (`p.elementor-image-box-description`); the accordion toggle blocks containing home
// addresses, personal phone numbers, and email addresses are never read or retained.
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

export const SOURCE_IDS = ['ri-pawtucket-council'] as const;

export const RI_PAWTUCKET_COUNCIL_URL = 'https://pawtucketri.gov/city-council/';
export const RI_PAWTUCKET_SEAT_COUNT = 9;

export const RI_PAWTUCKET_COUNCIL: DirectorySource = {
  key: 'ri-pawtucket-council',
  state: 'RI',
  name: 'City of Pawtucket City Council Directory',
  publisher: 'City of Pawtucket, Rhode Island',
  url: RI_PAWTUCKET_COUNCIL_URL,
  hosts: ['pawtucketri.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ri.gov/policies/copyright/',
    sentence:
      'Pawtucket links to the State of Rhode Island policies stating that compiled public information may be distributed or copied; zero personal contact data is read.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Pawtucket, RI City Council roster listing all 9 sitting elected City Councilors (3 At-Large and Districts 1-6). Completely ignores address, phone, and email toggle blocks.',
};

const MAX_BYTES = 1_500_000;
const DISTRICT_RE = /^(?:(Council\s+(?:Vice\s+)?President)\s*\()?\s*District\s+([1-6])\s*\)?$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|pawtucket)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Pawtucket, RI City Council HTML into `DirectoryRow` entries for the 3 At-Large seats
 * and Districts 1-6, never reading any toggle accordion contact fields.
 */
export function parseRiPawtucketCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = RI_PAWTUCKET_SEAT_COUNT - 1,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.elementor-image-box-content').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenDistricts = new Set<string>();
  const seenAtLarge = new Set<string>();

  for (const card of cards) {
    const rawName = words($(card).find('.elementor-image-box-title').first().text());
    if (rawName === '') continue;

    const desc = words($(card).find('.elementor-image-box-description').first().text());
    let seat: string;
    let role: string | null = null;
    if (desc === '' || /^At[- ]Large$/iu.test(desc)) {
      seat = 'At-Large';
    } else {
      const m = DISTRICT_RE.exec(desc);
      if (m?.[2] === undefined) continue;
      if (m[1] !== undefined) role = words(m[1]);
      seat = `District ${m[2]}`;
    }

    if (BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    if (seat === 'At-Large') {
      const key = holder.full.toLowerCase();
      if (seenAtLarge.has(key)) continue;
      seenAtLarge.add(key);
    } else {
      if (seenDistricts.has(seat)) return null;
      seenDistricts.add(seat);
    }

    const quote = role !== null ? `${holder.full} | ${seat} | ${role}` : `${holder.full} | ${seat}`;
    rows.push(
      directoryRow({
        directory: RI_PAWTUCKET_COUNCIL.key,
        unit: { state: 'RI', name: 'Pawtucket', kind: 'city', county: 'Providence County' },
        officeTitle: 'City Councilor',
        bodyName: 'City Council',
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

  if (rows.length < minExpected) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the City of Pawtucket City Council directory. */
export async function readRiPawtucketCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = RI_PAWTUCKET_COUNCIL.key;
  const file = await fetchBody(ctx, RI_PAWTUCKET_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'RI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseRiPawtucketCouncilHtml(html, {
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
