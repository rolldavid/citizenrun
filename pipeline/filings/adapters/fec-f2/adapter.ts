// The FEC Forms 2 adapter `fec-f2` (PIPE-adapter-fec): House and Senate Statements of Candidacy
// for the upcoming cycle (plus any dated odd-year Congressional special election).
//
// With FEC_API_KEY set, `fetch` reads every House and Senate Form 2 (electronic and paper)
// received since the day after the last general election from OpenFEC `/v1/filings/`, keeping the
// newest filing per candidate and election year and joining district and fallback party/state/name
// from the nightly candidate master (`cn<yy>`) by candidate id. Without a key, `fetch` falls back
// to the e-filing RSS feed's last seven days and each filing's posted `.fec` file (posted.ts: the
// posted file with its e-filing zip fallback; 12b 1.7 rule 2), carrying forward cycle parts from
// the previous snapshot so candidates do not drop out after seven days.
//
// In both paths, a candidate already listed in the nightly candidate master for the current cycle
// (`electionYear === cycle`) is labelled `in_master`, gives no row, and is counted as agreeing or
// conflicting with the master (R2: a conflict is counted, never resolved); a candidate listed only
// under a prior cycle (e.g. 2026 in `cn26.zip` before `cn28.zip` posts) is labelled `new` and
// gives the same `committee_registered` row the candidate master would.
//
// The snapshot body is one JSON line per part, sorted deterministically so `parse` is pure. Posted
// `.fec` parts hold mailing addresses and live only under `raw/filings/`; OpenFEC parts keep only
// public candidacy fields.
import { z } from 'zod';
import { repoRoot } from '../../../lib/paths.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { postedFilingUrl } from '../../../money/posted.ts';
import { loadFecMapping } from '../../../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../../../sources/fec-raw/mapping.ts';
import { joinNameColumns } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { newestBulkCopy, storedBody } from '../fec/bulk-fetch.ts';
import {
  FEC_SOURCE_ID,
  candidateFacts,
  candidateIndex,
  kindOf,
  readCandidateMaster,
  sameFacts,
} from '../fec/candidate-master.ts';
import type { CandidateFacts, CandidateMasterRecord } from '../fec/candidate-master.ts';
import { resolveFecSpecialOffice } from '../fec/contest-map.ts';
import { cycleStartDate, parseCycle, runCycle } from '../fec/cycle.ts';
import { openFecForm2Filings, openFecForm2FilingsUrl } from '../fec/openfec-check.ts';
import type { OpenFecDiagnostic, OpenFecForm2Filing } from '../fec/openfec-check.ts';
import { LOADED_STATES, byteOrder, fecCandidateRow, sameCandidacy } from '../fec/row.ts';
import { fecParty } from '../fec/status-map.ts';
import { f2Facts, f2Office } from './contest-map.ts';
import { readF2Line } from './f2-line.ts';
import { readPostedForm2 } from './posted.ts';
import { F2_FEED_URL, readF2Feed } from './rss.ts';
import type { F2FeedItem } from './rss.ts';

export const FEC_F2_SOURCE_ID = 'fec-f2';

/** A part's label: the candidate master for the cycle did not list the candidate (`new`) or did (`in_master`). */
export type F2Label = 'new' | 'in_master';

/** One posted `.fec` Form 2 of the snapshot body. */
export type F2Part = { readonly url: string; readonly label: F2Label; readonly body: Uint8Array };

/** One OpenFEC Form 2 filing of the snapshot body (electronic or paper; no personal contact fields). */
export type F2ApiPart = {
  readonly kind: 'openfec';
  readonly label: F2Label;
  readonly candidateId: string;
  readonly name: string;
  readonly office: 'H' | 'S';
  readonly state: string;
  readonly district: string;
  readonly partyCode: string;
  readonly electionYear: number | null;
  readonly receiptDate: string | null;
  readonly fileNumber: number | null;
  readonly subId: string | null;
  readonly meansFiled: string | null;
};

/** Either snapshot line representation: a posted `.fec` file or an OpenFEC Form 2 record. */
export type F2SnapshotPart = F2Part | F2ApiPart;

