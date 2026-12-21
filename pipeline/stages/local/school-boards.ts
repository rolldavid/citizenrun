import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import type { BodyMemberRow } from './bodies.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';

// Exact unnumbered, district-wide templates. Do not conflate, for example,
// "District 123 Board of Education" with a position numbered 123. A ward or
// position named by a roster never uses this route.
const boards = new Map<string, readonly [string, string, number, string]>([
  ['IL', ['17', 'board-of-education', 7, 'Board of Education']],
  ['OH', ['39', 'board-of-education', 5, 'Board of Education']],
  ['MO', ['29', 'board-of-education', 7, 'Board of Education']],
  ['IA', ['19', 'school-board', 5, 'Board of Directors']],
  ['PA', ['42', 'school-directors', 9, 'Board of School Directors']],
]);
export function schoolBoardOffice(
  state: string,
  ref: OfficeRefRow,
  row: BOffice | undefined,
  unit: BJurisdiction | undefined,
) {
  const rule = boards.get(state);
  if (
    !rule ||
    ref.party !== null ||
    ref.stagger_group !== null ||
    ref.office_type_id !== 'school-board' ||
    ref.jurisdiction_kind !== 'school_district' ||
    ref.origin !== 's04-expand' ||
    ref.template_key !== rule[1] ||
    ref.body_size !== rule[2] ||
    ref.seats !== rule[2] ||
    ref.template_seats !== rule[2] ||
    !/^tiger:(?:elsd|scsd|unsd):\d{7}$/.test(ref.district_key) ||
    ref.district_key.slice(-7, -5) !== rule[0] ||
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
    row.title !== unit.name + ' ' + rule[3]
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
