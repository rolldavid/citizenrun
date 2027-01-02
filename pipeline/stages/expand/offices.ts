// The offices of one template entry or one unit (PIPE-expand steps 2 and 3): seats by arrangement,
// titles, cited facts with their proof, pay, powers, the placeholder office of a `placeholder: true`
// entry, and the placeholder of a unit the template cannot place (D-321), decided per unit.
import { kebab } from '@citizenrun/shared';
import type { BDistrict, BOffice, BOfficePower, FieldMetaRow } from '@citizenrun/shared';
import type { StateRules } from '@citizenrun/rules';
import { mnNovemberTownOfficeSchedule } from '@citizenrun/rules/states/mn/november-towns';
import { nyTownOfficeOverride } from '@citizenrun/rules/states/ny/town-laws';
import { VT_SALARIES } from '@citizenrun/rules/states/vt/salary';
import {
  ARIZONA_JP_STATUTE,
  ARIZONA_PAY,
  arizonaJpTemplateRange,
  arizonaSalary,
} from '../../pay/arizona-salary.ts';
import { MS_JUDICIAL, mississippiSalary } from '../../pay/mississippi-salary.ts';
import { OHIO_EXECUTIVE_STATUTE, ohioExecutiveSalary } from '../../pay/ohio-statutory.ts';
import { isWestVirginiaCourt, westVirginiaSalary } from '../../pay/west-virginia-salary.ts';
import { vermontExecutive } from '../../pay/vermont-salary.ts';
import type { Evidence } from '../../lib/confidence.ts';
import type { ConflictRow } from '../../lib/conflicts.ts';
import { isIowaAppointedTownship } from '../../lib/ia-appointed-townships.ts';
import type { MunicipalPartisanEntry } from '../../lib/municipal-partisan.ts';
import { texasBoards } from '../../sources/tx-school-boards.ts';
import { officeIdentity } from '../../lib/slug.ts';
import { countyPayOn } from '../../pay/county-period.ts';
import {
  HI_EXECUTIVES,
  MD_CALVERT_BOARD,
  payForRules,
  payInForce,
} from '../../pay/appropriations.ts';
import { citedConfidence, citedEvidence, citedMeta } from '../../templates/output.ts';
import type { CitedMetaNode, TemplateOutput } from '../../templates/output.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { deduplicatePlaceKind, fillLabel, fillTitle } from '../../templates/title.ts';
import { computedEvidence } from '../shared/evidence.ts';
import { toRulesOfficeRef } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { RelevanceDefaults } from '../shared/reference.ts';
import { entryEligibility } from './eligibility.ts';
import { matchUnit, patternMatches, texasWaterBlock } from './match.ts';
import { ohioCouncilChoices, ohioCouncilIdentityKey } from './ohio-councils.ts';
import { NO_PAY_INPUTS, officePay, resolvePaySetByFallback } from './pay.ts';
import type { OfficePayYear, PayInputs, StatedPay } from './pay.ts';
import {
  ELECTION_BOARD_OFFICE_TYPE,
  precinctTitle,
  unitPrecinctTargets,
  vtdName20,
} from './precincts.ts';
import type { ExpandUnit, ExpandUnitKind } from './units.ts';

/** An office row before its slug is assigned. */
export type DraftOfficeRow = Omit<BOffice, 'source_key' | 'slug' | 'seats_up_next'>;
export type DraftPowerRow = Omit<BOfficePower, 'source_key' | 'office_key'>;
export type DraftRef = Omit<OfficeRefRow, 'slug'>;

export type DraftOffice = {
  readonly identity: string;
  /** The jurisdiction name the slug base is built from. */
  readonly jurisdictionName: string;
  readonly office: DraftOfficeRow;
  readonly powers: readonly DraftPowerRow[];
  readonly ref: DraftRef;
  /** `contests`: seats up next from the next electing contest; `none`: always null. */
  readonly seatsUpNext: 'contests' | 'none';
  /** An office of the template's statewide block (the turnout rule's `statewide`). */
  readonly statewide: boolean;
  /** The pay join's disagreements, keyed by the office's identity until its slug is known. */
  readonly payConflicts?: readonly ConflictRow[];
  readonly payYears?: readonly OfficePayYear[];
  /** The pay join's counters of this office (PAY_COUNTS). */
  readonly payCounts?: Readonly<Record<string, number>>;
  /** Precinct ramp form marker (`precinct` or `county`), when the entry expands per precinct. */
  readonly ramp?: 'precinct' | 'county';
};

/** A `parent_fallback:<jurisdiction key>:<kebab label>` district a by-district office stands on. */
export type FallbackPlan = {
  readonly key: string;
  readonly jurisdictionKey: string;
  readonly name: string;
  readonly ownDistrictKey: string;
  readonly viaKeys: readonly string[];
  /** True when residency-district seats are elected by the whole unit, so the unit shape is exact. */
  readonly wholeUnitVoters?: boolean;
};

/** Where an entry's offices are made. */
export type EntryTarget = {
  readonly censusActive?: boolean | null;
  readonly jurisdictionKey: string;
  readonly jurisdictionName: string;
  readonly jurisdictionKind: OfficeRefRow['jurisdiction_kind'];
  readonly ownDistrictKey: string;
  readonly exactViaKeys: readonly string[];
  readonly placeGeoid: string | null;
  readonly countyGeoid: string | null;
  readonly population: number | null;
  /** FUNCTION_NAME of a special district, for the statute pay file's `applies_to`; absent: none. */
  readonly specialDistrictFunction?: string | null;
  /**
   * A party committee's party and how its members are chosen, with that value's proof; an entry's own
   * `selection` stands in its place.
   */
  readonly party: {
    readonly key: string;
    readonly selection: NonNullable<OfficeRefRow['party_selection']>;
    readonly meta: FieldMetaRow;
  } | null;
  readonly statewide: boolean;
};

export type OfficeContext = {
  readonly out: TemplateOutput;
  readonly rules: StateRules | null;
  readonly state: string;
  readonly today: string;
  readonly now: Date;
  readonly relevanceDefaults: RelevanceDefaults;
  readonly newestRetrievedOn: string | null;
  /** Stage 1's district keys, for the ward lookup. */
  readonly districtKeys: ReadonlySet<string>;
  /** Optional allowed office types per ward unit GEOID (absent unit allows any office type). */
  readonly wardOfficeTypes?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Optional `${unitGeoid}|${officeType}` or `${jurisdictionKey}|${officeType}` pairs elected by the whole unit. */
  readonly wholeUnitVoters?: ReadonlySet<string>;
  /** The population of each county union district this stage makes. */
  readonly unionPopulations: ReadonlyMap<string, number | null>;
  /** The state's `s03-pay` rows (PIPE-pay); absent: none. */
  readonly pay?: PayInputs;
  /** Optional verified per-place municipal ballot partisan entries for this state, keyed by unit_key. */
  readonly municipalPartisan?: ReadonlyMap<string, MunicipalPartisanEntry>;
  /**
   * Precinct districts (`precinct:<ST>:<COUNTY>:` or `tiger:vtd:`) for expanding `per_precinct`
   * government-type election-board entries; absent: none.
   */
  readonly unitPrecincts?: readonly BDistrict[];
};

