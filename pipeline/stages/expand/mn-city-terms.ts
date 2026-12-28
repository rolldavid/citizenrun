// Minnesota city mayor and council verified term lengths and four-year mayoral cycles loaded from
// `data/mn-city-terms.csv` (derived from Minnesota Secretary of State official municipal ballots,
// 2018-2026). Applied in stage 4 before derived cycles and election generation so four-year mayors
// carry `term_years: 4` on both the office row and its office reference without overwriting
// template- or charter-populated terms. Pure.
import { novemberElectionDay } from '@citizenrun/rules';
import { BOfficeSchema, FieldMetaRowSchema } from '@citizenrun/shared';
import type { BOffice, FieldMetaRow } from '@citizenrun/shared';
import type { MnCityTermRow } from '../../sources/state-results/mn-city-terms.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';
import { seatKeyOf } from './local-cycles.ts';

const MN_SOS_RESULTS_URL = 'https://electionresultsfiles.sos.mn.gov/';
const MN_PLACE_RE = /^(?:tiger:place|ward):27(\d{5})(?:$|:)/u;

export type MnCityTermsIndex = {
  readonly bySlug: ReadonlyMap<string, MnCityTermRow>;
  readonly byPlaceAndType: ReadonlyMap<string, MnCityTermRow>;
};

export function indexMnCityTerms(rows: readonly MnCityTermRow[]): MnCityTermsIndex {
  const bySlug = new Map<string, MnCityTermRow>();
  const byPlaceAndType = new Map<string, MnCityTermRow>();
  for (const row of rows) {
    bySlug.set(row.officeSlug, row);
    byPlaceAndType.set(`${row.placeCode}|${row.officeType}`, row);
  }
  return { bySlug, byPlaceAndType };
}

function lookupMnCityTermRow(
  index: MnCityTermsIndex,
  office: {
    readonly slug: string;
    readonly districtKey: string | null;
    readonly officeTypeId: string;
  },
): MnCityTermRow | undefined {
  if (office.officeTypeId !== 'mayor' && office.officeTypeId !== 'city-council') {
    return undefined;
  }
  const direct = index.bySlug.get(office.slug);
  if (direct !== undefined) return direct;
  if (office.districtKey !== null) {
    const match = MN_PLACE_RE.exec(office.districtKey);
    const placeCode = match?.[1];
    if (placeCode !== undefined) {
      return index.byPlaceAndType.get(`${placeCode}|${office.officeTypeId}`);
    }
  }
  return undefined;
}

function regularYearsOf(contestsSeen: string): readonly number[] {
  const years = new Set<number>();
  for (const token of contestsSeen.split(/\s+/u)) {
    const yearStr = token.split(':')[0] ?? '';
    if (!/^\d{4}$/u.test(yearStr)) continue;
    const year = Number(yearStr);
    if (year >= 2000 && year <= 2100 && year % 2 === 0) {
      years.add(year);
    }
  }
  return [...years].sort((a, b) => a - b);
}

function isStaggeredCouncil(row: MnCityTermRow): boolean {
  if (row.officeType !== 'city-council') return false;
  const years = regularYearsOf(row.contestsSeen);
  for (let i = 1; i < years.length; i += 1) {
    const prev = years[i - 1];
    const curr = years[i];
    if (prev !== undefined && curr !== undefined && curr - prev === 2) {
      return true;
    }
  }
  return false;
}

/**
 * Returns the last regular four-year election year for a verified four-year mayor row, requiring
 * the two most recent regular even-year elections in `contestsSeen` to be four years apart. This
 * anchors cleanly from the last regular vote even for cities that switched from two-year to
 * four-year terms in an earlier cycle.
 */
export function lastRegularFourYearMayorAnchor(row: MnCityTermRow): number | null {
  if (row.officeType !== 'mayor' || row.termYears !== 4) return null;
  const years = regularYearsOf(row.contestsSeen);
  if (years.length < 2) return null;
  const last = years[years.length - 1];
  const prev = years[years.length - 2];
  if (last === undefined || prev === undefined) return null;
  return last - prev === 4 ? last : null;
}

export type ApplyMnCityTermsInput = {
  readonly data: MnCityTermsIndex;
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly checkedAt: string;
};

export type ApplyMnCityTermsOutput = {
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly termsApplied: number;
};

/**
 * Applies verified Minnesota city mayor and council term lengths from `data/mn-city-terms.csv`
 * onto stage 4 offices and office refs. Never overwrites an existing `term_years` populated by a
 * template, charter, or verified term-lengths override.
 */
