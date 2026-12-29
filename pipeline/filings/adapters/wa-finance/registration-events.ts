// Independent registration, declaration, withdrawal, and discontinuation event ledger for
// Washington Public Disclosure Commission candidate campaigns.
//
// Core invariants:
// 1. Key every active candidacy by authority + state + cycle + candidacy_id + target so two races
//    for one person never merge and distinct entrants for the same seat always survive.
// 2. Project registered, declared, withdrew, and discontinued strictly independently. Declarations
//    without registration dates, out-of-order arrivals (declaration before registration), and
//    same-day pairs each preserve all dates independently without inventing dates from updated_at.
// 3. Retain undated status labels and missing-date campaigns for review rather than fabricating
//    dates; never move an existing campaign across offices on a corrected label.
// 4. Never derive ballot status or party from a committee filing; join to a ballot only on direct
//    election-authority evidence or independently reviewed identity links.
// 5. Retain a single registration event with the full set of candidate watch keys for ambiguous
//    multi-office Washington city council campaigns and require explicit position proof before
//    narrowing.
import { createHash } from 'node:crypto';
import {
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  StateCodeSchema,
  looksPersonal,
} from '@citizenrun/shared';
import { z } from 'zod';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { EarlyCandidacyEvidenceRecord, SourceChannel } from '../../registration-events.ts';
import { EarlyCandidacyEvidenceRecordSchema } from '../../registration-events.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';
import { WA_FINANCE_SOURCE_ID, WA_FINANCE_STATE, parseWaFinanceCampaignCsv } from './adapter.ts';
import type { WaFinanceCampaignRecord } from './adapter.ts';
import { resolveOffice } from './contest-map.ts';

export const WA_FINANCE_AUTHORITY_ID = 'wa-pdc';

export const WA_FINANCE_EVENT_KINDS = [
  'registered',
  'declared',
  'withdrew',
  'discontinued',
] as const;
export const WaFinanceEventKindSchema = z.enum(WA_FINANCE_EVENT_KINDS);
export type WaFinanceEventKind = z.infer<typeof WaFinanceEventKindSchema>;

export const WA_FINANCE_SCOPE_DECISIONS = [
  'resolved',
  'position_review',
  'pool_review',
  'boundary_review',
  'council_review_only',
  'identity_review',
  'unmatched_lead',
] as const;
export const WaFinanceScopeDecisionSchema = z.enum(WA_FINANCE_SCOPE_DECISIONS);
export type WaFinanceScopeDecision = z.infer<typeof WaFinanceScopeDecisionSchema>;

export const WA_FINANCE_REVIEW_KINDS = [
  'missing_candidacy_id',
  'missing_office',
  'cycle_mismatch',
  'county_mismatch',
  'reassignment_review',
  'date_correction_review',
  'undated_exit_review',
  'missing_date_review',
  'council_review_only',
  'identity_review',
  'boundary_review',
  'position_review',
  'pool_review',
  'unmatched_lead',
  'non_ballot_source_blocked',
  'personal_data_rejected',
] as const;
export const WaFinanceReviewKindSchema = z.enum(WA_FINANCE_REVIEW_KINDS);
export type WaFinanceReviewKind = z.infer<typeof WaFinanceReviewKindSchema>;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(byteOrder);
}

function sha256Hex(parts: readonly string[]): string {
  return createHash('sha256').update(parts.join('\n'), 'utf8').digest('hex');
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function cleanText(max: number) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((value) => !hasControlChar(value), 'control character');
}

/** Optional richer office target entry supporting county and next-election cycle discrimination. */
export type WaFinanceOfficeTarget = {
  readonly watchKey: string;
  readonly slug: string;
  readonly title: string;
  readonly officeTypeId: string;
  readonly jurisdictionKey: string;
  readonly jurisdictionName: string;
  readonly countyName: string | null;
  readonly districtKey: string | null;
  readonly seats: number | null;
  readonly placeholder: boolean;
  readonly nextElectionDate?: string | null | undefined;
  readonly termLengthYears?: number | null | undefined;
};

/** Structured target index for one campaign. */
export const WaFinanceTargetSchema = z.strictObject({
  office: cleanText(160),
  jurisdiction: cleanText(200).nullable(),
  jurisdiction_county: cleanText(120).nullable(),
  legislative_district: cleanText(40).nullable(),
  position: cleanText(160).nullable(),
  term_length_years: z.int().min(1).max(20).nullable(),
  target_key: cleanText(600),
});
export type WaFinanceTarget = z.infer<typeof WaFinanceTargetSchema>;

/** Resolved office placement and scope classification for a campaign row. */
export type WaFinanceTargetResolution = {
  readonly watchKey: string | null;
  readonly possibleWatchKeys: readonly string[];
  readonly requiresPositionProof: boolean;
  readonly scopeDecision: WaFinanceScopeDecision;
  readonly reviewKind: WaFinanceReviewKind | null;
  readonly reason: string | null;
};

/** One independent, append-only dated campaign event (never carries party or ballot status). */
export const WaFinanceRegistrationEventSchema = z.strictObject({
  event_id: Hex64Schema,
  candidacy_key: cleanText(900),
  campaign_scope_key: cleanText(300),
  authority_id: cleanText(120),
  state: StateCodeSchema,
  cycle: cleanText(20),
  candidacy_id: cleanText(120),
  target: WaFinanceTargetSchema,
  watch_key: cleanText(900).nullable(),
  possible_watch_keys: z.array(cleanText(900)),
  requires_position_proof: z.boolean(),
  scope_decision: WaFinanceScopeDecisionSchema,
  event_kind: WaFinanceEventKindSchema,
  event_date: IsoDateSchema,
  revision: z.int().min(1),
  observed_at: IsoInstantSchema,
  source_record_id: cleanText(160),
  source_url: SafeUrlSchema,
  edition_id: cleanText(120),
  status_label: cleanText(160).nullable(),
  candidate_label: cleanText(200),
  creates_ballot_status: z.literal(false),
  derives_party: z.literal(false),
  removes_from_ballot: z.literal(false),
});
export type WaFinanceRegistrationEvent = z.infer<typeof WaFinanceRegistrationEventSchema>;

/** Undated status or missing-date campaign retained for explicit review without invented dates. */
export const WaFinanceMissingDateRecordSchema = z.strictObject({
  record_id: Hex64Schema,
  campaign_scope_key: cleanText(300),
  authority_id: cleanText(120),
  state: StateCodeSchema,
  cycle: cleanText(20),
  candidacy_id: cleanText(120),
  target_key: cleanText(600),
  watch_key: cleanText(900).nullable(),
  possible_watch_keys: z.array(cleanText(900)),
  kind: z.enum(['undated_exit', 'missing_dates']),
  status_label: cleanText(160).nullable(),
  source_record_id: cleanText(160),
  edition_id: cleanText(120),
  observed_at: IsoInstantSchema,
  invented_date: z.literal(false),
});
export type WaFinanceMissingDateRecord = z.infer<typeof WaFinanceMissingDateRecordSchema>;