export type EntryOffices = {
  readonly drafts: readonly DraftOffice[];
  readonly fallbacks: readonly FallbackPlan[];
  /** By-district offices of a staggered entry, whose groups the template cannot give. */
  readonly staggerUnmapped: number;
};

const PLACEHOLDER_TYPE: Readonly<Record<ExpandUnitKind, string>> = {
  county: 'county-commission',
  city: 'city-council',
  township: 'township-board',
  school_district: 'school-board',
  special_district: 'special-district-other',
};

const STATE_GEOID = /^tiger:state:(\d{2})$/u;
const COUSUB_GEOID = /^tiger:cousub:(\d{10})$/u;
const SCHOOL_DISTRICT_GEOID = /^tiger:(?:unsd|elsd|scsd):(\d{7})$/u;
const CONGRESSIONAL_DISTRICT_LABEL = /^congressional-district-(\d+)(?:-(?:position|seat)-\d+)?$/u;
const UNION_SEAT_POSITION_LABEL = /(?:^|[\s,-])(?:position|department|seat|place)\s+[a-z0-9]+$/iu;

export function targetWardUnitGeoid(target: {
  readonly jurisdictionKind: EntryTarget['jurisdictionKind'];
  readonly countyGeoid: string | null;
  readonly placeGeoid: string | null;
  readonly ownDistrictKey: string;
}): string | null {
  if (target.jurisdictionKind === 'state') {
    return STATE_GEOID.exec(target.ownDistrictKey)?.[1] ?? null;
  }
  if (target.jurisdictionKind === 'county') {
    return target.countyGeoid;
  }
  if (target.jurisdictionKind === 'school_district') {
    return SCHOOL_DISTRICT_GEOID.exec(target.ownDistrictKey)?.[1] ?? null;
  }
  if (target.placeGeoid !== null) {
    return target.placeGeoid;
  }
  return COUSUB_GEOID.exec(target.ownDistrictKey)?.[1] ?? null;
}

/**
 * Resolves a ward district key for `(wardUnit, officeTypeId, labelKey)` against `districtKeys`,
 * preferring an office-kind-qualified key `ward:<unit>:<officeType>:<label>` when present and
 * falling back to `ward:<unit>:<label>`.
 */
export function resolveWardDistrictKey(
  districtKeys: ReadonlySet<string>,
  wardUnit: string | null,
  officeTypeId: string,
  labelKey: string,
): string | null {
  if (wardUnit === null) return null;
  const typed = `ward:${wardUnit}:${officeTypeId}:${labelKey}`;
  if (districtKeys.has(typed)) return typed;
  const plain = `ward:${wardUnit}:${labelKey}`;
  return districtKeys.has(plain) ? plain : null;
}

/** The office columns no source of this stage fills. */
const EMPTY_COLUMNS = {
  vacant_seats_up_next: null,
  electorate: null,
  pay_change_note: null,
  pay_max_cents: null,
  pay_max_period: null,
  pay_max_annual_cents: null,
  hours_per_week: null,
  full_time: null,
  meeting_times: null,
  fits_day_job: null,
  filing_fee_cents: null,
  signatures_required: null,
  where_to_file: null,
  eligibility: null,
} as const;

/** True when the entry's `applies_to` holds for a unit of this name, population, and place key. */
export function appliesTo(
  entry: OfficeEntry,
  path: string,
  name: string,
  population: number | null,
  unitKey?: string | null,
  geoids?: readonly (string | null | undefined)[],
  asOf?: string,
): boolean {
  if (
    entry.effective_from !== undefined &&
    asOf !== undefined &&
    asOf < entry.effective_from.value
  ) {
    return false;
  }
  const narrow = entry.applies_to;
  if (narrow === null) {
    return true;
  }
  const unitIds = new Set<string>();
  if (unitKey !== undefined && unitKey !== null && unitKey !== '') {
    unitIds.add(unitKey);
  }
  if (geoids !== undefined) {
    for (const id of geoids) {
      if (id !== undefined && id !== null && id !== '') {
        unitIds.add(id);
      }
    }
  }
  if (narrow.unit_keys !== undefined) {
    if (unitIds.size === 0 || !narrow.unit_keys.some((key) => unitIds.has(key))) {
      return false;
    }
  }
  if (narrow.exclude_unit_keys !== undefined) {
    if (narrow.exclude_unit_keys.some((key) => unitIds.has(key))) {
      return false;
    }
  }
  if (narrow.exclude_unit_keys_from !== undefined && asOf !== undefined) {
    if (
      narrow.exclude_unit_keys_from.some(
        ({ unit_key, from }) => unitIds.has(unit_key) && asOf >= from,
      )
    ) {
      return false;
    }
  }
  if (
    narrow.name_pattern !== null &&
    !patternMatches(narrow.name_pattern, name, `${path}.applies_to.name_pattern`)
  ) {
    return false;
  }
  if (narrow.population_min !== null || narrow.population_max !== null) {
    if (population === null) {
      return false;
    }
    if (narrow.population_min !== null && population < narrow.population_min) {
      return false;
    }
    if (narrow.population_max !== null && population > narrow.population_max) {
      return false;
    }
  }
  return true;
}

