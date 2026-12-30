// Hydrated municipal and county charters from local roster collection graduate matching
// `placeholder: true` offices whose body size the charter states into modeled seats (preserving
// the office's registered slug and identity), enrich uncited null fields on non-placeholder
// offices of the same type, and attach grounded charter powers. Pure.
import {
  BOfficePowerSchema,
  BOfficeSchema,
  FieldMetaRowSchema,
  SafeUrlSchema,
} from '@citizenrun/shared';
import type { BOffice, BOfficePower, FieldMetaRow } from '@citizenrun/shared';
import { boardSelectionBasis } from '../../crawlers/parsers/bodies/board-size.ts';
import type { BoardSizeUnitKind } from '../../crawlers/parsers/bodies/board-size.ts';
import { valueInQuote } from '../../extract/grounding.ts';
import type { Fact } from '../../lib/facts.ts';
import { checkPay, checkSeats } from '../../lib/plausibility.ts';
import { charterOfficePatch, matchCharterUnit } from '../../sources/corpus-charters.ts';
import type { CharterRecord, CharterUnit } from '../../sources/corpus-charters.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { ExpandUnit } from './units.ts';

export const CHARTER_EXPAND_COUNTS = [
  'charter_matched',
  'charter_placeholder_replaced',
  'charter_filled',
  'charter_powers',
  'body_page_placeholder_replaced',
  'charter_absent',
] as const;

export type CharterExpandCounts = Readonly<
  Record<
    Exclude<
      (typeof CHARTER_EXPAND_COUNTS)[number],
      'charter_absent' | 'body_page_placeholder_replaced'
    >,
    number
  >
>;

export type CharterOfficesInput = {
  readonly records: readonly CharterRecord[];
  readonly units: readonly ExpandUnit[];
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly officePowers: readonly BOfficePower[];
};

export type CharterOfficesOutput = {
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly officePowers: readonly BOfficePower[];
  readonly counts: CharterExpandCounts;
  readonly skippedInvalid: number;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function bySourceKey<T extends { readonly source_key: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => byteOrder(a.source_key, b.source_key));
}

function charterUnitsOf(units: readonly ExpandUnit[]): readonly CharterUnit[] {
  return units.map((unit) => ({ key: unit.key, name: unit.name, kind: unit.kind }));
}

/**
 * Applies hydrated charter records onto stage 4's offices, office references, and office powers:
 * - replaces a `placeholder: true` office of the charter's type when the charter states a
 *   plausible `body_size`, graduating it to `placeholder: false` with `seats = body_size` and
 *   every grounded field proof;
 * - fills null, uncited fields on non-placeholder offices of the charter's type without touching
 *   their seats or already-cited fields;
 * - attaches grounded charter powers onto non-placeholder offices of the charter's type.
 */
