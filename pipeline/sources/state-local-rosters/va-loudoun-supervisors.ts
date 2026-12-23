// Loudoun County, Virginia sitting elected Board of Supervisors (Chair At-Large and 8 election
// districts) from the official Loudoun County website
// (`https://www.loudoun.gov/86/Board-of-Supervisors`).
//
// Under Va. Code § 15.2-1400 and the Loudoun County structure, Loudoun County elects nine
// supervisors: a Chair elected at large and eight district supervisors (Algonkian, Ashburn,
// Broad Run, Catoctin, Dulles, Leesburg, Little River, and Sterling Districts). Reads only each
// supervisor's name, district or at-large seat label, and Chair / Vice Chair role; zero contact
// data is parsed or retained, and every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['va-loudoun-supervisors'] as const;

export const VA_LOUDOUN_SUPERVISORS_URL = 'https://www.loudoun.gov/86/Board-of-Supervisors';
export const VA_LOUDOUN_MIN_SEATS = 7;

export const VA_LOUDOUN_SUPERVISORS: DirectorySource = {
  key: 'va-loudoun-supervisors',
  state: 'VA',
  name: 'Loudoun County Board of Supervisors Roster',
  publisher: 'Loudoun County, Virginia',
  url: VA_LOUDOUN_SUPERVISORS_URL,
  hosts: ['www.loudoun.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.loudoun.gov/904/Privacy-Practices-Security-Policy',
    sentence:
      'Official Loudoun County government roster of sitting elected Board of Supervisors members; the county privacy policy governs website visitor logs and places no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official single-page roster of all 9 sitting elected Loudoun County Board of Supervisors members (Chair At-Large and 8 named election districts). Contains no personal contact data.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const LOUDOUN_DISTRICTS: readonly string[] = [
  'Algonkian District',
  'Ashburn District',
  'Broad Run District',
  'Catoctin District',
  'Dulles District',
  'Leesburg District',
  'Little River District',
  'Sterling District',
];

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|supervisor|district|chair|board)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Loudoun County Board of Supervisors HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minSeats` supervisors parse cleanly.
 */
export function parseVaLoudounSupervisorsHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minSeats: number | null = VA_LOUDOUN_MIN_SEATS,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const blocks = $('.fr-view p').toArray();
  if (blocks.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const p of blocks) {
    const $p = $(p).clone();
    $p.find('br').replaceWith(' | ');
    const fullText = words($p.text());
    if (fullText === '') continue;

    let seat: string | null = null;
    let role: string | null = null;
    if (/\bChair\s+At[-\s]?Large\b/iu.test(fullText)) {
      seat = 'At Large';
      role = 'Chair';
    } else {
      const matchedDistrict = LOUDOUN_DISTRICTS.find((d) =>
        fullText.toLowerCase().includes(d.toLowerCase()),
      );
      if (matchedDistrict !== undefined) {
        seat = matchedDistrict;
        if (/\bVice\s+Chair\b/iu.test(fullText)) role = 'Vice Chair';
      }
    }
    if (seat === null) continue;

    // Extract member name from the first anchor inside the paragraph (or first pipe-delimited line).
    const anchorName = words($(p).find('a').first().text());
    const fallbackName = words(fullText.split('|')[0] ?? '');
    const rawName = (anchorName !== '' ? anchorName : fallbackName)
      .replace(/\b(?:Vice\s+Chair|Chair\s+At[-\s]?Large)\b/giu, '')
      .trim();

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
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

    const dedupKey = seat.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: VA_LOUDOUN_SUPERVISORS.key,
        unit: { state: 'VA', name: 'Loudoun County', kind: 'county', county: null },
        officeTitle: 'Board of Supervisors',
        bodyName: 'Board of Supervisors',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `Loudoun County Board of Supervisors | ${seat} | ${holder.full}${role ? ` (${role})` : ''}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minSeats !== null && rawRows.length < minSeats) return null;

  rawRows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the Loudoun County Board of Supervisors roster. */
export async function readVaLoudounSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VA_LOUDOUN_SUPERVISORS.key;
  const page = await fetchBody(ctx, VA_LOUDOUN_SUPERVISORS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'VA',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseVaLoudounSupervisorsHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