/** The entry's own pay as evidence (statute when grounded), its value as stated; null for none. */
function entryPayEvidence(
  ctx: OfficeContext,
  entry: OfficeEntry,
  path: string,
): Evidence | 'county_pay' | null {
  const next = entry.next_pay;
  const useNext = next !== undefined && payInForce(next.source_url, ctx.today);
  const pay = useNext ? next : entry.pay;
  if (pay === null || 'local' in pay) {
    return null;
  }
  if ('rule' in pay) {
    return 'county_pay';
  }
  if (!payInForce(pay.source_url, ctx.today, undefined, { allowCarryForward: true })) return null;
  const stated: StatedPay = { kind: pay.kind, amount_cents: pay.amount_cents, period: pay.period };
  const payPath = path + (useNext ? '.next_pay' : '.pay');
  if (
    (next !== undefined ||
      pay.source_url === HI_EXECUTIVES ||
      pay.source_url === MD_CALVERT_BOARD) &&
    ctx.out.grounded[payPath]?.grounded !== true
  )
    return null;
  // Older template snapshots assign the second amount from the same quote.
  if (
    pay.source_url === MD_CALVERT_BOARD &&
    (ctx.state !== 'MD' ||
      entry.key !== 'calvert-board-of-education' ||
      entry.office_type !== 'school-board' ||
      pay.kind !== 'salary' ||
      pay.period !== 'year' ||
      pay.amount_cents !== 550_000)
  )
    return null;
  if (isWestVirginiaCourt(pay.source_url)) {
    const rate = westVirginiaSalary(
      pay.source_url,
      pay.quote,
      ctx.today,
      entry.office_type,
      entry.key,
    );
    if (
      ctx.state !== 'WV' ||
      pay.kind !== 'salary' ||
      pay.period !== 'year' ||
      !rate ||
      rate.base !== pay.amount_cents ||
      (rate.effective !== null && ctx.out.grounded[payPath]?.grounded !== true)
    )
      return null;
    const citation = rate.effective ? pay.citation + ', effective ' + rate.effective : pay.citation;
    return citedEvidence(
      ctx.out,
      payPath,
      { ...pay, citation },
      { ...stated, amount_cents: rate.amount },
    );
  }
  if (pay.source_url === MS_JUDICIAL) {
    const base = mississippiSalary(pay.quote, '2026-07-01', entry.office_type);
    const rate = mississippiSalary(pay.quote, ctx.today, entry.office_type, entry.key);
    if (
      ctx.state !== 'MS' ||
      pay.kind !== 'salary' ||
      pay.period !== 'year' ||
      base?.min_cents !== pay.amount_cents ||
      !rate ||
      (ctx.today >= '2027-01-01' && ctx.out.grounded[payPath]?.grounded !== true)
    )
      return null;
    const citation =
      pay.citation +
      (entry.office_type === 'state-appellate-judge' ? ', associate rate' : '') +
      ', ' +
      ctx.today.slice(0, 4);
    return citedEvidence(
      ctx.out,
      payPath,
      { ...pay, citation },
      { ...stated, amount_cents: rate.min_cents },
    );
  }
  if (pay.source_url === VT_SALARIES) {
    if (ctx.state !== 'VT' || pay.kind !== 'salary' || pay.period !== 'year') return null;
    const rate = vermontExecutive(
      pay,
      ctx.today,
      entry.office_type,
      entry.key,
      ctx.out.grounded[payPath]?.grounded === true,
    );
    if (!rate) return null;
    return citedEvidence(
      ctx.out,
      payPath,
      { ...pay, citation: rate.citation },
      { ...stated, amount_cents: rate.amount },
    );
  }
  if (pay.source_url === OHIO_EXECUTIVE_STATUTE) {
    const rate = ohioExecutiveSalary(pay.quote, ctx.today, entry.office_type, entry.key);
    if (
      ctx.state !== 'OH' ||
      pay.kind !== 'salary' ||
      pay.period !== 'year' ||
      rate === null ||
      rate.base2026 !== pay.amount_cents ||
      (ctx.today >= '2027-01-01' && ctx.out.grounded[payPath]?.grounded !== true)
    ) {
      return null;
    }
    return citedEvidence(
      ctx.out,
      payPath,
      { ...pay, citation: rate.citation },
      { ...stated, amount_cents: rate.amount },
    );
  }
  if (pay.source_url === ARIZONA_PAY) {
    const fromColumn = (day: string) => arizonaSalary(pay.quote, day, entry.office_type);
    const current = fromColumn(ctx.today);
    if (
      ctx.state !== 'AZ' ||
      pay.kind !== 'salary' ||
      pay.period !== 'year' ||
      fromColumn('2026-01-01') !== pay.amount_cents ||
      current === null ||
      (ctx.today >= '2027-01-01' &&
        current !== pay.amount_cents &&
        ctx.out.grounded[payPath]?.grounded !== true)
    )
      return null;
    const citation = pay.citation + ', January 1, ' + String(ctx.now.getUTCFullYear()) + ' column';
    return citedEvidence(
      ctx.out,
      payPath,
      { ...pay, citation },
      { ...stated, amount_cents: current },
    );
  }
  return citedEvidence(ctx.out, payPath, pay, stated);
}

/** Statutory county pay from the rules (D-317) as computed evidence; null when there is none. */
function countyPayEvidence(
  ctx: OfficeContext,
  template: StateTemplate,
  ref: DraftRef,
): { readonly pay: Evidence; readonly max: Evidence | null } | null {
  if (
    ctx.rules === null ||
    (template.county_pay !== 'statute' && template.county_pay !== 'mixed')
  ) {
    return null;
  }
  // The slug is not part of the rules' office reference.
  const office = toRulesOfficeRef({ ...ref, slug: '' }, ctx.state);
  const computed = countyPayOn(ctx.rules, office, ctx.today);
  if (computed === null) {
    return null;
  }
  const stated: StatedPay = {
    kind: 'salary',
    amount_cents: computed.value.amountCents,
    period: computed.value.period,
  };
  const pay = computedEvidence(stated, computed.citation, ctx.newestRetrievedOn, ctx.now);
  const max =
    computed.value.maxAmountCents === undefined
      ? null
      : computedEvidence(
          {
            amount_cents: computed.value.maxAmountCents,
            period: computed.value.period,
            annual_cap_cents:
              computed.value.period === 'month'
                ? computed.value.maxAmountCents * 12
                : computed.value.maxAmountCents,
          },
          computed.citation,
          ctx.newestRetrievedOn,
          ctx.now,
        );
  return { pay, max };
}

// The Census functions include forms that can have a different governing body.
// Keep every office in the catalogue. Apply these two boards' cited duties only
// to unambiguous district titles with a grounded statute for the specific power.
function districtPowerScope(
  state: string,
  entry: OfficeEntry,
  target: EntryTarget,
): boolean | null {
  const name = target.jurisdictionName;
  if (state === 'KS' && entry.key === 'cemetery-district-directors') {
    // A city and its townships can instead use trustees under K.S.A. 17-1344.
    return (
      target.jurisdictionKind === 'special_district' &&
      entry.office_type === 'special-district-other' &&
      target.specialDistrictFunction === '02 - CEMETERIES' &&
      /\bcemetery district\b/i.test(name) &&
      !/\b(?:city|township|association|joint|union|consolidated)\b/i.test(name)
    );
  }
  if (state === 'OR' && entry.key === 'rural-fire-protection-district-directors') {
    return (
      target.jurisdictionKind === 'special_district' &&
      entry.office_type === 'fire-district-board' &&
      target.specialDistrictFunction === '24 - LOCAL FIRE PROTECTION' &&
      /\bfire(?: protection)? district\b/i.test(name) &&
      !/\bauthority\b/i.test(name)
    );
  }
  return null;
}

