import type { FetchResult } from '../lib/fetch/types.ts';
import type { GroundItem, GroundedMark, PreviousMarks } from './ground.ts';

const DAY_MS = 86_400_000;
const FAILED_PAGES = 4;
const MAX_DEFER = 8;

type History = { failures: Set<string>; skipped: number; failed: number; retained: number };

/**
 * One S03 state invocation. After four different documents on one origin all fail
 * before a response, retry the origin every ninth eligible page. Never defer a
 * changed, uncertain or older fact, a calendar rule, or an independent local run.
 * No failure policy survives the invocation. A successful connection, denial,
 * redirect or HTTP response resets the streak, even if no quote could be used.
 */
export function templateTransport(
  now: Date,
  previous: PreviousMarks | null,
  rules: ReadonlySet<string>,
) {
  const history = new Map<string, History>();

  function observe(url: string, result: FetchResult, redirected: boolean) {
    const u = new URL(url);
    const outage =
      !redirected &&
      u.protocol === 'https:' &&
      result.kind === 'error' &&
      result.status === null &&
      (result.reason === 'network' || result.reason === 'timeout');
    const record = history.get(u.origin);
    if (!outage) {
      if (record) {
        record.failures.clear();
        record.skipped = 0;
      }
      return;
    }
    const current = record ?? { failures: new Set<string>(), skipped: 0, failed: 0, retained: 0 };
    u.hash = '';
    current.failures.add(u.href);
    current.skipped = 0;
    current.failed++;
    history.set(u.origin, current);
  }

  function retain(url: string, group: readonly GroundItem[], marks: Record<string, GroundedMark>) {
    const record = history.get(new URL(url).origin);
    if (!record || record.failures.size < FAILED_PAGES || record.skipped >= MAX_DEFER) return false;
    const carry: [string, GroundedMark][] = [];
    for (const { path, node } of group) {
      const old = previous?.[path];
      if (
        rules.has(path) ||
        !old?.grounded ||
        old.reason !== 'grounded' ||
        old.source_url !== url ||
        node.source_url !== url ||
        old.quote !== node.quote ||
        !old.checked_at ||
        !old.text_sha256 ||
        !/^[0-9a-f]{64}$/u.test(old.text_sha256)
      )
        return false;
      const age = now.getTime() - Date.parse(old.checked_at);
      if (!(age >= 0 && age < DAY_MS)) return false;
      carry.push([
        path,
        {
          grounded: true,
          checked_at: old.checked_at,
          text_sha256: old.text_sha256,
          reason: 'carried',
        },
      ]);
    }
    for (const [path, mark] of carry) marks[path] = mark;
    record.skipped++;
    record.retained++;
    return true;
  }

  function report() {
    return [...history].map(([origin, h]) => ({
      host: new URL(origin).hostname,
      network_failures: h.failed,
      deferred_pages: h.retained,
      consecutive: h.failures.size,
    }));
  }

  return { observe, retain, report };
}
