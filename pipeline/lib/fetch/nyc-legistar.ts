import { createHash } from 'node:crypto';
import { PAGE_MAX_BYTES } from './fetcher.ts';
import type { Transport, TransportRequest, TransportResponse } from './transport.ts';
import type { FetchRequest } from './types.ts';

const prefix = 'https://webapi.legistar.com/v1/nyc/';
const marker = 'X-Internal-Nyc-Legistar';
const accept = 'application/json';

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

function marked(req: TransportRequest) {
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

// Never expose a Location, diagnostic URL, cookie, validator or untrusted response header.
// Retain the API's content type and rate-limit signals used by PIPE-fetch.
function safeHeaders(input: Headers) {
  const headers = new Headers();
  const mime = input.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (mime === 'application/json' || mime === 'text/html' || mime === 'text/plain')
    headers.set('content-type', mime);
  if (input.get('x-ratelimit-remaining') === '0') headers.set('x-ratelimit-remaining', '0');
  const retry = input.get('retry-after');
  if (retry && (/^\d{1,16}$/u.test(retry) || new Date(retry).toUTCString() === retry))
    headers.set('retry-after', retry);
  return headers;
}

// Check the complete response before any bytes reach the raw cache, including echoes split
// across chunks, URL escapes or JSON escapes. Only the fetcher's bounded page reads use this.
async function checked(response: TransportResponse, token: string): Promise<TransportResponse> {
  const { status } = response;
  const headers = safeHeaders(response.headers);
  if (status >= 300 && status < 400) return { status, headers, body: null };
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body ?? []) {
    total += chunk.byteLength;
    if (total > PAGE_MAX_BYTES) throw new Error('oversized');
    parts.push(chunk);
  }
  const bytes = Buffer.concat(parts);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  // A percent escape may itself have been escaped when a URL was nested in an error.
  const normalized = text
    .replaceAll('%25', '%')
    .replace(/\\u00([a-f0-9]{2})|%([a-f0-9]{2})/giu, (_, hex: string | undefined, pct: string) =>
      String.fromCharCode(Number.parseInt(hex ?? pct, 16)),
    );
  if (text.includes(token) || normalized.includes(token)) {
    if (status >= 400) return { status, headers, body: null };
    throw new Error('echo');
  }
  return {
    status,
    headers,
    body: (async function* () {
      yield await Promise.resolve(bytes);
    })(),
  };
}

/** Wrap the manual-redirect transport, below all rate, robots, host and cache decisions. */
export function nycLegistarTransport(inner: Transport, token: string | undefined): Transport {
  return {
    async send(req) {
      const headers = marked(req);
      if (!headers) return inner.send(req);
      if (!token) return inner.send({ ...req, headers });
      const controller = new AbortController();
      try {
        if (!/^[a-zA-Z0-9_~-]+\.[a-zA-Z0-9_~-]+$/u.test(token)) throw new Error('invalid');
        const signal = AbortSignal.any([req.signal, controller.signal]);
        const separator = req.url.includes('?') ? '&' : '?';
        const response = await inner.send({
          ...req,
          headers,
          signal,
          url: req.url + separator + 'token=' + encodeURIComponent(token),
        });
        return await checked(response, token);
      } catch {
        // A transport exception or stream error can include the complete wire URL.
        throw new Error('NYC Legistar request failed');
      } finally {
        controller.abort();
      }
    },
  };
}
