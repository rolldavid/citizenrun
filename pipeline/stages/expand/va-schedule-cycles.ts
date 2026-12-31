// Virginia Department of Elections schedule pass-through: reads stored `va-elect-local-schedules`
// directory rows (already parsed by `pipeline/sources/state-local-rosters/va.ts`) and turns their
// published election years, per-year seat counts, and term lengths into verified stagger groups
// and derived election cycles for Virginia county boards of supervisors, city councils, town
// councils, school boards, and mayors. Pure.
import { BOfficeSchema, FieldMetaRowSchema, kebab } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { VA_ELECT_SCHEDULES } from '../../sources/state-local-rosters/va.ts';
import type { StaggerGroup } from '../../templates/schema.ts';
import { directoryPlaceKey, unitKinds } from '../local/directory-match.ts';
import type { DirectoryHolder } from '../local/state.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';
import { seatKeyOf } from './local-cycles.ts';

const SCHOOL_SUFFIX =
  /\s+(?:public\s+schools|school\s+(?:division|district|system|board)|schools)$/iu;

type VaUnitRef = Pick<BJurisdiction, 'source_key' | 'kind' | 'name' | 'parent_key'>;

function vaDirectoryUnit(
  row: Pick<DirectoryHolder, 'unit_name' | 'unit_kind'>,
  units: readonly VaUnitRef[],
): string | null {
  const target = directoryPlaceKey(row.unit_name);
  if (target === '') return null;
  const allowedKinds = new Set<BJurisdiction['kind']>(unitKinds(row.unit_kind));
  const matched = units.filter((unit) => {
    if (!allowedKinds.has(unit.kind)) return false;
    return directoryPlaceKey(unit.name) === target;
  });
  return matched.length === 1 ? (matched[0]?.source_key ?? null) : null;
}

function vaSchoolUnitKey(
  row: Pick<DirectoryHolder, 'unit_name' | 'unit_kind'>,
  units: readonly VaUnitRef[],
): string | null {
  const parentKey = vaDirectoryUnit(row, units);
  if (parentKey !== null) {
    const children = units.filter(
      (unit) => unit.kind === 'school_district' && unit.parent_key === parentKey,
    );
    if (children.length === 1) return children[0]?.source_key ?? null;
    if (children.length > 1) return null;
  }
  const targetKey = directoryPlaceKey(row.unit_name);
  if (targetKey === '') return null;
  const matched = units.filter((unit) => {
    if (unit.kind !== 'school_district') return false;
    const base = unit.name.replace(SCHOOL_SUFFIX, '').trim();
    if (base === unit.name.trim()) return false;
    const isCounty = /\bcounty$/iu.test(base);
    const isCity = /\bcity$/iu.test(base);
    if (row.unit_kind === 'county' && !isCounty) return false;
    if (row.unit_kind === 'city' && isCounty) return false;
    if (row.unit_kind === 'town' && (isCounty || isCity)) return false;
    return directoryPlaceKey(base) === targetKey;
  });
  return matched.length === 1 ? (matched[0]?.source_key ?? null) : null;
}

function officeTypeForVaScheduleRow(row: DirectoryHolder): string | null {
  const title = (row.office_title ?? '').trim().toLowerCase();
  const body = (row.body_name ?? '').trim().toLowerCase();
  if (title === 'mayor') return 'mayor';
  if (title === 'school board' || body === 'school board') return 'school-board';
  if (title === 'board of supervisors' || body === 'board of supervisors') {
    return 'county-commission';
  }
  if (
    title === 'city council' ||
    body === 'city council' ||
    title === 'town council' ||
    body === 'town council'
  ) {
    return 'city-council';
  }
  return null;
}

function inferTermYears(
  rows: readonly DirectoryHolder[],
  years: readonly number[],
  totalSeatsByYear: ReadonlyMap<number, number>,
  officeSeats: number,
  officeTypeId: string,
): number | null {
  const explicitTerms = [
    ...new Set(
      rows
        .map((r) => r.term_years)
        .filter((t): t is number => t !== null && Number.isInteger(t) && t >= 1 && t <= 12),
    ),
  ];
  if (explicitTerms.length === 1 && explicitTerms[0] !== undefined) {
    return explicitTerms[0];
  }
  if (years.length >= 2) {
    const firstYear = years[0];
    const secondYear = years[1];
    if (firstYear === undefined || secondYear === undefined) return null;
    const firstSeats = totalSeatsByYear.get(firstYear) ?? 0;
    // Whole-board election repeating across schedule columns (e.g. 2027 & 2031 -> 4; 2027 & 2030 -> 3; 2028 & 2030 -> 2).
    if (firstSeats === officeSeats) {
      const gap = secondYear - firstYear;
      if (gap >= 1 && gap <= 8) return gap;
    }
    // Staggered halves: look for a year after the first that repeats the same seat count or
    // check whether a 2-year or 4-year cycle sums cleanly to `officeSeats`.
    for (const candidateEvery of [4, 2, 3, 6]) {
      const span = years.filter((y) => y < firstYear + candidateEvery);
      const sum = span.reduce((acc, y) => acc + (totalSeatsByYear.get(y) ?? 0), 0);
      if (sum === officeSeats) {
        const consistent = years.every((y) => {
          const base =
            firstYear + ((((y - firstYear) % candidateEvery) + candidateEvery) % candidateEvery);
          const expected = totalSeatsByYear.get(base);
          return expected === undefined || expected === totalSeatsByYear.get(y);
        });
        if (consistent) return candidateEvery;
      }
    }
  }
  if (officeTypeId === 'county-commission' || officeTypeId === 'school-board') {
    return 4;
  }
  return null;
}

