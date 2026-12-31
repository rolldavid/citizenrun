// The statewide default omits precinct contests. The official county
// selector exposes a complete Export to CSV, including Election Status.
// Keep this separate from the filing import. Neither response is cached.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse } from 'csv-parse/sync';
import { findExportTarget } from '../../collect/recipes/named/aspnet.ts';
import { WA_LIST_URL } from '../../filings/adapters/wa-sos/export.ts';
import { exportFields, formBody, readAspnetForm } from '../../lib/fetch/recipes/aspnet-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow } from './types.ts';

// Selected VoteWA option, county FIPS, published label. Exclude stand-ins
// and Clark County (served by direct rosters for both parties). Clallam is
// restricted to Republican PCOs because Clallam Democrats publish a direct
// sitting roster separately.
const counties = [
  ['17', '53033', 'King'],
  ['34', '53061', 'Snohomish'],
  ['37', '53073', 'Whatcom'],
  ['32', '53063', 'Spokane'],
  ['27', '53053', 'Pierce'],
  ['31', '53067', 'Thurston'],
  ['24', '53047', 'Okanogan'],
  ['03', '53005', 'Benton'],
  ['18', '53035', 'Kitsap'],
  ['39', '53077', 'Yakima'],
  ['29', '53057', 'Skagit'],
  ['11', '53021', 'Franklin'],
  ['21', '53041', 'Lewis'],
  ['04', '53007', 'Chelan'],
  ['05', '53009', 'Clallam'],
  ['13', '53025', 'Grant'],
  ['08', '53015', 'Cowlitz'],
  ['14', '53027', 'Grays Harbor'],
  ['38', '53075', 'Whitman'],
  ['36', '53071', 'Walla Walla'],
  ['19', '53037', 'Kittitas'],
  ['33', '53065', 'Stevens'],
  ['15', '53029', 'Island'],
  ['09', '53017', 'Douglas'],
  ['22', '53043', 'Lincoln'],
  ['23', '53045', 'Mason'],
  ['16', '53031', 'Jefferson'],
  ['25', '53049', 'Pacific'],
  ['01', '53001', 'Adams'],
  ['20', '53039', 'Klickitat'],
  ['26', '53051', 'Pend Oreille'],
  ['02', '53003', 'Asotin'],
  ['30', '53059', 'Skamania'],
  ['10', '53019', 'Ferry'],
  ['28', '53055', 'San Juan'],
  ['07', '53013', 'Columbia'],
  ['12', '53023', 'Garfield'],
  ['35', '53069', 'Wahkiakum'],
] as const;
const clallamParties: readonly ('democratic' | 'republican')[] = ['republican'];
const bothParties: readonly ('democratic' | 'republican')[] = ['democratic', 'republican'];
export const waElectedSources = counties.map(([id, fips, county]) => ({
  id,
  fips,
  county,
  parties: county === 'Clallam' ? clallamParties : bothParties,
  key: 'wa-' + county.toLowerCase().replaceAll(' ', '-') + '-elected-pcos',
  url: WA_LIST_URL + '?c=' + id + '&e=898',
}));
export type WaElectedSource = (typeof waElectedSources)[number];
const byDirectory = new Map(waElectedSources.map((s) => [s.key, s]));
export const waElectedSource = (key: string) => byDirectory.get(key);
const election = 'PRIMARY 2026 (08/04/2026) (Primary)';
const columns = [
  'District Type',
  'District',
  'Race',
  'Term Type',
  'Term Length',
  'Name',
  'Mailing Address',
  'Email',
  'Phone',
  'Filing Date',
  'Party Preference',
  'Status',
  'Election Status',
];
const title = 'Precinct Committee Officer - ';
// Preserve the literal party and office wording on the two county grids
// that use different ballot titles. Normalize long dashes and whitespace
// when comparing published race titles so typographic dashes or trailing
// spaces do not drop valid precinct winners.
function normalizeRaceTitle(raw: string): string {
  return words(raw.replace(/[–—‒―−\u2011]/gu, '-'));
}

function officeTitle(s: WaElectedSource, party: 'democratic' | 'republican') {
  const label = party === 'democratic' ? 'Democratic' : 'Republican';
  if (s.county === 'Lewis')
    return (party === 'democratic' ? 'Democrat' : label) + ' Precinct Committee Officer';
  if (s.county === 'Stevens') return 'Precinct Committee Officer-' + label;
  return title + label;
}

