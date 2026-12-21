import type { DirectoryRead } from './types.ts';

// Each group keeps its own weekly receipt. A refusal holds the host
// for review. After a transient interruption, resume no sooner than tomorrow.
export function weeklyRotation(
  groups: readonly string[],
  first: string | undefined,
  today: string,
  outcomes: Readonly<Record<string, string>> = {},
  attempted: Readonly<Record<string, string>> = {},
  fallback?: string,
) {
  const held =
    !first ||
    !groups.includes(first) ||
    groups.some((k) => {
      const status = outcomes[k];
      if (!status) return false;
      if (['refused', 'terms_refused', 'ok_partly_refused'].includes(status)) return true;
      const day = (attempted[k] ?? fallback)?.slice(0, 10);
      return status !== 'ok' && day !== undefined && day >= today;
    });
  return {
    missing: !held && groups.some((k) => outcomes[k] === undefined),
    skip: held ? groups : [],
  };
}

// Start with today's group. The directory scheduler has already excluded
// groups with a fresh receipt. Read each remaining group once, serially,
// under the same host limiter. A stop applies to the entire host.
export async function readWeeklyGroups(
  groups: readonly string[],
  first: string | undefined,
  minutes: number,
  collect: (directory: string, expired: () => boolean) => Promise<DirectoryRead>,
  skip: ReadonlySet<string>,
  clock: () => number = Date.now,
): Promise<DirectoryRead[]> {
  const reads: DirectoryRead[] = [];
  if (!first || !groups.includes(first)) return reads;
  const end = clock() + minutes * 60 * 1000;
  const expired = () => clock() >= end;
  const at = groups.indexOf(first);
  for (const directory of [...groups.slice(at), ...groups.slice(0, at)]) {
    if (skip.has(directory)) continue;
    if (expired()) break;
    try {
      const read = await collect(directory, expired);
      reads.push(read);
      if (read.kind !== 'ok' || read.refused.length) break;
    } catch {
      reads.push({ kind: 'failed', directory });
      break;
    }
  }
  return reads;
}
