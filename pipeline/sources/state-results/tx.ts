// Texas Secretary of State statewide election results (`tx-sos-results`): the static JSON data
// feed published at `results.texas-election.com/static/data/`. `Version.json` names the active
// `ElectionConstants_<version>.json` catalog of statewide elections (2019 onward, with official
// certification flag `O: "Y"`). Each election's `election/<id>/Version.json` names its published
// `<ver>/County.json`, holding per-county candidate vote totals across all 254 Texas counties.
// Primary and runoff dates carry separate Democratic and Republican election files (`severalPerDate`).
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'tx-sos-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const TX_SOS_DATA_BASE = 'https://results.texas-election.com/static/data';
export const TX_SOS_VERSION_URL = `${TX_SOS_DATA_BASE}/Version.json`;

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
});

const VersionSchema = z.object({
  ___versionNo: z.union([z.number(), z.string()]),
  elecDate: z.string().optional(),
});

const ElectionEntrySchema = z.object({
  N: z.string(),
  O: z.string().optional(),
  Y: z.string().optional(),
  ET: z.string().optional(),
  EC: z.string().optional(),
});

const ConstantsSchema = z.object({
  electionInfo: z.record(
    z.string(),
    z.record(z.string(), z.record(z.string(), ElectionEntrySchema)),
  ),
});

const CountyCandidateSchema = z.object({
  N: z.string(),
  P: z.string().nullable().optional(),
  V: z.union([z.number(), z.string()]),
});

const CountyRaceSchema = z.object({
  OID: z.union([z.number(), z.string()]).optional(),
  ON: z.string(),
  C: z.record(z.string(), CountyCandidateSchema),
});

const CountyEntrySchema = z.object({
  N: z.string(),
  Races: z.record(z.string(), CountyRaceSchema).optional(),
});

const CountyFileSchema = z.record(z.string(), CountyEntrySchema);

export type TxSosElection = {
  readonly id: string;
  readonly name: string;
  readonly date: string;
  readonly official: boolean;
  readonly electionType: string;
  readonly scope: string;
};

function validIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Parses an ISO date from a Texas election label such as `2024 NOVEMBER 5TH GENERAL ELECTION`. */
export function parseTxElectionDate(name: string, fallbackYear?: string): string | null {
  const cleaned = name.replace(/\s+/gu, ' ').trim();
  const match =
    /\b(20\d{2})\s+([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/iu.exec(cleaned) ??
    /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(cleaned);
  if (match !== null) {
    const isYearFirst = /^20\d{2}$/u.test(match[1] ?? '');
    const year = Number(isYearFirst ? match[1] : match[3]);
    const monthStr = MONTHS[(isYearFirst ? match[2] : match[1])?.toLowerCase() ?? ''];
    const day = Number(isYearFirst ? match[3] : match[2]);
    if (monthStr !== undefined) return validIsoDate(year, Number(monthStr), day);
  }
  if (fallbackYear !== undefined && /^20\d{2}$/u.test(fallbackYear)) {
    const md = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/iu.exec(cleaned);
    if (md !== null) {
      const monthStr = MONTHS[(md[1] ?? '').toLowerCase()];
      if (monthStr !== undefined) {
        return validIsoDate(Number(fallbackYear), Number(monthStr), Number(md[2]));
      }
    }
  }
  return null;
}

/** Extracts `___versionNo` from a Texas ENR `Version.json` payload. */
export function parseTxVersion(raw: Uint8Array): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeText(raw));
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'Version.json is not valid JSON');
  }
  const checked = VersionSchema.safeParse(parsed);
  if (!checked.success) {
    throw new ResultsFormatError(SOURCE_ID, 'Version.json is missing ___versionNo');
  }
  const version = String(checked.data.___versionNo).trim();
  if (!/^\d{1,12}$/u.test(version)) {
    throw new ResultsFormatError(SOURCE_ID, 'Version.json holds a non-numeric version');
  }
  return version;
}

/** Extracts dated elections from `ElectionConstants_<version>.json`. */
export function parseTxElectionConstants(raw: Uint8Array): readonly TxSosElection[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeText(raw));
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'ElectionConstants JSON is not valid JSON');
  }
  const checked = ConstantsSchema.safeParse(parsed);
  if (!checked.success) {
    throw new ResultsFormatError(SOURCE_ID, 'ElectionConstants JSON has an unexpected structure');
  }
  const list: TxSosElection[] = [];
  for (const [yearKey, byType] of Object.entries(checked.data.electionInfo)) {
    for (const [typeKey, byId] of Object.entries(byType)) {
      for (const [id, entry] of Object.entries(byId)) {
        if (!/^\d{1,10}$/u.test(id)) continue;
        const date = parseTxElectionDate(entry.N, entry.Y ?? yearKey);
        if (date === null) continue;
        list.push({
          id,
          name: cleanCell(entry.N),
          date,
          official: entry.O === 'Y',
          electionType: entry.ET ?? typeKey,
          scope: entry.EC ?? '',
        });
      }
    }
  }
  return list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

