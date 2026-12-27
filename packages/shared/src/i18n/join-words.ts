type Words = { readonly [key: string]: string | Words };

/**
 * A catalog with the words of the same namespace that stand apart from it: those only the server
 * writes (`en/server/`: an email, a push, an alert to the operators and the server's own pages), and
 * those the app loads on demand (`en/on-demand/`). The full root joins them; the app's entry starts
 * with the catalog alone, so no screen carries the others (D-448). scripts/check-i18n.ts fails when
 * the app reads a word where it does not hold it, or when two of the files hold a key.
 */
export function joinWords<Held extends Words, More extends Words>(
  held: Held,
  more: More,
): Held & More {
  const joined: Record<string, string | Words> = { ...held };
  for (const [key, words] of Object.entries(more)) {
    const before = joined[key];
    joined[key] =
      typeof before === 'object' && typeof words === 'object' ? joinWords(before, words) : words;
  }
  return joined as Held & More; // every key of the two, a group of both joined
}