export function applyCharterOffices(input: CharterOfficesInput): CharterOfficesOutput {
  const counts = {
    charter_matched: 0,
    charter_placeholder_replaced: 0,
    charter_filled: 0,
    charter_powers: 0,
  };
  const charterUnits = charterUnitsOf(input.units);
  const byUnit = new Map<string, CharterRecord | 'ambiguous'>();
  for (const record of input.records) {
    if (record.status !== 'hydrated' || record.office_type === null) continue;
    const match = matchCharterUnit(record, charterUnits);
    if (match.kind !== 'matched') continue;
    const existing = byUnit.get(match.unitKey);
    if (existing !== undefined) {
      byUnit.set(match.unitKey, 'ambiguous');
      continue;
    }
    byUnit.set(match.unitKey, record);
    counts.charter_matched += 1;
  }
  if (byUnit.size === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      officePowers: input.officePowers,
      counts,
      skippedInvalid: 0,
    };
  }

  const seenPowers = new Set(input.officePowers.map((row) => row.source_key));
  const addedPowers: BOfficePower[] = [];
  const updatedBySlug = new Map<string, BOffice>();
  let skippedInvalid = 0;

  const offices = input.offices.map((office) => {
    const record = byUnit.get(office.jurisdiction_key);
    if (record === undefined || record === 'ambiguous') return office;
    if (office.office_type_id !== record.office_type) return office;

    const patch = charterOfficePatch(office, record);
    let next = office;

    if (patch.action !== 'none') {
      const set: Record<string, unknown> = { ...patch.set };
      const meta: Record<string, FieldMetaRow> = { ...patch.field_meta };

      if (patch.action === 'replace') {
        const seats = typeof set['seats'] === 'number' ? set['seats'] : null;
        const bodySize = typeof set['body_size'] === 'number' ? set['body_size'] : null;
        if (
          seats === null ||
          bodySize === null ||
          seats > 200 ||
          bodySize > 200 ||
          checkSeats({ seats, body_size: bodySize, seats_up_next: office.seats_up_next }) !== null
        ) {
          return office;
        }
      } else if (typeof set['body_size'] === 'number') {
        const bodySize = set['body_size'];
        if (
          bodySize < office.seats ||
          bodySize > 200 ||
          checkSeats({
            seats: office.seats,
            body_size: bodySize,
            seats_up_next: office.seats_up_next,
          }) !== null
        ) {
          delete set['body_size'];
          delete meta['body_size'];
        }
      }

      if (typeof set['pay_amount_cents'] === 'number') {
        const payPeriod =
          set['pay_period'] === 'year' ||
          set['pay_period'] === 'month' ||
          set['pay_period'] === 'meeting'
            ? set['pay_period']
            : null;
        const payAnnual =
          typeof set['pay_annual_cents'] === 'number' ? set['pay_annual_cents'] : null;
        if (
          checkPay(
            {
              pay_amount_cents: set['pay_amount_cents'],
              pay_period: payPeriod,
              pay_annual_cents: payAnnual,
            },
            null,
          ) !== null
        ) {
          delete set['pay_kind'];
          delete set['pay_amount_cents'];
          delete set['pay_period'];
          delete set['pay_annual_cents'];
          delete meta['pay_kind'];
          delete meta['pay_amount_cents'];
          delete meta['pay_period'];
          delete meta['pay_annual_cents'];
        }
      }

      if (Object.keys(set).length > 0) {
        const parsed = BOfficeSchema.safeParse({
          ...office,
          ...set,
          field_meta: { ...office.field_meta, ...meta },
        });
        if (!parsed.success) {
          skippedInvalid += 1;
        } else {
          next = parsed.data;
          updatedBySlug.set(next.slug, next);
          if (patch.action === 'replace') counts.charter_placeholder_replaced += 1;
          else counts.charter_filled += 1;
        }
      }
    }

    if (!next.placeholder) {
      for (const power of record.powers) {
        const sourceKey = `${next.slug}|${power.power}`;
        if (seenPowers.has(sourceKey)) continue;
        const parsedPower = BOfficePowerSchema.safeParse({
          source_key: sourceKey,
          office_key: next.slug,
          power_id: power.power,
          relevance: power.relevance,
          quote: power.quote,
          source_url: power.source_url,
          confidence: 'medium',
          checked_at: record.read_at,
        });
        if (!parsedPower.success) {
          skippedInvalid += 1;
          continue;
        }
        seenPowers.add(sourceKey);
        addedPowers.push(parsedPower.data);
        counts.charter_powers += 1;
      }
    }

    return next;
  });

  const officeRefs = input.officeRefs.map((ref) => {
    const updated = updatedBySlug.get(ref.slug);
    if (updated === undefined) return ref;
    const parsedRef = OfficeRefRowSchema.safeParse({
      ...ref,
      seats: updated.seats,
      body_size: updated.body_size,
      term_years: updated.term_years,
      pay_annual_cents: updated.pay_annual_cents,
    });
    if (!parsedRef.success) {
      skippedInvalid += 1;
      return ref;
    }
    return parsedRef.data;
  });

  return {
    offices: bySourceKey(offices),
    officeRefs,
    officePowers:
      addedPowers.length === 0
        ? input.officePowers
        : bySourceKey([...input.officePowers, ...addedPowers]),
    counts,
    skippedInvalid,
  };
}

const BODY_PAGE_GENERAL_TYPES: ReadonlySet<string> = new Set([
  'city-council',
  'county-commission',
  'township-board',
]);

const BODY_PAGE_SCHOOL_TYPES: ReadonlySet<string> = new Set([
  'school-board',
  'community-college-board',
]);

const BODY_PAGE_SPECIAL_DISTRICT_TYPES: ReadonlySet<string> = new Set([
  'water-district-board',
  'fire-district-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'soil-water-conservation-board',
  'special-district-other',
]);

