// Somerset County, New Jersey Board of Elections sitting Democratic and Republican County
// Committee rosters (N.J.S.A. 19:5-3; 21 municipalities, 267 voting districts, 2 seats per
// district = 534 seats per party), including dated empty/vacant seats.
//
// Zero personal data: both official HTML pages print residential street addresses in column 3.
// Live fetches use `transientStream: true` so the raw HTML is never cached to disk or bucket, and
// the parser reads strictly column 0 (District) and column 1 (Name) from each municipal table,
// discarding column 2+ (Address) completely before building any row or quote.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { cleanPartyHolder, partyPersonId, validIsoDay } from './clarity-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = [
  'nj-somerset-board-democratic-committee',
  'nj-somerset-board-republican-committee',
] as const;

export const SOMERSET_DEM_URL = 'https://www.somersetcountyvotes.com/Dcom.html';
export const SOMERSET_REP_URL = 'https://www.somersetcountyvotes.com/Rcom.html';

const SEP = ' … ';
const MAX_HTML_BYTES = 500_000;
const EXPECTED_MUNICIPALITIES = 21;
const EXPECTED_DISTRICTS = 267;
const SEATS_PER_DISTRICT = 2;

const SOMERSET_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'asOf',
  'bodyPage',
] as const;

export const NJ_SOMERSET_BOARD_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'Somerset County Democratic County Committee — Board of Elections',
  publisher: 'Somerset County Board of Elections',
  url: SOMERSET_DEM_URL,
  hosts: ['www.somersetcountyvotes.com'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...SOMERSET_FIELDS],
  notes:
    'Live Somerset County Board of Elections Democratic County Committee page (21 municipalities, 267 districts, 534 seats including appointed members and dated vacant seats). Streams transiently without caching raw HTML and reads only town caption, district number, and member name, discarding the Address column completely.',
};

export const NJ_SOMERSET_BOARD_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NJ',
  name: 'Somerset County Republican County Committee — Board of Elections',
  publisher: 'Somerset County Board of Elections',
  url: SOMERSET_REP_URL,
  hosts: ['www.somersetcountyvotes.com'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...SOMERSET_FIELDS],
  notes:
    'Live Somerset County Board of Elections Republican County Committee page (21 municipalities, 267 districts, 534 seats including appointed members and dated vacant seats). Streams transiently without caching raw HTML and reads only town caption, district number, and member name, discarding the Address column completely.',
};

export const NJ_SOMERSET_BOARD_SOURCES: readonly DirectorySource[] = [
  NJ_SOMERSET_BOARD_DEMOCRATIC_COMMITTEE,
  NJ_SOMERSET_BOARD_REPUBLICAN_COMMITTEE,
] as const;

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

const VACANT_LABEL_RE = /^(?:vacan\w*|open|unfilled|none|tbd)$/iu;

function parseUpdatedLine(text: string): { readonly iso: string; readonly raw: string } | null {
  const m =
    /Last\s+updated:\s*(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})/iu.exec(
      text,
    );
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = MONTHS[m[2].toLowerCase()];
  if (!month) return null;
  const day = m[1].padStart(2, '0');
  const iso = `${m[3]}-${month}-${day}`;
  if (!validIsoDay(iso)) return null;
  return { iso, raw: `${m[1]} ${m[2]} ${m[3]}` };
}

export type SomersetSeatSummary = {
  readonly asOf: string;
  readonly updatedRaw: string;
  readonly municipalities: number;
  readonly districts: number;
  readonly totalSeats: number;
  readonly filledSeats: number;
  readonly vacantSeats: number;
  /** Districts where both county committee seats are vacant on `asOf`. */
  readonly fullyVacantDistricts: readonly string[];
};

export type SomersetParseResult = {
  readonly read: DirectoryRead;
  readonly summary: SomersetSeatSummary | null;
};

/**
 * Pure: parses Somerset County Board of Elections `Dcom.html` or `Rcom.html` into filled member
 * rows (`holder !== null`) and dated vacant seat rows (`holder === null`). Reads strictly the
 * table caption (municipality), cell 0 (district), and cell 1 (member name); never touches cell 2+
 * (residential address).
 */
