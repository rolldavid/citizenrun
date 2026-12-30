// The FEC candidate master `cn<yy>` (12b `fec-cn`), read for candidates (PIPE-adapter-fec): every
// candidate who filed a Statement of Candidacy. Pipe-delimited with no header line; its 15 columns
// are CN_COLUMNS, as the FEC's header file `cn_header_file.csv` lists them, and a line with another
// count fails the file. The address columns (CAND_ST1, CAND_ST2, CAND_CITY, CAND_ST, CAND_ZIP) are
// never read into a variable (D-084): only the first seven columns are taken from a line.
import { FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { bulkLines } from './bulk-zip.ts';
import { bulkZipUrl, downloadCycleZip, storedBody } from './bulk-fetch.ts';
import { parseCycle, runCycle } from './cycle.ts';
import { LOADED_STATES, byteOrder, fecCandidateRow, sameCandidacy } from './row.ts';
import { fecParty } from './status-map.ts';

/** The source id of the candidate master's rows. */
export const FEC_SOURCE_ID = 'fec';

/** The columns of `cn<yy>`, in file order (https://www.fec.gov/files/bulk-downloads/data_dictionaries/cn_header_file.csv). */
export const CN_COLUMNS = [
  'CAND_ID',
  'CAND_NAME',
  'CAND_PTY_AFFILIATION',
  'CAND_ELECTION_YR',
  'CAND_OFFICE_ST',
  'CAND_OFFICE',
  'CAND_OFFICE_DISTRICT',
  'CAND_ICI',
  'CAND_STATUS',
  'CAND_PCC',
  'CAND_ST1',
  'CAND_ST2',
  'CAND_CITY',
  'CAND_ST',
  'CAND_ZIP',
] as const;

/** The candidate master's URL for a cycle. */
export function candidateMasterUrl(cycle: number): string {
  return bulkZipUrl('cn', cycle);
}

/** The columns of one line that are ever read: none of them is an address. */
export type CandidateMasterRecord = {
  readonly candidateId: string;
  readonly name: string;
  readonly partyCode: string;
  readonly electionYear: number | null;
  readonly officeState: string;
  readonly office: string;
  readonly district: string;
  /** `CAND_STATUS` (`C`, `F`, `N`, `P`), kept so status `N` is never upgraded to statutory `C`. */
  readonly status?: string | null | undefined;
  /** `CAND_PCC` (principal campaign committee id), kept for cross-cycle link matching only. */
  readonly principalCommitteeId?: string | null | undefined;
};

/**
 * Returns true ONLY when the candidate master explicitly records statutory candidate status `'C'`.
 * Having a principal campaign committee (`principalCommitteeId`) NEVER upgrades status `'N'` to `'C'`.
 */
export function isStatutoryCandidateRecord(
  record: Pick<CandidateMasterRecord, 'status' | 'principalCommitteeId'>,
): boolean {
  return (record.status ?? '').trim().toUpperCase() === 'C';
}

/**
 * Every line of a candidate master body (the zip as downloaded, or its text member). A line with
 * another number of fields than CN_COLUMNS, or an HTML page, fails the file with FilingFormatError.
 */
export function readCandidateMaster(raw: Uint8Array): CandidateMasterRecord[] {
  const records: CandidateMasterRecord[] = [];
  for (const line of bulkLines(raw)) {
    const fields = line.split('|');
    if (fields.length !== CN_COLUMNS.length) {
      throw new FilingFormatError('a line of the candidate master does not have 15 fields');
    }
    const year = (fields[3] ?? '').trim();
    const status = (fields[8] ?? '').trim();
    const pcc = (fields[9] ?? '').trim();
    records.push({
      candidateId: (fields[0] ?? '').trim(),
      name: (fields[1] ?? '').trim(),
      partyCode: (fields[2] ?? '').trim(),
      electionYear: /^\d{4}$/u.test(year) ? Number(year) : null,
      officeState: (fields[4] ?? '').trim(),
      office: (fields[5] ?? '').trim(),
      district: (fields[6] ?? '').trim(),
      ...(status !== '' ? { status } : {}),
      ...(pcc !== '' ? { principalCommitteeId: pcc } : {}),
    });
  }
  return records;
}

/** House or Senate, from the candidate id's first letter; null for a presidential or malformed id. */
export function kindOf(candidateId: string): 'H' | 'S' | null {
  const kind = candidateId.charAt(0);
  return kind === 'H' || kind === 'S' ? kind : null;
}

/**
 * Pure: the candidate master's House and Senate rows of the cycle year Y, for the 50 states and DC.
 * A presidential row, a territory's row and a row of another election year are skipped and not
 * counted; a row with no name or a malformed id counts in `errors`.
 */
export function parseCandidateMaster(raw: Uint8Array, parse: ParseContext): ParseResult {
  const cycle = parseCycle(parse);
  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  let errors = 0;
  for (const record of readCandidateMaster(raw)) {
    const kind = kindOf(record.candidateId);
    if (kind === null || !LOADED_STATES.has(record.officeState) || record.electionYear !== cycle) {
      continue;
    }
    if (record.partyCode !== '') {
      partyLabels.add(record.partyCode);
    }
    const built = fecCandidateRow(
      {
        candId: record.candidateId,
        kind,
        state: record.officeState,
        district: record.district,
        name: record.name,
        partyCode: record.partyCode,
        filedOn: null,
      },
      FEC_SOURCE_ID,
      cycle,
      parse,
    );
    if (built.kind === 'error') {
      errors++;
      continue;
    }
    const seen = filings.get(built.key);
    if (seen === undefined) {
      filings.set(built.key, built.filing);
    } else if (!sameCandidacy(seen.row, built.filing.row)) {
      // One key, two different rows: the first is kept and the copy that disagrees is counted.
      errors++;
    }
  }
  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
  };
}

