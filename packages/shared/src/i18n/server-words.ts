type Words = { readonly [key: string]: string | Words };

/**
 * A catalog with the words only the server writes (`en/server/`): an email, a push, an alert to the
 * operators and the server's own pages. The full root joins the two; the app's entry holds the
 * catalog alone, so no screen carries them (D-448). scripts/check-i18n.ts fails when the app reads
 * one, or when both hold a key.
 */
export function withServerWords<App extends Words, Server extends Words>(
  app: App,
  server: Server,
): App & Server {
  const joined: Record<string, string | Words> = { ...app };
  for (const [key, words] of Object.entries(server)) {
    const held = joined[key];
    joined[key] =
      typeof held === 'object' && typeof words === 'object' ? withServerWords(held, words) : words;
  }
  return joined as App & Server; // every key of the two, a group of both joined
}
