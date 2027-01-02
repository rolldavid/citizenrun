// Places Pennsylvania precinct election board officers (Judge of Elections and Inspector of
// Elections) from `pa-philadelphia-election-board` and `pa-precinct-officers` onto the expanded
// per-precinct `county-clerk` offices created from the state precinct inventory.
// Enforces Rule 2 (no person may hold both Judge and Inspector in the same precinct), Rule 3
// (strict canonical precinct matching by words, municipality kind, ordinals, and equal numbers,
// never placing two distinct labels on one precinct, and rejecting dissolved/reused precincts),
// and statutory seat caps (1 Judge, 2 Inspectors per precinct under 25 P.S. § 2671).
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { normalizePaPrecinctNameForVtdMatch } from '../../sources/pa-precincts.ts';
import { precinctDistrictKey } from '../../sources/precinct-keys.ts';
import {
  isDissolvedOrReused2025Precinct,
  isPaPrecinctBoardSource,
  municipalityKind,
  normalizeCountyPrecinctLabel,
  type PaBoardRole,
  type PaMunicipalRole,
} from '../../sources/state-local-rosters/pa-precinct-officers.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { isRosterReadKept } from './roster-retention.ts';
import type { DirectoryHolder } from './state.ts';

type MuniKind = 'B' | 'T' | 'C' | null;

type BoardTarget = {
  readonly unit: string;
  readonly slug: string;
  readonly size: number;
  readonly countyGeoid: string;
  readonly districtKey: string;
  readonly role: PaBoardRole;
  readonly kind: MuniKind;
  readonly canon: readonly string[];
  readonly canonKey: string;
};

const ORDINAL_TOKENS: Readonly<Record<string, string>> = {
  FIRST: '1',
  SECOND: '2',
  THIRD: '3',
  FOURTH: '4',
  FIFTH: '5',
  SIXTH: '6',
  SEVENTH: '7',
  EIGHTH: '8',
  NINTH: '9',
  TENTH: '10',
  ELEVENTH: '11',
  TWELFTH: '12',
  I: '1',
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
};

const DIRECTION_TOKENS: Readonly<Record<string, string>> = {
  NE: 'NORTHEAST',
  NW: 'NORTHWEST',
  SE: 'SOUTHEAST',
  SW: 'SOUTHWEST',
  N: 'NORTH',
  S: 'SOUTH',
  E: 'EAST',
  NO: 'NORTH',
  SO: 'SOUTH',
  EA: 'EAST',
  WE: 'WEST',
};

const DROP_TOKENS: ReadonlySet<string> = new Set([
  'WARD',
  'DISTRICT',
  'PRECINCT',
  'PRECT',
  'VOTE',
  'FOR',
  'DIV',
  'DIVISION',
  '0',
]);

const BEAVER_MUNI_NUMBERS: Readonly<Record<string, number>> = {
  AMBRIDGE: 2,
  BADEN: 3,
  'BEAVER FALLS': 5,
  BRIGHTON: 9,
  HARMONY: 27,
  HOPEWELL: 30,
  MIDLAND: 35,
  'NEW BRIGHTON': 37,
  ROCHESTER: 47,
};

/** Canonicalizes a PA precinct label into comparable tokens (ordinals, roman numerals, directions, equal numbers). */
export function canonPaPrecinctTokens(raw: string): readonly string[] {
  const tokens = normalizePaPrecinctNameForVtdMatch(raw, { dropMuniKind: true })
    .replace(/_/gu, ' ')
    .split(' ')
    .filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    let w = tokens[i] ?? '';
    const glued = /^(\d+)(?:W|WD|P|D)$/u.exec(w);
    if (glued?.[1] !== undefined) w = String(Number(glued[1]));
    const ord = ORDINAL_TOKENS[w];
    if (i > 0 && ord !== undefined) w = ord;
    const dir = DIRECTION_TOKENS[w];
    if (dir !== undefined) w = dir;
    if (DROP_TOKENS.has(w)) continue;
    out.push(w);
  }
  return out;
}

/**
 * Applies county-specific label cleanup for counties that print extra markers beside precinct names:
 * - Delaware (42045): `BOR` for borough
 * - Lebanon (42075): trailing precinct code (`Leb 3rd Ward 03`, `Cleona 11`)
 * - Beaver (42007): municipality number printed on lots papers (`AMBRIDGE 2 1`)
 */
