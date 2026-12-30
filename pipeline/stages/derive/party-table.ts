// Stage 10a 5-Tier Authoritative Party Resolution Engine.
// Deterministic, strictly official precedence across 5 authoritative tiers:
//   Tier 1: ballot_line           (certified general / primary / runoff / special ballot party line)
//   Tier 2: candidate_filing      (official SoS / county clerk candidate filing declaration)
//   Tier 3: official_directory    (official government directory / manual / county roster / Open States)
//   Tier 4: party_list            (official political party committee / precinct officer roster)
//   Tier 5: campaign_registration (explicit self-declared party on official finance committee registration)
// Pure: no I/O, no clock, zero PII in conflicts, zero donor/PAC/web inference, hard nonpartisan guard.
import {
  IsoDateSchema,
  IsoInstantSchema,
  PartySchema,
  SafeUrlSchema,
  StateCodeSchema,
  looksPersonal,
  nameKeyReadings,
  parseName,
} from '@citizenrun/shared';
import type {
  BFiling,
  BOffice,
  BPerson,
  BResult,
  FieldMetaRow,
  NameParts,
  Suffix,
} from '@citizenrun/shared';
import { z } from 'zod';
import {
  canonicalOfficeTypeForParty,
  matchUniquePartyPerson,
  normalizeOfficialPartyKey,
  suffixesConflict,
} from '../../sources/state-local-rosters/party-table.ts';
import type {
  OfficialPartyRow as SourceOfficialPartyRow,
  PartyStatementKind,
  UniquePersonCandidate,
} from '../../sources/state-local-rosters/party-table.ts';
import { addYears, byteOrder } from './output.ts';

/** Authoritative party source tiers in strict descending order of precedence. */
export const PARTY_TIERS = [
  'ballot_line',
  'candidate_filing',
  'official_directory',
  'party_list',
  'campaign_registration',
] as const;

export const PartyTierSchema = z.enum(PARTY_TIERS);
export type PartyTier = z.infer<typeof PartyTierSchema>;

/** Numeric tier precedence: lower number = higher authority (Tier 1 > Tier 2 > ... > Tier 5). */
export const PARTY_TIER_RANK: Readonly<Record<PartyTier, number>> = Object.freeze({
  ballot_line: 1,
  candidate_filing: 2,
  official_directory: 3,
  party_list: 4,
  campaign_registration: 5,
});

export const PartyInferenceBasisSchema = z.enum([
  'official_record',
  'explicit_self_declared',
  'donor_inferred',
  'pac_inferred',
  'web_inferred',
]);
export type PartyInferenceBasis = z.infer<typeof PartyInferenceBasisSchema>;

const DISALLOWED_INFERENCE_BASES: ReadonlySet<PartyInferenceBasis> = new Set([
  'donor_inferred',
  'pac_inferred',
  'web_inferred',
]);

/** Patterns that indicate donor/PAC/third-party inference rather than an explicit official declaration. */
const DISALLOWED_INFERENCE_QUOTE_RE =
  /\b(?:donor[\s-]*(?:inferred|history|model)|pac[\s-]*(?:contribution|inferred|endorsement)|actblue|winred|inferred\s+from\s+(?:donors?|contributions?|pac|endorsements?)|estimated\s+party)\b/iu;

const PARTY_COMMITTEE_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'party-committee',
  'party-precinct-committee',
]);

const DEFAULT_LOOKBACK_YEARS = 4;
const OFFICE_TYPE_LOOKBACK_YEARS: Readonly<Record<string, number>> = {
  'trial-judge': 6,
  'appellate-judge': 6,
  'state-appellate-judge': 6,
  'supreme-court': 6,
  'us-senate': 6,
};

const BALLOT_PARTY_RESULT_KINDS: ReadonlySet<BResult['kind']> = new Set([
  'general',
  'general_runoff',
  'special',
  'primary',
  'primary_runoff',
]);

/** One normalized official party record in the 5-tier resolution table. */
export const OfficialPartyRowSchema = z.strictObject({
  person_key: z.string().min(1).max(200).nullable(),
  state: StateCodeSchema,
  county: z.string().min(1).max(150).nullable(),
  place: z.string().min(1).max(150).nullable(),
  office_key: z.string().min(1).max(200).nullable(),
  office: z.string().min(1).max(200),
  office_type: z.string().min(1).max(80).nullable(),
  seat: z.string().min(1).max(100).nullable(),
  full_name: z.string().min(1).max(300),
  party: PartySchema,
  raw_party: z.string().min(1).max(100),
  tier: PartyTierSchema,
  source_url: SafeUrlSchema,
  quote: z.string().min(1).max(2000),
  observed_on: IsoDateSchema.nullable(),
  checked_at: IsoInstantSchema,
  cycle: z
    .string()
    .regex(/^\d{4}$/u)
    .nullable()
    .optional(),
  party_issued_officer_roster: z.boolean().optional(),
  inference_basis: PartyInferenceBasisSchema.optional(),
  derived_inputs: z.array(z.string().min(1).max(200)).optional(),
});
export type OfficialPartyRow = z.infer<typeof OfficialPartyRowSchema>;

