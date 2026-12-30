import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_EXA_EXCLUDE_DOMAINS,
  EXA_BASE_URL,
  EXA_FALLBACK_COST_MICRO_USD,
  ExaCircuitOpenError,
  ExaError,
  createExaClient,
  hashExaQuery,
  normalizeExaDomainFilter,
  parseExaCostMicroUsd,
} from './exa.ts';

const FIXTURE_KEY = 'fixture-exa-key-1';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('createExaClient', () => {
  it('pins https://api.exa.ai, sends x-api-key header only, sets redirect:error, caps numResults<=10, and merges default excludeDomains', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fakeFetch: typeof globalThis.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, init: init ?? {} });
      return Promise.resolve(
        jsonResponse({
          requestId: 'req-fixture-1',
          results: [
            {
              id: 'res-1',
              url: 'https://www.fixture-city.gov/',
              title: 'City of Fixture Official Website',
              publishedDate: '2026-12-15',
            },
          ],
          costDollars: { total: 0.004 },
        }),
      );
    };

    const client = createExaClient({ apiKey: FIXTURE_KEY, fetch: fakeFetch });
    const out = await client.search({
      query: 'City of Fixture NC official website',
      type: 'lite',
      numResults: 25,
      excludeDomains: ['Example-Spam.com', 'facebook.com'],
      startPublishedDate: '2026-12-01',
    });

    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.url).toBe(`${EXA_BASE_URL}/search`);
    expect(call?.url).not.toContain(FIXTURE_KEY);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.redirect).toBe('error');
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
    expect((call?.init.headers as Record<string, string>)['x-api-key']).toBe(FIXTURE_KEY);

    const rawBody = typeof call?.init.body === 'string' ? call.init.body : '';
    const body = JSON.parse(rawBody) as Record<string, unknown>;
    expect(body).toMatchObject({
      query: 'City of Fixture NC official website',
      type: 'lite',
      numResults: 10,
      startPublishedDate: '2026-12-01',
    });
    expect(body['contents']).toBeUndefined();
    const excluded = body['excludeDomains'] as string[];
    expect(excluded).toContain('example-spam.com');
    for (const domain of DEFAULT_EXA_EXCLUDE_DOMAINS) {
      expect(excluded).toContain(domain);
    }

    expect(out).toEqual({
      requestId: 'req-fixture-1',
      results: [
        {
          id: 'res-1',
          url: 'https://www.fixture-city.gov/',
          title: 'City of Fixture Official Website',
          publishedDate: '2026-12-15',
          author: null,
          score: null,
          text: null,
          highlights: [],
        },
      ],
      costMicroUsd: 4_000,
      costEstimated: false,
      status: 200,
    });
  });

  it('falls back to worst-case integer micro-USD when costDollars.total is omitted', async () => {
    const fakeFetch: typeof globalThis.fetch = () => Promise.resolve(jsonResponse({ results: [] }));
    const client = createExaClient({ apiKey: FIXTURE_KEY, fetch: fakeFetch });

    const lite = await client.search({ query: 'fixture lite', type: 'lite' });
    expect(lite.costMicroUsd).toBe(EXA_FALLBACK_COST_MICRO_USD.lite);
    expect(lite.costEstimated).toBe(true);

    const auto = await client.search({ query: 'fixture auto', type: 'auto' });
    expect(auto.costMicroUsd).toBe(EXA_FALLBACK_COST_MICRO_USD.auto);
    expect(auto.costEstimated).toBe(true);

    expect(parseExaCostMicroUsd({ total: 0.007 }, 7_000)).toEqual({
      costMicroUsd: 7_000,
      costEstimated: false,
    });
  });

  it('preserves leading dots on TLD filters, normalizes bare TLDs, and rejects invalid domain filters', async () => {
    expect(normalizeExaDomainFilter('.gov')).toBe('.gov');
    expect(normalizeExaDomainFilter('gov')).toBe('.gov');
    expect(normalizeExaDomainFilter('US')).toBe('.us');
    expect(normalizeExaDomainFilter('portal.civicclerk.com')).toBe('portal.civicclerk.com');
    expect(() => normalizeExaDomainFilter('https://example.gov/path')).toThrow(RangeError);
    expect(() => normalizeExaDomainFilter('..gov')).toThrow(RangeError);

    let sentBody: Record<string, unknown> = {};
    const fakeFetch: typeof globalThis.fetch = (_input, init) => {
      sentBody = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
        string,
        unknown
      >;
      return Promise.resolve(jsonResponse({ results: [], costDollars: { total: 0.007 } }));
    };
    const client = createExaClient({ apiKey: FIXTURE_KEY, fetch: fakeFetch });
    await client.search({
      query: 'fixture canvass 2025 OR 2026',
      type: 'auto',
      includeDomains: ['gov', '.us', 'arcgis.com'],
    });
    expect(sentBody['includeDomains']).toEqual(['.gov', '.us', 'arcgis.com']);
    expect(DEFAULT_EXA_EXCLUDE_DOMAINS).toContain('livedemocracy.us');
    expect(DEFAULT_EXA_EXCLUDE_DOMAINS).toContain('citydirectory.us');
    expect(DEFAULT_EXA_EXCLUDE_DOMAINS).toContain('opendatamaps.com');
    expect(DEFAULT_EXA_EXCLUDE_DOMAINS).toContain('edgepedia.org');
    expect(DEFAULT_EXA_EXCLUDE_DOMAINS).toContain('usgovexplained.org');
    expect(DEFAULT_EXA_EXCLUDE_DOMAINS).toContain('board-of-elections.org');
    expect(DEFAULT_EXA_EXCLUDE_DOMAINS).toContain('publiclaws.org');
  });

  it('supports getContents for scanned-PDF OCR and refuses subpages', async () => {
    const spy = vi.fn<typeof globalThis.fetch>(() =>
      Promise.resolve(
        jsonResponse({
          requestId: 'req-contents-1',
          results: [
            {
              id: 'c-1',
              url: 'https://www.fixture-county.gov/cancel-2026.pdf',
              title: 'Cancellation Notice',
              text: 'Official election cancellation notice.',
            },
          ],
          costDollars: { total: 0.001 },
        }),
      ),
    );
    const client = createExaClient({ apiKey: FIXTURE_KEY, fetch: spy });
    const out = await client.getContents({
      urls: ['https://www.fixture-county.gov/cancel-2026.pdf'],
      text: { maxCharacters: 4000 },
    });

    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0] ?? [];
    expect(url).toBe(`${EXA_BASE_URL}/contents`);
    const rawInitBody = typeof init?.body === 'string' ? init.body : '';
    expect(JSON.parse(rawInitBody)).toEqual({
      urls: ['https://www.fixture-county.gov/cancel-2026.pdf'],
      text: { maxCharacters: 4000 },
    });
    expect(out.costMicroUsd).toBe(1_000);
    expect(out.results[0]?.text).toBe('Official election cancellation notice.');

    await expect(
      client.getContents({
        urls: ['https://www.fixture-county.gov/'],
        subpages: 2,
      } as never),
    ).rejects.toThrow(/disallowed/i);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('refuses deprecated search parameters without sending a request', async () => {
    const spy = vi.fn<typeof globalThis.fetch>();
    const client = createExaClient({ apiKey: FIXTURE_KEY, fetch: spy });
    const bad = {
      query: 'fixture city council',
      type: 'auto' as const,
      livecrawl: 'always',
    };
    await expect(client.search(bad as never)).rejects.toThrow(/deprecated/i);
    expect(spy).not.toHaveBeenCalled();
  });

  it('immediately trips the circuit breaker on 401, 402, 403, and 429 with zero retries', async () => {
    for (const [status, code] of [
      [401, 'auth'],
      [402, 'billing'],
      [403, 'auth'],
      [429, 'rate_limit'],
    ] as const) {
      const spy = vi.fn<typeof globalThis.fetch>(() =>
        Promise.resolve(jsonResponse({ error: 'fixture error' }, status)),
      );
      const client = createExaClient({ apiKey: FIXTURE_KEY, fetch: spy });

      await expect(client.search({ query: 'fixture query', type: 'lite' })).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof ExaError &&
          err.status === status &&
          err.code === code &&
          err.trippedCircuit &&
          !err.message.includes(FIXTURE_KEY),
      );
      expect(spy).toHaveBeenCalledTimes(1);
      expect(client.circuitState().open).toBe(true);

      await expect(client.search({ query: 'second query', type: 'lite' })).rejects.toBeInstanceOf(
        ExaCircuitOpenError,
      );
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });

  it('trips the circuit breaker after 3 consecutive 5xx or network failures and resets on success', async () => {
    let count = 0;
    const spy = vi.fn<typeof globalThis.fetch>(() => {
      count += 1;
      if (count <= 2) return Promise.resolve(jsonResponse({}, 503));
      if (count === 3) return Promise.resolve(jsonResponse({ results: [] }, 200));
      if (count === 4) return Promise.reject(new Error('network reset'));
      if (count === 5) return Promise.resolve(jsonResponse({}, 502));
      return Promise.reject(new Error('timeout'));
    });

    const client = createExaClient({ apiKey: FIXTURE_KEY, fetch: spy });

    await expect(client.search({ query: 'q1', type: 'lite' })).rejects.toBeInstanceOf(ExaError);
    await expect(client.search({ query: 'q2', type: 'lite' })).rejects.toBeInstanceOf(ExaError);
    expect(client.circuitState()).toMatchObject({ open: false, consecutiveFailures: 2 });

    // 3rd call succeeds and resets consecutive failures.
    await client.search({ query: 'q3', type: 'lite' });
    expect(client.circuitState()).toMatchObject({ open: false, consecutiveFailures: 0 });

    // Next 3 failures trip the circuit.
    await expect(client.search({ query: 'q4', type: 'lite' })).rejects.toBeInstanceOf(ExaError);
    await expect(client.search({ query: 'q5', type: 'lite' })).rejects.toBeInstanceOf(ExaError);
    await expect(client.search({ query: 'q6', type: 'lite' })).rejects.toSatisfy(
      (err: unknown) => err instanceof ExaError && err.trippedCircuit,
    );
    expect(client.circuitState().open).toBe(true);
    expect(spy).toHaveBeenCalledTimes(6);

    await expect(client.search({ query: 'q7', type: 'lite' })).rejects.toBeInstanceOf(
      ExaCircuitOpenError,
    );
    expect(spy).toHaveBeenCalledTimes(6);
  });

  it('produces deterministic SHA-256 query hashes regardless of domain ordering or casing', () => {
    const h1 = hashExaQuery({
      query: '  City of Fixture NC official website  ',
      type: 'lite',
      numResults: 10,
      includeDomains: ['NC.GOV', 'fixture.us'],
      excludeDomains: ['Example.org', 'spam.net'],
    });
    const h2 = hashExaQuery({
      query: 'City of Fixture NC official website',
      type: 'lite',
      numResults: 50, // capped to 10
      includeDomains: ['fixture.us', 'nc.gov', 'NC.GOV'],
      excludeDomains: ['spam.net', 'example.org'],
    });
    const h3 = hashExaQuery({
      query: 'City of Fixture NC official website',
      type: 'auto',
      numResults: 10,
      includeDomains: ['fixture.us', 'nc.gov'],
      excludeDomains: ['spam.net', 'example.org'],
    });

    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});