function powerRows(
  ctx: OfficeContext,
  entry: OfficeEntry,
  path: string,
  target: EntryTarget,
): DraftPowerRow[] {
  const seen = new Set<string>();
  const rows: DraftPowerRow[] = [];
  const district = districtPowerScope(ctx.state, entry, target);
  if (district === false) return [];
  const unquoted = entry.unquoted_powers ?? [];
  if (entry.powers.length > 0 || unquoted.length > 0) {
    entry.powers.forEach((power, j) => {
      if (seen.has(power.power)) {
        return;
      }
      seen.add(power.power);
      const at = `${path}.powers.${String(j)}`;
      if (district === true) {
        const mark = ctx.out.grounded[at];
        if (!mark?.grounded || mark.reason !== 'grounded' || !mark.checked_at || !mark.text_sha256)
          return;
      }
      rows.push({
        power_id: power.power,
        relevance: power.relevance,
        quote: power.quote,
        source_url: power.source_url,
        confidence: citedConfidence(ctx.out, at),
        checked_at: ctx.out.grounded[at]?.checked_at ?? null,
      });
    });
    for (const power of unquoted) {
      if (seen.has(power.power)) {
        continue;
      }
      seen.add(power.power);
      rows.push({
        power_id: power.power,
        relevance: power.relevance,
        quote: null,
        source_url: null,
        confidence: 'low',
        checked_at: null,
      });
    }
    return rows;
  }
  // The national defaults, at low with no proof (D-319).
  for (const [power, relevance] of ctx.relevanceDefaults.get(entry.office_type) ?? []) {
    rows.push({
      power_id: power,
      relevance,
      quote: null,
      source_url: null,
      confidence: 'low',
      checked_at: null,
    });
  }
  return rows;
}

function resolvePartisan(
  ctx: OfficeContext,
  entry: OfficeEntry,
  path: string,
  jurisdictionKey: string,
  jurisdictionKind: OfficeRefRow['jurisdiction_kind'],
): { readonly value: boolean | null; readonly meta: FieldMetaRow | null } {
  const allowLocalOverride =
    (jurisdictionKind === 'city' || jurisdictionKind === 'township') &&
    (entry.partisan === null || entry.partisan.default === true);
  if (allowLocalOverride) {
    const local = ctx.municipalPartisan?.get(jurisdictionKey);
    if (local !== undefined) {
      return {
        value: local.partisan,
        meta: {
          source_url: local.source_url,
          quote: local.quote,
          rule_citation: local.citation,
          confidence: local.confidence,
          checked_at: ctx.now.toISOString(),
        },
      };
    }
  }
  if (entry.partisan === null) {
    return { value: null, meta: null };
  }
  return {
    value: entry.partisan.value,
    meta: citedMeta(ctx.out, `${path}.partisan`, entry.partisan),
  };
}

function isGrounded(ctx: OfficeContext, path: string): boolean {
  return citedConfidence(ctx.out, path) === 'medium';
}

/**
 * The offices one entry gives a target: one at-large office, one office per district label, or
 * both (`mixed`). A party committee's entries are always at large. A party block's
 * `placeholder: true` entry (its seat count set by each party) keeps the flag: its office has no
 * act-on value, no powers and no seats up next, as PIPE-expand step 2 makes a placeholder.
 */
