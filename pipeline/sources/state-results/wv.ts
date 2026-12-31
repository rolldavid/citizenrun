// West Virginia's statewide official results (`wv-sos-results`): the Secretary of State's
// Clarity election-night reporting sites linked from `sos.wv.gov/elections/election-data/
// historical-election-results-and-turnout`. Each site publishes its version at
// `/WV/<id>/current_ver.txt` and its statewide `detail.xml` inside
// `/WV/<id>/<version>/reports/detailxml.zip`. The page header in
// `json/en/electionsettings.json` carries `Official Results` once certified.
import type { RunContext } from '../../lib/runner.ts';
import {
  DETAIL_XML,
  clarityCountyFromUrl,
  claritySettingsUrl,
  currentVersionUrl,
  dedupeClarityCountyChildren,
  detailXmlUrl,
  fetchParticipatingCountyExports,
  parseClarityDetailXml,
  parseClaritySummaryJson,
  parseCurrentVersion,
} from './clarity.ts';
import type { HistorySource } from './history.ts';
import { downloadExport } from './store.ts';
import { cleanCell, decodeText, fetchPage, sortTallies, withZip } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StoredExport } from './types.ts';

export const SOURCE_IDS = ['wv-sos-results'] as const;

const SOURCE_ID = 'wv-sos-results' as ResultsSourceId;
const HOST_URL = 'https://results.enr.clarityelections.com';

/** The header text printed in `json/en/electionsettings.json` once results are official. */
export const WV_CERTIFIED_LABEL = 'Official Results';

/**
 * Verified statewide West Virginia Clarity ENR election IDs linked from the Secretary of State's
 * historical election results page, keyed by ISO election date.
 */
export const WV_ELECTIONS: Readonly<Record<string, string>> = Object.freeze({
  '2018-05-08': '74487',
  '2018-11-06': '92360',
  '2020-05-12': '103231',
  '2020-11-03': '106210',
  '2022-05-10': '112674',
  '2022-11-08': '115844',
  '2024-05-14': '120641',
  '2024-11-05': '122766',
  '2026-05-12': '126209',
  '2026-11-03': '127496',
});

/** The Clarity site URL for a West Virginia election date, or null when none is listed. */
export function wvSiteUrl(date: string): string | null {
  const id = WV_ELECTIONS[date];
  return id === undefined ? null : `${HOST_URL}/WV/${id}/`;
}

/** The settings JSON beside a statewide or county-child export, preserving its own version number. */
export function wvSettingsUrl(exportUrl: string): string | null {
  return claritySettingsUrl(exportUrl);
}

/**
 * Contests that appear on West Virginia county-child Clarity pages with single-county slices but
 * belong to statewide or multi-county state/federal districts (including House of Delegates
 * districts, which look local on county ballots). Excluded from county-child exports so only
 * statewide tallies resolve them.
 */
const WV_COUNTY_CHILD_EXCLUDED_CONTEST =
  /\b(?:president(?:\s+and\s+vice\s+president)?|u\.?\s*s\.?\s+(?:senat(?:or|e)|representative|house)|united\s+states\s+(?:senat(?:or|e)|representative|house)|representative\s+in\s+congress|congressional\s+district|governor|secretary\s+of\s+state|attorney\s+general|state\s+(?:auditor|treasurer|senat(?:or|e))|commissioner\s+of\s+agriculture|senatorial\s+district|house\s+of\s+delegates|delegate\s+district|supreme\s+court\s+of\s+appeals|intermediate\s+court\s+of\s+appeals)\b/iu;

/** True when a West Virginia county-child contest is a federal, statewide, or legislative race. */
export function isWvCountyChildExcludedContest(contestName: string): boolean {
  return WV_COUNTY_CHILD_EXCLUDED_CONTEST.test(cleanCell(contestName));
}

/** Trailing party abbreviation West Virginia uses for Libertarian/Mountain primaries. */
const EXTRA_PRIMARY_PARTY = /\s+-\s+(LBN|MTN|Mountain)$/iu;
const PLACEHOLDER_CHOICE = /^no candidate filed$/iu;
const NON_CONTEST_HEADING = /^(?:ballots?\s+cast|registered\s+voters|voter\s+turnout)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeName(name: string): string {
  return cleanCell(name).replace(/\s+/gu, ' ').trim();
}