const PartLineSchema = z.strictObject({
  url: z.string().regex(/^https:\/\/docquery\.fec\.gov\/dcdev\/posted\/[1-9]\d{0,9}\.fec$/u),
  label: z.enum(['new', 'in_master']),
  body: z.string().max(10_000_000),
});

const ApiPartLineSchema = z.strictObject({
  kind: z.literal('openfec'),
  label: z.enum(['new', 'in_master']),
  candidate_id: z.string().max(20),
  name: z.string().max(300),
  office: z.enum(['H', 'S']),
  state: z.string().max(10),
  district: z.string().max(10),
  party_code: z.string().max(20),
  election_year: z.number().int().min(1900).max(2200).nullable(),
  receipt_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/u)
    .nullable(),
  file_number: z.number().int().positive().nullable(),
  sub_id: z.string().max(64).nullable(),
  means_filed: z.string().max(32).nullable(),
});

const FILE_NUMBER = /\/([1-9]\d{0,9})\.fec$/u;
const HOUSE_CAND_ID_PARTS = /^H[0-9]([A-Z]{2})(\d{2})\d{3}$/u;
const CAND_ID_STATE = /^[HS][0-9]([A-Z]{2})[A-Z0-9]{5}$/u;

function isApiPart(part: F2SnapshotPart): part is F2ApiPart {
  return 'kind' in part;
}

function apiPartSortKey(part: F2ApiPart): string {
  return [
    part.candidateId,
    part.electionYear === null ? '' : String(part.electionYear),
    part.receiptDate ?? '',
    part.fileNumber === null ? '' : String(part.fileNumber).padStart(12, '0'),
    part.subId ?? '',
  ].join('|');
}

/** Pure and deterministic: the snapshot body of posted `.fec` parts, one JSON line each, sorted by URL. */
export function combineF2Parts(parts: readonly F2Part[]): Uint8Array {
  const lines = [...parts]
    .sort((a, b) => byteOrder(a.url, b.url))
    .map(
      (part) =>
        `${JSON.stringify({ url: part.url, label: part.label, body: Buffer.from(part.body).toString('base64') })}\n`,
    );
  return Buffer.from(lines.join(''), 'utf8');
}

/** Pure and deterministic: the snapshot body of OpenFEC Form 2 parts, one JSON line each, sorted deterministically. */
export function combineF2ApiParts(parts: readonly F2ApiPart[]): Uint8Array {
  const lines = [...parts]
    .sort((a, b) => byteOrder(apiPartSortKey(a), apiPartSortKey(b)))
    .map(
      (part) =>
        `${JSON.stringify({
          kind: 'openfec',
          label: part.label,
          candidate_id: part.candidateId,
          name: part.name,
          office: part.office,
          state: part.state,
          district: part.district,
          party_code: part.partyCode,
          election_year: part.electionYear,
          receipt_date: part.receiptDate,
          file_number: part.fileNumber,
          sub_id: part.subId,
          means_filed: part.meansFiled,
        })}\n`,
    );
  return Buffer.from(lines.join(''), 'utf8');
}

/** Every line of a snapshot body (posted `.fec` parts and/or OpenFEC parts); any invalid line fails the body. */
export function splitF2Snapshot(raw: Uint8Array): F2SnapshotPart[] {
  const text = Buffer.from(raw).toString('utf8');
  const parts: F2SnapshotPart[] = [];
  for (const line of text.split('\n')) {
    if (line === '') {
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new FilingFormatError('a line of the body is not a posted Form 2');
    }
    if (
      typeof value === 'object' &&
      value !== null &&
      'kind' in value &&
      value.kind === 'openfec'
    ) {
      const parsed = ApiPartLineSchema.safeParse(value);
      if (!parsed.success) {
        throw new FilingFormatError('a line of the body is not a valid OpenFEC Form 2');
      }
      parts.push({
        kind: 'openfec',
        label: parsed.data.label,
        candidateId: parsed.data.candidate_id,
        name: parsed.data.name,
        office: parsed.data.office,
        state: parsed.data.state,
        district: parsed.data.district,
        partyCode: parsed.data.party_code,
        electionYear: parsed.data.election_year,
        receiptDate: parsed.data.receipt_date,
        fileNumber: parsed.data.file_number,
        subId: parsed.data.sub_id,
        meansFiled: parsed.data.means_filed,
      });
      continue;
    }
    const parsed = PartLineSchema.safeParse(value);
    if (!parsed.success) {
      throw new FilingFormatError('a line of the body is not a posted Form 2');
    }
    parts.push({
      url: parsed.data.url,
      label: parsed.data.label,
      body: new Uint8Array(Buffer.from(parsed.data.body, 'base64')),
    });
  }
  return parts;
}

