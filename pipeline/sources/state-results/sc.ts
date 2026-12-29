// South Carolina's statewide results (`sc-results`): the State Election Commission's Clarity ENR
// sites linked from scvotes.gov. Each site publishes its version at `/SC/<id>/current_ver.txt`,
// its statewide `detail.xml` inside `/SC/<id>/<version>/reports/detailxml.zip`, and its
// `Official Results` header in `/SC/<id>/<version>/json/en/electionsettings.json`.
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
import { decodeText, fetchPage, sortTallies, withZip } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StoredExport } from './types.ts';

export const SOURCE_IDS = ['sc-results'] as const;

const SOURCE_ID: ResultsSourceId = SOURCE_IDS[0];
const HOST_URL = 'https://www.enr-scvotes.org';

/** The site's page header once results are certified and official. */
export const SC_CERTIFIED_LABEL = 'Official Results';

/**
 * Verified statewide South Carolina certified elections linked from scvotes.gov, keyed by ISO
 * election date. Every site listed carries `Official Results` in `electionsettings.json`.
 */
export const SC_ELECTIONS: Readonly<Record<string, string>> = Object.freeze({
  '2018-06-12': '75708',
  '2018-06-19': '76440',
  '2018-11-06': '92124',
  '2020-06-09': '103402',
  '2020-06-23': '104240',
  '2020-11-03': '106502',
  '2022-06-14': '114143',
  '2022-06-28': '115187',
  '2022-11-08': '115412',
  '2024-06-11': '121614',
  '2024-06-25': '122026',
  '2024-11-05': '122436',
  '2024-11-19': '122966',
  '2025-11-18': '125453',
  '2026-06-09': '126294',
  '2026-06-23': '126718',
  '2026-08-11': '127017',
  '2026-08-25': '127179',
  '2026-11-03': '127300',
  '2026-11-17': '127640',
});

/** Trailing party suffix South Carolina writes on partisan primary contests (`Governor - REP`). */
const SC_PRIMARY_PARTY_SUFFIX = /\s+-\s+(DEM|REP|LIB|GRN|CON|WF|ALL|UCP)$/iu;

/** The site of an election: `https://www.enr-scvotes.org/SC/<id>/`; null for a date with none. */
export function scSiteUrl(date: string): string | null {
  const id = SC_ELECTIONS[date];
  return id === undefined ? null : `${HOST_URL}/SC/${id}/`;
}

/** The settings file beside a statewide or county-child export, with its own version number. */
export function scSettingsUrl(exportUrl: string): string | null {
  return claritySettingsUrl(exportUrl);
}

/** A choice's name without the party code the site writes before it (`REP Jane Doe` with party `REP`). */
export function scChoiceName(name: string, partyText: string | null): string {
  if (partyText === null) return name;
  const prefix = `${partyText} `;
  return name.startsWith(prefix) ? name.slice(prefix.length).trim() : name;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cleanScTallies(tallies: readonly ContestTally[]): readonly ContestTally[] {
  return sortTallies(
    tallies.map((tally) => {
      let contestName = tally.contestName.replace(/\s+/gu, ' ').trim();
      let partyText = tally.partyText;
      const match = SC_PRIMARY_PARTY_SUFFIX.exec(contestName);
      if (match?.[1] !== undefined) {
        partyText ??= match[1].toUpperCase();
        contestName = contestName.slice(0, match.index).trim();
      }
      return {
        ...tally,
        contestName,
        partyText,
        candidates: tally.candidates
          .map((candidate) => ({
            ...candidate,
            name: scChoiceName(candidate.name, candidate.partyText),
          }))
          .sort((a, b) => byteOrder(a.name, b.name)),
      };
    }),
  );
}

/**
 * The tallies of one statewide `detail.xml`, each name without its party code, collapsed spacing,
 * and trailing primary party suffixes (`- DEM`, `- REP`) extracted into `partyText`.
 */
export function parseScDetailXml(raw: Uint8Array): readonly ContestTally[] {
  return cleanScTallies(parseClarityDetailXml(raw, 'statewide', SOURCE_ID));
}

/** Parses one South Carolina county-child `summary.json`, preserving its county name. */
export function parseScSummaryJson(
  raw: Uint8Array,
  jurisdiction: string | null = null,
  electionLabel: string | null = null,
): readonly ContestTally[] {
  return cleanScTallies(parseClaritySummaryJson(raw, SOURCE_ID, electionLabel, jurisdiction));
}

export const scResults: HistorySource = {
  id: SOURCE_ID,
  state: 'SC',
  status: 'export',
  certifiedLabel: SC_CERTIFIED_LABEL,
  severalPerDate: true,
  parserVersion: 3,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(Object.keys(SC_ELECTIONS).sort());
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const site = scSiteUrl(date);
    if (site === null) return null;
    const page = await fetchPage(ctx, scResults, currentVersionUrl(site));
    if (page === null) return null;
    const version = parseCurrentVersion(SOURCE_ID, decodeText(page.bytes));
    const statewide = await downloadExport(ctx, scResults, {
      date,
      url: detailXmlUrl(site, version),
      fileName: `${SC_ELECTIONS[date] ?? 'site'}-detailxml.zip`,
      previous,
    });
    const children = await fetchParticipatingCountyExports(ctx, scResults, {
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
      return Promise.resolve().then(() => parseScSummaryJson(raw));
    }
    return withZip(SOURCE_ID, raw, async (zip) => {
      if (!zip.names.includes(DETAIL_XML)) {
        throw new ResultsFormatError(SOURCE_ID, 'the archive holds no detail.xml');
      }
      return parseScDetailXml(await zip.read(DETAIL_XML));
    });
  },

  parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const trimmed = decodeText(raw).trimStart();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      return Promise.resolve().then(() =>
        parseScSummaryJson(raw, clarityCountyFromUrl(stored.url)),
      );
    }
    return scResults.parse(raw, stored.date);
  },

  aggregateDateExports(exports) {
    return dedupeClarityCountyChildren(exports);
  },

  certifiedLabelUrl(stored: StoredExport): string | null {
    return scSettingsUrl(stored.url);
  },
};
