// South Carolina's statewide results (`sc-results`, PIPE-results-state): the State Election
// Commission's election night reporting site, of the Clarity layout, one site per election. A
// site's published version comes from `/SC/<id>/current_ver.txt`, then
// `/SC/<id>/<version>/reports/detailxml.zip` holds `detail.xml`. Each choice is written with its
// party code before the name (`REP Henry McMaster/Pamela Evette`); the code is read as the party
// and dropped from the name. The certified label is the site's own page header, in the election's
// `json/en/electionsettings.json` beside the export. Contests reach offices through the state's
// candidate-list contest map, shared with the filing adapter (PIPE-results-state rule 1).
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
import { decodeText, fetchPage, withZip } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StoredExport } from './types.ts';

export const SOURCE_IDS = ['sc-results'] as const;

// The id is widened through `string` until ResultsSourceId names it, where the readers are registered.
const SOURCE_ID = SOURCE_IDS[0] as string as ResultsSourceId;
const HOST_URL = 'https://www.enr-scvotes.org';

/** data/sources.yaml `certified_label` of `sc-results`: the site's page header once results are official. */
export const SC_CERTIFIED_LABEL = 'Official Results';

/**
 * The statewide general elections the Commission's results page links, by date, with the site's
 * election id (data/sources.yaml `sc-results` notes).
 */
export const SC_ELECTIONS: Readonly<Record<string, string>> = Object.freeze({
  '2018-11-06': '92124',
  '2020-11-03': '106502',
  '2022-11-08': '115412',
  '2024-11-05': '122436',
});

/** The site of an election: `https://www.enr-scvotes.org/SC/<id>/`; null for a date with none. */
export function scSiteUrl(date: string): string | null {
  const id = SC_ELECTIONS[date];
  return id === undefined ? null : `${HOST_URL}/SC/${id}/`;
}

/** The settings file beside an export: `.../<version>/json/en/electionsettings.json`; null for another URL. */
export function scSettingsUrl(exportUrl: string): string | null {
  return /\/reports\/detailxml\.zip$/u.test(exportUrl)
    ? exportUrl.replace(/\/reports\/detailxml\.zip$/u, '/json/en/electionsettings.json')
    : null;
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

/** The tallies of one statewide `detail.xml`, each name without its party code, in name order. */
export function parseScDetailXml(raw: Uint8Array): readonly ContestTally[] {
  return parseClarityDetailXml(raw, 'statewide', SOURCE_ID).map((tally) => ({
    ...tally,
    candidates: tally.candidates
      .map((candidate) => ({
        ...candidate,
        name: scChoiceName(candidate.name, candidate.partyText),
      }))
      .sort((a, b) => byteOrder(a.name, b.name)),
  }));
}

export const scResults: HistorySource = {
  id: SOURCE_ID,
  state: 'SC',
  status: 'export',
  certifiedLabel: SC_CERTIFIED_LABEL,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    // The elections recorded from the Commission's results page: no request.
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
    return downloadExport(ctx, scResults, {
      date,
      url: detailXmlUrl(site, version),
      fileName: `${SC_ELECTIONS[date] ?? 'site'}-detailxml.zip`,
      previous,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return withZip(SOURCE_ID, raw, async (zip) => {
      if (!zip.names.includes(DETAIL_XML)) {
        throw new ResultsFormatError(SOURCE_ID, 'the archive holds no detail.xml');
      }
      return parseScDetailXml(await zip.read(DETAIL_XML));
    });
  },

  certifiedLabelUrl(stored: StoredExport): string | null {
    return scSettingsUrl(stored.url);
  },
};