function cleanWvTallies(tallies: readonly ContestTally[]): readonly ContestTally[] {
  return sortTallies(
    tallies
      .filter((tally) => !NON_CONTEST_HEADING.test(cleanCell(tally.contestName)))
      .map((tally): ContestTally => {
        let partyText = tally.partyText;
        if (partyText === null) {
          const match = EXTRA_PRIMARY_PARTY.exec(tally.contestName);
          if (match?.[1] !== undefined) {
            partyText = match[1];
          }
        }
        const candidates = tally.candidates
          .filter((candidate) => !PLACEHOLDER_CHOICE.test(candidate.name))
          .map((candidate) => ({
            ...candidate,
            name: normalizeName(candidate.name),
          }))
          .sort((a, b) => byteOrder(a.name, b.name));
        return {
          ...tally,
          partyText,
          candidates,
        };
      }),
  );
}

/**
 * Parses one statewide West Virginia `detail.xml`: delegates to Clarity's statewide XML parser,
 * removes `NO CANDIDATE FILED` placeholder entries, collapses extra internal whitespace in
 * candidate names, and reads West Virginia's extra primary party codes (`LBN`, `MTN`).
 */
export function parseWvDetailXml(raw: Uint8Array): readonly ContestTally[] {
  return cleanWvTallies(parseClarityDetailXml(raw, 'statewide', SOURCE_ID));
}

/**
 * West Virginia municipalities that span two counties on Clarity county-child ballots:
 * both counties must report before summing votes and naming winners.
 */
export const WV_MULTI_COUNTY_CITIES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  weirton: ['hancock', 'brooke'],
  huntington: ['cabell', 'wayne'],
  wheeling: ['ohio', 'marshall'],
  montgomery: ['fayette', 'kanawha'],
});

const CHESTER_WARD_CONTEST_RE =
  /\bchester\b.*\bward\s*(\d{1,2})\b|\bward\s*(\d{1,2})\b.*\bchester\b/iu;
const TOWNLESS_WARD_COUNCIL_RE =
  /^(?:(?:np ballot|non-?partisan)\s+)?(?:city\s+|town\s+)?council(?:\s*member|member|man|woman|person)?\s+(?:ward\s+\d{1,2}|\d{1,2}(?:st|nd|rd|th)\s+ward)$/iu;