export function entryOffices(
  template: StateTemplate,
  entry: OfficeEntry,
  path: string,
  target: EntryTarget,
  ctx: OfficeContext,
  opts: {
    readonly atLargeOnly?: boolean;
    readonly keepUnitIdentity?: boolean;
    readonly seatCountUnknown?: boolean;
  } = {},
): EntryOffices {
  const facts: Record<string, FieldMetaRow> = {};
  const cite = (field: string, node: CitedMetaNode | null, column = field) => {
    if (node !== null) {
      facts[column] = citedMeta(ctx.out, `${path}.${field}`, node);
    }
  };
  cite('body_size', entry.body_size);
  cite('term_years', entry.term_years);
  cite('term_limit_terms', entry.term_limit_terms);
  const resolvedPartisan = resolvePartisan(
    ctx,
    entry,
    path,
    target.jurisdictionKey,
    target.jurisdictionKind,
  );
  if (resolvedPartisan.meta !== null) {
    facts['partisan'] = resolvedPartisan.meta;
  }
  cite('benefits', entry.benefits);
  if (entry.selection !== undefined) {
    cite('selection', entry.selection, 'party_selection');
  } else if (target.party !== null) {
    facts['party_selection'] = target.party.meta;
  }
  const pay = entryPayEvidence(ctx, entry, path);
  const templateBenefits =
    entry.benefits === null
      ? null
      : citedEvidence(ctx.out, `${path}.benefits`, entry.benefits, entry.benefits.value);
  const placeholder = entry.placeholder === true;
  const seatCountKnown =
    !placeholder && entry.seat_count_known !== false && opts.seatCountUnknown !== true;
  const unsizedOffice =
    !placeholder && (entry.seat_count_known === false || opts.seatCountUnknown === true);
  const powers = placeholder ? [] : powerRows(ctx, entry, path, target);
  const paySetBy =
    !placeholder && entry.pay !== null && 'local' in entry.pay && 'set_by' in entry.pay
      ? entry.pay
      : null;
  const powersSetBy = !placeholder && entry.powers_local !== undefined ? entry.powers_local : null;
  if (paySetBy !== null) {
    facts['pay_set_by'] = citedMeta(ctx.out, `${path}.pay`, paySetBy);
  }
  if (powersSetBy !== null) {
    facts['powers_set_by'] = citedMeta(ctx.out, `${path}.powers_local`, powersSetBy);
  }

  const union =
    entry.district === null ? null : `county_union:${ctx.state}:${entry.district.county_union}`;
  const ownDistrictKey = union ?? target.ownDistrictKey;
  const exactViaKeys = union === null ? target.exactViaKeys : [union];
  const population = union === null ? target.population : (ctx.unionPopulations.get(union) ?? null);

  const drafts: DraftOffice[] = [];
  const fallbacks: FallbackPlan[] = [];
  let staggerUnmapped = 0;

  const mnTown =
    ctx.state === 'MN' && target.jurisdictionKind === 'township'
      ? mnNovemberTownOfficeSchedule(target.jurisdictionKey, entry.key, ctx.today)
      : null;
  const nyTownLaw =
    ctx.state === 'NY' && target.jurisdictionKind === 'township'
      ? nyTownOfficeOverride(target.jurisdictionKey, entry.key, ctx.today)
      : null;

  const make = (variant: {
    readonly districtKey: string;
    readonly title: string;
    readonly seats: number;
    readonly seatsMeta: FieldMetaRow | null;
    readonly stagger: OfficeRefRow['stagger'];
    readonly templateSeats: number | null;
    readonly seatsUpNext: DraftOffice['seatsUpNext'];
    readonly electedInPart?: boolean;
  }) => {
    const seats = mnTown?.seats ?? variant.seats;
    const bodySize = mnTown?.seats ?? entry.body_size?.value ?? null;
    const termYears =
      mnTown !== null
        ? mnTown.termYears
        : nyTownLaw !== null
          ? nyTownLaw.termYears
          : (entry.term_years?.value ?? null);
    const stagger: OfficeRefRow['stagger'] =
      mnTown !== null ? mnTown.stagger.map((g) => ({ ...g })) : variant.stagger;
    const identity = officeIdentity(
      target.jurisdictionKey,
      opts.keepUnitIdentity
        ? 'placeholder'
        : ctx.state === 'OH' && target.jurisdictionKind === 'city'
          ? ohioCouncilIdentityKey(target.jurisdictionKey, target.ownDistrictKey, entry.key)
          : entry.key,
      variant.districtKey,
    );
    const ref: DraftRef = {
      identity,
      origin: 's04-expand',
      template_key: entry.key,
      office_type_id: entry.office_type,
      jurisdiction_key: target.jurisdictionKey,
      jurisdiction_kind: target.jurisdictionKind,
      district_key: variant.districtKey,
      county_geoid: target.countyGeoid,
      party: target.party?.key ?? null,
      party_selection:
        entry.selection === undefined
          ? (target.party?.selection ?? null)
          : (entry.selection?.value ?? null),
      partisan: resolvedPartisan.value,
      schedule: entry.schedule,
      track_set: entry.track_set,
      stagger,
      stagger_group: null,
      seats: unsizedOffice ? 1 : seats,
      body_size: unsizedOffice ? null : bodySize,
      term_years: termYears,
      pay_annual_cents: null,
      pay_range:
        entry.pay_range === null
          ? null
          : entry.pay_range.source_url === MS_JUDICIAL
            ? mississippiSalary(entry.pay_range.quote, ctx.today, entry.office_type, entry.key)
            : entry.pay_range.source_url === ARIZONA_JP_STATUTE
              ? arizonaJpTemplateRange(entry.pay_range.quote, ctx.today)
              : { min_cents: entry.pay_range.min_cents, max_cents: entry.pay_range.max_cents },
      template_seats: variant.templateSeats,
      population,
      ...(entry.elected_in_part === undefined && variant.electedInPart !== true
        ? {}
        : { elected_in_part: true as const }),
      ...(mnTown !== null
        ? {
            term_start: {
              month: mnTown.termStart.month,
              day: mnTown.termStart.day,
              nth_weekday: { ...mnTown.termStart.nth_weekday },
              year_offset: mnTown.termStart.year_offset,
            },
          }
        : entry.term_start === null
          ? {}
          : { term_start: entry.term_start.value }),
      ...(unsizedOffice ? { seat_count_known: false } : {}),
      ...(entry.legal_sizes === undefined ? {} : { legal_sizes: entry.legal_sizes.value }),
    };
    const countyComputed = pay === 'county_pay' ? countyPayEvidence(ctx, template, ref) : null;
    const joined = officePay({
      office: {
        state: ctx.state,
        census_active: target.censusActive ?? null,
        source_key: identity,
        seats: ref.seats,
        seat_count_known: seatCountKnown,
        body_size: ref.body_size,
        template_key: entry.key,
        jurisdiction_key: target.jurisdictionKey,
        jurisdiction_kind: target.jurisdictionKind,
        special_district_function: target.specialDistrictFunction ?? null,
        unit_name: target.jurisdictionName,
        population,
        office_type_id: entry.office_type,
        title: variant.title,
        placeholder,
      },
      template: pay === null || pay === 'county_pay' ? [] : [pay],
      templateBenefits,
      county: countyComputed?.pay ?? null,
      countyMax: countyComputed?.max ?? null,
      inputs: ctx.pay ?? NO_PAY_INPUTS,
      now: ctx.now,
    });
    // Overwriting a key keeps its place, so the template's benefits proof keeps its position.
    const fieldMeta: Record<string, FieldMetaRow> = { ...facts, ...joined.meta };
    // Apply statutory pay-authority fallback (authority-rules.yaml, then live law-rules.yaml)
    // only when no template pay_set_by and no concrete dollar/unpaid pay was resolved.
    const payAuthorityFallback =
      !placeholder && paySetBy === null && joined.columns.pay_kind === null
        ? resolvePaySetByFallback(
            {
              state: ctx.state,
              jurisdiction_kind: target.jurisdictionKind,
              office_type_id: entry.office_type,
              special_district_function: target.specialDistrictFunction ?? null,
              unit_name: target.jurisdictionName,
              population,
              placeholder,
            },
            ctx.pay ?? NO_PAY_INPUTS,
            ctx.now,
          )
        : null;
    if (payAuthorityFallback !== null) {
      fieldMeta['pay_set_by'] = payAuthorityFallback.meta;
    }
    const resolvedPaySetBy = paySetBy?.set_by ?? payAuthorityFallback?.set_by ?? null;
    if (mnTown !== null) {
      if (mnTown.termYears === null) {
        delete fieldMeta['term_years'];
      } else {
        fieldMeta['term_years'] = {
          source_url: 'https://www.revisor.mn.gov/statutes/cite/367.03',
          quote:
            mnTown.termYears === 6
              ? 'A town that has adopted the alternative November date for general town elections using the four-year terms provided under subdivision 4 may adopt a resolution establishing six-year terms for supervisors as provided under this subdivision.'
              : 'Except as provided in subdivision 4a, supervisors and other town officers in towns that hold the town general election in November shall be elected for terms of four years commencing on the first Monday in January and until their successors are elected and qualified.',
          rule_citation:
            mnTown.termYears === 6 ? 'Minn. Stat. 367.03, subd. 4a' : 'Minn. Stat. 367.03, subd. 4',
          confidence: 'high',
          checked_at: ctx.now.toISOString(),
        };
      }
    }
    if (nyTownLaw !== null) {
      if (nyTownLaw.kind === 'appointed') {
        delete fieldMeta['term_years'];
      } else {
        fieldMeta['term_years'] = {
          source_url: nyTownLaw.law.sourceUrl,
          quote: nyTownLaw.law.quote,
          rule_citation: nyTownLaw.law.citation,
          confidence: 'high',
          checked_at: ctx.now.toISOString(),
        };
      }
    }
    if (joined.columns.benefits === null) {
      delete fieldMeta['benefits'];
    }
    if (variant.seatsMeta !== null) {
      fieldMeta['seats'] = variant.seatsMeta;
    }
    drafts.push({
      identity,
      jurisdictionName: deduplicatePlaceKind(target.jurisdictionName),
      office: {
        jurisdiction_key: target.jurisdictionKey,
        district_key: variant.districtKey,
        office_type_id: entry.office_type,
        title: variant.title,
        placeholder,
        ...(unsizedOffice ? { seats_known: false, seat_count_known: false } : {}),
        seats: ref.seats,
        body_size: ref.body_size,
        term_years: ref.term_years,
        term_limit_terms: entry.term_limit_terms?.value ?? null,
        partisan: ref.partisan,
        party_selection: ref.party_selection,
        ...EMPTY_COLUMNS,
        ...joined.columns,
        ...(resolvedPaySetBy === null ? {} : { pay_set_by: resolvedPaySetBy }),
        ...(powersSetBy === null ? {} : { powers_set_by: powersSetBy.set_by }),
        eligibility: entryEligibility(ctx.out, entry, path, identity),
        field_meta: fieldMeta,
      },
      powers,
      ref: {
        ...ref,
        pay_annual_cents: payForRules(
          joined.columns.pay_annual_cents,
          joined.meta['pay_annual_cents']?.source_url,
        ),
      },
      seatsUpNext: nyTownLaw?.kind === 'appointed' ? 'none' : variant.seatsUpNext,
      statewide: target.statewide,
      payConflicts: joined.conflicts,
      payYears: joined.years,
      payCounts: joined.counts,
    });
  };

  const arrangement = opts.atLargeOnly === true ? 'at_large' : entry.seats.arrangement;
  if (arrangement === 'at_large' || arrangement === 'mixed') {
    const count = entry.seats.count;
    make({
      districtKey: ownDistrictKey,
      title: fillTitle(entry.title, { jurisdiction: target.jurisdictionName }),
      seats: count?.value ?? 1,
      seatsMeta: count === null ? null : citedMeta(ctx.out, `${path}.seats.count`, count),
      stagger: entry.stagger,
      templateSeats: count !== null && isGrounded(ctx, `${path}.seats.count`) ? count.value : null,
      seatsUpNext: placeholder || !seatCountKnown ? 'none' : 'contests',
    });
  }
  const districtCount = entry.seats.district_count;
  const labelPattern = entry.seats.label_pattern;
  const explicitLabels = entry.seats.district_labels;
  if (
    (arrangement === 'by_district' || arrangement === 'mixed') &&
    districtCount !== null &&
    (labelPattern !== null || explicitLabels !== undefined)
  ) {
    const seatsMeta = citedMeta(ctx.out, `${path}.seats.district_count`, districtCount);
    const grounded = isGrounded(ctx, `${path}.seats.district_count`);
    const staggered = entry.stagger.length > 0;
    // D-965: a district that elects several members is one office with that many seats.
    const perDistrict = entry.seats.per_district ?? 1;
    const seatSpecs: readonly { readonly label: string; readonly seats: number }[] =
      explicitLabels !== undefined
        ? explicitLabels.map((item) =>
            typeof item === 'string'
              ? { label: item, seats: perDistrict }
              : { label: item.label, seats: item.seats },
          )
        : Array.from({ length: districtCount.value }, (_, i) => ({
            label: fillLabel(labelPattern ?? '', i + 1),
            seats: perDistrict,
          }));
    for (const spec of seatSpecs) {
      const label = spec.label;
      const labelKey = kebab(label);
      const wardUnit = targetWardUnitGeoid(target);
      const wholeUnit =
        union === null &&
        ctx.wholeUnitVoters !== undefined &&
        ((wardUnit !== null && ctx.wholeUnitVoters.has(`${wardUnit}|${entry.office_type}`)) ||
          ctx.wholeUnitVoters.has(`${target.jurisdictionKey}|${entry.office_type}`));
      const allowedTypes = wardUnit === null ? undefined : ctx.wardOfficeTypes?.get(wardUnit);
      const typeAllowed = allowedTypes === undefined || allowedTypes.has(entry.office_type);
      const ward = resolveWardDistrictKey(ctx.districtKeys, wardUnit, entry.office_type, labelKey);
      const cdMatch =
        target.jurisdictionKind === 'state' && union === null && wardUnit !== null
          ? CONGRESSIONAL_DISTRICT_LABEL.exec(labelKey)
          : null;
      const cdKey =
        wardUnit !== null && cdMatch?.[1] !== undefined
          ? `tiger:cd:${wardUnit}${cdMatch[1].padStart(2, '0')}`
          : null;
      const exactUnionPosition = union !== null && UNION_SEAT_POSITION_LABEL.test(label.trim());
      let districtKey: string;
      if (!wholeUnit && ward !== null && union === null && typeAllowed) {
        districtKey = ward;
      } else if (cdKey !== null && ctx.districtKeys.has(cdKey)) {
        districtKey = cdKey;
      } else {
        districtKey = `parent_fallback:${target.jurisdictionKey}:${labelKey}`;
        fallbacks.push({
          key: districtKey,
          jurisdictionKey: target.jurisdictionKey,
          name: `${target.jurisdictionName} ${label}`,
          ownDistrictKey,
          viaKeys: exactViaKeys,
          ...(wholeUnit || exactUnionPosition ? { wholeUnitVoters: true } : {}),
        });
      }
      // Multi-seat staggered wards (e.g. Wyoming cities with 3 seats per ward) vote on every
      // regular cycle with seats-up unknown per ward, matching `elected_in_part`.
      const wardElectedInPart = staggered && spec.seats > 1;
      if (staggered && !wardElectedInPart) {
        staggerUnmapped += 1;
      }
      make({
        districtKey,
        title: fillTitle(entry.title, { jurisdiction: target.jurisdictionName, label }),
        seats: spec.seats,
        seatsMeta,
        stagger: [],
        templateSeats: grounded ? spec.seats : null,
        seatsUpNext: staggered ? 'none' : 'contests',
        ...(wardElectedInPart ? { electedInPart: true } : {}),
      });
    }
  }
  return { drafts, fallbacks, staggerUnmapped };
}