const BODY_PAGE_GRADUATABLE_TYPES: ReadonlySet<string> = new Set([
  ...BODY_PAGE_GENERAL_TYPES,
  ...BODY_PAGE_SCHOOL_TYPES,
  ...BODY_PAGE_SPECIAL_DISTRICT_TYPES,
]);

function boardKindOf(officeTypeId: string): BoardSizeUnitKind {
  if (officeTypeId === 'county-commission') return 'county';
  if (officeTypeId === 'township-board') return 'township';
  if (BODY_PAGE_SCHOOL_TYPES.has(officeTypeId)) return 'school_district';
  if (BODY_PAGE_SPECIAL_DISTRICT_TYPES.has(officeTypeId)) return 'special_district';
  return 'city';
}

/**
 * Proves a school board or special-district board is publicly elected before graduating its
 * placeholder seat count from a body page. Never graduates an appointed board or a board whose
 * quotes describe appointment.
 */
function isProvenElectedBoard(
  office: BOffice,
  ref: OfficeRefRow | undefined,
  facts: readonly Fact[],
): boolean {
  if (BODY_PAGE_GENERAL_TYPES.has(office.office_type_id)) return true;
  const kind = boardKindOf(office.office_type_id);
  let quoteSaysElected = false;
  for (const fact of facts) {
    const quote = fact.evidence.quote;
    if (quote === null) continue;
    const basis = boardSelectionBasis(kind, quote);
    if (basis.appointed.length > 0) return false;
    if (basis.elected.length > 0) quoteSaysElected = true;
  }
  const hasPublicSchedule =
    ref !== undefined && ref.schedule !== null && !/no_public_election/i.test(ref.schedule);
  const hasDerivedCycle = ref?.derived_cycle !== null && ref?.derived_cycle !== undefined;
  return hasPublicSchedule || hasDerivedCycle || quoteSaysElected;
}

function uniqueVerifiedFact(
  facts: readonly Fact[],
  field: 'body_size' | 'term_years',
  accept: (value: number) => boolean,
): { readonly value: number; readonly meta: FieldMetaRow } | null {
  const valid: { value: number; meta: FieldMetaRow }[] = [];
  for (const fact of facts) {
    if (fact.table !== 'offices' || fact.field !== field) continue;
    if (typeof fact.value !== 'number' || !accept(fact.value)) continue;
    const { source_url, quote, checked_at, rule_citation } = fact.evidence;
    if (
      source_url === null ||
      quote === null ||
      !SafeUrlSchema.safeParse(source_url).success ||
      !valueInQuote(field, fact.value, quote)
    ) {
      continue;
    }
    const metaParsed = FieldMetaRowSchema.safeParse({
      source_url,
      quote,
      confidence: 'medium',
      checked_at,
      ...(rule_citation ? { rule_citation } : {}),
    });
    if (!metaParsed.success) continue;
    valid.push({
      value: fact.value,
      meta: metaParsed.data,
    });
  }
  if (valid.length === 0) return null;
  const first = valid[0];
  if (first === undefined) return null;
  if (valid.some((entry) => entry.value !== first.value)) return null;
  return first;
}

/** Rule citation tag emitted when a single full official roster matches a gap-of-two `legal_sizes` value. */
export const LEGAL_SIZES_ROSTER_CITATION = 'legal_sizes_roster_match';

/**
 * True when a template's statutory `legal_sizes` lists at least two allowed board sizes and every
 * adjacent pair leaves a gap of at least two (e.g. `[5, 7]` or `[3, 5, 7, 9]`), so a single
 * vacancy cannot land on another allowed size.
 */
export function hasLegalSizeGapOfTwo(legalSizes: readonly number[] | undefined | null): boolean {
  if (!legalSizes || legalSizes.length < 2) return false;
  const sorted = [...legalSizes].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i += 1) {
    const val = sorted[i];
    if (val === undefined || !Number.isInteger(val) || val < 1) return false;
    if (i > 0) {
      const prev = sorted[i - 1];
      if (prev === undefined || val - prev < 2) return false;
    }
  }
  return true;
}

