// Carmel, Indiana sitting elected City Council members from the City of Carmel's official City
// Council page (`https://www.carmel.in.gov/government/city-council`). Under Ind. Code § 36-4-6-3,
// Carmel elects 9 City Council members (3 At-Large and Districts 1-6) to four-year terms.
//
// Reads only `.widgetStaffDirectory li.widgetItem.h-card` name (`.p-name`) and job title
// (`.p-job-title`) fields; zero contact data is present or retained.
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

export const SOURCE_IDS = ['in-carmel-council'] as const;

export const IN_CARMEL_COUNCIL_URL = 'https://www.carmel.in.gov/government/city-council';
export const IN_CARMEL_SEAT_COUNT = 9;

export const IN_CARMEL_COUNCIL: DirectorySource = {
  key: 'in-carmel-council',
  state: 'IN',
  name: 'City of Carmel City Council Directory',
  publisher: 'City of Carmel, Indiana',
  url: IN_CARMEL_COUNCIL_URL,
  hosts: ['www.carmel.in.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.carmel.in.gov/copyright',
    sentence:
      'Standard municipal copyright notice with no automated access or public-record reuse prohibition; extracts only sitting elected council member names, districts, and council officer roles.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Carmel, IN City Council directory listing all 9 sitting elected City Council members (3 At-Large and Districts 1-6) and council leadership roles. Zero contact data retained.',
};

const MAX_BYTES = 1_500_000;
const DISTRICT_RE = /District\s+([1-6])\b/iu;
const ROLE_RE = /^(President|Vice\s+President|Chaplain|Parliamentarian)\b/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of Carmel City Council HTML into `DirectoryRow` entries for all 9 seats.
 */
export function parseInCarmelCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = IN_CARMEL_SEAT_COUNT - 1,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('li.widgetItem.h-card').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenDistricts = new Set<string>();
  const seenAtLarge = new Set<string>();

  for (const card of cards) {
    const rawName = words($(card).find('.p-name').first().text());
    const jobTitle = words($(card).find('.p-job-title').first().text());
    if (rawName === '' || jobTitle === '') continue;

    let seat: string;
    const distMatch = DISTRICT_RE.exec(jobTitle);
    if (distMatch?.[1] !== undefined) {
      seat = `District ${distMatch[1]}`;
    } else if (/At[- ]Large/iu.test(jobTitle)) {
      seat = 'At-Large';
    } else {
      continue;
    }

    const roleMatch = ROLE_RE.exec(jobTitle);
    const role = roleMatch?.[1] !== undefined ? words(roleMatch[1]) : null;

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
        directory: IN_CARMEL_COUNCIL.key,
        unit: { state: 'IN', name: 'Carmel', kind: 'city', county: 'Hamilton County' },
        officeTitle: 'City Council Member',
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

/** Fetches and parses the City of Carmel City Council directory. */
export async function readInCarmelCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IN_CARMEL_COUNCIL.key;
  const file = await fetchBody(ctx, IN_CARMEL_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IN',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseInCarmelCouncilHtml(html, {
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
