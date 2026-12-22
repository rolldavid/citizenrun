// City of Milwaukee sitting elected Common Council members (15 Aldermanic Districts) from the
// official City of Milwaukee Common Council page (`city.milwaukee.gov/commoncouncil`). Under
// the Milwaukee City Charter and Wis. Stat. § 62.09, fifteen alderpersons are elected from
// single-member districts for four-year terms.
//
// Reads only the district label, sitting alderperson's name, and leadership role (such as
// Council President); street addresses, phone numbers, and emails are never retained.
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

export const SOURCE_IDS = ['wi-milwaukee-council'] as const;

export const WI_MILWAUKEE_COUNCIL_URL = 'https://city.milwaukee.gov/commoncouncil';
export const MILWAUKEE_DISTRICT_COUNT = 15;

export const WI_MILWAUKEE_COUNCIL: DirectorySource = {
  key: 'wi-milwaukee-council',
  state: 'WI',
  name: 'City of Milwaukee Common Council',
  publisher: 'City of Milwaukee',
  url: WI_MILWAUKEE_COUNCIL_URL,
  hosts: ['city.milwaukee.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://city.milwaukee.gov/Information-and-Services/webpolicies/Privacy',
    sentence:
      'City of Milwaukee web privacy policies state no restriction on automated reading or reuse of public elected official listings.',
    readOn: '2026-12-22',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termYears',
    'selection',
    'bodyPage',
  ],
  notes:
    'Official City of Milwaukee Common Council directory covering all 15 Aldermanic Districts. Extracts only district number, sitting member name, and council leadership role; contact data is never retained.',
};

const MAX_BYTES = 1_000_000;

const DISTRICT_LINK_PATTERN = /^(\d{1,2})(?:st|nd|rd|th)\s+District\s*[-–—]\s*(.+)$/u;
const ROLE_SUFFIX_PATTERN = /,\s*(Common\s+Council\s+President|Council\s+President)$/iu;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|district|alderman|alderperson|council|member)\b/iu;

const IsoDateSchema = z.iso.date();

/**
 * Parses the City of Milwaukee Common Council HTML into sitting Alderman `DirectoryRow` entries.
 * Returns null if the expected district links are missing, malformed, or duplicated.
 */
export function parseMilwaukeeCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedMin = 10,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const byDistrict = new Map<number, DirectoryRow>();
  const unread: string[] = [];

  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href') ?? '';
    if (!/\/commoncouncil\/council-members\/.*district\d+$/iu.test(href)) continue;

    const text = words($(el).text());
    const match = DISTRICT_LINK_PATTERN.exec(text);
    if (match === null) continue;

    const districtNum = Number.parseInt(match[1] ?? '', 10);
    if (
      !Number.isInteger(districtNum) ||
      districtNum < 1 ||
      districtNum > MILWAUKEE_DISTRICT_COUNT
    ) {
      unread.push(text);
      continue;
    }
    if (byDistrict.has(districtNum)) continue;

    const rawRight = words(match[2] ?? '');
    const roleMatch = ROLE_SUFFIX_PATTERN.exec(rawRight);
    const role = roleMatch?.[1] !== undefined ? words(roleMatch[1]) : null;
    const rawName = roleMatch !== null ? words(rawRight.slice(0, roleMatch.index)) : rawRight;

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`District ${String(districtNum)} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`District ${String(districtNum)} | ${rawName}`);
      continue;
    }

    const seat = `District ${String(districtNum)}`;
    byDistrict.set(
      districtNum,
      directoryRow({
        directory: WI_MILWAUKEE_COUNCIL.key,
        unit: { state: 'WI', name: 'Milwaukee', kind: 'city', county: null },
        officeTitle: 'Common Council',
        bodyName: 'Common Council',
        seat,
        holder,
        role,
        termYears: 4,
        selection: 'elected',
        bodyPage: source.sourceUrl,
        sourceUrl: source.sourceUrl,
        quote: `Milwaukee Common Council | ${seat} | ${rawRight}`,
        readOn: source.readOn,
      }),
    );
  }

  if (byDistrict.size < expectedMin) return null;

  const rows = [...byDistrict.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
  return { rows, unread: withoutContact(unread) };
}

/** Reads the City of Milwaukee Common Council page through the fetcher. */
export async function readMilwaukeeCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WI_MILWAUKEE_COUNCIL.key;
  const file = await fetchBody(ctx, WI_MILWAUKEE_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMilwaukeeCouncilHtml(html, {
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