/**
 * Derives stagger groups from aggregated per-year seat counts for one Virginia board.
 * Returns null if the schedule cannot account for every seat without contradiction.
 */
export function staggerGroupsFromVaSchedule(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly officeSeats: number;
  readonly officeTypeId: string;
}): { readonly groups: readonly StaggerGroup[]; readonly termYears: number } | null {
  const byYear = new Map<number, number>();
  for (const row of input.rows) {
    if (row.seats_by_year === null || row.seats_by_year === undefined) continue;
    for (const [yearStr, count] of Object.entries(row.seats_by_year)) {
      const year = Number(yearStr);
      if (!Number.isInteger(year) || !Number.isInteger(count) || count < 1) continue;
      byYear.set(year, (byYear.get(year) ?? 0) + count);
    }
  }
  const years = [...byYear.keys()].sort((a, b) => a - b);
  if (years.length === 0) return null;

  const termYears = inferTermYears(
    input.rows,
    years,
    byYear,
    input.officeSeats,
    input.officeTypeId,
  );
  if (termYears === null) return null;

  const firstYear = years[0];
  if (firstYear === undefined) return null;
  const cycleYears = years.filter((y) => y < firstYear + termYears);
  const sum = cycleYears.reduce((acc, y) => acc + (byYear.get(y) ?? 0), 0);
  if (sum !== input.officeSeats) return null;
  if (cycleYears.length === 0 || cycleYears.length > 6) return null;

  // Verify later years in the schedule repeat the same per-class seat count.
  for (const y of years) {
    const classYear = firstYear + ((((y - firstYear) % termYears) + termYears) % termYears);
    if (byYear.get(classYear) !== byYear.get(y)) {
      return null;
    }
  }

  const groups: StaggerGroup[] = [];
  for (let idx = 0; idx < cycleYears.length; idx += 1) {
    const year = cycleYears[idx];
    if (year === undefined) return null;
    const seats = byYear.get(year);
    if (seats === undefined) return null;
    groups.push({
      group: String.fromCharCode(65 + idx),
      seats,
      every: termYears,
      first: year,
    });
  }
  return { groups, termYears };
}

export type ApplyVaSchedulePlansInput = {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly VaUnitRef[];
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly checkedAt: string;
};

export type ApplyVaSchedulePlansOutput = {
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly derivedCycles: ReadonlyMap<string, DerivedCycleRow>;
  readonly updatedSlugs: ReadonlySet<string>;
  readonly staggered: number;
  readonly cycled: number;
};

/**
 * Applies stored Virginia Department of Elections schedule rows (`va-elect-local-schedules`) onto
 * Virginia offices and references:
 * - attaches verified stagger groups and `term_years` onto at-large whole-body boards that do not
 *   already carry stagger groups, only when the schedule's cycle seat sum matches `office.seats`;
 * - derives single-seat cycles (for mayors and by-district seats whose seat label matches a single
 *   schedule row) as `DerivedCycleRow` entries (`basis: 'page'`).
 */
