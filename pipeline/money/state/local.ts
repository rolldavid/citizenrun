// Local money scopes (D-942): a city or county system that is not the state's is its own scope
// `<ST>-<LOCAL>`, and a scope entry with `local` covers the local offices of the jurisdictions it
// lists. Pure helpers, and the run's reader of the office types' levels. Names are compared as whole
// normalised words, matched exactly and uniquely, never as substrings.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RefIdSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { parseYamlWith } from '../../lib/yaml.ts';

/** The unanchored pattern of a state or local money scope, for patterns that embed it. */
export const MONEY_STATE_SCOPE_SOURCE = '[A-Z]{2}(-[A-Z0-9]{2,8})?';

/** `federal` aside, a money scope: a state code, or `<ST>-<LOCAL>` for a local system. */
export const MONEY_STATE_SCOPE_PATTERN = new RegExp(`^${MONEY_STATE_SCOPE_SOURCE}$`);

/** A local scope: `<ST>-<LOCAL>`, `<LOCAL>` two to eight upper-case letters or digits. */
export const LOCAL_SCOPE_PATTERN = /^[A-Z]{2}-[A-Z0-9]{2,8}$/;

/** True for a local scope `<ST>-<LOCAL>`; false for a state code or anything else. */
export function isLocalScope(scope: string): boolean {
  return LOCAL_SCOPE_PATTERN.test(scope);
}

/** The state a state or local scope belongs to: its first two letters. */
export function stateOfScope(scope: string): string {
  if (!MONEY_STATE_SCOPE_PATTERN.test(scope)) {
    throw new RangeError('not a state or local money scope');
  }
  return scope.slice(0, 2);
}

/** State scopes by code, then local scopes by code (the registry's and the run's order). */
export function scopeOrder(a: string, b: string): number {
  const local = Number(isLocalScope(a)) - Number(isLocalScope(b));
  return local !== 0 ? local : a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------
// Office types

/** The levels of `data/office-types.yaml` whose offices a `local` entry covers. */
export const LOCAL_OFFICE_LEVELS: readonly string[] = ['county', 'local', 'special'];

const OfficeTypeLevelsSchema = z.array(
  z.looseObject({ id: RefIdSchema, level: z.string().min(1).max(20) }),
);

/** The ids of `data/office-types.yaml` whose `level` is county, local or special. */
export function loadLocalOfficeTypes(repoRoot: string): ReadonlySet<string> {
  const label = 'data/office-types.yaml';
  const rows = parseYamlWith(
    readFileSync(join(repoRoot, 'data', 'office-types.yaml'), 'utf8'),
    label,
    OfficeTypeLevelsSchema,
  );
  return new Set(rows.filter((row) => LOCAL_OFFICE_LEVELS.includes(row.level)).map((r) => r.id));
}

// ---------------------------------------------------------------------------------------------
// Jurisdiction names

/**
 * A B-jurisdictions row as the name match reads it: its key, its name and its `kind` (a
 * jurisdiction whose kind is not given is never ruled out by a filed name's kind word).
 */
export type JurisdictionName = {
  readonly source_key: string;
  readonly name: string;
  readonly kind?: string;
  readonly population?: number | null;
};

/**
 * Two-word phrases dropped from a jurisdiction name before it is compared, with the B-jurisdictions
 * kinds each names.
 */
const DROPPED_PHRASES: readonly (readonly [string, string, readonly string[]])[] = [
  ['CITY', 'OF', ['city']],
  ['TOWN', 'OF', ['city', 'township']],
  ['SCHOOL', 'DISTRICT', ['school_district']],
];

/**
 * Single words dropped from a jurisdiction name before it is compared, with the B-jurisdictions
 * kinds each names (none for NO).
 */
const DROPPED_WORDS: ReadonlyMap<string, readonly string[] | null> = new Map([
  ['COUNTY', ['county']],
  ['CITY', ['city']],
  ['TOWN', ['city', 'township']],
  ['VILLAGE', ['city', 'township']],
  ['SD', ['school_district']],
  ['NO', null],
  ['DISTRICT', ['school_district', 'special_district']],
]);

/**
 * A jurisdiction name's compared form and the kinds its words name: NFKD with its combining marks
 * removed, upper case, punctuation as a space, and the words CITY OF, TOWN OF, COUNTY, CITY, TOWN,
 * VILLAGE, SCHOOL DISTRICT, SD, NO and DISTRICT dropped, the remaining words joined by one space.
 * The kinds are those of the last dropped word that names one (`Clark County School District` is
 * a school district), null when none does.
 */
function comparedName(name: string): { key: string; kinds: readonly string[] | null } {
  const words = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((word) => word !== '');
  const kept: string[] = [];
  let kinds: readonly string[] | null = null;
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i] ?? '';
    const next = words[i + 1];
    const phrase = DROPPED_PHRASES.find(([first, second]) => word === first && next === second);
    if (phrase !== undefined) {
      kinds = phrase[2];
      i += 1;
      continue;
    }
    if (DROPPED_WORDS.has(word)) {
      kinds = DROPPED_WORDS.get(word) ?? kinds;
      continue;
    }
    kept.push(word);
  }
  return { key: kept.join(' '), kinds };
}

