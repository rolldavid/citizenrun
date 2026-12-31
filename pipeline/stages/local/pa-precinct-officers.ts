// Places Pennsylvania precinct election board officers (Judge of Elections and Inspector of
// Elections) from `pa-philadelphia-election-board` and `pa-precinct-officers` onto the expanded
// per-precinct `county-clerk` offices created from the state precinct inventory.
// Enforces Rule 2 (no person may hold both Judge and Inspector in the same precinct), Rule 3
// (strict normalized precinct name match with dissolved/reused precinct rejection), and statutory
// seat caps (1 Judge, 2 Inspectors per precinct under 25 P.S. § 2671).
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { normalizePaPrecinctNameForVtdMatch } from '../../sources/pa-precincts.ts';
import { precinctDistrictKey } from '../../sources/precinct-keys.ts';
import {
  isDissolvedOrReused2025Precinct,
  isPaPrecinctBoardSource,
  normalizeCountyPrecinctLabel,
  type PaBoardRole,
} from '../../sources/state-local-rosters/pa-precinct-officers.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { isRosterReadKept } from './roster-retention.ts';
import type { DirectoryHolder } from './state.ts';

type BoardTarget = {
  readonly unit: string;
  readonly slug: string;
  readonly size: number;
  readonly countyGeoid: string;
  readonly role: PaBoardRole;
  readonly precinctNorm: string;
};

function parseSeatWithOptionalCode(rawSeat: string): {
  readonly precinctRaw: string;
  readonly code: string | null;
} {
  const m = /^(.*?)\s*\[(\d+)\]\s*$/u.exec(rawSeat.trim());
  if (m?.[1] !== undefined && m[2] !== undefined) {
    return { precinctRaw: m[1].trim(), code: m[2] };
  }
  return { precinctRaw: rawSeat.trim(), code: null };
}

