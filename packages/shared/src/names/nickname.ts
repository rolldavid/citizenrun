import { nameKey } from './name-key.ts';

// L-nickname-hit (D-291): a nickname hit is a feature and a reason to queue, never a reason to
// auto-match.

/** 'canonical|alias' pairs from given_name_aliases, both lower-case and unaccented. */
export type NicknamePairs = ReadonlySet<string>;

// The canonicals of each alias, built once per pair set.
const canonicalsByAlias = new WeakMap<NicknamePairs, ReadonlyMap<string, ReadonlySet<string>>>();

function canonicalsOf(pairs: NicknamePairs): ReadonlyMap<string, ReadonlySet<string>> {
  const known = canonicalsByAlias.get(pairs);
  if (known !== undefined) {
    return known;
  }
  const index = new Map<string, Set<string>>();
  for (const pair of pairs) {
    const bar = pair.indexOf('|');
    if (bar <= 0 || bar === pair.length - 1) {
      continue;
    }
    const canonical = pair.slice(0, bar);
    const alias = pair.slice(bar + 1);
    let canonicals = index.get(alias);
    if (canonicals === undefined) {
      canonicals = new Set();
      index.set(alias, canonicals);
    }
    canonicals.add(canonical);
  }
  canonicalsByAlias.set(pairs, index);
  return index;
}

function givenKey(name: string | null): string | null {
  return name === null ? null : nameKey(name, null);
}

/** True when two different first names are a known nickname pair, two nicknames of one name, or a quoted nickname equals the other's first name. */
export function nicknameHit(
  firstA: string | null,
  firstB: string | null,
  nicknameA: string | null,
  nicknameB: string | null,
  pairs: NicknamePairs,
): boolean {
  const a = givenKey(firstA);
  const b = givenKey(firstB);
  if (a !== null && a === b) {
    return false;
  }
  const quotedA = givenKey(nicknameA);
  const quotedB = givenKey(nicknameB);
  if ((quotedA !== null && quotedA === b) || (quotedB !== null && quotedB === a)) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  if (pairs.has(`${a}|${b}`) || pairs.has(`${b}|${a}`)) {
    return true;
  }
  const ofA = canonicalsOf(pairs).get(a);
  const ofB = canonicalsOf(pairs).get(b);
  if (ofA === undefined || ofB === undefined) {
    return false;
  }
  for (const canonical of ofA) {
    if (ofB.has(canonical)) {
      return true;
    }
  }
  return false;
}
