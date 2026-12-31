// Monthly Census government unit comparator. Compares individual local units (never aggregate
// totals, where additions mask dissolutions) between our stored unit listing and a newer Census
// GUS or TIGERweb active-unit snapshot. Preserves coterminous city-townships and dormant/inactive
// units so they are never falsely retired.
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';

export type CensusUnitKind =
  'county' | 'city' | 'township' | 'school_district' | 'special_district';

export type CensusUnitStatus = 'active' | 'inactive' | 'closed' | 'future';

export const ComparableUnitSchema = z.strictObject({
  /** Six-digit Census Government Units Listing PID6 when available. */
  pid6: z
    .string()
    .regex(/^\d{6}$/u)
    .nullable()
    .optional(),
  /** State two-letter postal code. */
  state: z.string().regex(/^[A-Z]{2}$/u),
  /** Normalized unit kind. */
  kind: z.enum(['county', 'city', 'township', 'school_district', 'special_district']),
  /** Official unit name as published. */
  name: z.string().min(1),
  /** State+Place or State+CouSub FIPS code when comparing against Census map layers. */
  fipsCode: z.string().min(1).nullable().optional(),
  /** Census status (`active`, `inactive`, `closed`, `future`). */
  status: z.enum(['active', 'inactive', 'closed', 'future']).default('active'),
  /** Functional status code from TIGERweb (`A`, `F`, `N`, `S`, etc.), when available. */
  funcstat: z.string().min(1).nullable().optional(),
  /** True when a school district is dependent on a parent government (e.g. state takeover). */
  dependentParent: z.string().min(1).nullable().optional(),
});

export type ComparableUnit = z.infer<typeof ComparableUnitSchema>;

export type UnitDiffChange =
  | {
      readonly kind: 'ended';
      readonly state: string;
      readonly unitKind: CensusUnitKind;
      readonly pid6: string | null;
      readonly fipsCode: string | null;
      readonly name: string;
      readonly reason: 'missing_from_census' | 'census_closed';
    }
  | {
      readonly kind: 'added';
      readonly state: string;
      readonly unitKind: CensusUnitKind;
      readonly pid6: string | null;
      readonly fipsCode: string | null;
      readonly name: string;
      readonly status: CensusUnitStatus;
    }
  | {
      readonly kind: 'renamed';
      readonly state: string;
      readonly unitKind: CensusUnitKind;
      readonly pid6: string | null;
      readonly fipsCode: string | null;
      readonly previousName: string;
      readonly currentName: string;
    }
  | {
      readonly kind: 'status_changed';
      readonly state: string;
      readonly unitKind: CensusUnitKind;
      readonly pid6: string | null;
      readonly fipsCode: string | null;
      readonly name: string;
      readonly previousStatus: CensusUnitStatus;
      readonly currentStatus: CensusUnitStatus;
      readonly dependentParent: string | null;
    };

export type CensusUnitDiffSummary = {
  readonly comparedOn: string;
  readonly baselineEdition: string;
  readonly candidateEdition: string;
  readonly baselineCount: number;
  readonly candidateCount: number;
  readonly matchedCount: number;
  readonly allowlistedCoterminousSkipped: number;
  readonly dormantRetained: number;
  readonly ended: readonly Extract<UnitDiffChange, { kind: 'ended' }>[];
  readonly added: readonly Extract<UnitDiffChange, { kind: 'added' }>[];
  readonly renamed: readonly Extract<UnitDiffChange, { kind: 'renamed' }>[];
  readonly statusChanged: readonly Extract<UnitDiffChange, { kind: 'status_changed' }>[];
};

/**
 * Parameterized Census Government Units Listing edition descriptor so future annual editions
 * (2027+) can be fetched and compared without editing fixed year constants.
 */
export type CensusEditionSpec = {
  readonly edition: string;
  readonly url: string;
  readonly zipFile: string;
  readonly workbookFile: string;
};

export function censusEditionSpec(year: number | string): CensusEditionSpec {
  const edition = String(year).trim();
  if (!/^\d{4}$/u.test(edition) || Number(edition) < 2022 || Number(edition) > 2100) {
    throw new RangeError(`Invalid Census GUS edition year: ${edition}`);
  }
  return {
    edition,
    url: `https://www2.census.gov/programs-surveys/gus/datasets/${edition}/gov_units_${edition}.zip`,
    zipFile: `gov_units_${edition}.zip`,
    workbookFile: `Govt_Units_${edition}_Final.xlsx`,
  };
}

