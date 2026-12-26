// West Virginia's statewide official results (`wv-sos-results`): the Secretary of State's
// Clarity election-night reporting sites linked from `sos.wv.gov/elections/election-data/
// historical-election-results-and-turnout`. Each site publishes its version at
// `/WV/<id>/current_ver.txt` and its statewide `detail.xml` inside
// `/WV/<id>/<version>/reports/detailxml.zip`. The page header in
// `json/en/electionsettings.json` carries `Official Results` once certified.
import type { RunContext } from '../../lib/runner.ts';
import {
  DETAIL_XML,
  currentVersionUrl,
  detailXmlUrl,
  parseClarityDetailXml,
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

/** The settings JSON beside an export archive, used to verify the `Official Results` header. */
export function wvSettingsUrl(exportUrl: string): string | null {
  return /\/reports\/detailxml\.zip$/u.test(exportUrl)
    ? exportUrl.replace(/\/reports\/detailxml\.zip$/u, '/json/en/electionsettings.json')
    : null;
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

/**
 * Parses one statewide West Virginia `detail.xml`: delegates to Clarity's statewide XML parser,
 * removes `NO CANDIDATE FILED` placeholder entries, collapses extra internal whitespace in
 * candidate names, and reads West Virginia's extra primary party codes (`LBN`, `MTN`).
 */
export function parseWvDetailXml(raw: Uint8Array): readonly ContestTally[] {
  const tallies = parseClarityDetailXml(raw, 'statewide', SOURCE_ID)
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
    });
  return sortTallies(tallies);
}

export const SOURCE: HistorySource = {
  id: SOURCE_ID,
  state: 'WV',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: WV_CERTIFIED_LABEL,
  parserVersion: 1,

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
    return downloadExport(ctx, SOURCE, {
      date,
      url: detailXmlUrl(site, version),
      fileName: `${WV_ELECTIONS[date] ?? 'site'}-detailxml.zip`,
      previous,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return withZip(SOURCE_ID, raw, async (zip) => {
      if (!zip.names.includes(DETAIL_XML)) {
        throw new ResultsFormatError(SOURCE_ID, 'the archive holds no detail.xml');
      }
      return parseWvDetailXml(await zip.read(DETAIL_XML));
    });
  },

  certifiedLabelUrl(stored: StoredExport): string | null {
    return wvSettingsUrl(stored.url);
  },
};