/** The posted `.fec` parts of a snapshot body; a line that is not a posted Form 2 fails the body. */
export function splitF2Parts(raw: Uint8Array): F2Part[] {
  const all = splitF2Snapshot(raw);
  const parts: F2Part[] = [];
  for (const part of all) {
    if (isApiPart(part)) {
      throw new FilingFormatError('a line of the body is not a posted Form 2');
    }
    parts.push(part);
  }
  return parts;
}

function fileNumberOf(url: string): number {
  return Number(FILE_NUMBER.exec(url)?.[1] ?? '0');
}

function compareRecencyDesc(
  a: {
    readonly receiptDate: string | null;
    readonly fileNumber: number | null;
    readonly subId: string | null;
  },
  b: {
    readonly receiptDate: string | null;
    readonly fileNumber: number | null;
    readonly subId: string | null;
  },
): number {
  const aDate = a.receiptDate ?? '';
  const bDate = b.receiptDate ?? '';
  if (aDate !== bDate) {
    return aDate > bDate ? -1 : 1;
  }
  const aNum = a.fileNumber ?? -1;
  const bNum = b.fileNumber ?? -1;
  if (aNum !== bNum) {
    return bNum - aNum;
  }
  const aSub = a.subId ?? '';
  const bSub = b.subId ?? '';
  if (aSub !== bSub) {
    return aSub > bSub ? -1 : 1;
  }
  return 0;
}

function compareSnapshotPartDesc(a: F2SnapshotPart, b: F2SnapshotPart): number {
  if (isApiPart(a) && isApiPart(b)) {
    return compareRecencyDesc(a, b);
  }
  if (!isApiPart(a) && !isApiPart(b)) {
    return fileNumberOf(b.url) - fileNumberOf(a.url);
  }
  return isApiPart(a) ? -1 : 1;
}

let mappingCache: FecMapping | null = null;

/** The fecfile mapping, read once from the repository: a repository file, so `parse` stays deterministic. */
function defaultMapping(): FecMapping {
  mappingCache ??= loadFecMapping(repoRoot());
  return mappingCache;
}

type NormalizedF2Row = {
  readonly candidateId: string;
  readonly kind: 'H' | 'S';
  readonly state: string;
  readonly district: string;
  readonly name: string;
  readonly partyCode: string;
  readonly electionYear: number | null;
  readonly filedOn: string | null;
};

function decodeSnapshotPart(
  part: F2SnapshotPart,
  mapping: FecMapping,
): NormalizedF2Row | 'error' | 'withheld' {
  if (isApiPart(part)) {
    const kind = part.office;
    if (part.candidateId.charAt(0) !== kind || !/^[A-Z]{2}$/u.test(part.state)) {
      return 'withheld';
    }
    return {
      candidateId: part.candidateId,
      kind,
      state: part.state,
      district: part.district,
      name: part.name,
      partyCode: part.partyCode,
      electionYear: part.electionYear,
      filedOn: part.receiptDate,
    };
  }
  const record = readF2Line(part.body, mapping);
  if ('error' in record) {
    return 'error';
  }
  const office = f2Office(record);
  if (office === null) {
    return 'withheld';
  }
  const name = joinNameColumns({
    last: record.lastName,
    first: record.firstName,
    middle: record.middleName,
    suffix: record.suffix,
  });
  return {
    candidateId: record.candidateId,
    kind: office.kind,
    state: office.state,
    district: office.district,
    name: name ?? '',
    partyCode: record.partyCode,
    electionYear: record.electionYear,
    filedOn: record.dateSigned,
  };
}

