// Shared sole-board seat-label helper for state results contest maps.
//
// When a city, county, school district, or special district holds a single multi-seat board office
// (for example, a 6-seat city council or 5-seat school board without per-ward rows in the template)
// and a results export reports individual ward/district/position/seat/at-large contests, this
// helper places the contest on that sole board while carrying the canonical `seatLabel` through
// the seat-keyed result key so each seat winner is stored independently.
//
// Strictly refuses mismatched boards:
// - If multiple offices exist for the unit and board type (e.g. an at-large office beside ward
//   offices, or distinct ward offices), no fallback is permitted.
// - If the sole office is itself restricted to a specific ward/district/division/seat, no fallback
//   onto a different seat or at-large is permitted.
// - If the sole office is explicitly an at-large board, geographic sub-district contests
//   (ward/district/division/precinct/zone) stay refused.
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice } from '../../../filings/types.ts';

export type ResolvedOfficeWithSeat = {
  readonly officeSlug: string;
  readonly seatLabel: string | null;
};

export type SubDistrictKind =
  'ward' | 'district' | 'seat' | 'position' | 'division' | 'precinct' | 'zone' | 'place' | 'post';

export type SeatLabelSpec =
  | { readonly kind: 'at-large' }
  | {
      readonly kind: SubDistrictKind;
      readonly value: string | number;
      readonly subKind?: 'position' | 'seat' | undefined;
      readonly subValue?: string | number | undefined;
    };

const GEOGRAPHIC_SEAT_KINDS: ReadonlySet<SubDistrictKind> = new Set([
  'ward',
  'district',
  'division',
  'precinct',
  'zone',
]);

const OFFICE_RESTRICTED_SUBDISTRICT_TITLE_RE =
  /(?:,|\s)(?:(?:north|south|east|west|northeast|northwest|southeast|southwest|central)\s+(?:ward|district)|(?:ward|district|subdistrict|division|precinct|zone|seat|position|place|post)\s+(?:no\.?\s*|#\s*)?(?:[a-z0-9]+))$/iu;

const OFFICE_RESTRICTED_SUBDISTRICT_KEY_RE =
  /:(?:ward|district|subdistrict|division|precinct|zone|seat|position|place|post|north|south|east|west|northeast|northwest|southeast|southwest|central)-[a-z0-9-]+$/iu;

const OFFICE_AT_LARGE_TITLE_RE = /(?:,|\s)at[- ]large$/iu;
const OFFICE_AT_LARGE_KEY_RE = /:at-large$/iu;

function cleanSeatToken(raw: string | number): string {
  const str = String(raw).trim().toLowerCase();
  if (/^0+\d+$/u.test(str)) {
    return String(Number(str));
  }
  return str.replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '');
}

/** Formats a canonical lowercase kebab seat label for seat-keyed result keys. */
export function formatSeatLabel(spec: SeatLabelSpec): string {
  if (spec.kind === 'at-large') return 'at-large';
  const mainVal = cleanSeatToken(spec.value);
  const base = `${spec.kind}-${mainVal}`;
  if (spec.subKind !== undefined && spec.subValue !== undefined) {
    const subVal = cleanSeatToken(spec.subValue);
    if (subVal !== '') return `${base}-${spec.subKind}-${subVal}`;
  }
  return base;
}

/**
 * True when `office` carries an explicit sub-district or board-type restriction that conflicts
 * with falling back from `spec` onto `office`.
 */
export function soleBoardRefusesSeat(office: ContestOffice, spec: SeatLabelSpec): boolean {
  const title = normaliseOfficeText(office.title);
  const districtKey = office.districtKey.toLowerCase();

  if (
    OFFICE_RESTRICTED_SUBDISTRICT_TITLE_RE.test(title) ||
    OFFICE_RESTRICTED_SUBDISTRICT_KEY_RE.test(districtKey)
  ) {
    return true;
  }

  const isExplicitAtLargeOffice =
    OFFICE_AT_LARGE_TITLE_RE.test(title) || OFFICE_AT_LARGE_KEY_RE.test(districtKey);
  if (isExplicitAtLargeOffice && spec.kind !== 'at-large' && GEOGRAPHIC_SEAT_KINDS.has(spec.kind)) {
    return true;
  }

  return false;
}

/**
 * Resolves a seat-labeled board contest:
 * 1. If one or more exact seat offices match (`matched`), resolves strictly among `matched` with
 *    `seatLabel: null` (never falling back when exact seat rows exist).
 * 2. Otherwise, when `offices` contains exactly one non-placeholder multi-seat board (`seats > 1`)
 *    and that board does not conflict with `seat`, resolves onto that sole board with its canonical
 *    `seatLabel`.
 */
export function resolveBoardSeat(input: {
  readonly offices: readonly ContestOffice[];
  readonly matched: readonly ContestOffice[];
  readonly seat: SeatLabelSpec;
  readonly pickOne: (candidates: readonly ContestOffice[]) => string | null;
}): ResolvedOfficeWithSeat | null {
  const liveMatched = input.matched.filter((o) => !o.placeholder);
  if (liveMatched.length > 0) {
    const slug = input.pickOne(liveMatched);
    return slug === null ? null : { officeSlug: slug, seatLabel: null };
  }

  const liveAll = input.offices.filter((o) => !o.placeholder);
  const [sole] = liveAll;
  if (liveAll.length !== 1 || sole === undefined || (sole.seats ?? 1) <= 1) {
    return null;
  }
  if (soleBoardRefusesSeat(sole, input.seat)) {
    return null;
  }
  const slug = input.pickOne([sole]);
  return slug === null ? null : { officeSlug: slug, seatLabel: formatSeatLabel(input.seat) };
}