function stripIncumbentMarker(name: string): string {
  return name.replace(/\s*\(I\)\s*$/u, '').trim();
}

const SINGLE_PARTY_PRIMARY_NAMES: Readonly<Record<string, string>> = Object.freeze({
  DEM: 'Democratic',
  REP: 'Republican',
});

/**
 * Parses a Texas Secretary of State `County.json` export, summing votes across all 254 counties
 * per race. Single-party primary files (where all non-write-in candidates across multi-contest
 * files share `DEM` or `REP`) set `partyText` on each contest automatically.
 */
export function parseTxCountyJson(raw: Uint8Array): readonly ContestTally[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeText(raw));
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'County.json is not valid JSON');
  }
  const checked = CountyFileSchema.safeParse(parsed);
  if (!checked.success) {
    throw new ResultsFormatError(SOURCE_ID, 'County.json has an unexpected structure');
  }
  const entries = Object.values(checked.data);
  if (entries.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'County.json holds no counties');
  }

  // First pass: determine if every non-write-in candidate across a multi-contest export carries
  // a single primary party code (`DEM` or `REP`).
  const observedParties = new Set<string>();
  const raceIds = new Set<string>();
  for (const county of entries) {
    for (const [raceId, race] of Object.entries(county.Races ?? {})) {
      raceIds.add(raceId);
      for (const candidate of Object.values(race.C)) {
        const party = cleanCell(candidate.P ?? undefined).toUpperCase();
        if (party !== '' && party !== 'W') {
          observedParties.add(party);
        }
      }
    }
  }
  if (raceIds.size === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'County.json holds no races');
  }
  const [singleParty] = observedParties;
  const primaryParty =
    raceIds.size >= 5 &&
    observedParties.size === 1 &&
    singleParty !== undefined &&
    SINGLE_PARTY_PRIMARY_NAMES[singleParty] !== undefined
      ? (SINGLE_PARTY_PRIMARY_NAMES[singleParty] ?? null)
      : null;

  const contests = new Map<string, ContestAccumulator>();
  for (const county of entries) {
    const countyName = cleanCell(county.N) || null;
    for (const [raceId, race] of Object.entries(county.Races ?? {})) {
      const contestName = cleanCell(race.ON).replace(/\s+/gu, ' ');
      if (contestName === '') {
        throw new ResultsFormatError(SOURCE_ID, 'a race in County.json has no name');
      }
      let acc = contests.get(raceId);
      if (acc === undefined) {
        acc = new ContestAccumulator(contestName, {
          districtText: null,
          partyText: primaryParty,
          electionLabel: primaryParty === null ? null : `${primaryParty} Primary`,
        });
        contests.set(raceId, acc);
      }
      for (const candidate of Object.values(race.C)) {
        const rawName = stripIncumbentMarker(cleanCell(candidate.N));
        if (rawName === '') continue;
        const partyCode = cleanCell(candidate.P ?? undefined).toUpperCase() || null;
        const isWriteIn = partyCode === 'W';
        const votes = countCell(SOURCE_ID, String(candidate.V)) ?? 0;
        acc.add({
          choice: rawName,
          namedWriteIn: isWriteIn ? rawName : null,
          partyText: isWriteIn ? null : partyCode,
          votes,
          place: countyName,
          magnitude: null,
        });
      }
    }
  }
  return sortTallies([...contests.values()].map((acc) => acc.tally(SOURCE_ID)));
}

async function fetchElectionCatalog(ctx: RunContext): Promise<readonly TxSosElection[] | null> {
  const versionPage = await fetchPage(ctx, SOURCE, TX_SOS_VERSION_URL);
  if (versionPage === null) return null;
  const version = parseTxVersion(versionPage.bytes);
  const constantsPage = await fetchPage(
    ctx,
    SOURCE,
    `${TX_SOS_DATA_BASE}/ElectionConstants_${version}.json`,
  );
  if (constantsPage === null) return null;
  return parseTxElectionConstants(constantsPage.bytes);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'TX',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const elections = await fetchElectionCatalog(ctx);
    if (elections === null || elections.length === 0) return null;
    return [...new Set(elections.map((e) => e.date))].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await fetchElectionCatalog(ctx);
    if (elections === null) return null;
    const onDate = elections.filter((e) => e.date === date);
    if (onDate.length === 0) return null;
    let first: StoredExport | null = null;
    for (const election of onDate) {
      const verPage = await fetchPage(
        ctx,
        SOURCE,
        `${TX_SOS_DATA_BASE}/election/${election.id}/Version.json`,
      );
      if (verPage === null) continue;
      const ver = parseTxVersion(verPage.bytes);
      const stored = await downloadExport(ctx, SOURCE, {
        date,
        url: `${TX_SOS_DATA_BASE}/election/${election.id}/${ver}/County.json`,
        fileName: `${election.id}-county.json`,
        previous,
      });
      first ??= stored;
    }
    return first;
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseTxCountyJson(raw));
  },
};