/** Provenance carried on every resolved party affiliation. */
export type ResolvedPartyProvenance = {
  readonly tier: PartyTier;
  readonly source_url: string;
  readonly observed_on: string | null;
  readonly raw_party: string;
  readonly second_source_url: string | null;
};

export type PartyResolutionOutcome =
  | {
      readonly status: 'resolved';
      readonly party: string;
      readonly provenance: ResolvedPartyProvenance;
      readonly proof: FieldMetaRow;
      readonly supporting_rows: readonly OfficialPartyRow[];
    }
  | {
      readonly status: 'conflict';
      readonly party: null;
      readonly tier: PartyTier;
      readonly conflicting_parties: readonly string[];
      readonly rows: readonly OfficialPartyRow[];
    }
  | {
      readonly status: 'none';
      readonly party: null;
      readonly reason:
        'no_evidence' | 'nonpartisan_office' | 'disallowed_tier' | 'ineligible_evidence';
    };

export type ResolveOfficialPartyOptions = {
  /** Statutory partisanship of the target office. `false` is a hard block. */
  readonly officePartisan: boolean | null;
  /** Target office type id (used to gate Tier 4 `party_list` rosters). */
  readonly officeTypeId?: string | null;
  /** Explicit override when caller already knows the office is a political party committee seat. */
  readonly isPartyCommitteeOffice?: boolean;
};

/** Maps a source-stage `PartyStatementKind` onto one of the 5 authoritative resolution tiers. */
export function statementKindToTier(kind: PartyStatementKind): PartyTier {
  switch (kind) {
    case 'ballot_line':
      return 'ballot_line';
    case 'candidate_filing':
      return 'candidate_filing';
    case 'official_directory':
    case 'listed_by_county':
    case 'enrollment':
      return 'official_directory';
    case 'party_list':
      return 'party_list';
    case 'campaign_registration':
      return 'campaign_registration';
  }
}

/**
 * Normalizes a printed party label to a canonical `PartySchema` key.
 * Returns `null` for blank, nonpartisan, or unrecognized labels; never invents new enum values.
 */
export function normalizeCanonicalParty(raw: string | null | undefined): string | null {
  const normalized = normalizeOfficialPartyKey(raw);
  if (normalized === null) return null;
  const parsed = PartySchema.safeParse(normalized);
  return parsed.success ? parsed.data : null;
}

/** True when a row attempts to smuggle donor/PAC/third-party inference or personal data. */
export function isDisallowedPartyEvidence(
  row: Pick<OfficialPartyRow, 'inference_basis' | 'quote' | 'source_url'>,
): boolean {
  if (row.inference_basis !== undefined && DISALLOWED_INFERENCE_BASES.has(row.inference_basis)) {
    return true;
  }
  if (looksPersonal(row.quote) || looksPersonal(row.source_url)) {
    return true;
  }
  return DISALLOWED_INFERENCE_QUOTE_RE.test(row.quote);
}

function rowCycle(row: OfficialPartyRow): string | null {
  if (row.cycle !== undefined && row.cycle !== null) return row.cycle;
  if (row.observed_on !== null && /^\d{4}-/u.test(row.observed_on)) {
    return row.observed_on.slice(0, 4);
  }
  return null;
}

/** Sort rows within the same tier: newest observed_on first, then newest checked_at, then byte order. */
function compareWithinTierDesc(a: OfficialPartyRow, b: OfficialPartyRow): number {
  const aDate = a.observed_on ?? '';
  const bDate = b.observed_on ?? '';
  if (aDate !== bDate) return aDate > bDate ? -1 : 1;
  if (a.checked_at !== b.checked_at) return a.checked_at > b.checked_at ? -1 : 1;
  const urlCmp = byteOrder(a.source_url, b.source_url);
  if (urlCmp !== 0) return urlCmp;
  return byteOrder(a.quote, b.quote);
}

/**
 * Resolves a set of candidate `OfficialPartyRow` records for a single person/seat using the
 * strict 5-tier authoritative hierarchy:
 *   Tier 1 (`ballot_line`) > Tier 2 (`candidate_filing`) > Tier 3 (`official_directory`) >
 *   Tier 4 (`party_list`) > Tier 5 (`campaign_registration`).
 *
 * Enforces:
 * - Hard Nonpartisan Guard: `officePartisan === false` ALWAYS returns `status: 'none'`.
 * - Zero donor/PAC/web inference leakage.
 * - Tier 4 (`party_list`) restricted to party-committee offices or explicitly party-issued officer rosters.
 * - Within-tier tie-breaking by newest `observed_on`.
 * - Same-tier same-cycle conflict guard: holds/flags conflict rather than silently guessing.
 */
