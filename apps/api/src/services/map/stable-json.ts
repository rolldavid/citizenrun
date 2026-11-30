// Deterministic JSON for the generated map style files and the style route (MAP-style, L-map-style).

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item: unknown) => (item === undefined ? null : sortKeys(item)));
  }
  if (typeof value === 'object' && value !== null) {
    const sorted: Record<string, unknown> = {};
    // Plain code-unit order, the default of Array.prototype.sort.
    for (const key of Object.keys(value).sort()) {
      const child: unknown = Reflect.get(value, key);
      if (child !== undefined) {
        sorted[key] = sortKeys(child);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * JSON with object keys sorted in code-unit order at every depth, arrays in their order, two-space
 * indentation and one final newline; `undefined` members are dropped.
 */
export function stableJson(value: unknown): string {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`;
}
