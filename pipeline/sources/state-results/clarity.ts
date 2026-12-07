// Clarity election-night reporting exports (PIPE-results-state): Colorado's statewide sites
// (`co-sos-results`) and county sites (`clarity-enr`) listed in data/clarity-elections.yaml. A site's
// published version comes from `<site>current_ver.txt`, then `<site><version>/reports/detailxml.zip`;
// nothing else on the host is read, and elections come only from the YAML, never from the host's
// own indexes.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseXml } from '../../lib/xml.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { downloadExport } from './store.ts';
import {
  ContestAccumulator,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
  withZip,
} from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['clarity-enr'] as const;

export const CLARITY_HOST = 'results.enr.clarityelections.com';
export const CLARITY_ELECTIONS_FILE = 'clarity-elections.yaml';
/** The one file of the detail archive the parser reads. */
export const DETAIL_XML = 'detail.xml';

export type ClarityScope = 'statewide' | 'county';
type ClaritySourceId = 'co-sos-results' | 'clarity-enr';

/**
 * The text marking the certified canvass, as data/sources.yaml records it (`certified_label`);
 * null: none recorded for the source.
 */
export const CLARITY_CERTIFIED_LABELS: Readonly<Record<ClaritySourceId, string | null>> = {
  'co-sos-results': null,
  'clarity-enr': null,
};

export const ClarityElectionSchema = z.strictObject({
  state: StateCodeSchema,
  county_fips: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(), // null: a statewide site
  election_date: IsoDateSchema,
  site_url: SafeUrlSchema,
  found_on: SafeUrlSchema,
  found_on_read: IsoDateSchema,
});
export type ClarityElection = z.infer<typeof ClarityElectionSchema>;

/** `/<ST>/<election id>/` for a statewide site, `/<ST>/<County>/<election id>/` for a county site. */
const SITE_PATH = /^\/([A-Z]{2})\/(?:([A-Za-z][A-Za-z0-9_.-]{0,60})\/)?(\d{1,9})\/$/u;

function sitePath(siteUrl: string): RegExpExecArray | null {
  const url = new URL(siteUrl);
  if (url.host !== CLARITY_HOST || url.search !== '' || url.hash !== '') return null;
  return SITE_PATH.exec(url.pathname);
}

export const ClarityElectionsSchema = z
  .array(ClarityElectionSchema)
  .max(5000)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    list.forEach((entry, index) => {
      const path = sitePath(entry.site_url);
      if (path === null || path[1] !== entry.state) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'site_url'],
          message: 'not a Clarity election site of the state',
        });
        return;
      }
      if ((path[2] === undefined) !== (entry.county_fips === null)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'county_fips'],
          message: 'a county site has a county code and a statewide site none',
        });
      }
      if (seen.has(entry.site_url)) {
        ctx.addIssue({ code: 'custom', path: [index, 'site_url'], message: 'listed twice' });
      }
      seen.add(entry.site_url);
    });
  });

/** data/clarity-elections.yaml, validated. */
export async function loadClarityElections(
  dir: string = dataDir(),
): Promise<readonly ClarityElection[]> {
  return parseYamlWith(
    await readFile(join(dir, CLARITY_ELECTIONS_FILE), 'utf8'),
    `data/${CLARITY_ELECTIONS_FILE}`,
    ClarityElectionsSchema,
  );
}

/** `<site>current_ver.txt`. */
export function currentVersionUrl(siteUrl: string): string {
  return new URL('current_ver.txt', siteUrl).toString();
}

/** `<site><version>/reports/detailxml.zip`. */
export function detailXmlUrl(siteUrl: string, version: string): string {
  return new URL(`${version}/reports/detailxml.zip`, siteUrl).toString();
}

/** The site's published version, as `current_ver.txt` holds it. */
export function parseCurrentVersion(source: string, text: string): string {
  const version = text.trim();
  if (!/^\d{1,12}$/u.test(version)) {
    throw new ResultsFormatError(source, 'current_ver.txt holds no version number');
  }
  return version;
}

// --- detail.xml ---------------------------------------------------------------------------------

type XmlNode = Record<string, unknown>;

function nodes(value: unknown): XmlNode[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? (value as unknown[]) : [value];
  return list.filter((item): item is XmlNode => typeof item === 'object' && item !== null);
}

function attr(node: XmlNode, name: string): string | undefined {
  const value = node[`@_${name}`];
  return typeof value === 'string' ? value : undefined;
}

function textOf(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? null : text;
}

/** A primary contest's party, as its text ends: `... - Democratic Party`. */
const CONTEST_PARTY = /\s-\s([^-]*\S\s+Party)$/u;
/** A named write-in choice: `Jane Doe (Write-In)`. */
const NAMED_WRITE_IN = /^(.+?)\s*\(Write-In\)$/iu;

/** A choice's party code; a number is an index of the site's colour table, not a party. */
function choiceParty(code: string | undefined): string | null {
  const text = (code ?? '').trim();
  return text === '' || /^\d+$/u.test(text) ? null : text;
}

const SOURCE_FOR_ERRORS = 'clarity';

/**
 * The tallies of one Clarity `detail.xml`. A candidate's votes are its `Choice`'s `totalVotes` alone,
 * never the sum of its `VoteType` children as well. A statewide file (with `ElectionVoterTurnout`)
 * reads the per-county `County` votes of each choice only to name the county when one county holds
 * every vote of the contest; a county site's file names its `Region` as every contest's county.
 */