export function adjustCountyPrecinctLabel(
  countyGeoid: string,
  label: string,
  kind: MuniKind,
): readonly [string, MuniKind] {
  if (countyGeoid === '42045' && /\bBOR\b/u.test(label)) {
    return [label.replace(/\s*\bBOR\b/u, '').trim(), 'B'];
  }
  if (countyGeoid === '42075') {
    const cleaned = label.replace(/ \d{1,2}$/u, (match, offset: number) =>
      /WARD$|[A-Z]$/u.test(label.slice(0, offset)) ? '' : match,
    );
    return [cleaned, kind];
  }
  if (countyGeoid === '42007') {
    const m = /^([A-Z ]+?) (\d+) (\d+)$/u.exec(label);
    if (
      m?.[1] !== undefined &&
      m[2] !== undefined &&
      m[3] !== undefined &&
      BEAVER_MUNI_NUMBERS[m[1]] === Number(m[2])
    ) {
      return [`${m[1]} ${m[3]}`, kind];
    }
  }
  return [label, kind];
}

function nearWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\d/u.test(a) || /\d/u.test(b)) return false;
  return Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a));
}

function parseSeatWithKindAndCode(rawSeat: string): {
  readonly precinctRaw: string;
  readonly seatKind: MuniKind;
  readonly code: string | null;
} {
  const m = /^(.*?)(?:\s+~([BTC]))?(?:\s*\[(\d+)\])?\s*$/u.exec(rawSeat.trim());
  const precinctRaw = (m?.[1] ?? rawSeat).trim();
  const seatKind = (m?.[2] as 'B' | 'T' | 'C' | undefined) ?? null;
  const code = m?.[3] ?? null;
  return { precinctRaw, seatKind, code };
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
  const targetsByCountyRole = new Map<string, BoardTarget[]>();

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
    const canon = canonPaPrecinctTokens(precinctText);
    if (canon.length === 0) continue;

    const target: BoardTarget = {
      unit: unit.source_key,
      slug: ref.slug,
      size: ref.seats,
      countyGeoid,
      districtKey: ref.district_key,
      role,
      kind: municipalityKind(precinctText),
      canon,
      canonKey: canon.join(' '),
    };

    const bucketKey = `${countyGeoid}|${role}`;
    const list = targetsByCountyRole.get(bucketKey);
    if (list === undefined) targetsByCountyRole.set(bucketKey, [target]);
    else list.push(target);
  }

  // First pass: resolve each eligible row to its unique target office and track distinct labels claiming each precinct.
  type MatchedRow = {
    readonly row: DirectoryHolder;
    readonly target: BoardTarget;
    readonly personKey: string;
  };
  const candidates: MatchedRow[] = [];
  const claimsBySlug = new Map<string, Set<string>>();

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

    const { precinctRaw, seatKind, code } = parseSeatWithKindAndCode(row.seat);
    const { normalized } = normalizeCountyPrecinctLabel(countyGeoid, precinctRaw);
    const normKindMatch = / ~([BTC])$/u.exec(normalized);
    const normKind = (normKindMatch?.[1] as 'B' | 'T' | 'C' | undefined) ?? null;
    const baseNormalized = normKind === null ? normalized : normalized.slice(0, -3);
    if (
      baseNormalized === '' ||
      isDissolvedOrReused2025Precinct(countyGeoid, baseNormalized, code)
    ) {
      continue;
    }

    const [adjustedLabel, kind] = adjustCountyPrecinctLabel(
      countyGeoid,
      baseNormalized,
      seatKind ?? normKind,
    );
    const canon = canonPaPrecinctTokens(adjustedLabel);
    if (canon.length === 0) continue;
    const canonKey = canon.join(' ');

    const targets = targetsByCountyRole.get(`${countyGeoid}|${role}`) ?? [];
    const kindCompatible = (t: BoardTarget): boolean =>
      kind === null || t.kind === null || t.kind === kind;

    // Step 1: exact canonical token sequence match.
    let matched = targets.filter((t) => kindCompatible(t) && t.canonKey === canonKey);
    if (matched.length > 1 && kind !== null) {
      matched = matched.filter((t) => t.kind === kind);
    }

    // Step 2: equal token count with prefix-agreement on words (numbers must be strictly equal).
    if (matched.length === 0) {
      matched = targets.filter(
        (t) =>
          kindCompatible(t) &&
          t.canon.length === canon.length &&
          canon.every((w, i) => nearWord(w, t.canon[i] ?? '')),
      );
      if (matched.length > 1 && kind !== null) {
        matched = matched.filter((t) => t.kind === kind);
      }
    }

    // Step 3: unique strict prefix match when target carries extra distinguishing words.
    if (matched.length === 0) {
      matched = targets.filter(
        (t) =>
          kindCompatible(t) &&
          t.canon.length > canon.length &&
          canon.every((w, i) => w === t.canon[i]),
      );
      if (matched.length > 1 && kind !== null) {
        matched = matched.filter((t) => t.kind === kind);
      }
    }

    if (matched.length !== 1 || matched[0] === undefined) continue;
    const target = matched[0];

    const pKey = nameKey(row.first, row.last);
    if (!pKey) continue;

    const claimSignature = `${canonKey}~${kind ?? ''}`;
    const claimSet = claimsBySlug.get(target.slug);
    if (claimSet === undefined) claimsBySlug.set(target.slug, new Set([claimSignature]));
    else claimSet.add(claimSignature);

    candidates.push({ row, target, personKey: pKey });
  }

  // Second pass: refuse to place if two distinct precinct labels claim the same precinct office;
  // place Judges before Inspectors so Rule 2 holds any same-precinct Judge+Inspector collision.
  const seatedByPrecinctPerson = new Set<string>();
  const seatCountBySlug = new Map<string, number>();

  for (const passRole of ['judge', 'inspector'] as const) {
    for (const c of candidates) {
      if (c.target.role !== passRole) continue;
      if ((claimsBySlug.get(c.target.slug)?.size ?? 0) > 1) continue;
      const precinctPerson = `${c.target.countyGeoid}|${c.target.districtKey}|${c.personKey}`;
      if (seatedByPrecinctPerson.has(precinctPerson)) continue;
      const count = seatCountBySlug.get(c.target.slug) ?? 0;
      if (count >= c.target.size) continue;
      seatCountBySlug.set(c.target.slug, count + 1);
      seatedByPrecinctPerson.add(precinctPerson);
      placed.set(c.row, { unit: c.target.unit, slug: c.target.slug, size: c.target.size });
    }
  }

  for (const [row, target] of paMunicipalElectionSeats(input)) {
    placed.set(row, target);
  }

  return placed;
}

