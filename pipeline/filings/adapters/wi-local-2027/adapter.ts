// Wisconsin local 2027 spring election filings adapter (`wi-local-2027`, CR-51):
// Preserves BOTH candidate filing records AND structured EL-163 noncandidacy receipts in one
// contact-free JSON snapshot while keeping judicial ethics (SEI) strictly separate and isolating
// per-clerk fetch errors so partial success never erases other clerks.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import {
  WI_SPRING_2027_ELECTION_DATE,
  type WiLocalCandidateRecord,
  type WiNoncandidacyReceipt,
} from './parse.ts';

export const WI_LOCAL_2027_SOURCE_ID = 'wi-local-2027';
export const WI_STATE = 'WI';

export type WiLocal2027SnapshotPayload = {
  readonly version: 1;
  readonly candidates: readonly WiLocalCandidateRecord[];
  readonly noncandidacies: readonly WiNoncandidacyReceipt[];
  readonly clerkFailures: readonly { readonly clerkKey: string; readonly reason: string }[];
};

export type WiLocal2027ParseResult = ParseResult & {
  /** Preserved Form EL-163 noncandidacy receipts (never dropped on structured path). */
  readonly noncandidacies: readonly WiNoncandidacyReceipt[];
  /** Candidate declarations held because the source omitted the specific office (e.g., Cleveland). */
  readonly heldOfficeUnresolved: readonly WiLocalCandidateRecord[];
  /** Incumbent-only marks that must NEVER be promoted into candidacies. */
  readonly incumbentOnlyMarks: readonly WiLocalCandidateRecord[];
  /** Rows with malformed clerk dates (e.g., `1216/2026` in Eau Claire) flagged for review. */
  readonly malformedDateRecords: readonly WiLocalCandidateRecord[];
  readonly clerkFailures: readonly { readonly clerkKey: string; readonly reason: string }[];
};

function statusFromStage(stage: WiLocalCandidateRecord['stage']): CandidacyStatusFromFiling | null {
  switch (stage) {
    case 'ballot_access_approved':
    case 'met_requirements':
      return 'qualified';
    case 'declared':
    case 'declared_with_papers':
    case 'pending':
      return 'filed';
    case 'incumbent_only':
    case 'office_unresolved_hold':
      return null;
  }
}

/**
 * Parses a sanitized `wi-local-2027` JSON snapshot into:
 * - allow-listed `ParsedFiling` candidate rows (only genuine candidacies with resolved office);
 * - preserved EL-163 `noncandidacies` receipts;
 * - held `office_unresolved` declarations, `incumbent_only` marks (never candidacies!), and
 *   `malformedDateRecords` (never guessed!).
 */
export function parseWiLocal2027(raw: Uint8Array): WiLocal2027ParseResult {
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder('utf-8').decode(raw)) as unknown;
  } catch {
    throw new FilingFormatError('wi-local-2027 snapshot is not valid JSON');
  }
  if (
    typeof payload !== 'object' ||
    payload === null ||
    (payload as { version?: unknown }).version !== 1 ||
    !Array.isArray((payload as { candidates?: unknown }).candidates) ||
    !Array.isArray((payload as { noncandidacies?: unknown }).noncandidacies)
  ) {
    throw new FilingFormatError('wi-local-2027 snapshot does not match version 1 schema');
  }

  const snap = payload as WiLocal2027SnapshotPayload;
  const rows: ParsedFiling[] = [];
  const heldOfficeUnresolved: WiLocalCandidateRecord[] = [];
  const incumbentOnlyMarks: WiLocalCandidateRecord[] = [];
  const malformedDateRecords: WiLocalCandidateRecord[] = [];
  const seen = new Set<string>();
  const statusLabels = new Set<string>();
  let errors = 0;

  for (const cand of snap.candidates) {
    if (looksPersonal(cand.candidateName)) {
      errors += 1;
      continue;
    }
    if (cand.malformedDates.length > 0) {
      malformedDateRecords.push(cand);
    }
    if (cand.stage === 'incumbent_only') {
      // CR-51 invariant: an incumbent flag is NEVER a candidacy.
      incumbentOnlyMarks.push(cand);
      continue;
    }
    if (cand.stage === 'office_unresolved_hold' || cand.officeTitle === null) {
      // CR-51 invariant: never allocate office-unresolved declarations from incumbency or order.
      heldOfficeUnresolved.push(cand);
      continue;
    }
    const status = statusFromStage(cand.stage);
    if (status === null) continue;

    const officeText =
      cand.position !== null ? `${cand.officeTitle} (${cand.position})` : cand.officeTitle;
    const filedOn = cand.nominationDate ?? cand.declarationDate ?? cand.registrationDate ?? null;
    const row: AllowedFilingRow = {
      name: cand.candidateName,
      ...nameParts(cand.candidateName, 'first_last'),
      office_text: officeText,
      district_text: cand.position,
      jurisdiction_text: cand.clerkKey,
      party: null,
      filed_on: filedOn,
      status,
      election_date: cand.electionDate || WI_SPRING_2027_ELECTION_DATE,
      source_url: cand.sourceUrl,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: WI_STATE,
      source: WI_LOCAL_2027_SOURCE_ID,
      electionDate: row.election_date,
      officeText: `${cand.clerkKey}|${row.office_text}`,
      rawName: row.name,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    statusLabels.add(status);
    rows.push({
      row,
      electionKind: 'general',
      officeHint: cand.officeSlug,
      facts: [],
    });
  }

  // Dedupe noncandidacies by authority, office, election, position, and person.
  const ncMap = new Map<string, WiNoncandidacyReceipt>();
  for (const nc of snap.noncandidacies) {
    if (looksPersonal(nc.incumbentName)) continue;
    const key = [
      nc.authorityKey,
      nc.officeSlug,
      nc.electionDate,
      nc.position ?? '',
      nc.incumbentName.toLowerCase(),
    ].join('|');
    if (!ncMap.has(key)) {
      ncMap.set(key, nc);
    }
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(),
    noncandidacies: [...ncMap.values()],
    heldOfficeUnresolved,
    incumbentOnlyMarks,
    malformedDateRecords,
    clerkFailures: snap.clerkFailures,
  };
}