export function applyVaSchedulePlans(input: ApplyVaSchedulePlansInput): ApplyVaSchedulePlansOutput {
  const vaRows = input.rows.filter(
    (row) =>
      row.directory === VA_ELECT_SCHEDULES.key &&
      ((row.seats_by_year !== null && row.seats_by_year !== undefined) ||
        (row.election_years !== undefined && row.election_years.length > 0)),
  );
  if (vaRows.length === 0) {
    return {
      offices: input.offices,
      officeRefs: input.officeRefs,
      derivedCycles: new Map<string, DerivedCycleRow>(),
      updatedSlugs: new Set<string>(),
      staggered: 0,
      cycled: 0,
    };
  }

  const rowsByUnitType = new Map<string, DirectoryHolder[]>();
  for (const row of vaRows) {
    const officeTypeId = officeTypeForVaScheduleRow(row);
    if (officeTypeId === null) continue;
    const unitKey =
      officeTypeId === 'school-board'
        ? vaSchoolUnitKey(row, input.units)
        : vaDirectoryUnit(row, input.units);
    if (unitKey === null) continue;
    const key = `${unitKey}|${officeTypeId}`;
    const list = rowsByUnitType.get(key) ?? [];
    list.push(row);
    rowsByUnitType.set(key, list);
  }

  const officesByUnitType = new Map<string, number>();
  for (const office of input.offices) {
    const key = `${office.jurisdiction_key}|${office.office_type_id}`;
    officesByUnitType.set(key, (officesByUnitType.get(key) ?? 0) + 1);
  }

  const refBySlug = new Map<string, OfficeRefRow>(input.officeRefs.map((ref) => [ref.slug, ref]));
  const derivedCycles = new Map<string, DerivedCycleRow>();
  const updatedSlugs = new Set<string>();
  const refPatchBySlug = new Map<
    string,
    { readonly stagger: readonly StaggerGroup[]; readonly termYears: number }
  >();
  let staggered = 0;
  let cycled = 0;

  const nextOffices = input.offices.map((office) => {
    const ref = refBySlug.get(office.slug);
    if (ref === undefined || office.placeholder) return office;
    const key = `${office.jurisdiction_key}|${office.office_type_id}`;
    const matchedRows = rowsByUnitType.get(key);
    if (matchedRows === undefined || matchedRows.length === 0) return office;

    const isSingleOffice = (officesByUnitType.get(key) ?? 0) === 1;
    const seatKey = seatKeyOf(ref);

    // Whole-body board: attach verified stagger groups when none are already set.
    if (isSingleOffice && seatKey === null && office.seats >= 1 && ref.stagger.length === 0) {
      if (office.office_type_id === 'mayor') {
        const years = [...new Set(matchedRows.flatMap((r) => r.election_years ?? []))].sort(
          (a, b) => a - b,
        );
        const first = years[0];
        const second = years[1];
        const termYears =
          matchedRows.find((r) => r.term_years !== null)?.term_years ??
          (first !== undefined && second !== undefined ? second - first : office.term_years);
        const lead = matchedRows[0];
        if (
          first !== undefined &&
          termYears !== null &&
          Number.isInteger(termYears) &&
          termYears >= 1 &&
          termYears <= 15 &&
          lead !== undefined
        ) {
          derivedCycles.set(office.slug, {
            first,
            every: termYears,
            citation: {
              citation: 'Virginia Department of Elections local election schedule',
              sourceUrl: lead.source_url,
              quote: lead.quote.slice(0, 2000),
              validFrom: lead.read_on,
              validTo: null,
            },
            result_key: null,
            checked_at: input.checkedAt,
            basis: 'page',
          });
          cycled += 1;
        }
        return office;
      }

      const plan = staggerGroupsFromVaSchedule({
        rows: matchedRows,
        officeSeats: office.seats,
        officeTypeId: office.office_type_id,
      });
      const lead = matchedRows[0];
      if (plan !== null && lead !== undefined) {
        const meta = FieldMetaRowSchema.parse({
          source_url: lead.source_url,
          quote: lead.quote.slice(0, 2000),
          confidence: 'medium',
          checked_at: input.checkedAt,
        });
        refPatchBySlug.set(office.slug, { stagger: plan.groups, termYears: plan.termYears });
        updatedSlugs.add(office.slug);
        staggered += 1;
        return BOfficeSchema.parse({
          ...office,
          seats_up_next: null,
          term_years: office.term_years ?? plan.termYears,
          field_meta: {
            ...office.field_meta,
            ...(office.term_years === null ? { term_years: meta } : {}),
          },
        });
      }
      return office;
    }

    // By-district single-seat office: match the exact seat label to its schedule row.
    if (seatKey !== null && office.seats === 1 && ref.stagger.length === 0) {
      const seatMatches = matchedRows.filter((r) => r.seat !== null && kebab(r.seat) === seatKey);
      const row = seatMatches[0];
      if (seatMatches.length === 1 && row !== undefined) {
        const years = [...(row.election_years ?? [])].sort((a, b) => a - b);
        const first = years[0];
        const second = years[1];
        const termYears =
          row.term_years ??
          (first !== undefined && second !== undefined ? second - first : (office.term_years ?? 4));
        if (
          first !== undefined &&
          Number.isInteger(termYears) &&
          termYears >= 1 &&
          termYears <= 15
        ) {
          derivedCycles.set(office.slug, {
            first,
            every: termYears,
            citation: {
              citation: 'Virginia Department of Elections local election schedule',
              sourceUrl: row.source_url,
              quote: row.quote.slice(0, 2000),
              validFrom: row.read_on,
              validTo: null,
            },
            result_key: null,
            checked_at: input.checkedAt,
            basis: 'page',
          });
          cycled += 1;
        }
      }
    }

    return office;
  });

  const nextRefs =
    refPatchBySlug.size === 0
      ? input.officeRefs
      : input.officeRefs.map((ref) => {
          const patch = refPatchBySlug.get(ref.slug);
          if (patch === undefined) return ref;
          return OfficeRefRowSchema.parse({
            ...ref,
            stagger: [...patch.stagger],
            term_years: ref.term_years ?? patch.termYears,
          });
        });

  return {
    offices: nextOffices,
    officeRefs: nextRefs,
    derivedCycles,
    updatedSlugs,
    staggered,
    cycled,
  };
}
