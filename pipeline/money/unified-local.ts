// Unified local filers over the state bulk finance adapters: a layer that calls a registered state
// adapter unchanged and lets the county, municipal, school, special-district and judicial
// campaigns of the same bulk download reach the run beside the state's own (D-942). It gives the
// adapter's profile a `localOfficeOf` built from `data/office-types.yaml` (the local levels' ids,
// names and aliases) and the state's own filed spellings, places each local filer's jurisdiction
// as the run resolves it, and merges the local filers a reader lists with the adapter's own. No
// row is read here: contributions, summaries and expenditures stay the adapter's, by filer id.
//
// Privacy (D-084): a local filer whose any text holds an address, a post office box, a phone
// number or an email address is dropped and counted, never logged; only counts leave this module.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RefIdSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { parseYamlWith } from '../lib/yaml.ts';
import type { RunContext, StateCode } from '../lib/runner.ts';
import { adapterScope } from './state/adapters.ts';
import { LOCAL_OFFICE_LEVELS, jurisdictionMatches } from './state/local.ts';
import type { JurisdictionName } from './state/local.ts';
import type {
  AdapterReport,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateFiler,
  StateMoneyAdapter,
  StateScopeEntry,
} from './state/types.ts';

// ---------------------------------------------------------------------------------------------
// The states

/** The states whose bulk finance downloads carry local campaigns beside the state's own. */
export const UNIFIED_LOCAL_STATES: readonly StateCode[] = [
  'CA',
  'NY',
  'FL',
  'CO',
  'MN',
  'NC',
  'VA',
  'LA',
  'TX',
  'MA',
  'OR',
];

/**
 * States of UNIFIED_LOCAL_STATES whose own adapter is widened to local filers on its own: the
 * layer never wraps them.
 */
export const UNIFIED_LOCAL_DEFERRED: ReadonlySet<StateCode> = new Set(['CA', 'TX']);

/** The local office a filer's texts name, in the shape of the profile's `localOfficeOf`. */
export type LocalOffice = {
  readonly officeTypeId: string;
  readonly jurisdictionName: string;
  readonly district: string | null;
};

export type LocalOfficeOf = (
  officeText: string | null,
  jurisdictionText: string | null,
) => LocalOffice | null;

/**
 * One state's filed conventions. `offices` maps a filed office text, upper case, to its office
 * type, or to null for a text the state files that is no covered local office; a text it does not
 * list is matched against the local office types' names and aliases. `countyWord` is the word the
 * state's B-jurisdictions name a county with. `jurisdictionIn` says where the adapter's filer
 * carries a local campaign's jurisdiction: its `jurisdictionText`, or its `district` (the filed
 * district names the place, and a seat after it). `adapterListsLocal` is true once the adapter's
 * own `filers` lists the state's local campaigns.
 */
export type UnifiedLocalSpec = {
  readonly state: StateCode;
  readonly offices: Readonly<Record<string, string | null>>;
  readonly countyWord: 'County' | 'Parish';
  readonly jurisdictionIn: 'jurisdiction_text' | 'district';
  readonly adapterListsLocal: boolean;
};

/**
 * Massachusetts: the `OCPF_Office` values the reports file names beside House, Senate, Statewide
 * and Governor's Council, as the office's downloads spell them. The district names the city or
 * county. The Suffolk clerks of the Superior Court and of the Supreme Judicial Court are county
 * clerks of court; `Treasurer` is a county treasurer (the Commonwealth's files under Statewide).
 */
const MA_LOCAL_OFFICES: Readonly<Record<string, string | null>> = {
  'CITY COUNCILOR': 'city-council',
  'CLERK OF COURTS': 'county-row-other',
  'COUNTY COMMISSIONER': 'county-commission',
  'DISTRICT ATTORNEY': 'district-attorney',
  MAYORAL: 'mayor',
  'N/A': null,
  'REGISTER OF DEEDS': 'county-row-other',
  'REGISTER OF PROBATE': 'county-row-other',
  SHERIFF: 'sheriff',
  'SUPERIOR COURT - CIVIL': 'county-row-other',
  'SUPERIOR COURT - CRIMINAL': 'county-row-other',
  'SUPREME JUDICIAL CLERK OF COURTS': 'county-row-other',
  TREASURER: 'county-treasurer',
};

