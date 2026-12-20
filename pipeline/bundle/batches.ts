/** Keep the reader's peak parallelism bounded even when every state has input.
 * Results always follow caller order, independent of response timing. */
export async function readInBatches<T, U>(
  items: readonly T[],
  read: (item: T) => Promise<U>,
): Promise<U[]> {
  const results: U[] = [];
  const width = 3;
  for (let i = 0; i < items.length; i += width) {
    results.push(...(await Promise.all(items.slice(i, i + width).map(read))));
  }
  return results;
}
