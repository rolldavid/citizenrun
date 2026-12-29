// The principal campaign committees of the cycle (PIPE-adapter-fec), recorded for the campaign
// links: the candidate-committee linkages `ccl<yy>` (12b `fec-ccl`) and the committee master
// `cm<yy>` (12b `fec-cm`), each downloaded with its stored validators into `raw/filings/US/` like the
// candidate master. From `cm` only CMTE_ID, CMTE_DSGN, CMTE_TP and CAND_ID are ever read: the
// treasurer, street, city, state, zip and every other column never reach a variable (D-084).
// The output `stage-out/s08-filings/US/fec-committees.ndjson.gz` is replaced per run and holds every
// principal committee of a House or Senate candidate in the current linkage file, each with the
// instant it was first seen: a committee already in the last output keeps that instant.
import { z } from 'zod';
import { IsoInstantSchema } from '@citizenrun/shared';
import { bucketKeys } from '../../../lib/bucket.ts';
import { NdjsonLineError, encodeNdjsonGz, readNdjsonGz } from '../../../lib/ndjson.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import { bulkLines } from './bulk-zip.ts';
import { downloadCycleZip, newestBulkCopy, storedBody } from './bulk-fetch.ts';
import { kindOf } from './candidate-master.ts';
import { byteOrder } from './row.ts';

/** The raw/filings source folders of the two files. */
export const FEC_CCL_SOURCE = 'fec-ccl';
export const FEC_CM_SOURCE = 'fec-cm';

/** The stage output's file name under `stage-out/s08-filings/US/`. */
export const FEC_COMMITTEES_FILE = 'fec-committees.ndjson.gz';

/** The columns of `ccl<yy>` (https://www.fec.gov/files/bulk-downloads/data_dictionaries/ccl_header_file.csv). */
export const CCL_COLUMNS = [
  'CAND_ID',
  'CAND_ELECTION_YR',
  'FEC_ELECTION_YR',
  'CMTE_ID',
  'CMTE_TP',
  'CMTE_DSGN',
  'LINKAGE_ID',
] as const;

/** The columns of `cm<yy>` (https://www.fec.gov/files/bulk-downloads/data_dictionaries/cm_header_file.csv). */
export const CM_COLUMNS = [
  'CMTE_ID',
  'CMTE_NM',
  'TRES_NM',
  'CMTE_ST1',
  'CMTE_ST2',
  'CMTE_CITY',
  'CMTE_ST',
  'CMTE_ZIP',
  'CMTE_DSGN',
  'CMTE_TP',
  'CMTE_PTY_AFFILIATION',
  'CMTE_FILING_FREQ',
  'ORG_TP',
  'CONNECTED_ORG_NM',
  'CAND_ID',
] as const;

const CM_ID = CM_COLUMNS.indexOf('CMTE_ID');
const CM_DSGN = CM_COLUMNS.indexOf('CMTE_DSGN');
const CM_TP = CM_COLUMNS.indexOf('CMTE_TP');
const CM_CAND = CM_COLUMNS.indexOf('CAND_ID');

const COMMITTEE_ID = /^C\d{8}$/u;
const CANDIDATE_ID = /^[HS][A-Z0-9]{8}$/u;

/** One committee of the output: no treasurer, address or email. */
export const FecCommitteeSchema = z.strictObject({
  committee_id: z.string().regex(COMMITTEE_ID),
  candidate_id: z.string().regex(CANDIDATE_ID),
  designation: z.literal('P'),
  committee_type: z
    .string()
    .regex(/^[A-Z0-9]$/u)
    .nullable(),
  first_seen_at: IsoInstantSchema,
});
export type FecCommittee = z.infer<typeof FecCommitteeSchema>;

/** A principal linkage of `ccl`: a House or Senate candidate's principal campaign committee. */
export type PrincipalLinkage = {
  readonly committeeId: string;
  readonly candidateId: string;
  readonly committeeType: string | null;
};

function textOrNull(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  return value === '' ? null : value;
}

/** The principal linkages (CMTE_DSGN `P`) of House and Senate candidates; a line with another field count fails the file. */
export function readPrincipalLinkages(raw: Uint8Array): PrincipalLinkage[] {
  const out: PrincipalLinkage[] = [];
  for (const line of bulkLines(raw)) {
    const fields = line.split('|');
    if (fields.length !== CCL_COLUMNS.length) {
      throw new FilingFormatError('a line of the linkage file does not have 7 fields');
    }
    const candidateId = (fields[0] ?? '').trim();
    const committeeId = (fields[3] ?? '').trim();
    if (
      (fields[5] ?? '').trim() !== 'P' ||
      kindOf(candidateId) === null ||
      !CANDIDATE_ID.test(candidateId) ||
      !COMMITTEE_ID.test(committeeId)
    ) {
      continue;
    }
    out.push({ committeeId, candidateId, committeeType: textOrNull(fields[4]) });
  }
  return out;
}

/** Each committee's own designation, type and candidate from `cm`; a line with another field count fails the file. */
export function readCommitteeMaster(
  raw: Uint8Array,
): Map<string, { designation: string | null; type: string | null; candidateId: string | null }> {
  const out = new Map<
    string,
    { designation: string | null; type: string | null; candidateId: string | null }
  >();
  for (const line of bulkLines(raw)) {
    const fields = line.split('|');
    if (fields.length !== CM_COLUMNS.length) {
      throw new FilingFormatError('a line of the committee master does not have 15 fields');
    }
    const committeeId = (fields[CM_ID] ?? '').trim();
    if (COMMITTEE_ID.test(committeeId) && !out.has(committeeId)) {
      out.set(committeeId, {
        designation: textOrNull(fields[CM_DSGN]),
        type: textOrNull(fields[CM_TP]),
        candidateId: textOrNull(fields[CM_CAND]),
      });
    }
  }
  return out;
}