function compactPrecinctTokens(normalized: string): string {
  return normalized
    .replace(/\b(?:WARD|DISTRICT|PRECINCT)\b/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function paPrecinctBoardSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key' | 'partisan'>>
  >;
  readonly today: string;
}): Map<DirectoryHolder, { readonly unit: string; readonly slug: string; readonly size: number }> {
  const placed = new Map<
    DirectoryHolder,
    { readonly unit: string; readonly slug: string; readonly size: number }
  >();
  if (!input.refs || !input.records) return placed;

  const paUnits = new Map(
    input.units.filter((u) => u.state === 'PA').map((u) => [u.source_key, u]),
  );

  // Map normalized county/city names (`ADAMS COUNTY`, `PHILADELPHIA`) -> 5-digit county GEOID.
  const countyGeoidByName = new Map<string, string>();
  const exactTargets = new Map<string, BoardTarget | null>();
  const compactTargets = new Map<string, BoardTarget | null>();

  for (const ref of input.refs) {
    if (ref.office_type_id !== 'county-clerk' || !precinctDistrictKey(ref.district_key)) {
      continue;
    }
    const unit = paUnits.get(ref.jurisdiction_key);
    const record = input.records.get(ref.slug);
    const countyGeoid = ref.county_geoid;
    if (
      !unit ||
      !record ||
      record.placeholder ||
      !countyGeoid ||
      !/^42\d{3}$/u.test(countyGeoid) ||
      record.district_key !== ref.district_key
    ) {
      continue;
    }
    const idx = record.title.indexOf(', Precinct ');
    if (idx === -1) continue;
    const head = record.title.slice(0, idx).toLowerCase();
    let role: PaBoardRole | null = null;
    if (head.endsWith('judge of elections') && ref.seats === 1) {
      role = 'judge';
    } else if (head.endsWith('inspector of elections') && ref.seats === 2) {
      role = 'inspector';
    }
    if (role === null) continue;

    const unitNorm = unit.name
      .toUpperCase()
      .replace(/\s+CITY$/u, '')
      .trim();
    countyGeoidByName.set(unitNorm, countyGeoid);
    if (unitNorm.endsWith(' COUNTY')) {
      countyGeoidByName.set(unitNorm.slice(0, -' COUNTY'.length), countyGeoid);
    }

    const precinctText = record.title.slice(idx + ', Precinct '.length);
    const precinctNorm = normalizePaPrecinctNameForVtdMatch(precinctText, { dropMuniKind: true });
    if (precinctNorm === '') continue;

    const target: BoardTarget = {
      unit: unit.source_key,
      slug: ref.slug,
      size: ref.seats,
      countyGeoid,
      role,
      precinctNorm,
    };

    const exactKey = `${countyGeoid}|${role}|${precinctNorm}`;
    exactTargets.set(exactKey, exactTargets.has(exactKey) ? null : target);

    const compactKey = `${countyGeoid}|${role}|${compactPrecinctTokens(precinctNorm)}`;
    compactTargets.set(compactKey, compactTargets.has(compactKey) ? null : target);
  }

  // First pass: resolve each eligible row to its target office.
  type MatchedRow = {
    readonly row: DirectoryHolder;
    readonly target: BoardTarget;
    readonly personKey: string;
  };
  const candidates: MatchedRow[] = [];

  for (const row of input.rows) {
    if (
      !isPaPrecinctBoardSource(row.directory) ||
      !row.name ||
      !row.seat ||
      !row.office_title ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    ) {
      continue;
    }
    const titleLower = row.office_title.toLowerCase();
    const role: PaBoardRole | null = titleLower.includes('judge')
      ? 'judge'
      : titleLower.includes('inspector')
        ? 'inspector'
        : null;
    if (role === null) continue;

    const unitKeyName = row.unit_name
      .toUpperCase()
      .replace(/\s+CITY$/u, '')
      .trim();
    const countyGeoid =
      countyGeoidByName.get(unitKeyName) ??
      countyGeoidByName.get(row.unit_county?.toUpperCase() ?? '');
    if (!countyGeoid) continue;

    const { precinctRaw, code } = parseSeatWithOptionalCode(row.seat);
    const { normalized } = normalizeCountyPrecinctLabel(countyGeoid, precinctRaw);
    if (normalized === '' || isDissolvedOrReused2025Precinct(countyGeoid, normalized, code)) {
      continue;
    }

    const target =
      exactTargets.get(`${countyGeoid}|${role}|${normalized}`) ??
      compactTargets.get(`${countyGeoid}|${role}|${compactPrecinctTokens(normalized)}`) ??
      null;
    if (target === null) continue;

    const pKey = nameKey(row.first, row.last);
    if (!pKey) continue;
    candidates.push({ row, target, personKey: pKey });
  }

  // Rule 2: Record every person placed as Judge of Elections in a precinct so they cannot also
  // hold an Inspector of Elections seat in that same precinct.
  const judgesByPrecinctPerson = new Set<string>();
  const seatCountBySlug = new Map<string, number>();
  const personBySlug = new Set<string>();

  for (const c of candidates) {
    if (c.target.role !== 'judge') continue;
    const count = seatCountBySlug.get(c.target.slug) ?? 0;
    if (count >= c.target.size) continue;
    const slugPerson = `${c.target.slug}|${c.personKey}`;
    if (personBySlug.has(slugPerson)) continue;
    personBySlug.add(slugPerson);
    seatCountBySlug.set(c.target.slug, count + 1);
    judgesByPrecinctPerson.add(`${c.target.countyGeoid}|${c.target.precinctNorm}|${c.personKey}`);
    placed.set(c.row, { unit: c.target.unit, slug: c.target.slug, size: c.target.size });
  }

  for (const c of candidates) {
    if (c.target.role !== 'inspector') continue;
    if (
      judgesByPrecinctPerson.has(`${c.target.countyGeoid}|${c.target.precinctNorm}|${c.personKey}`)
    ) {
      continue;
    }
    const count = seatCountBySlug.get(c.target.slug) ?? 0;
    if (count >= c.target.size) continue;
    const slugPerson = `${c.target.slug}|${c.personKey}`;
    if (personBySlug.has(slugPerson)) continue;
    personBySlug.add(slugPerson);
    seatCountBySlug.set(c.target.slug, count + 1);
    placed.set(c.row, { unit: c.target.unit, slug: c.target.slug, size: c.target.size });
  }

  return placed;
}