export function parseClarityDetailXml(
  raw: Uint8Array,
  scope?: ClarityScope,
  source: string = SOURCE_FOR_ERRORS,
): readonly ContestTally[] {
  let doc: unknown;
  try {
    doc = parseXml(decodeText(raw));
  } catch {
    throw new ResultsFormatError(source, 'the export is not well-formed XML');
  }
  const [root] = nodes((doc as XmlNode | null)?.['ElectionResult']);
  if (root === undefined) {
    throw new ResultsFormatError(source, 'the export is not a Clarity detail XML');
  }
  const statewide = root['ElectionVoterTurnout'] !== undefined;
  const fileScope: ClarityScope = statewide ? 'statewide' : 'county';
  if (scope !== undefined && scope !== fileScope) {
    throw new ResultsFormatError(source, `a ${fileScope} export where a ${scope} one was listed`);
  }
  const region = textOf(root['Region']);
  if (!statewide && region === null) {
    throw new ResultsFormatError(source, 'a county export names no region');
  }
  const electionLabel = textOf(root['ElectionName']);
  const tallies: ContestTally[] = [];
  for (const contest of nodes(root['Contest'])) {
    const contestName = (attr(contest, 'text') ?? '').trim().replace(/\s+/gu, ' ');
    if (contestName === '') {
      throw new ResultsFormatError(source, 'a contest has no name');
    }
    const voteFor = countCell(source, attr(contest, 'voteFor'));
    const accumulator = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: CONTEST_PARTY.exec(contestName)?.[1] ?? null,
      electionLabel,
    });
    const countyVotes = new Map<string, number>();
    for (const choice of nodes(contest['Choice'])) {
      const text = attr(choice, 'text') ?? '';
      const votes = countCell(source, attr(choice, 'totalVotes'));
      if (votes === null) {
        throw new ResultsFormatError(source, 'a choice has no total');
      }
      const named = NAMED_WRITE_IN.exec(text.trim());
      accumulator.add({
        choice: text,
        namedWriteIn: named === null ? null : (named[1] ?? null),
        partyText: choiceParty(attr(choice, 'party')),
        votes,
        place: null,
        magnitude: voteFor,
      });
      if (!statewide) continue;
      for (const voteType of nodes(choice['VoteType'])) {
        for (const county of nodes(voteType['County'])) {
          const name = (attr(county, 'name') ?? '').trim();
          const countyCount = countCell(source, attr(county, 'votes')) ?? 0;
          if (name !== '') countyVotes.set(name, (countyVotes.get(name) ?? 0) + countyCount);
        }
      }
    }
    let jurisdiction: string | null = region;
    if (statewide) {
      const holding = [...countyVotes].filter(([, votes]) => votes > 0).map(([name]) => name);
      const [only] = holding;
      jurisdiction = holding.length === 1 && only !== undefined ? only : null;
    }
    tallies.push(accumulator.tally(source, jurisdiction));
  }
  return sortTallies(tallies);
}

/** True when the export's `detail.xml` carries the source's certified label as written (A4 rule 3); never without a label. */
export function carriesCertifiedLabel(detailXml: Uint8Array, label: string | null): boolean {
  return label !== null && label !== '' && decodeText(detailXml).includes(label);
}

// --- the sources ----------------------------------------------------------------------------------

function sourceIdOf(state: StateCode, scope: ClarityScope): ClaritySourceId {
  if (scope === 'county') return 'clarity-enr';
  if (state === 'CO') return 'co-sos-results';
  throw new Error(`no statewide Clarity source is registered for ${state}`);
}

function siteFileName(entry: ClarityElection): string {
  const id = sitePath(entry.site_url)?.[3] ?? 'site';
  return entry.county_fips === null
    ? `${id}-detailxml.zip`
    : `${entry.county_fips}-${id}-detailxml.zip`;
}

/**
 * A Clarity results source: Colorado's statewide sites (`co-sos-results`) or the county sites of
 * one state (`clarity-enr`), each listed in data/clarity-elections.yaml. Contests reach offices
 * through the contest inventory. A county source downloads every listed county site of a date,
 * each under the date's dataset id, and returns the first in county order.
 */
export function claritySource(
  state: StateCode,
  scope: ClarityScope,
  elections: () => Promise<readonly ClarityElection[]> = loadClarityElections,
): StateResultsSource {
  const id = sourceIdOf(state, scope);
  const listed = async (): Promise<readonly ClarityElection[]> =>
    (await elections())
      .filter(
        (entry) =>
          entry.state === state && (entry.county_fips === null) === (scope === 'statewide'),
      )
      .sort(
        (a, b) =>
          (a.county_fips ?? '').localeCompare(b.county_fips ?? '') ||
          a.site_url.localeCompare(b.site_url),
      );
  const source: StateResultsSource = {
    id,
    state,
    status: 'export',
    resolver: 'inventory',
    certifiedLabel: CLARITY_CERTIFIED_LABELS[id],
    parserVersion: 1,

    async listDates(): Promise<readonly string[] | null> {
      // The listed elections, not the host's own indexes: no request.
      return [...new Set((await listed()).map((entry) => entry.election_date))].sort();
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      let first: StoredExport | null = null;
      for (const entry of (await listed()).filter((e) => e.election_date === date)) {
        const page = await fetchPage(ctx, source, currentVersionUrl(entry.site_url));
        if (page === null) continue;
        const version = parseCurrentVersion(id, decodeText(page.bytes));
        const stored = await downloadExport(ctx, source, {
          date,
          url: detailXmlUrl(entry.site_url, version),
          fileName: siteFileName(entry),
          previous,
        });
        first ??= stored;
      }
      return first;
    },

    parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
      return withZip(id, raw, async (zip) => {
        if (!zip.names.includes(DETAIL_XML)) {
          throw new ResultsFormatError(id, 'the archive holds no detail.xml');
        }
        return parseClarityDetailXml(await zip.read(DETAIL_XML), scope, id);
      });
    },
  };
  return source;
}