/**
 * Pure: the rows of the Forms 2 labelled `new`, House and Senate of the 50 states and DC whose
 * election year is the cycle year (or `cycle - 1` when `parse.elections` holds a dated special
 * election for that seat). Of several Forms 2 of one candidate and election year (an original and
 * its amendments), the newest is read. A part whose F2 line cannot be read, or that names no
 * candidate, counts in `errors`. Every other Form 2 that gives no row (its candidate in the master
 * for the cycle, a superseded version, another office, state or cycle) counts in `withheld`.
 */
export function parseF2(raw: Uint8Array, parse: ParseContext, mapping: FecMapping): ParseResult {
  const cycle = parseCycle(parse);
  const all = splitF2Snapshot(raw);
  const parts = all.filter((part) => part.label === 'new').sort(compareSnapshotPartDesc);
  const seen = new Set<string>();
  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  let errors = 0;
  let withheld = all.length - parts.length;
  for (const part of parts) {
    const decoded = decodeSnapshotPart(part, mapping);
    if (decoded === 'error') {
      errors++;
      continue;
    }
    if (decoded === 'withheld') {
      withheld++;
      continue;
    }
    const amendmentKey = `${decoded.candidateId}|${String(decoded.electionYear)}`;
    if (seen.has(amendmentKey)) {
      withheld++;
      continue;
    }
    seen.add(amendmentKey);
    if (!LOADED_STATES.has(decoded.state)) {
      withheld++;
      continue;
    }
    let built;
    if (decoded.electionYear === cycle) {
      built = fecCandidateRow(
        {
          candId: decoded.candidateId,
          kind: decoded.kind,
          state: decoded.state,
          district: decoded.district,
          name: decoded.name,
          partyCode: decoded.partyCode,
          filedOn: decoded.filedOn,
        },
        FEC_F2_SOURCE_ID,
        cycle,
        parse,
      );
    } else if (decoded.electionYear === cycle - 1) {
      const special = resolveFecSpecialOffice(
        {
          kind: decoded.kind,
          state: decoded.state,
          district: decoded.district,
          cycle: decoded.electionYear,
          party: fecParty(decoded.partyCode),
        },
        parse,
      );
      if (special === null) {
        withheld++;
        continue;
      }
      built = fecCandidateRow(
        {
          candId: decoded.candidateId,
          kind: decoded.kind,
          state: decoded.state,
          district: decoded.district,
          name: decoded.name,
          partyCode: decoded.partyCode,
          filedOn: decoded.filedOn,
        },
        FEC_F2_SOURCE_ID,
        decoded.electionYear,
        parse,
        () => special,
      );
    } else {
      withheld++;
      continue;
    }
    if (decoded.partyCode !== '') {
      partyLabels.add(decoded.partyCode);
    }
    if (built.kind === 'error') {
      errors++;
      continue;
    }
    const existing = filings.get(built.key);
    if (existing === undefined) {
      filings.set(built.key, built.filing);
    } else if (!sameCandidacy(existing.row, built.filing.row)) {
      errors++;
    }
  }
  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
    withheld,
  };
}

/** The counts of a run's Forms 2 against the candidate master (R2), for the run report. */
export type F2Check = {
  readonly forms: number;
  readonly newCandidates: number;
  readonly inMaster: number;
  readonly agreeing: number;
  readonly conflicts: number;
  readonly masterAvailable: boolean;
};

/** Candidate master lookup tables read once per fetch. */
export type MasterTables = {
  /** Candidates already listed in the candidate master for the current `cycle` (for `in_master` and R2). */
  readonly cycle: ReadonlyMap<string, CandidateFacts>;
  /** All House/Senate records in the candidate master across any election year (for joining district/party). */
  readonly byId: ReadonlyMap<string, CandidateMasterRecord>;
};

/**
 * Pure: builds both candidate master lookup tables from `records` for `cycle`.
 * `cycle` holds only rows of `electionYear === cycle` (never older cycles, so a 2026 candidate who
 * files again for 2028 is not dropped). `byId` holds every House/Senate candidate across all
 * election years (newest election year preferred) so OpenFEC Form 2 rows can join district and
 * fallback party/state/name.
 */