/** One placeholder office for a unit the template cannot place (D-321). */
export function placeholderOffice(unit: ExpandUnit): DraftOffice {
  const officeType = PLACEHOLDER_TYPE[unit.kind];
  const identity = officeIdentity(unit.key, 'placeholder', unit.ownDistrictKey);
  const displayName = deduplicatePlaceKind(unit.name);
  return {
    identity,
    jurisdictionName: displayName,
    office: {
      jurisdiction_key: unit.key,
      district_key: unit.ownDistrictKey,
      office_type_id: officeType,
      title: displayName,
      placeholder: true,
      seats: 1,
      body_size: null,
      term_years: null,
      term_limit_terms: null,
      partisan: null,
      party_selection: null,
      pay_annual_cents: null,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      benefits: null,
      ...EMPTY_COLUMNS,
      field_meta: {},
    },
    powers: [],
    ref: {
      identity,
      origin: 's04-expand',
      template_key: null,
      office_type_id: officeType,
      jurisdiction_key: unit.key,
      jurisdiction_kind: unit.kind,
      district_key: unit.ownDistrictKey,
      county_geoid: unit.countyGeoid,
      party: null,
      party_selection: null,
      partisan: null,
      schedule: null,
      track_set: null,
      stagger: [],
      stagger_group: null,
      seats: 1,
      body_size: null,
      term_years: null,
      pay_annual_cents: null,
      pay_range: null,
      template_seats: null,
      population: unit.population,
    },
    seatsUpNext: 'none',
    statewide: false,
  };
}

