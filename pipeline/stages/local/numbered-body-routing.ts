// Nationwide numbered-body family router, failed-source alternate-custodian escalation ladder,
// and dual-clock winter-turnover vs open-filing coordinator.
//
// Generalizes across all 50 states (including Western irrigation/drainage/metro districts in
// CO, TX, WA, NE, KS, MO, IL, CA, ID, MT, OR, WY, AZ, NM, UT, ND, SD, OK):
// 1. Groups numbered special districts by `(state, countyFips, normalizedTitleStem)` so shared
//    management publishers can be discovered without ever auto-fanning out rosters to unlisted
//    numbers or inventing offices across number gaps.
// 2. Quarantines identical document digests (SHA-256) claimed by incompatible bodies.
// 3. Implements the deterministic fallback custodian escalation ladder when a primary source
//    fails or goes dark — NEVER retrying a stopped/refused host via an alternate hostname.
// 4. Keeps winter term-turnover clocks and open/January candidate-filing clocks independent so
//    a future filing close never suppresses an active changing candidate list or winter handover.
import { createHash } from 'node:crypto';

export type NumberedBodyRecord = {
  readonly unitKey: string;
  readonly state: string;
  readonly countyFips: string;
  readonly legalName: string;
  readonly active: boolean;
  readonly hasModeledOffice: boolean;
  readonly sourceHost?: string | null;
};

export type NumberedBodyFamily = {
  readonly familyKey: string;
  readonly state: string;
  readonly countyFips: string;
  readonly stem: string;
  readonly members: readonly (NumberedBodyRecord & { readonly districtNumber: number })[];
  readonly activeUnmodeledCount: number;
  readonly inactiveWithActiveSiblingCount: number;
  readonly missingNumbersNotAutoCreated: readonly number[];
};