export function applyMnCityTerms(input: ApplyMnCityTermsInput): ApplyMnCityTermsOutput {
  if (input.data.bySlug.size === 0 && input.data.byPlaceAndType.size === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      termsApplied: 0,
    };
  }

  let termsApplied = 0;
  const matchedBySlug = new Map<string, MnCityTermRow>();
  const nextOffices: BOffice[] = [];

  for (const office of input.offices) {
    if (office.office_type_id !== 'mayor' && office.office_type_id !== 'city-council') {
      nextOffices.push(office);
      continue;
    }
    const row = lookupMnCityTermRow(input.data, {
      slug: office.slug,
      districtKey: office.district_key,
      officeTypeId: office.office_type_id,
    });
    if (row === undefined) {
      nextOffices.push(office);
      continue;
    }
    matchedBySlug.set(office.slug, row);
    if (office.term_years !== null) {
      nextOffices.push(office);
      continue;
    }
    const meta: FieldMetaRow = FieldMetaRowSchema.parse({
      source_url: MN_SOS_RESULTS_URL,
      quote: `${row.city} ${row.officeType}; term_years=${String(row.termYears)}; contests=${row.contestsSeen}`,
      confidence: 'medium',
      checked_at: input.checkedAt,
    });
    nextOffices.push(
      BOfficeSchema.parse({
        ...office,
        term_years: row.termYears,
        field_meta: {
          ...office.field_meta,
          term_years: meta,
        },
      }),
    );
    termsApplied += 1;
  }

  if (matchedBySlug.size === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      termsApplied: 0,
    };
  }

  let refsChanged = false;
  const nextRefs: OfficeRefRow[] = [];
  for (const ref of input.officeRefs) {
    const row =
      matchedBySlug.get(ref.slug) ??
      lookupMnCityTermRow(input.data, {
        slug: ref.slug,
        districtKey: ref.district_key,
        officeTypeId: ref.office_type_id,
      });
    if (row === undefined) {
      nextRefs.push(ref);
      continue;
    }
    let changed = false;
    let termYears = ref.term_years;
    if (termYears === null) {
      termYears = row.termYears;
      changed = true;
    }
    let electedInPart = ref.elected_in_part;
    const isWholeBoard = seatKeyOf(ref) === null;
    if (
      row.officeType === 'city-council' &&
      isStaggeredCouncil(row) &&
      ref.stagger.length === 0 &&
      ref.seats > 1 &&
      isWholeBoard &&
      electedInPart !== true
    ) {
      electedInPart = true;
      changed = true;
    }
    if (!changed) {
      nextRefs.push(ref);
      continue;
    }
    refsChanged = true;
    nextRefs.push(
      OfficeRefRowSchema.parse({
        ...ref,
        term_years: termYears,
        ...(electedInPart === true ? { elected_in_part: true } : {}),
      }),
    );
  }

  return {
    offices: termsApplied > 0 ? nextOffices : input.offices,
    officeRefs: refsChanged ? nextRefs : input.officeRefs,
    termsApplied,
  };
}

/**
 * Builds fallback four-year derived cycles for Minnesota city mayors from `data/mn-city-terms.csv`
 * when stage 7 has no certified regular general result cycle on file yet (for example before a
 * state results run, or when the latest ballot ended in a tie or unnamed write-in lead). Any
 * certified regular result cycle in `resultCycles` always takes precedence without conflict.
 */
export function mnCityMayorDerivedCycles(input: {
  readonly data: MnCityTermsIndex;
  readonly refs: readonly OfficeRefRow[];
  readonly resultCycles?: ReadonlyMap<string, DerivedCycleRow>;
  readonly checkedAt: string;
}): ReadonlyMap<string, DerivedCycleRow> {
  const cycles = new Map<string, DerivedCycleRow>();
  for (const ref of input.refs) {
    if (ref.office_type_id !== 'mayor' || ref.schedule === null || ref.term_years !== 4) {
      continue;
    }
    if (input.resultCycles?.has(ref.slug) === true) {
      continue;
    }
    const row = lookupMnCityTermRow(input.data, {
      slug: ref.slug,
      districtKey: ref.district_key,
      officeTypeId: ref.office_type_id,
    });
    if (row === undefined) continue;
    const anchorYear = lastRegularFourYearMayorAnchor(row);
    if (anchorYear === null) continue;
    const electionDate = novemberElectionDay(anchorYear);
    cycles.set(ref.slug, {
      first: anchorYear,
      every: 4,
      citation: {
        citation: `Minnesota Secretary of State municipal ballot history, ${electionDate}`,
        sourceUrl: MN_SOS_RESULTS_URL,
        quote: `${row.city} mayor; term_years=4; regular_elections=${row.contestsSeen}`,
        validFrom: electionDate,
        validTo: null,
      },
      result_key: null,
      checked_at: input.checkedAt,
      basis: 'page',
    });
  }
  return cycles;
}