const MAYOR_CITY_RE =
  /^(?:(?:np ballot|non-?partisan)\s+)?(?:(?<c1>[a-z .'-]+?)\s+)?mayor(?:\s*[-–—]\s*|\s+)(?:(?:city|town|village)\s+of\s+)?(?<c2>[a-z .'-]+)?$/iu;

function normalizeWvCountyName(raw: string | null): string {
  return (raw ?? '')
    .toLowerCase()
    .replace(/\s+county$/u, '')
    .replace(/[^a-z0-9]+/gu, '')
    .trim();
}

function wvMultiCountyCityKey(contestName: string): string | null {
  const lower = contestName.toLowerCase();
  for (const city of Object.keys(WV_MULTI_COUNTY_CITIES)) {
    if (new RegExp(`\\b${city}\\b`, 'u').test(lower)) return city;
  }
  return null;
}

/**
 * Fixes county-specific Clarity anomalies in West Virginia county-child tallies:
 * 1. Chester (Hancock County) prints the ward number in Clarity's `VF` (vote-for) field;
 *    normalize single-ward Chester council contests to `magnitude = 1`.
 * 2. Townless ward titles (e.g. Westover's `COUNCIL MEMBER WARD 1` in Monongalia County)
 *    inherit the municipality name when the same county ballot carries an unambiguous mayor
 *    contest for a ward-based city (or Westover in Monongalia County).
 */
export function repairWvCountyChildTallies(
  tallies: readonly ContestTally[],
  jurisdiction: string | null = null,
): readonly ContestTally[] {
  const countyKey = normalizeWvCountyName(jurisdiction);
  // Check whether the county ballot has townless ward contests that need municipal qualification.
  let inferredTown: string | null = null;
  if (tallies.some((t) => TOWNLESS_WARD_COUNCIL_RE.test(cleanCell(t.contestName)))) {
    const mayorCities = new Set<string>();
    for (const t of tallies) {
      const cleaned = cleanCell(t.contestName).replace(/\s+/gu, ' ');
      const m = MAYOR_CITY_RE.exec(cleaned);
      const rawCity = (m?.groups?.['c2'] || m?.groups?.['c1'] || '').trim();
      if (rawCity !== '' && !/^(?:city|town|village)$/iu.test(rawCity)) {
        mayorCities.add(rawCity);
      }
    }
    if (mayorCities.size === 1) {
      inferredTown = [...mayorCities][0] ?? null;
    } else if (countyKey === 'monongalia' && [...mayorCities].some((c) => /^westover$/iu.test(c))) {
      inferredTown = 'Westover';
    }
  }

  return tallies.map((tally): ContestTally => {
    let contestName = tally.contestName;
    let magnitude = tally.magnitude;

    // Chester prints the ward number in VF (e.g. Ward 3 -> VF=3 instead of 1).
    const chesterMatch = CHESTER_WARD_CONTEST_RE.exec(contestName);
    if (chesterMatch !== null) {
      const wardNum = Number(chesterMatch[1] ?? chesterMatch[2]);
      if (Number.isInteger(wardNum) && wardNum >= 1 && magnitude === wardNum) {
        magnitude = 1;
      }
    }

    // Attach inferred municipality name to townless ward contests (e.g. Westover).
    if (inferredTown !== null && TOWNLESS_WARD_COUNCIL_RE.test(cleanCell(contestName))) {
      contestName = `${cleanCell(contestName)} CITY OF ${inferredTown.toUpperCase()}`;
    }

    return contestName === tally.contestName && magnitude === tally.magnitude
      ? tally
      : { ...tally, contestName, magnitude };
  });
}

/**
 * Sums county-child slices for West Virginia's two-county cities (Weirton, Huntington, Wheeling,
 * Montgomery). Emits a single summed tally ONLY when every expected county of the city reported
 * that contest; holds partial single-county slices so one county never decides a two-county city.
 */
export function aggregateWvMultiCountyCityExports(
  exports: readonly {
    readonly stored: StoredExport;
    readonly tallies: readonly ContestTally[];
    readonly certifiedStated: boolean;
  }[],
): readonly {
  readonly stored: StoredExport;
  readonly tallies: readonly ContestTally[];
  readonly certifiedStated: boolean;
}[] {
  type Slice = {
    readonly exportIndex: number;
    readonly county: string;
    readonly tally: ContestTally;
    readonly certifiedStated: boolean;
  };
  const grouped = new Map<string, { city: string; slices: Slice[] }>();
  const sliceKey = (city: string, contestName: string) =>
    `${city}\u0000${cleanCell(contestName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim()}`;

  const remainingByExport = exports.map((item) => ({
    stored: item.stored,
    tallies: [] as ContestTally[],
    certifiedStated: item.certifiedStated,
  }));

  for (let i = 0; i < exports.length; i += 1) {
    const item = exports[i];
    const targetBucket = remainingByExport[i];
    if (item === undefined || targetBucket === undefined) continue;
    const county = normalizeWvCountyName(clarityCountyFromUrl(item.stored.url));
    for (const tally of item.tallies) {
      const city = county !== '' ? wvMultiCountyCityKey(tally.contestName) : null;
      const expected = city === null ? undefined : WV_MULTI_COUNTY_CITIES[city];
      if (city !== null && expected !== undefined && expected.includes(county)) {
        const key = sliceKey(city, tally.contestName);
        const existing = grouped.get(key) ?? { city, slices: [] };
        existing.slices.push({
          exportIndex: i,
          county,
          tally,
          certifiedStated: item.certifiedStated,
        });
        grouped.set(key, existing);
      } else {
        targetBucket.tallies.push(tally);
      }
    }
  }

  for (const { city, slices } of grouped.values()) {
    const expected = WV_MULTI_COUNTY_CITIES[city] ?? [];
    const byCounty = new Map<string, Slice>();
    let duplicateCounty = false;
    for (const s of slices) {
      if (byCounty.has(s.county)) {
        duplicateCounty = true;
        break;
      }
      byCounty.set(s.county, s);
    }
    // Hold partial or duplicated two-county slices.
    if (duplicateCounty || expected.some((c) => !byCounty.has(c))) {
      continue;
    }
    const first = slices[0];
    if (first === undefined) continue;
    const votesByCand = new Map<
      string,
      { name: string; partyText: string | null; votes: number; writeIn: boolean }
    >();
    let writeInTotal = 0;
    let magnitude = first.tally.magnitude;
    for (const s of slices) {
      writeInTotal += s.tally.writeInTotal;
      if (magnitude === null && s.tally.magnitude !== null) magnitude = s.tally.magnitude;
      for (const cand of s.tally.candidates) {
        const ck = `${cand.name.toLowerCase()}|${cand.writeIn ? 'w' : 'b'}`;
        const prev = votesByCand.get(ck);
        if (prev === undefined) {
          votesByCand.set(ck, {
            name: cand.name,
            partyText: cand.partyText,
            votes: cand.votes,
            writeIn: cand.writeIn,
          });
        } else {
          prev.votes += cand.votes;
        }
      }
    }
    const combinedTally: ContestTally = {
      ...first.tally,
      jurisdictionText: null,
      magnitude,
      writeInTotal,
      candidates: [...votesByCand.values()].sort((a, b) => byteOrder(a.name, b.name)),
    };
    const target = remainingByExport[first.exportIndex];
    if (target === undefined) continue;
    target.tallies.push(combinedTally);
    if (!slices.every((s) => s.certifiedStated)) {
      target.certifiedStated = false;
    }
  }

  return remainingByExport.map((item) => ({
    ...item,
    tallies: sortTallies(item.tallies),
  }));
}

/** Parses one West Virginia county-child `summary.json`, preserving its county name. */
export function parseWvSummaryJson(
  raw: Uint8Array,
  jurisdiction: string | null = null,
  electionLabel: string | null = null,
): readonly ContestTally[] {
  return cleanWvTallies(
    repairWvCountyChildTallies(
      parseClaritySummaryJson(raw, SOURCE_ID, electionLabel, jurisdiction),
      jurisdiction,
    ),
  );
}

export const SOURCE: HistorySource = {
  id: SOURCE_ID,
  state: 'WV',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: WV_CERTIFIED_LABEL,
  severalPerDate: true,
  backfillListedDates: true,
  parserVersion: 3,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(Object.keys(WV_ELECTIONS).sort());
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const site = wvSiteUrl(date);
    if (site === null) return null;
    const page = await fetchPage(ctx, SOURCE, currentVersionUrl(site));
    if (page === null) return null;
    const version = parseCurrentVersion(SOURCE_ID, decodeText(page.bytes));
    const statewide = await downloadExport(ctx, SOURCE, {
      date,
      url: detailXmlUrl(site, version),
      fileName: `${WV_ELECTIONS[date] ?? 'site'}-detailxml.zip`,
      previous,
    });
    const children = await fetchParticipatingCountyExports(ctx, SOURCE, {
      date,
      siteUrl: site,
      stateVersion: version,
      previous,
    });
    return statewide ?? children[0] ?? null;
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const trimmed = decodeText(raw).trimStart();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      return Promise.resolve().then(() => parseWvSummaryJson(raw));
    }
    return withZip(SOURCE_ID, raw, async (zip) => {
      if (!zip.names.includes(DETAIL_XML)) {
        throw new ResultsFormatError(SOURCE_ID, 'the archive holds no detail.xml');
      }
      return parseWvDetailXml(await zip.read(DETAIL_XML));
    });
  },

  parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const trimmed = decodeText(raw).trimStart();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      return Promise.resolve().then(() =>
        parseWvSummaryJson(raw, clarityCountyFromUrl(stored.url)),
      );
    }
    return SOURCE.parse(raw, stored.date);
  },

  aggregateDateExports(exports) {
    return aggregateWvMultiCountyCityExports(
      dedupeClarityCountyChildren(exports, {
        excludeCountyContest: (tally) => isWvCountyChildExcludedContest(tally.contestName),
      }),
    );
  },

  certifiedLabelUrl(stored: StoredExport): string | null {
    return wvSettingsUrl(stored.url);
  },
};