export function buildMasterTables(
  records: readonly CandidateMasterRecord[],
  cycle: number,
): MasterTables {
  const byId = new Map<string, CandidateMasterRecord>();
  for (const record of records) {
    if (kindOf(record.candidateId) === null) {
      continue;
    }
    const existing = byId.get(record.candidateId);
    if (
      existing === undefined ||
      (record.electionYear !== null &&
        (existing.electionYear === null || record.electionYear > existing.electionYear))
    ) {
      byId.set(record.candidateId, record);
    }
  }
  return {
    cycle: candidateIndex(records, cycle),
    byId,
  };
}

/**
 * Pure: merges current and prior two-year candidate master files into `MasterTables` for `cycle`,
 * keeping forward-year (2028/2030) records and prior-period principal committee associations
 * intact when a candidate-year pair is absent from the newer period, without ever upgrading
 * `CAND_STATUS === 'N'` to statutory `'C'`.
 */
export function buildCrossCycleMasterTables(
  currentRecords: readonly CandidateMasterRecord[],
  priorRecords: readonly CandidateMasterRecord[],
  cycle: number,
): MasterTables {
  const merged = new Map<string, CandidateMasterRecord>();
  const keyOf = (record: CandidateMasterRecord): string =>
    `${record.candidateId}|${record.electionYear === null ? '' : String(record.electionYear)}`;
  for (const record of priorRecords) {
    merged.set(keyOf(record), record);
  }
  for (const record of currentRecords) {
    const key = keyOf(record);
    const prior = merged.get(key);
    // Keep prior principal committee link as historical provenance if the newer master omits it,
    // while strictly preserving the newer master's CAND_STATUS (never upgrading 'N' to 'C').
    if (
      prior !== undefined &&
      record.principalCommitteeId === undefined &&
      prior.principalCommitteeId !== undefined
    ) {
      merged.set(key, { ...record, principalCommitteeId: prior.principalCommitteeId });
    } else {
      merged.set(key, record);
    }
  }
  return buildMasterTables([...merged.values()], cycle);
}

function candidateIdState(candidateId: string): string {
  return CAND_ID_STATE.exec(candidateId)?.[1] ?? '';
}

function resolveApiDistrict(
  office: 'H' | 'S',
  candidateId: string,
  state: string,
  masterRow: CandidateMasterRecord | undefined,
): string {
  if (office === 'S') {
    return masterRow !== undefined &&
      kindOf(masterRow.candidateId) === 'S' &&
      masterRow.district !== ''
      ? masterRow.district
      : '00';
  }
  if (
    masterRow !== undefined &&
    kindOf(masterRow.candidateId) === 'H' &&
    masterRow.officeState === state &&
    masterRow.district !== ''
  ) {
    return masterRow.district;
  }
  const match = HOUSE_CAND_ID_PARTS.exec(candidateId);
  if (match !== null && match[1] === state) {
    return match[2] ?? '';
  }
  return '';
}

/**
 * Pure: converts OpenFEC Form 2 filings for `cycle` (and `cycle - 1` specials) into deduplicated
 * snapshot parts enriched with district and fallback party/state/name from the nightly candidate
 * master, labelled against `master.cycle` for R2 agreement/conflict counting.
 */
