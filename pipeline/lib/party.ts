// Party labels to party keys, and party keys to display names (PIPE-data-parties). A label is never
// mapped to a party it does not name.
import type { PartiesFile } from './data-files.ts';

/** The longest party key (PartySchema). */
const PARTY_KEY_MAX = 40;

/** What normaliseParty reads of data/parties.yaml: the aliases, state overrides, non-party labels, and optional official names. */
export type PartyAliases = {
  readonly aliases: Readonly<Record<string, readonly string[]>>;
  readonly state_aliases?:
    Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> | undefined;
  readonly nonpartisan: readonly string[];
  readonly names?: Readonly<Record<string, unknown>> | undefined;
};

/** Default upper bound on unknown party codes in a single reader file (2%). */
export const DEFAULT_MAX_UNKNOWN_PARTY_RATE = 0.02;

/** Raised when unknown party labels in a source file exceed the allowed safety threshold. */
export class PartyUnknownRateExceededError extends Error {
  readonly unknownCount: number;
  readonly totalCount: number;
  readonly rate: number;
  readonly maxRate: number;
  readonly source: string | null;

  constructor(input: {
    readonly unknownCount: number;
    readonly totalCount: number;
    readonly maxRate: number;
    readonly source?: string | null;
  }) {
    const rate = input.totalCount > 0 ? input.unknownCount / input.totalCount : 0;
    const pct = (rate * 100).toFixed(2);
    const limitPct = (input.maxRate * 100).toFixed(2);
    const prefix = input.source ? `${input.source}: ` : '';
    super(
      `${prefix}unknown party code rate ${pct}% (${String(input.unknownCount)}/${String(input.totalCount)}) exceeds ${limitPct}% limit`,
    );
    this.name = 'PartyUnknownRateExceededError';
    this.unknownCount = input.unknownCount;
    this.totalCount = input.totalCount;
    this.rate = rate;
    this.maxRate = input.maxRate;
    this.source = input.source ?? null;
  }
}

function rawNormalizedLabel(label: string): string {
  let value = label.trim().replace(/\s+/g, ' ').toLowerCase();
  if (value === 'n/a' || value === 'n / a') {
    return 'na';
  }
  if (value.startsWith('prefers ')) {
    value = value.slice('prefers '.length);
  }
  return value.replace(/\.+$/, '').trim();
}

function cleanSingleLabel(label: string): string {
  let value = rawNormalizedLabel(label);
  if (value.endsWith(' party')) {
    value = value.slice(0, -' party'.length);
  }
  value = value.replace(/\.+$/, '').trim();
  if (value.endsWith(' party')) {
    value = value.slice(0, -' party'.length);
  }
  return value;
}

function lookupStateAlias(value: string, parties: PartyAliases, state?: string): string | null {
  if (state === undefined || parties.state_aliases === undefined) {
    return null;
  }
  const stateCode = state.trim().toUpperCase();
  const stateMap = Object.hasOwn(parties.state_aliases, stateCode)
    ? parties.state_aliases[stateCode]
    : undefined;
  if (stateMap === undefined) {
    return null;
  }
  for (const [key, aliases] of Object.entries(stateMap)) {
    if (aliases.includes(value)) {
      return key;
    }
  }
  return null;
}

function lookupGlobalAlias(value: string, parties: PartyAliases): string | null {
  for (const [key, aliases] of Object.entries(parties.aliases)) {
    if (aliases.includes(value)) {
      return key;
    }
  }
  return null;
}

function lookupAlias(
  rawValue: string,
  cleanedValue: string,
  parties: PartyAliases,
  state?: string,
): string | null {
  // Check state-specific aliases first (preferring exact phrase with "party", e.g. CT/OR/NY
  // "Independent Party", before falling back to stripped form).
  const stateMatch =
    lookupStateAlias(rawValue, parties, state) ?? lookupStateAlias(cleanedValue, parties, state);
  if (stateMatch !== null) {
    return stateMatch;
  }
  return lookupGlobalAlias(rawValue, parties) ?? lookupGlobalAlias(cleanedValue, parties);
}

function isKnownPartyKey(key: string, parties: PartyAliases, state?: string): boolean {
  if (Object.hasOwn(parties.aliases, key)) return true;
  if (parties.names !== undefined && Object.hasOwn(parties.names, key)) return true;
  if (state !== undefined && parties.state_aliases !== undefined) {
    const stateCode = state.trim().toUpperCase();
    const stateMap = Object.hasOwn(parties.state_aliases, stateCode)
      ? parties.state_aliases[stateCode]
      : undefined;
    if (stateMap !== undefined && Object.hasOwn(stateMap, key)) return true;
  }
  return false;
}

function snakeKey(value: string): string | null {
  const snake = value
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, PARTY_KEY_MAX)
    .replace(/_+$/, '');
  return snake === '' ? null : snake;
}