// Certified August 2026 primary winners serve a two-year statutory term
// from December 1, 2026 through November 30, 2028 (RCW 29A.80.051).
export const waElectedPeriod = (day: string) => day >= '2026-12-01' && day < '2028-12-01';
export function waElectedPost(s: WaElectedSource, html: string) {
  const $ = load(html);
  const option = (selector: string, id: string, label: string) => {
    const chosen = $(selector + ' option[selected]');
    return (
      $(selector).closest('form').is($('input[name="__VIEWSTATE"]').first().closest('form')) &&
      $(selector).length === 1 &&
      chosen.length === 1 &&
      chosen.attr('value') === id &&
      words(chosen.text()) === label
    );
  };
  if (!option('#ddlCounty', s.id, s.county) || !option('#ddlElection', '898', election))
    return null;
  const form = readAspnetForm(html, s.url),
    target = findExportTarget(html);
  return form && form.action === s.url && target?.endsWith('$ExportToCsvButton')
    ? formBody(exportFields(form, target, 'grid'))
    : null;
}

export function waElectedMember(
  s: WaElectedSource,
  party: 'democratic' | 'republican',
  seat: string,
  full: string,
  day: string,
) {
  const holder = holderName(full);
  if (
    !s.parties.includes(party) ||
    !waElectedPeriod(day) ||
    !holder ||
    holder.full !== full ||
    !nameKey(holder.first, holder.last) ||
    !/^[\p{L}\d][\p{L}\d .’'#&/-]{0,79}$/u.test(seat) ||
    words(seat) !== seat ||
    /\b(?:vacant|vacancy|appointed|acting|resigned|unfilled|open|unknown|pending|removed|interim|withdrawn|write.in)\b/iu.test(
      full,
    )
  )
    return null;
  const label = party === 'democratic' ? 'Democratic' : 'Republican';
  const row = directoryRow({
    directory: s.key,
    unit: { name: s.county + ' County ' + label + ' Party', state: 'WA', kind: null, county: null },
    holder,
    seat,
    party,
    officeTitle: officeTitle(s, party),
    readOn: day,
    sourceUrl: s.url,
    asOf: '2026-08-04',
    quote: [
      election,
      s.county,
      'PRECINCT',
      seat,
      officeTitle(s, party),
      'Regular',
      '2',
      full,
      'Active',
      'Elected',
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

function matchWaPartyTitle(
  s: WaElectedSource,
  rawRace: string,
): 'democratic' | 'republican' | null {
  const cleaned = normalizeRaceTitle(rawRace);
  if (cleaned === normalizeRaceTitle(officeTitle(s, 'democratic'))) return 'democratic';
  if (cleaned === normalizeRaceTitle(officeTitle(s, 'republican'))) return 'republican';
  return null;
}

export type WaContestedFiler = {
  readonly county: string;
  readonly party: 'democratic' | 'republican';
  readonly seat: string;
  readonly fullName: string;
  readonly votes?: number | undefined;
};

export type WaScheduleIncumbent = {
  readonly county: string;
  readonly party: 'democratic' | 'republican';
  readonly seat: string;
  readonly incumbentName: string;
};

/**
 * Checks contested Washington `In Primary` PCO filers against the state Scheduled Races incumbent
 * column as a corroboration/tie-breaking check ONLY — never as a second source of names.
 * - Always emits the canonical name spelling from the county filing list, never the state spelling.
 * - Never seats an incumbent name who did not file in 2026 (ended-term 2024 incumbents stay excluded).
 * - When vote totals are provided, holds any seat where the state-named candidate is neither the top
 *   vote-getter nor tied for first.
 */
export function corroborateWaContestedPcos(input: {
  readonly source: WaElectedSource;
  readonly contestedFilers: readonly WaContestedFiler[];
  readonly scheduleIncumbents: readonly WaScheduleIncumbent[];
  readonly day: string;
}): { readonly rows: readonly DirectoryRow[]; readonly held: readonly string[] } {
  const { source, contestedFilers, scheduleIncumbents, day } = input;
  if (!waElectedPeriod(day)) return { rows: [], held: [] };

  const normSeat = (s: string) => words(s).toUpperCase();
  const filersBySeat = new Map<string, WaContestedFiler[]>();
  for (const filer of contestedFilers) {
    if (words(filer.county).toLowerCase() !== source.county.toLowerCase()) continue;
    const seatKey = `${filer.party}|${normSeat(filer.seat)}`;
    const list = filersBySeat.get(seatKey) ?? [];
    list.push(filer);
    filersBySeat.set(seatKey, list);
  }

  const scheduleBySeat = new Map<string, WaScheduleIncumbent[]>();
  for (const inc of scheduleIncumbents) {
    if (words(inc.county).toLowerCase() !== source.county.toLowerCase()) continue;
    const seatKey = `${inc.party}|${normSeat(inc.seat)}`;
    const list = scheduleBySeat.get(seatKey) ?? [];
    list.push(inc);
    scheduleBySeat.set(seatKey, list);
  }

  const rows: DirectoryRow[] = [];
  const held: string[] = [];

  for (const [seatKey, filers] of filersBySeat) {
    const incList = scheduleBySeat.get(seatKey) ?? [];
    if (incList.length !== 1 || !incList[0]) continue;
    const incHolder = holderName(words(incList[0].incumbentName));
    const incKey = incHolder ? nameKey(incHolder.first, incHolder.last) : null;
    if (!incKey) continue;

    const matchingFilers = filers.filter((f) => {
      const h = holderName(words(f.fullName));
      return h !== null && nameKey(h.first, h.last) === incKey;
    });
    if (matchingFilers.length !== 1 || !matchingFilers[0]) {
      held.push(seatKey);
      continue;
    }

    const matched = matchingFilers[0];
    const hasVotes = filers.every((f) => typeof f.votes === 'number');
    if (hasVotes) {
      const maxVotes = Math.max(...filers.map((f) => f.votes ?? -1));
      if ((matched.votes ?? -1) < maxVotes) {
        held.push(seatKey);
        continue;
      }
    }

    // Use ONLY the county filing's exact spelling, never the state Scheduled Races spelling.
    const row = waElectedMember(
      source,
      matched.party,
      words(matched.seat),
      words(matched.fullName),
      day,
    );
    if (row) rows.push(row);
    else held.push(seatKey);
  }

  return { rows, held };
}

export function waElectedCsv(s: WaElectedSource, bytes: Uint8Array, day: string) {
  let data: string[][];
  try {
    data = parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes), {
      skip_empty_lines: true,
      bom: true,
      max_record_size: 8192,
    });
  } catch {
    return null;
  }
  const header = data.shift();
  if (
    !header ||
    header.length !== columns.length ||
    columns.some((c, i) => header[i] !== c) ||
    !waElectedPeriod(day)
  )
    return null;
  const named = new Set<string>(),
    blocked = new Set<string>(),
    seen = new Set<string>(),
    repeated = new Set<string>();
  const members: { key: string; name: string; row: DirectoryRow }[] = [];
  let n = 0;
  for (const fields of data) {
    if (fields[0] !== 'PRECINCT') continue;
    const [, rawSeat, race, term, length, rawFull, , , , , preference, status, outcome] = fields;
    const seat = words((rawSeat ?? '').replace(/[–—‒―−]/gu, '-'));
    const full = words(rawFull ?? '');
    if (!seat || !race) return null;
    const party = matchWaPartyTitle(s, race);
    if (!party || !s.parties.includes(party)) continue;
    const key = party + '|' + seat.toUpperCase();
    if (status === 'Withdrawn' && outcome === '') continue;
    if (status === 'Active' && outcome === 'In Primary') continue;
    n++;
    if (
      status !== 'Active' ||
      outcome !== 'Elected' ||
      term !== 'Regular' ||
      length !== '2' ||
      preference !== '' ||
      !full ||
      seen.has(key)
    ) {
      blocked.add(key);
      continue;
    }
    seen.add(key);
    const row = waElectedMember(s, party, seat, full, day);
    const name = row?.holder && nameKey(row.holder.first, row.holder.last);
    if (!row || !name) continue;
    if (named.has(name)) repeated.add(name);
    named.add(name);
    members.push({ key, name, row });
  }
  const rows = members
    .filter((m) => !blocked.has(m.key) && !repeated.has(m.name))
    .map((m) => m.row);
  return { rows, unread: n - rows.length };
}

export async function readWaElected(ctx: RunContext, s: WaElectedSource): Promise<DirectoryRead> {
  const { url, key: directory } = s;
  if (!waElectedPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  async function read(body?: Uint8Array) {
    const parts: Uint8Array[] = [];
    const result = await ctx.fetcher.stream(
      {
        url,
        state: 'WA',
        class: 'adapter',
        transientStream: true,
        maxBytes: 1500000,
        followRedirect: () => false,
        ...(body
          ? {
              method: 'POST' as const,
              body,
              headers: { 'content-type': 'application/x-www-form-urlencoded' },
            }
          : {}),
      },
      async (stream) => {
        for await (const part of stream) {
          if (!(part instanceof Uint8Array)) return 'abort';
          parts.push(part);
        }
        return 'done';
      },
    );
    if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
    if (result.status !== 200 || result.aborted || result.finalUrl !== url)
      return { kind: 'fetch_error', directory, url } as const;
    return Buffer.concat(parts);
  }
  const html = await read();
  if (!Buffer.isBuffer(html)) return html;
  const post = waElectedPost(s, html.toString('utf8'));
  if (!post) return { kind: 'format', directory, url };
  const bytes = await read(post);
  if (!Buffer.isBuffer(bytes)) return bytes;
  const parsed = waElectedCsv(s, bytes, ctx.today);
  if (!parsed) return { kind: 'format', directory, url };
  const { rows, unread } = parsed;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, 0, unread),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}