export function buildApiParts(
  filings: readonly OpenFecForm2Filing[],
  master: MasterTables | null,
  cycle: number,
): { parts: F2ApiPart[]; check: F2Check } {
  const newestByKey = new Map<string, OpenFecForm2Filing>();
  for (const filing of filings) {
    if (filing.electionYear !== cycle && filing.electionYear !== cycle - 1) {
      continue;
    }
    const key = `${filing.candidateId}|${String(filing.electionYear)}`;
    const existing = newestByKey.get(key);
    if (existing === undefined || compareRecencyDesc(filing, existing) < 0) {
      newestByKey.set(key, filing);
    }
  }
  const parts: F2ApiPart[] = [];
  let inMaster = 0;
  let agreeing = 0;
  let conflicts = 0;
  for (const filing of newestByKey.values()) {
    const masterRow = master?.byId.get(filing.candidateId);
    const state = (
      filing.state ||
      masterRow?.officeState ||
      candidateIdState(filing.candidateId)
    ).toUpperCase();
    const name = filing.candidateName || masterRow?.name || '';
    const partyCode = (filing.partyCode || masterRow?.partyCode || '').toUpperCase();
    const district = resolveApiDistrict(filing.office, filing.candidateId, state, masterRow);
    const listed =
      filing.electionYear === cycle ? master?.cycle.get(filing.candidateId) : undefined;
    const label: F2Label = listed === undefined ? 'new' : 'in_master';
    if (listed !== undefined) {
      inMaster += 1;
      const facts = candidateFacts({
        kind: filing.office,
        state,
        district,
        partyCode,
      });
      if (sameFacts(facts, listed)) {
        agreeing += 1;
      } else {
        conflicts += 1;
      }
    }
    parts.push({
      kind: 'openfec',
      label,
      candidateId: filing.candidateId,
      name,
      office: filing.office,
      state,
      district,
      partyCode,
      electionYear: filing.electionYear,
      receiptDate: filing.receiptDate,
      fileNumber: filing.fileNumber,
      subId: filing.subId,
      meansFiled: filing.meansFiled,
    });
  }
  return {
    parts,
    check: {
      forms: parts.length,
      newCandidates: parts.length - inMaster,
      inMaster,
      agreeing,
      conflicts,
      masterAvailable: master !== null,
    },
  };
}

/**
 * Pure: the label of each posted `.fec` part and the agreement counts. A Form 2 whose candidate
 * `master` lists for the cycle is `in_master` and agrees when office, state, district (House) and
 * party are the same.
 */
export function labelParts(
  read: readonly {
    readonly url: string;
    readonly candidateId: string;
    readonly body: Uint8Array;
  }[],
  master: ReadonlyMap<string, CandidateFacts> | null,
  mapping: FecMapping,
  cycle: number | null = null,
): { parts: F2Part[]; check: F2Check } {
  const parts: F2Part[] = [];
  let inMaster = 0;
  let agreeing = 0;
  let conflicts = 0;
  for (const item of read) {
    const listed = master?.get(item.candidateId);
    if (listed === undefined) {
      parts.push({ url: item.url, label: 'new', body: item.body });
      continue;
    }
    const record = readF2Line(item.body, mapping);
    if (cycle !== null && !('error' in record) && record.electionYear !== cycle) {
      parts.push({ url: item.url, label: 'new', body: item.body });
      continue;
    }
    parts.push({ url: item.url, label: 'in_master', body: item.body });
    inMaster += 1;
    const facts = 'error' in record ? null : f2Facts(record);
    if (facts !== null && sameFacts(facts, listed)) {
      agreeing += 1;
    } else {
      conflicts += 1;
    }
  }
  return {
    parts,
    check: {
      forms: read.length,
      newCandidates: read.length - inMaster,
      inMaster,
      agreeing,
      conflicts,
      masterAvailable: master !== null,
    },
  };
}

/** Candidate master tables from the newest stored bulk copy, or null when none is readable. */
async function loadMasterTables(run: RunContext, cycle: number): Promise<MasterTables | null> {
  const copy = await newestBulkCopy(run.bucket, FEC_SOURCE_ID);
  const body = copy === null ? null : await storedBody(run.bucket, copy.bodyKey);
  if (body === null) {
    return null;
  }
  try {
    return buildMasterTables(readCandidateMaster(body), cycle);
  } catch (error) {
    if (error instanceof FilingFormatError) {
      return null;
    }
    throw error;
  }
}

/** The bytes of each posted `.fec` Form 2 the previous snapshot already holds, by URL. */
async function previousFecParts(ctx: AdapterContext): Promise<Map<string, Uint8Array>> {
  const key = ctx.previous?.rawKey ?? null;
  const body = key === null ? null : await storedBody(ctx.run.bucket, key);
  if (body === null) {
    return new Map();
  }
  try {
    const map = new Map<string, Uint8Array>();
    for (const part of splitFecParts(body)) {
      map.set(part.url, part.body);
    }
    return map;
  } catch (error) {
    if (error instanceof FilingFormatError) {
      return new Map();
    }
    throw error;
  }
}

