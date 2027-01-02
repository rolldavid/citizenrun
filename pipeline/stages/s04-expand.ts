// Stage 4 (PIPE-expand): reads the state's template output, stage 1's units and districts, stage
// 2's office references, the slug registry, the block table, the pay stage's rows and stage 7's
// newest results, and writes the offices and elections the template gives (expandState), the
// contest inventory's offices (step 3a), the elections of each office's result-derived or
// page-cited cycle (D-942 O-A, D-1016 A2) and the pay join's and the cycles' conflicts.
import { rulesFor } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  BDistrictFallbackSchema,
  BDistrictSchema,
  BGeometrySchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BResultSchema,
} from '@citizenrun/shared';
import type { BDistrict, BGeometry, BOffice, BOfficePayYear, BResult } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { ConflictRowSchema, writeConflicts } from '../lib/conflicts.ts';
import {
  boundaryStateFips,
  boundaryUnitGeoid,
  buildMunicipalPartisanIndex,
  loadBoundarySources,
  loadMunicipalPartisan,
  loadPrecinctRollout,
  loadSpecialElections,
  loadWholeUnitDistricts,
} from '../lib/data-files.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import { FactSchema } from '../lib/facts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageMeta, StageModule, StageResult } from '../lib/runner.ts';
import {
  applyOfficeSlugTransfers,
  assignSlugs,
  loadPublishedOffices,
  loadSlugRegistry,
  planOfficeSlugTransfers,
} from '../lib/slug.ts';
import type {
  OfficeSlugRequest,
  OfficeSlugTransfer,
  OfficeSlugTransferOptions,
  PriorOfficeMeta,
  SlugRegistry,
} from '../lib/slug.ts';
import { applyPartisanByLawToOffices, loadPartisanByLaw } from '../lib/partisan-by-law.ts';
import type { PartisanByLawFile } from '../lib/partisan-by-law.ts';
import { loadTimezoneRegister, zoneForCounty } from '../lib/timezones.ts';
import {
  loadDiscoveredArcGisBoundaryCatalog,
  resolveDiscoveredArcGisBoundarySources,
} from './base/discovered-arcgis-boundaries.ts';
import type { DiscoveredArcGisUnitContext } from './base/discovered-arcgis-boundaries.ts';
import { PAY_EVIDENCE_FILE, payReceipts, payStamps } from '../pay/evidence.ts';
import { LISTING_DATASET, readParsedListing } from '../sources/census-gus.ts';
import type { ParsedListingRow } from '../sources/census-gus.ts';
import { CharterRecordSchema } from '../sources/corpus-charters.ts';
import { mergeLaSpecialEntries } from '../sources/la-proclamations.ts';
import { BlockTableRowSchema, PL_DATASET } from '../sources/pl94171.ts';
import { electionCheck, readRuleChecks } from '../templates/rule-checks.ts';
import { calendarReceipts, CALENDAR_EVIDENCE_FILE } from '../templates/calendar-evidence.ts';
import { EXTENDED_CHECKS_FILE } from '../templates/rule-extension.ts';
import type { ExtendedCheck } from '../templates/rule-extension.ts';
import { readTemplateOutput } from '../templates/output.ts';
import type { TemplateOutput } from '../templates/output.ts';
import type { StateTemplate } from '../templates/schema.ts';
import { InventoryRowSchema } from './contests/inventory.ts';
import {
  applyVerifiedBoardSizes,
  computeDistrictLineCoverage,
  loadVerifiedBoardSizes,
  preserveStaggeredNextVoteAfterBoardSizes,
  verifiedBoardSizesForState,
} from './expand/board-sizes.ts';
import type { StateVerifiedBoardSizes, VerifiedBoardSizesFile } from './expand/board-sizes.ts';
import { applyVerifiedTermLengths, loadVerifiedTermLengths } from './expand/term-lengths.ts';
import {
  applyNcMunicipalTerms,
  loadNcMunicipalTerms,
  ncMunicipalDerivedCycles,
  ncMunicipalTermsByUnit,
} from './expand/nc-municipal-terms.ts';
import type { NcMunicipalTermEntry } from './expand/nc-municipal-terms.ts';
import {
  applyMnCityTerms,
  indexMnCityTerms,
  mnCityMayorDerivedCycles,
} from './expand/mn-city-terms.ts';
import type { MnCityTermsIndex } from './expand/mn-city-terms.ts';
import { applyVaSchedulePlans } from './expand/va-schedule-cycles.ts';
import { StoredDirectoriesSchema, readRosterState } from './local/state.ts';
import { loadMnCityTerms } from '../sources/state-results/mn-city-terms.ts';
import {
  CHARTER_EXPAND_COUNTS,
  applyBodyPagePlaceholders,
  applyCharterOffices,
} from './expand/charter-offices.ts';
import { derivedCycles } from './expand/derived-cycle.ts';
import type { HeldCycle } from './expand/derived-cycle.ts';
import { withNoDateReasons } from './expand/no-date.ts';
import { resolveMissingElectionDatesBatch } from './expand/missing-election-dates.ts';
import { coDolaUnitStatus } from './expand/co-dola-inactive.ts';
import { waSaoEndedUnits } from './expand/wa-sao-inactive.ts';
import { texasWaterAssignments, txWaterReactivatedUnits } from './expand/tx-water.ts';
import { fallbackDistricts } from './expand/districts.ts';
import { buildElections } from './expand/elections.ts';
import { applySeatsUpNext, buildSpecialElections } from './expand/special-elections.ts';
import { resolveLocalNextVote } from './expand/local-cycle-next-votes.ts';
import {
  CYCLE_MERGE_COUNTS,
  PAGE_CYCLE_COUNTS,
  applyPageCycleTermLengths,
  mergeCycles,
  pageCycles,
  readLocalCycleChecks,
  readLocalCycles,
} from './expand/local-cycles.ts';
import {
  PAY_CHECK,
  SLUG_UNIQUE,
  TEMPLATE_PATTERN,
  expandCheck,
  expandState,
  payCheck,
  precinctInputOf,
} from './expand/expand-state.ts';
import type { ExpandCheck, ExpandOutput } from './expand/expand-state.ts';
import { EligibilityTooLongError } from './expand/eligibility.ts';
import { attachGraduatedPowers } from './expand/graduated-powers.ts';
import { inventoryOffices } from './expand/inventory-offices.ts';
import type { InventoryUnitOffice } from './expand/inventory-offices.ts';
import { inventoryPowers } from './expand/inventory-powers.ts';
import { indexTemplateEntries, templateEntryTerm } from './expand/offices.ts';
import {
  PAY_COUNTS,
  attachGraduatedPay,
  officePay,
  officePayYearRows,
  readPayInputs,
} from './expand/pay.ts';
import type { PayInputs } from './expand/pay.ts';
import { countyBlockSums } from './expand/population.ts';
import type { BlockSumInput } from './expand/population.ts';
import { referencedCountySets } from './expand/statewide.ts';
import { planUnits } from './expand/units.ts';
import type { ExpandUnit } from './expand/units.ts';
import { calendarInput } from './shared/calendar-input.ts';
import { nextElecting } from './shared/contests.ts';
import type { WindowContest } from './shared/contests.ts';
import { fallbackRow, unionRow } from './shared/geometry-rows.ts';
import { rosterInput } from './shared/roster-input.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import type { DerivedCycleRow, OfficeRefRow } from './shared/office-ref.ts';
import { loadRelevanceDefaults } from './shared/reference.ts';
import { repoRoot } from './shared/repo.ts';
import { rulesFixtureInfo } from './shared/rules-fixtures.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';
import {
  njElecDerivedCycles,
  readStoredNjElecCycles,
} from '../sources/state-local-rosters/nj-elec-cycles.ts';
import { VTD_COUNTIES_FILE, VtdCountyRowSchema } from './s01-base.ts';
import { S03_CONTESTS_FILES } from './s03-contests.ts';
import { S07_RESULTS_FILES } from './s07-results.ts';

/** The names given to `writeRows` for each of stage 4's files. */
export const S04_FILES = {
  offices: 'offices',
  officePayYears: 'office_pay_years',
  officePowers: 'office_powers',
  elections: 'elections',
  jurisdictions: 'jurisdictions',
  districts: 'districts',
  districtFallbacks: 'district_fallbacks',
  geometry: 'geometry',
  officeRefs: OFFICE_REFS_FILE,
} as const;

export const BOARD_SIZE_NEXT_VOTE_CHECK = 'board_size_next_vote_retained';

export const S04_BLOCKING_CHECKS = [
  'slug_unique',
  'template_pattern',
  'eligibility_length',
  BOARD_SIZE_NEXT_VOTE_CHECK,
] as const;

export type LostNextVoteRegression = {
  readonly slug: string;
  readonly beforeNextVote: string;
  readonly schedule: string | null;
  readonly templateKey: string | null;
};

/**
 * Regression invariant for board-size loads: every non-removed office that had a computed next
 * vote date before `applyVerifiedBoardSizes` must still have one after. Returns the offending
 * offices in slug order so stage 4 fails loudly naming each office that lost its vote date.
 */
