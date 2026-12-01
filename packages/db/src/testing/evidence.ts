import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

// Review evidence from named integration tests (TEST-harness-app). Inert unless TEST_EVIDENCE_DIR
// is set; CI and the verification suite never set it.

/** The request line of a saved exchange. */
export type ExchangeRequest = { method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string };

/** What a saved exchange reads of a response; the request client's TestResponse satisfies it. */
export type ExchangeResponse = { status: number; headers: Headers };

const NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// The feed path and the feed-link body carry a feed token (INV-40).
const FEED_PREFIX = '/v1/calendar/';
const FEED_TOKEN_ROUTE = '/v1/me/calendar-token';

/**
 * Writes <TEST_EVIDENCE_DIR>/<name>.http (request line, status, headers, body) while
 * TEST_EVIDENCE_DIR is set; otherwise writes nothing. The name and the path are checked on every
 * call, so a wrong call fails where nothing is written too.
 */
export async function saveExchange(
  name: string,
  request: ExchangeRequest,
  response: ExchangeResponse,
  body: string,
): Promise<void> {
  if (!NAME_PATTERN.test(name)) {
    throw new Error('bad evidence name');
  }
  if (request.path.startsWith(FEED_PREFIX) || request.path === FEED_TOKEN_ROUTE) {
    throw new Error('evidence path not allowed');
  }
  const dir = process.env['TEST_EVIDENCE_DIR'];
  if (dir === undefined || dir === '') {
    return;
  }
  if (!isAbsolute(dir)) {
    throw new Error('TEST_EVIDENCE_DIR must be absolute');
  }
  const lines = [`${request.method} ${request.path}`, `HTTP ${String(response.status)}`];
  for (const [key, value] of response.headers) {
    // No cookie reaches the file.
    if (key === 'set-cookie') {
      continue;
    }
    lines.push(`${key}: ${value}`);
  }
  lines.push('', body);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${name}.http`), lines.join('\n'), 'utf8');
}