export type WiClerkCollector = {
  readonly clerkKey: string;
  readonly sourceUrl: string;
  readonly collect: (ctx: AdapterContext) => Promise<{
    readonly candidates: readonly WiLocalCandidateRecord[];
    readonly noncandidacies: readonly WiNoncandidacyReceipt[];
  }>;
};

/**
 * Runs per-clerk collectors with full error isolation so a failure on one clerk NEVER erases
 * other clerks' candidate or noncandidacy records, and stores a contact-free v1 JSON snapshot.
 */
export function createWiLocal2027(collectors: readonly WiClerkCollector[] = []): FilingAdapter {
  return {
    id: WI_LOCAL_2027_SOURCE_ID,
    state: WI_STATE,
    class: 'fragmented',
    conditional: false,
    coversLocalOffices: true,
    async fetch(ctx: AdapterContext): Promise<RawSnapshot | null> {
      if (collectors.length === 0) {
        throw new FilingFetchError(
          'fetch_failed',
          'wi-local-2027 requires configured clerk collectors',
        );
      }

      const candidates: WiLocalCandidateRecord[] = [];
      const noncandidacies: WiNoncandidacyReceipt[] = [];
      const clerkFailures: { readonly clerkKey: string; readonly reason: string }[] = [];
      const parts: string[] = [];
      let succeeded = 0;

      for (const collector of collectors) {
        try {
          const out = await collector.collect(ctx);
          succeeded += 1;
          candidates.push(...out.candidates);
          noncandidacies.push(...out.noncandidacies);
          parts.push(collector.sourceUrl);
        } catch (err) {
          clerkFailures.push({
            clerkKey: collector.clerkKey,
            reason: err instanceof Error ? err.message : 'fetch_failed',
          });
        }
      }

      if (succeeded === 0) {
        throw new FilingFetchError('fetch_failed', 'all Wisconsin local clerk collectors failed');
      }

      const payload: WiLocal2027SnapshotPayload = {
        version: 1,
        candidates,
        noncandidacies,
        clerkFailures,
      };
      const body = Buffer.from(JSON.stringify(payload), 'utf8');
      const sha256 = createHash('sha256').update(body).digest('hex');
      if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
        return null;
      }

      return putRawSnapshot(ctx.run.bucket, {
        state: WI_STATE,
        source: WI_LOCAL_2027_SOURCE_ID,
        now: ctx.run.now,
        ext: 'txt',
        body,
        url: collectors[0]?.sourceUrl ?? 'https://elections.wi.gov/',
        status: 200,
        parts,
      });
    },
    parse: parseWiLocal2027,
  };
}

export const wiLocal2027: FilingAdapter = createWiLocal2027();

export {
  WI_JOINT_COURT_CONSTITUENTS,
  WI_SPRING_2027_CLOCKS,
  WI_SPRING_2027_ELECTION_DATE,
  classifyWiNoncandidacyReceipt,
  evaluateWiConditionalExtension,
  evaluateWiJudicialEthicsRows,
  matchWiExactPosition,
  parseWiClerkDateStrict,
  parseWiCoordinateCandidateTable,
  type WiClockId,
  type WiConditionalExtensionDecision,
  type WiEthicsSeiEvaluation,
  type WiEthicsSeiRowInput,
  type WiJointCourtConstituent,
  type WiLocalCandidateRecord,
  type WiLocalCandidateStage,
  type WiNeenahRowToken,
  type WiNoncandidacyDateType,
  type WiNoncandidacyReceipt,
  type WiNoncandidacyTiming,
  type WiSpringClockEntry,
} from './parse.ts';
