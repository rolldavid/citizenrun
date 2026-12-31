// Connecticut's Election Management System public results (`ct-ctems-results`): the Secretary of
// the State's current reporting application (`ctemspublic.tgstg.net/ng-app/data/`). Each election
// publishes a `Version.json` pointing to a versioned folder holding `Lookupdata.json` and
// `Electiondata.json`. Candidate home addresses (`AD`) and unused personal fields are discarded
// immediately on read and are never stored in the export bucket. Cross-endorsed candidates on
// multiple party lines are summed by candidate name while keeping their primary party line.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { ExportSidecarSchema, exportKey, storedFileName } from './store.ts';
import { cleanCell, decodeText, fetchPage, parseJsonPayload, sortTallies } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ct-ctems-results'] as const;

const SOURCE_ID = 'ct-ctems-results' as ResultsSourceId;
const CTEMS_BASE_URL = 'https://ctemspublic.tgstg.net/ng-app/data';
export const CTEMS_ELECTIONS_URL = `${CTEMS_BASE_URL}/Elections.json`;
export const CTEMS_HISTORY_FROM = '2026-01-01';

const ElectionsEntrySchema = z.object({
  ID: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  Name: z.string(),
});

const VersionSchema = z.object({
  Version: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
});

export type CtemsElection = {
  readonly id: string;
  readonly date: string;
  readonly label: string;
};

export type SanitizedCtemsOffice = {
  readonly ID: string;
  readonly NM: string;
  readonly OT: string;
  readonly D: string;
};

export type SanitizedCtemsParty = {
  readonly CD: string;
  readonly NM: string;
};

export type SanitizedCtemsCandidate = {
  readonly NM: string;
  readonly P: string;
};

export type SanitizedCtemsLookup = {
  readonly election: {
    readonly ID: string;
    readonly NM: string;
    readonly DT: string;
    readonly ET: string;
    readonly P: string;
  };
  readonly townIds: Readonly<Record<string, string>>;
  readonly officeList: readonly SanitizedCtemsOffice[];
  readonly partyIds: Readonly<Record<string, SanitizedCtemsParty>>;
  readonly candidateIds: Readonly<Record<string, SanitizedCtemsCandidate>>;
};

export type SanitizedCtemsElectionData = {
  readonly reports: {
    readonly IR?: string;
    readonly IO?: string;
  };
  readonly townStatus: Readonly<Record<string, { readonly TS: string }>>;
  readonly townVotes: Readonly<
    Record<
      string,
      Readonly<Record<string, readonly Readonly<Record<string, { readonly V: string }>>[]>>
    >
  >;
  readonly stateVotes: Readonly<
    Record<string, readonly Readonly<Record<string, { readonly V: string }>>[]>
  >;
};

export type SanitizedCtemsSnapshot = {
  readonly electionId: string;
  readonly version: string;
  readonly lookup: SanitizedCtemsLookup;
  readonly electionData: SanitizedCtemsElectionData;
};

export type StoredCtemsBundle = {
  readonly format: 'ctems-sanitized-v1';
  readonly elections: readonly SanitizedCtemsSnapshot[];
};

export function ctemsVersionUrl(electionId: string): string {
  return `${CTEMS_BASE_URL}/election/${encodeURIComponent(electionId)}/Version.json`;
}

export function ctemsLookupUrl(electionId: string, version: string): string {
  return `${CTEMS_BASE_URL}/election/${encodeURIComponent(electionId)}/${encodeURIComponent(version)}/Lookupdata.json`;
}

