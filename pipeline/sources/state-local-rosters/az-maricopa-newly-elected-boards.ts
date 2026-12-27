// Maricopa County, Arizona newly elected school district governing board members from the Office
// of Maricopa County School Superintendent (`https://schoolsup.org/newly-elected-gbm-2026`).
//
// Publishes ONLY the 121 members elected in November 2026 across 54 Maricopa County school
// districts (including 2 Career & Technical Education Districts: East Valley Institute of
// Technology and Western Maricopa Education Center). It is NOT a full board roster; sitting
// class-of-2024 members are unaffected, and class-of-2022 terms end on 2026-12-31. Under
// A.R.S. § 15-424(B), newly elected members take office on 2027-01-01, so every emitted row sets
// `termStart: '2027-01-01'` and never seats early before January 1, 2027.
//
// Because the county superintendent may replace or remove `/newly-elected-gbm-2026` at year-end,
// the reader saves each successful live read to a bucket snapshot and falls back to the verified
// 2026-12-26 seed when the live page is unavailable and no bucket snapshot exists yet.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  AZ_MARICOPA_NEWLY_ELECTED_2026_SEED,
  AZ_MARICOPA_SEED_CAPTURED_ON,
} from './az-maricopa-school-boards-seed.ts';
import type { MaricopaNewlyElectedDistrictSeed } from './az-maricopa-school-boards-seed.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['az-maricopa-newly-elected-boards'] as const;

export const AZ_MARICOPA_NEWLY_ELECTED_BOARDS_URL = 'https://schoolsup.org/newly-elected-gbm-2026';
export const AZ_MARICOPA_TERM_START = '2027-01-01';
export const AZ_MARICOPA_MIN_ROWS = 50;

export const AZ_MARICOPA_NEWLY_ELECTED_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AZ',
  name: 'Maricopa County School Superintendent — Newly Elected Governing Board Members 2026',
  publisher: 'Office of Maricopa County School Superintendent',
  url: AZ_MARICOPA_NEWLY_ELECTED_BOARDS_URL,
  hosts: ['schoolsup.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termStart', 'selection'],
  notes:
    'Public list of the 121 newly elected Maricopa County school district governing board members across 54 districts taking office on 2027-01-01 under A.R.S. § 15-424(B). Reads only district name, member name, and optional ward/district seat label; retains a pre-handover snapshot fallback if the county retires the page after year-end.',
};

const MAX_HTML_BYTES = 2_000_000;
const SNAPSHOT_KEY = 'state-local-rosters/az-maricopa-school-boards/last-good.json';
const IsoDateSchema = z.iso.date();

const SnapshotSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  rows: z.array(z.custom<DirectoryRow>((val) => typeof val === 'object' && val !== null)),
});

const CTED_SUBTITLE_RE = /^Career\s*&\s*Technical\s+Education\s+District\b/iu;
const DISTRICT_SUBTITLE_RE =
  /^(?:Elementary|High|Unified|Career\s*&\s*Technical\s+Education)\s+(?:School\s+)?District\s+No\.\s*\d+$/iu;
const HONORIFIC_RE = /^(?:(?:The\s+)?Hon(?:orable)?\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|superintendent)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Formats a Maricopa superintendent district heading and subtitle into a Census-matchable unit name. */
export function formatMaricopaDistrictName(heading: string, subtitle: string): string {
  const cleanHeading = words(heading);
  const cleanSubtitle = words(subtitle);
  if (CTED_SUBTITLE_RE.test(cleanSubtitle)) {
    return words(cleanHeading.replace(/\s*\([^)]*\)\s*/gu, ' '));
  }
  return cleanSubtitle === '' ? cleanHeading : words(`${cleanHeading} ${cleanSubtitle}`);
}