const TRAILING_NUM_RE = /(?:\b(?:no\.?|number|nos\.?)\s*|#\s*|\s+)(\d{1,3})$/iu;

/** Extracts `(stem, districtNumber)` from a numbered local government name, or null if unnumbered. */
export function parseNumberedBodyIdentity(
  legalName: string,
): { readonly stem: string; readonly districtNumber: number } | null {
  const clean = legalName.replace(/\s+/gu, ' ').trim();
  const numMatch = TRAILING_NUM_RE.exec(clean);
  if (!numMatch?.[1]) return null;
  const districtNumber = Number(numMatch[1]);
  if (!Number.isSafeInteger(districtNumber) || districtNumber < 1 || districtNumber > 999) {
    return null;
  }
  const stem = clean
    .slice(0, numMatch.index)
    .toLowerCase()
    .replace(/\b(?:no\.?|number|nos\.?)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  if (stem === '') return null;
  return { stem, districtNumber };
}

/**
 * Groups numbered bodies nationwide by `(state, countyFips, normalizedTitleStem)`.
 * Records gaps in a numeric sequence ONLY as diagnostics (`missingNumbersNotAutoCreated`) and
 * never fabricates an office or auto-assigns a sibling's host without independent unit proof.
 */
export function groupNumberedBodyFamilies(
  records: readonly NumberedBodyRecord[],
): readonly NumberedBodyFamily[] {
  const buckets = new Map<
    string,
    {
      state: string;
      countyFips: string;
      stem: string;
      members: (NumberedBodyRecord & { readonly districtNumber: number })[];
    }
  >();

  for (const rec of records) {
    const parsed = parseNumberedBodyIdentity(rec.legalName);
    if (parsed === null) continue;
    const familyKey = `${rec.state}|${rec.countyFips}|${parsed.stem}`;
    const bucket = buckets.get(familyKey) ?? {
      state: rec.state,
      countyFips: rec.countyFips,
      stem: parsed.stem,
      members: [],
    };
    bucket.members.push({ ...rec, districtNumber: parsed.districtNumber });
    buckets.set(familyKey, bucket);
  }

  const out: NumberedBodyFamily[] = [];
  for (const [familyKey, bucket] of buckets.entries()) {
    bucket.members.sort((a, b) => a.districtNumber - b.districtNumber);
    const hasActiveSibling = bucket.members.some((m) => m.active);
    const activeUnmodeledCount = bucket.members.filter(
      (m) => m.active && !m.hasModeledOffice,
    ).length;
    const inactiveWithActiveSiblingCount = hasActiveSibling
      ? bucket.members.filter((m) => !m.active && !m.hasModeledOffice).length
      : 0;

    const presentNums = new Set(bucket.members.map((m) => m.districtNumber));
    const minNum = bucket.members[0]?.districtNumber ?? 0;
    const maxNum = bucket.members[bucket.members.length - 1]?.districtNumber ?? 0;
    const missingNumbersNotAutoCreated: number[] = [];
    if (maxNum - minNum <= 50) {
      for (let n = minNum; n <= maxNum; n++) {
        if (!presentNums.has(n)) missingNumbersNotAutoCreated.push(n);
      }
    }

    out.push({
      familyKey,
      state: bucket.state,
      countyFips: bucket.countyFips,
      stem: bucket.stem,
      members: bucket.members,
      activeUnmodeledCount,
      inactiveWithActiveSiblingCount,
      missingNumbersNotAutoCreated,
    });
  }
  return out.sort((a, b) => a.familyKey.localeCompare(b.familyKey));
}

// ---------------------------------------------------------------------------------------------
// Failed-source recovery & alternate-custodian escalation ladder

export type CustodianTier =
  | 'election_administrator'
  | 'governing_body'
  | 'registrar'
  | 'state_filing_or_auditor'
  | 'minutes_and_organizing_authority';

export const CUSTODIAN_ESCALATION_ORDER: readonly CustodianTier[] = Object.freeze([
  'election_administrator',
  'governing_body',
  'registrar',
  'state_filing_or_auditor',
  'minutes_and_organizing_authority',
]);

export type CustodianCandidate = {
  readonly tier: CustodianTier;
  readonly host: string;
  readonly url: string;
  readonly publisherGroup?: string;
};

export type CustodianSelectionResult =
  | { readonly kind: 'select'; readonly candidate: CustodianCandidate }
  | {
      readonly kind: 'exhausted';
      readonly skippedStoppedHosts: readonly string[];
      readonly needsRecordsRequestQueue: true;
    };

/**
 * Selects the next eligible independent custodian when a primary source fails, stops, or goes
 * dark, strictly following the approved custodian ladder and NEVER retrying a stopped/refused
 * host or publisher group under an alternate hostname.
 */
export function selectFallbackCustodian(params: {
  readonly candidates: readonly CustodianCandidate[];
  readonly stoppedHosts: ReadonlySet<string>;
  readonly stoppedPublisherGroups?: ReadonlySet<string>;
  readonly failedUrls: ReadonlySet<string>;
}): CustodianSelectionResult {
  const skippedStoppedHosts: string[] = [];
  const normalizedStopped = new Set(
    [...params.stoppedHosts].map((h) =>
      h
        .trim()
        .toLowerCase()
        .replace(/^www\./u, ''),
    ),
  );
  const stoppedPublishers = new Set(
    [...(params.stoppedPublisherGroups ?? [])].map((g) => g.trim().toLowerCase()),
  );

  for (const tier of CUSTODIAN_ESCALATION_ORDER) {
    for (const candidate of params.candidates) {
      if (candidate.tier !== tier) continue;
      if (params.failedUrls.has(candidate.url)) continue;
      const hostNorm = candidate.host
        .trim()
        .toLowerCase()
        .replace(/^www\./u, '');
      const pubNorm = (candidate.publisherGroup ?? '').trim().toLowerCase();
      if (normalizedStopped.has(hostNorm) || (pubNorm !== '' && stoppedPublishers.has(pubNorm))) {
        skippedStoppedHosts.push(candidate.host);
        continue;
      }
      return { kind: 'select', candidate };
    }
  }

  return {
    kind: 'exhausted',
    skippedStoppedHosts,
    needsRecordsRequestQueue: true,
  };
}

/**
 * Computes SHA-256 of fetched content and flags cross-entity duplicate-byte claims so identical
 * documents served under two unrelated unit keys trigger quarantine rather than double credit.
 */
export function detectDuplicateAttachmentConflict(params: {
  readonly unitKey: string;
  readonly bytes: Uint8Array;
  readonly registry: Map<string, string>;
}): { readonly sha256: string; readonly conflictWithUnitKey: string | null } {
  const sha256 = createHash('sha256').update(params.bytes).digest('hex');
  const prior = params.registry.get(sha256);
  if (prior !== undefined && prior !== params.unitKey) {
    return { sha256, conflictWithUnitKey: prior };
  }
  params.registry.set(sha256, params.unitKey);
  return { sha256, conflictWithUnitKey: null };
}

// ---------------------------------------------------------------------------------------------
// Dual-clock scheduler: winter term turnover vs open/January candidate filing tracks

export type DualClockOfficeInput = {
  readonly officeSlug: string;
  readonly today: string;
  readonly termEndsOn: string | null;
  readonly filingOpensOn: string | null;
  readonly filingClosesOn: string | null;
  readonly writeInClosesOn?: string | null;
};

export type DualClockDecision = {
  readonly officeSlug: string;
  readonly runWinterTurnoverCheck: boolean;
  readonly runFilingListCheck: boolean;
  readonly runWriteInMonitor: boolean;
  readonly simultaneousClocksActive: boolean;
};

/**
 * Evaluates independent winter term-turnover and candidate-filing clocks for an office.
 * A future filing close date (e.g. Illinois write-in or Missouri 2028 independent petition)
 * never suppresses an already-open filing watch, and a winter term handover never cancels an
 * overlapping January candidate filing check.
 */
export function evaluateDualOfficeClocks(input: DualClockOfficeInput): DualClockDecision {
  const runWinterTurnoverCheck =
    input.termEndsOn !== null &&
    input.termEndsOn >= `${input.today.slice(0, 4)}-01-01` &&
    input.termEndsOn <= `${input.today.slice(0, 4)}-01-31`
      ? true
      : input.termEndsOn !== null &&
        input.termEndsOn.endsWith('-12-31') &&
        Math.abs(
          Date.parse(`${input.today}T00:00:00Z`) - Date.parse(`${input.termEndsOn}T00:00:00Z`),
        ) <=
          31 * 86_400_000;

  const runFilingListCheck =
    input.filingClosesOn !== null &&
    input.today <= input.filingClosesOn &&
    (input.filingOpensOn === null || input.today >= input.filingOpensOn);

  const runWriteInMonitor =
    input.writeInClosesOn !== undefined &&
    input.writeInClosesOn !== null &&
    input.filingClosesOn !== null &&
    input.today > input.filingClosesOn &&
    input.today <= input.writeInClosesOn;

  return {
    officeSlug: input.officeSlug,
    runWinterTurnoverCheck,
    runFilingListCheck,
    runWriteInMonitor,
    simultaneousClocksActive: runWinterTurnoverCheck && (runFilingListCheck || runWriteInMonitor),
  };
}
