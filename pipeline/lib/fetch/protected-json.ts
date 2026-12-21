import { PAGE_MAX_BYTES } from './fetcher.ts';
import type { TransportResponse } from './transport.ts';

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
export async function checkedJsonResponse(
  response: TransportResponse,
  token: string,
): Promise<TransportResponse> {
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
