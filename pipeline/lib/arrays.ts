/**
 * Appends every item to the target in place and returns the target.
 *
 * `target.push(...items)` passes each item as a call argument, so it throws
 * "Maximum call stack size exceeded" once items holds more than about 120,000
 * entries. Row arrays (member votes, filings, payroll records) grow far past
 * that, so code that merges rows appends them here instead.
 */
export function appendAll<T>(target: T[], items: Iterable<T>): T[] {
  for (const item of items) target.push(item);
  return target;
}