/** Review item emitted for ambiguity, target reassignment, date correction, undated exits, or malformed scope. */
export const WaFinanceReviewItemSchema = z.strictObject({
  review_id: Hex64Schema,
  kind: WaFinanceReviewKindSchema,
  authority_id: cleanText(120),
  state: StateCodeSchema,
  cycle: cleanText(20),
  candidacy_id: cleanText(120).nullable(),
  source_record_id: cleanText(160),
  watch_key: cleanText(900).nullable(),
  possible_watch_keys: z.array(cleanText(900)),
  affected_watch_keys: z.array(cleanText(900)),
  edition_id: cleanText(120),
  observed_at: IsoInstantSchema,
  reason: cleanText(400),
});
export type WaFinanceReviewItem = z.infer<typeof WaFinanceReviewItemSchema>;

/** Durable per-campaign head state keyed strictly by authority + state + cycle + candidacy_id. */
export const WaFinanceCampaignHeadSchema = z.strictObject({
  campaign_scope_key: cleanText(300),
  candidacy_key: cleanText(900),
  authority_id: cleanText(120),
  state: StateCodeSchema,
  cycle: cleanText(20),
  candidacy_id: cleanText(120),
  target: WaFinanceTargetSchema,
  watch_key: cleanText(900).nullable(),
  possible_watch_keys: z.array(cleanText(900)),
  requires_position_proof: z.boolean(),
  scope_decision: WaFinanceScopeDecisionSchema,
  candidate_label: cleanText(200),
  dates: z.strictObject({
    registered: IsoDateSchema.nullable(),
    declared: IsoDateSchema.nullable(),
    withdrew: IsoDateSchema.nullable(),
    discontinued: IsoDateSchema.nullable(),
  }),
  status_labels: z.array(cleanText(160)),
  source_record_id: cleanText(160),
  first_observed_at: IsoInstantSchema,
  latest_observed_at: IsoInstantSchema,
  latest_edition_id: cleanText(120),
});
export type WaFinanceCampaignHead = z.infer<typeof WaFinanceCampaignHeadSchema>;

/** Complete append-only ledger state for replaying Washington finance campaign snapshots. */
export type WaFinanceEventLedgerState = {
  readonly campaigns: ReadonlyMap<string, WaFinanceCampaignHead>;
  readonly events: readonly WaFinanceRegistrationEvent[];
  readonly missingDateStatuses: readonly WaFinanceMissingDateRecord[];
  readonly reviews: readonly WaFinanceReviewItem[];
  readonly refreshQueueWatchKeys: readonly string[];
};

export type WaFinanceReplayCounts = {
  readonly campaignsProcessed: number;
  readonly newCampaigns: number;
  readonly registered: number;
  readonly declared: number;
  readonly withdrew: number;
  readonly discontinued: number;
  readonly declarationsWithoutRegistration: number;
  readonly undatedExits: number;
  readonly missingDateCampaigns: number;
  readonly reassignmentReviews: number;
  readonly dateCorrectionReviews: number;
  readonly ambiguousCouncilCampaigns: number;
  readonly boundaryReviews: number;
  readonly positionReviews: number;
  readonly poolReviews: number;
  readonly unmatchedLeads: number;
  readonly notCandidate: number;
  readonly personalDataRejected: number;
  readonly errors: number;
};

export type WaFinanceReplayResult = {
  readonly state: WaFinanceEventLedgerState;
  readonly newEvents: readonly WaFinanceRegistrationEvent[];
  readonly newMissingDateStatuses: readonly WaFinanceMissingDateRecord[];
  readonly newReviews: readonly WaFinanceReviewItem[];
  readonly newlyQueuedWatchKeys: readonly string[];
  readonly counts: WaFinanceReplayCounts;
  readonly changed: boolean;
};

/** Creates an empty append-only ledger state. */
export function emptyWaFinanceLedger(): WaFinanceEventLedgerState {
  return {
    campaigns: new Map(),
    events: [],
    missingDateStatuses: [],
    reviews: [],
    refreshQueueWatchKeys: [],
  };
}

/** Stable campaign scope key: authority + state + cycle + candidacy_id (never person_id alone). */
export function buildWaFinanceCampaignScopeKey(input: {
  readonly authorityId: string;
  readonly state: string;
  readonly cycle: string | number;
  readonly candidacyId: string;
}): string {
  return [
    input.authorityId.trim().toLowerCase(),
    input.state.trim().toUpperCase(),
    String(input.cycle).trim(),
    input.candidacyId.trim(),
  ].join('|');
}

/** Deterministic target fingerprint indexing office, jurisdiction, county, district, position, and term length. */
export function buildWaFinanceTarget(input: {
  readonly office: string;
  readonly jurisdiction: string | null;
  readonly jurisdictionCounty: string | null;
  readonly legislativeDistrict: string | null;
  readonly position: string | null;
  readonly termLengthYears?: number | null | undefined;
}): WaFinanceTarget {
  const office = input.office.trim();
  const jurisdiction = input.jurisdiction === null ? null : input.jurisdiction.trim() || null;
  const jurisdictionCounty =
    input.jurisdictionCounty === null ? null : input.jurisdictionCounty.trim() || null;
  const legislativeDistrict =
    input.legislativeDistrict === null ? null : input.legislativeDistrict.trim() || null;
  const position = input.position === null ? null : input.position.trim() || null;
  const termLengthYears = input.termLengthYears ?? null;
  const parts = [
    `office=${office.toUpperCase()}`,
    `jurisdiction=${(jurisdiction ?? '').toUpperCase()}`,
    `county=${(jurisdictionCounty ?? '').toUpperCase()}`,
    `ld=${(legislativeDistrict ?? '').toUpperCase()}`,
    `position=${(position ?? '').toUpperCase()}`,
    ...(termLengthYears === null ? [] : [`term=${String(termLengthYears)}`]),
  ];
  return WaFinanceTargetSchema.parse({
    office,
    jurisdiction,
    jurisdiction_county: jurisdictionCounty,
    legislative_district: legislativeDistrict,
    position,
    term_length_years: termLengthYears,
    target_key: parts.join('|'),
  });
}

/** Full candidacy key combining authority + state + cycle + candidacy_id + target_key. */
export function buildWaFinanceCandidacyKey(input: {
  readonly authorityId: string;
  readonly state: string;
  readonly cycle: string | number;
  readonly candidacyId: string;
  readonly targetKey: string;
}): string {
  return `${buildWaFinanceCampaignScopeKey(input)}|${input.targetKey}`;
}