export function resolveOfficialParty(
  rows: readonly OfficialPartyRow[],
  options: ResolveOfficialPartyOptions,
): PartyResolutionOutcome {
  if (options.officePartisan === false) {
    return { status: 'none', party: null, reason: 'nonpartisan_office' };
  }
  if (rows.length === 0) {
    return { status: 'none', party: null, reason: 'no_evidence' };
  }

  const isPartyOffice =
    options.isPartyCommitteeOffice === true ||
    (options.officeTypeId !== undefined &&
      options.officeTypeId !== null &&
      PARTY_COMMITTEE_OFFICE_TYPES.has(options.officeTypeId));

  let sawDisallowedTier = false;
  let sawIneligible = false;
  const eligible: OfficialPartyRow[] = [];

  for (const row of rows) {
    if (isDisallowedPartyEvidence(row)) {
      sawIneligible = true;
      continue;
    }
    if (!PartySchema.safeParse(row.party).success) {
      sawIneligible = true;
      continue;
    }
    if (row.tier === 'party_list' && !isPartyOffice && row.party_issued_officer_roster !== true) {
      sawDisallowedTier = true;
      continue;
    }
    eligible.push(row);
  }

  if (eligible.length === 0) {
    return {
      status: 'none',
      party: null,
      reason: sawDisallowedTier && !sawIneligible ? 'disallowed_tier' : 'ineligible_evidence',
    };
  }

  // Pick the highest-authority tier present.
  let bestRank = Number.POSITIVE_INFINITY;
  let winningTier: PartyTier = 'campaign_registration';
  for (const row of eligible) {
    const rank = PARTY_TIER_RANK[row.tier];
    if (rank < bestRank) {
      bestRank = rank;
      winningTier = row.tier;
    }
  }

  const tierRows = eligible.filter((row) => row.tier === winningTier).sort(compareWithinTierDesc);

  const byParty = new Map<string, OfficialPartyRow[]>();
  for (const row of tierRows) {
    const list = byParty.get(row.party) ?? [];
    list.push(row);
    byParty.set(row.party, list);
  }

  let winningParty: string;
  let winningPartyTierRows: readonly OfficialPartyRow[];

  if (byParty.size === 1) {
    const firstEntry = [...byParty.entries()][0];
    if (firstEntry === undefined) {
      return { status: 'none', party: null, reason: 'no_evidence' };
    }
    const [onlyParty, onlyRows] = firstEntry;
    winningParty = onlyParty;
    winningPartyTierRows = onlyRows;
  } else {
    // Multiple distinct parties in the same winning tier: allow resolution ONLY if every competing
    // party has a known cycle year AND exactly one party has a strictly newer cycle year (representing
    // a verified official party change in a subsequent election cycle). Otherwise hold conflict.
    let allHaveCycle = true;
    let maxCycle = '';
    let topParties: string[] = [];

    for (const [party, group] of byParty) {
      let partyMaxCycle: string | null = null;
      for (const row of group) {
        const c = rowCycle(row);
        if (c !== null && (partyMaxCycle === null || c > partyMaxCycle)) {
          partyMaxCycle = c;
        }
      }
      if (partyMaxCycle === null) {
        allHaveCycle = false;
        break;
      }
      if (partyMaxCycle > maxCycle) {
        maxCycle = partyMaxCycle;
        topParties = [party];
      } else if (partyMaxCycle === maxCycle) {
        topParties.push(party);
      }
    }

    if (!allHaveCycle || topParties.length !== 1) {
      return {
        status: 'conflict',
        party: null,
        tier: winningTier,
        conflicting_parties: [...byParty.keys()].sort(byteOrder),
        rows: tierRows,
      };
    }

    const soleNewerParty = topParties[0];
    if (soleNewerParty === undefined) {
      return { status: 'none', party: null, reason: 'no_evidence' };
    }
    winningParty = soleNewerParty;
    winningPartyTierRows = byParty.get(soleNewerParty) ?? [];
  }

  const best = winningPartyTierRows[0];
  if (best === undefined) {
    return { status: 'none', party: null, reason: 'no_evidence' };
  }

  // Corroboration: prefer a distinct source_url in the same tier, else an agreeing distinct
  // source_url in any other eligible tier.
  const allAgreeing = eligible
    .filter((row) => row.party === winningParty)
    .sort((a, b) => {
      const rankDiff = PARTY_TIER_RANK[a.tier] - PARTY_TIER_RANK[b.tier];
      return rankDiff !== 0 ? rankDiff : compareWithinTierDesc(a, b);
    });
  const second = allAgreeing.find((row) => row.source_url !== best.source_url) ?? null;

  const derivedInputs =
    winningTier === 'ballot_line' &&
    best.derived_inputs !== undefined &&
    best.derived_inputs.length > 0
      ? best.derived_inputs
      : null;

  const proof: FieldMetaRow = {
    source_url: best.source_url,
    quote: best.quote,
    confidence: derivedInputs !== null ? 'low' : second !== null ? 'high' : 'medium',
    checked_at: best.checked_at,
    ...(second !== null ? { second_source_url: second.source_url } : {}),
    ...(derivedInputs !== null
      ? { derived: { rule: 'result_winner' as const, inputs: [...derivedInputs] } }
      : {}),
  };

  return {
    status: 'resolved',
    party: winningParty,
    provenance: {
      tier: winningTier,
      source_url: best.source_url,
      observed_on: best.observed_on,
      raw_party: best.raw_party,
      second_source_url: second?.source_url ?? null,
    },
    proof,
    supporting_rows: allAgreeing,
  };
}

