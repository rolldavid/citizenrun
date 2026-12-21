// A browser-local route can queue a URL before (or without) marking its host
// blocked from CI. Only try pending public pages whose current mode still
// calls for this machine. A queue entry is never itself a grant of access.
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { effectiveMode } from '../lib/fetch/modes.ts';
import type { HostModes, ModeRules } from '../lib/fetch/modes.ts';
import type { QueueEntry } from '../lib/fetch/hosts.ts';
import { nevadaLegal } from './nevada-legal.ts';

export type QueuedPages = {
  readonly only: boolean;
  readonly hosts: readonly string[];
  readonly accepts: (host: string, entry: QueueEntry) => boolean;
};

// A fragment does not go to the server. Permit the one reviewed syntax
// after both the citation and the requested document pass their mode checks.
export function queuedDocument(entry: QueueEntry) {
  if (entry.state !== 'NV' || entry.class !== 'crawl' || entry.purpose !== 'cache')
    return entry.url;
  return nevadaLegal(entry.url)?.document ?? entry.url;
}

export function queuedSite(source: SourceEntry, rules: ModeRules, modes: HostModes) {
  if (source.kind !== 'crawl_host' || source.owner_item !== undefined) return null;
  const home = new URL(source.url);
  if (
    home.protocol !== 'https:' ||
    !source.hosts?.includes(home.hostname) ||
    effectiveMode(source.url, rules, modes).mode !== 'browser-local'
  )
    return null;
  return home.hostname;
}

export async function pendingPages(
  bucket: DataBucket,
  rules: ModeRules,
  modes: HostModes,
  selected?: { readonly host: string; readonly state: string | null },
): Promise<QueuedPages> {
  const hosts: string[] = [];
  if (selected) hosts.push(selected.host);
  else {
    for await (const { key } of bucket.list(bucketKeys.fetchQueuePrefix())) {
      const h = /^([a-z0-9.-]+)\.json$/u.exec(key.slice(bucketKeys.fetchQueuePrefix().length))?.[1];
      if (
        !h ||
        h.length > 253 ||
        h.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))
      )
        continue;
      if (
        modes[h]?.mode === 'browser-local' ||
        rules.byHost.get(h)?.some((r) => r.mode === 'browser-local')
      )
        hosts.push(h);
    }
  }
  return {
    only: !!selected,
    hosts: hosts.sort(),
    accepts(host, r) {
      if (
        selected &&
        (host !== selected.host || (selected.state !== null && selected.state !== r.state))
      )
        return false;
      if (r.purpose !== 'cache' || (r.class !== 'crawl' && r.class !== 'adapter')) return false;
      let url: URL;
      try {
        url = new URL(r.url);
      } catch {
        return false;
      }
      return (
        url.protocol === 'https:' &&
        !url.port &&
        !url.username &&
        !url.password &&
        !url.search &&
        (!url.hash ||
          (queuedDocument(r) !== r.url &&
            effectiveMode(queuedDocument(r), rules, modes).mode === 'browser-local')) &&
        url.hostname === host &&
        url.href === r.url &&
        effectiveMode(r.url, rules, modes).mode === 'browser-local'
      );
    },
  };
}