function splitFecParts(body: Uint8Array): F2Part[] {
  return splitF2Snapshot(body).filter((part): part is F2Part => !isApiPart(part));
}

/** Prior OpenFEC Form 2 parts from the previous snapshot, carried forward on incomplete reads. */
async function previousApiParts(ctx: AdapterContext, cycle: number): Promise<F2ApiPart[]> {
  const key = ctx.previous?.rawKey ?? null;
  const body = key === null ? null : await storedBody(ctx.run.bucket, key);
  if (body === null) {
    return [];
  }
  try {
    return splitF2Snapshot(body).filter(
      (part): part is F2ApiPart =>
        isApiPart(part) && (part.electionYear === cycle || part.electionYear === cycle - 1),
    );
  } catch (error) {
    if (error instanceof FilingFormatError) {
      return [];
    }
    throw error;
  }
}

/** Coverage and cursor verification details from the run's OpenFEC Form 2 fetch. */
export type F2CoverageStatus = {
  readonly complete: boolean;
  readonly cursorAdvanced: boolean;
  readonly verifiedPages: number;
  readonly missingPages: readonly number[];
  readonly malformedItems: number;
  readonly diagnostics: readonly OpenFecDiagnostic[];
};

const runChecks = new WeakMap<RunContext, F2Check>();
const runCoverage = new WeakMap<RunContext, F2CoverageStatus>();

/** The Forms 2 counts of the run's `fec-f2` fetch, or null when it has not run. */
export function f2RunCheck(run: RunContext): F2Check | null {
  return runChecks.get(run) ?? null;
}

/** Coverage and cursor status of the run's OpenFEC Form 2 fetch, or null when unavailable. */
export function f2RunCoverage(run: RunContext): F2CoverageStatus | null {
  return runCoverage.get(run) ?? null;
}

/**
 * The adapter's fetch:
 * - With `FEC_API_KEY`: reads every House and Senate Form 2 (electronic and paper) received since
 *   the day after the last general election from OpenFEC `/v1/filings/`, enriches district/party
 *   from the nightly candidate master, and labels against the current cycle's master entries. On
 *   partial recovery (a malformed item or missing later page), retains valid observations for
 *   review, carries forward prior candidates so none become withdrawals, marks coverage incomplete,
 *   and refuses to advance the cursor past unverified pages.
 * - Without `FEC_API_KEY`: reads the 7-day RSS feed and each posted `.fec` file, carries forward
 *   previous snapshot parts of the current cycle so candidates never drop out on day 8, and labels
 *   against the current cycle's master entries.
 */