/**
 * Pure: the output for the current linkages. Preserves every stored principal committee link from
 * `previous` as long as its candidate is kept (all stored links when `keepCandidates` is omitted),
 * so an empty or early new-cycle linkage file never drops existing principal links. Each incoming
 * principal linkage updates its committee type from the committee master when listed, keeps its
 * prior `first_seen_at` when already present, or stamps `seenAt` and counts in `added`.
 */
export function mergeCommittees(
  previous: readonly FecCommittee[],
  linkages: readonly PrincipalLinkage[],
  master: ReadonlyMap<string, { type: string | null }>,
  seenAt: string,
  opts: { readonly keepCandidates?: ReadonlySet<string> } = {},
): { committees: FecCommittee[]; added: number } {
  const pairKey = (committeeId: string, candidateId: string): string =>
    `${committeeId}|${candidateId}`;
  const before = new Map(
    previous.map((row) => [pairKey(row.committee_id, row.candidate_id), row.first_seen_at]),
  );
  const out = new Map<string, FecCommittee>();
  for (const row of previous) {
    if (opts.keepCandidates !== undefined && !opts.keepCandidates.has(row.candidate_id)) {
      continue;
    }
    const key = pairKey(row.committee_id, row.candidate_id);
    const masterType = master.get(row.committee_id)?.type ?? null;
    const committeeType =
      masterType !== null && /^[A-Z0-9]$/u.test(masterType) ? masterType : row.committee_type;
    out.set(key, {
      ...row,
      committee_type: committeeType,
    });
  }
  const seenLinkage = new Set<string>();
  let added = 0;
  for (const linkage of linkages) {
    const key = pairKey(linkage.committeeId, linkage.candidateId);
    if (seenLinkage.has(key)) {
      continue;
    }
    seenLinkage.add(key);
    const firstSeen = before.get(key);
    if (firstSeen === undefined) {
      added += 1;
    }
    const type = master.get(linkage.committeeId)?.type ?? linkage.committeeType;
    out.set(key, {
      committee_id: linkage.committeeId,
      candidate_id: linkage.candidateId,
      designation: 'P',
      committee_type: type !== null && /^[A-Z0-9]$/u.test(type) ? type : null,
      first_seen_at: firstSeen ?? seenAt,
    });
  }
  const committees = [...out.values()].sort(
    (a, b) =>
      byteOrder(a.committee_id, b.committee_id) || byteOrder(a.candidate_id, b.candidate_id),
  );
  return { committees, added };
}

/** The committees step's outcome, for the run report: counts only. */
export type CommitteesOutcome =
  | { readonly status: 'written'; readonly committees: number; readonly added: number }
  | { readonly status: 'not_modified'; readonly committees: number }
  | { readonly status: 'failed'; readonly reason: string };

function committeesKey(): string {
  return bucketKeys.stageOut('s08-filings', 'US', FEC_COMMITTEES_FILE);
}

/** The last run's output, or null when there is none. */
export async function readCommittees(run: RunContext): Promise<FecCommittee[] | null> {
  const object = await run.bucket.getStream(committeesKey());
  if (object === null) {
    return null;
  }
  const rows: FecCommittee[] = [];
  for await (const row of readNdjsonGz(object.body, FecCommitteeSchema)) {
    rows.push(row);
  }
  return rows;
}

/**
 * Downloads the cycle's `ccl` and `cm` with their stored validators and replaces the output when
 * either changed (or there is no output yet). A file that did not change is read from its newest
 * stored copy. Never throws for a refused or unreadable file: the outcome says why.
 */
export async function updateFecCommittees(
  run: RunContext,
  cycle: number,
): Promise<CommitteesOutcome> {
  try {
    const previousCcl = await newestBulkCopy(run.bucket, FEC_CCL_SOURCE);
    const previousCm = await newestBulkCopy(run.bucket, FEC_CM_SOURCE);
    const ccl = await downloadCycleZip(run, {
      source: FEC_CCL_SOURCE,
      prefix: 'ccl',
      cycle,
      previous: previousCcl,
    });
    const cm = await downloadCycleZip(run, {
      source: FEC_CM_SOURCE,
      prefix: 'cm',
      cycle,
      previous: previousCm,
    });
    const existing = await readCommittees(run);
    if (ccl === null && cm === null && existing !== null) {
      return { status: 'not_modified', committees: existing.length };
    }
    const cclKey = ccl?.bodyKey ?? previousCcl?.bodyKey ?? null;
    const cclBody = cclKey === null ? null : await storedBody(run.bucket, cclKey);
    if (cclBody === null) {
      return { status: 'failed', reason: 'no_linkage_file' };
    }
    const cmKey = cm?.bodyKey ?? previousCm?.bodyKey ?? null;
    const cmBody = cmKey === null ? null : await storedBody(run.bucket, cmKey);
    const merged = mergeCommittees(
      existing ?? [],
      readPrincipalLinkages(cclBody),
      cmBody === null ? new Map() : readCommitteeMaster(cmBody),
      run.now.toISOString(),
    );
    await run.bucket.putBytes(
      committeesKey(),
      encodeNdjsonGz(merged.committees),
      'application/gzip',
    );
    return { status: 'written', committees: merged.committees.length, added: merged.added };
  } catch (error) {
    if (error instanceof FilingFetchError) {
      return { status: 'failed', reason: error.reason };
    }
    if (error instanceof FilingFormatError || error instanceof NdjsonLineError) {
      return { status: 'failed', reason: 'format' };
    }
    throw error;
  }
}