/**
 * A jurisdiction name's compared form: NFKD with its combining marks removed, upper case,
 * punctuation as a space, and the words CITY OF, TOWN OF, COUNTY, CITY, TOWN, VILLAGE,
 * SCHOOL DISTRICT, SD, NO and DISTRICT dropped; the remaining words joined by one space.
 */
export function jurisdictionNameKey(name: string): string {
  return comparedName(name).key;
}

type Indexed = { readonly sourceKey: string; readonly kind: string | undefined };

const indexes = new WeakMap<readonly JurisdictionName[], ReadonlyMap<string, readonly Indexed[]>>();

/** compared name -> every jurisdiction with it, each key once. */
function nameIndex(
  jurisdictions: readonly JurisdictionName[],
): ReadonlyMap<string, readonly Indexed[]> {
  const known = indexes.get(jurisdictions);
  if (known !== undefined) {
    return known;
  }
  const index = new Map<string, Indexed[]>();
  for (const jurisdiction of jurisdictions) {
    const key = jurisdictionNameKey(jurisdiction.name);
    if (key === '') {
      continue;
    }
    const list = index.get(key) ?? [];
    if (!list.some((entry) => entry.sourceKey === jurisdiction.source_key)) {
      list.push({ sourceKey: jurisdiction.source_key, kind: jurisdiction.kind });
    }
    index.set(key, list);
  }
  indexes.set(jurisdictions, index);
  return index;
}

/**
 * The keys of the jurisdictions among `jurisdictions` a filed name may name: those whose compared
 * form equals its own, narrowed by the kind its dropped word names (`City of Bellevue` is the
 * city, `Bellevue School District` the school district); none for a missing or empty name.
 */
export function jurisdictionMatches(
  name: string | null,
  jurisdictions: readonly JurisdictionName[],
): string[] {
  if (name === null) {
    return [];
  }
  const filed = comparedName(name);
  if (filed.key === '') {
    return [];
  }
  const kinds = filed.kinds;
  return (nameIndex(jurisdictions).get(filed.key) ?? [])
    .filter((entry) => kinds === null || entry.kind === undefined || kinds.includes(entry.kind))
    .map((entry) => entry.sourceKey);
}

/**
 * The jurisdiction a filed name names among `jurisdictions` (the B-jurisdictions of the scope's
 * state): its compared form, and the kind its dropped word names, equal to exactly one
 * jurisdiction's; none, or two, give null.
 */
export function jurisdictionKeyOf(
  name: string | null,
  jurisdictions: readonly JurisdictionName[],
): string | null {
  const keys = jurisdictionMatches(name, jurisdictions);
  return keys.length === 1 ? (keys[0] ?? null) : null;
}

// ---------------------------------------------------------------------------------------------
// Seats

/** Words a district or position label may begin with; the label compares by what follows. */
const SEAT_WORDS: ReadonlySet<string> = new Set([
  'district',
  'dist',
  'position',
  'pos',
  'ward',
  'seat',
  'no',
  'council',
  'zone',
]);

/**
 * A district or position label's compared form: lower-case words, leading seat words dropped,
 * and a number without its leading zeros (`District 02`, `district-2` and `2` all read `2`).
 * Null for a label with no word left.
 */
export function seatLabelKey(label: string | null): string | null {
  if (label === null) {
    return null;
  }
  const words = label
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((word) => word !== '');
  let start = 0;
  while (start < words.length - 1 && SEAT_WORDS.has(words[start] ?? '')) {
    start += 1;
  }
  const rest = words
    .slice(start)
    .map((word) => (/^\d+$/u.test(word) ? String(Number(word)) : word));
  return rest.length === 0 ? null : rest.join('-');
}