/**
 * The layer's states with a registered adapter, each by its filed conventions. None of these
 * adapters lists its local campaigns yet; each turns on when it does.
 */
export const UNIFIED_LOCAL_SPECS: readonly UnifiedLocalSpec[] = [
  {
    state: 'LA',
    offices: {},
    countyWord: 'Parish',
    jurisdictionIn: 'jurisdiction_text',
    adapterListsLocal: false,
  },
  {
    state: 'MA',
    offices: MA_LOCAL_OFFICES,
    countyWord: 'County',
    jurisdictionIn: 'district',
    adapterListsLocal: false,
  },
  {
    state: 'MN',
    offices: {},
    countyWord: 'County',
    jurisdictionIn: 'jurisdiction_text',
    adapterListsLocal: false,
  },
  {
    state: 'NC',
    offices: {},
    countyWord: 'County',
    jurisdictionIn: 'jurisdiction_text',
    adapterListsLocal: false,
  },
  {
    state: 'NY',
    offices: {},
    countyWord: 'County',
    jurisdictionIn: 'jurisdiction_text',
    adapterListsLocal: false,
  },
  {
    state: 'VA',
    offices: {},
    countyWord: 'County',
    jurisdictionIn: 'jurisdiction_text',
    adapterListsLocal: false,
  },
];

// ---------------------------------------------------------------------------------------------
// Office types

/** A local office type as the layer matches filed texts against it. */
export type LocalOfficeAliasType = {
  readonly id: string;
  readonly level: string;
  readonly name: string;
  readonly aliases: readonly string[];
};

/** Compared office text -> the one local office type it names (two types: left out). */
export type LocalOfficeAliases = {
  readonly byText: ReadonlyMap<string, string>;
  readonly levelOf: ReadonlyMap<string, string>;
};

const OfficeTypeRowsSchema = z.array(
  z.looseObject({
    id: RefIdSchema,
    level: z.string().min(1).max(20),
    name: z.string().min(1).max(200),
    aliases: z.array(z.string().max(200)).optional(),
  }),
);

/**
 * An office text's compared form: NFKD with its combining marks removed, lower case, apostrophes
 * dropped (`Commonwealth's` reads `commonwealths`), any other punctuation a space, one space
 * between words.
 */