async function fetchF2(ctx: AdapterContext, mapping: () => FecMapping): Promise<RawSnapshot> {
  const run = ctx.run;
  const cycle = runCycle(run.now);
  const master = await loadMasterTables(run, cycle);
  if (run.env.FEC_API_KEY !== null) {
    const minReceiptDate = cycleStartDate(cycle);
    const fetched = await openFecForm2Filings(run, { minReceiptDate });
    if (fetched.status !== 'ok') {
      run.log.warn('fec_f2.openfec_failed', {
        reason: fetched.reason,
        failureKind: fetched.failureKind ?? null,
        cycle,
      });
      throw new FilingFetchError('fetch_failed', 'OpenFEC Form 2 filings could not be read');
    }
    if (fetched.truncated) {
      throw new FilingFetchError('fetch_failed', 'OpenFEC Form 2 filings exceeded page limit');
    }
    const built = buildApiParts(fetched.filings, master, cycle);
    let parts = built.parts;
    let check = built.check;
    if (!fetched.complete) {
      // Carry forward all prior cycle candidates so partial recovery never turns prior candidates
      // into withdrawals while retaining newly observed valid filings for review.
      const prior = await previousApiParts(ctx, cycle);
      const seenKeys = new Set(
        parts.map((part) => `${part.candidateId}|${String(part.electionYear)}`),
      );
      const carried = prior.filter(
        (part) => !seenKeys.has(`${part.candidateId}|${String(part.electionYear)}`),
      );
      if (carried.length > 0) {
        parts = [...parts, ...carried];
        const inMaster = parts.filter((part) => part.label === 'in_master').length;
        check = {
          ...check,
          forms: parts.length,
          newCandidates: parts.length - inMaster,
          inMaster,
        };
      }
      run.log.warn('fec_f2.incomplete_coverage', {
        cycle,
        complete: false,
        cursorAdvanced: fetched.cursorAdvanced,
        verifiedPages: fetched.verifiedPages,
        missingPages: fetched.missingPages.length,
        malformedItems: fetched.malformedItems,
      });
    }
    runCoverage.set(run, {
      complete: fetched.complete,
      cursorAdvanced: fetched.cursorAdvanced,
      verifiedPages: fetched.verifiedPages,
      missingPages: fetched.missingPages,
      malformedItems: fetched.malformedItems,
      diagnostics: fetched.diagnostics,
    });
    runChecks.set(run, check);
    run.log.info('fec_f2.read', {
      ...check,
      via: 'openfec',
      since: fetched.since,
      complete: fetched.complete,
      cursorAdvanced: fetched.cursorAdvanced,
    });
    return putRawSnapshot(run.bucket, {
      state: 'US',
      source: FEC_F2_SOURCE_ID,
      now: run.now,
      ext: 'txt',
      body: combineF2ApiParts(parts),
      url: openFecForm2FilingsUrl(minReceiptDate, 1),
      status: 200,
      ...(fetched.pageUrls.length === 0 || fetched.pageUrls.length > 500
        ? {}
        : { parts: [...fetched.pageUrls] }),
    });
  }
  const items: F2FeedItem[] = await readF2Feed(run);
  const reuse = await previousFecParts(ctx);
  const read: { url: string; candidateId: string; body: Uint8Array }[] = [];
  const readUrls = new Set<string>();
  let missing = 0;
  for (const item of items) {
    const url = postedFilingUrl(item.fileNumber);
    readUrls.add(url);
    const kept = reuse.get(url);
    if (kept !== undefined) {
      read.push({ url, candidateId: item.candidateId, body: kept });
      continue;
    }
    const result = await readPostedForm2(run, item);
    if (result.kind !== 'ok') {
      missing += 1;
      continue;
    }
    read.push({ url, candidateId: item.candidateId, body: result.bytes });
  }
  if (missing > 0) {
    run.log.warn('fec_f2.missing', { missing, forms: items.length });
    throw new FilingFetchError('fetch_failed', 'a posted Form 2 could not be read');
  }
  const map = mapping();
  for (const [url, body] of reuse) {
    if (readUrls.has(url)) {
      continue;
    }
    const record = readF2Line(body, map);
    if (
      !('error' in record) &&
      (record.electionYear === cycle || record.electionYear === cycle - 1)
    ) {
      read.push({ url, candidateId: record.candidateId, body });
    }
  }
  const { parts, check } = labelParts(read, master?.cycle ?? null, map, cycle);
  runChecks.set(run, check);
  run.log.info('fec_f2.read', { ...check, via: 'rss' });
  return putRawSnapshot(run.bucket, {
    state: 'US',
    source: FEC_F2_SOURCE_ID,
    now: run.now,
    ext: 'txt',
    body: combineF2Parts(parts),
    url: F2_FEED_URL,
    status: 200,
    ...(parts.length === 0 || parts.length > 500
      ? {}
      : { parts: parts.map((part) => part.url).sort(byteOrder) }),
  });
}

/** The adapter with its own mapping, or the repository's fecfile mapping when null. */
export function createFecF2(deps: { mapping: FecMapping | null }): FilingAdapter {
  const mapping = (): FecMapping => deps.mapping ?? defaultMapping();
  return {
    id: FEC_F2_SOURCE_ID,
    state: 'US',
    class: 'single_file',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchF2(ctx, mapping),
    parse: (raw, parse) => parseF2(raw, parse, mapping()),
  };
}

/** The Forms 2 adapter, daily (D-945). */
export const fecF2Adapter: FilingAdapter = createFecF2({ mapping: null });
