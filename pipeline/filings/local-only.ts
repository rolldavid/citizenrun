// The filing sources the pipeline never fetches itself (D-1005, 7.1 rule 11): a register row that
// is forbidden or link-only, or whose effective mode (the register and the recorded host modes) is
// `browser-local` or `manual`. The fetcher refuses them as `local_only` and, in CI, queues the URL
// for collect-local; the adapters of forbidden hosts refuse without a request and are read from
// the owner's saves (`filings seed`, `filings --from-archive`). Their `disallowed` outcome is a
// list left for local collection, not a failed fetch.
import type { SourceEntry } from '../lib/data-files.ts';
import { sourceHostRules, sourceHosts } from '../lib/data-files.ts';
import { NO_MODE_RULES, effectiveMode } from '../lib/fetch/modes.ts';
import type { HostModes } from '../lib/fetch/modes.ts';
import type { FilingAdapter } from './types.ts';

const LOCAL_MODES: ReadonlySet<string> = new Set(['browser-local', 'manual']);

/** The ids of the adapters whose register row the pipeline may never fetch, in `id` order. */
export function localOnlySources(
  adapters: readonly Pick<FilingAdapter, 'id'>[],
  sources: readonly SourceEntry[],
  hostModes: HostModes,
): ReadonlySet<string> {
  const rules = sourceHostRules(sources).modeRules ?? NO_MODE_RULES;
  const rows = new Map(sources.map((entry) => [entry.id, entry]));
  const ids: string[] = [];
  for (const adapter of adapters) {
    const row = rows.get(adapter.id);
    if (row === undefined) continue;
    const urls = [row.url, ...sourceHosts(row).map((host) => `https://${host}/`)];
    if (
      row.forbidden ||
      row.link_only === true ||
      urls.some((url) => LOCAL_MODES.has(effectiveMode(url, rules, hostModes).mode))
    ) {
      ids.push(adapter.id);
    }
  }
  return new Set(ids.sort());
}