/** One candidate filing row bundled with its snapshot fetch timestamp. */
export type OfficialPartyFilingInput = {
  readonly row: BFiling;
  readonly checkedAt: string;
};

/** One verified person-level official party observation (for safe cross-seat propagation). */
export type VerifiedPersonPartyInput = {
  readonly personKey: string;
  readonly fullName: string;
  readonly officeKey: string | null;
  readonly officeTitle: string;
  readonly officeTypeId: string | null;
  readonly officePartisan: boolean | null;
  readonly party: string;
  readonly rawParty?: string;
  readonly tier?: PartyTier;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly observedOn: string | null;
  readonly checkedAt: string;
};

export type BuildOfficialPartyTableInput = {
  readonly state: string;
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly results?: readonly BResult[];
  readonly resultsCheckedAt?: string;
  readonly filings?: readonly OfficialPartyFilingInput[];
  readonly officialPartyRows?: readonly SourceOfficialPartyRow[];
  readonly verifiedPeople?: readonly VerifiedPersonPartyInput[];
  readonly jurisdictionInfo?: ReadonlyMap<
    string,
    { readonly county: string | null; readonly place: string | null }
  >;
};

function collapseSpace(value: string): string {
  return value.trim().replace(/\s+/gu, ' ');
}

/**
 * Builds the unified 5-tier `OfficialPartyRow[]` table from all authoritative Stage 10 inputs:
 * - Tier 1 (`ballot_line`): certified general, runoff, special, and primary/primary_runoff results
 *   (including primary ballot party for primary-to-general carry).
 * - Tier 2 (`candidate_filing`): official state/county candidate filings (`s08-filings`, non-FEC).
 * - Tier 3 (`official_directory`): official directory/roster rows + verified partisan-seat people.
 * - Tier 4 (`party_list`): official party committee / precinct officer rosters.
 * - Tier 5 (`campaign_registration`): explicit self-declared FEC / state committee registration rows.
 */