export function parseSomersetBoardHtmlDetailed(
  html: string,
  party: 'democratic' | 'republican',
  readOn: string,
): SomersetParseResult {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const url = party === 'democratic' ? SOMERSET_DEM_URL : SOMERSET_REP_URL;
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const invalid: SomersetParseResult = {
    read: { kind: 'format', directory: key, url },
    summary: null,
  };
  if (!validIsoDay(readOn)) return invalid;

  const $ = load(html);
  const title = words($('title').text());
  if (title !== `Somerset County Votes: ${partyLabel} County Committee`) return invalid;

  // Read the "Last updated:" date from outside tables so table address text is never inspected.
  const bodyWithoutTables = $('body').clone();
  bodyWithoutTables.find('table').remove();
  const updated = parseUpdatedLine(words(bodyWithoutTables.text()));
  if (updated === null || updated.iso > readOn) return invalid;

  type ParsedSeat =
    | {
        readonly kind: 'filled';
        readonly town: string;
        readonly district: number;
        readonly seat: string;
        readonly holder: HolderName;
      }
    | {
        readonly kind: 'vacant';
        readonly town: string;
        readonly district: number;
        readonly seat: string;
      };

  const seats: ParsedSeat[] = [];
  const towns = new Set<string>();
  const districtTotals = new Map<string, { filled: number; vacant: number }>();
  let unread = 0;

  for (const table of $('table').toArray()) {
    const caption = words($(table).children('caption').first().text());
    if (!caption) continue;
    // County chairs are covered by the statewide county-chair readers; read only municipal district
    // tables here to avoid creating a second source on the county chair office.
    if (/Somerset\s+County\s+Chair/iu.test(caption)) continue;

    for (const tr of $(table).find('tr').toArray()) {
      const cells = $(tr).children('td, th').toArray();
      if (cells.length === 0) continue;
      // Strictly read ONLY column 0 (District) and column 1 (Name). Never read column 2+ (Address).
      const col0 = words($(cells[0]).text());
      const col1 = cells.length >= 2 ? words($(cells[1]).text()) : '';
      if (col0 === 'District') continue;
      if (col0 === '' && col1 === '') continue;
      if (!/^\d{1,3}$/u.test(col0)) {
        unread += 1;
        continue;
      }
      const district = Number(col0);
      const seat = `${caption} District ${String(district)}`;
      towns.add(caption);
      const distStats = districtTotals.get(seat) ?? { filled: 0, vacant: 0 };

      if (col1 === '' || VACANT_LABEL_RE.test(col1)) {
        seats.push({ kind: 'vacant', town: caption, district, seat });
        distStats.vacant += 1;
        districtTotals.set(seat, distStats);
        continue;
      }

      const holder = cleanPartyHolder(col1);
      if (holder === null) {
        unread += 1;
        continue;
      }
      seats.push({ kind: 'filled', town: caption, district, seat, holder });
      distStats.filled += 1;
      districtTotals.set(seat, distStats);
    }
  }

  if (
    towns.size !== EXPECTED_MUNICIPALITIES ||
    districtTotals.size !== EXPECTED_DISTRICTS ||
    seats.length !== EXPECTED_DISTRICTS * SEATS_PER_DISTRICT
  ) {
    return invalid;
  }

  // Withhold any person appearing in more than one seat of the same party roster.
  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  for (const s of seats) {
    if (s.kind !== 'filled') continue;
    const pid = partyPersonId(s.holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  let filledCount = 0;
  let vacantCount = 0;

  for (const s of seats) {
    if (s.kind === 'filled') {
      if (duplicatePeople.has(partyPersonId(s.holder))) {
        unread += 1;
        continue;
      }
      const row = directoryRow({
        directory: key,
        unit: {
          state: 'NJ',
          kind: null,
          name: `Somerset County ${partyLabel} Party`,
          county: 'Somerset County',
        },
        officeTitle: 'County Committee Member',
        bodyName: `Somerset County ${partyLabel} County Committee`,
        seat: s.seat,
        holder: s.holder,
        party,
        bodyPage: url,
        sourceUrl: url,
        quote: [
          'Somerset County Board of Elections',
          `${partyLabel} County Committee`,
          s.town,
          `District ${String(s.district)}`,
          s.holder.full,
          `Last updated: ${updated.raw}`,
        ].join(SEP),
        readOn,
        asOf: updated.iso,
      });
      if (!rowCarriesContact(row)) {
        candidates.push(row);
        filledCount += 1;
      }
    } else {
      const row = directoryRow({
        directory: key,
        unit: {
          state: 'NJ',
          kind: null,
          name: `Somerset County ${partyLabel} Party`,
          county: 'Somerset County',
        },
        officeTitle: 'County Committee Member',
        bodyName: `Somerset County ${partyLabel} County Committee`,
        seat: s.seat,
        holder: null,
        party,
        bodyPage: url,
        sourceUrl: url,
        quote: [
          'Somerset County Board of Elections',
          `${partyLabel} County Committee`,
          s.town,
          `District ${String(s.district)}`,
          'Vacant',
          `Last updated: ${updated.raw}`,
        ].join(SEP),
        readOn,
        asOf: updated.iso,
      });
      if (!rowCarriesContact(row)) {
        candidates.push(row);
        vacantCount += 1;
      }
    }
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (filledCount === 0) return invalid;

  const fullyVacantDistricts = [...districtTotals.entries()]
    .filter(([, counts]) => counts.filled === 0 && counts.vacant === SEATS_PER_DISTRICT)
    .map(([seat]) => seat)
    .sort();

  return {
    read: {
      kind: 'ok',
      directory: key,
      rows,
      counts: countsOf(rows, 1, droppedContact, unread),
      refused: [],
      failed: [],
      unreadLines: [],
    },
    summary: {
      asOf: updated.iso,
      updatedRaw: updated.raw,
      municipalities: towns.size,
      districts: districtTotals.size,
      totalSeats: seats.length,
      filledSeats: filledCount,
      vacantSeats: vacantCount,
      fullyVacantDistricts,
    },
  };
}

export function parseSomersetBoardHtml(
  html: string,
  party: 'democratic' | 'republican',
  readOn: string,
): DirectoryRead {
  return parseSomersetBoardHtmlDetailed(html, party, readOn).read;
}

async function readSomersetBoard(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const url = party === 'democratic' ? SOMERSET_DEM_URL : SOMERSET_REP_URL;
  const parts: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'NJ',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
    },
    async (stream) => {
      for await (const part of stream) {
        if (!(part instanceof Uint8Array)) return 'abort';
        parts.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(key, failureOf(url, result));
  if (result.status !== 200 || result.aborted || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory: key, url };
  }
  const html = Buffer.concat(parts).toString('utf8');
  return parseSomersetBoardHtml(html, party, ctx.today);
}

export const readNjSomersetBoardDemocraticCommittee = (ctx: RunContext) =>
  readSomersetBoard(ctx, 'democratic');

export const readNjSomersetBoardRepublicanCommittee = (ctx: RunContext) =>
  readSomersetBoard(ctx, 'republican');
