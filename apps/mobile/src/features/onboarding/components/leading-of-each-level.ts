import type { Level } from '@citizenrun/shared';

/** How many districts of one level stand at first among those that may include a person (D-1233). */
const EACH_LEVEL = 3;

/** The first districts of each level, in the order given, and the others. */
export function leadingOfEachLevel<T>(
  items: readonly T[],
  levelOf: (item: T) => Level,
): { leading: T[]; others: T[] } {
  const seen = new Map<Level, number>();
  const leading: T[] = [];
  const others: T[] = [];
  for (const item of items) {
    const level = levelOf(item);
    const count = (seen.get(level) ?? 0) + 1;
    seen.set(level, count);
    (count <= EACH_LEVEL ? leading : others).push(item);
  }
  return { leading, others };
}