export function buildOfficialPartyTable(input: BuildOfficialPartyTableInput): OfficialPartyRow[] {
  const state = input.state.toUpperCase();
  const officeBySlug = new Map(input.offices.map((office) => [office.slug, office]));
  const rows: OfficialPartyRow[] = [];

  // Tier 1: Ballot lines from Stage 7 election results (certified generals, runoffs, specials, primaries).
  for (const result of input.results ?? []) {
    if (!result.certified || !BALLOT_PARTY_RESULT_KINDS.has(result.kind)) continue;
    if (result.election_date > input.today) continue;
    const office = officeBySlug.get(result.office_key);
    // Hard Nonpartisan Guard: never ingest ballot rows for a statutorily nonpartisan office.
    if (office?.partisan === false) continue;
    const lookbackYears =
      office?.term_years ??
      (office !== undefined ? OFFICE_TYPE_LOOKBACK_YEARS[office.office_type_id] : undefined) ??
      DEFAULT_LOOKBACK_YEARS;
    if (addYears(result.election_date, lookbackYears) <= input.today) continue;

    const checkedAt = result.checked_at ?? input.resultsCheckedAt ?? null;
    if (checkedAt === null || !IsoInstantSchema.safeParse(checkedAt).success) continue;
    if (result.source_url === null || !SafeUrlSchema.safeParse(result.source_url).success) continue;

    const isPrimary = result.kind === 'primary' || result.kind === 'primary_runoff';
    const jInfo =
      office !== undefined ? input.jurisdictionInfo?.get(office.jurisdiction_key) : undefined;
    const year = result.election_date.slice(0, 4);

    for (const candidate of result.candidates ?? []) {
      const rawParty = candidate.party ?? (isPrimary ? result.party : null);
      const party = normalizeCanonicalParty(rawParty);
      if (party === null || rawParty === null) continue;
      const fullName = collapseSpace(candidate.name);
      if (fullName === '' || looksPersonal(fullName)) continue;

      const quote =
        isPrimary || !candidate.winner
          ? `${fullName} (${result.kind.replace('_', ' ')}, ${rawParty}, ${year})`
          : `${fullName} (${rawParty}, ${year})`;
      if (looksPersonal(quote)) continue;

      rows.push({
        person_key: null,
        state,
        county: jInfo?.county ?? null,
        place: jInfo?.place ?? null,
        office_key: result.office_key,
        office: office?.title ?? result.office_key,
        office_type: office?.office_type_id ?? null,
        seat: null,
        full_name: fullName,
        party,
        raw_party: rawParty,
        tier: 'ballot_line',
        source_url: result.source_url,
        quote,
        observed_on: result.election_date,
        checked_at: checkedAt,
        cycle: year,
        inference_basis: 'official_record',
        derived_inputs: [result.source_key],
      });
    }
  }

  // Tier 2 (state/county candidate filings) & Tier 5 (FEC self-declared campaign registrations).
  for (const { row: filing, checkedAt } of input.filings ?? []) {
    if (filing.raw.status === 'withdrawn') continue;
    if (filing.raw.party === null) continue;
    const party = normalizeCanonicalParty(filing.raw.party);
    if (party === null) continue;
    if (
      !SafeUrlSchema.safeParse(filing.raw.source_url).success ||
      !IsoInstantSchema.safeParse(checkedAt).success
    ) {
      continue;
    }

    const office = filing.office_hint !== null ? officeBySlug.get(filing.office_hint) : undefined;
    if (office?.partisan === false) continue;

    const fullName = collapseSpace(filing.raw.name);
    if (fullName === '' || looksPersonal(fullName)) continue;

    const isFec = filing.source === 'fec';
    const tier: PartyTier = isFec ? 'campaign_registration' : 'candidate_filing';
    const observedOn =
      filing.raw.filed_on !== null && IsoDateSchema.safeParse(filing.raw.filed_on).success
        ? filing.raw.filed_on
        : null;
    const jInfo =
      office !== undefined ? input.jurisdictionInfo?.get(office.jurisdiction_key) : undefined;
    const quote = isFec
      ? `${filing.source}, candidate registration party ${filing.raw.party}`
      : `${filing.source}, candidate filing party ${filing.raw.party}`;
    if (looksPersonal(quote)) continue;

    rows.push({
      person_key: null,
      state,
      county: jInfo?.county ?? null,
      place: jInfo?.place ?? null,
      office_key: filing.office_hint,
      office: office?.title ?? filing.raw.office_text,
      office_type: office?.office_type_id ?? null,
      seat: filing.raw.district_text,
      full_name: fullName,
      party,
      raw_party: filing.raw.party,
      tier,
      source_url: filing.raw.source_url,
      quote,
      observed_on: observedOn,
      checked_at: checkedAt,
      ...(observedOn !== null ? { cycle: observedOn.slice(0, 4) } : {}),
      inference_basis: isFec ? 'explicit_self_declared' : 'official_record',
      derived_inputs: [filing.source_key],
    });
  }

  // Tiers 1-5 from pre-built Stage 9b `official_party_table` rows.
  for (const srcRow of input.officialPartyRows ?? []) {
    const party = normalizeCanonicalParty(srcRow.partyKey);
    if (party === null) continue;
    if (looksPersonal(srcRow.quote) || looksPersonal(srcRow.sourceUrl)) continue;
    const tier = statementKindToTier(srcRow.statementKind);
    rows.push({
      person_key: null,
      state: srcRow.state.toUpperCase(),
      county: srcRow.county,
      place: srcRow.place,
      office_key: null,
      office: srcRow.office,
      office_type: srcRow.officeType ?? null,
      seat: srcRow.seat,
      full_name: collapseSpace(srcRow.fullName),
      party,
      raw_party: srcRow.partyPrinted,
      tier,
      source_url: srcRow.sourceUrl,
      quote: srcRow.quote,
      observed_on: srcRow.electionDate,
      checked_at: srcRow.checkedAt,
      ...(srcRow.electionDate !== null ? { cycle: srcRow.electionDate.slice(0, 4) } : {}),
      inference_basis:
        tier === 'campaign_registration' ? 'explicit_self_declared' : 'official_record',
    });
  }

  // Verified person-keyed official directory observations for safe cross-seat propagation.
  for (const vp of input.verifiedPeople ?? []) {
    if (vp.officePartisan === false) continue;
    const party = normalizeCanonicalParty(vp.party);
    if (party === null) continue;
    if (
      !SafeUrlSchema.safeParse(vp.sourceUrl).success ||
      !IsoInstantSchema.safeParse(vp.checkedAt).success ||
      looksPersonal(vp.quote) ||
      looksPersonal(vp.sourceUrl)
    ) {
      continue;
    }
    const office = vp.officeKey !== null ? officeBySlug.get(vp.officeKey) : undefined;
    const jInfo =
      office !== undefined ? input.jurisdictionInfo?.get(office.jurisdiction_key) : undefined;
    rows.push({
      person_key: vp.personKey,
      state,
      county: jInfo?.county ?? null,
      place: jInfo?.place ?? null,
      office_key: vp.officeKey,
      office: vp.officeTitle,
      office_type: vp.officeTypeId,
      seat: null,
      full_name: collapseSpace(vp.fullName),
      party,
      raw_party: vp.rawParty ?? vp.party,
      tier: vp.tier ?? 'official_directory',
      source_url: vp.sourceUrl,
      quote: vp.quote,
      observed_on: vp.observedOn,
      checked_at: vp.checkedAt,
      ...(vp.observedOn !== null ? { cycle: vp.observedOn.slice(0, 4) } : {}),
      inference_basis: 'official_record',
    });
  }

  return rows;
}

