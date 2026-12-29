// Fairfax County, Virginia sitting elected Board of Supervisors members from Fairfax County's
// official Board Members and Districts page
// (`https://www.fairfaxcounty.gov/boardofsupervisors/members-and-districts`).
//
// Fairfax County elects 10 members to its Board of Supervisors: a Chairman elected at-large
// countywide and 9 magisterial district Supervisors (Braddock, Dranesville, Franconia, Hunter
// Mill, Mason, Mount Vernon, Providence, Springfield, and Sully). Reads only the `<h2>` member
// headings; zero contact data is parsed or retained.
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
  isExplicitVacancyText,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['va-fairfax-supervisors'] as const;

export const VA_FAIRFAX_SUPERVISORS_URL =
  'https://www.fairfaxcounty.gov/boardofsupervisors/members-and-districts';
export const VA_FAIRFAX_SEAT_COUNT = 10;

export const VA_FAIRFAX_SUPERVISORS: DirectorySource = {
  key: 'va-fairfax-supervisors',
  state: 'VA',
  name: 'Fairfax County Board of Supervisors Members and Districts Directory',
  publisher: 'Fairfax County, Virginia',
  url: VA_FAIRFAX_SUPERVISORS_URL,
  hosts: ['www.fairfaxcounty.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.fairfaxcounty.gov/topics/copyright-privacy',
    sentence:
      'Fairfax County Web Disclaimer and Privacy Policy states visitor privacy practices under Virginia law with no restriction on automated reading or reuse of published board rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Fairfax County Board of Supervisors directory covering all 10 sitting elected members (Chairman At-Large and 9 magisterial district Supervisors); carries zero personal contact data.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const FAIRFAX_DISTRICTS = new Set([
  'Braddock District',
  'Dranesville District',
  'Franconia District',
  'Hunter Mill District',
  'Mason District',
  'Mount Vernon District',
  'Providence District',
  'Springfield District',
  'Sully District',
]);

const CHAIRMAN_RE = /^(.+?),\s*Chairman$/iu;
const VICE_CHAIR_DISTRICT_RE = /^(.+?),\s*(Vice[-\s]?Chairman),\s*([A-Za-z ]+District)$/iu;
const DISTRICT_RE = /^(.+?),\s*([A-Za-z ]+District)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|board|supervisor|chairman)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Fairfax County Board of Supervisors Members and Districts HTML into `DirectoryRow`
 * entries for the Chairman At-Large and all 9 magisterial district Supervisors.
 */
export function parseFairfaxSupervisorsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = VA_FAIRFAX_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('h2').toArray()) {
    const heading = words($(el).text());
    if (heading === '') continue;

    let rawName: string;
    let seat: string;
    let role: string | null = null;

    const chairMatch = CHAIRMAN_RE.exec(heading);
    const viceMatch = VICE_CHAIR_DISTRICT_RE.exec(heading);
    const distMatch = DISTRICT_RE.exec(heading);

    if (chairMatch !== null) {
      rawName = words(chairMatch[1] ?? '');
      seat = 'At-Large';
      role = 'Chairman';
    } else if (viceMatch !== null) {
      rawName = words(viceMatch[1] ?? '');
      role = words(viceMatch[2] ?? '');
      seat = words(viceMatch[3] ?? '');
      if (!FAIRFAX_DISTRICTS.has(seat)) continue;
    } else if (distMatch !== null) {
      rawName = words(distMatch[1] ?? '');
      seat = words(distMatch[2] ?? '');
      if (!FAIRFAX_DISTRICTS.has(seat)) continue;
    } else {
      continue;
    }

    const seatKey = seat.toLowerCase();
    if (seenSeats.has(seatKey)) return null;
    seenSeats.add(seatKey);

    if (isExplicitVacancyText(rawName)) {
      rows.push(
        directoryRow({
          directory: VA_FAIRFAX_SUPERVISORS.key,
          unit: { state: 'VA', name: 'Fairfax County', kind: 'county', county: null },
          officeTitle: 'Board of Supervisors',
          bodyName: 'Board of Supervisors',
          seat,
          holder: null,
          vacant: true,
          role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: heading,
          readOn: source.readOn,
        }),
      );
      continue;
    }
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat} | ${heading}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${heading}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: VA_FAIRFAX_SUPERVISORS.key,
        unit: { state: 'VA', name: 'Fairfax County', kind: 'county', county: null },
        officeTitle: 'Board of Supervisors',
        bodyName: 'Board of Supervisors',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: heading,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && rows.length !== expectedCount) return null;
  rows.sort((a, b) => byteOrder((a.seat ?? '').toLowerCase(), (b.seat ?? '').toLowerCase()));
  return { rows, unread };
}

/** Reads the Fairfax County Board of Supervisors directory through the fetcher. */
export async function readFairfaxSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VA_FAIRFAX_SUPERVISORS.key;
  const file = await fetchBody(ctx, VA_FAIRFAX_SUPERVISORS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'VA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFairfaxSupervisorsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
