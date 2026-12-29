// Placement helper for the suburban Cook County Clerk elected-officials JSON feed
// (`il-cook-clerk-officials`).
//
// Design rules:
// 1. County-first unit matching: matches inside Cook County (17031) first; townships are strictly
//    locked to Cook County so namesakes (Hanover, Maine, Riverside, Worth) never land on downstate
//    counties. Multi-county suburban municipalities, park districts, public library districts,
//    fire protection districts, and school districts fall back to Cook's five bordering collar
//    counties only when no Cook unit matches and the collar-county match is unique.
// 2. Kind-first isolation: special districts (park, library, fire) never match municipalities or
//    townships, and municipal/township `Library Trustee` rows are always rejected.
// 3. Stagger-aware city ward placement: when a city ward has two single-seat staggered alderperson
//    offices (e.g., one up in 2027 and one up in 2029), uses the row's computed next-vote year
//    against `ref.stagger` to pick the matching half of the ward.
// 4. Partial boards load cleanly: accepts any board with `1 <= uniqueHolders <= ref.seats` so a
//    vacancy on a board never drops sitting members, while still refusing over-full boards
//    (`uniqueHolders > ref.seats`) fail-closed.
// 5. Strict expiration guard: refuses any row lacking a valid ISO `term_end` strictly after
//    `today`, and enforces the standard roster retention window.
import { IsoDateSchema, nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { IL_COOK_CLERK_OFFICIALS } from '../../sources/state-local-rosters/il-cook-clerk.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { isRosterReadKept } from './roster-retention.ts';
import type { DirectoryHolder } from './state.ts';

export type CookClerkPlacementTarget = {
  readonly slug: string;
  readonly unit: string;
  readonly seats: number;
};

const COOK_COUNTY_GEOID = '17031';
const COOK_COLLAR_GEOIDS: ReadonlySet<string> = new Set([
  '17043', // DuPage
  '17089', // Kane
  '17097', // Lake
  '17111', // McHenry
  '17197', // Will
]);

const WARD_RE = /\bward\s+#?(\d+[a-z]?)\b/iu;

function normalizeBase(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bste\.?\s+/gu, 'sainte ')
    .replace(/\b(\d+)\s+1\/2\b/gu, '$1.5')
    .replace(/\b(\d+)-5\b/gu, '$1.5')
    .replace(/[-/.,]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizeMunicipalUnit(unitName: string): {
  readonly kind: 'city' | 'village' | 'town';
  readonly stem: string;
} | null {
  if (unitName.endsWith(' village')) {
    return { kind: 'village', stem: normalizeBase(unitName.slice(0, -' village'.length)) };
  }
  if (unitName.endsWith(' city')) {
    return { kind: 'city', stem: normalizeBase(unitName.slice(0, -' city'.length)) };
  }
  if (unitName.endsWith(' town')) {
    return { kind: 'town', stem: normalizeBase(unitName.slice(0, -' town'.length)) };
  }
  return null;
}

function normalizeTownshipUnit(unitName: string): string | null {
  if (!unitName.endsWith(' township')) return null;
  return normalizeBase(unitName.slice(0, -' township'.length));
}

function normalizeParkName(raw: string): string {
  return normalizeBase(raw).replace(/\bpark\s+park\s+district\b/gu, 'park district');
}

function normalizeLibraryName(raw: string): string {
  return normalizeBase(raw)
    .replace(/\bpublic\s+library\s+district\b/gu, 'library district')
    .replace(/\bdistrict\s+library\b/gu, 'library district');
}

function normalizeFireName(raw: string): string {
  return normalizeBase(raw);
}

function schoolDistrictNumber(raw: string): string | null {
  const normalized = normalizeBase(raw);
  const match = /\b(\d+(?:\.5)?)\s*$/u.exec(normalized);
  return match?.[1] ?? null;
}

const SCHOOL_GENERIC_WORDS = new Set([
  'school',
  'district',
  'community',
  'consolidated',
  'elementary',
  'high',
  'township',
  'unit',
  'public',
  'grade',
  'county',
  'sd',
  'esd',
  'hsd',
  'ccsd',
  'cusd',
  'chsd',
  'thsd',
  'and',
  'of',
  'the',
]);

function schoolDistinctiveTokens(raw: string): readonly string[] {
  return normalizeBase(raw)
    .split(' ')
    .filter(
      (tok) => tok.length >= 2 && !/^\d+(?:\.5)?$/u.test(tok) && !SCHOOL_GENERIC_WORDS.has(tok),
    );
}

function wardNumberOf(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = WARD_RE.exec(text);
  return match?.[1]?.toLowerCase() ?? null;
}

function rowNextVoteYear(row: DirectoryHolder): number | null {
  if (row.term_end === null || !IsoDateSchema.safeParse(row.term_end).success) return null;
  const endYear = Number.parseInt(row.term_end.slice(0, 4), 10);
  if (!Number.isInteger(endYear)) return null;
  if (row.unit_kind === 'township' && row.office_title === 'Assessor') {
    return endYear - 1;
  }
  return endYear;
}

function staggerMatchesYear(ref: OfficeRefRow, nextVoteYear: number): boolean {
  if (ref.stagger.length === 0) return false;
  return ref.stagger.some((entry) => {
    if (entry.every <= 0) return false;
    const diff = nextVoteYear - entry.first;
    return diff >= 0 && diff % entry.every === 0;
  });
}

type IndexedOffice = {
  readonly ref: OfficeRefRow;
  readonly unit: BJurisdiction;
  readonly office: Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>;
  readonly inCook: boolean;
};

type WardPairMatch = {
  readonly kind: 'dual_ward_pair';
  readonly pairKey: string;
  readonly offices: readonly [IndexedOffice, IndexedOffice];
};

function addBucket<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

function pickCountyScoped(
  candidates: readonly IndexedOffice[] | undefined,
  allowCollarFallback: boolean,
): readonly IndexedOffice[] {
  if (candidates === undefined || candidates.length === 0) return [];
  const inCook = candidates.filter((c) => c.inCook);
  if (inCook.length > 0) return inCook;
  if (!allowCollarFallback) return [];
  return candidates;
}

function pickUniqueUnitOffices(
  candidates: readonly IndexedOffice[],
): readonly IndexedOffice[] | null {
  if (candidates.length === 0) return null;
  const units = new Set(candidates.map((c) => c.unit.source_key));
  if (units.size !== 1) return null;
  return candidates;
}

/**
 * Places suburban Cook County Clerk JSON feed rows onto verified Illinois offices inside Cook
 * County (with unique collar-county fallback for multi-county suburban units).
 */
export function ilCookClerkSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly today: string;
  readonly existingHolderKeysByOffice?: ReadonlyMap<string, string>;
}): Map<DirectoryHolder, CookClerkPlacementTarget> {
  const placed = new Map<DirectoryHolder, CookClerkPlacementTarget>();
  if (!input.refs || !input.records || !IsoDateSchema.safeParse(input.today).success) {
    return placed;
  }

  const cookRows = input.rows.filter((r) => r.directory === IL_COOK_CLERK_OFFICIALS.key);
  if (cookRows.length === 0) return placed;

  const unitsByKey = new Map(
    input.units
      .filter((u) => u.state === 'IL' && u.census_active === true)
      .map((u) => [u.source_key, u]),
  );

  // Index eligible Cook + collar-county offices by kind and lookup keys.
  const muniByKey = new Map<string, IndexedOffice[]>();
  const muniWardByKey = new Map<string, IndexedOffice[]>();
  const muniHasWardOffices = new Set<string>();
  const townshipByKey = new Map<string, IndexedOffice[]>();
  const parkByName = new Map<string, IndexedOffice[]>();
  const libraryByName = new Map<string, IndexedOffice[]>();
  const fireByName = new Map<string, IndexedOffice[]>();
  const schoolByName = new Map<string, IndexedOffice[]>();
  const schoolByNumber = new Map<string, IndexedOffice[]>();

  for (const ref of input.refs) {
    const geoid = ref.county_geoid;
    if (!geoid || (geoid !== COOK_COUNTY_GEOID && !COOK_COLLAR_GEOIDS.has(geoid))) continue;
    const unit = unitsByKey.get(ref.jurisdiction_key);
    if (!unit || unit.kind !== ref.jurisdiction_kind) continue;
    const office = input.records.get(ref.slug);
    if (!office || office.placeholder) continue;
    if (office.district_key !== undefined && office.district_key !== ref.district_key) continue;

    const item: IndexedOffice = {
      ref,
      unit,
      office,
      inCook: geoid === COOK_COUNTY_GEOID,
    };

    if (unit.kind === 'city') {
      const parsedUnit = normalizeMunicipalUnit(unit.name);
      if (parsedUnit === null) continue;
      if (ref.office_type_id === 'mayor') {
        addBucket(muniByKey, `${parsedUnit.kind}|${parsedUnit.stem}|mayor`, item);
      } else if (ref.office_type_id === 'city-officer') {
        if ((ref.template_key?.includes('clerk') ?? false) || /\bclerk\b/iu.test(office.title)) {
          addBucket(muniByKey, `${parsedUnit.kind}|${parsedUnit.stem}|clerk`, item);
        } else if (
          (ref.template_key?.includes('treasurer') ?? false) ||
          /\btreasurer\b/iu.test(office.title)
        ) {
          addBucket(muniByKey, `${parsedUnit.kind}|${parsedUnit.stem}|treasurer`, item);
        }
      } else if (ref.office_type_id === 'city-council') {
        const ward = wardNumberOf(office.title);
        if (ward !== null) {
          muniHasWardOffices.add(`${parsedUnit.kind}|${parsedUnit.stem}`);
          addBucket(muniWardByKey, `${parsedUnit.kind}|${parsedUnit.stem}|ward:${ward}`, item);
        } else {
          addBucket(muniByKey, `${parsedUnit.kind}|${parsedUnit.stem}|council`, item);
        }
      }
      continue;
    }

    if (unit.kind === 'township') {
      if (!item.inCook) continue;
      const stem = normalizeTownshipUnit(unit.name);
      if (stem === null) continue;
      if (
        ref.office_type_id === 'township-board' &&
        ref.seats === 1 &&
        /\bsupervisor\b/iu.test(office.title)
      ) {
        addBucket(townshipByKey, `${stem}|supervisor`, item);
      } else if (ref.office_type_id === 'township-board' && ref.seats > 1) {
        addBucket(townshipByKey, `${stem}|trustee`, item);
      } else if (ref.office_type_id === 'township-officer' && /\bclerk\b/iu.test(office.title)) {
        addBucket(townshipByKey, `${stem}|clerk`, item);
      } else if (
        ref.office_type_id === 'township-officer' &&
        /\bhighway\s+commissioner\b/iu.test(office.title)
      ) {
        addBucket(townshipByKey, `${stem}|highway_commissioner`, item);
      } else if (
        ref.office_type_id === 'township-officer' &&
        /\bcollector\b/iu.test(office.title)
      ) {
        addBucket(townshipByKey, `${stem}|collector`, item);
      } else if (ref.office_type_id === 'county-assessor' && /\bassessor\b/iu.test(office.title)) {
        addBucket(townshipByKey, `${stem}|assessor`, item);
      }
      continue;
    }

    if (unit.kind === 'special_district') {
      const lowerTitle = office.title.toLowerCase();
      const lowerUnit = unit.name.toLowerCase();
      if (
        ref.template_key === 'library-trustees' ||
        (lowerUnit.includes('library') && lowerTitle.includes('trustees'))
      ) {
        addBucket(libraryByName, normalizeLibraryName(unit.name), item);
      } else if (
        ref.template_key === 'park-commissioners' ||
        (lowerUnit.includes('park district') && lowerTitle.includes('commissioners'))
      ) {
        addBucket(parkByName, normalizeParkName(unit.name), item);
      } else if (lowerUnit.includes('fire') && lowerTitle.includes('trustees')) {
        addBucket(fireByName, normalizeFireName(unit.name), item);
      }
      continue;
    }

    if (unit.kind === 'school_district' && ref.office_type_id === 'school-board') {
      addBucket(schoolByName, normalizeBase(unit.name), item);
      const num = schoolDistrictNumber(unit.name);
      if (num !== null) {
        addBucket(schoolByNumber, num, item);
      }
    }
  }

  function resolveOfficeForRow(row: DirectoryHolder): IndexedOffice | WardPairMatch | null {
    const title = row.office_title ?? '';
    const titleLower = title.toLowerCase();

    // Defense-in-depth: never place village/township Library Trustee rows.
    if (titleLower === 'library trustee') return null;

    if (row.unit_kind === 'city' || row.unit_kind === 'village' || row.unit_kind === 'town') {
      const stem = normalizeBase(row.unit_name);
      if (titleLower === 'mayor' || titleLower === 'president') {
        const list = pickUniqueUnitOffices(
          pickCountyScoped(muniByKey.get(`${row.unit_kind}|${stem}|mayor`), true),
        );
        return list?.length === 1 ? (list[0] ?? null) : null;
      }
      if (titleLower === 'clerk') {
        const list = pickUniqueUnitOffices(
          pickCountyScoped(muniByKey.get(`${row.unit_kind}|${stem}|clerk`), true),
        );
        return list?.length === 1 ? (list[0] ?? null) : null;
      }
      if (titleLower === 'treasurer') {
        const list = pickUniqueUnitOffices(
          pickCountyScoped(muniByKey.get(`${row.unit_kind}|${stem}|treasurer`), true),
        );
        return list?.length === 1 ? (list[0] ?? null) : null;
      }
      if (
        titleLower === 'alderperson' ||
        titleLower === 'council member' ||
        titleLower === 'trustee'
      ) {
        const ward = wardNumberOf(row.seat);
        if (ward !== null) {
          const wardCandidates = pickUniqueUnitOffices(
            pickCountyScoped(muniWardByKey.get(`${row.unit_kind}|${stem}|ward:${ward}`), true),
          );
          if (wardCandidates !== null && wardCandidates.length > 0) {
            if (wardCandidates.length === 1) return wardCandidates[0] ?? null;
            // Multiple staggered offices for this ward: pick the half matching nextVoteYear when stagger is configured.
            if (wardCandidates.some((c) => c.ref.stagger.length > 0)) {
              const nextVoteYear = rowNextVoteYear(row);
              if (nextVoteYear === null) return null;
              const byStagger = wardCandidates.filter((c) =>
                staggerMatchesYear(c.ref, nextVoteYear),
              );
              return byStagger.length === 1 ? (byStagger[0] ?? null) : null;
            }
            // When two single-seat ward halves have no stagger rhythm, pair them deterministically
            // onto the two sorted slugs just as the ward-pair page proof does.
            if (wardCandidates.length === 2 && wardCandidates.every((c) => c.ref.seats === 1)) {
              const sorted = [...wardCandidates].sort((a, b) =>
                a.ref.slug < b.ref.slug ? -1 : a.ref.slug > b.ref.slug ? 1 : 0,
              );
              const first = sorted[0];
              const second = sorted[1];
              if (first !== undefined && second !== undefined) {
                return {
                  kind: 'dual_ward_pair',
                  pairKey: `${first.ref.slug}|${second.ref.slug}`,
                  offices: [first, second],
                };
              }
            }
            return null;
          }
          if (muniHasWardOffices.has(`${row.unit_kind}|${stem}`)) return null;
          const boardFallback = pickUniqueUnitOffices(
            pickCountyScoped(muniByKey.get(`${row.unit_kind}|${stem}|council`), true),
          );
          return boardFallback?.length === 1 && (boardFallback[0]?.ref.seats ?? 0) > 1
            ? (boardFallback[0] ?? null)
            : null;
        }
        const atLarge = pickUniqueUnitOffices(
          pickCountyScoped(muniByKey.get(`${row.unit_kind}|${stem}|council`), true),
        );
        return atLarge?.length === 1 ? (atLarge[0] ?? null) : null;
      }
      return null;
    }

    if (row.unit_kind === 'township') {
      const stem = normalizeBase(row.unit_name);
      const roleKey =
        titleLower === 'supervisor'
          ? 'supervisor'
          : titleLower === 'clerk'
            ? 'clerk'
            : titleLower === 'assessor'
              ? 'assessor'
              : titleLower === 'highway commissioner'
                ? 'highway_commissioner'
                : titleLower === 'trustee'
                  ? 'trustee'
                  : titleLower === 'collector'
                    ? 'collector'
                    : null;
      if (roleKey === null) return null;
      const list = pickUniqueUnitOffices(
        pickCountyScoped(townshipByKey.get(`${stem}|${roleKey}`), false),
      );
      return list?.length === 1 ? (list[0] ?? null) : null;
    }

    if (row.unit_kind === 'special_district') {
      const lowerUnit = row.unit_name.toLowerCase();
      if (lowerUnit.includes('library')) {
        const list = pickUniqueUnitOffices(
          pickCountyScoped(libraryByName.get(normalizeLibraryName(row.unit_name)), true),
        );
        return list?.length === 1 ? (list[0] ?? null) : null;
      }
      if (lowerUnit.includes('park district')) {
        const list = pickUniqueUnitOffices(
          pickCountyScoped(parkByName.get(normalizeParkName(row.unit_name)), true),
        );
        return list?.length === 1 ? (list[0] ?? null) : null;
      }
      if (lowerUnit.includes('fire')) {
        const list = pickUniqueUnitOffices(
          pickCountyScoped(fireByName.get(normalizeFireName(row.unit_name)), true),
        );
        return list?.length === 1 ? (list[0] ?? null) : null;
      }
      return null;
    }

    if (row.unit_kind === 'school_district') {
      const exactList = pickUniqueUnitOffices(
        pickCountyScoped(schoolByName.get(normalizeBase(row.unit_name)), true),
      );
      if (exactList?.length === 1) return exactList[0] ?? null;

      const num = schoolDistrictNumber(row.unit_name);
      if (num === null) return null;
      const allByNum = schoolByNumber.get(num) ?? [];
      if (allByNum.length === 0) return null;

      // Always prefer distinctive name-token agreement before falling back to number-only match
      // so a collar-county district (e.g., Elmhurst 205) never lands on a Cook district with the
      // same number (Thornton 205).
      const rowTokens = new Set(schoolDistinctiveTokens(row.unit_name));
      if (rowTokens.size > 0) {
        const tokenMatched = allByNum.filter((cand) => {
          const candTokens = schoolDistinctiveTokens(cand.unit.name);
          return candTokens.some((tok) => rowTokens.has(tok));
        });
        const uniqueToken = pickUniqueUnitOffices(pickCountyScoped(tokenMatched, true));
        if (uniqueToken?.length === 1) return uniqueToken[0] ?? null;
        return null;
      }

      const scopedByNum = pickCountyScoped(allByNum, true);
      return scopedByNum.length === 1 ? (scopedByNum[0] ?? null) : null;
    }

    return null;
  }

  const grouped = new Map<
    string,
    { target: CookClerkPlacementTarget; byPerson: Map<string, DirectoryHolder> }
  >();
  const dualWardPairs = new Map<
    string,
    {
      offices: readonly [IndexedOffice, IndexedOffice];
      byPerson: Map<string, DirectoryHolder>;
    }
  >();

  for (const row of cookRows) {
    if (
      row.name === null ||
      row.term_end === null ||
      !IsoDateSchema.safeParse(row.term_end).success ||
      row.term_end <= input.today ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    ) {
      continue;
    }
    const personKey = nameKey(row.first, row.last);
    if (personKey === null) continue;

    const matched = resolveOfficeForRow(row);
    if (matched === null) continue;

    if ('kind' in matched) {
      const pair = dualWardPairs.get(matched.pairKey) ?? {
        offices: matched.offices,
        byPerson: new Map<string, DirectoryHolder>(),
      };
      if (!pair.byPerson.has(personKey)) {
        pair.byPerson.set(personKey, row);
      }
      dualWardPairs.set(matched.pairKey, pair);
      continue;
    }

    const singleOffice: IndexedOffice = matched;
    const slug = singleOffice.ref.slug;
    const entry = grouped.get(slug) ?? {
      target: {
        slug,
        unit: singleOffice.unit.source_key,
        seats: singleOffice.ref.seats,
      },
      byPerson: new Map<string, DirectoryHolder>(),
    };
    if (!entry.byPerson.has(personKey)) {
      entry.byPerson.set(personKey, row);
    }
    grouped.set(slug, entry);
  }

  for (const { target, byPerson } of grouped.values()) {
    // Accept partial boards (1..seats) so a vacant seat never drops sitting members,
    // while refusing over-full boards (> seats) fail-closed.
    if (byPerson.size === 0 || byPerson.size > target.seats) continue;
    for (const row of byPerson.values()) {
      placed.set(row, target);
    }
  }

  for (const {
    offices: [officeA, officeB],
    byPerson,
  } of dualWardPairs.values()) {
    if (byPerson.size === 0 || byPerson.size > 2) continue;
    const targetA: CookClerkPlacementTarget = {
      slug: officeA.ref.slug,
      unit: officeA.unit.source_key,
      seats: officeA.ref.seats,
    };
    const targetB: CookClerkPlacementTarget = {
      slug: officeB.ref.slug,
      unit: officeB.unit.source_key,
      seats: officeB.ref.seats,
    };
    const existingA = input.existingHolderKeysByOffice?.get(officeA.ref.slug);
    const existingB = input.existingHolderKeysByOffice?.get(officeB.ref.slug);
    const sorted = [...byPerson.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (sorted.length === 1) {
      const only = sorted[0];
      if (only === undefined) continue;
      const [onlyKey, onlyRow] = only;
      const useB = existingB === onlyKey && existingA !== onlyKey;
      placed.set(onlyRow, useB ? targetB : targetA);
      continue;
    }
    const first = sorted[0];
    const second = sorted[1];
    if (first === undefined || second === undefined) continue;
    const [key0, row0] = first;
    const [key1, row1] = second;
    const swap =
      (existingA === key1 && existingB !== key1) || (existingB === key0 && existingA !== key0);
    placed.set(swap ? row1 : row0, targetA);
    placed.set(swap ? row0 : row1, targetB);
  }

  return placed;
}