/** One current officeholder target eligible for 5-tier party resolution. */
export type PartyResolutionTarget = {
  readonly personKey: string;
  readonly officeKey: string;
  readonly state: string;
  readonly county: string | null;
  readonly place: string | null;
  readonly office: string;
  readonly officeTypeId: string | null;
  readonly seat: string | null;
  readonly fullName: string;
  readonly firstName: string | null;
  readonly middleName?: string | null;
  readonly lastName: string | null;
  readonly suffix?: Suffix | null;
  readonly currentParty: string | null;
  readonly officePartisan: boolean | null;
};

export type ResolvedHolderPartyFill = {
  readonly personKey: string;
  readonly officeKey: string;
  readonly party: string;
  readonly provenance: ResolvedPartyProvenance;
  readonly proof: FieldMetaRow;
  readonly crossSeatPropagated: boolean;
};

export type HolderPartyConflict = {
  readonly personKey: string;
  readonly officeKey: string;
  readonly tier: PartyTier;
  readonly conflictingParties: readonly string[];
  readonly rows: readonly OfficialPartyRow[];
};

export type PartyResolutionBatchResult = {
  readonly fills: readonly ResolvedHolderPartyFill[];
  readonly conflicts: readonly HolderPartyConflict[];
  readonly counts: {
    readonly matched: number;
    readonly filled: number;
    readonly already_known: number;
    readonly nonpartisan_skipped: number;
    readonly conflict_held: number;
    readonly cross_seat_propagated: number;
    readonly by_tier: Readonly<Record<PartyTier, number>>;
  };
};