function resolveRegisteredSingleParty(
  label: string,
  parties: PartyAliases,
  state?: string,
): string | null {
  const rawValue = rawNormalizedLabel(label);
  const value = cleanSingleLabel(label);
  if (
    value === '' ||
    parties.nonpartisan.includes(rawValue) ||
    parties.nonpartisan.includes(value)
  ) {
    return null;
  }
  const matched = lookupAlias(rawValue, value, parties, state);
  if (matched !== null) {
    return matched;
  }
  const rawSnake = snakeKey(rawValue);
  if (rawSnake !== null && isKnownPartyKey(rawSnake, parties, state)) {
    return rawSnake;
  }
  const cleanedSnake = snakeKey(value);
  if (cleanedSnake !== null && isKnownPartyKey(cleanedSnake, parties, state)) {
    return cleanedSnake;
  }
  return null;
}

function normaliseSingleParty(label: string, parties: PartyAliases, state?: string): string | null {
  const rawValue = rawNormalizedLabel(label);
  const value = cleanSingleLabel(label);
  if (
    value === '' ||
    parties.nonpartisan.includes(rawValue) ||
    parties.nonpartisan.includes(value)
  ) {
    return null;
  }
  const matched = lookupAlias(rawValue, value, parties, state);
  if (matched !== null) {
    return matched;
  }
  return snakeKey(value);
}

/**
 * Splits a multi-party fusion label (`DEM/REP`, `Democratic/Republican`, `Democratic, Republican`,
 * `Progressive/Democratic`, `P/D`, or Pennsylvania `DAR` cross-filing) into its ordered,
 * deduplicated party keys. Returns `null` when the label is not a fusion label.
 */
function splitFusionLines(
  label: string,
  parties: PartyAliases,
  state?: string,
): readonly string[] | null {
  const trimmed = label.trim().toLowerCase();
  if (trimmed === 'n/a' || trimmed === 'n / a') {
    return null;
  }
  if (trimmed === 'dar' && (state === undefined || state.trim().toUpperCase() === 'PA')) {
    return ['democratic', 'republican'];
  }
  const hasComma = label.includes(',');
  const hasSlash = label.includes('/');
  if (!hasComma && !hasSlash) {
    return null;
  }
  const parts = label
    .split(hasComma ? /\s*,\s*/u : /\s*\/\s*/u)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length < 2) {
    return null;
  }
  const keys: string[] = [];
  for (const part of parts) {
    const rawPart = rawNormalizedLabel(part);
    const cleaned = cleanSingleLabel(part);
    if (
      cleaned === '' ||
      parties.nonpartisan.includes(rawPart) ||
      parties.nonpartisan.includes(cleaned)
    ) {
      return null;
    }
    const aliased = lookupAlias(rawPart, cleaned, parties, state);
    const resolved =
      aliased ?? (hasComma && Object.hasOwn(parties.aliases, cleaned) ? cleaned : null);
    if (resolved === null) {
      return null;
    }
    if (!keys.includes(resolved)) {
      keys.push(resolved);
    }
  }
  return keys.length >= 2 ? keys : null;
}

/**
 * All party lines represented by a printed label, in ballot order: multiple keys for a fusion
 * label (`DEM/REP`, `Democratic, Republican`), one key for a single-party label, or empty for
 * nonpartisan / blank labels.
 */
export function normalisePartyLines(
  label: string,
  parties: PartyAliases,
  state?: string,
): readonly string[] {
  const fusion = splitFusionLines(label, parties, state);
  if (fusion !== null) {
    return fusion;
  }
  const single = normaliseSingleParty(label, parties, state);
  return single === null ? [] : [single];
}

/**
 * The party key of a label: an alias list's key, `null` for an empty, nonpartisan, or multi-line
 * fusion label, else the label's words in snake_case, starting with a letter and at most 40
 * characters.
 */
export function normaliseParty(
  label: string,
  parties: PartyAliases,
  state?: string,
): string | null {
  if (splitFusionLines(label, parties, state) !== null) {
    return null;
  }
  return normaliseSingleParty(label, parties, state);
}

/**
 * True when a non-blank label is neither a known nonpartisan token nor a known party or fusion
 * line in `data/parties.yaml`. Used by readers to count unknown party words and halt above 2%.
 */
export function isUnknownPartyLabel(
  label: string | null | undefined,
  parties: PartyAliases,
  state?: string,
): boolean {
  if (label === null || label === undefined) return false;
  const raw = rawNormalizedLabel(label);
  const cleaned = cleanSingleLabel(label);
  if (
    cleaned === '' ||
    parties.nonpartisan.includes(raw) ||
    parties.nonpartisan.includes(cleaned)
  ) {
    return false;
  }
  if (splitFusionLines(label, parties, state) !== null) {
    return false;
  }
  return resolveRegisteredSingleParty(label, parties, state) === null;
}

/**
 * Throws `PartyUnknownRateExceededError` when the share of rows carrying unknown party codes
 * strictly exceeds `maxRate` (default 2%).
 */
export function assertPartyUnknownRate(
  unknownCount: number,
  totalCount: number,
  maxRate: number = DEFAULT_MAX_UNKNOWN_PARTY_RATE,
  source?: string,
): void {
  if (totalCount <= 0) return;
  if (unknownCount / totalCount > maxRate) {
    throw new PartyUnknownRateExceededError({
      unknownCount,
      totalCount,
      maxRate,
      ...(source !== undefined ? { source } : {}),
    });
  }
}

