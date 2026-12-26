import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { stateByCode } from '../../lib/states.ts';
import { isTxStateManagedSchoolDistrict } from '../../sources/tx-state-managed-school-districts.ts';
import type { BodyMemberRow } from './bodies.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';

// Exact unnumbered, district-wide templates across all 50 states. Do not conflate,
// for example, "District 123 Board of Education" with a position numbered 123. A
// ward, trustee area, officer post or numbered position never uses this route.
const OFFICER_OR_SEAT_TEMPLATE =
  /(?:president|chair|vice|clerk|secretary|treasurer|trustee-area|ward|zone|subdistrict|district-\d|seat-\d|position-\d)/i;
const BOARD_SUFFIX =
  /^(?:(?:Regional )?School Board(?: Member)?|Board of (?:Education|School Directors|Directors|Trustees|School Trustees|School Commissioners)(?: Member)?|Governing Board(?: Member)?|School Committee(?: Member)?|School (?:Trustee|Director)|Board Member|Trustee|Director)$/u;

export function schoolBoardOffice(
  state: string,
  ref: OfficeRefRow,
  row: BOffice | undefined,
  unit: BJurisdiction | undefined,
) {
  let fips: string;
  try {
    fips = stateByCode(state).fips;
  } catch {
    return false;
  }
  if (
    ref.party !== null ||
    ref.stagger_group !== null ||
    ref.office_type_id !== 'school-board' ||
    ref.jurisdiction_kind !== 'school_district' ||
    ref.origin !== 's04-expand' ||
    ref.template_key === null ||
    OFFICER_OR_SEAT_TEMPLATE.test(ref.template_key) ||
    ref.seats < 3 ||
    ref.seats > 15 ||
    ref.body_size !== ref.seats ||
    ref.template_seats !== ref.seats ||
    !/^tiger:(?:elsd|scsd|unsd):\d{7}$/.test(ref.district_key) ||
    ref.district_key.slice(-7, -5) !== fips ||
    !unit?.census_active ||
    unit.source_key !== ref.jurisdiction_key ||
    unit.state !== state ||
    unit.kind !== 'school_district' ||
    !row ||
    row.source_key !== ref.slug ||
    row.slug !== ref.slug ||
    row.office_type_id !== ref.office_type_id ||
    row.placeholder ||
    row.jurisdiction_key !== ref.jurisdiction_key ||
    row.district_key !== ref.district_key ||
    row.seats !== ref.seats ||
    row.body_size !== ref.body_size ||
    !row.title.startsWith(unit.name + ' ') ||
    !BOARD_SUFFIX.test(row.title.slice(unit.name.length + 1)) ||
    isTxStateManagedSchoolDistrict({ state, unitName: unit.name })
  )
    return false;
  return true;
}

// A fresh list may fill a previously empty board. An existing holder, a
// vacancy, competing page evidence or a second body prevents that whole
// group from entering the normal roster merge.
export function unoccupiedSchoolBoards(
  rows: readonly BodyMemberRow[],
  seats: ReadonlyMap<string, number>,
  existing: readonly { office_key: string; until: string | null }[],
  vacancies: readonly { office_key: string }[],
  holdings: readonly { officeKey: string }[],
): BodyMemberRow[] {
  if (!rows.length) return [];
  const blocked = new Set([
    ...existing.filter((h) => h.until === null).map((h) => h.office_key),
    ...vacancies.map((v) => v.office_key),
    ...holdings.map((h) => h.officeKey),
  ]);
  const sizes = new Map<string, number>();
  for (const r of rows) sizes.set(r.office_key, (sizes.get(r.office_key) ?? 0) + 1);
  return rows.filter(
    (r) =>
      r.family === 'school_board' &&
      !blocked.has(r.office_key) &&
      sizes.get(r.office_key) === seats.get(r.office_key),
  );
}