export function findLostNextVotesAfterBoardSizes(input: {
  readonly state: string;
  readonly rules: StateRules;
  readonly today: string;
  readonly beforeRefs: readonly OfficeRefRow[];
  readonly afterRefs: readonly OfficeRefRow[];
  readonly removedSlugs: ReadonlySet<string>;
}): readonly LostNextVoteRegression[] {
  const afterBySlug = new Map(input.afterRefs.map((ref) => [ref.slug, ref]));
  const lost: LostNextVoteRegression[] = [];
  for (const beforeRef of input.beforeRefs) {
    if (input.removedSlugs.has(beforeRef.slug)) continue;
    const afterRef = afterBySlug.get(beforeRef.slug);
    if (afterRef === undefined) continue;
    const beforeVote = resolveLocalNextVote({
      ref: beforeRef,
      state: input.state,
      rules: input.rules,
      today: input.today,
    }).nextVoteDate;
    if (beforeVote === null) continue;
    const afterVote = resolveLocalNextVote({
      ref: afterRef,
      state: input.state,
      rules: input.rules,
      today: input.today,
    }).nextVoteDate;
    if (afterVote === null) {
      lost.push({
        slug: afterRef.slug,
        beforeNextVote: beforeVote,
        schedule: afterRef.schedule,
        templateKey: afterRef.template_key,
      });
    }
  }
  return lost.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

/** The counter of conflict rows the conflicts file's schema refused (kept in `field_meta` only). */
export const CONFLICT_ROWS_REFUSED = 'conflict_rows_refused';

/**
 * The rows the conflicts file accepts, and the number it refuses. A refused row's disagreement
 * stays in its field's `conflict` (D-944).
 */
export function acceptedConflicts(rows: readonly ConflictRow[]): {
  readonly rows: readonly ConflictRow[];
  readonly refused: number;
} {
  const accepted = rows.filter((row) => ConflictRowSchema.safeParse(row).success);
  return { rows: accepted, refused: rows.length - accepted.length };
}

/** An input stage 4 needs and the bucket does not hold; names the input, never a value. */
export class ExpandInputMissing extends Error {
  override readonly name = 'ExpandInputMissing';

  constructor(state: string, input: string) {
    super(`stage 4 for ${state} has no ${input}`);
  }
}

export type S04Deps = {
  readonly rulesFor: (state: string) => StateRules | null;
  readonly loadVerifiedBoardSizes?: () => Promise<VerifiedBoardSizesFile>;
  readonly loadPartisanByLaw?: () => Promise<PartisanByLawFile>;
};

/**
 * Recomputes `seats_up_next` on offices modified by verified board-size rules from rebuilt step-8
 * contests, keeping all other offices unchanged.
 */
export function recomputeSeatsUpNext(
  offices: readonly BOffice[],
  contestsBySlug: ReadonlyMap<string, readonly WindowContest[]>,
  updatedSlugs: ReadonlySet<string>,
  today: string,
): readonly BOffice[] {
  if (updatedSlugs.size === 0) {
    return offices;
  }
  let changed = false;
  const next: BOffice[] = [];
  for (const office of offices) {
    if (
      !updatedSlugs.has(office.slug) ||
      office.placeholder ||
      office.seat_count_known === false ||
      office.seats_known === false
    ) {
      next.push(office);
      continue;
    }
    let seatsUpNext = nextElecting(contestsBySlug.get(office.slug) ?? [], today)?.seatsUp ?? null;
    if (seatsUpNext !== null && office.body_size !== null && seatsUpNext > office.body_size) {
      seatsUpNext = null;
    }
    if (seatsUpNext === office.seats_up_next) {
      next.push(office);
      continue;
    }
    changed = true;
    next.push(BOfficeSchema.parse({ ...office, seats_up_next: seatsUpNext }));
  }
  return changed ? next : offices;
}

/**
 * The slug assigner of a run: carries a retired office's slug forward across strictly 1-to-1
 * same-land replacements, then applies the registry's assignment (PIPE-slugs), leaving out any
 * identity whose slug the registry holds for another identity, so that office fails `slug_unique`.
 * Each transfer it makes is added to `transfers`.
 */
export function registrySlugAssigner(
  registry: SlugRegistry,
  options: OfficeSlugTransferOptions & {
    readonly disableTransfers?: boolean;
    readonly transfers?: OfficeSlugTransfer[];
  } = {},
): (
  requests: readonly OfficeSlugRequest[],
  callOptions?: Pick<
    OfficeSlugTransferOptions,
    'activeIdentities' | 'activeSlugs' | 'retiredIdentities'
  >,
) => ReadonlyMap<string, string> {
  return (requests, callOptions) => {
    const planned =
      options.disableTransfers === true
        ? []
        : planOfficeSlugTransfers(
            registry,
            requests,
            callOptions === undefined ? options : { ...options, ...callOptions },
          );
    options.transfers?.push(...planned);
    const effective = applyOfficeSlugTransfers(registry, planned);
    const holders = new Map<string, Set<string>>();
    for (const [identity, slug] of effective) {
      const set = holders.get(slug) ?? new Set<string>();
      set.add(identity);
      holders.set(slug, set);
    }
    const { assigned } = assignSlugs(effective, requests);
    const kept = new Map<string, string>();
    for (const [identity, slug] of assigned) {
      const held = holders.get(slug);
      if (held !== undefined && [...held].some((other) => other !== identity)) {
        continue;
      }
      kept.set(identity, slug);
    }
    return kept;
  };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * The block sums of the counties the referenced county sets list, from stage 1's block table, with
 * the proof stage 1 gives its own block sums; null when the table, its edition or that proof is
 * missing.
 */
async function blockSumsFor(
  ctx: RunContext,
  state: string,
  template: StateTemplate,
  meta: StageMeta,
  districts: readonly BDistrict[],
): Promise<BlockSumInput | null> {
  const ids = new Set(referencedCountySets(template));
  // Five-digit members only: a county subdivision member leaves its set's population null.
  const counties = new Set(
    template.county_sets
      .filter((set) => ids.has(set.id))
      .flatMap((set) => set.counties)
      .filter((geoid) => /^\d{5}$/.test(geoid)),
  );
  const edition = meta.datasets[PL_DATASET]?.edition;
  if (edition === undefined) {
    return null;
  }
  const proofDistrict = [...districts]
    .sort((a, b) => byteOrder(a.source_key, b.source_key))
    .find(
      (d) =>
        d.field_meta['population']?.population_source === 'pl94171-block-sum' &&
        d.field_meta['population'].source_url !== null,
    );
  const proof = proofDistrict?.field_meta['population'];
  if (proof?.source_url === null || proof?.source_url === undefined) {
    return null;
  }
  const found = await ctx.bucket.getStream(
    bucketKeys.dataset(PL_DATASET, edition, `blocks-${state}.ndjson.gz`),
  );
  if (found === null) {
    return null;
  }
  const kept: { geoid: string; p1: number; p3: number }[] = [];
  for await (const row of readNdjsonGz(found.body, BlockTableRowSchema)) {
    if (counties.has(row.geoid.slice(0, 5))) {
      kept.push({ geoid: row.geoid, p1: row.p1, p3: row.p3 });
    }
  }
  return {
    byCounty: countyBlockSums(kept, counties),
    proof: { source_url: proof.source_url, checked_at: proof.checked_at },
  };
}

/** The non-blocking check of step 3a's counts. */
export const INVENTORY_CHECK = 'inventory';
/** Step 3a's own slug check; blocking through `slug_unique` (a name followed by `:`). */
export const INVENTORY_SLUG_CHECK = `${SLUG_UNIQUE}:inventory`;
/** Step 3a's counts, in the order the `inventory` check lists them. */
export const INVENTORY_COUNTS = [
  'inventory_offices',
  'placeholder_replaced',
  'inventory_absent',
  'inventory_unit_missing',
] as const;

function bySourceKey<T extends { readonly source_key: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => byteOrder(a.source_key, b.source_key));
}

/**
 * Step 2's pay join (PIPE-pay) for the offices step 3a made, which expandState never saw: each
 * takes the register and statute-file rows of its unit and type (it has no template entry, so no
 * template or county pay), its reference the joined annual pay. Counts and conflict rows as step 2.
 */
function joinInventoryPay(
  offices: readonly BOffice[],
  refs: readonly OfficeRefRow[],
  units: ReadonlyMap<string, ExpandUnit>,
  pay: PayInputs,
  now: Date,
): {
  readonly offices: readonly BOffice[];
  readonly refs: readonly OfficeRefRow[];
  readonly payYears: readonly BOfficePayYear[];
  readonly conflicts: readonly ConflictRow[];
  readonly counts: Readonly<Record<string, number>>;
} {
  const counts: Record<string, number> = Object.fromEntries(PAY_COUNTS.map((name) => [name, 0]));
  const conflicts: ConflictRow[] = [];
  const annual = new Map<string, number | null>();
  const payYears: BOfficePayYear[] = [];
  const joined = offices.map((office) => {
    const unit = units.get(office.jurisdiction_key);
    if (unit === undefined) {
      return office;
    }
    const result = officePay({
      office: {
        source_key: office.slug,
        seats: office.seats,
        seat_count_known: office.seat_count_known ?? true,
        body_size: office.body_size,
        jurisdiction_key: office.jurisdiction_key,
        jurisdiction_kind: unit.kind,
        special_district_function: unit.functionName,
        unit_name: unit.name,
        population: unit.population,
        office_type_id: office.office_type_id,
        title: office.title,
        placeholder: office.placeholder,
      },
      template: [],
      county: null,
      inputs: pay,
      now,
    });
    conflicts.push(...result.conflicts);
    for (const [name, value] of Object.entries(result.counts)) {
      counts[name] = (counts[name] ?? 0) + value;
    }
    annual.set(office.slug, result.columns.pay_annual_cents);
    payYears.push(...officePayYearRows(office.slug, result.years));
    const fieldMeta = { ...office.field_meta, ...result.meta };
    if (result.columns.benefits === null) {
      delete fieldMeta['benefits'];
    }
    return BOfficeSchema.parse({ ...office, ...result.columns, field_meta: fieldMeta });
  });
  return {
    offices: joined,
    payYears,
    refs: refs.map((ref) => {
      const cents = annual.get(ref.slug);
      return cents === undefined ? ref : { ...ref, pay_annual_cents: cents };
    }),
    conflicts,
    counts,
  };
}

/**
 * PIPE-expand step 3a (D-942 O-B) over the offices steps 2 and 3 gave: the newest contest inventory
 * of the state turns placeholders and `placeholder: true` offices into the inventory's offices and
 * adds a body of a type the unit has no office of; the offices it makes then take step 2's pay
 * join. Absent inventory: the output is unchanged and `inventory_absent` is 1.
 */
async function applyInventory(
  ctx: RunContext,
  state: string,
  output: ExpandOutput,
  frame: {
    readonly template: TemplateOutput;
    readonly units: readonly ExpandUnit[];
    readonly districts: readonly BDistrict[];
    readonly geometry: readonly BGeometry[];
    readonly knownRefs: readonly OfficeRefRow[];
    readonly registry: SlugRegistry;
    readonly priorOffices: ReadonlyMap<string, PriorOfficeMeta> | null;
    /** The run's slug transfers; step 3a adds its own. */
    readonly transfers: OfficeSlugTransfer[];
    readonly pay: PayInputs;
    readonly now: Date;
    readonly verifiedBoardSizes: StateVerifiedBoardSizes;
    readonly wholeUnitVoters?: ReadonlySet<string>;
  },
): Promise<{
  readonly output: ExpandOutput;
  readonly counts: Readonly<Record<(typeof INVENTORY_COUNTS)[number], number>>;
  readonly payCounts: Readonly<Record<string, number>>;
  readonly checks: readonly ExpandCheck[];
  readonly electedMayorUnits: ReadonlySet<string>;
  /** True when at least one inventory-created office replaced a template office with a schedule. */
  readonly hasScheduledReplacements: boolean;
  /** The inventory offices that got no slug, by identity. */
  readonly unassigned: readonly string[];
}> {
  const counts = {
    inventory_offices: 0,
    placeholder_replaced: 0,
    inventory_absent: 0,
    inventory_unit_missing: 0,
  };
  // A template whose patterns failed gives no office for the inventory to stand beside.
  if (output.checks.some((check) => check.name === TEMPLATE_PATTERN && !check.passed)) {
    return {
      output,
      counts,
      payCounts: {},
      checks: [],
      electedMayorUnits: new Set(),
      hasScheduledReplacements: false,
      unassigned: [],
    };
  }
  const meta = await readStageMeta(ctx.bucket, 's03-contests', state);
  const rows =
    meta === null
      ? null
      : await loadStageRows(
          ctx,
          's03-contests',
          state,
          S03_CONTESTS_FILES.inventory,
          InventoryRowSchema,
        );
  if (meta === null || rows === null) {
    counts.inventory_absent = 1;
    return {
      output,
      counts,
      payCounts: {},
      checks: [],
      electedMayorUnits: new Set(),
      hasScheduledReplacements: false,
      unassigned: [],
    };
  }
  const electedMayorUnits = new Set(
    rows.filter((row) => row.office_type_id === 'mayor').map((row) => row.jurisdiction_key),
  );

  const refBySlug = new Map(output.officeRefs.map((ref) => [ref.slug, ref]));
  const templateEntries = indexTemplateEntries(frame.template);
  const unitOffices = new Map<string, InventoryUnitOffice[]>();
  for (const office of output.offices) {
    const ref = refBySlug.get(office.slug);
    const fromPlaceholderEntry = office.placeholder && (ref?.template_key ?? null) !== null;
    const inheritedTerm =
      fromPlaceholderEntry && office.term_years === null
        ? templateEntryTerm(frame.template, templateEntries, ref?.template_key)
        : null;
    const list = unitOffices.get(office.jurisdiction_key) ?? [];
    list.push({
      officeTypeId: office.office_type_id,
      placeholder: office.placeholder,
      fromPlaceholderEntry,
      slug: office.slug,
      title: office.title,
      ...(ref?.identity === undefined ? {} : { identity: ref.identity }),
      districtKey: office.district_key,
      seats: office.seats,
      bodySize: office.body_size,
      templateKey: ref?.template_key ?? null,
      termYears: office.term_years ?? inheritedTerm?.value ?? null,
      termLimitTerms: office.term_limit_terms,
      termStart: ref?.term_start ?? null,
      partisan: office.partisan,
      schedule: ref?.schedule ?? null,
      trackSet: ref?.track_set ?? null,
      ...(ref?.legal_sizes === undefined ? {} : { legalSizes: ref.legal_sizes }),
      ...(office.seat_count_known === false ? { seatCountKnown: false } : {}),
      eligibility: office.eligibility,
      fieldMeta:
        inheritedTerm === null
          ? office.field_meta
          : { ...office.field_meta, term_years: inheritedTerm.meta },
    });
    unitOffices.set(office.jurisdiction_key, list);
  }
  // Every non-replaced slug steps 2 and 3 and stage 2 gave is active and reserved; a registered
  // placeholder replaced 1-for-1 on the same land can carry its slug to the replacement office.
  const allActiveRefs = [...output.officeRefs, ...frame.knownRefs];
  const assignInventorySlugs = (
    requests: readonly OfficeSlugRequest[],
    callOptions?: { readonly retiredIdentities?: ReadonlySet<string> },
  ): ReadonlyMap<string, string> => {
    const retired = callOptions?.retiredIdentities ?? new Set<string>();
    const activeIdentities = new Set<string>();
    const activeSlugs = new Set<string>();
    for (const ref of allActiveRefs) {
      if (retired.has(ref.identity)) continue;
      activeIdentities.add(ref.identity);
      activeSlugs.add(ref.slug);
    }
    const transfers = planOfficeSlugTransfers(frame.registry, requests, {
      activeIdentities,
      activeSlugs,
      retiredIdentities: retired,
      priorOffices: frame.priorOffices,
    });
    frame.transfers.push(...transfers);
    const taken = new Map(applyOfficeSlugTransfers(frame.registry, transfers));
    for (const ref of allActiveRefs) {
      if (retired.has(ref.identity)) continue;
      if (!taken.has(ref.identity)) {
        taken.set(ref.identity, ref.slug);
      }
    }
    return registrySlugAssigner(taken, { disableTransfers: true })(requests);
  };
  const units = new Map(frame.units.map((unit) => [unit.key, unit]));
  const plan = inventoryOffices({
    state,
    rows,
    units,
    unitOffices,
    checkedAt: meta.finished_at,
    wards: new Set(
      frame.districts.map((d) => d.source_key).filter((key) => key.startsWith('ward:')),
    ),
    stateDistricts: frame.districts,
    verifiedBoardSizes: frame.verifiedBoardSizes,
    electedMayorUnits,
    ...(frame.wholeUnitVoters !== undefined ? { wholeUnitVoters: frame.wholeUnitVoters } : {}),
    assignSlugs: assignInventorySlugs,
  });

  const replaced = new Set(plan.replacedPlaceholders);
  const known = new Map<string, BDistrict>();
  for (const district of [...frame.districts, ...output.districts]) {
    known.set(district.source_key, district);
  }
  const geometry = new Map<string, BGeometry>();
  for (const row of [...frame.geometry, ...output.geometry]) {
    geometry.set(row.source_key, row);
  }
  const created = await fallbackDistricts({
    plans: plan.fallbackPlans.filter((p) => !known.has(p.key)),
    districts: known,
    geometry,
    fallbackRow,
  });

  const keptPowers = output.officePowers.filter((power) => !replaced.has(power.office_key));
  const powers = inventoryPowers({
    state,
    template: frame.template,
    now: frame.now,
    units,
    unitOffices,
    refBySlug,
    rows,
    plan,
  });
  const paid = joinInventoryPay(plan.offices, plan.refs, units, frame.pay, frame.now);
  const offices = bySourceKey([
    ...output.offices.filter((office) => !replaced.has(office.slug)),
    ...paid.offices,
  ]);
  const holders = new Map<string, number>();
  for (const office of offices) {
    holders.set(office.slug, (holders.get(office.slug) ?? 0) + 1);
  }
  const duplicates = [...holders.values()].filter((n) => n > 1).length;
  counts.inventory_offices = plan.offices.length;
  counts.placeholder_replaced = replaced.size;
  counts.inventory_unit_missing = plan.unitMissing;
  return {
    output: {
      ...output,
      offices,
      officePayYears: bySourceKey([
        ...output.officePayYears.filter((row) => !replaced.has(row.office_key)),
        ...paid.payYears,
      ]),
      officePowers: powers.length === 0 ? keptPowers : bySourceKey([...keptPowers, ...powers]),
      elections: output.elections.filter((election) => !replaced.has(election.office_key)),
      conflicts: [
        ...output.conflicts.filter(
          (row) => !(row.table === 'offices' && replaced.has(row.row_key)),
        ),
        ...paid.conflicts,
      ],
      districts: bySourceKey([...output.districts, ...created.districts]),
      districtFallbacks: bySourceKey([...output.districtFallbacks, ...created.fallbacks]),
      geometry: bySourceKey([...output.geometry, ...created.geometry]),
      officeRefs: [
        ...output.officeRefs.filter((ref) => !replaced.has(ref.slug)),
        ...paid.refs,
      ].sort((a, b) => byteOrder(a.slug, b.slug)),
    },
    counts,
    payCounts: paid.counts,
    checks: [
      {
        name: INVENTORY_SLUG_CHECK,
        passed: plan.unassigned.length === 0 && duplicates === 0,
        detail: `unassigned=${String(plan.unassigned.length)} duplicate=${String(duplicates)}`,
      },
    ],
    electedMayorUnits,
    hasScheduledReplacements:
      replaced.size > 0 && paid.refs.some((ref) => ref.schedule !== null && ref.schedule !== ''),
    unassigned: plan.unassigned,
  };
}

/** The non-blocking check of step 3b's charter placeholder graduation counts. */
export const CHARTER_CHECK = 'charters';

/**
 * Hydrated charters and quote-verified body-page facts graduate matching `placeholder: true`
 * offices whose body size is stated into modeled seats, fill null uncited columns on modeled
 * offices, and attach grounded charter powers.
 */
async function applyCharters(
  ctx: RunContext,
  state: string,
  output: ExpandOutput,
  units: readonly ExpandUnit[],
): Promise<{
  readonly output: ExpandOutput;
  readonly counts: Readonly<Record<(typeof CHARTER_EXPAND_COUNTS)[number], number>>;
}> {
  const counts = {
    charter_matched: 0,
    charter_placeholder_replaced: 0,
    charter_filled: 0,
    charter_powers: 0,
    body_page_placeholder_replaced: 0,
    charter_absent: 1,
  };
  if (output.checks.some((check) => check.name === TEMPLATE_PATTERN && !check.passed)) {
    return { output, counts };
  }
  let current = output;
  const stored = await readRosterState(ctx, state, 'charters', z.array(CharterRecordSchema));
  if (stored !== null && stored.payload.length > 0) {
    const applied = applyCharterOffices({
      records: stored.payload,
      units,
      offices: current.offices,
      officeRefs: current.officeRefs,
      officePowers: current.officePowers,
    });
    current = {
      ...current,
      offices: applied.offices,
      officeRefs: applied.officeRefs,
      officePowers: applied.officePowers,
    };
    counts.charter_matched = applied.counts.charter_matched;
    counts.charter_placeholder_replaced = applied.counts.charter_placeholder_replaced;
    counts.charter_filled = applied.counts.charter_filled;
    counts.charter_powers = applied.counts.charter_powers;
    counts.charter_absent = 0;
    if (applied.skippedInvalid > 0) {
      ctx.log.warn('expand.charter_invalid_office', {
        state,
        source: 'charters',
        skippedInvalid: applied.skippedInvalid,
      });
    }
  }
  const localFacts = await loadStageRows(ctx, 's09-local', state, 'facts', FactSchema);
  if (localFacts !== null && localFacts.length > 0) {
    const bodyGraduated = applyBodyPagePlaceholders({
      facts: localFacts,
      offices: current.offices,
      officeRefs: current.officeRefs,
    });
    if (bodyGraduated.skippedInvalid > 0) {
      ctx.log.warn('expand.charter_invalid_office', {
        state,
        source: 'body_pages',
        skippedInvalid: bodyGraduated.skippedInvalid,
      });
    }
    if (bodyGraduated.replaced > 0) {
      current = {
        ...current,
        offices: bodyGraduated.offices,
        officeRefs: bodyGraduated.officeRefs,
      };
      counts.body_page_placeholder_replaced = bodyGraduated.replaced;
    }
  }
  return { output: current, counts };
}

/** The non-blocking check of the derived cycle's counts (D-942 O-A). */
export const DERIVED_CYCLE_CHECK = 'derived_cycle';
/** The derived cycle's counts, in the order the `derived_cycle` check lists them. */
export const DERIVED_CYCLE_COUNTS = [
  'derived_cycle_offices',
  'derived_elections',
  'derived_cycle_date_unknown',
  'results_absent',
] as const;

/**
 * The non-blocking check of where each office's cycle comes from (D-1016 A2), per state: offices
 * with a result cycle, a page cycle, a page cycle that agrees with the result's, a conflict, the
 * page rows left out and why, the elections a page cycle dates, and the offices whose election
 * years are still unknown. The worklist of cited election pages reads it.
 */
export const CYCLE_SOURCES_CHECK = 'cycle_sources';
export const CYCLE_SOURCES_COUNTS = [
  ...CYCLE_MERGE_COUNTS,
  ...PAGE_CYCLE_COUNTS,
  'page_cycle_elections',
  'election_years_unknown',
] as const;

/**
 * Before step 8 (D-942 O-A, D-1016 A2): each office reference's `derived_cycle`, from every result
 * of every year in the state's newest stage 7 `results` file (absent: `results_absent` 1) and from
 * the grounded rows of `data/local-cycles/<st>.yaml`, merged by mergeCycles; a disagreement adds
 * its conflicts row. expandState makes step 8's elections before step 3a and with no cycle, so when
 * any reference has one, step 8 is made again here over the references step 3a leaves and stage
 * 2's, with their cycles; `yearsUnknown` is then that run's count, else null.
 */
async function applyDerivedCycles(
  ctx: RunContext,
  state: string,
  output: ExpandOutput,
  frame: {
    readonly knownRefs: readonly OfficeRefRow[];
    readonly rules: StateRules | null;
    readonly newestRetrievedOn: string | null;
    readonly results?: readonly BResult[] | null;
    readonly ncMunicipalTerms?: ReadonlyMap<string, NcMunicipalTermEntry> | null;
    readonly mnCityTerms?: MnCityTermsIndex | null;
    readonly vaScheduleCycles?: ReadonlyMap<string, DerivedCycleRow> | null;
    readonly rebuildElections?: boolean;
    readonly recomputeSeatsUpSlugs?: ReadonlySet<string>;
  },
): Promise<{
  readonly output: ExpandOutput;
  readonly counts: Readonly<Record<(typeof DERIVED_CYCLE_COUNTS)[number], number>>;
  readonly sourceCounts: Readonly<Record<string, number>>;
  readonly contestsBySlug: ReadonlyMap<string, readonly WindowContest[]>;
  readonly yearsUnknown: number | null;
  readonly heldCycles: ReadonlyMap<string, readonly HeldCycle[]>;
}> {
  const counts = {
    derived_cycle_offices: 0,
    derived_elections: 0,
    derived_cycle_date_unknown: 0,
    results_absent: 0,
  };
  const results =
    frame.results !== undefined
      ? frame.results
      : await loadStageRows(ctx, 's07-results', state, S07_RESULTS_FILES.results, BResultSchema);
  if (results === null) {
    counts.results_absent = 1;
  }
  const allRefs = [...output.officeRefs, ...frame.knownRefs];
  const { cycles: resultCycles, held } = derivedCycles({
    refs: allRefs,
    results: results ?? [],
    rules: frame.rules,
    state,
    today: ctx.today,
  });
  const localRows = await readLocalCycles(state);
  const pages = pageCycles({
    refs: allRefs,
    rows: localRows,
    checks: localRows.length === 0 ? null : await readLocalCycleChecks(ctx, state),
  });
  let pageOrRegisterCycles: ReadonlyMap<string, DerivedCycleRow> = pages.cycles;
  if (state === 'NJ') {
    const njRegister = await readStoredNjElecCycles(ctx);
    if (njRegister !== null) {
      const registerCycles = njElecDerivedCycles({
        refs: allRefs,
        units: output.jurisdictions,
        register: njRegister,
      });
      if (registerCycles.size > 0) {
        const combined = new Map(registerCycles);
        for (const [slug, cycle] of pages.cycles) {
          combined.set(slug, cycle);
        }
        pageOrRegisterCycles = combined;
      }
    }
  } else if (
    state === 'NC' &&
    frame.ncMunicipalTerms !== null &&
    frame.ncMunicipalTerms !== undefined
  ) {
    const registerCycles = ncMunicipalDerivedCycles({
      data: frame.ncMunicipalTerms,
      refs: allRefs,
      resultCycles,
      checkedAt: ctx.now.toISOString(),
    });
    if (registerCycles.size > 0) {
      const combined = new Map(registerCycles);
      for (const [slug, cycle] of pages.cycles) {
        combined.set(slug, cycle);
      }
      pageOrRegisterCycles = combined;
    }
  } else if (state === 'MN' && frame.mnCityTerms !== null && frame.mnCityTerms !== undefined) {
    const registerCycles = mnCityMayorDerivedCycles({
      data: frame.mnCityTerms,
      refs: allRefs,
      resultCycles,
      checkedAt: ctx.now.toISOString(),
    });
    if (registerCycles.size > 0) {
      const combined = new Map(registerCycles);
      for (const [slug, cycle] of pages.cycles) {
        combined.set(slug, cycle);
      }
      pageOrRegisterCycles = combined;
    }
  } else if (
    state === 'VA' &&
    frame.vaScheduleCycles !== null &&
    frame.vaScheduleCycles !== undefined &&
    frame.vaScheduleCycles.size > 0
  ) {
    const combined = new Map(frame.vaScheduleCycles);
    for (const [slug, cycle] of pages.cycles) {
      combined.set(slug, cycle);
    }
    pageOrRegisterCycles = combined;
  }
  const merged = mergeCycles({
    refs: allRefs,
    results: resultCycles,
    pages: pageOrRegisterCycles,
    held,
    now: ctx.now,
  });
  const cycles = merged.cycles;
  // Where the results and a cited page disagree the office has no years, and no held vote either.
  const heldCycles = new Map(
    [...held].filter(
      ([slug]) => cycles.has(slug) || !resultCycles.has(slug) || !pageOrRegisterCycles.has(slug),
    ),
  );
  const sourceCounts: Record<string, number> = {
    ...merged.counts,
    ...pages.counts,
    page_cycle_elections: 0,
  };
  const withConflicts = [...output.conflicts, ...merged.conflicts];
  const pageTerms = applyPageCycleTermLengths({
    offices: output.offices,
    officeRefs: output.officeRefs,
    pages: pages.cycles,
    merged: cycles,
    checkedAt: ctx.now.toISOString(),
  });
  const withCycle = (ref: OfficeRefRow): OfficeRefRow => ({
    ...ref,
    derived_cycle: cycles.get(ref.slug) ?? ref.derived_cycle ?? null,
  });
  const officeRefs = pageTerms.officeRefs.map(withCycle);
  counts.derived_cycle_offices = cycles.size;
  if (
    cycles.size === 0 &&
    heldCycles.size === 0 &&
    pageTerms.overridden === 0 &&
    frame.rebuildElections !== true
  ) {
    return {
      output: { ...output, offices: pageTerms.offices, officeRefs, conflicts: withConflicts },
      counts,
      sourceCounts,
      contestsBySlug: new Map(),
      yearsUnknown: null,
      heldCycles,
    };
  }
  const built = buildElections({
    refs: [
      ...officeRefs.map((ref) => ({ ref, statewide: ref.jurisdiction_key === `state:${state}` })),
      ...frame.knownRefs.map((ref) => ({ ref: withCycle(ref), statewide: false })),
    ],
    rules: frame.rules,
    state,
    today: ctx.today,
    now: ctx.now,
    newestRetrievedOn: frame.newestRetrievedOn,
    heldCycles,
  });
  const offices = recomputeSeatsUpNext(
    pageTerms.offices,
    built.contestsBySlug,
    frame.recomputeSeatsUpSlugs ?? new Set<string>(),
    ctx.today,
  );
  counts.derived_elections = built.derivedElections;
  counts.derived_cycle_date_unknown = built.derivedCycleDateUnknown;
  sourceCounts['page_cycle_elections'] = built.pageCycleElections;
  return {
    output: {
      ...output,
      offices,
      officeRefs,
      elections: bySourceKey([...built.elections]),
      conflicts: withConflicts,
    },
    counts,
    sourceCounts,
    contestsBySlug: built.contestsBySlug,
    yearsUnknown: built.yearsUnknown,
    heldCycles,
  };
}

async function required<T>(state: string, input: string, rows: Promise<T | null>): Promise<T> {
  const value = await rows;
  if (value === null) {
    throw new ExpandInputMissing(state, input);
  }
  return value;
}

async function writeOutput(
  opts: Parameters<StageModule['run']>[2],
  output: ExpandOutput,
  registerPresent: boolean,
): Promise<StageResult['files']> {
  return [
    await opts.out.writeRows(S04_FILES.offices, output.offices),
    await opts.out.writeRows(S04_FILES.officePowers, output.officePowers),
    // A missing register cannot authorize a deletion of previously published history.
    ...(registerPresent
      ? [await opts.out.writeRows(S04_FILES.officePayYears, output.officePayYears)]
      : []),
    await opts.out.writeRows(S04_FILES.elections, output.elections),
    await opts.out.writeRows(S04_FILES.jurisdictions, output.jurisdictions),
    await opts.out.writeRows(S04_FILES.districts, output.districts),
    await opts.out.writeRows(S04_FILES.districtFallbacks, output.districtFallbacks),
    await opts.out.writeRows(S04_FILES.geometry, output.geometry),
    await opts.out.writeRows(S04_FILES.officeRefs, output.officeRefs),
  ];
}

/** The references with the old identity each new office took its slug from (`slug_from`). */
function withSlugTransfers(
  refs: readonly OfficeRefRow[],
  transfers: readonly OfficeSlugTransfer[],
): readonly OfficeRefRow[] {
  const from = new Map(transfers.map((t) => [t.toIdentity, t.fromIdentity]));
  return refs.map((ref) => {
    const old = from.get(ref.identity);
    return old === undefined ? ref : { ...ref, slug_from: old };
  });
}

/** Stage 4 with the rules modules `deps.rulesFor` gives. */
export function makeS04Expand(deps: S04Deps): StageModule {
  return {
    id: 's04-expand',
    milestone: 2,
    blockingChecks: [...S04_BLOCKING_CHECKS],
    states(ctx) {
      return listStageStates(ctx, 's03-templates');
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const payInputs = await payStamps(ctx.bucket, state);
      const template = await required(state, 'template output', readTemplateOutput(ctx, state));
      const meta = await required(
        state,
        'stage 1 output',
        readStageMeta(ctx.bucket, 's01-base', state),
      );
      const load = <T>(name: string, schema: z.ZodType<T>) =>
        required(state, `stage 1 ${name}`, loadStageRows(ctx, 's01-base', state, name, schema));
      const jurisdictions = await load('jurisdictions', BJurisdictionSchema);
      const districts = await load('districts', BDistrictSchema);
      const fallbacks = await load('district_fallbacks', BDistrictFallbackSchema);
      const geometryRows = await load('geometry', BGeometrySchema);

      const stateJurisdiction = jurisdictions.find((j) => j.source_key === `state:${state}`);
      const stateDistrict = districts.find(
        (d) => d.source_key.startsWith('tiger:state:') && d.jurisdiction_key === `state:${state}`,
      );
      if (stateJurisdiction === undefined || stateDistrict === undefined) {
        throw new ExpandInputMissing(state, 'state jurisdiction or district');
      }
      const listingEdition = meta.datasets[LISTING_DATASET]?.edition;
      if (listingEdition === undefined) {
        throw new ExpandInputMissing(state, 'listing edition');
      }
      const unitPid6 = new Set(
        jurisdictions
          .filter((j) => j.source_key.startsWith('census:'))
          .map((j) => j.source_key.slice('census:'.length)),
      );
      const listing = new Map<string, ParsedListingRow>();
      for await (const row of readParsedListing(ctx, listingEdition)) {
        if (unitPid6.has(row.pid6)) {
          listing.set(row.pid6, row);
        }
      }
      const { units: planned, withoutDistrict } = planUnits(
        state,
        jurisdictions,
        districts,
        fallbacks,
        listing,
      );
      const txReactivated = state === 'TX' ? await txWaterReactivatedUnits(ctx, planned) : null;
      const preWaterUnits = txReactivated?.size
        ? planned.map((u) => (txReactivated.has(u.key) ? { ...u, censusActive: true } : u))
        : planned;
      const water =
        state === 'TX' ? await texasWaterAssignments(ctx, preWaterUnits, template) : null;
      const coStatus = state === 'CO' ? await coDolaUnitStatus(ctx, preWaterUnits) : null;
      const waEnded = state === 'WA' ? await waSaoEndedUnits(ctx, preWaterUnits) : null;
      const units =
        water?.size || coStatus?.inactive.size || coStatus?.reactivated.size || waEnded?.size
          ? preWaterUnits.map((u) => {
              const match = water?.get(u.key);
              const inactive =
                coStatus?.inactive.has(u.key) === true || waEnded?.has(u.key) === true;
              const reactivated = coStatus?.reactivated.has(u.key) === true;
              if (match) return { ...u, txWater: match };
              if (inactive) return { ...u, censusActive: false };
              if (reactivated) return { ...u, censusActive: true };
              return u;
            })
          : preWaterUnits;
      const known = await readStageMeta(ctx.bucket, 's02-known', state);
      const knownRefs =
        (await loadStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ?? [];
      const [registry, priorOffices] = await Promise.all([
        loadSlugRegistry(ctx.bucket, 'offices'),
        loadPublishedOffices(ctx.bucket, state),
      ]);
      const root = repoRoot();
      const [fixtures, zones, relevanceDefaults, municipalPartisanFile] = await Promise.all([
        rulesFixtureInfo(root, state),
        loadTimezoneRegister(),
        loadRelevanceDefaults(root),
        loadMunicipalPartisan(),
      ]);
      const municipalPartisan =
        municipalPartisanFile === null
          ? undefined
          : buildMunicipalPartisanIndex(municipalPartisanFile, state);
      const blockSums =
        referencedCountySets(template.template).length === 0
          ? null
          : await blockSumsFor(ctx, state, template.template, meta, districts);
      const pay = await readPayInputs(ctx, state);
      // PIPE-precincts: a rollout state's voting districts and its counties all actual.
      const rollout = (await loadPrecinctRollout()).some((row) => row.state === state);
      const vtd = rollout
        ? precinctInputOf(
            districts,
            await loadStageRows(ctx, 's01-base', state, VTD_COUNTIES_FILE, VtdCountyRowSchema),
          )
        : null;

      const rules = deps.rulesFor(state);
      const stateFips = stateDistrict.source_key.slice('tiger:state:'.length);
      const [boundarySources, wholeUnitRows, discoveredArcGis] = await Promise.all([
        loadBoundarySources(),
        loadWholeUnitDistricts(),
        loadDiscoveredArcGisBoundaryCatalog(),
      ]);
      const websiteByJurisdiction = new Map(
        jurisdictions.map((j) => [j.source_key, j.website] as const),
      );
      const schoolDistrictGeoidRe = /^tiger:(?:unsd|elsd|scsd):(\d{7})$/u;
      const discoveredUnitContexts: DiscoveredArcGisUnitContext[] = [];
      for (const u of units) {
        if (u.kind === 'city' && u.placeGeoid !== null) {
          discoveredUnitContexts.push({
            jurisdictionKey: u.key,
            kind: 'city',
            name: u.name,
            geoid: u.placeGeoid,
            website: websiteByJurisdiction.get(u.key) ?? null,
          });
        } else if (u.kind === 'county' && u.countyGeoid !== null) {
          discoveredUnitContexts.push({
            jurisdictionKey: u.key,
            kind: 'county',
            name: u.name,
            geoid: u.countyGeoid,
            website: websiteByJurisdiction.get(u.key) ?? null,
          });
        } else if (u.kind === 'school_district') {
          const schoolGeoid = schoolDistrictGeoidRe.exec(u.ownDistrictKey)?.[1] ?? null;
          if (schoolGeoid !== null) {
            discoveredUnitContexts.push({
              jurisdictionKey: u.key,
              kind: 'school_district',
              name: u.name,
              geoid: schoolGeoid,
              website: websiteByJurisdiction.get(u.key) ?? null,
            });
          }
        }
      }
      const resolvedDiscovered = resolveDiscoveredArcGisBoundarySources({
        state,
        stateFips,
        candidates: discoveredArcGis.candidates,
        units: discoveredUnitContexts,
        existingBoundarySources: boundarySources,
        wholeUnitDistricts: wholeUnitRows,
        verifiedOn: discoveredArcGis.verifiedOn,
      });
      const allBoundarySources = [...boundarySources, ...resolvedDiscovered.entries];
      const wardOfficeTypes = new Map<string, Set<string>>();
      const unrestrictedWardUnits = new Set<string>();
      const wholeUnitVoters = new Set<string>();
      const cousubGeoidRe = /^tiger:cousub:(\d{10})$/u;
      const addAllowedTypes = (unitGeoid: string, types: readonly string[]) => {
        const set = wardOfficeTypes.get(unitGeoid) ?? new Set<string>();
        for (const t of types) set.add(t);
        wardOfficeTypes.set(unitGeoid, set);
      };
      for (const entry of allBoundarySources) {
        if (boundaryStateFips(entry) !== stateFips) continue;
        const unitGeoid = boundaryUnitGeoid(entry);
        const targetGeoids =
          unitGeoid !== null
            ? [unitGeoid]
            : entry.unit_map !== undefined
              ? Object.values(entry.unit_map)
              : entry.format === 'tiger_cousub' || entry.state_fips !== undefined
                ? units
                    .map((u) =>
                      u.kind === 'county'
                        ? u.countyGeoid
                        : u.kind === 'school_district'
                          ? (schoolDistrictGeoidRe.exec(u.ownDistrictKey)?.[1] ?? null)
                          : (u.placeGeoid ?? cousubGeoidRe.exec(u.ownDistrictKey)?.[1] ?? null),
                    )
                    .filter(
                      (g): g is string => g !== null && !(entry.exclude_geoids ?? []).includes(g),
                    )
                : [];
        if (entry.office_types !== undefined) {
          for (const geoid of targetGeoids) {
            addAllowedTypes(geoid, entry.office_types);
          }
        } else {
          for (const geoid of targetGeoids) {
            unrestrictedWardUnits.add(geoid);
          }
        }
        if (entry.voters === 'whole_unit' && entry.office_types !== undefined) {
          for (const geoid of targetGeoids) {
            for (const officeType of entry.office_types) {
              wholeUnitVoters.add(`${geoid}|${officeType}`);
            }
          }
        }
      }
      for (const geoid of unrestrictedWardUnits) {
        wardOfficeTypes.delete(geoid);
      }
      for (const row of wholeUnitRows) {
        if (row.state !== state) continue;
        if (row.unit_geoid !== undefined) {
          wholeUnitVoters.add(`${row.unit_geoid}|${row.office_type}`);
        }
        if (row.jurisdiction_key !== undefined) {
          wholeUnitVoters.add(`${row.jurisdiction_key}|${row.office_type}`);
        }
      }
      const [verifiedBoardSizesFile, verifiedTermLengths] = await Promise.all([
        (deps.loadVerifiedBoardSizes ?? loadVerifiedBoardSizes)(),
        loadVerifiedTermLengths(state),
      ]);
      const verifiedBoardSizes = verifiedBoardSizesForState(verifiedBoardSizesFile, state);
      // Steps 2 to 3a. `listed`: ballot offices whose slugs step 2 gives to no other office.
      const expandWith = async (listed: readonly string[]) => {
        const slugTransfers: OfficeSlugTransfer[] = [];
        const output = await expandState({
          template,
          units,
          rules,
          today: ctx.today,
          now: ctx.now,
          state,
          stateFips,
          stateName: stateJurisdiction.name,
          districts,
          geometry: new Map(geometryRows.map((row) => [row.source_key, row])),
          knownRefs,
          relevanceDefaults,
          newestRetrievedOn: fixtures.newestRetrievedOn,
          assignSlugs: registrySlugAssigner(registry, {
            activeIdentities: new Set([...knownRefs.map((ref) => ref.identity), ...listed]),
            activeSlugs: new Set(knownRefs.map((ref) => ref.slug)),
            priorOffices,
            transfers: slugTransfers,
          }),
          geometryFns: { fallbackRow, unionRow },
          blockSums,
          countyZone: (geoid) => zoneForCounty(zones, state, geoid),
          pay,
          vtd,
          rollout,
          ...(wardOfficeTypes.size > 0 ? { wardOfficeTypes } : {}),
          ...(wholeUnitVoters.size > 0 ? { wholeUnitVoters } : {}),
          ...(municipalPartisan !== undefined && municipalPartisan.size > 0
            ? { municipalPartisan }
            : {}),
        }).catch((error: unknown) => {
          if (error instanceof EligibilityTooLongError) {
            return error;
          }
          throw error;
        });
        if (output instanceof EligibilityTooLongError) return output;
        // Step 3a: offices from the contest inventory (D-942 O-B).
        const inventory = await applyInventory(ctx, state, output, {
          template,
          units,
          districts,
          geometry: geometryRows,
          knownRefs,
          registry,
          priorOffices,
          transfers: slugTransfers,
          pay,
          now: ctx.now,
          verifiedBoardSizes,
          ...(wholeUnitVoters.size > 0 ? { wholeUnitVoters } : {}),
        });
        return { output, inventory, slugTransfers };
      };
      let expanded = await expandWith([]);
      if (!(expanded instanceof EligibilityTooLongError)) {
        // The inventory still lists a ballot office whose slug step 2 carried to a template's office:
        // it keeps the slug, and the template's office gets one of its own.
        const carried = new Set(expanded.slugTransfers.map((transfer) => transfer.fromIdentity));
        const listed = expanded.inventory.unassigned.filter((identity) => carried.has(identity));
        if (listed.length > 0) expanded = await expandWith(listed);
      }
      if (expanded instanceof EligibilityTooLongError) {
        // A merged eligibility above 30 items fails the state, naming the office (B-offices).
        return {
          files: [],
          checks: [{ name: 'eligibility_length', passed: false, detail: expanded.message }],
          datasets: {},
        };
      }
      const { output, inventory, slugTransfers } = expanded;
      // Graduate placeholders and enrich offices from hydrated charters and body-page facts.
      const chartered = await applyCharters(ctx, state, inventory.output, units);
      // Load certified election results once to guard mayor removals and derive election cycles.
      const stateResults = await loadStageRows(
        ctx,
        's07-results',
        state,
        S07_RESULTS_FILES.results,
        BResultSchema,
      );
      const mayorUnitByOfficeKey = new Map<string, string>();
      const electedMayorUnits = new Set<string>(inventory.electedMayorUnits);
      for (const office of chartered.output.offices) {
        if (office.office_type_id !== 'mayor') continue;
        mayorUnitByOfficeKey.set(office.slug, office.jurisdiction_key);
        mayorUnitByOfficeKey.set(office.source_key, office.jurisdiction_key);
      }
      for (const ref of chartered.output.officeRefs) {
        if (ref.office_type_id !== 'mayor') continue;
        mayorUnitByOfficeKey.set(ref.slug, ref.jurisdiction_key);
      }
      const confirmedElectedOffices = new Set<string>();
      const refBySlug = new Map(chartered.output.officeRefs.map((ref) => [ref.slug, ref]));
      const noteConfirmedOfficeKey = (officeKey: string): void => {
        confirmedElectedOffices.add(officeKey);
        const ref = refBySlug.get(officeKey);
        if (ref !== undefined) {
          confirmedElectedOffices.add(`${ref.jurisdiction_key}|${ref.office_type_id}`);
          if (ref.template_key !== null) {
            confirmedElectedOffices.add(
              `${ref.jurisdiction_key}|${ref.office_type_id}|${ref.template_key}`,
            );
          }
        }
      };
      for (const result of stateResults ?? []) {
        noteConfirmedOfficeKey(result.office_key);
        const unitKey = mayorUnitByOfficeKey.get(result.office_key);
        if (unitKey !== undefined) {
          electedMayorUnits.add(unitKey);
        }
      }
      for (const election of chartered.output.elections) {
        if (
          election.election_date >= '2027-01-01' &&
          (election.kind === 'special' || election.source_key.startsWith('special:'))
        ) {
          noteConfirmedOfficeKey(election.office_key);
        }
      }
      // Apply verified board sizes and obsolete blank removals after ballot and charter overrides.
      const boardSized = applyVerifiedBoardSizes({
        data: verifiedBoardSizes,
        offices: chartered.output.offices,
        officeRefs: chartered.output.officeRefs,
        officePowers: chartered.output.officePowers,
        checkedAt: ctx.now.toISOString(),
        today: ctx.today,
        electedMayorUnits,
        confirmedElectedOffices,
        template,
        ...(wholeUnitVoters.size > 0 ? { wholeUnitVoters } : {}),
      });
      if (boardSized.skippedInvalid > 0) {
        ctx.log.warn('expand.board_size_invalid_office', {
          state,
          skippedInvalid: boardSized.skippedInvalid,
        });
      }
      let boardSizedOfficeRefs = boardSized.officeRefs;
      if (boardSized.updatedSlugs.size > 0 && rules !== null) {
        const preserved = preserveStaggeredNextVoteAfterBoardSizes({
          state,
          rules,
          today: ctx.today,
          beforeRefs: chartered.output.officeRefs,
          afterRefs: boardSizedOfficeRefs,
          updatedSlugs: boardSized.updatedSlugs,
        });
        boardSizedOfficeRefs = preserved.officeRefs;
        if (preserved.preservedSlugs.size > 0) {
          ctx.log.info('expand.board_size_preserved_staggered_next_vote', {
            state,
            preservedCount: preserved.preservedSlugs.size,
          });
        }
        const lostNextVotes = findLostNextVotesAfterBoardSizes({
          state,
          rules,
          today: ctx.today,
          beforeRefs: chartered.output.officeRefs,
          afterRefs: boardSizedOfficeRefs,
          removedSlugs: boardSized.removedSlugs,
        });
        if (lostNextVotes.length > 0) {
          const sample = lostNextVotes
            .slice(0, 20)
            .map((item) => `${item.slug}(was=${item.beforeNextVote})`)
            .join(', ');
          ctx.log.error('expand.board_size_lost_next_vote', {
            state,
            lostCount: lostNextVotes.length,
            offices: lostNextVotes.slice(0, 20).map((item) => item.slug),
          });
          return {
            files: [],
            checks: [
              {
                name: BOARD_SIZE_NEXT_VOTE_CHECK,
                passed: false,
                detail: `board-size load removed next vote date from ${String(lostNextVotes.length)} office(s): ${sample}`,
              },
            ],
            datasets: {},
          };
        }
      }
      const afterBoardSizes: ExpandOutput =
        boardSized.sized === 0 &&
        boardSized.planned === 0 &&
        boardSized.removed === 0 &&
        boardSized.arrangementWired === 0
          ? chartered.output
          : {
              ...chartered.output,
              offices: boardSized.offices,
              officeRefs: boardSizedOfficeRefs,
              officePowers: boardSized.officePowers,
              officePayYears:
                boardSized.removed === 0
                  ? chartered.output.officePayYears
                  : chartered.output.officePayYears.filter(
                      (row) => !boardSized.removedSlugs.has(row.office_key),
                    ),
              elections:
                boardSized.removed === 0
                  ? chartered.output.elections
                  : chartered.output.elections.filter(
                      (election) => !boardSized.removedSlugs.has(election.office_key),
                    ),
              conflicts:
                boardSized.removed === 0
                  ? chartered.output.conflicts
                  : chartered.output.conflicts.filter(
                      (row) =>
                        !(row.table === 'offices' && boardSized.removedSlugs.has(row.row_key)),
                    ),
            };
      const termLengths = applyVerifiedTermLengths({
        data: verifiedTermLengths,
        offices: afterBoardSizes.offices,
        officeRefs: afterBoardSizes.officeRefs,
        checkedAt: ctx.now.toISOString(),
      });
      const afterTermLengths: ExpandOutput =
        termLengths.termed === 0 && termLengths.scheduled === 0
          ? afterBoardSizes
          : {
              ...afterBoardSizes,
              offices: termLengths.offices,
              officeRefs: termLengths.officeRefs,
            };
      if (termLengths.termed > 0 || termLengths.scheduled > 0) {
        ctx.log.info('expand.term_lengths', {
          state,
          termed: termLengths.termed,
          scheduled: termLengths.scheduled,
        });
      }
      const ncMunicipalTerms =
        state === 'NC' ? ncMunicipalTermsByUnit(await loadNcMunicipalTerms()) : null;
      const afterNcTerms: ExpandOutput =
        ncMunicipalTerms === null
          ? afterTermLengths
          : (() => {
              const applied = applyNcMunicipalTerms({
                data: ncMunicipalTerms,
                offices: afterTermLengths.offices,
                officeRefs: afterTermLengths.officeRefs,
                checkedAt: ctx.now.toISOString(),
              });
              return applied.termsApplied === 0 && applied.schedulesApplied === 0
                ? afterTermLengths
                : {
                    ...afterTermLengths,
                    offices: applied.offices,
                    officeRefs: applied.officeRefs,
                  };
            })();
      const mnCityTerms = state === 'MN' ? indexMnCityTerms(loadMnCityTerms()) : null;
      let mnTermsApplied = 0;
      const afterMnTerms: ExpandOutput =
        mnCityTerms === null
          ? afterNcTerms
          : (() => {
              const applied = applyMnCityTerms({
                data: mnCityTerms,
                offices: afterNcTerms.offices,
                officeRefs: afterNcTerms.officeRefs,
                checkedAt: ctx.now.toISOString(),
              });
              mnTermsApplied = applied.termsApplied;
              return applied.termsApplied === 0 && applied.officeRefs === afterNcTerms.officeRefs
                ? afterNcTerms
                : {
                    ...afterNcTerms,
                    offices: applied.offices,
                    officeRefs: applied.officeRefs,
                  };
            })();
      const graduatedPowers = attachGraduatedPowers({
        state,
        template,
        offices: afterMnTerms.offices,
        officeRefs: afterMnTerms.officeRefs,
        officePowers: afterMnTerms.officePowers,
        relevanceDefaults,
      });
      const withGraduatedPowers: ExpandOutput =
        graduatedPowers.fromTemplate === 0 && graduatedPowers.fromDefaults === 0
          ? afterMnTerms
          : { ...afterMnTerms, officePowers: graduatedPowers.officePowers };
      const unitByKey = new Map(units.map((u) => [u.key, u] as const));
      const graduatedPay = attachGraduatedPay({
        state,
        offices: withGraduatedPowers.offices,
        units: unitByKey,
        pay,
        now: ctx.now,
      });
      const withGraduatedPay: ExpandOutput =
        graduatedPay.graduatedWithPay === 0 && graduatedPay.payYears.length === 0
          ? withGraduatedPowers
          : {
              ...withGraduatedPowers,
              offices: graduatedPay.offices.map((o) => BOfficeSchema.parse(o)),
              officePayYears:
                graduatedPay.payYears.length === 0
                  ? withGraduatedPowers.officePayYears
                  : bySourceKey([
                      ...withGraduatedPowers.officePayYears.filter(
                        (row) =>
                          !graduatedPay.payYears.some((p) => p.source_key === row.source_key),
                      ),
                      ...graduatedPay.payYears,
                    ]),
              conflicts:
                graduatedPay.conflicts.length === 0
                  ? withGraduatedPowers.conflicts
                  : [...withGraduatedPowers.conflicts, ...graduatedPay.conflicts],
            };
      const vaStoredDirs =
        state === 'VA'
          ? await readRosterState(ctx, 'VA', 'directories', StoredDirectoriesSchema).catch(
              () => null,
            )
          : null;
      const vaScheduleApplied =
        vaStoredDirs === null
          ? null
          : applyVaSchedulePlans({
              rows: vaStoredDirs.payload.rows,
              units: withGraduatedPay.jurisdictions,
              offices: withGraduatedPay.offices,
              officeRefs: withGraduatedPay.officeRefs,
              checkedAt: ctx.now.toISOString(),
            });
      const afterVaSchedules: ExpandOutput =
        vaScheduleApplied === null ||
        (vaScheduleApplied.staggered === 0 && vaScheduleApplied.cycled === 0)
          ? withGraduatedPay
          : {
              ...withGraduatedPay,
              offices: vaScheduleApplied.offices,
              officeRefs: vaScheduleApplied.officeRefs,
            };
      const recomputeSeatsUpSlugs = new Set<string>(boardSized.updatedSlugs);
      if (vaScheduleApplied !== null) {
        for (const slug of vaScheduleApplied.updatedSlugs) {
          recomputeSeatsUpSlugs.add(slug);
        }
      }
      // Before step 8: the result-derived cycles (D-942 O-A) and verified board seat plans.
      const derived = await applyDerivedCycles(ctx, state, afterVaSchedules, {
        knownRefs,
        rules,
        newestRetrievedOn: fixtures.newestRetrievedOn,
        results: stateResults,
        ncMunicipalTerms,
        mnCityTerms,
        vaScheduleCycles: vaScheduleApplied?.derivedCycles ?? null,
        rebuildElections:
          termLengths.termed > 0 ||
          termLengths.scheduled > 0 ||
          mnTermsApplied > 0 ||
          inventory.hasScheduledReplacements ||
          recomputeSeatsUpSlugs.size > 0,
        recomputeSeatsUpSlugs,
      });
      const specialEntries = mergeLaSpecialEntries(await loadSpecialElections(), state);
      const specials = buildSpecialElections({
        state,
        entries: specialEntries,
        refs: [...derived.output.officeRefs, ...knownRefs],
        offices: derived.output.offices,
        units: [
          {
            key: stateJurisdiction.source_key,
            name: stateJurisdiction.name,
            kind: stateJurisdiction.kind,
          },
          ...units.map((u) => ({ key: u.key, name: u.name, kind: u.kind })),
        ],
        existingElections: derived.output.elections,
      });
      const mergedElections =
        specials.elections.length === 0
          ? derived.output.elections
          : bySourceKey([...derived.output.elections, ...specials.elections]);
      const officesWithSeatsUp = applySeatsUpNext({
        offices: derived.output.offices,
        contestsBySlug: derived.contestsBySlug,
        specialContestsBySlug: specials.contestsBySlug,
        today: ctx.today,
      });
      if (specials.matched > 0 || specials.unmatched > 0) {
        ctx.log.info('expand.special_elections', {
          state,
          matched: specials.matched,
          unmatched: specials.unmatched,
          unmatchedIds: specials.unmatchedIds,
          added: specials.elections.length,
          attachedToExisting: specials.attachedToExisting,
          skippedDuplicate: specials.skippedDuplicate,
        });
      }
      const receipts: ExtendedCheck[] = [];
      const input: { sha256?: string } = {};
      const checks = await readRuleChecks(ctx, state, {
        elections: mergedElections,
        receipts,
        input,
      });
      const finalOfficeRefs = withSlugTransfers(derived.output.officeRefs, slugTransfers);
      const officesWithNoDate = withNoDateReasons(officesWithSeatsUp, {
        state,
        rules,
        refs: derived.output.officeRefs,
        elections: mergedElections,
        heldCycles: derived.heldCycles,
        today: ctx.today,
        now: ctx.now,
        newestRetrievedOn: fixtures.newestRetrievedOn,
      });
      const undatedOffices = officesWithNoDate.filter(
        (office) => !office.placeholder && office.no_date != null,
      );
      if (undatedOffices.length > 0) {
        const missingDateAudit = resolveMissingElectionDatesBatch(
          undatedOffices.map((office) => ({
            office_key: office.source_key,
            state,
            jurisdiction_key: office.jurisdiction_key,
            seats: office.seats,
            as_of: ctx.today,
            existing_no_date: office.no_date ?? null,
            prior_contests: [],
            term_rule: null,
            charter_rule: null,
            stagger_config: null,
          })),
        );
        ctx.log.info('expand.missing_election_dates', {
          state,
          total: missingDateAudit.total,
          dates_resolved: missingDateAudit.dates_resolved,
          absences_explained: missingDateAudit.absences_explained,
          clerk_calendar_checks: missingDateAudit.routed_to_clerk_calendar_check,
        });
      }
      const partisanFile = await (deps.loadPartisanByLaw ?? loadPartisanByLaw)();
      const templateKeysBySlug = new Map<string, string>();
      for (const ref of finalOfficeRefs) {
        if (ref.template_key !== null) templateKeysBySlug.set(ref.slug, ref.template_key);
      }
      const partisanApplied = applyPartisanByLawToOffices({
        offices: officesWithNoDate,
        jurisdictions: derived.output.jurisdictions,
        templateKeysBySlug,
        state,
        today: ctx.today,
        checkedAt: ctx.now.toISOString(),
        file: partisanFile,
      });
      if (partisanApplied.filled > 0 || partisanApplied.overridden > 0) {
        ctx.log.info('expand.partisan_by_law', {
          state,
          filled: partisanApplied.filled,
          overridden: partisanApplied.overridden,
        });
      }
      const final = {
        ...derived.output,
        offices: partisanApplied.offices,
        officeRefs: finalOfficeRefs,
        elections: mergedElections.map((e) => electionCheck(state, e, checks)),
      };
      const conflicts = acceptedConflicts(final.conflicts);
      const counts: Record<string, number> = {
        ...output.counts,
        unit_without_district: withoutDistrict,
        [CONFLICT_ROWS_REFUSED]: conflicts.refused,
        offices: final.offices.length,
        elections: final.elections.length,
        ...inventory.counts,
        ...chartered.counts,
        ...derived.counts,
      };
      for (const [name, value] of Object.entries(inventory.payCounts)) {
        counts[name] = (counts[name] ?? 0) + value;
      }
      if (derived.yearsUnknown !== null) {
        counts['election_years_unknown'] = derived.yearsUnknown;
      }
      ctx.log.info('expand.inventory', { state, ...inventory.counts });
      ctx.log.info('expand.charters', { state, ...chartered.counts });
      ctx.log.info('expand.derived_cycle', { state, ...derived.counts });
      const districtQualityByKey = new Map<string, BDistrict['geometry_quality']>(
        [...districts, ...final.districts].map((d) => [d.source_key, d.geometry_quality]),
      );
      const districtLineCoverage = computeDistrictLineCoverage({
        state,
        offices: final.offices,
        officeRefs: final.officeRefs,
        districtQualityByKey,
        ...(wholeUnitVoters.size > 0 ? { wholeUnitVoters } : {}),
      });
      ctx.log.info('expand.district_line_coverage', {
        state,
        totalSeats: districtLineCoverage.totalSeats,
        seatsWithLine: districtLineCoverage.seatsWithLine,
        provenAtLarge: districtLineCoverage.provenAtLarge,
        byDistrictWithoutLine: districtLineCoverage.byDistrictWithoutLine,
        arrangementUnknown: districtLineCoverage.arrangementUnknown,
        boundarySearchBoards: districtLineCoverage.boundarySearchBoards.length,
      });
      const sourceCounts: Record<string, number> = {
        ...derived.sourceCounts,
        election_years_unknown: counts['election_years_unknown'] ?? 0,
      };
      ctx.log.info('expand.cycle_sources', { state, ...sourceCounts });
      const files = [...(await writeOutput(opts, final, pay.registerPresent))];
      const payChecks = payReceipts(state, ctx.now, final.offices, payInputs, template, pay);
      if (payChecks.length) files.push(await opts.out.writeRows(PAY_EVIDENCE_FILE, payChecks));
      const calendar = calendarReceipts({
        state,
        checks,
        day: ctx.today,
        now: ctx.now,
        ...input,
        refs: [...final.officeRefs, ...knownRefs],
        elections: final.elections,
      });
      if (calendar.length) files.push(await opts.out.writeRows(CALENDAR_EVIDENCE_FILE, calendar));
      if (receipts.length) files.push(await opts.out.writeRows(EXTENDED_CHECKS_FILE, receipts));
      const blocked = [...output.checks, ...inventory.checks].some(
        (check) =>
          !check.passed &&
          S04_BLOCKING_CHECKS.some(
            (name) => check.name === name || check.name.startsWith(`${name}:`),
          ),
      );
      // The state's disagreements replace the last run's (pipeline/lib/conflicts.ts); with none
      // and no earlier file there is nothing to replace, so nothing is written.
      if (
        !blocked &&
        (conflicts.rows.length > 0 ||
          (await ctx.bucket.head(bucketKeys.conflictsReport('s04-expand', state))) !== null)
      ) {
        await writeConflicts(ctx, 's04-expand', state, conflicts.rows);
      }
      // Counts only (D-116).
      ctx.log.info('s04_expand.pay', {
        state,
        ...Object.fromEntries(PAY_COUNTS.map((name) => [name, counts[name] ?? 0])),
        conflictRows: conflicts.rows.length,
        conflictRowsRefused: conflicts.refused,
      });
      const pl = meta.datasets[PL_DATASET];
      return {
        files,
        checks: [
          ...output.checks.map((check) => {
            if (check.name === 'expand') return expandCheck(counts);
            if (check.name === PAY_CHECK) return payCheck(counts, [CONFLICT_ROWS_REFUSED]);
            return check;
          }),
          ...inventory.checks,
          calendarInput(known, 's04-expand'),
          rosterInput('s04-expand', final.officeRefs, final.offices),
          {
            name: INVENTORY_CHECK,
            passed: true,
            detail: INVENTORY_COUNTS.map((name) => `${name}=${String(counts[name] ?? 0)}`).join(
              ' ',
            ),
          },
          {
            name: CHARTER_CHECK,
            passed: true,
            detail: CHARTER_EXPAND_COUNTS.map(
              (name) => `${name}=${String(counts[name] ?? 0)}`,
            ).join(' '),
          },
          {
            name: DERIVED_CYCLE_CHECK,
            passed: true,
            detail: DERIVED_CYCLE_COUNTS.map((name) => `${name}=${String(counts[name] ?? 0)}`).join(
              ' ',
            ),
          },
          {
            name: CYCLE_SOURCES_CHECK,
            passed: true,
            detail: CYCLE_SOURCES_COUNTS.map(
              (name) => `${name}=${String(sourceCounts[name] ?? 0)}`,
            ).join(' '),
          },
          {
            name: 'special_elections',
            passed: specials.unmatched === 0,
            detail: [
              `matched=${String(specials.matched)}`,
              `unmatched=${String(specials.unmatched)}`,
              `added=${String(specials.elections.length)}`,
              `attached=${String(specials.attachedToExisting)}`,
              ...(specials.unmatchedIds.length > 0
                ? [`unmatched_ids=${specials.unmatchedIds.slice(0, 10).join(',')}`]
                : []),
            ].join(' '),
          },
        ],
        datasets: blockSums !== null && pl !== undefined ? { [PL_DATASET]: pl } : {},
      };
    },
  };
}

/** Stage 4 with the registered rules modules. */
export const s04Expand: StageModule = makeS04Expand({ rulesFor });