export type CensusGazetteerSpec = {
  readonly edition: string;
  readonly placesUrl: string;
  readonly cousubsUrl: string;
};

/** Parameterized annual Census Gazetteer place and county-subdivision (township) URLs. */
export function censusGazetteerSpec(year: number | string): CensusGazetteerSpec {
  const edition = String(year).trim();
  if (!/^\d{4}$/u.test(edition) || Number(edition) < 2022 || Number(edition) > 2100) {
    throw new RangeError(`Invalid Census Gazetteer edition year: ${edition}`);
  }
  return {
    edition,
    placesUrl: `https://www2.census.gov/geo/docs/maps-data/data/gazetteer/${edition}_Gazetteer/${edition}_Gaz_place_national.zip`,
    cousubsUrl: `https://www2.census.gov/geo/docs/maps-data/data/gazetteer/${edition}_Gazetteer/${edition}_Gaz_cousubs_national.zip`,
  };
}

export type GazetteerRow = {
  readonly state: string;
  readonly geoid: string;
  readonly name: string;
  readonly kind: 'city' | 'township';
  /** Census functional status: `A` = active, `I` = inactive, `S` = statistical, `F`/`B`/`N` = non-independent/balance. */
  readonly funcstat: string;
};

/**
 * Parses tab-separated Census Gazetteer place or county-subdivision text into `ComparableUnit`
 * entries for the fourth unit-completeness comparison alongside GUS, TIGERweb, and state registers.
 * Keeps `A` (active) and `I` (inactive) rows and maps `I` / `S` to `status: 'inactive'` so
 * inactive or statistical places (e.g. Callimont PA, South New Castle PA, Rendville OH, Hoot Owl OK)
 * surface cleanly without confusing balance/statistical units with active governments.
 */
export function parseCensusGazetteerTsv(
  tsv: string,
  kind: 'city' | 'township',
): readonly ComparableUnit[] {
  const lines = tsv.split(/\r?\n/u).filter((l) => l.trim() !== '');
  if (lines.length < 2) return [];
  const header = (lines[0] ?? '').split('\t').map((h) => h.trim().toUpperCase());
  const idxUsps = header.indexOf('USPS');
  const idxGeoid = header.indexOf('GEOID');
  const idxName = header.indexOf('NAME');
  const idxFuncstat = header.indexOf('FUNCSTAT');
  if (idxUsps < 0 || idxGeoid < 0 || idxName < 0) return [];

  const units: ComparableUnit[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = (lines[i] ?? '').split('\t').map((c) => c.trim());
    const state = cols[idxUsps] ?? '';
    const geoid = cols[idxGeoid] ?? '';
    const name = cols[idxName] ?? '';
    const funcstat = idxFuncstat >= 0 ? (cols[idxFuncstat] ?? 'A') : 'A';
    if (!/^[A-Z]{2}$/u.test(state) || geoid === '' || name === '') continue;
    // Skip Census Designated Places (`CDP`) and statistical-only county subdivisions (CCD/UT)
    if (/\b(?:CDP|CCD|UT)$/u.test(name)) continue;
    const status: CensusUnitStatus = funcstat === 'A' ? 'active' : 'inactive';
    units.push({
      pid6: null,
      state,
      kind,
      name,
      fipsCode: geoid,
      status,
      funcstat,
      dependentParent: null,
    });
  }
  return units;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function normalizeUnitName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(?:city|town|village|borough|township|twp|municipality|of)\b/gu, ' ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function nameKey(unit: ComparableUnit): string {
  return `${unit.state}|${unit.kind}|${normalizeUnitName(unit.name)}`;
}

function allowlistKey(unit: ComparableUnit): string {
  return `${unit.state}|${unit.kind}|${normalizeUnitName(unit.name)}`;
}

/**
 * Default coterminous city-townships whose Census map FUNCSTAT differs from active townships
 * even though their elected township boards remain active.
 */
export const DEFAULT_COTERMINOUS_TOWNSHIP_ALLOWLIST: ReadonlySet<string> = new Set([
  'IL|township|berwyn',
  'IL|township|cicero',
  'IL|township|evanston',
  'IL|township|oak park',
  'IL|township|river forest',
  'IL|township|zion',
]);