/** A template office entry indexed by its key with its YAML path. */
export type IndexedTemplateEntry = {
  readonly entry: OfficeEntry;
  readonly path: string;
};

/** Indexes every office entry in a template by its unique `key` with its YAML path. */
export function indexTemplateEntries(
  template: TemplateOutput,
): ReadonlyMap<string, IndexedTemplateEntry> {
  const byKey = new Map<string, IndexedTemplateEntry>();
  const register = (entry: OfficeEntry, path: string): void => {
    if (!byKey.has(entry.key)) {
      byKey.set(entry.key, { entry, path });
    }
  };
  template.template.government_types.forEach((group, i) => {
    group.offices.forEach((entry, j) => {
      register(entry, `government_types.${String(i)}.offices.${String(j)}`);
    });
  });
  template.template.special_districts.forEach((block, i) => {
    block.offices.forEach((entry, j) => {
      register(entry, `special_districts.${String(i)}.offices.${String(j)}`);
    });
  });
  template.template.statewide.forEach((entry, i) => {
    register(entry, `statewide.${String(i)}`);
  });
  template.template.party_committee.offices.forEach((entry, i) => {
    register(entry, `party_committee.offices.${String(i)}`);
  });
  return byKey;
}

/**
 * The cited `term_years` value and proof metadata of a template entry looked up by `templateKey`,
 * or null when the key is absent or the entry cites no term length.
 */
export function templateEntryTerm(
  template: TemplateOutput,
  entries: ReadonlyMap<string, IndexedTemplateEntry>,
  templateKey: string | null | undefined,
): { readonly value: number; readonly meta: FieldMetaRow } | null {
  if (templateKey === null || templateKey === undefined) return null;
  const indexed = entries.get(templateKey);
  if (indexed === undefined || indexed.entry.term_years === null) return null;
  return {
    value: indexed.entry.term_years.value,
    meta: citedMeta(template, `${indexed.path}.term_years`, indexed.entry.term_years),
  };
}

/**
 * The office of a `placeholder: true` entry (PIPE-expand step 2): made as step 3 makes a
 * placeholder (one seat with no proof, every act-on field null, the unit's own district, no powers,
 * no seats up next) but with the entry's office type, filled title, partisan flag, schedule and
 * track set, so the unit's body gets its elections. Its `template_key` stays on `ref` so later
 * graduation steps (such as verified board sizes) can restore the template's cited `term_years`.
 */
export function placeholderEntryOffice(
  unit: ExpandUnit,
  entry: OfficeEntry,
  path: string,
  ctx: OfficeContext,
): DraftOffice {
  const identity = officeIdentity(unit.key, entry.key, unit.ownDistrictKey);
  const resolvedPartisan = resolvePartisan(ctx, entry, path, unit.key, unit.kind);
  const partisan = resolvedPartisan.value;
  const termYears = entry.term_years?.value ?? null;
  const fieldMeta: Record<string, FieldMetaRow> = {};
  if (resolvedPartisan.meta !== null) {
    fieldMeta['partisan'] = resolvedPartisan.meta;
  }
  if (entry.term_years !== null) {
    fieldMeta['term_years'] = citedMeta(ctx.out, `${path}.term_years`, entry.term_years);
  }
  return {
    identity,
    jurisdictionName: deduplicatePlaceKind(unit.name),
    office: {
      jurisdiction_key: unit.key,
      district_key: unit.ownDistrictKey,
      office_type_id: entry.office_type,
      title: fillTitle(entry.title, { jurisdiction: unit.name }),
      placeholder: true,
      seats: 1,
      body_size: null,
      term_years: termYears,
      term_limit_terms: null,
      partisan,
      party_selection: null,
      pay_annual_cents: null,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      benefits: null,
      ...EMPTY_COLUMNS,
      field_meta: fieldMeta,
    },
    powers: [],
    ref: {
      identity,
      origin: 's04-expand',
      template_key: entry.key,
      office_type_id: entry.office_type,
      jurisdiction_key: unit.key,
      jurisdiction_kind: unit.kind,
      district_key: unit.ownDistrictKey,
      county_geoid: unit.countyGeoid,
      party: null,
      party_selection: null,
      partisan,
      schedule: entry.schedule,
      track_set: entry.track_set,
      stagger: [],
      stagger_group: null,
      seats: 1,
      seat_count_known: false,
      body_size: null,
      term_years: termYears,
      pay_annual_cents: null,
      pay_range: null,
      template_seats: null,
      population: unit.population,
      ...(entry.elected_in_part === undefined ? {} : { elected_in_part: true as const }),
      ...(entry.term_start === null ? {} : { term_start: entry.term_start.value }),
      ...(entry.legal_sizes === undefined ? {} : { legal_sizes: entry.legal_sizes.value }),
    },
    seatsUpNext: 'none',
    statewide: false,
  };
}

export type UnitOffices = EntryOffices & {
  readonly outcome: 'offices' | 'placeholder' | 'not_elected' | 'inactive' | 'statewide_seats';
};

/**
 * The offices of one unit: none for an inactive unit or a body the template marks appointed; none
 * for a special district whose block's seats are `statewide` entries (D-993 item 4: no placeholder
 * beside enumerated seats); the applicable entries of its government type or special-district
 * block; else one placeholder.
 */
