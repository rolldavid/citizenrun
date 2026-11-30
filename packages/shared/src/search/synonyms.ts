export const SYNONYM_TERM_MAX_WORDS = 3; // L-search-synonyms

/** Splits the normalized query into groups; a group is a word, or a matched term followed by its expansions. */
export function synonymGroups(
  normalized: string,
  synonyms: ReadonlyMap<string, readonly string[]>,
): string[] {
  const words = normalized.split(' ');
  const groups: string[] = [];
  let i = 0;
  while (i < words.length) {
    let matched = 0;
    for (let n = SYNONYM_TERM_MAX_WORDS; n >= 1; n -= 1) {
      if (i + n > words.length) {
        continue;
      }
      const term = words.slice(i, i + n).join(' ');
      const expansions = synonyms.get(term);
      if (expansions !== undefined) {
        // One pass: the expansions are emitted as they are and never looked up again.
        groups.push([term, ...expansions].join(' '));
        matched = n;
        break;
      }
    }
    if (matched === 0) {
      groups.push(words[i] ?? '');
      i += 1;
    } else {
      i += matched;
    }
  }
  return groups;
}
