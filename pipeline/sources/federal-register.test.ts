import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  EXECUTIVE_ORDERS_SINCE,
  FEDERAL_REGISTER_FIELDS,
  FederalRegisterParseError,
  dailyWindow,
  executiveOrdersUrl,
  parseExecutiveOrdersPage,
  readExecutiveOrders,
} from './federal-register.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'federal-register');
const PAGE_1 = 'executive-orders-page-1.json';
const PAGE_2 = 'executive-orders-page-2.json';
const NOW = new Date('2026-12-13T12:00:00.000Z');

async function saved(name: string): Promise<{ body: string; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, name));
  return { body: Buffer.from(bytes).toString('utf8'), url: meta.url };
}

describe('Federal Register executive orders', () => {
  it('the saved pages are whole answers of the documents API', async () => {
    const names = (await readdir(DIR)).filter((name) => !name.endsWith('.meta.json'));
    expect(names.sort()).toEqual([PAGE_1, PAGE_2]);
    for (const name of names) {
      const { url } = await saved(name);
      expect(url).toMatch(/^https:\/\/www\.federalregister\.gov\/api\/v1\/documents(\.json)?\?/);
      for (const field of FEDERAL_REGISTER_FIELDS) {
        expect(url).toContain(`fields%5B%5D=${field}`);
      }
    }
  });

  it('a saved page parses', async () => {
    const page = parseExecutiveOrdersPage((await saved(PAGE_1)).body);
    expect(page.count).toBe(28);
    expect(page.orders).toHaveLength(14);
    expect(page.nextPageUrl).toBe((await saved(PAGE_2)).url);
    expect(page.orders[0]).toEqual({
      documentNumber: '2025-01758',
      orderNumber: '14145',
      documentType: 'Executive Order',
      title: 'Helping Left-Behind Communities Make a Comeback',
      signingDate: '2025-01-19',
      publicationDate: '2025-01-24',
      presidentName: 'Joseph R. Biden Jr.',
      htmlUrl:
        'https://www.federalregister.gov/documents/2025/01/24/2025-01758/helping-left-behind-communities-make-a-comeback',
      rawTextUrl:
        'https://www.federalregister.gov/documents/full_text/text/2025/01/24/2025-01758.txt',
      citation: '90 FR 8105',
    });
    const inauguration = page.orders.find((order) => order.orderNumber === '14148');
    expect(inauguration?.signingDate).toBe('2025-01-20');
    expect(inauguration?.presidentName).toBe('Donald Trump');
    // The president's slug is never read.
    expect(JSON.stringify(page.orders)).not.toMatch(/donald-trump|joe-biden/);
    expect(page.skipped).toEqual({
      no_order_number: 0,
      no_signing_date: 0,
      no_document_type: 0,
      bad_row: 0,
    });
    const last = parseExecutiveOrdersPage((await saved(PAGE_2)).body);
    expect(last.nextPageUrl).toBeNull();
    expect(last.orders.map((order) => order.orderNumber).at(-1)).toBe('14172');
  });

  it('a row without an order number is skipped and counted', async () => {
    const json = JSON.parse((await saved(PAGE_1)).body) as { results: Record<string, unknown>[] };
    const [first, second, third] = json.results;
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error('the saved page holds fewer than three rows');
    }
    first['executive_order_number'] = null;
    second['signing_date'] = null;
    third['html_url'] = 'http://www.federalregister.gov/documents/x';
    const page = parseExecutiveOrdersPage(JSON.stringify(json));
    expect(page.orders).toHaveLength(11);
    expect(page.orders.map((order) => order.orderNumber)).not.toContain('14145');
    expect(page.skipped).toEqual({
      no_order_number: 1,
      no_signing_date: 1,
      no_document_type: 0,
      bad_row: 1,
    });
    expect(() => parseExecutiveOrdersPage('<html></html>')).toThrow(FederalRegisterParseError);
    expect(() => parseExecutiveOrdersPage('{"errors":["no"]}')).toThrow(FederalRegisterParseError);
  });

  it('the request asks for executive orders signed since 2017-01-01, oldest first', () => {
    const full = new URL(executiveOrdersUrl({ signedSince: EXECUTIVE_ORDERS_SINCE }));
    expect(full.origin + full.pathname).toBe(
      'https://www.federalregister.gov/api/v1/documents.json',
    );
    expect(full.searchParams.getAll('conditions[type][]')).toEqual(['PRESDOCU']);
    expect(full.searchParams.getAll('conditions[presidential_document_type][]')).toEqual([
      'executive_order',
    ]);
    expect(full.searchParams.get('conditions[signing_date][gte]')).toBe('2017-01-01');
    expect(full.searchParams.getAll('fields[]')).toEqual([...FEDERAL_REGISTER_FIELDS]);
    expect(full.searchParams.get('per_page')).toBe('1000');
    expect(full.searchParams.get('order')).toBe('oldest');
    expect(dailyWindow('2026-12-13')).toEqual({ publishedSince: '2026-12-06' });
    expect(dailyWindow('2026-03-03')).toEqual({ publishedSince: '2026-02-24' });
    const daily = new URL(executiveOrdersUrl(dailyWindow('2026-12-13')));
    expect(daily.searchParams.get('conditions[publication_date][gte]')).toBe('2026-12-06');
    expect(daily.searchParams.has('conditions[signing_date][gte]')).toBe(false);
  });

  it('next_page_url is followed until the last page', async () => {
    const page1 = await saved(PAGE_1);
    const page2 = await saved(PAGE_2);
    const bucket = createMemoryBucket();
    const first = executiveOrdersUrl({ signedSince: EXECUTIVE_ORDERS_SINCE });
    const fetcher = fakeFetcher(bucket, {
      [first]: { body: page1.body, contentType: 'application/json; charset=utf-8' },
      [page2.url]: { body: page2.body, contentType: 'application/json; charset=utf-8' },
    });
    const read = await readExecutiveOrders(fixtureContext({ bucket, fetcher, now: NOW }), {
      signedSince: EXECUTIVE_ORDERS_SINCE,
    });
    expect(fetcher.requests.map((req) => [req.url, req.class])).toEqual([
      [first, 'api'],
      [page2.url, 'api'],
    ]);
    expect(read.status).toBe('ok');
    if (read.status !== 'ok') return;
    expect(read.pages).toBe(2);
    expect(read.orders).toHaveLength(28);
    expect(read.orders.map((order) => order.orderNumber)[0]).toBe('14145');
    expect(read.orders.map((order) => order.orderNumber).at(-1)).toBe('14172');
  });

  it('a refusal and an outage are told apart', async () => {
    const first = executiveOrdersUrl({ signedSince: EXECUTIVE_ORDERS_SINCE });
    const window = { signedSince: EXECUTIVE_ORDERS_SINCE };
    for (const [answer, status] of [
      [{ kind: 'challenge', status: 403 } as const, 'refused'],
      [{ kind: 'error', status: 403, reason: 'http_status' } as const, 'refused'],
      [{ kind: 'disallowed', reason: 'blocked_host' } as const, 'refused'],
      [
        { body: '<!DOCTYPE html><html><body>Unblock</body></html>', contentType: 'text/html' },
        'refused',
      ],
      [{ kind: 'error', status: 503, reason: 'http_status' } as const, 'unavailable'],
    ] as const) {
      const bucket = createMemoryBucket();
      const fetcher = fakeFetcher(bucket, { [first]: answer });
      const read = await readExecutiveOrders(fixtureContext({ bucket, fetcher, now: NOW }), window);
      expect(read).toEqual({ status });
    }
  });

  it('a next page on another host ends the read', async () => {
    const json = JSON.parse((await saved(PAGE_1)).body) as Record<string, unknown>;
    json['next_page_url'] = 'https://example.org/api/v1/documents?page=2';
    expect(parseExecutiveOrdersPage(JSON.stringify(json)).nextPageUrl).toBeNull();
  });
});
