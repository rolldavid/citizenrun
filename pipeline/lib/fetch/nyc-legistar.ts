import { createHash } from 'node:crypto';
import { checkedJsonResponse } from './protected-json.ts';
import type { Transport, TransportRequest } from './transport.ts';
import type { FetchRequest } from './types.ts';

const prefix = 'https://webapi.legistar.com/v1/nyc/';
const marker = 'X-Internal-Nyc-Legistar';
const accept = 'application/json';
const tokenPattern = /^[a-zA-Z0-9_~-]+\.[a-zA-Z0-9_~-]+$/u;

// Only the read endpoints and query parameters used by the Legistar adapter. Require the
// original path, before URL normalization can discard dot segments, userinfo or a port.
const path =
  /^(?:Bodies(?:\/\d{1,15}\/OfficeRecords)?|Persons\/\d{1,15}|Events(?:\/\d{1,15}\/EventItems)?|EventItems\/\d{1,15}\/Votes|matterstatuses|matters(?:\/\d{1,15}(?:\/histories)?)?|Matters\/\d{1,15}\/(?:Versions|Texts\/\d{1,15}))$/u;
const parameters = new Set([
  '$top',
  '$skip',
  '$orderby',
  '$filter',
  'AgendaNote',
  'MinutesNote',
  'Attachments',
]);

function tag(raw: string): string | null {
  if (!raw.startsWith(prefix) || raw.includes('#') || /\s/u.test(raw)) return null;
  const route = raw.slice(prefix.length).split('?')[0] ?? '';
  if (!path.test(route)) return null;
  const url = new URL(raw);
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams) {
    if (!parameters.has(key) || seen.has(key) || !/^[a-zA-Z0-9 .':-]+$/u.test(value)) return null;
    seen.add(key);
  }
  return createHash('sha256').update(url.href).digest('hex');
}

/** Mark only the requested GET. An unmarked request reaching this host via a redirect is anonymous. */
export function nycLegistarRequest(url: string): Pick<FetchRequest, 'headers' | 'followRedirect'> {
  const stamp = tag(url);
  return stamp === null
    ? { headers: { Accept: accept } }
    : { headers: { Accept: accept, [marker]: stamp }, followRedirect: () => false };
}

function marked(req: Pick<TransportRequest, 'url' | 'method' | 'headers' | 'body'>) {
  const keys = Object.keys(req.headers).filter((k) => k.toLowerCase() === marker.toLowerCase());
  if (!keys.length) return null;
  const { [marker]: stamp, ...headers } = req.headers;
  if (
    keys.length !== 1 ||
    !stamp ||
    stamp !== tag(req.url) ||
    req.method !== 'GET' ||
    req.body !== undefined ||
    headers['Accept'] !== accept ||
    Object.keys(headers).some((k) => k !== 'Accept' && k !== 'User-Agent')
  ) {
    throw new Error('Invalid NYC Legistar request');
  }
  // NYC Council's Granicus requirement applies only to these approved API reads.
  // Keep the crawler's normal identity for robots.txt, other clients and redirects.
  return { ...headers, 'User-Agent': 'GovMeetingsLegistarAPI' };
}

/** Wrap the manual-redirect transport, below all rate, robots, host and cache decisions. */
export function nycLegistarTransport(inner: Transport, token: string | undefined): Transport {
  return {
    authenticatesRequest(req) {
      if (token !== undefined && tokenPattern.test(token)) {
        try {
          if (marked(req) !== null) return true;
        } catch {
          return false;
        }
      }
      return inner.authenticatesRequest?.(req) ?? false;
    },
    async send(req) {
      const headers = marked(req);
      if (!headers) return inner.send(req);
      if (!token) return inner.send({ ...req, headers });
      const controller = new AbortController();
      try {
        if (!tokenPattern.test(token)) throw new Error('invalid');
        const signal = AbortSignal.any([req.signal, controller.signal]);
        const separator = req.url.includes('?') ? '&' : '?';
        const response = await inner.send({
          ...req,
          headers,
          signal,
          url: req.url + separator + 'token=' + encodeURIComponent(token),
        });
        return await checkedJsonResponse(response, token);
      } catch {
        // A transport exception or stream error can include the complete wire URL.
        throw new Error('NYC Legistar request failed');
      } finally {
        controller.abort();
      }
    },
  };
}