function normalizeMunicipalityName(raw: string): {
  place: string;
  kind: 'CITY' | 'TOWN' | null;
  hasBoundaryMarker: boolean;
} {
  const hasBoundaryMarker = /\*\s*$/u.test(raw);
  const stripped = raw
    .replace(/\s*\*\s*$/u, '')
    .trim()
    .toUpperCase();
  const match = /^(CITY|TOWN) OF (.+)$/u.exec(stripped);
  if (match !== null) {
    return {
      place: (match[2] ?? '').trim(),
      kind: match[1] === 'CITY' ? 'CITY' : 'TOWN',
      hasBoundaryMarker,
    };
  }
  const suffixMatch = /^(.+?)\s+(CITY|TOWN)$/u.exec(stripped);
  if (suffixMatch !== null) {
    return {
      place: (suffixMatch[1] ?? '').trim(),
      kind: suffixMatch[2] === 'CITY' ? 'CITY' : 'TOWN',
      hasBoundaryMarker,
    };
  }
  return { place: stripped, kind: null, hasBoundaryMarker };
}

function normalizeCounty(raw: string | null): string | null {
  if (raw === null) return null;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/\s+COUNTY$/u, '')
    .replace(/\s+CO$/u, '')
    .trim();
  return cleaned === '' ? null : cleaned;
}

/** Converts a `ParseContext` into `WaFinanceOfficeTarget[]` when a richer target inventory is not supplied. */
export function officeTargetsFromParseContext(parse: ParseContext): WaFinanceOfficeTarget[] {
  const unitByKey = new Map(parse.jurisdictions.map((unit) => [unit.key, unit]));
  const electionDatesBySlug = new Map<string, string[]>();
  for (const election of parse.elections) {
    const existing = electionDatesBySlug.get(election.officeSlug) ?? [];
    existing.push(election.date);
    electionDatesBySlug.set(election.officeSlug, existing);
  }
  return parse.offices.map((office: ContestOffice) => {
    const unit = unitByKey.get(office.jurisdictionKey);
    const parent = unit?.parentKey ? unitByKey.get(unit.parentKey) : undefined;
    const countyName =
      unit?.kind === 'county'
        ? normalizeCounty(unit.name)
        : parent?.kind === 'county'
          ? normalizeCounty(parent.name)
          : null;
    const dates = electionDatesBySlug.get(office.slug)?.sort(byteOrder) ?? [];
    return {
      watchKey: office.slug,
      slug: office.slug,
      title: office.title,
      officeTypeId: office.officeTypeId,
      jurisdictionKey: office.jurisdictionKey,
      jurisdictionName: unit?.name ?? office.title,
      countyName,
      districtKey: office.districtKey,
      seats: office.seats,
      placeholder: office.placeholder,
      nextElectionDate: dates[0] ?? null,
    };
  });
}

