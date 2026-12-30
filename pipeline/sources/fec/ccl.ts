// The FEC's candidate-committee linkage file, one per two-year cycle (PIPE-money-bulk): which
// committee is linked to which candidate, with the linkage's designation.
import {
  columnsOf,
  newReadCounts,
  pipeRecords,
  textOrNull,
  yearOrNull,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { CclRowSchema } from '../../money/types.ts';
import type { CclRow, CnRow } from '../../money/types.ts';
import { isStatutoryFecCandidate, mergeCnAcrossPeriods } from './cn.ts';

export const SOURCE_IDS = ['fec-ccl'] as const;

export const FEC_CCL_DATASET = 'fec-ccl';

const COLUMNS = [
  'CAND_ID',
  'CAND_ELECTION_YR',
  'FEC_ELECTION_YR',
  'CMTE_ID',
  'CMTE_TP',
  'CMTE_DSGN',
  'LINKAGE_ID',
] as const;

/** The rows of a `ccl` text; `fields` is the dataset's verified field list. */
export async function* parseCcl(
  lines: AsyncIterable<string>,
  cycle: number,
  fields: readonly string[],
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<CclRow> {
  const at = columnsOf(fields, COLUMNS);
  for await (const values of pipeRecords(lines, fields, counts)) {
    const parsed = CclRowSchema.safeParse({
      cycle,
      candidateId: (values[at.CAND_ID] ?? '').trim(),
      candidateElectionYear: yearOrNull(values[at.CAND_ELECTION_YR]),
      fecElectionYear: yearOrNull(values[at.FEC_ELECTION_YR]),
      committeeId: (values[at.CMTE_ID] ?? '').trim(),
      committeeType: textOrNull(values[at.CMTE_TP]),
      designation: textOrNull(values[at.CMTE_DSGN]),
      linkageId: (values[at.LINKAGE_ID] ?? '').trim(),
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}

/** One reconciled candidate-committee linkage across current and prior two-year FEC file periods. */
export type CrossCycleLinkage = {
  readonly linkage: CclRow;
  readonly candidateMaster: CnRow | null;
  /** True when the `(candidateId, candidateElectionYear)` pair was absent from the current `ccl` and recovered from the prior period. */
  readonly recoveredFromPriorPeriod: boolean;
  /** True when no matching same-year candidate master row exists across either period and the linkage must go to statement review. */
  readonly needsStatementReview: boolean;
  /** True ONLY when the matched candidate master carries `CAND_STATUS === 'C'` (a principal committee alone never upgrades status `'N'`). */
  readonly statutoryCandidate: boolean;
};

/**
 * Reconciles FEC `ccl` linkages against `cn` candidate master rows across current and prior
 * two-year file periods (e.g., 2026 and 2024):
 * - Preserves forward-year (2028/2030) principal committee links even when missing from the newer
 *   two-year `ccl` or unmatched in the same-year `cn`.
 * - Routes unmatched linkages to `unmatchedForReview` instead of silently dropping them.
 * - Strictly enforces that a principal committee (`designation === 'P'`) NEVER upgrades a
 *   `CAND_STATUS === 'N'` candidate to statutory candidate status (`'C'`).
 */
export function reconcileCclAcrossPeriods(input: {
  readonly currentCcl: readonly CclRow[];
  readonly priorCcl: readonly CclRow[];
  readonly currentCn: readonly CnRow[];
  readonly priorCn: readonly CnRow[];
}): {
  readonly linkages: readonly CrossCycleLinkage[];
  readonly recoveredCount: number;
  readonly unmatchedForReview: readonly CrossCycleLinkage[];
} {
  const mergedCn = mergeCnAcrossPeriods(input.currentCn, input.priorCn);
  const cnByCandidateYear = new Map<string, CnRow>();
  for (const row of mergedCn) {
    const key = `${row.candidateId}|${row.electionYear === null ? '' : String(row.electionYear)}`;
    cnByCandidateYear.set(key, row);
  }

  const pairKeyOf = (row: CclRow): string =>
    `${row.candidateId}|${row.candidateElectionYear === null ? '' : String(row.candidateElectionYear)}`;
  const linkKeyOf = (row: CclRow): string =>
    `${pairKeyOf(row)}|${row.committeeId}|${row.designation ?? ''}`;

  const currentPairs = new Set<string>();
  const kept = new Map<string, { readonly linkage: CclRow; readonly recovered: boolean }>();

  for (const row of input.currentCcl) {
    currentPairs.add(pairKeyOf(row));
    const key = linkKeyOf(row);
    const existing = kept.get(key);
    if (existing === undefined || row.cycle >= existing.linkage.cycle) {
      kept.set(key, { linkage: row, recovered: false });
    }
  }

  for (const row of input.priorCcl) {
    const pairKey = pairKeyOf(row);
    // Recover prior-period links whose (candidateId, declared election year) is absent from the
    // current period (for example, a 2028/2030 principal committee link present in ccl24 only).
    if (currentPairs.has(pairKey)) {
      continue;
    }
    const key = linkKeyOf(row);
    const existing = kept.get(key);
    if (existing === undefined || row.cycle > existing.linkage.cycle) {
      kept.set(key, { linkage: row, recovered: true });
    }
  }

  const linkages: CrossCycleLinkage[] = [];
  const unmatchedForReview: CrossCycleLinkage[] = [];
  let recoveredCount = 0;

  for (const { linkage, recovered } of kept.values()) {
    const master = cnByCandidateYear.get(pairKeyOf(linkage)) ?? null;
    const isPrincipal = linkage.designation === 'P';
    const entry: CrossCycleLinkage = {
      linkage,
      candidateMaster: master,
      recoveredFromPriorPeriod: recovered,
      needsStatementReview: master === null,
      statutoryCandidate: isStatutoryFecCandidate(master?.status ?? null, isPrincipal),
    };
    if (recovered) recoveredCount += 1;
    if (entry.needsStatementReview) unmatchedForReview.push(entry);
    linkages.push(entry);
  }

  const sortOrder = (a: CrossCycleLinkage, b: CrossCycleLinkage): number => {
    if (a.linkage.candidateId !== b.linkage.candidateId) {
      return a.linkage.candidateId < b.linkage.candidateId ? -1 : 1;
    }
    const ay = a.linkage.candidateElectionYear ?? -1;
    const by = b.linkage.candidateElectionYear ?? -1;
    if (ay !== by) return ay - by;
    if (a.linkage.committeeId !== b.linkage.committeeId) {
      return a.linkage.committeeId < b.linkage.committeeId ? -1 : 1;
    }
    return a.linkage.linkageId < b.linkage.linkageId
      ? -1
      : a.linkage.linkageId > b.linkage.linkageId
        ? 1
        : 0;
  };

  linkages.sort(sortOrder);
  unmatchedForReview.sort(sortOrder);

  return { linkages, recoveredCount, unmatchedForReview };
}