type PaMuniTarget = {
  readonly unit: string;
  readonly slug: string;
  readonly size: number;
  readonly countyGeoid: string;
  readonly role: PaMunicipalRole;
  readonly kind: 'B' | 'T' | 'C' | 'S';
  readonly baseKey: string;
  readonly looseSchoolKey?: string;
};

/** Normalizes a Pennsylvania municipality name for county-scoped election result joins. */
export function normalizePaMunicipalityKey(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/['’]/gu, '')
    .replace(/[.,/-]+/gu, ' ')
    .replace(/\b(?:TOWNSHIP|TWP|TWSP|BOROUGH|BORO|BOR|CITY|MUNICIPALITY|TOWN|CDP|OF)\b/gu, ' ')
    .replace(/\bST\b/gu, 'SAINT')
    .replace(/\bMT\b/gu, 'MOUNT')
    .replace(/\bNO\b/gu, 'NORTH')
    .replace(/\bSO\b/gu, 'SOUTH')
    .replace(/\bN\b/gu, 'NORTH')
    .replace(/\bS\b/gu, 'SOUTH')
    .replace(/\bE\b/gu, 'EAST')
    .replace(/\bW\b/gu, 'WEST')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Normalizes a Pennsylvania school district name for Electionware school-director joins. */
export function normalizePaSchoolDistrictKey(
  raw: string,
  opts: { readonly dropArea?: boolean } = {},
): string {
  let out = raw
    .toUpperCase()
    .replace(/['’]/gu, '')
    .replace(/[.,/-]+/gu, ' ')
    .replace(/\b(?:SCHOOL\s+DISTRICT|PUBLIC\s+SCHOOLS|SCHOOLS|DISTRICT|SD|ASD|AT\s+LARGE)\b/gu, ' ')
    .replace(/\bST\b/gu, 'SAINT')
    .replace(/\bMT\b/gu, 'MOUNT');
  if (opts.dropArea === true) {
    out = out.replace(/\b(?:AREA|CONSOLIDATED|JOINT|UNIFIED|REGIONAL|COUNTY)\b/gu, ' ');
  }
  return out.replace(/\s+/gu, ' ').trim();
}

const GENERIC_SCHOOL_KEYS: ReadonlySet<string> = new Set([
  'CENTRAL',
  'NORTHERN',
  'SOUTHERN',
  'EASTERN',
  'WESTERN',
  'NORTHWESTERN',
  'NORTHEASTERN',
  'SOUTHWESTERN',
  'SOUTHEASTERN',
  'UNION',
  'VALLEY',
  'HIGHLAND',
  'RIVER',
  'COUNTY',
]);

function paMunicipalRoleFromRow(officeTitle: string): PaMunicipalRole | null {
  const low = officeTitle.toLowerCase().trim();
  if (low === 'supervisor' || low === 'board of supervisors') return 'supervisor';
  if (low === 'commissioner' || low === 'board of commissioners') return 'commissioner';
  if (low === 'auditor' || low === 'board of auditors') return 'auditor';
  if (low === 'tax collector') return 'tax_collector';
  if (low === 'council' || low === 'borough council' || low === 'city council') return 'council';
  if (low === 'mayor') return 'mayor';
  if (low === 'school director' || low === 'board of school directors') return 'school_director';
  return null;
}

/**
 * Places Pennsylvania township, borough, city, and school-district November 2025 Electionware
 * ballot winners onto municipal and school offices (`Supervisor`, `Commissioner`, `Auditor`,
 * `Tax Collector`, `Council`, `Mayor`, `School Director`).
 * Disambiguates names printed without a municipality kind word (such as `Franklin`, `Union`,
 * `Washington`) by county, by role-implied kind (`Supervisor`/`Commissioner` -> Township;
 * `Mayor`/`Council` -> Borough/City), and by unique municipality or school-district match within
 * the county; refuses ambiguous collisions.
 */
export function paMunicipalElectionSeats(input: {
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
    input.units
      .filter((u) => u.state === 'PA' && u.census_active === true)
      .map((u) => [u.source_key, u]),
  );

  const countyGeoidByName = new Map<string, string>();
  const targetsByCountyRole = new Map<string, PaMuniTarget[]>();
  const allPaSchoolTargets: PaMuniTarget[] = [];

  for (const ref of input.refs) {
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

    if (unit.kind === 'county' && unit.name.endsWith(' County')) {
      const upper = unit.name.toUpperCase();
      countyGeoidByName.set(upper, countyGeoid);
      countyGeoidByName.set(upper.slice(0, -' COUNTY'.length), countyGeoid);
      continue;
    }

    if (unit.kind === 'school_district') {
      if (
        ref.office_type_id !== 'school-board' ||
        !record.title.startsWith(`${unit.name} `) ||
        record.title.slice(unit.name.length + 1) !== 'Board of School Directors'
      ) {
        continue;
      }
      const baseKey = normalizePaSchoolDistrictKey(unit.name);
      if (baseKey === '') continue;
      const looseSchoolKey = normalizePaSchoolDistrictKey(unit.name, { dropArea: true });
      const target: PaMuniTarget = {
        unit: unit.source_key,
        slug: ref.slug,
        size: ref.seats,
        countyGeoid,
        role: 'school_director',
        kind: 'S',
        baseKey,
        looseSchoolKey,
      };
      const bucketKey = `${countyGeoid}|school_director`;
      const list = targetsByCountyRole.get(bucketKey);
      if (list === undefined) targetsByCountyRole.set(bucketKey, [target]);
      else list.push(target);
      allPaSchoolTargets.push(target);
      continue;
    }

    const isTownship = unit.kind === 'township' && unit.name.endsWith(' township');
    const isBorough =
      unit.kind === 'city' &&
      (unit.name.endsWith(' borough') ||
        unit.name === 'South New Castle CDP' ||
        unit.name === 'Bloomsburg town');
    const isCity =
      unit.kind === 'city' &&
      ((unit.name.endsWith(' city') && unit.name !== 'Philadelphia city') ||
        unit.name.endsWith(' municipality'));
    if (!isTownship && !isBorough && !isCity) continue;

    if (!record.title.startsWith(`${unit.name} `)) continue;
    const expected = record.title.slice(unit.name.length + 1);

    let role: PaMunicipalRole | null = null;
    if (isTownship) {
      if (expected === 'Board of Supervisors' && ref.office_type_id === 'township-board') {
        role = 'supervisor';
      } else if (expected === 'Board of Commissioners' && ref.office_type_id === 'township-board') {
        role = 'commissioner';
      } else if (expected === 'Auditor' && ref.office_type_id === 'township-officer') {
        role = 'auditor';
      } else if (expected === 'Tax Collector' && ref.office_type_id === 'township-officer') {
        role = 'tax_collector';
      }
    } else {
      if (expected === 'Mayor' && ref.office_type_id === 'mayor') {
        role = 'mayor';
      } else if (expected === 'Council' && ref.office_type_id === 'city-council') {
        role = 'council';
      } else if (expected === 'Auditor' && ref.office_type_id === 'city-officer') {
        role = 'auditor';
      } else if (expected === 'Tax Collector' && ref.office_type_id === 'city-officer') {
        role = 'tax_collector';
      }
    }
    if (role === null) continue;

    const kind: 'B' | 'T' | 'C' = isTownship ? 'T' : isBorough ? 'B' : 'C';
    const baseKey = normalizePaMunicipalityKey(unit.name);
    if (baseKey === '') continue;

    const target: PaMuniTarget = {
      unit: unit.source_key,
      slug: ref.slug,
      size: ref.seats,
      countyGeoid,
      role,
      kind,
      baseKey,
    };
    const bucketKey = `${countyGeoid}|${role}`;
    const list = targetsByCountyRole.get(bucketKey);
    if (list === undefined) targetsByCountyRole.set(bucketKey, [target]);
    else list.push(target);
  }

  const seatedBySlugPerson = new Set<string>();
  const seatCountBySlug = new Map<string, number>();

  for (const row of input.rows) {
    if (
      !isPaPrecinctBoardSource(row.directory) ||
      !row.name ||
      !row.office_title ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    ) {
      continue;
    }
    const role = paMunicipalRoleFromRow(row.office_title);
    if (role === null) continue;

    const countyRaw = (row.unit_county ?? '').toUpperCase().trim();
    const countyGeoid =
      countyGeoidByName.get(countyRaw) ??
      countyGeoidByName.get(countyRaw.replace(/\s+COUNTY$/u, ''));
    if (!countyGeoid) continue;

    let target: PaMuniTarget | undefined;
    if (role === 'school_director') {
      const exactKey = normalizePaSchoolDistrictKey(row.unit_name);
      const looseKey = normalizePaSchoolDistrictKey(row.unit_name, { dropArea: true });
      if (exactKey === '' && looseKey === '') continue;
      const countySchools = targetsByCountyRole.get(`${countyGeoid}|school_director`) ?? [];
      let matched = countySchools.filter((t) => t.baseKey === exactKey);
      if (matched.length === 0 && looseKey !== '') {
        matched = countySchools.filter((t) => t.looseSchoolKey === looseKey);
      }
      // Cross-county PA school districts: fall back to a unique statewide exact or specific loose
      // match when the district's primary Census county differs from the reporting county.
      if (matched.length === 0 && exactKey !== '' && !GENERIC_SCHOOL_KEYS.has(exactKey)) {
        const statewideExact = allPaSchoolTargets.filter((t) => t.baseKey === exactKey);
        if (statewideExact.length === 1) {
          matched = statewideExact;
        } else if (
          statewideExact.length === 0 &&
          looseKey !== '' &&
          !GENERIC_SCHOOL_KEYS.has(looseKey) &&
          (looseKey.includes(' ') || looseKey.length >= 8)
        ) {
          const statewideLoose = allPaSchoolTargets.filter((t) => t.looseSchoolKey === looseKey);
          if (statewideLoose.length === 1) matched = statewideLoose;
        }
      }
      if (matched.length !== 1) continue;
      target = matched[0];
    } else {
      const seatHint = row.seat?.trim() ?? '';
      const explicitKind: MuniKind =
        seatHint === '~B'
          ? 'B'
          : seatHint === '~T'
            ? 'T'
            : seatHint === '~C'
              ? 'C'
              : municipalityKind(row.unit_name);

      const baseKey = normalizePaMunicipalityKey(row.unit_name);
      if (baseKey === '') continue;

      // Hold Sandy Township (Clearfield County), which merged into DuBois in January 2026.
      if (countyGeoid === '42033' && baseKey === 'SANDY' && explicitKind !== 'B') continue;

      const targets = targetsByCountyRole.get(`${countyGeoid}|${role}`) ?? [];
      let matched = targets.filter((t) => t.baseKey === baseKey);

      if (explicitKind !== null) {
        matched = matched.filter((t) => t.kind === explicitKind);
      } else if (role === 'supervisor' || role === 'commissioner') {
        // Only townships have Supervisors (Second Class) or Township Commissioners (First Class).
        matched = matched.filter((t) => t.kind === 'T');
      } else if (role === 'mayor' || role === 'council') {
        // Second Class townships do not have a Mayor or Council.
        matched = matched.filter((t) => t.kind === 'B' || t.kind === 'C');
      }

      if (matched.length !== 1) continue;
      target = matched[0];
    }

    if (target === undefined) continue;

    const pKey = nameKey(row.first, row.last);
    if (!pKey) continue;
    const dedupe = `${target.slug}|${pKey}`;
    if (seatedBySlugPerson.has(dedupe)) continue;

    const count = seatCountBySlug.get(target.slug) ?? 0;
    if (count >= target.size) continue;
    seatCountBySlug.set(target.slug, count + 1);
    seatedBySlugPerson.add(dedupe);
    placed.set(row, { unit: target.unit, slug: target.slug, size: target.size });
  }

  return placed;
}