export function officeTextKey(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * The index of the local office types (levels county, local and special): each type's name and
 * aliases by compared form. A form two types share names neither.
 */
export function localOfficeAliases(types: readonly LocalOfficeAliasType[]): LocalOfficeAliases {
  const seen = new Map<string, Set<string>>();
  const levelOf = new Map<string, string>();
  for (const type of types) {
    if (!LOCAL_OFFICE_LEVELS.includes(type.level)) {
      continue;
    }
    levelOf.set(type.id, type.level);
    for (const text of [type.name, ...type.aliases]) {
      const key = officeTextKey(text);
      if (key === '') {
        continue;
      }
      const ids = seen.get(key) ?? new Set<string>();
      ids.add(type.id);
      seen.set(key, ids);
    }
  }
  const byText = new Map<string, string>();
  for (const [key, ids] of seen) {
    const [only] = [...ids];
    if (ids.size === 1 && only !== undefined) {
      byText.set(key, only);
    }
  }
  return { byText, levelOf };
}

/** The local office types of `data/office-types.yaml`, indexed by name and alias. */
export function loadLocalOfficeAliases(repoRoot: string): LocalOfficeAliases {
  const rows = parseYamlWith(
    readFileSync(join(repoRoot, 'data', 'office-types.yaml'), 'utf8'),
    'data/office-types.yaml',
    OfficeTypeRowsSchema,
  );
  return localOfficeAliases(
    rows.map((row) => ({
      id: row.id,
      level: row.level,
      name: row.name,
      aliases: row.aliases ?? [],
    })),
  );
}

// ---------------------------------------------------------------------------------------------
// Filed texts

/** A seat a text ends with: a district, ward, precinct, seat, position or zone and its value, or at large. */
const TRAILING_SEAT =
  /^(.*?)(?:\s*[,;:–—-]\s*|\s+)((?:district|dist\.?|ward|precinct|seat|position|pos\.?|zone)\s*(?:no\.?\s*|#\s*)?[\p{L}\p{N}]+|at[\s-]large)\s*$/iu;

/**
 * A filed text split into what it names and the seat it ends with: `Boston, District 4` reads
 * `Boston` and `District 4`; a text with no seat, or nothing before its seat, is all name.
 */
export function splitTrailingSeat(text: string): { name: string; seat: string | null } {
  const trimmed = text.replace(/\s+/gu, ' ').trim();
  const match = TRAILING_SEAT.exec(trimmed);
  const name = match?.[1]?.trim() ?? '';
  const seat = match?.[2]?.trim() ?? '';
  return match === null || name === '' || seat === ''
    ? { name: trimmed, seat: null }
    : { name, seat };
}

/** Words that already say what kind of place a jurisdiction name is. */
const PLACE_WORDS = /\b(county|parish|borough|city|town|township|village|district)\b/iu;

/**
 * The jurisdiction name the run resolves for a local office: the filed name as it is, and for a
 * county-level office whose name says no kind of place, the name and the state's county word
 * (`Suffolk` reads `Suffolk County`, `Orleans` `Orleans Parish`), so it resolves to the county
 * and not to a city of the same name. Null for an empty name.
 */
export function localJurisdictionName(
  name: string | null,
  level: string,
  countyWord: UnifiedLocalSpec['countyWord'],
): string | null {
  const trimmed = name?.replace(/\s+/gu, ' ').trim() ?? '';
  if (trimmed === '') {
    return null;
  }
  return level === 'county' && !PLACE_WORDS.test(trimmed) ? `${trimmed} ${countyWord}` : trimmed;
}

/**
 * The office type a filed office text names: the state's own spelling first (null when the state
 * files it as no covered office), then the local office types' names and aliases, then the same
 * with a trailing seat taken off (`City Council District 3`). Undefined when nothing names it.
 */
function officeTypeOf(
  officeText: string,
  spec: Pick<UnifiedLocalSpec, 'offices'>,
  aliases: LocalOfficeAliases,
): { officeTypeId: string | null; seat: string | null } | undefined {
  const upper = officeText.replace(/\s+/gu, ' ').trim().toUpperCase();
  if (Object.hasOwn(spec.offices, upper)) {
    return { officeTypeId: spec.offices[upper] ?? null, seat: null };
  }
  const whole = aliases.byText.get(officeTextKey(officeText));
  if (whole !== undefined) {
    return { officeTypeId: whole, seat: null };
  }
  const { name, seat } = splitTrailingSeat(officeText);
  if (seat === null) {
    return undefined;
  }
  const upperName = name.toUpperCase();
  if (Object.hasOwn(spec.offices, upperName)) {
    return { officeTypeId: spec.offices[upperName] ?? null, seat };
  }
  const named = aliases.byText.get(officeTextKey(name));
  return named === undefined ? undefined : { officeTypeId: named, seat };
}

/**
 * The profile's `localOfficeOf` for a state: the office type its office text names, the
 * jurisdiction its jurisdiction text names (a trailing seat taken off), and the seat the office
 * text or the jurisdiction text ends with. Null for a text that names no covered local office or
 * no jurisdiction.
 */
export function unifiedLocalOfficeOf(
  spec: Pick<UnifiedLocalSpec, 'offices' | 'countyWord'>,
  aliases: LocalOfficeAliases,
): LocalOfficeOf {
  return (officeText, jurisdictionText) => {
    if (officeText === null || officeText.trim() === '') {
      return null;
    }
    const office = officeTypeOf(officeText, spec, aliases);
    if (office === undefined || office.officeTypeId === null) {
      return null;
    }
    const level = aliases.levelOf.get(office.officeTypeId) ?? 'county';
    const place = jurisdictionText === null ? null : splitTrailingSeat(jurisdictionText);
    const jurisdictionName = localJurisdictionName(place?.name ?? null, level, spec.countyWord);
    if (jurisdictionName === null) {
      return null;
    }
    return {
      officeTypeId: office.officeTypeId,
      jurisdictionName,
      district: office.seat ?? place?.seat ?? null,
    };
  };
}

// ---------------------------------------------------------------------------------------------
// Filers

/** A reader of the local campaigns a state's bulk download lists that its adapter does not. */
export type LocalFilerSource = (ctx: RunContext) => AsyncIterable<StateFiler>;

/** Why the layer left a local filer out. */
export type LocalFilerDrop =
  'local_filer_listed_twice' | 'local_filer_uncovered' | 'local_filer_personal_data';

/** True when any text of the filer holds an address, a post office box, a phone or an email (D-084). */
export function filerHoldsContactData(filer: StateFiler): boolean {
  return [
    filer.candidateName,
    filer.officeText,
    filer.district,
    filer.jurisdictionText ?? null,
  ].some((text) => text !== null && looksPersonal(text));
}

/**
 * The filer as the run reads a local campaign of the state: where the adapter carries the
 * jurisdiction in `district`, the district's name becomes `jurisdictionText` and its trailing seat
 * the district (null when none). A filer that already has a `jurisdictionText` is unchanged.
 */
export function placeLocalFiler(
  filer: StateFiler,
  jurisdictionIn: UnifiedLocalSpec['jurisdictionIn'],
): StateFiler {
  if (jurisdictionIn !== 'district' || filer.jurisdictionText !== undefined) {
    return filer;
  }
  const place = filer.district === null ? null : splitTrailingSeat(filer.district);
  return {
    ...filer,
    district: place?.seat ?? null,
    jurisdictionText: place?.name ?? null,
  };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when the filer's office text names a chamber or a statewide office of the profile. */
function isStateFiler(profile: StateAdapterProfile, filer: StateFiler): boolean {
  return (
    profile.chamberOf(filer.officeText) !== null ||
    (profile.statewideOfficeOf?.(filer.officeText) ?? null) !== null
  );
}

/**
 * The adapter entry with local filers: the profile gains `localOfficeOf`, and the adapter's
 * `filers` yields the adapter's own filers, then the local filers `localFilers` lists whose id the
 * adapter did not. The adapter's chamber, statewide and office-less filers pass unchanged; a local
 * campaign is placed (`placeLocalFiler`), and is dropped and counted when it holds contact data, and
 * from `localFilers` also when it names no covered local office or its id was listed already.
 * Every other read is the adapter's own; its report gains the drops among `rowsDropped`.
 */
export function withUnifiedLocal(
  entry: StateAdapterEntry,
  spec: UnifiedLocalSpec,
  aliases: LocalOfficeAliases,
  localFilers?: LocalFilerSource,
): StateAdapterEntry {
  const localOfficeOf = unifiedLocalOfficeOf(spec, aliases);
  const profile: StateAdapterProfile = { ...entry.profile, localOfficeOf };
  const isLocal = (filer: StateFiler): boolean =>
    !isStateFiler(profile, filer) &&
    localOfficeOf(filer.officeText, filer.jurisdictionText ?? null) !== null;

  const create = (classifier: StateClassifier): StateMoneyAdapter & { report(): AdapterReport } => {
    const inner = entry.create(classifier);
    const drops: Record<LocalFilerDrop, number> = {
      local_filer_listed_twice: 0,
      local_filer_uncovered: 0,
      local_filer_personal_data: 0,
    };

    async function* filers(ctx: RunContext): AsyncIterable<StateFiler> {
      const listed = new Set<string>();
      for await (const own of inner.filers(ctx)) {
        listed.add(own.filerId);
        if (isStateFiler(profile, own)) {
          yield own;
          continue;
        }
        const placed = placeLocalFiler(own, spec.jurisdictionIn);
        if (!isLocal(placed)) {
          yield own;
          continue;
        }
        if (filerHoldsContactData(placed)) {
          drops.local_filer_personal_data += 1;
          continue;
        }
        yield placed;
      }
      if (localFilers === undefined) {
        return;
      }
      for await (const read of localFilers(ctx)) {
        if (listed.has(read.filerId)) {
          drops.local_filer_listed_twice += 1;
          continue;
        }
        const placed = placeLocalFiler(read, spec.jurisdictionIn);
        if (!isLocal(placed)) {
          drops.local_filer_uncovered += 1;
          continue;
        }
        if (filerHoldsContactData(placed)) {
          drops.local_filer_personal_data += 1;
          continue;
        }
        listed.add(read.filerId);
        yield placed;
      }
    }

    const report = (): AdapterReport => {
      const own = inner.report();
      const counts = new Map(own.rowsDropped.map((drop) => [drop.reason, drop.count]));
      for (const [reason, count] of Object.entries(drops)) {
        if (count > 0) {
          counts.set(reason, (counts.get(reason) ?? 0) + count);
        }
      }
      return {
        ...own,
        rowsDropped: [...counts]
          .sort(([a], [b]) => byteOrder(a, b))
          .map(([reason, count]) => ({ reason, count })),
      };
    };

    const spending = inner.spending?.bind(inner);
    const summaries = inner.summaries?.bind(inner);
    const expenditures = inner.expenditures?.bind(inner);
    const expenditureTotals = inner.expenditureTotals?.bind(inner);
    return {
      id: inner.id,
      state: inner.state,
      filers,
      contributions: (ctx, window) => inner.contributions(ctx, window),
      ...(spending === undefined ? {} : { spending }),
      ...(summaries === undefined ? {} : { summaries }),
      ...(expenditures === undefined ? {} : { expenditures }),
      ...(expenditureTotals === undefined ? {} : { expenditureTotals }),
      report,
    };
  };

  return { ...entry, profile, create };
}

// ---------------------------------------------------------------------------------------------
// The registry and the scope entries

/** Where a state of UNIFIED_LOCAL_STATES stands. */
export type UnifiedLocalStatus =
  /** The layer wraps its adapter: the adapter or a reader lists its local campaigns. */
  | 'layered'
  /** Its adapter lists no local campaign yet and no reader is given; the entry is unchanged. */
  | 'adapter_lists_no_local'
  /** Its adapter reads local campaigns itself (its profile has `localOfficeOf`). */
  | 'adapter_reads_local'
  /** In UNIFIED_LOCAL_DEFERRED. */
  | 'deferred'
  /** No adapter is registered for it. */
  | 'no_adapter';

function stateEntryOf(
  adapters: readonly StateAdapterEntry[],
  state: StateCode,
): StateAdapterEntry | null {
  return adapters.find((entry) => adapterScope(entry) === state) ?? null;
}

/** The status of each state of UNIFIED_LOCAL_STATES over `adapters`, in that list's order. */
export function unifiedLocalStatus(
  adapters: readonly StateAdapterEntry[],
  options: {
    specs?: readonly UnifiedLocalSpec[];
    sources?: Readonly<Record<StateCode, LocalFilerSource>>;
  } = {},
): { state: StateCode; status: UnifiedLocalStatus }[] {
  const specs = options.specs ?? UNIFIED_LOCAL_SPECS;
  const sources = options.sources ?? {};
  return UNIFIED_LOCAL_STATES.map((state) => {
    if (UNIFIED_LOCAL_DEFERRED.has(state)) {
      return { state, status: 'deferred' as const };
    }
    const entry = stateEntryOf(adapters, state);
    if (entry === null) {
      return { state, status: 'no_adapter' as const };
    }
    if (entry.profile.localOfficeOf !== undefined) {
      return { state, status: 'adapter_reads_local' as const };
    }
    const spec = specs.find((candidate) => candidate.state === state);
    const listed = spec !== undefined && (spec.adapterListsLocal || Object.hasOwn(sources, state));
    return { state, status: listed ? ('layered' as const) : ('adapter_lists_no_local' as const) };
  });
}

/**
 * The registry with the layer applied: each state entry whose status is `layered` is wrapped by
 * `withUnifiedLocal` with its spec and reader; every other entry, the local scopes' among them, is
 * returned as it is, in the registry's order.
 */
export function unifiedLocalAdapters(
  adapters: readonly StateAdapterEntry[],
  aliases: LocalOfficeAliases,
  options: {
    specs?: readonly UnifiedLocalSpec[];
    sources?: Readonly<Record<StateCode, LocalFilerSource>>;
  } = {},
): StateAdapterEntry[] {
  const specs = options.specs ?? UNIFIED_LOCAL_SPECS;
  const sources = options.sources ?? {};
  const layered = new Set(
    unifiedLocalStatus(adapters, options)
      .filter((row) => row.status === 'layered')
      .map((row) => row.state),
  );
  return adapters.map((entry) => {
    const scope = adapterScope(entry);
    const spec = specs.find((candidate) => candidate.state === scope);
    if (!layered.has(scope) || spec === undefined) {
      return entry;
    }
    return withUnifiedLocal(
      entry,
      spec,
      aliases,
      Object.hasOwn(sources, scope) ? sources[scope] : undefined,
    );
  });
}

/**
 * A state scope entry that covers the local offices of every jurisdiction of its state
 * (`local: { jurisdictions: all }`); an entry that already lists its own local coverage is
 * returned as it is.
 */
export function unifiedLocalScopeEntry(entry: StateScopeEntry): StateScopeEntry {
  return entry.local === undefined ? { ...entry, local: { jurisdictions: 'all' } } : entry;
}

// ---------------------------------------------------------------------------------------------
// Reconciliation

/** What the run can do with a state's filers, as counts only. */
export type LocalFilerReconciliation = {
  /** Filers whose office text names a chamber of the legislature. */
  readonly legislature: number;
  /** Filers whose office text names a statewide office. */
  readonly statewide: number;
  /** Local filers whose jurisdiction resolves to exactly one of the state's jurisdictions. */
  readonly localPlaced: number;
  /** Local filers whose jurisdiction resolves to none. */
  readonly localUnplaced: number;
  /** Local filers whose jurisdiction resolves to two or more: none is linked. */
  readonly localAmbiguous: number;
  /** Filers whose office text names no office the run covers, or none. */
  readonly other: number;
  /** Local filers by office type, placed or not, by type id ascending. */
  readonly localByOfficeType: Readonly<Record<string, number>>;
};

/**
 * Counts the state's filers by how the run reads them: a chamber's, a statewide office's, a local
 * office's (placed in one jurisdiction, in none, or in two or more), or none of these.
 */
export function reconcileLocalFilers(input: {
  filers: readonly StateFiler[];
  profile: StateAdapterProfile;
  jurisdictions: readonly JurisdictionName[];
}): LocalFilerReconciliation {
  const { profile } = input;
  let legislature = 0;
  let statewide = 0;
  let localPlaced = 0;
  let localUnplaced = 0;
  let localAmbiguous = 0;
  let other = 0;
  const byType = new Map<string, number>();
  for (const filer of input.filers) {
    if (profile.chamberOf(filer.officeText) !== null) {
      legislature += 1;
      continue;
    }
    if ((profile.statewideOfficeOf?.(filer.officeText) ?? null) !== null) {
      statewide += 1;
      continue;
    }
    const local = profile.localOfficeOf?.(filer.officeText, filer.jurisdictionText ?? null) ?? null;
    if (local === null) {
      other += 1;
      continue;
    }
    byType.set(local.officeTypeId, (byType.get(local.officeTypeId) ?? 0) + 1);
    const matches = jurisdictionMatches(local.jurisdictionName, input.jurisdictions).length;
    if (matches === 1) {
      localPlaced += 1;
    } else if (matches === 0) {
      localUnplaced += 1;
    } else {
      localAmbiguous += 1;
    }
  }
  return {
    legislature,
    statewide,
    localPlaced,
    localUnplaced,
    localAmbiguous,
    other,
    localByOfficeType: Object.fromEntries([...byType].sort(([a], [b]) => byteOrder(a, b))),
  };
}
