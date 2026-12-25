// DS-store-assets: the fixtures' invented places under the ordinary names the store art shows.

/** Longest first: a name inside another is replaced with the name that holds it. */
const PLACES: readonly (readonly [string, string])[] = [
  ['Fixture Wren County', 'Wren County'],
  ['Fixture County', 'Wren County'],
  ['Fixture Street', 'Main Street'],
  ['Fixture ', ''],
];

/** The value with `change` made to every text in it; functions and other values are kept as they are. */
export function withTexts<T>(value: T, change: (text: string) => string): T {
  if (typeof value === 'string') {
    return change(value) as T; // a text in, a text out
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => withTexts(item, change)) as T; // the same items, in order
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, withTexts(item as unknown, change)]),
    ) as T; // the same keys
  }
  return value;
}

/** A text with every place of the fixtures under its store name. */
export function storeText(text: string): string {
  return PLACES.reduce((changed, [from, to]) => changed.replaceAll(from, to), text);
}

/** A fixture with every place under its store name. */
export function inStoreNames<T>(value: T): T {
  return withTexts(value, storeText);
}
