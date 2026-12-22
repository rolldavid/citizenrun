import { createHash } from 'node:crypto';
import { checkedJsonResponse } from './protected-json.ts';
import type { Transport } from './transport.ts';
import type { FetchRequest } from './types.ts';

const marker = 'X-Internal-Ny-OpenLeg';
const accept = 'application/json';
const prefix = 'https://legislation.nysenate.gov/api/3/laws/';

// No historical variants, free-text searches, fragments, parameters, authority changes or redirects.
// Match the raw string before any URL normalization.
function stamp(url: string): string | null {
  if (
    !url.startsWith(prefix) ||
    !/^[A-Z]{3}[/][0-9][A-Z0-9-]{0,24}$/u.test(url.slice(prefix.length))
  )
    return null;
  return createHash('sha256').update(url).digest('hex');
}

export function nyLawRequest(law: string, location: string): FetchRequest {
  const url = prefix + law + '/' + location;
  const digest = stamp(url);
  if (!digest) throw new Error('Invalid NY law section');
  return {
    url,
    class: 'api',
    method: 'GET',
    state: 'NY',
    headers: { Accept: accept, [marker]: digest },
    followRedirect: () => false,
  };
}

/** Only the final manual-redirect transport sees the key. Never send it for robots or a browser. */
export function nyOpenLegTransport(inner: Transport, key: string | undefined): Transport {
  return {
    authenticatesRequest(req) {
      return inner.authenticatesRequest?.(req) ?? false;
    },
    async send(req) {
      const markers = Object.keys(req.headers).filter(
        (k) => k.toLowerCase() === marker.toLowerCase(),
      );
      if (!markers.length) return inner.send(req);
      const { [marker]: digest, ...headers } = req.headers;
      if (
        !key ||
        !/^[a-zA-Z0-9_~-]{16,160}$/u.test(key) ||
        markers.length !== 1 ||
        !digest ||
        digest !== stamp(req.url) ||
        req.method !== 'GET' ||
        req.body !== undefined ||
        headers['Accept'] !== accept ||
        Object.keys(headers).some((k) => k !== 'Accept' && k !== 'User-Agent')
      )
        throw new Error('Invalid NY Open Legislation request');
      const controller = new AbortController();
      try {
        const response = await inner.send({
          ...req,
          headers,
          signal: AbortSignal.any([req.signal, controller.signal]),
          url: req.url + '?key=' + encodeURIComponent(key),
        });
        return await checkedJsonResponse(response, key);
      } catch {
        throw new Error('NY Open Legislation request failed');
      } finally {
        controller.abort();
      }
    },
  };
}