/** What two sources say about one candidate's contest: office, state, district (House only) and party. */
export type CandidateFacts = {
  readonly kind: 'H' | 'S';
  readonly state: string;
  readonly district: string | null;
  readonly party: string | null;
};

/** The facts of a House or Senate candidate, with the district kept only for the House. */
export function candidateFacts(input: {
  kind: 'H' | 'S';
  state: string;
  district: string;
  partyCode: string;
}): CandidateFacts {
  const district = input.district.trim();
  return {
    kind: input.kind,
    state: input.state.trim(),
    district: input.kind === 'H' && district !== '' ? district : null,
    party: fecParty(input.partyCode),
  };
}

/** True when two sources agree on office, state, district and party (R2). */
export function sameFacts(a: CandidateFacts, b: CandidateFacts): boolean {
  return (
    a.kind === b.kind && a.state === b.state && a.district === b.district && a.party === b.party
  );
}

/**
 * The House and Senate candidates by candidate id, for the Forms 2 and the OpenFEC check: those of
 * the election year `cycle`, or every one when `cycle` is null.
 */
export function candidateIndex(
  records: readonly CandidateMasterRecord[],
  cycle: number | null,
): Map<string, CandidateFacts> {
  const index = new Map<string, CandidateFacts>();
  for (const record of records) {
    const kind = kindOf(record.candidateId);
    if (
      kind === null ||
      (cycle !== null && record.electionYear !== cycle) ||
      index.has(record.candidateId)
    ) {
      continue;
    }
    index.set(
      record.candidateId,
      candidateFacts({
        kind,
        state: record.officeState,
        district: record.district,
        partyCode: record.partyCode,
      }),
    );
  }
  return index;
}

/**
 * True when a newly downloaded cycle candidate master would abruptly drop an existing cycle roster
 * (e.g. an empty or almost-empty early file when switching from the prior period's file).
 */
export function shouldHoldEarlyCycleMaster(input: {
  readonly previousUrl: string;
  readonly currentUrl: string;
  readonly cycle: number;
  readonly previousCandidates: number;
  readonly currentCandidates: number;
}): boolean {
  if (input.previousCandidates <= 0) return false;
  if (input.currentCandidates === 0) return true;
  const switchedToNewCycleFile =
    input.previousUrl === bulkZipUrl('cn', input.cycle - 2) &&
    input.currentUrl === bulkZipUrl('cn', input.cycle);
  if (switchedToNewCycleFile && input.currentCandidates * 2 < input.previousCandidates) {
    return true;
  }
  return false;
}

/**
 * The fetch of the candidate master: the run's cycle file, or the current period's while the
 * cycle's is not posted, downloaded with the stored validators. Holds removals when an early
 * cycle file is empty or drops over half of the prior cycle roster so existing registrations are
 * preserved.
 */
export async function fetchCandidateMaster(ctx: AdapterContext): Promise<RawSnapshot | null> {
  const cycle = runCycle(ctx.run.now);
  const snapshot = await downloadCycleZip(ctx.run, {
    source: FEC_SOURCE_ID,
    prefix: 'cn',
    cycle,
    previous: ctx.previous,
  });
  if (snapshot === null || ctx.previous === null) {
    return snapshot;
  }
  const previousBytes = await storedBody(ctx.run.bucket, ctx.previous.rawKey);
  const currentBytes = await storedBody(ctx.run.bucket, snapshot.bodyKey);
  if (previousBytes === null || currentBytes === null) {
    return snapshot;
  }
  let previousCandidates: number;
  let currentCandidates: number;
  try {
    previousCandidates = candidateIndex(readCandidateMaster(previousBytes), cycle).size;
    currentCandidates = candidateIndex(readCandidateMaster(currentBytes), cycle).size;
  } catch (error) {
    if (error instanceof FilingFormatError) {
      return snapshot;
    }
    throw error;
  }
  if (
    shouldHoldEarlyCycleMaster({
      previousUrl: ctx.previous.url,
      currentUrl: snapshot.url,
      cycle,
      previousCandidates,
      currentCandidates,
    })
  ) {
    ctx.run.log.warn('fec.early_cycle_file_held', {
      cycle,
      previousCandidates,
      currentCandidates,
      holdDays: 1,
    });
    return null;
  }
  return snapshot;
}
