// Only for independent private objects. The consumer sees the original order.
// Drain the current group on failure so a retry cannot race a leftover write.
export async function* fileGroups<T, R>(
  rows: readonly T[],
  identity: (row: T) => string,
  work: (row: T) => Promise<R>,
  limit = 12,
) {
  const active = new Set<string>();
  let group: T[] = [];
  async function flush() {
    const done = await Promise.allSettled(
      group.map(async (row) => ({ row, result: await work(row) })),
    );
    return done.map((item) => {
      if (item.status === 'rejected') throw item.reason;
      return item.value;
    });
  }
  for (const row of rows) {
    const id = identity(row);
    if (active.has(id) || group.length >= limit) {
      yield* await flush();
      group = [];
      active.clear();
    }
    group.push(row);
    active.add(id);
  }
  if (group.length) yield* await flush();
}