function matchingMunicipalTargets(
  record: WaFinanceCampaignRecord,
  officeTypeId: 'city-council' | 'mayor',
  targets: readonly WaFinanceOfficeTarget[],
): { matches: WaFinanceOfficeTarget[]; hasBoundaryMarker: boolean } {
  if (record.jurisdiction === null) {
    return { matches: [], hasBoundaryMarker: false };
  }
  const muni = normalizeMunicipalityName(record.jurisdiction);
  const recordCounty = normalizeCounty(record.jurisdictionCounty);
  const matches = targets
    .filter((target) => {
      if (target.placeholder || target.officeTypeId !== officeTypeId) {
        return false;
      }
      const targetMuni = normalizeMunicipalityName(target.jurisdictionName);
      if (targetMuni.place !== muni.place) {
        return false;
      }
      if (muni.kind !== null && targetMuni.kind !== null && targetMuni.kind !== muni.kind) {
        return false;
      }
      if (
        recordCounty !== null &&
        target.countyName !== null &&
        normalizeCounty(target.countyName) !== recordCounty
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => byteOrder(a.watchKey, b.watchKey));
  return { matches, hasBoundaryMarker: muni.hasBoundaryMarker };
}

/**
 * Resolves a Washington PDC campaign target against modeled offices while enforcing strict scope
 * rules:
 * - Ambiguous multi-office council campaigns (e.g. Tacoma, Everett, Seattle, Spokane, Vancouver)
 *   NEVER attach twice and NEVER infer a division from trailing slug numbers or row order; they
 *   retain ONE event with `watchKey: null`, `possibleWatchKeys: [...]`, `requiresPositionProof: true`,
 *   and `scopeDecision: 'council_review_only'`.
 * - Distinct next-election cycles on duplicate titles CAN discriminate when every candidate row
 *   has an explicit verified next election year and exactly one matches the campaign's cycle.
 * - Multi-county boundary markers (`*`), numbered positions on a single council slug, and missing
 *   positions on a council pool each receive an explicit review classification.
 */
export function resolveWaFinanceTarget(
  record: WaFinanceCampaignRecord,
  options: {
    readonly parse?: ParseContext | undefined;
    readonly officeTargets?: readonly WaFinanceOfficeTarget[] | undefined;
  },
): WaFinanceTargetResolution {
  if (record.office === null) {
    return {
      watchKey: null,
      possibleWatchKeys: [],
      requiresPositionProof: false,
      scopeDecision: 'unmatched_lead',
      reviewKind: 'missing_office',
      reason: 'campaign names no office sought',
    };
  }
  const officeUpper = record.office.trim().toUpperCase();
  const targets =
    options.officeTargets ?? (options.parse ? officeTargetsFromParseContext(options.parse) : []);
  const cyclePrefix = `${String(record.electionYear)}-`;

  if (officeUpper === 'CITY COUNCIL MEMBER') {
    const { matches, hasBoundaryMarker } = matchingMunicipalTargets(
      record,
      'city-council',
      targets,
    );
    if (matches.length === 0) {
      return {
        watchKey: null,
        possibleWatchKeys: [],
        requiresPositionProof: true,
        scopeDecision: 'unmatched_lead',
        reviewKind: 'unmatched_lead',
        reason: `no modeled city council office matched ${record.jurisdiction ?? 'unknown jurisdiction'}`,
      };
    }
    if (matches.length > 1) {
      // Positive cycle discriminator: only narrow when EVERY candidate office has a modeled
      // nextElectionDate and exactly one matches the campaign's election year. If any office lacks
      // a modeled next date (e.g. Washington duplicate-title pairs), never guess.
      const allDated = matches.every((target) => target.nextElectionDate != null);
      if (allDated) {
        const byCycle = matches.filter((target) =>
          target.nextElectionDate?.startsWith(cyclePrefix),
        );
        if (byCycle.length === 1 && byCycle[0] !== undefined) {
          const single = byCycle[0];
          const decision: WaFinanceScopeDecision = hasBoundaryMarker
            ? 'boundary_review'
            : record.position !== null
              ? 'position_review'
              : 'pool_review';
          return {
            watchKey: single.watchKey,
            possibleWatchKeys: [single.watchKey],
            requiresPositionProof: true,
            scopeDecision: decision,
            reviewKind: decision,
            reason: `narrowed by verified election cycle ${String(record.electionYear)}; position proof still required`,
          };
        }
      }
      const possible = uniqueSorted(matches.map((target) => target.watchKey));
      return {
        watchKey: null,
        possibleWatchKeys: possible,
        requiresPositionProof: true,
        scopeDecision: 'council_review_only',
        reviewKind: 'council_review_only',
        reason: `ambiguous across ${String(possible.length)} modeled council offices; explicit position proof required before narrowing`,
      };
    }
    const single = matches[0];
    if (single === undefined) {
      return {
        watchKey: null,
        possibleWatchKeys: [],
        requiresPositionProof: true,
        scopeDecision: 'unmatched_lead',
        reviewKind: 'unmatched_lead',
        reason: `no modeled city council office matched ${record.jurisdiction ?? 'unknown jurisdiction'}`,
      };
    }
    if (hasBoundaryMarker) {
      return {
        watchKey: single.watchKey,
        possibleWatchKeys: [single.watchKey],
        requiresPositionProof: true,
        scopeDecision: 'boundary_review',
        reviewKind: 'boundary_review',
        reason:
          'jurisdiction carries multi-county boundary asterisk; verify county and charter boundary',
      };
    }
    if (record.position !== null) {
      return {
        watchKey: single.watchKey,
        possibleWatchKeys: [single.watchKey],
        requiresPositionProof: true,
        scopeDecision: 'position_review',
        reviewKind: 'position_review',
        reason: 'single council slug with stated position; verify seat mapping before promotion',
      };
    }
    return {
      watchKey: single.watchKey,
      possibleWatchKeys: [single.watchKey],
      requiresPositionProof: true,
      scopeDecision: 'pool_review',
      reviewKind: 'pool_review',
      reason: 'council campaign states no position; keep in pool review until position is proven',
    };
  }

  if (officeUpper === 'MAYOR') {
    const { matches, hasBoundaryMarker } = matchingMunicipalTargets(record, 'mayor', targets);
    if (matches.length === 1 && matches[0] !== undefined) {
      const single = matches[0];
      if (hasBoundaryMarker) {
        return {
          watchKey: single.watchKey,
          possibleWatchKeys: [single.watchKey],
          requiresPositionProof: false,
          scopeDecision: 'boundary_review',
          reviewKind: 'boundary_review',
          reason: 'mayor jurisdiction carries boundary asterisk; verify county scope',
        };
      }
      if (single.seats === 1) {
        return {
          watchKey: single.watchKey,
          possibleWatchKeys: [single.watchKey],
          requiresPositionProof: false,
          scopeDecision: 'resolved',
          reviewKind: null,
          reason: null,
        };
      }
    }
    if (matches.length > 1) {
      const possible = uniqueSorted(matches.map((target) => target.watchKey));
      return {
        watchKey: null,
        possibleWatchKeys: possible,
        requiresPositionProof: true,
        scopeDecision: 'identity_review',
        reviewKind: 'identity_review',
        reason: `ambiguous across ${String(possible.length)} mayor offices`,
      };
    }
  }

  // Fallback to existing deterministic contest-map resolver when ParseContext is supplied.
  if (options.parse !== undefined) {
    const positionFormatted =
      record.position === null
        ? null
        : /^\d+$/u.test(record.position)
          ? `POSITION ${record.position}`
          : record.position;
    const district =
      record.legislativeDistrict === null
        ? positionFormatted
        : `DISTRICT ${record.legislativeDistrict}${positionFormatted === null ? '' : ` ${positionFormatted}`}`;
    const officeText = [record.office, record.jurisdiction, district]
      .filter((part): part is string => part !== null)
      .join(', ');
    const slug = resolveOffice(
      {
        name: record.name,
        first_name: null,
        middle_name: null,
        last_name: record.name,
        suffix: null,
        office_text: officeText,
        district_text: district,
        jurisdiction_text: record.jurisdiction,
        party: null,
        filed_on: record.dates.registered,
        status: 'committee_registered',
        election_date: record.electionDate ?? `${String(record.electionYear)}-11-03`,
        source_url: record.sourceUrl,
      },
      options.parse,
    );
    if (slug !== null) {
      return {
        watchKey: slug,
        possibleWatchKeys: [slug],
        requiresPositionProof: false,
        scopeDecision: 'resolved',
        reviewKind: null,
        reason: null,
      };
    }
  }

  // Fallback direct title + county check against explicit officeTargets (e.g. non-municipal rows).
  if (targets.length > 0 && record.jurisdiction !== null) {
    const targetTitle = normaliseOfficeText(record.office);
    const recordCounty = normalizeCounty(record.jurisdictionCounty);
    const matched = targets.filter(
      (target) =>
        !target.placeholder &&
        normaliseOfficeText(target.title) === targetTitle &&
        (recordCounty === null ||
          target.countyName === null ||
          normalizeCounty(target.countyName) === recordCounty),
    );
    if (matched.length === 1 && matched[0] !== undefined) {
      return {
        watchKey: matched[0].watchKey,
        possibleWatchKeys: [matched[0].watchKey],
        requiresPositionProof: false,
        scopeDecision: 'resolved',
        reviewKind: null,
        reason: null,
      };
    }
    if (matched.length > 1) {
      const possible = uniqueSorted(matched.map((target) => target.watchKey));
      return {
        watchKey: null,
        possibleWatchKeys: possible,
        requiresPositionProof: true,
        scopeDecision: 'identity_review',
        reviewKind: 'identity_review',
        reason: `ambiguous across ${String(possible.length)} modeled offices; explicit proof required`,
      };
    }
  }

  return {
    watchKey: null,
    possibleWatchKeys: [],
    requiresPositionProof: false,
    scopeDecision: 'unmatched_lead',
    reviewKind: 'unmatched_lead',
    reason: 'no modeled office matched campaign target; kept as early registration lead',
  };
}

/** Classifies whether a status label represents an explicit exit lacking its own date. */
function isUndatedExitLabel(record: WaFinanceCampaignRecord): boolean {
  const normalized = (record.statusLabel ?? '').trim().toLowerCase();
  if (normalized === 'candidate discontinued campaign' && record.dates.discontinued === null) {
    return true;
  }
  if (normalized === 'candidate withdrew' && record.dates.withdrew === null) {
    return true;
  }
  return false;
}

/** Input to replay a batch of Washington PDC campaign records into the append-only ledger. */
export type ReplayWaFinanceEventsInput = {
  readonly records: readonly WaFinanceCampaignRecord[];
  readonly priorState?: WaFinanceEventLedgerState | undefined;
  readonly authorityId?: string | undefined;
  readonly editionId: string;
  readonly observedAt: string;
  readonly parse?: ParseContext | undefined;
  readonly officeTargets?: readonly WaFinanceOfficeTarget[] | undefined;
  readonly csvCounts?: {
    readonly notCandidate: number;
    readonly personalDataRejected: number;
    readonly errors: number;
  };
};

/**
 * Pure append-only replay of Washington PDC candidate campaign rows into independent
 * `registered`, `declared`, `withdrew`, and `discontinued` events.
 *
 * Guarantees:
 * - Replaying the exact same snapshot emits zero new events, zero new reviews, and `changed: false`.
 * - Replaying an empty snapshot or a snapshot missing prior campaigns deletes nothing.
 * - Declarations without a registration date and out-of-order arrivals (declaration then later
 *   registration) never overwrite or roll back prior dates.
 * - Target changes on an existing `(authority, state, cycle, candidacy_id)` NEVER move the
 *   campaign across offices; they emit `reassignment_review` and enqueue both old and new affected
 *   watch keys for refresh.
 * - Missing-date statuses (including undated discontinuations) are retained for review without
 *   ever inventing a date from `updated_at`.
 */
export function replayWaFinanceRegistrationEvents(
  input: ReplayWaFinanceEventsInput,
): WaFinanceReplayResult {
  const authorityId = input.authorityId ?? WA_FINANCE_AUTHORITY_ID;
  const prior = input.priorState ?? emptyWaFinanceLedger();

  const campaigns = new Map<string, WaFinanceCampaignHead>(prior.campaigns);
  const events: WaFinanceRegistrationEvent[] = [...prior.events];
  const missingDateStatuses: WaFinanceMissingDateRecord[] = [...prior.missingDateStatuses];
  const reviews: WaFinanceReviewItem[] = [...prior.reviews];
  const refreshQueue = new Set<string>(prior.refreshQueueWatchKeys);

  const existingEventIds = new Set<string>(prior.events.map((event) => event.event_id));
  const existingMissingIds = new Set<string>(
    prior.missingDateStatuses.map((item) => item.record_id),
  );
  const existingReviewIds = new Set<string>(prior.reviews.map((item) => item.review_id));

  const newEvents: WaFinanceRegistrationEvent[] = [];
  const newMissingDateStatuses: WaFinanceMissingDateRecord[] = [];
  const newReviews: WaFinanceReviewItem[] = [];
  const newlyQueuedWatchKeys = new Set<string>();

  const counts = {
    campaignsProcessed: input.records.length,
    newCampaigns: 0,
    registered: 0,
    declared: 0,
    withdrew: 0,
    discontinued: 0,
    declarationsWithoutRegistration: 0,
    undatedExits: 0,
    missingDateCampaigns: 0,
    reassignmentReviews: 0,
    dateCorrectionReviews: 0,
    ambiguousCouncilCampaigns: 0,
    boundaryReviews: 0,
    positionReviews: 0,
    poolReviews: 0,
    unmatchedLeads: 0,
    notCandidate: input.csvCounts?.notCandidate ?? 0,
    personalDataRejected: input.csvCounts?.personalDataRejected ?? 0,
    errors: input.csvCounts?.errors ?? 0,
  };

  const pushReview = (params: {
    readonly kind: WaFinanceReviewKind;
    readonly cycle: string;
    readonly candidacyId: string | null;
    readonly sourceRecordId: string;
    readonly watchKey: string | null;
    readonly possibleWatchKeys: readonly string[];
    readonly affectedWatchKeys: readonly string[];
    readonly reason: string;
    readonly dedupeSalt: string;
  }): boolean => {
    const possible = uniqueSorted(params.possibleWatchKeys);
    const affected = uniqueSorted(params.affectedWatchKeys);
    const reviewId = sha256Hex([
      'wa-finance-review',
      authorityId,
      WA_FINANCE_STATE,
      params.cycle,
      params.candidacyId ?? '',
      params.sourceRecordId,
      params.kind,
      params.watchKey ?? '',
      possible.join(','),
      affected.join(','),
      params.dedupeSalt,
    ]);
    if (existingReviewIds.has(reviewId)) {
      return false;
    }
    const review = WaFinanceReviewItemSchema.parse({
      review_id: reviewId,
      kind: params.kind,
      authority_id: authorityId,
      state: WA_FINANCE_STATE,
      cycle: params.cycle,
      candidacy_id: params.candidacyId,
      source_record_id: params.sourceRecordId,
      watch_key: params.watchKey,
      possible_watch_keys: possible,
      affected_watch_keys: affected,
      edition_id: input.editionId,
      observed_at: input.observedAt,
      reason: params.reason,
    });
    existingReviewIds.add(reviewId);
    reviews.push(review);
    newReviews.push(review);
    for (const key of affected) {
      if (!refreshQueue.has(key)) {
        refreshQueue.add(key);
        newlyQueuedWatchKeys.add(key);
      }
    }
    return true;
  };

  const queueWatchKeys = (keys: readonly string[]) => {
    for (const key of keys) {
      if (!refreshQueue.has(key)) {
        refreshQueue.add(key);
        newlyQueuedWatchKeys.add(key);
      }
    }
  };

  for (const record of input.records) {
    const cycle = String(record.electionYear);

    // Belt-and-suspenders PII guard.
    if (
      looksPersonal(record.name) ||
      (record.jurisdiction !== null && looksPersonal(record.jurisdiction)) ||
      (record.office !== null && looksPersonal(record.office)) ||
      (record.position !== null && looksPersonal(record.position))
    ) {
      counts.personalDataRejected++;
      pushReview({
        kind: 'personal_data_rejected',
        cycle,
        candidacyId: record.candidacyId,
        sourceRecordId: record.sourceRecordId,
        watchKey: null,
        possibleWatchKeys: [],
        affectedWatchKeys: [],
        reason: 'campaign row contained personal contact text and was quarantined',
        dedupeSalt: record.sourceRecordId,
      });
      continue;
    }

    if (record.candidacyId === null) {
      pushReview({
        kind: 'missing_candidacy_id',
        cycle,
        candidacyId: null,
        sourceRecordId: record.sourceRecordId,
        watchKey: null,
        possibleWatchKeys: [],
        affectedWatchKeys: [],
        reason: 'campaign row is missing candidacy_id and cannot be keyed safely',
        dedupeSalt: record.sourceRecordId,
      });
      continue;
    }

    if (record.office === null) {
      pushReview({
        kind: 'missing_office',
        cycle,
        candidacyId: record.candidacyId,
        sourceRecordId: record.sourceRecordId,
        watchKey: null,
        possibleWatchKeys: [],
        affectedWatchKeys: [],
        reason: 'campaign row names no office sought',
        dedupeSalt: record.sourceRecordId,
      });
      continue;
    }

    if (record.electionDate !== null && !record.electionDate.startsWith(`${cycle}-`)) {
      pushReview({
        kind: 'cycle_mismatch',
        cycle,
        candidacyId: record.candidacyId,
        sourceRecordId: record.sourceRecordId,
        watchKey: null,
        possibleWatchKeys: [],
        affectedWatchKeys: [],
        reason: `election_date ${record.electionDate} does not match election_year ${cycle}`,
        dedupeSalt: `${cycle}:${record.electionDate}`,
      });
      continue;
    }

    const scopeKey = buildWaFinanceCampaignScopeKey({
      authorityId,
      state: WA_FINANCE_STATE,
      cycle,
      candidacyId: record.candidacyId,
    });
    const target = buildWaFinanceTarget({
      office: record.office,
      jurisdiction: record.jurisdiction,
      jurisdictionCounty: record.jurisdictionCounty,
      legislativeDistrict: record.legislativeDistrict,
      position: record.position,
    });
    const candidacyKey = buildWaFinanceCandidacyKey({
      authorityId,
      state: WA_FINANCE_STATE,
      cycle,
      candidacyId: record.candidacyId,
      targetKey: target.target_key,
    });
    const resolution = resolveWaFinanceTarget(record, {
      parse: input.parse,
      officeTargets: input.officeTargets,
    });

    const existingHead = campaigns.get(scopeKey);
    if (existingHead !== undefined && existingHead.target.target_key !== target.target_key) {
      // NEVER move an existing campaign across offices on a corrected label: retain prior target
      // and enqueue both old and new affected watch keys for refresh & reassignment review.
      const affected = uniqueSorted([
        ...(existingHead.watch_key === null ? [] : [existingHead.watch_key]),
        ...existingHead.possible_watch_keys,
        ...(resolution.watchKey === null ? [] : [resolution.watchKey]),
        ...resolution.possibleWatchKeys,
      ]);
      const added = pushReview({
        kind: 'reassignment_review',
        cycle,
        candidacyId: record.candidacyId,
        sourceRecordId: record.sourceRecordId,
        watchKey: existingHead.watch_key,
        possibleWatchKeys: existingHead.possible_watch_keys,
        affectedWatchKeys: affected,
        reason: `campaign target changed from "${existingHead.target.target_key}" to "${target.target_key}"; prior placement retained pending reassignment check`,
        dedupeSalt: `${existingHead.target.target_key}->${target.target_key}`,
      });
      if (added) {
        counts.reassignmentReviews++;
      }
      continue;
    }

    let headChanged = false;
    let head: WaFinanceCampaignHead;
    if (existingHead === undefined) {
      counts.newCampaigns++;
      headChanged = true;
      head = WaFinanceCampaignHeadSchema.parse({
        campaign_scope_key: scopeKey,
        candidacy_key: candidacyKey,
        authority_id: authorityId,
        state: WA_FINANCE_STATE,
        cycle,
        candidacy_id: record.candidacyId,
        target,
        watch_key: resolution.watchKey,
        possible_watch_keys: [...resolution.possibleWatchKeys],
        requires_position_proof: resolution.requiresPositionProof,
        scope_decision: resolution.scopeDecision,
        candidate_label: record.name,
        dates: {
          registered: null,
          declared: null,
          withdrew: null,
          discontinued: null,
        },
        status_labels: [],
        source_record_id: record.sourceRecordId,
        first_observed_at: input.observedAt,
        latest_observed_at: input.observedAt,
        latest_edition_id: input.editionId,
      });
      queueWatchKeys(
        resolution.watchKey === null ? resolution.possibleWatchKeys : [resolution.watchKey],
      );
    } else {
      head = existingHead;
    }

    // Track scope review classification once per campaign target.
    if (resolution.reviewKind !== null) {
      const added = pushReview({
        kind: resolution.reviewKind,
        cycle,
        candidacyId: record.candidacyId,
        sourceRecordId: record.sourceRecordId,
        watchKey: resolution.watchKey,
        possibleWatchKeys: resolution.possibleWatchKeys,
        affectedWatchKeys:
          resolution.watchKey === null ? resolution.possibleWatchKeys : [resolution.watchKey],
        reason: resolution.reason ?? `scope review required (${resolution.scopeDecision})`,
        dedupeSalt: `${target.target_key}:${resolution.scopeDecision}`,
      });
      if (added) {
        if (resolution.scopeDecision === 'council_review_only') {
          counts.ambiguousCouncilCampaigns++;
        } else if (resolution.scopeDecision === 'boundary_review') {
          counts.boundaryReviews++;
        } else if (resolution.scopeDecision === 'position_review') {
          counts.positionReviews++;
        } else if (resolution.scopeDecision === 'pool_review') {
          counts.poolReviews++;
        } else if (resolution.scopeDecision === 'unmatched_lead') {
          counts.unmatchedLeads++;
        }
      }
    }

    const updatedDates = { ...head.dates };
    let emittedAnyDate = false;
    for (const eventKind of WA_FINANCE_EVENT_KINDS) {
      const incomingDate = record.dates[eventKind];
      if (incomingDate === null) {
        continue;
      }
      const priorDate = updatedDates[eventKind];
      const existingRevisionsForKind = events.filter(
        (event) => event.campaign_scope_key === scopeKey && event.event_kind === eventKind,
      );
      const alreadyRecordedSameDate = existingRevisionsForKind.some(
        (event) => event.event_date === incomingDate,
      );

      if (priorDate !== null && priorDate !== incomingDate) {
        const added = pushReview({
          kind: 'date_correction_review',
          cycle,
          candidacyId: record.candidacyId,
          sourceRecordId: record.sourceRecordId,
          watchKey: head.watch_key,
          possibleWatchKeys: head.possible_watch_keys,
          affectedWatchKeys: head.watch_key === null ? head.possible_watch_keys : [head.watch_key],
          reason: `${eventKind} date changed from ${priorDate} to ${incomingDate}; prior revision retained`,
          dedupeSalt: `${eventKind}:${priorDate}->${incomingDate}`,
        });
        if (added) {
          counts.dateCorrectionReviews++;
        }
      }

      if (alreadyRecordedSameDate) {
        continue;
      }

      const revision = existingRevisionsForKind.length + 1;
      const eventId = sha256Hex(['wa-finance-event', candidacyKey, eventKind, incomingDate]);
      if (existingEventIds.has(eventId)) {
        continue;
      }

      const eventRecord = WaFinanceRegistrationEventSchema.parse({
        event_id: eventId,
        candidacy_key: candidacyKey,
        campaign_scope_key: scopeKey,
        authority_id: authorityId,
        state: WA_FINANCE_STATE,
        cycle,
        candidacy_id: record.candidacyId,
        target,
        watch_key: head.watch_key,
        possible_watch_keys: [...head.possible_watch_keys],
        requires_position_proof: head.requires_position_proof,
        scope_decision: head.scope_decision,
        event_kind: eventKind,
        event_date: incomingDate,
        revision,
        observed_at: input.observedAt,
        source_record_id: record.sourceRecordId,
        source_url: record.sourceUrl,
        edition_id: input.editionId,
        status_label: record.statusLabel,
        candidate_label: record.name,
        creates_ballot_status: false,
        derives_party: false,
        removes_from_ballot: false,
      });

      existingEventIds.add(eventId);
      events.push(eventRecord);
      newEvents.push(eventRecord);
      emittedAnyDate = true;
      headChanged = true;

      // Update head date (keeping earlier recorded date if a later correction is under review?
      // Retain both revisions in append-only events; head records the first observed date if not
      // set yet, else latest confirmed date while date_correction_review flags the discrepancy).
      updatedDates[eventKind] = incomingDate;
      counts[eventKind]++;
      if (
        eventKind === 'declared' &&
        record.dates.registered === null &&
        updatedDates.registered === null
      ) {
        counts.declarationsWithoutRegistration++;
      }
      queueWatchKeys(head.watch_key === null ? head.possible_watch_keys : [head.watch_key]);
    }

    // Preserve undated explicit exits (e.g. "Candidate discontinued campaign" without discontinued date).
    if (isUndatedExitLabel(record)) {
      const missingId = sha256Hex([
        'wa-finance-missing',
        scopeKey,
        'undated_exit',
        record.statusLabel ?? '',
      ]);
      if (!existingMissingIds.has(missingId)) {
        const missingRec = WaFinanceMissingDateRecordSchema.parse({
          record_id: missingId,
          campaign_scope_key: scopeKey,
          authority_id: authorityId,
          state: WA_FINANCE_STATE,
          cycle,
          candidacy_id: record.candidacyId,
          target_key: target.target_key,
          watch_key: head.watch_key,
          possible_watch_keys: [...head.possible_watch_keys],
          kind: 'undated_exit',
          status_label: record.statusLabel,
          source_record_id: record.sourceRecordId,
          edition_id: input.editionId,
          observed_at: input.observedAt,
          invented_date: false,
        });
        existingMissingIds.add(missingId);
        missingDateStatuses.push(missingRec);
        newMissingDateStatuses.push(missingRec);
        counts.undatedExits++;
        pushReview({
          kind: 'undated_exit_review',
          cycle,
          candidacyId: record.candidacyId,
          sourceRecordId: record.sourceRecordId,
          watchKey: head.watch_key,
          possibleWatchKeys: head.possible_watch_keys,
          affectedWatchKeys: head.watch_key === null ? head.possible_watch_keys : [head.watch_key],
          reason: `status "${record.statusLabel ?? 'unknown'}" has no effective date; preserved undated without inventing from updated_at`,
          dedupeSalt: record.statusLabel ?? 'undated_exit',
        });
      }
    }

    // Preserve campaigns with no dates at all for review without inventing dates.
    const hasAnyDate =
      record.dates.registered !== null ||
      record.dates.declared !== null ||
      record.dates.withdrew !== null ||
      record.dates.discontinued !== null;
    if (!hasAnyDate && !emittedAnyDate) {
      const missingId = sha256Hex([
        'wa-finance-missing',
        scopeKey,
        'missing_dates',
        record.statusLabel ?? '',
      ]);
      if (!existingMissingIds.has(missingId)) {
        const missingRec = WaFinanceMissingDateRecordSchema.parse({
          record_id: missingId,
          campaign_scope_key: scopeKey,
          authority_id: authorityId,
          state: WA_FINANCE_STATE,
          cycle,
          candidacy_id: record.candidacyId,
          target_key: target.target_key,
          watch_key: head.watch_key,
          possible_watch_keys: [...head.possible_watch_keys],
          kind: 'missing_dates',
          status_label: record.statusLabel,
          source_record_id: record.sourceRecordId,
          edition_id: input.editionId,
          observed_at: input.observedAt,
          invented_date: false,
        });
        existingMissingIds.add(missingId);
        missingDateStatuses.push(missingRec);
        newMissingDateStatuses.push(missingRec);
        counts.missingDateCampaigns++;
        pushReview({
          kind: 'missing_date_review',
          cycle,
          candidacyId: record.candidacyId,
          sourceRecordId: record.sourceRecordId,
          watchKey: head.watch_key,
          possibleWatchKeys: head.possible_watch_keys,
          affectedWatchKeys: head.watch_key === null ? head.possible_watch_keys : [head.watch_key],
          reason:
            'campaign has no registration, declaration, or exit date; kept for review without inventing a date',
          dedupeSalt: record.statusLabel ?? 'missing_dates',
        });
      }
    }

    const updatedLabels =
      record.statusLabel !== null && !head.status_labels.includes(record.statusLabel)
        ? uniqueSorted([...head.status_labels, record.statusLabel])
        : [...head.status_labels];
    if (updatedLabels.length !== head.status_labels.length) {
      headChanged = true;
    }

    if (headChanged) {
      campaigns.set(
        scopeKey,
        WaFinanceCampaignHeadSchema.parse({
          ...head,
          dates: updatedDates,
          status_labels: updatedLabels,
          latest_observed_at: input.observedAt,
          latest_edition_id: input.editionId,
        }),
      );
    }
  }

  const changed =
    newEvents.length > 0 ||
    newMissingDateStatuses.length > 0 ||
    newReviews.length > 0 ||
    counts.newCampaigns > 0;

  return {
    state: {
      campaigns,
      events,
      missingDateStatuses,
      reviews,
      refreshQueueWatchKeys: uniqueSorted(refreshQueue),
    },
    newEvents,
    newMissingDateStatuses,
    newReviews,
    newlyQueuedWatchKeys: uniqueSorted(newlyQueuedWatchKeys),
    counts,
    changed,
  };
}

/** Convenience wrapper: parses a raw WA PDC CSV snapshot and replays it into the event ledger. */
export function replayWaFinanceCsvSnapshot(input: {
  readonly raw: Uint8Array;
  readonly priorState?: WaFinanceEventLedgerState | undefined;
  readonly authorityId?: string | undefined;
  readonly editionId: string;
  readonly observedAt: string;
  readonly parse?: ParseContext | undefined;
  readonly officeTargets?: readonly WaFinanceOfficeTarget[] | undefined;
}): WaFinanceReplayResult {
  const parsed = parseWaFinanceCampaignCsv(input.raw);
  return replayWaFinanceRegistrationEvents({
    records: parsed.records,
    priorState: input.priorState,
    authorityId: input.authorityId,
    editionId: input.editionId,
    observedAt: input.observedAt,
    parse: input.parse,
    officeTargets: input.officeTargets,
    csvCounts: {
      notCandidate: parsed.notCandidate,
      personalDataRejected: parsed.personalDataRejected,
      errors: parsed.errors,
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Direct ballot evidence join (never derive ballot status or party from a committee filing)

export const DirectBallotEvidenceSchema = z.strictObject({
  authority_id: cleanText(120),
  source_channel: z.enum([
    'election_authority',
    'clerk_register',
    'court_order',
    'party_certificate',
    'finance_registry',
    'committee_filing',
    'public_announcement',
  ]),
  cycle: cleanText(20),
  contest_id: cleanText(160),
  watch_key: cleanText(900),
  authority_candidate_id: cleanText(160),
  candidacy_id: cleanText(120).nullable(),
  ballot_status: z.enum(['filed', 'accepted', 'withdrawn', 'qualified']),
  ballot_party: cleanText(60).nullable(),
  effective_date: IsoDateSchema,
  edition_id: cleanText(120),
});
export type DirectBallotEvidence = z.infer<typeof DirectBallotEvidenceSchema>;

export type ReviewedIdentityLink = {
  readonly campaignScopeKey: string;
  readonly authorityCandidateId: string;
  readonly contestId: string;
  readonly watchKey: string;
  readonly reviewedAt: string;
};

export type WaFinanceBallotJoinRecord = {
  readonly campaign_scope_key: string;
  readonly candidacy_id: string;
  readonly watch_key: string | null;
  readonly possible_watch_keys: readonly string[];
  readonly join_status:
    | 'joined_by_exact_id'
    | 'joined_by_reviewed_link'
    | 'early_registration_only'
    | 'non_ballot_source_blocked';
  readonly ballot_status: 'filed' | 'accepted' | 'withdrawn' | 'qualified' | null;
  readonly ballot_party: string | null;
  readonly ballot_authority_id: string | null;
  readonly ballot_contest_id: string | null;
  readonly registration_dates: WaFinanceCampaignHead['dates'];
  readonly removed_by_pdc_discontinuation: false;
};

const DIRECT_BALLOT_CHANNELS: ReadonlySet<SourceChannel> = new Set([
  'election_authority',
  'clerk_register',
  'court_order',
  'party_certificate',
]);

/**
 * Joins Washington PDC campaign heads to election-authority ballot records ONLY on direct ballot
 * evidence (exact contest + candidate identifier or an independently reviewed identity link).
 *
 * Strictly enforces:
 * - Never derives ballot status or party from committee/finance filings.
 * - Rejects non-ballot source channels (`finance_registry`, `committee_filing`, `public_announcement`).
 * - PDC discontinuation alone never removes a ballot-verified candidate (`removed_by_pdc_discontinuation: false`).
 */
export function joinWaFinanceToBallotEvidence(input: {
  readonly state: WaFinanceEventLedgerState;
  readonly ballotEvidence: readonly DirectBallotEvidence[];
  readonly reviewedLinks?: readonly ReviewedIdentityLink[] | undefined;
}): {
  readonly joins: readonly WaFinanceBallotJoinRecord[];
  readonly blockedEvidenceCount: number;
} {
  const validBallot: DirectBallotEvidence[] = [];
  let blockedEvidenceCount = 0;
  for (const item of input.ballotEvidence) {
    const parsed = DirectBallotEvidenceSchema.parse(item);
    if (!DIRECT_BALLOT_CHANNELS.has(parsed.source_channel)) {
      blockedEvidenceCount++;
      continue;
    }
    validBallot.push(parsed);
  }

  const ballotByExactKey = new Map<string, DirectBallotEvidence>();
  const ballotByAuthorityCand = new Map<string, DirectBallotEvidence>();
  for (const item of validBallot) {
    if (item.candidacy_id !== null) {
      ballotByExactKey.set(`${item.cycle}|${item.watch_key}|${item.candidacy_id}`, item);
    }
    ballotByAuthorityCand.set(
      `${item.contest_id}|${item.watch_key}|${item.authority_candidate_id}`,
      item,
    );
  }

  const reviewedByScope = new Map<string, ReviewedIdentityLink>();
  for (const link of input.reviewedLinks ?? []) {
    reviewedByScope.set(link.campaignScopeKey, link);
  }

  const joins: WaFinanceBallotJoinRecord[] = [];
  for (const head of [...input.state.campaigns.values()].sort((a, b) =>
    byteOrder(a.campaign_scope_key, b.campaign_scope_key),
  )) {
    const exactMatch =
      head.watch_key === null
        ? undefined
        : ballotByExactKey.get(`${head.cycle}|${head.watch_key}|${head.candidacy_id}`);
    if (exactMatch !== undefined) {
      joins.push({
        campaign_scope_key: head.campaign_scope_key,
        candidacy_id: head.candidacy_id,
        watch_key: exactMatch.watch_key,
        possible_watch_keys: [...head.possible_watch_keys],
        join_status: 'joined_by_exact_id',
        ballot_status: exactMatch.ballot_status,
        ballot_party: exactMatch.ballot_party,
        ballot_authority_id: exactMatch.authority_id,
        ballot_contest_id: exactMatch.contest_id,
        registration_dates: head.dates,
        removed_by_pdc_discontinuation: false,
      });
      continue;
    }

    const link = reviewedByScope.get(head.campaign_scope_key);
    if (link !== undefined) {
      const linkedBallot = ballotByAuthorityCand.get(
        `${link.contestId}|${link.watchKey}|${link.authorityCandidateId}`,
      );
      if (linkedBallot !== undefined) {
        joins.push({
          campaign_scope_key: head.campaign_scope_key,
          candidacy_id: head.candidacy_id,
          watch_key: linkedBallot.watch_key,
          possible_watch_keys: [...head.possible_watch_keys],
          join_status: 'joined_by_reviewed_link',
          ballot_status: linkedBallot.ballot_status,
          ballot_party: linkedBallot.ballot_party,
          ballot_authority_id: linkedBallot.authority_id,
          ballot_contest_id: linkedBallot.contest_id,
          registration_dates: head.dates,
          removed_by_pdc_discontinuation: false,
        });
        continue;
      }
    }

    joins.push({
      campaign_scope_key: head.campaign_scope_key,
      candidacy_id: head.candidacy_id,
      watch_key: head.watch_key,
      possible_watch_keys: [...head.possible_watch_keys],
      join_status: 'early_registration_only',
      ballot_status: null,
      ballot_party: null,
      ballot_authority_id: null,
      ballot_contest_id: null,
      registration_dates: head.dates,
      removed_by_pdc_discontinuation: false,
    });
  }

  return { joins, blockedEvidenceCount };
}

/**
 * Projects WA PDC registration events into schema-validated `EarlyCandidacyEvidenceRecord` items
 * for the shared per-race early candidacy log (strictly `creates_ballot_status: false`,
 * `counts_as_filed: false`, never promoting to ballot status).
 */
export function toEarlyCandidacyEvidenceRecords(
  events: readonly WaFinanceRegistrationEvent[],
  snapshotPointerId: string | null = null,
): EarlyCandidacyEvidenceRecord[] {
  const out: EarlyCandidacyEvidenceRecord[] = [];
  for (const event of events) {
    if (event.event_kind !== 'registered' && event.event_kind !== 'declared') {
      continue;
    }
    const hasPlacement =
      event.watch_key !== null ||
      (event.possible_watch_keys.length > 0 && event.requires_position_proof);
    if (!hasPlacement) {
      continue;
    }
    out.push(
      EarlyCandidacyEvidenceRecordSchema.parse({
        record_class: 'early_candidacy_evidence',
        event_id: event.event_id,
        candidacy_key: event.candidacy_key,
        authority_id: event.authority_id,
        state: event.state,
        cycle: event.cycle,
        candidacy_id: event.candidacy_id,
        person_key: null,
        watch_key: event.watch_key,
        possible_watch_keys: [...event.possible_watch_keys],
        requires_position_proof: event.requires_position_proof,
        contest_anchor_key: null,
        target_fingerprint: event.target.target_key,
        event_kind: event.event_kind === 'registered' ? 'registered' : 'finance_registration',
        source_channel: 'finance_registry',
        source_id: WA_FINANCE_SOURCE_ID,
        source_record_id: event.source_record_id,
        source_url: event.source_url,
        snapshot_pointer_id: snapshotPointerId,
        edition_id: event.edition_id,
        event_date: event.event_date,
        printed_on: event.event_date,
        observed_at: event.observed_at,
        status_label: event.status_label,
        candidate_label: event.candidate_label,
        is_lead_only: false,
        creates_ballot_status: false,
        counts_as_filed: false,
        policy_decision: 'separate early signal',
      }),
    );
  }
  return out;
}