export function unitOffices(
  unit: ExpandUnit,
  template: StateTemplate,
  ctx: OfficeContext,
): UnitOffices {
  const none = { drafts: [], fallbacks: [], staggerUnmapped: 0 };
  if (unit.censusActive === false) {
    return { ...none, outcome: 'inactive' };
  }
  // Iowa Code § 39.22(1): townships that adopted county-supervisor appointment carry zero
  // elected seats and zero open seats.
  if (
    ctx.state === 'IA' &&
    unit.kind === 'township' &&
    isIowaAppointedTownship(unit.countyGeoid, unit.name)
  ) {
    return { ...none, outcome: 'not_elected' };
  }
  const placeholder = (): UnitOffices => ({
    drafts: [placeholderOffice(unit)],
    fallbacks: [],
    staggerUnmapped: 0,
    outcome: 'placeholder',
  });
  const match = matchUnit(unit, template);
  let owner: { readonly elected: boolean; readonly offices: readonly OfficeEntry[] };
  let prefix: string;
  switch (match.kind) {
    case 'none':
      return placeholder();
    case 'government_type': {
      const type = template.government_types[match.index];
      if (type === undefined) {
        return placeholder();
      }
      owner = { elected: type.elected.value, offices: type.offices };
      prefix = `government_types.${String(match.index)}.offices`;
      break;
    }
    case 'special_district': {
      const block = template.special_districts[match.index];
      if (block === undefined) {
        return placeholder();
      }
      if (block.elected.value && block.statewide_seats !== undefined) {
        return { ...none, outcome: 'statewide_seats' };
      }
      owner = { elected: block.elected.value, offices: block.offices };
      prefix = `special_districts.${String(match.index)}.offices`;
      break;
    }
  }
  if (!owner.elected) {
    return { ...none, outcome: 'not_elected' };
  }
  const target: EntryTarget = {
    censusActive: unit.censusActive,
    jurisdictionKey: unit.key,
    jurisdictionName: unit.name,
    jurisdictionKind: unit.kind,
    ownDistrictKey: unit.ownDistrictKey,
    exactViaKeys: unit.exactViaKeys,
    placeGeoid: unit.placeGeoid,
    countyGeoid: unit.countyGeoid,
    population: unit.population,
    specialDistrictFunction: unit.functionName,
    party: null,
    statewide: false,
  };
  const drafts: DraftOffice[] = [];
  const fallbacks: FallbackPlan[] = [];
  let staggerUnmapped = 0;
  const candidates = owner.offices
    .map((entry, j) => ({ entry, path: `${prefix}.${String(j)}` }))
    .filter(({ entry, path }) =>
      appliesTo(
        entry,
        path,
        unit.name,
        unit.population,
        unit.key,
        [unit.placeGeoid, unit.countyGeoid],
        ctx.today,
      ),
    );
  const applying =
    ctx.state === 'OH' && unit.kind === 'city' ? ohioCouncilChoices(unit, candidates) : candidates;
  for (const { entry, path } of applying) {
    if (
      entry.per_precinct !== undefined &&
      entry.office_type === ELECTION_BOARD_OFFICE_TYPE &&
      (entry.per_precinct === true ||
        patternMatches(
          entry.per_precinct.name_pattern,
          unit.name,
          `${path}.per_precinct.name_pattern`,
        ))
    ) {
      if (
        unit.countyGeoid !== null &&
        ctx.unitPrecincts !== undefined &&
        ctx.unitPrecincts.length > 0
      ) {
        const precinctPairs = unitPrecinctTargets({
          state: ctx.state,
          county: unit.countyGeoid,
          unit,
          districts: ctx.unitPrecincts,
        });
        for (const { district, target: precinctTarget } of precinctPairs) {
          const made = entryOffices(template, entry, path, precinctTarget, ctx, {
            atLargeOnly: true,
          });
          const label = vtdName20(district.name);
          for (const draft of made.drafts) {
            drafts.push({
              ...draft,
              office: {
                ...draft.office,
                title: precinctTitle(draft.office.title, label),
              },
              ramp: 'precinct',
            });
          }
          fallbacks.push(...made.fallbacks);
          staggerUnmapped += made.staggerUnmapped;
        }
      }
      continue;
    }
    if (entry.placeholder === true) {
      // Given only when no other entry of the type (or named special-district board) applies to the unit.
      // A targeted placeholder (with applies_to) wins over a catch-all placeholder (applies_to: null).
      const served = applying.some(
        (other) =>
          other.entry !== entry &&
          ((other.entry.office_type === entry.office_type &&
            (entry.applies_to === null || other.entry.placeholder !== true)) ||
            (match.kind === 'special_district' &&
              entry.office_type === 'special-district-other' &&
              other.entry.placeholder !== true)),
      );
      if (!served) {
        drafts.push(placeholderEntryOffice(unit, entry, path, ctx));
      }
      continue;
    }
    if (entry.seat_count_known === false) {
      // Skip the unsized statutory entry when a more specific sized entry applies for the same type.
      // For generic multi-office bucket types (county-row-other, city-officer, township-officer)
      // and township boards with distinct titled offices (e.g. Supervisor alongside Trustees),
      // only a sized entry with the same title supersedes an unsized statutory entry.
      const isMultiTitleType =
        entry.office_type === 'county-row-other' ||
        entry.office_type === 'city-officer' ||
        entry.office_type === 'township-officer' ||
        entry.office_type === 'township-board';
      const servedBySized = applying.some(
        (other) =>
          other.entry !== entry &&
          other.entry.office_type === entry.office_type &&
          other.entry.placeholder !== true &&
          other.entry.seat_count_known !== false &&
          (!isMultiTitleType || other.entry.title === entry.title),
      );
      if (servedBySized) {
        continue;
      }
    }
    // This single, district-wide office takes over the original unit's
    // placeholder identity and registered slug. Never alias a split board.
    const board = ctx.state === 'TX' ? texasBoards.find((b) => b.key === entry.key) : undefined;
    if (
      board &&
      (unit.key !== board.pid ||
        unit.ownDistrictKey !== board.tiger ||
        unit.countyGeoid !== board.fips ||
        unit.kind !== 'school_district' ||
        unit.name !== board.name + ' Independent School District' ||
        unit.censusActive !== true ||
        entry.office_type !== 'school-board' ||
        entry.seats.arrangement !== 'at_large' ||
        applying.length !== 1)
    )
      continue;
    const shortWater =
      ctx.state === 'TX' &&
      match.kind === 'special_district' &&
      texasWaterBlock(unit, template, match.index)
        ? unit.txWater
        : undefined;
    if (
      shortWater &&
      (applying.length !== 1 ||
        entry.key !== 'municipal-utility-district-directors' ||
        entry.seats.arrangement !== 'at_large' ||
        entry.seats.count?.value !== 5 ||
        entry.district !== null)
    )
      continue;
    const made = entryOffices(template, entry, path, target, ctx, {
      keepUnitIdentity: board !== undefined || shortWater !== undefined,
    });
    if (shortWater) {
      for (const draft of made.drafts) draft.office.field_meta['office_type_id'] = shortWater.proof;
    }
    drafts.push(...made.drafts);
    fallbacks.push(...made.fallbacks);
    staggerUnmapped += made.staggerUnmapped;
  }
  // Step 3, per unit: no entry of its type gave this unit an office.
  if (drafts.length === 0) {
    return placeholder();
  }
  // A city whose template entries add only a separately elected mayor without any governing-body
  // entry still retains its step-3 council placeholder so adding a mayor never removes a city's
  // council office (while leaving consolidated city-counties and non-municipal fragments alone).
  if (unit.kind === 'city' && drafts.every((d) => d.office.office_type_id === 'mayor')) {
    drafts.push(placeholderOffice(unit));
  }
  return { drafts, fallbacks, staggerUnmapped, outcome: 'offices' };
}