export type CompareCensusUnitsOptions = {
  readonly comparedOn: string;
  readonly baselineEdition: string;
  readonly candidateEdition: string;
  /** Additional `STATE|kind|normalizedName` keys (or PID6s) for coterminous units never flagged as ended. */
  readonly coterminousAllowlist?: ReadonlySet<string>;
};

/**
 * Compares `baseline` (our current stored units) against `candidate` (a newer Census GUS edition
 * or monthly TIGERweb active-unit snapshot) unit by unit. Matches first by PID6, then by
 * `(state, fipsCode)`, then by normalized `(state, kind, name)`.
 */
export function compareCensusUnits(
  baseline: readonly ComparableUnit[],
  candidate: readonly ComparableUnit[],
  options: CompareCensusUnitsOptions,
): CensusUnitDiffSummary {
  IsoDateSchema.parse(options.comparedOn);
  const allowlist = options.coterminousAllowlist ?? DEFAULT_COTERMINOUS_TOWNSHIP_ALLOWLIST;

  const baseParsed = baseline.map((u) => ComparableUnitSchema.parse(u));
  const candParsed = candidate.map((u) => ComparableUnitSchema.parse(u));

  const candByPid6 = new Map<string, number>();
  const candByFips = new Map<string, number>();
  const candByName = new Map<string, number[]>();

  candParsed.forEach((unit, idx) => {
    if (unit.pid6) candByPid6.set(unit.pid6, idx);
    if (unit.fipsCode) candByFips.set(`${unit.state}|${unit.kind}|${unit.fipsCode}`, idx);
    const nk = nameKey(unit);
    const list = candByName.get(nk) ?? [];
    list.push(idx);
    candByName.set(nk, list);
  });

  const matchedCand = new Set<number>();
  let matchedCount = 0;
  let allowlistedCoterminousSkipped = 0;
  let dormantRetained = 0;

  const ended: Extract<UnitDiffChange, { kind: 'ended' }>[] = [];
  const added: Extract<UnitDiffChange, { kind: 'added' }>[] = [];
  const renamed: Extract<UnitDiffChange, { kind: 'renamed' }>[] = [];
  const statusChanged: Extract<UnitDiffChange, { kind: 'status_changed' }>[] = [];

  for (const oldUnit of baseParsed) {
    let matchIdx: number | undefined;
    if (oldUnit.pid6) {
      const idx = candByPid6.get(oldUnit.pid6);
      if (idx !== undefined && !matchedCand.has(idx)) matchIdx = idx;
    }
    if (matchIdx === undefined && oldUnit.fipsCode) {
      const idx = candByFips.get(`${oldUnit.state}|${oldUnit.kind}|${oldUnit.fipsCode}`);
      if (idx !== undefined && !matchedCand.has(idx)) matchIdx = idx;
    }
    if (matchIdx === undefined) {
      const candidates = candByName.get(nameKey(oldUnit)) ?? [];
      matchIdx = candidates.find((idx) => !matchedCand.has(idx));
    }

    if (matchIdx === undefined) {
      const isAllowlisted =
        (oldUnit.pid6 !== undefined && oldUnit.pid6 !== null && allowlist.has(oldUnit.pid6)) ||
        allowlist.has(allowlistKey(oldUnit));
      if (isAllowlisted) {
        allowlistedCoterminousSkipped += 1;
        continue;
      }
      ended.push({
        kind: 'ended',
        state: oldUnit.state,
        unitKind: oldUnit.kind,
        pid6: oldUnit.pid6 ?? null,
        fipsCode: oldUnit.fipsCode ?? null,
        name: oldUnit.name,
        reason: 'missing_from_census',
      });
      continue;
    }

    matchedCand.add(matchIdx);
    matchedCount += 1;
    const newUnit = candParsed[matchIdx];
    if (newUnit === undefined) continue;

    // Status 'closed' (e.g. federal school directory status 2) marks an ended unit.
    // Status 'inactive' / dormant does NOT mean ended — retain and report as status_changed.
    if (newUnit.status === 'closed') {
      ended.push({
        kind: 'ended',
        state: oldUnit.state,
        unitKind: oldUnit.kind,
        pid6: newUnit.pid6 ?? oldUnit.pid6 ?? null,
        fipsCode: newUnit.fipsCode ?? oldUnit.fipsCode ?? null,
        name: newUnit.name,
        reason: 'census_closed',
      });
      continue;
    }

    if (newUnit.status === 'inactive') {
      dormantRetained += 1;
    }

    if (normalizeUnitName(oldUnit.name) !== normalizeUnitName(newUnit.name)) {
      renamed.push({
        kind: 'renamed',
        state: oldUnit.state,
        unitKind: oldUnit.kind,
        pid6: newUnit.pid6 ?? oldUnit.pid6 ?? null,
        fipsCode: newUnit.fipsCode ?? oldUnit.fipsCode ?? null,
        previousName: oldUnit.name,
        currentName: newUnit.name,
      });
    }

    const parentChanged = (oldUnit.dependentParent ?? null) !== (newUnit.dependentParent ?? null);
    if (oldUnit.status !== newUnit.status || parentChanged) {
      statusChanged.push({
        kind: 'status_changed',
        state: oldUnit.state,
        unitKind: oldUnit.kind,
        pid6: newUnit.pid6 ?? oldUnit.pid6 ?? null,
        fipsCode: newUnit.fipsCode ?? oldUnit.fipsCode ?? null,
        name: newUnit.name,
        previousStatus: oldUnit.status,
        currentStatus: newUnit.status,
        dependentParent: newUnit.dependentParent ?? null,
      });
    }
  }

  candParsed.forEach((newUnit, idx) => {
    if (matchedCand.has(idx) || newUnit.status === 'closed') return;
    added.push({
      kind: 'added',
      state: newUnit.state,
      unitKind: newUnit.kind,
      pid6: newUnit.pid6 ?? null,
      fipsCode: newUnit.fipsCode ?? null,
      name: newUnit.name,
      status: newUnit.status,
    });
  });

  ended.sort((a, b) => byteOrder(a.state, b.state) || byteOrder(a.name, b.name));
  added.sort((a, b) => byteOrder(a.state, b.state) || byteOrder(a.name, b.name));
  renamed.sort((a, b) => byteOrder(a.state, b.state) || byteOrder(a.previousName, b.previousName));
  statusChanged.sort((a, b) => byteOrder(a.state, b.state) || byteOrder(a.name, b.name));

  return {
    comparedOn: options.comparedOn,
    baselineEdition: options.baselineEdition,
    candidateEdition: options.candidateEdition,
    baselineCount: baseParsed.length,
    candidateCount: candParsed.length,
    matchedCount,
    allowlistedCoterminousSkipped,
    dormantRetained,
    ended,
    added,
    renamed,
    statusChanged,
  };
}