function buildRowsFromDistricts(
  districts: readonly MaricopaNewlyElectedDistrictSeed[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const entry of districts) {
    const unitName = formatMaricopaDistrictName(entry.district, entry.subtitle);
    if (unitName === '') continue;

    for (const member of entry.members) {
      const stripped = words(member.name.replace(HONORIFIC_RE, ''));
      if (stripped === '' || BLOCKED_NAME_RE.test(stripped)) {
        unread.push(`${unitName} | non_sitting`);
        continue;
      }
      const holder = holderName(stripped);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(stripped, holder)
      ) {
        unread.push(`${unitName} | invalid_name:${stripped}`);
        continue;
      }
      const seat = member.seat === null ? null : words(member.seat) || null;
      const dedupKey = `${unitName.toLowerCase()}|${(seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const quoteParts = [
        unitName,
        seat === null ? 'Governing Board' : `Governing Board (${seat})`,
        holder.full,
        `Elected November 2026, term starts ${AZ_MARICOPA_TERM_START}`,
      ];
      rows.push(
        directoryRow({
          directory: AZ_MARICOPA_NEWLY_ELECTED_BOARDS.key,
          unit: {
            state: 'AZ',
            name: unitName,
            kind: 'school_district',
            county: 'Maricopa',
          },
          officeTitle: 'Governing Board Member',
          bodyName: 'Governing Board',
          seat,
          holder,
          termStart: AZ_MARICOPA_TERM_START,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: quoteParts.join(' | '),
          readOn: source.readOn,
        }),
      );
    }
  }

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${(a.seat ?? '').toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${(b.seat ?? '').toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, unread };
}

/**
 * Parses the Office of Maricopa County School Superintendent newly elected 2026 governing board
 * members HTML page into `DirectoryRow` entries with `termStart: '2027-01-01'`.
 */
export function parseAzMaricopaSchoolBoardsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const districts: MaricopaNewlyElectedDistrictSeed[] = [];

  for (const el of $('h3').toArray()) {
    const heading = words($(el).text());
    if (heading === '' || /^Contact\s+Us$/iu.test(heading)) continue;
    const subtitle = words($(el).next('p').text());
    if (!DISTRICT_SUBTITLE_RE.test(subtitle)) continue;
    const ul = $(el).nextAll('ul').first();
    if (ul.length === 0) continue;

    const members: { readonly name: string; readonly seat: string | null }[] = [];
    for (const li of ul.find('li').toArray()) {
      const nameNode = $(li).find('.m-name');
      const seatNode = $(li).find('.m-seat');
      const rawName = words(nameNode.length > 0 ? nameNode.text() : $(li).text());
      const rawSeat = seatNode.length > 0 ? words(seatNode.text()) : '';
      if (rawName === '') continue;
      members.push({ name: rawName, seat: rawSeat === '' ? null : rawSeat });
    }
    if (members.length > 0) {
      districts.push({ district: heading, subtitle, members });
    }
  }

  if (districts.length === 0) return null;
  const built = buildRowsFromDistricts(districts, source);
  return built.rows.length > 0 ? built : null;
}

/** Builds the verified pre-handover seed rows for Maricopa County's 121 newly elected members. */
export function maricopaNewlyElected2026SeedRows(): readonly DirectoryRow[] {
  const built = buildRowsFromDistricts(AZ_MARICOPA_NEWLY_ELECTED_2026_SEED, {
    sourceUrl: AZ_MARICOPA_NEWLY_ELECTED_BOARDS_URL,
    readOn: AZ_MARICOPA_SEED_CAPTURED_ON,
  });
  return cleanRows(built.rows).rows;
}

async function loadLastGoodRows(
  ctx: RunContext,
  explicit?: readonly DirectoryRow[],
): Promise<readonly DirectoryRow[] | null> {
  if (explicit !== undefined && explicit.length > 0) return explicit;
  try {
    const saved = await ctx.bucket.getJson(SNAPSHOT_KEY, SnapshotSchema);
    return saved !== null && saved.rows.length > 0 ? saved.rows : null;
  } catch {
    return null;
  }
}

async function saveLastGoodRows(ctx: RunContext, rows: readonly DirectoryRow[]): Promise<void> {
  if (rows.length === 0) return;
  try {
    await ctx.bucket.putJson(
      SNAPSHOT_KEY,
      { version: 1, savedAt: ctx.now.toISOString(), rows: [...rows] },
      SnapshotSchema,
    );
  } catch {
    // Non-fatal: snapshot persistence should never fail an otherwise valid read.
  }
}

function preservedRead(
  directory: string,
  previousRows: readonly DirectoryRow[],
  failedUrl: string,
): DirectoryRead {
  const clean = cleanRows(previousRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 0, clean.droppedContact, 0),
    refused: [],
    failed: [failedUrl],
    unreadLines: [],
  };
}

/**
 * Fetches and parses Maricopa County's 121 newly elected school governing board members taking
 * office on 2027-01-01, preserving the last good bucket snapshot or verified 2026-12-26 seed
 * if the live page is retired or unavailable.
 */
export const AZ_MARICOPA_NEWLY_ELECTED_BOARDS_URL = AZ_MARICOPA_NEWLY_ELECTED_BOARDS_URL;
export async function readAzMaricopaNewlyElectedBoards(
  ctx: RunContext,
  options: { readonly previousRows?: readonly DirectoryRow[] } = {},
): Promise<DirectoryRead> {
  const directory = AZ_MARICOPA_NEWLY_ELECTED_BOARDS.key;
  const page = await fetchBody(ctx, AZ_MARICOPA_NEWLY_ELECTED_BOARDS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'AZ',
  });
  if (page.kind !== 'ok') {
    const previous =
      (await loadLastGoodRows(ctx, options.previousRows)) ?? maricopaNewlyElected2026SeedRows();
    return preservedRead(directory, previous, AZ_MARICOPA_NEWLY_ELECTED_BOARDS_URL);
  }

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseAzMaricopaSchoolBoardsHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < AZ_MARICOPA_MIN_ROWS) {
    const previous =
      (await loadLastGoodRows(ctx, options.previousRows)) ?? maricopaNewlyElected2026SeedRows();
    return preservedRead(directory, previous, page.finalUrl);
  }

  const cleaned = cleanRows(parsed.rows);
  if (cleaned.rows.length < AZ_MARICOPA_MIN_ROWS) {
    const previous =
      (await loadLastGoodRows(ctx, options.previousRows)) ?? maricopaNewlyElected2026SeedRows();
    return preservedRead(directory, previous, page.finalUrl);
  }

  await saveLastGoodRows(ctx, cleaned.rows);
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