export function ctemsElectionDataUrl(electionId: string, version: string): string {
  return `${CTEMS_BASE_URL}/election/${encodeURIComponent(electionId)}/${encodeURIComponent(version)}/Electiondata.json`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

/** Parses CTEMS `Elections.json` entries (`MM/DD/YYYY -- <label>`) into sorted dates and IDs. */
export function parseCtemsElections(raw: Uint8Array): readonly CtemsElection[] {
  const json = parseJsonPayload(SOURCE_ID, raw);
  const parsed = z.array(ElectionsEntrySchema).safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the CTEMS elections listing has an unexpected shape');
  }
  const out: CtemsElection[] = [];
  for (const entry of parsed.data) {
    if (entry.ID === '') continue;
    const match = /^(?<m>\d{1,2})\/(?<d>\d{1,2})\/(?<y>\d{4})\s*--\s*(?<label>.+)$/u.exec(
      entry.Name.trim(),
    );
    if (match?.groups === undefined) continue;
    const year = match.groups['y'] ?? '';
    const month = (match.groups['m'] ?? '').padStart(2, '0');
    const day = (match.groups['d'] ?? '').padStart(2, '0');
    out.push({
      id: entry.ID,
      date: `${year}-${month}-${day}`,
      label: (match.groups['label'] ?? '').trim(),
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/** Parses CTEMS `Version.json` into a version string. */
export function parseCtemsVersion(raw: Uint8Array): string {
  const json = parseJsonPayload(SOURCE_ID, raw);
  const parsed = VersionSchema.safeParse(json);
  if (!parsed.success || parsed.data.Version === '') {
    throw new ResultsFormatError(SOURCE_ID, 'the CTEMS version file has an unexpected shape');
  }
  return parsed.data.Version;
}

/**
 * Strips all personal contact/address fields (including `AD`, `FN`, `LN`, `MN`) from CTEMS
 * `Lookupdata.json`, retaining only election metadata, towns, offices, parties, and candidate
 * display names with party codes.
 */
export function sanitizeCtemsLookup(rawLookup: unknown): SanitizedCtemsLookup {
  if (!isRecord(rawLookup)) {
    throw new ResultsFormatError(SOURCE_ID, 'the CTEMS lookup payload is not an object');
  }
  const rawElection = rawLookup['election'];
  if (!isRecord(rawElection)) {
    throw new ResultsFormatError(SOURCE_ID, 'the CTEMS lookup payload lacks election metadata');
  }
  const election = {
    ID: asString(rawElection['ID']),
    NM: asString(rawElection['NM']),
    DT: asString(rawElection['DT']),
    ET: asString(rawElection['ET']),
    P: asString(rawElection['P']),
  };

  const townIds: Record<string, string> = {};
  if (isRecord(rawLookup['townIds'])) {
    for (const [id, name] of Object.entries(rawLookup['townIds'])) {
      const clean = cleanCell(asString(name));
      if (clean !== '') townIds[id] = clean;
    }
  }

  const officeList: SanitizedCtemsOffice[] = [];
  if (Array.isArray(rawLookup['officeList'])) {
    for (const entry of rawLookup['officeList']) {
      if (!isRecord(entry)) continue;
      // Lookupdata wraps each office as `{ "<id>": { ID, NM, OT, D, ... } }`, or flat in sanitized form.
      const obj =
        typeof entry['ID'] === 'string' || typeof entry['NM'] === 'string'
          ? entry
          : Object.values(entry).find(isRecord);
      if (obj === undefined) continue;
      const id = asString(obj['ID']);
      const name = cleanCell(asString(obj['NM']));
      if (id === '' || name === '') continue;
      officeList.push({
        ID: id,
        NM: name,
        OT: asString(obj['OT']),
        D: asString(obj['D']),
      });
    }
  } else {
    throw new ResultsFormatError(SOURCE_ID, 'the CTEMS lookup payload lacks officeList');
  }

  const partyIds: Record<string, SanitizedCtemsParty> = {};
  if (isRecord(rawLookup['partyIds'])) {
    for (const [id, value] of Object.entries(rawLookup['partyIds'])) {
      if (!isRecord(value)) continue;
      partyIds[id] = {
        CD: asString(value['CD']),
        NM: cleanCell(asString(value['NM'])),
      };
    }
  }

  const candidateIds: Record<string, SanitizedCtemsCandidate> = {};
  if (isRecord(rawLookup['candidateIds'])) {
    for (const [id, value] of Object.entries(rawLookup['candidateIds'])) {
      if (!isRecord(value)) continue;
      const name = cleanCell(asString(value['NM'])).replace(/\s+/gu, ' ');
      if (name === '') continue;
      // Intentionally ignore `AD` (home street address) and all other contact fields.
      candidateIds[id] = {
        NM: name,
        P: asString(value['P']),
      };
    }
  } else {
    throw new ResultsFormatError(SOURCE_ID, 'the CTEMS lookup payload lacks candidateIds');
  }

  return { election, townIds, officeList, partyIds, candidateIds };
}

function sanitizeVoteList(
  value: unknown,
): readonly Readonly<Record<string, { readonly V: string }>>[] {
  if (!Array.isArray(value)) return [];
  const out: Record<string, { V: string }>[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const entry: Record<string, { V: string }> = {};
    for (const [candId, stats] of Object.entries(item)) {
      if (!isRecord(stats)) continue;
      entry[candId] = { V: asString(stats['V']) };
    }
    if (Object.keys(entry).length > 0) out.push(entry);
  }
  return out;
}

/** Retains only official-status flags and vote totals from CTEMS `Electiondata.json`. */
export function sanitizeCtemsElectionData(rawData: unknown): SanitizedCtemsElectionData {
  if (!isRecord(rawData)) {
    throw new ResultsFormatError(SOURCE_ID, 'the CTEMS election data payload is not an object');
  }
  const rawReports = isRecord(rawData['reports']) ? rawData['reports'] : {};
  const reports: { IR?: string; IO?: string } = {};
  if (rawReports['IR'] !== undefined) reports.IR = asString(rawReports['IR']);
  if (rawReports['IO'] !== undefined) reports.IO = asString(rawReports['IO']);

  const townStatus: Record<string, { TS: string }> = {};
  if (isRecord(rawData['townStatus'])) {
    for (const [townId, status] of Object.entries(rawData['townStatus'])) {
      if (!isRecord(status)) continue;
      townStatus[townId] = { TS: cleanCell(asString(status['TS'])) };
    }
  }

  const townVotes: Record<
    string,
    Record<string, readonly Readonly<Record<string, { readonly V: string }>>[]>
  > = {};
  if (isRecord(rawData['townVotes'])) {
    for (const [townId, offices] of Object.entries(rawData['townVotes'])) {
      if (!isRecord(offices)) continue;
      const cleanedOffices: Record<
        string,
        readonly Readonly<Record<string, { readonly V: string }>>[]
      > = {};
      for (const [officeId, votes] of Object.entries(offices)) {
        cleanedOffices[officeId] = sanitizeVoteList(votes);
      }
      townVotes[townId] = cleanedOffices;
    }
  }

  const stateVotes: Record<string, readonly Readonly<Record<string, { readonly V: string }>>[]> =
    {};
  if (isRecord(rawData['stateVotes'])) {
    for (const [officeId, votes] of Object.entries(rawData['stateVotes'])) {
      stateVotes[officeId] = sanitizeVoteList(votes);
    }
  } else {
    throw new ResultsFormatError(SOURCE_ID, 'the CTEMS election data payload lacks stateVotes');
  }

  return { reports, townStatus, townVotes, stateVotes };
}

function parseVoteCount(raw: string): number {
  const digits = raw.replaceAll(',', '').trim();
  if (digits === '') return 0;
  if (!/^\d{1,12}$/u.test(digits)) {
    throw new ResultsFormatError(SOURCE_ID, 'a CTEMS vote count is not a whole number');
  }
  return Number(digits);
}

function ctemsElectionKind(election: SanitizedCtemsLookup['election']): {
  readonly electionLabel: string;
  readonly primaryParty: string | null;
} {
  const et = election.ET.toUpperCase();
  const name = election.NM;
  if (et === 'P' || /\bprimary\b/iu.test(name)) {
    const party =
      /\bdemocratic\b/iu.test(name) || election.P.toUpperCase() === 'D'
        ? 'Democratic'
        : /\brepublican\b/iu.test(name) || election.P.toUpperCase() === 'R'
          ? 'Republican'
          : null;
    return { electionLabel: 'Primary', primaryParty: party };
  }
  if (et === 'S' || /\bspecial\b/iu.test(name)) {
    return { electionLabel: 'Special', primaryParty: null };
  }
  if (/\bmunicipal\b/iu.test(name)) {
    return { electionLabel: 'Municipal', primaryParty: null };
  }
  return { electionLabel: 'General', primaryParty: null };
}

function isWriteInParty(party: SanitizedCtemsParty | undefined): boolean {
  if (party === undefined) return false;
  return party.CD.toUpperCase() === 'WI' || /^write[- ]?ins?$/iu.test(party.NM);
}

function partyRank(partyName: string): number {
  const lower = partyName.toLowerCase();
  if (lower.startsWith('democrat') || lower.startsWith('republican')) return 2;
  return 1;
}

function normalizeCtemsOffice(
  office: SanitizedCtemsOffice,
  towns: readonly string[],
): {
  readonly contestName: string;
  readonly districtText: string | null;
  readonly jurisdictionText: string | null;
  readonly magnitude: number | null;
} {
  const rawName = office.NM.replace(/\s+/gu, ' ').trim();
  const distNum =
    office.D !== '' && /^\d+$/u.test(office.D) && Number(office.D) > 0
      ? String(Number(office.D))
      : null;

  if (office.OT === 'SW') {
    return { contestName: rawName, districtText: null, jurisdictionText: null, magnitude: 1 };
  }
  if (office.OT === 'C') {
    return {
      contestName: 'Representative in Congress',
      districtText: distNum ?? /\b(\d{1,2})\s*$/u.exec(rawName)?.[1] ?? null,
      jurisdictionText: null,
      magnitude: 1,
    };
  }
  if (office.OT === 'S') {
    return {
      contestName: 'State Senator',
      districtText: distNum ?? /\b(\d{1,2})\s*$/u.exec(rawName)?.[1] ?? null,
      jurisdictionText: null,
      magnitude: 1,
    };
  }
  if (office.OT === 'A') {
    return {
      contestName: 'State Representative',
      districtText: distNum ?? /\b(\d{1,3})\s*$/u.exec(rawName)?.[1] ?? null,
      jurisdictionText: null,
      magnitude: 1,
    };
  }
  if (office.OT === 'PD') {
    const trailing = /^Judge of Probate\s+0*(\d{1,2})(?:\s+(To Fill Vacancy.*))?$/iu.exec(rawName);
    const num = distNum ?? (trailing?.[1] ? String(Number(trailing[1])) : null);
    const vacancy = trailing?.[2] ? ` ${trailing[2].trim()}` : '';
    return {
      contestName: `Judge of Probate${vacancy}`,
      districtText: num,
      jurisdictionText: null,
      magnitude: 1,
    };
  }
  const singleTown = towns.length === 1 ? (towns[0] ?? null) : null;
  const isRegistrar = /^Registrars? of Voters\b/iu.test(rawName);
  return {
    contestName: rawName,
    districtText: singleTown,
    jurisdictionText: singleTown,
    magnitude: isRegistrar ? 2 : null,
  };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type CtemsBallotLine = {
  readonly candidateId: string;
  readonly partyCode: string | null;
  readonly partyName: string | null;
  readonly votes: number;
  readonly writeIn: boolean;
};

export type CtemsTownBallotLine = {
  readonly townId: string;
  readonly townName: string;
  readonly officeId: string;
  readonly officeName: string;
  readonly candidateId: string;
  readonly exactName: string;
  readonly normalizedName: string;
  readonly partyId: string;
  readonly partyCode: string | null;
  readonly partyName: string | null;
  readonly votes: number;
  readonly writeIn: boolean;
};

export type CtemsTownCandidateKeySummary = {
  readonly townId: string;
  readonly townName: string;
  readonly officeId: string;
  readonly officeName: string;
  readonly normalizedName: string;
  readonly exactNames: readonly string[];
  readonly totalVotes: number;
  readonly namedPartyCodes: readonly string[];
  readonly isMixedNamedParties: boolean;
  readonly ballotLines: readonly CtemsBallotLine[];
};

const CTEMS_QUESTION_OFFICE_RE = /\b(?:question|referendum|amendment|proposition)\b/iu;
const CTEMS_DIGIT_OR_CONTACT_NAME_RE = /(?:\d|@|https?:\/\/|www\.)/iu;

/** Named CTEMS party codes recognized as distinct partisan ballot designations (never personal affiliation). */
export const CTEMS_NAMED_PARTY_CODES: ReadonlySet<string> = new Set([
  'D',
  'R',
  'IND',
  'G',
  'WF',
  'WE',
  'BL',
  'CFW',
  'CGP',
]);

function normalizeCtemsCandidateName(name: string): string {
  return name.replace(/\s+/gu, ' ').trim().toLowerCase();
}

/**
 * Extracts every raw publisher ballot line from `townVotes` BEFORE fusion reduction, keeping
 * publisher candidate IDs, vote counts, and full party codebook codes (`D`, `R`, `IND`, `G`,
 * `WF`, `WE`, `BL`, `CFW`, `CGP`, `NonP`, `PC`, `WI`, or null for blank). Skips missing labels,
 * ballot questions/referenda/amendments, and blank/contact-like/digit-bearing labels.
 */
export function extractCtemsTownBallotLines(snapshot: {
  readonly lookup: SanitizedCtemsLookup;
  readonly electionData: SanitizedCtemsElectionData;
}): {
  readonly lines: readonly CtemsTownBallotLine[];
  readonly keys: readonly CtemsTownCandidateKeySummary[];
} {
  const { lookup, electionData } = snapshot;
  const officeById = new Map(lookup.officeList.map((o) => [o.ID, o]));
  const lines: CtemsTownBallotLine[] = [];

  for (const [townId, offices] of Object.entries(electionData.townVotes)) {
    const townName = lookup.townIds[townId]?.trim() ?? '';
    if (townName === '') continue;
    for (const [officeId, voteRows] of Object.entries(offices)) {
      const office = officeById.get(officeId);
      const officeName = office?.NM.replace(/\s+/gu, ' ').trim() ?? '';
      if (officeName === '' || CTEMS_QUESTION_OFFICE_RE.test(officeName)) continue;

      for (const entry of voteRows) {
        for (const [candId, stats] of Object.entries(entry)) {
          const candidate = lookup.candidateIds[candId];
          const exactName = candidate?.NM.replace(/\s+/gu, ' ').trim() ?? '';
          if (exactName === '' || CTEMS_DIGIT_OR_CONTACT_NAME_RE.test(exactName)) continue;
          const party = lookup.partyIds[candidate?.P ?? ''];
          const writeIn = isWriteInParty(party);
          const votes = parseVoteCount(stats.V);
          const partyCode = party !== undefined && party.CD.trim() !== '' ? party.CD.trim() : null;
          const partyName = party !== undefined && party.NM.trim() !== '' ? party.NM.trim() : null;

          lines.push({
            townId,
            townName,
            officeId,
            officeName,
            candidateId: candId,
            exactName,
            normalizedName: normalizeCtemsCandidateName(exactName),
            partyId: candidate?.P ?? '',
            partyCode,
            partyName,
            votes,
            writeIn,
          });
        }
      }
    }
  }

  lines.sort(
    (a, b) =>
      byteOrder(a.townId, b.townId) ||
      byteOrder(a.officeId, b.officeId) ||
      byteOrder(a.candidateId, b.candidateId),
  );

  const grouped = new Map<string, CtemsTownBallotLine[]>();
  for (const line of lines) {
    const key = `${line.townId}|${line.officeId}|${line.normalizedName}`;
    const list = grouped.get(key) ?? [];
    list.push(line);
    grouped.set(key, list);
  }

  const keys: CtemsTownCandidateKeySummary[] = [];
  for (const group of grouped.values()) {
    const first = group[0];
    if (first === undefined) continue;
    const exactNames = [...new Set(group.map((l) => l.exactName))].sort(byteOrder);
    const namedPartyCodes = [
      ...new Set(
        group
          .map((l) => l.partyCode)
          .filter((code): code is string => code !== null && CTEMS_NAMED_PARTY_CODES.has(code)),
      ),
    ].sort(byteOrder);
    keys.push({
      townId: first.townId,
      townName: first.townName,
      officeId: first.officeId,
      officeName: first.officeName,
      normalizedName: first.normalizedName,
      exactNames,
      totalVotes: group.reduce((sum, l) => sum + l.votes, 0),
      namedPartyCodes,
      isMixedNamedParties: namedPartyCodes.length >= 2,
      ballotLines: group.map((l) => ({
        candidateId: l.candidateId,
        partyCode: l.partyCode,
        partyName: l.partyName,
        votes: l.votes,
        writeIn: l.writeIn,
      })),
    });
  }

  keys.sort(
    (a, b) =>
      byteOrder(a.townId, b.townId) ||
      byteOrder(a.officeId, b.officeId) ||
      byteOrder(a.normalizedName, b.normalizedName),
  );

  return { lines, keys };
}

/** Parses one sanitized CTEMS election snapshot into `ContestTally` rows. */
export function parseCtemsSnapshot(snapshot: {
  readonly lookup: SanitizedCtemsLookup;
  readonly electionData: SanitizedCtemsElectionData;
}): readonly ContestTally[] {
  const { lookup, electionData } = snapshot;
  const { electionLabel, primaryParty } = ctemsElectionKind(lookup.election);

  // Map each officeId to the town names reporting votes for it (identifies town-level SM contests).
  const officeTowns = new Map<string, string[]>();
  for (const [townId, offices] of Object.entries(electionData.townVotes)) {
    const townName = lookup.townIds[townId];
    if (townName === undefined || townName === '') continue;
    for (const officeId of Object.keys(offices)) {
      const list = officeTowns.get(officeId) ?? [];
      list.push(townName);
      officeTowns.set(officeId, list);
    }
  }

  const tallies: ContestTally[] = [];
  for (const office of lookup.officeList) {
    const voteRows = electionData.stateVotes[office.ID];
    if (voteRows === undefined || voteRows.length === 0) continue;

    // Sum by candidate name across cross-endorsed party lines while retaining every raw publisher
    // ballot line (candidateId, partyCode, partyName, votes, writeIn) before reduction.
    const byCandidate = new Map<
      string,
      {
        votes: number;
        writeInOnly: boolean;
        bestParty: string | null;
        bestPartyVotes: number;
        bestPartyRank: number;
        ballotLines: CtemsBallotLine[];
      }
    >();

    for (const entry of voteRows) {
      for (const [candId, stats] of Object.entries(entry)) {
        const candidate = lookup.candidateIds[candId];
        if (candidate === undefined || candidate.NM === '') continue;
        const party = lookup.partyIds[candidate.P];
        const writeIn = isWriteInParty(party);
        const votes = parseVoteCount(stats.V);
        const partyCode = party !== undefined && party.CD.trim() !== '' ? party.CD.trim() : null;
        const partyName = !writeIn && party !== undefined && party.NM !== '' ? party.NM : null;
        const rawPartyName = party !== undefined && party.NM !== '' ? party.NM : null;
        const rank = partyName !== null ? partyRank(partyName) : 0;
        const ballotLine: CtemsBallotLine = {
          candidateId: candId,
          partyCode,
          partyName: rawPartyName,
          votes,
          writeIn,
        };

        const existing = byCandidate.get(candidate.NM);
        if (existing === undefined) {
          byCandidate.set(candidate.NM, {
            votes,
            writeInOnly: writeIn,
            bestParty: partyName,
            bestPartyVotes: partyName !== null ? votes : -1,
            bestPartyRank: rank,
            ballotLines: [ballotLine],
          });
        } else {
          existing.votes += votes;
          existing.writeInOnly = existing.writeInOnly && writeIn;
          existing.ballotLines.push(ballotLine);
          if (
            partyName !== null &&
            (votes > existing.bestPartyVotes ||
              (votes === existing.bestPartyVotes && rank > existing.bestPartyRank) ||
              (votes === existing.bestPartyVotes &&
                rank === existing.bestPartyRank &&
                (existing.bestParty === null || byteOrder(partyName, existing.bestParty) < 0)))
          ) {
            existing.bestParty = partyName;
            existing.bestPartyVotes = votes;
            existing.bestPartyRank = rank;
          }
        }
      }
    }

    if (byCandidate.size === 0) continue;

    const normalized = normalizeCtemsOffice(office, officeTowns.get(office.ID) ?? []);
    const candidates = [...byCandidate.entries()]
      .map(([name, info]) => ({
        name,
        partyText: info.bestParty,
        votes: info.votes,
        writeIn: info.writeInOnly,
        ballotLines: [...info.ballotLines].sort(
          (a, b) =>
            byteOrder(a.candidateId, b.candidateId) ||
            byteOrder(a.partyCode ?? '', b.partyCode ?? ''),
        ),
      }))
      .sort((a, b) => byteOrder(a.name, b.name));

    tallies.push({
      contestName: normalized.contestName,
      jurisdictionText: normalized.jurisdictionText,
      districtText: normalized.districtText,
      partyText: primaryParty,
      electionLabel,
      magnitude: normalized.magnitude,
      candidates,
      writeInTotal: 0,
    });
  }

  return sortTallies(tallies);
}

function readSnapshots(raw: Uint8Array): readonly SanitizedCtemsSnapshot[] {
  const json = parseJsonPayload(SOURCE_ID, raw);
  if (!isRecord(json)) {
    throw new ResultsFormatError(SOURCE_ID, 'the stored CTEMS export is not a JSON object');
  }
  if (Array.isArray(json['elections'])) {
    return json['elections'].map((entry): SanitizedCtemsSnapshot => {
      if (!isRecord(entry)) {
        throw new ResultsFormatError(SOURCE_ID, 'a CTEMS election entry is not an object');
      }
      return {
        electionId: asString(entry['electionId']),
        version: asString(entry['version']),
        lookup: sanitizeCtemsLookup(entry['lookup']),
        electionData: sanitizeCtemsElectionData(entry['electionData']),
      };
    });
  }
  if (isRecord(json['lookup']) && isRecord(json['electionData'])) {
    return [
      {
        electionId: asString(json['electionId']),
        version: asString(json['version']),
        lookup: sanitizeCtemsLookup(json['lookup']),
        electionData: sanitizeCtemsElectionData(json['electionData']),
      },
    ];
  }
  throw new ResultsFormatError(SOURCE_ID, 'the stored CTEMS export has an unknown layout');
}

/** Parses stored CTEMS JSON bytes into sorted `ContestTally` rows. */
export function parseCtemsPayload(raw: Uint8Array): readonly ContestTally[] {
  const snapshots = readSnapshots(raw);
  const tallies: ContestTally[] = [];
  for (const snapshot of snapshots) {
    tallies.push(...parseCtemsSnapshot(snapshot));
  }
  return sortTallies(tallies);
}

/**
 * True when every election snapshot in the stored CTEMS export reports official status (`IO: True`)
 * and every town's status prints Official (never Unofficial).
 */
export function isCtemsOfficial(raw: Uint8Array): boolean {
  let snapshots: readonly SanitizedCtemsSnapshot[];
  try {
    snapshots = readSnapshots(raw);
  } catch {
    return false;
  }
  if (snapshots.length === 0) return false;
  for (const snapshot of snapshots) {
    if ((snapshot.electionData.reports.IO ?? '').toLowerCase() !== 'true') {
      return false;
    }
    const statuses = Object.values(snapshot.electionData.townStatus);
    if (statuses.length === 0) return false;
    for (const status of statuses) {
      const ts = status.TS.toLowerCase();
      if (!ts.includes('official') || ts.includes('unofficial')) {
        return false;
      }
    }
  }
  return true;
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly CtemsElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly CtemsElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, ctCtemsResults, CTEMS_ELECTIONS_URL).then((page) =>
      page === null ? null : parseCtemsElections(page.bytes),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

export const ctCtemsResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'CT',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const elections = await runElections(ctx);
    if (elections === null) return null;
    return [...new Set(elections.map((e) => e.date))]
      .filter((date) => date >= CTEMS_HISTORY_FROM)
      .sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const listed = await runElections(ctx);
    if (listed === null) {
      throw new ResultsFetchError(SOURCE_ID, 'elections_list_not_found');
    }
    const matching = listed.filter((entry) => entry.date === date);
    if (matching.length === 0) return null;

    const snapshots: SanitizedCtemsSnapshot[] = [];
    for (const entry of matching) {
      const verPage = await fetchPage(ctx, ctCtemsResults, ctemsVersionUrl(entry.id));
      if (verPage === null) return null;
      const version = parseCtemsVersion(verPage.bytes);
      const [lookupPage, dataPage] = await Promise.all([
        fetchPage(ctx, ctCtemsResults, ctemsLookupUrl(entry.id, version)),
        fetchPage(ctx, ctCtemsResults, ctemsElectionDataUrl(entry.id, version)),
      ]);
      if (lookupPage === null || dataPage === null) return null;
      snapshots.push({
        electionId: entry.id,
        version,
        lookup: sanitizeCtemsLookup(parseJsonPayload(SOURCE_ID, lookupPage.bytes)),
        electionData: sanitizeCtemsElectionData(parseJsonPayload(SOURCE_ID, dataPage.bytes)),
      });
    }

    const bundle: StoredCtemsBundle = {
      format: 'ctems-sanitized-v1',
      elections: snapshots,
    };
    const bytes = Buffer.from(JSON.stringify(bundle), 'utf8');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const firstMatch = matching[0];
    if (firstMatch === undefined) return null;
    const primaryUrl = ctemsVersionUrl(firstMatch.id);
    const verifiedAt = ctx.now.toISOString();

    if (previous !== null && previous.sha256 === sha256) {
      await ctx.bucket.putJson(
        `${previous.objectKey}.json`,
        {
          url: previous.url,
          fetched_at: previous.fetchedAt,
          verified_at: verifiedAt,
          sha256: previous.sha256,
          etag: previous.etag,
          last_modified: previous.lastModified,
          bytes: bytes.byteLength,
        },
        ExportSidecarSchema,
      );
      return null;
    }

    const idsPart = matching.map((entry) => entry.id).join('-');
    const key = exportKey(ctCtemsResults, date, ctx.today, storedFileName(`ctems-${idsPart}.json`));
    const written = await ctx.bucket.putBytes(key, bytes, 'application/json');
    await ctx.bucket.putJson(
      `${key}.json`,
      {
        url: primaryUrl,
        fetched_at: verifiedAt,
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: bytes.byteLength,
      },
      ExportSidecarSchema,
    );
    return {
      date,
      objectKey: key,
      url: primaryUrl,
      sha256: written.sha256,
      etag: null,
      lastModified: null,
      fetchedAt: verifiedAt,
    };
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseCtemsPayload(raw));
  },

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(() => isCtemsOfficial(raw));
  },
};

export const SOURCE: StateResultsSource = ctCtemsResults;
export { decodeText };
