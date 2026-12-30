import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { stateByCode } from '../../lib/states.ts';
import {
  isTxMilitarySchoolDistrict,
  isTxStateManagedSchoolDistrict,
} from '../../sources/tx-state-managed-school-districts.ts';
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
    isTxStateManagedSchoolDistrict({ state, unitName: unit.name }) ||
    isTxMilitarySchoolDistrict({ state, unitName: unit.name })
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

const TX_TEA_DIRECTORIES: ReadonlySet<string> = new Set(['tx-tea-school-boards', 'tx-askted']);

export type TxSchoolHoldingSummary = {
  readonly officeKey: string;
  readonly directory?: string | undefined;
  readonly name: string;
  readonly first: string | null;
  readonly last: string | null;
  readonly termEnd: string | null;
  readonly termEndedOn?: string | null | undefined;
};

function trusteeMatchKey(first: string | null, last: string | null, full: string): string | null {
  if (first !== null && last !== null) {
    return nameKey(first, last);
  }
  const parts = full
    .trim()
    .replace(/[.,]/gu, ' ')
    .split(/\s+/u)
    .filter((p) => p !== '');
  if (parts.length < 2) return null;
  return nameKey(parts[0] ?? '', parts.at(-1) ?? '');
}

/**
 * Texas school board page override: when a Texas school district's own board page names a full
 * board (exact seat count matching `seats`) with at least 2 known trustees matching the state TEA
 * list, and the state TEA list is either short (missing trustees) or ended (`termEnd < today` or
 * `termEndedOn` set), accepts the full board page to replace the short/ended TEA list.
 * Strictly excludes the 3 military-reservation boards (Randolph Field, Lackland, Fort Sam Houston)
 * and all TEA state-managed boards.
 */
export function txSchoolBoardPageOverrides(input: {
  readonly state: string;
  readonly today: string;
  readonly rows: readonly BodyMemberRow[];
  readonly seats: ReadonlyMap<string, number>;
  readonly existing: readonly { office_key: string; until: string | null }[];
  readonly vacancies: readonly { office_key: string }[];
  readonly holdings: readonly TxSchoolHoldingSummary[];
  readonly unitNameByOffice: ReadonlyMap<string, string>;
}): {
  readonly overrideMembers: BodyMemberRow[];
  readonly replacedOfficeKeys: ReadonlySet<string>;
} {
  if (input.state !== 'TX' || input.rows.length === 0) {
    return { overrideMembers: [], replacedOfficeKeys: new Set() };
  }

  const activeExisting = new Set(
    input.existing.filter((h) => h.until === null).map((h) => h.office_key),
  );
  const vacantOffices = new Set(input.vacancies.map((v) => v.office_key));

  const pageByOffice = new Map<string, BodyMemberRow[]>();
  for (const row of input.rows) {
    if (row.family !== 'school_board') continue;
    const list = pageByOffice.get(row.office_key);
    if (list === undefined) pageByOffice.set(row.office_key, [row]);
    else list.push(row);
  }

  const holdingsByOffice = new Map<string, TxSchoolHoldingSummary[]>();
  for (const h of input.holdings) {
    const list = holdingsByOffice.get(h.officeKey);
    if (list === undefined) holdingsByOffice.set(h.officeKey, [h]);
    else list.push(h);
  }

  const overrideMembers: BodyMemberRow[] = [];
  const replacedOfficeKeys = new Set<string>();

  for (const [officeKey, pageMembers] of pageByOffice) {
    const expectedSeats = input.seats.get(officeKey);
    if (expectedSeats === undefined || pageMembers.length !== expectedSeats) continue;
    if (activeExisting.has(officeKey) || vacantOffices.has(officeKey)) continue;

    const unitName = input.unitNameByOffice.get(officeKey) ?? null;
    if (
      isTxMilitarySchoolDistrict({ state: 'TX', unitName }) ||
      isTxStateManagedSchoolDistrict({ state: 'TX', unitName })
    ) {
      continue;
    }

    const existingHoldings = holdingsByOffice.get(officeKey);
    if (existingHoldings === undefined || existingHoldings.length === 0) continue;
    // Override only when the existing holdings for this school board come from the state TEA list.
    if (
      !existingHoldings.every(
        (h) => h.directory !== undefined && TX_TEA_DIRECTORIES.has(h.directory),
      )
    ) {
      continue;
    }

    const isShort = existingHoldings.length < expectedSeats;
    const isEnded = existingHoldings.some(
      (h) =>
        (h.termEndedOn !== undefined && h.termEndedOn !== null) ||
        (h.termEnd !== null && h.termEnd < input.today),
    );
    if (!isShort && !isEnded) continue;

    const pageKeys = new Set<string>();
    for (const m of pageMembers) {
      const k = trusteeMatchKey(m.first_name, m.last_name, m.name);
      if (k !== null) pageKeys.add(k);
    }
    // Require unique identifiable trustees covering the entire board.
    if (pageKeys.size !== expectedSeats) continue;

    const knownKeys = new Set<string>();
    for (const h of existingHoldings) {
      const k = trusteeMatchKey(h.first, h.last, h.name);
      if (k !== null) knownKeys.add(k);
    }

    let matchCount = 0;
    for (const k of knownKeys) {
      if (pageKeys.has(k)) matchCount += 1;
    }
    if (matchCount < 2) continue;

    replacedOfficeKeys.add(officeKey);
    overrideMembers.push(...pageMembers);
  }

  return { overrideMembers, replacedOfficeKeys };
}