export type PartyUnknownCounter = {
  /** Normalises one row's party label, counting the row and any unknown code without inventing a key. */
  readonly normalise: (
    label: string | null | undefined,
    parties: PartyAliases,
    state?: string,
  ) => string | null;
  /** Normalises one row's ballot party lines, counting the row and any unknown code. */
  readonly normaliseLines: (
    label: string | null | undefined,
    parties: PartyAliases,
    state?: string,
  ) => readonly string[];
  /** Current unknown-code statistics for logging and assertions. */
  readonly stats: () => {
    readonly total: number;
    readonly unknown: number;
    readonly rate: number;
    readonly unknownTokens: readonly string[];
  };
  /** Throws `PartyUnknownRateExceededError` if unknown codes exceed `maxRate` (default 2%). */
  readonly assertWithinLimit: () => void;
};

/**
 * Creates a per-file reader counter that maps party labels via `data/parties.yaml`, returns `null`
 * for unknown codes, counts unknown codes, and halts via `assertWithinLimit()` above 2%.
 */
export function createPartyUnknownCounter(opts?: {
  readonly maxRate?: number;
  readonly source?: string;
}): PartyUnknownCounter {
  const maxRate = opts?.maxRate ?? DEFAULT_MAX_UNKNOWN_PARTY_RATE;
  const source = opts?.source;
  let total = 0;
  let unknown = 0;
  const unknownSet = new Set<string>();

  const recordRow = (
    label: string | null | undefined,
    parties: PartyAliases,
    state?: string,
  ): void => {
    total += 1;
    if (isUnknownPartyLabel(label, parties, state)) {
      unknown += 1;
      if (label !== null && label !== undefined) {
        unknownSet.add(label.trim());
      }
    }
  };

  return {
    normalise(label, parties, state) {
      recordRow(label, parties, state);
      if (label === null || label === undefined) return null;
      if (splitFusionLines(label, parties, state) !== null) return null;
      return resolveRegisteredSingleParty(label, parties, state);
    },
    normaliseLines(label, parties, state) {
      recordRow(label, parties, state);
      if (label === null || label === undefined) return [];
      const fusion = splitFusionLines(label, parties, state);
      if (fusion !== null) return fusion;
      const single = resolveRegisteredSingleParty(label, parties, state);
      return single === null ? [] : [single];
    },
    stats() {
      return {
        total,
        unknown,
        rate: total > 0 ? unknown / total : 0,
        unknownTokens: [...unknownSet].sort(),
      };
    },
    assertWithinLimit() {
      assertPartyUnknownRate(unknown, total, maxRate, source);
    },
  };
}

/**
 * True when `key` has an official display name in `data/parties.yaml` (or is `independent`, which
 * is a label kind rather than a named party under D-944).
 */
export function hasOfficialPartyName(key: string, parties: Pick<PartiesFile, 'names'>): boolean {
  return key === 'independent' || Object.hasOwn(parties.names, key);
}

/**
 * The rank of a printed label's source, most official first (PIPE-data-parties `partyName`): a
 * candidate list's filings, then certified results, then datasets.
 */
export const PARTY_LABEL_RANK = Object.freeze({ filings: 0, results: 1, datasets: 2 });

/** A party label as a source printed it, with the key normaliseParty gave it (`party_labels`). */
export type PrintedPartyLabel = {
  readonly key: string;
  readonly label: string;
  readonly source_url: string | null;
  readonly rank: number;
};

/** A party key's display name and where it was read. */
export type PartyDisplayName = { readonly name: string; readonly source_url: string | null };

/** Lower rank first, then label, then source URL (a null URL last), in code-point order. */
function comparePrinted(a: PrintedPartyLabel, b: PrintedPartyLabel): number {
  if (a.rank !== b.rank) {
    return a.rank - b.rank;
  }
  const la = a.label.trim();
  const lb = b.label.trim();
  if (la !== lb) {
    return la < lb ? -1 : 1;
  }
  if (a.source_url === b.source_url) {
    return 0;
  }
  if (a.source_url === null) {
    return 1;
  }
  if (b.source_url === null) {
    return -1;
  }
  return a.source_url < b.source_url ? -1 : 1;
}

/**
 * The display name of a party key: the register's official name, else the label the most official
 * source printed for that key (lowest rank; on a tie the first in code-point order, so the choice
 * does not depend on input order), else null.
 */
export function partyName(
  key: string,
  parties: Pick<PartiesFile, 'names'>,
  labels: readonly PrintedPartyLabel[],
): PartyDisplayName | null {
  const named = Object.hasOwn(parties.names, key) ? parties.names[key] : undefined;
  if (named !== undefined) {
    return { name: named.name, source_url: named.source_url };
  }
  let best: PrintedPartyLabel | null = null;
  for (const printed of labels) {
    if (printed.key !== key || printed.label.trim() === '') {
      continue;
    }
    if (best === null || comparePrinted(printed, best) < 0) {
      best = printed;
    }
  }
  return best === null ? null : { name: best.label.trim(), source_url: best.source_url };
}
