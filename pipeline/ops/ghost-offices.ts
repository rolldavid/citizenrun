// Monthly read-only audit for ghost offices, ended local places, and missing offices.
//
// Prints three diagnostic lists and changes NOTHING automatically:
// 1. Ghost offices: across (state, unitKind) groups with >= 30 places whose full certified ballot
//    was read, finds offices absent across 2 consecutive votes when sibling offices of the same
//    place appeared on the ballot. First tests each county to check whether it prints uncontested
//    or no-candidate races (holding entries in counties that omit uncontested races). Never ends
//    an office on a missing race alone; requires secondary statutory/ordinance/register proof to
//    propose removal, and never treats council-chosen mayors as missing or ghost elected offices.
// 2. Ended places: compares active local units against state dissolution registers (CO, IL, KS,
//    MO, NY, ND, SD, WY), matching first by state ID and then by normalized (name, county).
//    Units explicitly marked `dissolved` with a dissolution date are proposed for ending; units
//    marked `inactive`/`asleep` or simply `missing` from a register are routed to human review
//    (missing from one register does not prove a unit is dead).
// 3. Missing offices: finds certified ballot contests with no matching active office of the same
//    office type and title class in that jurisdiction, rolling up high-frequency systemic gaps
//    (such as township assessors or municipal mayors/clerks/treasurers) automatically.
import { readFileSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { IsoDateSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';

/** Minimum number of full-ballot places in a (state, unitKind) group before ghost detection runs. */
export const MIN_GHOST_GROUP_PLACES = 30;
/** Consecutive election cycles an office must be absent while sibling offices appear on the ballot. */
export const MIN_CONSECUTIVE_MISSED_VOTES = 2;

/** States whose official dissolution / active-government registers are audited for ended places. */
export const DISSOLUTION_REGISTER_STATES = [
  'CO',
  'IL',
  'KS',
  'MO',
  'NY',
  'ND',
  'SD',
  'WY',
] as const;

export type DissolutionRegisterState = (typeof DISSOLUTION_REGISTER_STATES)[number];

const DISSOLUTION_STATE_SET: ReadonlySet<string> = new Set(DISSOLUTION_REGISTER_STATES);

export type AuditUnitKind =
  'county' | 'city' | 'township' | 'village' | 'borough' | 'school_district' | 'special_district';

export type SelectionMethod = 'elected' | 'council_appointed' | 'appointed';

export const AuditUnitSchema = z.strictObject({
  /** Canonical unit key (e.g. `census:123456`). */
  key: z.string().min(1),
  state: StateCodeSchema,
  kind: z.enum([
    'county',
    'city',
    'township',
    'village',
    'borough',
    'school_district',
    'special_district',
  ]),
  name: z.string().min(1),
  /** Primary county name (or county FIPS) used for fallback register matching and county-printer tests. */
  county: z.string().min(1),
  /** Official state register identifier (e.g. CO LGID, IL Comptroller ID, NY OSC code), if known. */
  stateId: z.string().min(1).nullable().optional(),
  active: z.boolean().default(true),
  /** Whether this unit's full certified ballot was read for the audited election cycles. */
  fullBallotRead: z.boolean().default(false),
});
export type AuditUnit = z.infer<typeof AuditUnitSchema>;

export const SecondaryProofSchema = z.strictObject({
  kind: z.enum(['statute', 'ordinance', 'register', 'official_notice']),
  citation: z.string().min(1),
  sourceUrl: z.string().min(1).nullable().optional(),
  /** True when the proof applies statewide to this office class regardless of county ballot printing. */
  statewide: z.boolean().default(false),
});
export type SecondaryProof = z.infer<typeof SecondaryProofSchema>;

export const AuditOfficeSchema = z.strictObject({
  slug: z.string().min(1),
  unitKey: z.string().min(1),
  state: StateCodeSchema,
  officeTypeId: z.string().min(1),
  title: z.string().min(1),
  /** Normalized title class (e.g. `mayor`, `clerk`, `assessor`); derived from title when omitted. */
  titleClass: z.string().min(1).nullable().optional(),
  active: z.boolean().default(true),
  /** Selection method; council-appointed mayors are never treated as ghost or missing elected offices. */
  selectionMethod: z.enum(['elected', 'council_appointed', 'appointed']).default('elected'),
  /** Optional secondary statutory, ordinance, or register proof supporting office retirement. */
  secondaryProof: SecondaryProofSchema.nullable().optional(),
});
export type AuditOffice = z.infer<typeof AuditOfficeSchema>;

export const CertifiedBallotContestSchema = z.strictObject({
  state: StateCodeSchema,
  county: z.string().min(1),
  unitKey: z.string().min(1),
  electionDate: IsoDateSchema,
  contestName: z.string().min(1),
  /** Resolved office slug when matched to an existing office, else null. */
  officeSlug: z.string().min(1).nullable().optional(),
  /** Inferred or mapped office type ID when known. */
  officeTypeId: z.string().min(1).nullable().optional(),
  /** Number of named ballot candidates (0 = nobody entered; 1 = unopposed). */
  candidateCount: z.number().int().min(0),
  /** True when the contest is certified official. */
  certified: z.boolean().default(true),
  /** True for ballot questions / propositions / referenda / party committees (excluded from office audits). */
  isBallotMeasure: z.boolean().default(false),
});
export type CertifiedBallotContest = z.infer<typeof CertifiedBallotContestSchema>;

export const StateRegisterRecordSchema = z.strictObject({
  state: StateCodeSchema,
  /** Official state identifier when the state register publishes one. */
  stateId: z.string().min(1).nullable().optional(),
  name: z.string().min(1),
  county: z.string().min(1).nullable().optional(),
  status: z.enum(['active', 'dissolved', 'inactive', 'asleep']),
  /** Verified dissolution effective date (`YYYY-MM-DD`), required to propose ending a unit. */
  dissolvedOn: IsoDateSchema.nullable().optional(),
  /** Most recent official filing / report date proving continued activity (e.g. zero-levy district). */
  lastFiledOn: IsoDateSchema.nullable().optional(),
  registerSource: z.string().min(1),
  evidenceUrl: z.string().min(1).nullable().optional(),
});
export type StateRegisterRecord = z.infer<typeof StateRegisterRecordSchema>;

export type CountyUncontestedBehavior = 'prints_uncontested' | 'omits_uncontested' | 'unknown';

export type CountyUncontestedProfile = {
  readonly state: string;
  readonly county: string;
  readonly totalContests: number;
  readonly uncontestedOrEmptyContests: number;
  readonly behavior: CountyUncontestedBehavior;
};

export type GhostOfficeFinding = {
  readonly officeSlug: string;
  readonly unitKey: string;
  readonly unitName: string;
  readonly state: string;
  readonly unitKind: AuditUnitKind;
  readonly county: string;
  readonly officeTypeId: string;
  readonly title: string;
  readonly consecutiveMissedVotes: number;
  readonly missedElectionDates: readonly string[];
  readonly countyBehavior: CountyUncontestedBehavior;
  readonly decision: 'propose_end' | 'hold';
  readonly reason:
    | 'two_missed_votes_with_secondary_proof'
    | 'missing_race_alone_hold'
    | 'county_omits_uncontested_hold';
  readonly secondaryProof: SecondaryProof | null;
};

export type EndedPlaceFinding = {
  readonly unitKey: string;
  readonly unitName: string;
  readonly state: string;
  readonly unitKind: AuditUnitKind;
  readonly county: string;
  readonly stateId: string | null;
  readonly matchMethod: 'state_id' | 'name_and_county' | 'unmatched';
  readonly registerStatus: 'dissolved' | 'inactive' | 'asleep' | 'missing';
  readonly dissolvedOn: string | null;
  readonly decision: 'propose_end' | 'human_review';
  readonly reason:
    | 'register_dissolved_with_date'
    | 'register_dissolved_without_date'
    | 'register_inactive_or_asleep'
    | 'missing_from_register';
  readonly registerSource: string | null;
  readonly evidenceUrl: string | null;
};

export type MissingOfficeFinding = {
  readonly state: string;
  readonly unitKey: string;
  readonly unitName: string;
  readonly unitKind: AuditUnitKind;
  readonly county: string;
  readonly officeTypeId: string;
  readonly titleClass: string;
  readonly sampleContestName: string;
  readonly electionDates: readonly string[];
};

export type MissingOfficeClassSummary = {
  readonly state: string;
  readonly officeTypeId: string;
  readonly titleClass: string;
  readonly unitCount: number;
  readonly sampleUnitNames: readonly string[];
};

export type GhostAuditInput = {
  readonly auditedOn: string;
  readonly units: readonly AuditUnit[];
  readonly offices: readonly AuditOffice[];
  readonly contests: readonly CertifiedBallotContest[];
  readonly registerRecords: readonly StateRegisterRecord[];
  /** Override minimum group size for testing (default `MIN_GHOST_GROUP_PLACES = 30`). */
  readonly minGroupPlaces?: number;
  /** Minimum contests in a county before classifying its uncontested printing behavior (default 10). */
  readonly minCountyContestsForPrinterTest?: number;
  /** Optional explicit set of `unitKey|titleClass` keys for council-chosen mayors never to flag. */
  readonly councilChosenMayorUnits?: ReadonlySet<string>;
};

export type GhostAuditReport = {
  readonly auditedOn: string;
  /** Strictly read-only audit: always 0 automatic mutations. */
  readonly automaticChangesApplied: 0;
  readonly countyProfiles: readonly CountyUncontestedProfile[];
  readonly ghosts: readonly GhostOfficeFinding[];
  readonly endedPlaces: readonly EndedPlaceFinding[];
  readonly missingOffices: readonly MissingOfficeFinding[];
  readonly missingByClass: readonly MissingOfficeClassSummary[];
  readonly summary: {
    readonly unitsAudited: number;
    readonly ghostProposeEnd: number;
    readonly ghostHold: number;
    readonly endedProposeEnd: number;
    readonly endedHumanReview: number;
    readonly missingOffices: number;
    readonly missingClasses: number;
  };
};

// --- Normalization helpers ----------------------------------------------------------------------

const MEASURE_RE =
  /\b(?:proposal|proposition|referendum|amendment|ballot\s+(?:question|measure)|levy|millage|bond\s+issue|tax\s+(?:increase|renewal)|question\s+\d|precinct\s+committee|county\s+committee|state\s+committee|delegate\s+to)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function normalizePlaceName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(?:city|town|village|borough|township|twp|municipality|county|of|the)\b/gu, ' ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

export function normalizeCountyName(county: string): string {
  return county
    .toLowerCase()
    .replace(/\b(?:county|parish|borough)\b/gu, ' ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normalizeStateId(id: string | null | undefined): string | null {
  if (id === null || id === undefined) return null;
  const cleaned = id.trim().toUpperCase();
  return cleaned === '' ? null : cleaned;
}

/**
 * Classifies a ballot contest or office title into a canonical `(officeTypeId, titleClass)` pair
 * for missing-office matching and high-frequency gap aggregation.
 */
export function classifyOfficeTitle(
  rawTitle: string,
  unitKind: AuditUnitKind,
  explicitTypeId?: string | null,
): { readonly officeTypeId: string; readonly titleClass: string } | null {
  const lower = rawTitle
    .toLowerCase()
    .replace(/[^a-z0-9\s/-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (lower === '' || MEASURE_RE.test(lower)) return null;

  if (
    /\bmayor\b/u.test(lower) &&
    (explicitTypeId === undefined || explicitTypeId === null || explicitTypeId === 'mayor') &&
    !/\bmayor\s+(?:town|city|village|township|borough)\b/u.test(lower)
  ) {
    return { officeTypeId: explicitTypeId ?? 'mayor', titleClass: 'mayor' };
  }
  if (/\b(?:multi[- ]?township\s+)?assessor\b/u.test(lower)) {
    const type =
      explicitTypeId ??
      (unitKind === 'township'
        ? 'township-officer'
        : unitKind === 'county'
          ? 'county-assessor'
          : 'city-officer');
    return { officeTypeId: type, titleClass: 'assessor' };
  }
  if (
    /\b(?:receiver\s+of\s+taxes|tax\s+collector|collector\s+of\s+taxes|collector)\b/u.test(lower)
  ) {
    const type =
      explicitTypeId ??
      (unitKind === 'township'
        ? 'township-officer'
        : unitKind === 'county'
          ? 'county-row-other'
          : 'city-officer');
    return { officeTypeId: type, titleClass: 'tax-collector' };
  }
  if (/\b(?:clerk\s*[-/]\s*treasurer|clerk\s+treasurer)\b/u.test(lower)) {
    const type = explicitTypeId ?? (unitKind === 'township' ? 'township-officer' : 'city-officer');
    return { officeTypeId: type, titleClass: 'clerk-treasurer' };
  }
  if (/\bclerk\b/u.test(lower)) {
    const type =
      explicitTypeId ??
      (unitKind === 'township'
        ? 'township-officer'
        : unitKind === 'county'
          ? 'county-clerk'
          : 'city-officer');
    return { officeTypeId: type, titleClass: 'clerk' };
  }
  if (/\b(?:treasurer|fiscal\s+officer)\b/u.test(lower)) {
    const type =
      explicitTypeId ??
      (unitKind === 'township'
        ? 'township-officer'
        : unitKind === 'county'
          ? 'county-treasurer'
          : 'city-officer');
    return { officeTypeId: type, titleClass: 'treasurer' };
  }
  if (
    /\b(?:highway\s+commissioner|superintendent\s+of\s+highways|highway\s+superintendent|road\s+commissioner)\b/u.test(
      lower,
    )
  ) {
    return {
      officeTypeId: explicitTypeId ?? 'township-officer',
      titleClass: 'highway-officer',
    };
  }
  if (/\bconstable\b/u.test(lower)) {
    const type = explicitTypeId ?? (unitKind === 'township' ? 'township-officer' : 'city-officer');
    return { officeTypeId: type, titleClass: 'constable' };
  }
  if (/\bauditor\b/u.test(lower)) {
    const type =
      explicitTypeId ??
      (unitKind === 'township'
        ? 'township-officer'
        : unitKind === 'county'
          ? 'county-row-other'
          : 'city-officer');
    return { officeTypeId: type, titleClass: 'auditor' };
  }
  if (/\bcomptroller\b/u.test(lower)) {
    const type = explicitTypeId ?? (unitKind === 'county' ? 'county-row-other' : 'city-officer');
    return { officeTypeId: type, titleClass: 'comptroller' };
  }
  if (/\bsupervisor\b/u.test(lower) && unitKind === 'township') {
    return { officeTypeId: explicitTypeId ?? 'township-board', titleClass: 'supervisor' };
  }
  if (/\b(?:town\s+justice|city\s+court\s+judge|municipal\s+judge|justice)\b/u.test(lower)) {
    return { officeTypeId: explicitTypeId ?? 'trial-judge', titleClass: 'judge' };
  }
  if (
    /\b(?:school\s+board|board\s+of\s+education|school\s+director|school\s+trustee)\b/u.test(
      lower,
    ) ||
    unitKind === 'school_district'
  ) {
    return { officeTypeId: explicitTypeId ?? 'school-board', titleClass: 'school-board' };
  }
  if (/\b(?:fire\s+(?:district|protection)|fire\s+commissioner)\b/u.test(lower)) {
    return { officeTypeId: explicitTypeId ?? 'fire-district-board', titleClass: 'fire-board' };
  }
  if (
    /\b(?:council|alderm[ae]n|trustee|selectm[ae]n|town\s+board|village\s+board|commissioner)\b/u.test(
      lower,
    )
  ) {
    const type =
      explicitTypeId ??
      (unitKind === 'county'
        ? 'county-commission'
        : unitKind === 'special_district'
          ? 'special-district-other'
          : 'city-council');
    return { officeTypeId: type, titleClass: 'board-or-council' };
  }
  if (explicitTypeId) {
    return { officeTypeId: explicitTypeId, titleClass: explicitTypeId };
  }
  return null;
}

// --- 1. County uncontested-race printer test & Ghost office detection ---------------------------

/**
 * Tests each county's certified ballots to determine whether that county prints uncontested or
 * zero-candidate races, or omits them (for example counties that omit races nobody entered).
 */
export function classifyCountyUncontestedBehavior(
  contests: readonly CertifiedBallotContest[],
  minContests = 10,
): readonly CountyUncontestedProfile[] {
  const byCounty = new Map<
    string,
    { readonly state: string; readonly county: string; total: number; uncontested: number }
  >();

  for (const contest of contests) {
    if (!contest.certified || contest.isBallotMeasure) continue;
    const key = `${contest.state}|${normalizeCountyName(contest.county)}`;
    let bucket = byCounty.get(key);
    if (bucket === undefined) {
      bucket = { state: contest.state, county: contest.county, total: 0, uncontested: 0 };
      byCounty.set(key, bucket);
    }
    bucket.total += 1;
    if (contest.candidateCount <= 1) {
      bucket.uncontested += 1;
    }
  }

  return [...byCounty.values()]
    .map((bucket): CountyUncontestedProfile => {
      let behavior: CountyUncontestedBehavior;
      if (bucket.total < minContests) {
        behavior = bucket.uncontested > 0 ? 'prints_uncontested' : 'unknown';
      } else {
        behavior = bucket.uncontested > 0 ? 'prints_uncontested' : 'omits_uncontested';
      }
      return {
        state: bucket.state,
        county: bucket.county,
        totalContests: bucket.total,
        uncontestedOrEmptyContests: bucket.uncontested,
        behavior,
      };
    })
    .sort((a, b) => byteOrder(a.state, b.state) || byteOrder(a.county, b.county));
}

/**
 * Detects candidate ghost offices across `(state, unitKind)` groups with at least
 * `minGroupPlaces` (default 30) full-ballot places.
 *
 * Rules enforced:
 * - Only offices with `selectionMethod === 'elected'` are eligible (council-chosen / appointed
 *   mayors and officers are never flagged).
 * - Requires >= 2 consecutive certified election cycles in which sibling offices of the SAME
 *   jurisdiction appeared on the ballot while this office did not.
 * - First checks each county's uncontested-race printing profile: counties that omit uncontested
 *   or zero-candidate races never produce `propose_end` without a statewide statutory proof.
 * - NEVER proposes ending an office on a missing race alone; requires secondary proof
 *   (`statute`, `ordinance`, `register`, or `official_notice`) to mark `propose_end`, else `hold`.
 */
export function detectGhostOffices(
  units: readonly AuditUnit[],
  offices: readonly AuditOffice[],
  contests: readonly CertifiedBallotContest[],
  options?: {
    readonly minGroupPlaces?: number;
    readonly minCountyContestsForPrinterTest?: number;
  },
): {
  readonly countyProfiles: readonly CountyUncontestedProfile[];
  readonly findings: readonly GhostOfficeFinding[];
} {
  const minGroupPlaces = options?.minGroupPlaces ?? MIN_GHOST_GROUP_PLACES;
  const countyProfiles = classifyCountyUncontestedBehavior(
    contests,
    options?.minCountyContestsForPrinterTest ?? 10,
  );
  const behaviorByCounty = new Map<string, CountyUncontestedBehavior>(
    countyProfiles.map((p) => [`${p.state}|${normalizeCountyName(p.county)}`, p.behavior]),
  );

  // Count full-ballot active units per (state, kind).
  const fullBallotGroupCounts = new Map<string, number>();
  const unitByKey = new Map<string, AuditUnit>();
  for (const unit of units) {
    unitByKey.set(unit.key, unit);
    if (!unit.active || !unit.fullBallotRead) continue;
    const gKey = `${unit.state}|${unit.kind}`;
    fullBallotGroupCounts.set(gKey, (fullBallotGroupCounts.get(gKey) ?? 0) + 1);
  }

  // Group certified non-measure contests by unitKey and electionDate.
  const unitCycleContests = new Map<string, Map<string, CertifiedBallotContest[]>>();
  for (const contest of contests) {
    if (!contest.certified || contest.isBallotMeasure) continue;
    let byDate = unitCycleContests.get(contest.unitKey);
    if (byDate === undefined) {
      byDate = new Map();
      unitCycleContests.set(contest.unitKey, byDate);
    }
    let list = byDate.get(contest.electionDate);
    if (list === undefined) {
      list = [];
      byDate.set(contest.electionDate, list);
    }
    list.push(contest);
  }

  const findings: GhostOfficeFinding[] = [];

  for (const office of offices) {
    if (!office.active || office.selectionMethod !== 'elected') continue;
    const unit = unitByKey.get(office.unitKey);
    if (unit === undefined || !unit.active || !unit.fullBallotRead) continue;
    const gKey = `${unit.state}|${unit.kind}`;
    if ((fullBallotGroupCounts.get(gKey) ?? 0) < minGroupPlaces) continue;

    const byDate = unitCycleContests.get(unit.key);
    if (byDate === undefined || byDate.size < MIN_CONSECUTIVE_MISSED_VOTES) continue;

    const officeClass =
      office.titleClass ??
      classifyOfficeTitle(office.title, unit.kind, office.officeTypeId)?.titleClass ??
      null;

    // Sort certified ballot dates descending (newest first) and count consecutive cycles where
    // sibling offices of the same unit appeared while this office was absent.
    const datesDesc = [...byDate.keys()].sort((a, b) => byteOrder(b, a));
    const missedDates: string[] = [];

    for (const date of datesDesc) {
      const cycleList = byDate.get(date) ?? [];
      if (cycleList.length === 0) continue;

      const officeAppeared = cycleList.some((c) => {
        if (c.officeSlug !== null && c.officeSlug !== undefined && c.officeSlug === office.slug) {
          return true;
        }
        const classified = classifyOfficeTitle(c.contestName, unit.kind, c.officeTypeId);
        return (
          classified !== null &&
          classified.officeTypeId === office.officeTypeId &&
          officeClass !== null &&
          classified.titleClass === officeClass
        );
      });

      if (officeAppeared) {
        break;
      }
      // At least one sibling office of the same place appeared on this certified ballot.
      missedDates.push(date);
    }

    if (missedDates.length < MIN_CONSECUTIVE_MISSED_VOTES) continue;

    const countyBehavior =
      behaviorByCounty.get(`${unit.state}|${normalizeCountyName(unit.county)}`) ?? 'unknown';
    const proof = office.secondaryProof ?? null;

    let decision: GhostOfficeFinding['decision'];
    let reason: GhostOfficeFinding['reason'];

    if (countyBehavior === 'omits_uncontested' && proof?.statewide !== true) {
      decision = 'hold';
      reason = 'county_omits_uncontested_hold';
    } else if (proof !== null) {
      decision = 'propose_end';
      reason = 'two_missed_votes_with_secondary_proof';
    } else {
      decision = 'hold';
      reason = 'missing_race_alone_hold';
    }

    findings.push({
      officeSlug: office.slug,
      unitKey: unit.key,
      unitName: unit.name,
      state: unit.state,
      unitKind: unit.kind,
      county: unit.county,
      officeTypeId: office.officeTypeId,
      title: office.title,
      consecutiveMissedVotes: missedDates.length,
      missedElectionDates: [...missedDates].sort(),
      countyBehavior,
      decision,
      reason,
      secondaryProof: proof,
    });
  }

  findings.sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.decision, b.decision) ||
      byteOrder(a.officeSlug, b.officeSlug),
  );

  return { countyProfiles, findings };
}

// --- 2. Ended places against state dissolution registers ----------------------------------------

/**
 * Compares active local units in the eight dissolution-register states (CO, IL, KS, MO, NY, ND,
 * SD, WY) against state register records. Matches first by official state ID, else by normalized
 * `(name, county)`.
 *
 * - `dissolved` WITH a verified dissolution date -> `propose_end`
 * - `dissolved` WITHOUT a date, `inactive`/`asleep`, or `missing` from register -> `human_review`
 *   (missing from a register or zero-levy/asleep never proves death by itself!)
 * - `active` (or any record showing a recent filing date that proves activity without dissolution)
 *   -> alive (not emitted)
 */
export function detectEndedPlaces(
  units: readonly AuditUnit[],
  registerRecords: readonly StateRegisterRecord[],
): readonly EndedPlaceFinding[] {
  const statesWithRegisters = new Set<string>(
    registerRecords.map((r) => r.state).filter((st) => DISSOLUTION_STATE_SET.has(st)),
  );
  if (statesWithRegisters.size === 0) return [];

  const byStateId = new Map<string, StateRegisterRecord>();
  const byNameCounty = new Map<string, StateRegisterRecord[]>();

  for (const rec of registerRecords) {
    if (!DISSOLUTION_STATE_SET.has(rec.state)) continue;
    const normId = normalizeStateId(rec.stateId);
    if (normId !== null) {
      byStateId.set(`${rec.state}|${normId}`, rec);
    }
    const nameKey = `${rec.state}|${normalizePlaceName(rec.name)}|${normalizeCountyName(rec.county ?? '')}`;
    const list = byNameCounty.get(nameKey) ?? [];
    list.push(rec);
    byNameCounty.set(nameKey, list);
  }

  const findings: EndedPlaceFinding[] = [];

  for (const unit of units) {
    if (!unit.active || !statesWithRegisters.has(unit.state)) continue;

    let matched: StateRegisterRecord | null = null;
    let matchMethod: EndedPlaceFinding['matchMethod'] = 'unmatched';

    const normUnitId = normalizeStateId(unit.stateId);
    if (normUnitId !== null) {
      const byId = byStateId.get(`${unit.state}|${normUnitId}`);
      if (byId !== undefined) {
        matched = byId;
        matchMethod = 'state_id';
      }
    }

    if (matched === null) {
      const key = `${unit.state}|${normalizePlaceName(unit.name)}|${normalizeCountyName(unit.county)}`;
      const hits = byNameCounty.get(key) ?? [];
      if (hits.length === 1 && hits[0] !== undefined) {
        matched = hits[0];
        matchMethod = 'name_and_county';
      }
    }

    if (matched === null) {
      findings.push({
        unitKey: unit.key,
        unitName: unit.name,
        state: unit.state,
        unitKind: unit.kind,
        county: unit.county,
        stateId: unit.stateId ?? null,
        matchMethod: 'unmatched',
        registerStatus: 'missing',
        dissolvedOn: null,
        decision: 'human_review',
        reason: 'missing_from_register',
        registerSource: null,
        evidenceUrl: null,
      });
      continue;
    }

    if (matched.status === 'active') continue;

    if (matched.status === 'dissolved') {
      const dissolvedOn = matched.dissolvedOn ?? null;
      findings.push({
        unitKey: unit.key,
        unitName: unit.name,
        state: unit.state,
        unitKind: unit.kind,
        county: unit.county,
        stateId: unit.stateId ?? null,
        matchMethod,
        registerStatus: 'dissolved',
        dissolvedOn,
        decision: dissolvedOn !== null ? 'propose_end' : 'human_review',
        reason:
          dissolvedOn !== null ? 'register_dissolved_with_date' : 'register_dissolved_without_date',
        registerSource: matched.registerSource,
        evidenceUrl: matched.evidenceUrl ?? null,
      });
      continue;
    }

    // `inactive` or `asleep`: always human review (never auto-propose end).
    findings.push({
      unitKey: unit.key,
      unitName: unit.name,
      state: unit.state,
      unitKind: unit.kind,
      county: unit.county,
      stateId: unit.stateId ?? null,
      matchMethod,
      registerStatus: matched.status,
      dissolvedOn: null,
      decision: 'human_review',
      reason: 'register_inactive_or_asleep',
      registerSource: matched.registerSource,
      evidenceUrl: matched.evidenceUrl ?? null,
    });
  }

  return findings.sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.decision, b.decision) ||
      byteOrder(a.unitKey, b.unitKey),
  );
}

// --- 3. Missing offices from certified ballots --------------------------------------------------

/**
 * Finds every certified ballot contest with no matching active office of the same
 * `(officeTypeId, titleClass)` in that jurisdiction, excluding ballot measures and never treating
 * council-chosen mayors as missing elected offices. Aggregates systemic gaps by
 * `(state, officeTypeId, titleClass)` sorted by descending jurisdiction count.
 */
export function detectMissingOffices(
  units: readonly AuditUnit[],
  offices: readonly AuditOffice[],
  contests: readonly CertifiedBallotContest[],
  options?: { readonly councilChosenMayorUnits?: ReadonlySet<string> },
): {
  readonly findings: readonly MissingOfficeFinding[];
  readonly byClass: readonly MissingOfficeClassSummary[];
} {
  const unitByKey = new Map<string, AuditUnit>(units.map((u) => [u.key, u]));

  // Index existing offices per unit by (officeTypeId, titleClass) and track council-appointed mayors.
  const existingClassesByUnit = new Map<string, Set<string>>();
  const appointedMayorUnits = new Set<string>(options?.councilChosenMayorUnits ?? []);

  for (const office of offices) {
    const unit = unitByKey.get(office.unitKey);
    const kind = unit?.kind ?? 'city';
    const classified = classifyOfficeTitle(office.title, kind, office.officeTypeId);
    const titleClass = office.titleClass ?? classified?.titleClass ?? null;
    if (
      (office.officeTypeId === 'mayor' || titleClass === 'mayor') &&
      office.selectionMethod === 'council_appointed'
    ) {
      appointedMayorUnits.add(office.unitKey);
    }
    if (!office.active || titleClass === null) continue;
    let set = existingClassesByUnit.get(office.unitKey);
    if (set === undefined) {
      set = new Set();
      existingClassesByUnit.set(office.unitKey, set);
    }
    set.add(`${office.officeTypeId}|${titleClass}`);
  }

  const missingMap = new Map<
    string,
    {
      readonly unit: AuditUnit;
      readonly officeTypeId: string;
      readonly titleClass: string;
      readonly sampleContestName: string;
      readonly dates: Set<string>;
    }
  >();

  for (const contest of contests) {
    if (!contest.certified || contest.isBallotMeasure) continue;
    if (contest.officeSlug !== null && contest.officeSlug !== undefined) continue;
    const unit = unitByKey.get(contest.unitKey);
    if (unit === undefined || !unit.active) continue;

    const classified = classifyOfficeTitle(contest.contestName, unit.kind, contest.officeTypeId);
    if (classified === null) continue;

    // Never treat council-chosen mayors as missing elected offices.
    if (classified.titleClass === 'mayor' && appointedMayorUnits.has(unit.key)) {
      continue;
    }

    const existing = existingClassesByUnit.get(unit.key);
    const classKey = `${classified.officeTypeId}|${classified.titleClass}`;
    if (existing?.has(classKey) === true) continue;

    const dedupeKey = `${unit.key}|${classKey}`;
    const prev = missingMap.get(dedupeKey);
    if (prev === undefined) {
      missingMap.set(dedupeKey, {
        unit,
        officeTypeId: classified.officeTypeId,
        titleClass: classified.titleClass,
        sampleContestName: contest.contestName,
        dates: new Set([contest.electionDate]),
      });
    } else {
      prev.dates.add(contest.electionDate);
    }
  }

  const findings: MissingOfficeFinding[] = [...missingMap.values()]
    .map((item) => ({
      state: item.unit.state,
      unitKey: item.unit.key,
      unitName: item.unit.name,
      unitKind: item.unit.kind,
      county: item.unit.county,
      officeTypeId: item.officeTypeId,
      titleClass: item.titleClass,
      sampleContestName: item.sampleContestName,
      electionDates: [...item.dates].sort(),
    }))
    .sort(
      (a, b) =>
        byteOrder(a.state, b.state) ||
        byteOrder(a.titleClass, b.titleClass) ||
        byteOrder(a.unitKey, b.unitKey),
    );

  const classMap = new Map<
    string,
    {
      readonly state: string;
      readonly officeTypeId: string;
      readonly titleClass: string;
      readonly units: Set<string>;
      readonly samples: string[];
    }
  >();

  for (const f of findings) {
    const k = `${f.state}|${f.officeTypeId}|${f.titleClass}`;
    let entry = classMap.get(k);
    if (entry === undefined) {
      entry = {
        state: f.state,
        officeTypeId: f.officeTypeId,
        titleClass: f.titleClass,
        units: new Set(),
        samples: [],
      };
      classMap.set(k, entry);
    }
    if (!entry.units.has(f.unitKey)) {
      entry.units.add(f.unitKey);
      if (entry.samples.length < 5) entry.samples.push(f.unitName);
    }
  }

  const byClass: MissingOfficeClassSummary[] = [...classMap.values()]
    .map((entry) => ({
      state: entry.state,
      officeTypeId: entry.officeTypeId,
      titleClass: entry.titleClass,
      unitCount: entry.units.size,
      sampleUnitNames: entry.samples,
    }))
    .sort(
      (a, b) =>
        b.unitCount - a.unitCount ||
        byteOrder(a.state, b.state) ||
        byteOrder(a.titleClass, b.titleClass),
    );

  return { findings, byClass };
}

// --- Unified monthly audit runner & report formatter --------------------------------------------

/**
 * Runs all three read-only monthly audits (ghost offices, ended places, missing offices) and
 * returns a deterministic structured report. Mutates no files, database rows, or unit overrides.
 */
export function runGhostOfficeAudit(input: GhostAuditInput): GhostAuditReport {
  IsoDateSchema.parse(input.auditedOn);
  const units = input.units.map((u) => AuditUnitSchema.parse(u));
  const offices = input.offices.map((o) => AuditOfficeSchema.parse(o));
  const contests = input.contests.map((c) => CertifiedBallotContestSchema.parse(c));
  const registerRecords = input.registerRecords.map((r) => StateRegisterRecordSchema.parse(r));

  const { countyProfiles, findings: ghosts } = detectGhostOffices(units, offices, contests, {
    ...(input.minGroupPlaces !== undefined ? { minGroupPlaces: input.minGroupPlaces } : {}),
    ...(input.minCountyContestsForPrinterTest !== undefined
      ? { minCountyContestsForPrinterTest: input.minCountyContestsForPrinterTest }
      : {}),
  });
  const endedPlaces = detectEndedPlaces(units, registerRecords);
  const { findings: missingOffices, byClass: missingByClass } = detectMissingOffices(
    units,
    offices,
    contests,
    ...(input.councilChosenMayorUnits !== undefined
      ? [{ councilChosenMayorUnits: input.councilChosenMayorUnits }]
      : []),
  );

  return {
    auditedOn: input.auditedOn,
    automaticChangesApplied: 0,
    countyProfiles,
    ghosts,
    endedPlaces,
    missingOffices,
    missingByClass,
    summary: {
      unitsAudited: units.filter((u) => u.active).length,
      ghostProposeEnd: ghosts.filter((g) => g.decision === 'propose_end').length,
      ghostHold: ghosts.filter((g) => g.decision === 'hold').length,
      endedProposeEnd: endedPlaces.filter((e) => e.decision === 'propose_end').length,
      endedHumanReview: endedPlaces.filter((e) => e.decision === 'human_review').length,
      missingOffices: missingOffices.length,
      missingClasses: missingByClass.length,
    },
  };
}

/** Formats the three read-only monthly audit lists into human-readable report lines. */
export function formatGhostOfficeAuditReport(report: GhostAuditReport): readonly string[] {
  const lines: string[] = [
    `Monthly Ghost, Ended-Place, and Missing-Office Audit (${report.auditedOn})`,
    `Mode: read-only (automatic changes applied: ${String(report.automaticChangesApplied)})`,
    `Summary: units=${String(report.summary.unitsAudited)}, ghosts_propose_end=${String(report.summary.ghostProposeEnd)}, ghosts_hold=${String(report.summary.ghostHold)}, ended_propose_end=${String(report.summary.endedProposeEnd)}, ended_human_review=${String(report.summary.endedHumanReview)}, missing_offices=${String(report.summary.missingOffices)} (${String(report.summary.missingClasses)} classes)`,
    '',
    '1. Ghost Offices:',
  ];

  if (report.ghosts.length === 0) {
    lines.push('  (none)');
  } else {
    for (const g of report.ghosts) {
      lines.push(
        `  [${g.decision}] ${g.state} ${g.officeSlug} (${g.unitName}, ${g.county}) — missed=${String(g.consecutiveMissedVotes)} (${g.missedElectionDates.join(', ')}), county=${g.countyBehavior}, reason=${g.reason}`,
      );
    }
  }

  lines.push('', '2. Ended Places:');
  if (report.endedPlaces.length === 0) {
    lines.push('  (none)');
  } else {
    for (const e of report.endedPlaces) {
      const datePart = e.dissolvedOn ? ` dissolved=${e.dissolvedOn}` : '';
      lines.push(
        `  [${e.decision}] ${e.state} ${e.unitKey} ${e.unitName} (${e.county}) — status=${e.registerStatus}${datePart}, match=${e.matchMethod}, reason=${e.reason}`,
      );
    }
  }

  lines.push('', '3. Missing Offices (Top Classes):');
  if (report.missingByClass.length === 0) {
    lines.push('  (none)');
  } else {
    for (const c of report.missingByClass) {
      lines.push(
        `  ${c.state} ${c.officeTypeId}/${c.titleClass}: ${String(c.unitCount)} places (e.g. ${c.sampleUnitNames.join(', ')})`,
      );
    }
  }

  return lines;
}

const CliInputSchema = z.strictObject({
  auditedOn: IsoDateSchema.optional(),
  units: z.array(AuditUnitSchema).default([]),
  offices: z.array(AuditOfficeSchema).default([]),
  contests: z.array(CertifiedBallotContestSchema).default([]),
  registerRecords: z.array(StateRegisterRecordSchema).default([]),
});

/** Read-only CLI entrypoint: reads an optional `--input <json>` snapshot and prints the three lists. */
export function runGhostAuditCli(argv: readonly string[]): number {
  let inputPath: string | null = null;
  let auditedOn = new Date().toISOString().slice(0, 10);

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1] !== undefined) {
      inputPath = argv[i + 1] ?? null;
      i += 1;
    } else if (arg === '--date' && argv[i + 1] !== undefined) {
      auditedOn = argv[i + 1] ?? auditedOn;
      i += 1;
    }
  }

  let parsed = CliInputSchema.parse({});
  if (inputPath !== null) {
    const raw = JSON.parse(readFileSync(inputPath, 'utf8')) as unknown;
    parsed = CliInputSchema.parse(raw);
  }

  const report = runGhostOfficeAudit({
    auditedOn: parsed.auditedOn ?? auditedOn,
    units: parsed.units,
    offices: parsed.offices,
    contests: parsed.contests,
    registerRecords: parsed.registerRecords,
  });

  for (const line of formatGhostOfficeAuditReport(report)) {
    process.stdout.write(`${line}\n`);
  }
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = runGhostAuditCli(process.argv.slice(2));
}