/**
 * Graduates still-`placeholder: true` governing-body offices (`city-council`, `county-commission`,
 * `township-board`, `school-board`, and elected special-district boards) whose official body page
 * or statutory legal-size roster match (from `s09-local` facts) states a single, unambiguous,
 * quote-verified `body_size` (and optional `term_years`). School and special-district boards
 * graduate only when proven elected and never when appointed. When a fact is inferred from a full
 * roster count (`legal_sizes_roster_match`), enforces that the office's template `legal_sizes` has
 * a gap of at least two and explicitly allows that size. Never overrides a non-placeholder office
 * or guesses on conflicting facts. Pure.
 */
export function applyBodyPagePlaceholders(input: {
  readonly facts: readonly Fact[];
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
}): {
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly replaced: number;
  readonly skippedInvalid: number;
} {
  if (input.facts.length === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      replaced: 0,
      skippedInvalid: 0,
    };
  }
  const byOffice = new Map<string, Fact[]>();
  for (const fact of input.facts) {
    if (fact.table !== 'offices') continue;
    if (fact.field !== 'body_size' && fact.field !== 'term_years') continue;
    const list = byOffice.get(fact.key) ?? [];
    list.push(fact);
    byOffice.set(fact.key, list);
  }
  if (byOffice.size === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      replaced: 0,
      skippedInvalid: 0,
    };
  }

  const refBySlug = new Map(input.officeRefs.map((ref) => [ref.slug, ref]));
  const updatedBySlug = new Map<string, BOffice>();
  let replaced = 0;
  let skippedInvalid = 0;

  const offices = input.offices.map((office) => {
    const unsized =
      office.placeholder || office.seats_known === false || office.seat_count_known === false;
    if (!unsized || !BODY_PAGE_GRADUATABLE_TYPES.has(office.office_type_id)) {
      return office;
    }
    const officeFacts = byOffice.get(office.slug);
    if (officeFacts === undefined) return office;
    const officeRef = refBySlug.get(office.slug);
    if (!isProvenElectedBoard(office, officeRef, officeFacts)) {
      return office;
    }
    const eligibleSizeFacts = officeFacts.filter((fact) => {
      if (fact.field !== 'body_size') return true;
      if (fact.evidence.rule_citation !== LEGAL_SIZES_ROSTER_CITATION) return true;
      const legalSizes = officeRef?.legal_sizes;
      return (
        typeof fact.value === 'number' &&
        hasLegalSizeGapOfTwo(legalSizes) &&
        legalSizes?.includes(fact.value) === true
      );
    });
    const size = uniqueVerifiedFact(
      eligibleSizeFacts,
      'body_size',
      (n) =>
        Number.isInteger(n) &&
        n >= 1 &&
        n <= 200 &&
        checkSeats({ seats: n, body_size: n, seats_up_next: office.seats_up_next }) === null,
    );
    if (size === null) return office;

    const term =
      office.term_years === null && office.field_meta['term_years'] === undefined
        ? uniqueVerifiedFact(officeFacts, 'term_years', (n) => n >= 1 && n <= 10)
        : null;

    const fieldMeta: Record<string, FieldMetaRow> = {
      ...office.field_meta,
      seats: size.meta,
      body_size: size.meta,
      ...(term === null ? {} : { term_years: term.meta }),
    };

    const restOffice = { ...office };
    delete restOffice.seats_known;
    delete restOffice.seat_count_known;
    const parsed = BOfficeSchema.safeParse({
      ...restOffice,
      placeholder: false,
      seats: size.value,
      body_size: size.value,
      ...(term === null ? {} : { term_years: term.value }),
      field_meta: fieldMeta,
    });
    if (!parsed.success) {
      skippedInvalid += 1;
      return office;
    }
    const next = parsed.data;
    updatedBySlug.set(next.slug, next);
    replaced += 1;
    return next;
  });

  if (replaced === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      replaced: 0,
      skippedInvalid,
    };
  }

  const officeRefs = input.officeRefs.map((ref) => {
    const updated = updatedBySlug.get(ref.slug);
    if (updated === undefined) return ref;
    const restRef = { ...ref };
    delete restRef.seat_count_known;
    const parsedRef = OfficeRefRowSchema.safeParse({
      ...restRef,
      seats: updated.seats,
      body_size: updated.body_size,
      term_years: updated.term_years,
    });
    if (!parsedRef.success) {
      skippedInvalid += 1;
      return ref;
    }
    return parsedRef.data;
  });

  return { offices: bySourceKey(offices), officeRefs, replaced, skippedInvalid };
}