function normUnitToken(value: string | null): string {
  if (value === null) return '';
  return value
    .toLowerCase()
    .replace(/\b(?:county|parish|borough|city|town|village|township)\s+of\b/gu, '')
    .replace(/\b(?:county|parish|borough|city|town|village|township)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normSeatToken(value: string | null): string {
  if (value === null) return '';
  return value
    .toLowerCase()
    .replace(/\b(?:district|dist|seat|ward|place|position|pos|division|div|no|number)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function canonicalScopeKey(input: {
  readonly state: string;
  readonly county: string | null;
  readonly place: string | null;
  readonly office: string;
  readonly officeType: string | null;
  readonly seat: string | null;
}): string {
  const place = normUnitToken(input.place);
  const unitPart = place !== '' ? `p:${place}` : `c:${normUnitToken(input.county)}`;
  return [
    input.state.toUpperCase(),
    unitPart,
    canonicalOfficeTypeForParty(input.office, input.officeType),
    normSeatToken(input.seat),
  ].join('|');
}

function targetNameParts(target: PartyResolutionTarget): NameParts {
  const parsed = parseName(target.fullName, 'auto');
  if (target.firstName !== null || target.lastName !== null) {
    return {
      first: target.firstName,
      middle: target.middleName ?? parsed.middle,
      last: target.lastName,
      suffix: target.suffix ?? parsed.suffix,
      nickname: parsed.nickname,
    };
  }
  return parsed;
}

/**
 * Resolves official party affiliation for a batch of current officeholders against a 5-tier
 * `OfficialPartyRow[]` table.
 *
 * Matching guarantees:
 * 1. Hard Nonpartisan Guard: `officePartisan === false` is NEVER filled.
 * 2. Exact verified `person_key` matches allow same-office AND cross-seat propagation (onto
 *    statutorily partisan `officePartisan === true` seats) with ZERO namesake leakage.
 * 3. Same-office (`office_key`) and canonical scope (`state|unit|officeType|seat`) matching use
 *    exact normalized name readings (rejecting conflicting suffixes) plus safe one-person
 *    surname+initial/nickname fallback ONLY within that single office/scope, and NEVER match a
 *    row belonging to a different explicit `person_key`.
 * 4. Same-tier same-cycle conflicts are held and reported rather than guessed.
 */
export function resolvePartiesForTargets(
  targets: readonly PartyResolutionTarget[],
  table: readonly OfficialPartyRow[],
  options: { readonly allowUniqueSurnameFallback?: boolean } = {},
): PartyResolutionBatchResult {
  const byTier: Record<PartyTier, number> = {
    ballot_line: 0,
    candidate_filing: 0,
    official_directory: 0,
    party_list: 0,
    campaign_registration: 0,
  };
  let matchedCount = 0;
  let filledCount = 0;
  let alreadyKnownCount = 0;
  let nonpartisanSkippedCount = 0;
  let conflictHeldCount = 0;
  let crossSeatPropagatedCount = 0;

  type IndexedRow = {
    readonly row: OfficialPartyRow;
    readonly parts: NameParts;
    readonly suffix: Suffix | null;
  };

  const byPersonKey = new Map<string, OfficialPartyRow[]>();
  const byOfficeName = new Map<string, IndexedRow[]>();
  const byOfficeAll = new Map<string, UniquePersonCandidate<OfficialPartyRow>[]>();
  const byScopeName = new Map<string, IndexedRow[]>();
  const byScopeAll = new Map<string, UniquePersonCandidate<OfficialPartyRow>[]>();

  for (const row of table) {
    if (isDisallowedPartyEvidence(row)) continue;
    if (row.person_key !== null) {
      const list = byPersonKey.get(row.person_key) ?? [];
      list.push(row);
      byPersonKey.set(row.person_key, list);
    }

    const parts = parseName(row.full_name, 'auto');
    const readings = nameKeyReadings(parts);
    const indexed: IndexedRow = { row, parts, suffix: parts.suffix };

    if (row.office_key !== null) {
      for (const nk of readings) {
        const key = `${row.office_key}|${nk}`;
        const list = byOfficeName.get(key) ?? [];
        list.push(indexed);
        byOfficeName.set(key, list);
      }
      const list = byOfficeAll.get(row.office_key) ?? [];
      list.push({ item: row, parts });
      byOfficeAll.set(row.office_key, list);
    }

    const scope = canonicalScopeKey({
      state: row.state,
      county: row.county,
      place: row.place,
      office: row.office,
      officeType: row.office_type,
      seat: row.seat,
    });
    for (const nk of readings) {
      const key = `${scope}|${nk}`;
      const list = byScopeName.get(key) ?? [];
      list.push(indexed);
      byScopeName.set(key, list);
    }
    const scopeList = byScopeAll.get(scope) ?? [];
    scopeList.push({ item: row, parts });
    byScopeAll.set(scope, scopeList);
  }

  const targetPartsByOffice = new Map<string, NameParts[]>();
  const targetPartsByScope = new Map<string, NameParts[]>();
  for (const target of targets) {
    const parts = targetNameParts(target);
    const oList = targetPartsByOffice.get(target.officeKey) ?? [];
    oList.push(parts);
    targetPartsByOffice.set(target.officeKey, oList);

    const scope = canonicalScopeKey({
      state: target.state,
      county: target.county,
      place: target.place,
      office: target.office,
      officeType: target.officeTypeId,
      seat: target.seat,
    });
    const sList = targetPartsByScope.get(scope) ?? [];
    sList.push(parts);
    targetPartsByScope.set(scope, sList);
  }

  const fills: ResolvedHolderPartyFill[] = [];
  const conflicts: HolderPartyConflict[] = [];
  const resolvedPersons = new Set<string>();

  for (const target of targets) {
    if (target.officePartisan === false) {
      nonpartisanSkippedCount += 1;
      continue;
    }
    if (target.currentParty !== null) {
      alreadyKnownCount += 1;
      continue;
    }
    if (resolvedPersons.has(target.personKey)) continue;

    const tParts = targetNameParts(target);
    const readings = nameKeyReadings(tParts);
    const seen = new Set<OfficialPartyRow>();
    const directMatches: OfficialPartyRow[] = [];
    const crossSeatMatches: OfficialPartyRow[] = [];

    const addDirect = (row: OfficialPartyRow): void => {
      if (row.person_key !== null && row.person_key !== target.personKey) return;
      if (!seen.has(row)) {
        seen.add(row);
        directMatches.push(row);
      }
    };

    // 1. Exact verified person_key matches (same-seat direct OR safe cross-seat propagation).
    for (const row of byPersonKey.get(target.personKey) ?? []) {
      if (row.office_key === null || row.office_key === target.officeKey) {
        addDirect(row);
      } else if (target.officePartisan === true && !seen.has(row)) {
        seen.add(row);
        crossSeatMatches.push(row);
      }
    }

    // 2. Exact office_key + normalized name (or unique-surname fallback within that office).
    let matchedInOffice = false;
    for (const nk of readings) {
      for (const entry of byOfficeName.get(`${target.officeKey}|${nk}`) ?? []) {
        if (suffixesConflict(tParts.suffix, entry.suffix)) continue;
        addDirect(entry.row);
        matchedInOffice = true;
      }
    }
    if (!matchedInOffice && options.allowUniqueSurnameFallback !== false) {
      const officeCandidates = (byOfficeAll.get(target.officeKey) ?? []).filter(
        (c) => c.item.person_key === null || c.item.person_key === target.personKey,
      );
      for (const row of matchUniquePartyPerson(
        tParts,
        targetPartsByOffice.get(target.officeKey) ?? [],
        officeCandidates,
      )) {
        addDirect(row);
      }
    }

    // 3. Canonical scope + normalized name (only for rows without a conflicting office_key).
    const scope = canonicalScopeKey({
      state: target.state,
      county: target.county,
      place: target.place,
      office: target.office,
      officeType: target.officeTypeId,
      seat: target.seat,
    });
    let matchedInScope = false;
    for (const nk of readings) {
      for (const entry of byScopeName.get(`${scope}|${nk}`) ?? []) {
        if (entry.row.office_key !== null && entry.row.office_key !== target.officeKey) continue;
        if (suffixesConflict(tParts.suffix, entry.suffix)) continue;
        addDirect(entry.row);
        matchedInScope = true;
      }
    }
    if (!matchedInScope && options.allowUniqueSurnameFallback !== false) {
      const scopeCandidates = (byScopeAll.get(scope) ?? []).filter(
        (c) =>
          (c.item.office_key === null || c.item.office_key === target.officeKey) &&
          (c.item.person_key === null || c.item.person_key === target.personKey),
      );
      for (const row of matchUniquePartyPerson(
        tParts,
        targetPartsByScope.get(scope) ?? [],
        scopeCandidates,
      )) {
        addDirect(row);
      }
    }

    const candidateRows = [...directMatches, ...crossSeatMatches];
    if (candidateRows.length === 0) continue;
    matchedCount += 1;

    const outcome = resolveOfficialParty(candidateRows, {
      officePartisan: target.officePartisan,
      officeTypeId: target.officeTypeId,
    });

    if (outcome.status === 'conflict') {
      conflictHeldCount += 1;
      conflicts.push({
        personKey: target.personKey,
        officeKey: target.officeKey,
        tier: outcome.tier,
        conflictingParties: outcome.conflicting_parties,
        rows: outcome.rows,
      });
      continue;
    }

    if (outcome.status !== 'resolved') continue;

    const usedCrossSeat =
      directMatches.length === 0 ||
      !directMatches.some(
        (row) => row.tier === outcome.provenance.tier && row.party === outcome.party,
      );

    resolvedPersons.add(target.personKey);
    fills.push({
      personKey: target.personKey,
      officeKey: target.officeKey,
      party: outcome.party,
      provenance: outcome.provenance,
      proof: outcome.proof,
      crossSeatPropagated: usedCrossSeat,
    });
    filledCount += 1;
    byTier[outcome.provenance.tier] += 1;
    if (usedCrossSeat) crossSeatPropagatedCount += 1;
  }

  return {
    fills,
    conflicts,
    counts: {
      matched: matchedCount,
      filled: filledCount,
      already_known: alreadyKnownCount,
      nonpartisan_skipped: nonpartisanSkippedCount,
      conflict_held: conflictHeldCount,
      cross_seat_propagated: crossSeatPropagatedCount,
      by_tier: byTier,
    },
  };
}

/**
 * Helper to extract verified partisan-seat people from a state's existing people & officeholders
 * for safe same-person (`person_key`) cross-seat party propagation.
 */
export function verifiedPeopleFromSourced(input: {
  readonly offices: readonly BOffice[];
  readonly holders: readonly { readonly office_key: string; readonly person_key: string }[];
  readonly people: ReadonlyMap<string, BPerson>;
}): VerifiedPersonPartyInput[] {
  const officeBySlug = new Map(input.offices.map((o) => [o.slug, o]));
  const out: VerifiedPersonPartyInput[] = [];
  const seen = new Set<string>();

  for (const holder of input.holders) {
    const office = officeBySlug.get(holder.office_key);
    if (office === undefined || office.partisan === false) continue;
    const person = input.people.get(holder.person_key);
    if (person === undefined || person.party === null) continue;
    const partyMeta = person.field_meta?.['party'];
    if (
      partyMeta === undefined ||
      partyMeta.source_url === null ||
      partyMeta.quote === null ||
      !SafeUrlSchema.safeParse(partyMeta.source_url).success
    ) {
      continue;
    }
    const dedupeKey = `${person.source_key}|${office.slug}|${person.party}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    out.push({
      personKey: person.source_key,
      fullName: person.name,
      officeKey: office.slug,
      officeTitle: office.title,
      officeTypeId: office.office_type_id,
      officePartisan: office.partisan,
      party: person.party,
      sourceUrl: partyMeta.source_url,
      quote: partyMeta.quote,
      observedOn: partyMeta.checked_at.slice(0, 10),
      checkedAt: partyMeta.checked_at,
    });
  }

  return out;
}
