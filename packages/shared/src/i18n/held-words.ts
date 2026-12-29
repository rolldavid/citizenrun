/** The words of one catalog. */
type Words = object;

const held = new Map<string, Words>();
let tell: ((namespace: string, words: Words) => void) | null = null;

/** Keeps a catalog for every instance, made before or after. The files under `words/` call it. */
export function holdWords(namespace: string, words: Words): void {
  held.set(namespace, words);
  tell?.(namespace, words);
}

/** The catalogs held so far, by namespace. */
export function heldWords(): Readonly<Record<string, Words>> {
  return Object.fromEntries(held);
}

/** Names what is told of each catalog that comes. */
export function onWords(listener: (namespace: string, words: Words) => void): void {
  tell = listener;
}