/** Formats a Census unit diff summary into concise Markdown lines for monthly ops reporting. */
export function formatCensusUnitDiffLines(diff: CensusUnitDiffSummary): string[] {
  const lines = [
    `### Monthly Census unit diff (${diff.baselineEdition} -> ${diff.candidateEdition}, ${diff.comparedOn})`,
    '',
    `Baseline: ${String(diff.baselineCount)} units. Candidate: ${String(diff.candidateCount)} units. Matched: ${String(diff.matchedCount)}. Ended: ${String(diff.ended.length)}. Added: ${String(diff.added.length)}. Renamed: ${String(diff.renamed.length)}. Status/parent changes: ${String(diff.statusChanged.length)}. Coterminous skipped: ${String(diff.allowlistedCoterminousSkipped)}. Dormant retained: ${String(diff.dormantRetained)}.`,
  ];

  if (diff.ended.length > 0) {
    lines.push(
      '',
      '#### Units ended or closed',
      ...diff.ended.map(
        (u) =>
          `- ${u.state} ${u.unitKind}: ${u.name} (${u.pid6 ?? u.fipsCode ?? 'unkeyed'}, ${u.reason})`,
      ),
    );
  }
  if (diff.added.length > 0) {
    lines.push(
      '',
      '#### Units added',
      ...diff.added.map(
        (u) =>
          `- ${u.state} ${u.unitKind}: ${u.name} (${u.pid6 ?? u.fipsCode ?? 'unkeyed'}, ${u.status})`,
      ),
    );
  }
  return lines;
}
