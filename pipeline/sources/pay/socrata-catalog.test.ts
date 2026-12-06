// The Socrata catalog client of payroll discovery (PIPE-pay), on a catalog page saved from the
// Discovery API and cut to five results with the owner and creator removed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import {
  CATALOG_MAX_BYTES,
  CatalogError,
  SOURCE_IDS,
  catalogUrl,
  parseCatalogPage,
  searchCatalog,
} from './socrata-catalog.ts';

const PAGE = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'socrata-catalog', 'zz-payroll-page.json'),
);

/** A fetcher whose `stream` answers every request with `body` and `status`, recording the requests. */
function streamingFetcher(
  body: Buffer | string,
  answer: Partial<StreamResult> = {},
): { fetcher: Fetcher; requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  const fail = (): never => {
    throw new Error('only stream is used');
  };
  const fetcher: Fetcher = {
    fetch: fail,
    download: fail,
    async stream(req, consume) {
      requests.push(req);
      if (answer.kind !== undefined && answer.kind !== 'streamed') {
        return answer as StreamResult;
      }
      const meta = {
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: null,
      };
      await consume(Readable.from([Buffer.from(body)]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: Buffer.byteLength(body),
        aborted: false,
        ...answer,
      } as StreamResult;
    },
  };
  return { fetcher, requests };
}

describe('the Socrata catalog client', () => {
  it('declares the catalog source id', () => {
    expect(SOURCE_IDS).toEqual(['socrata-catalog']);
  });

  it('a saved catalog page gives the expected results', () => {
    const results = parseCatalogPage(JSON.parse(PAGE.toString('utf8')));
    expect(results.map((result) => `${result.domain}/${result.datasetId}`)).toEqual([
      'datacatalog.cookcountyil.gov/xu6t-uvny',
      'controllerdata.lacity.org/g9h8-fvhu',
      'data.cityofchicago.org/dawh-m56b',
      'data.ny.gov/kcjb-nf3e',
    ]);
    const cook = results[0];
    expect(cook).toMatchObject({
      name: 'Employee Payroll',
      attribution: 'Cook County Comptroller',
      licence: 'Public Domain',
      updatedAt: '2026-01-27T20:50:52.000Z',
    });
    expect(cook?.columns).toContainEqual({
      name: 'Job Title',
      field: 'job_title',
      datatype: 'Text',
    });
    expect(cook?.columns).toContainEqual({
      name: 'Base Pay',
      field: 'base_pay',
      datatype: 'Number',
    });
    expect(results[1]?.licence).toBe('Creative Commons Attribution 4.0 International');
    // A missing attribution or licence is null, never a guess.
    expect(results[3]?.licence).toBeNull();
  });

  it('a result with no metadata.domain is dropped', () => {
    const page = JSON.parse(PAGE.toString('utf8')) as { results: unknown[] };
    const ids = parseCatalogPage(page).map((result) => result.datasetId);
    expect(ids).not.toContain('zzzz-0000');
    expect(page.results).toHaveLength(5);
  });

  it('drops a result whose id is not of the catalog form, and pairs no columns when the lists differ', () => {
    const page = {
      results: [
        {
          resource: { id: 'not-an-id', name: 'x', columns_name: [], columns_field_name: [] },
          metadata: { domain: 'data.fixture.gov' },
        },
        {
          resource: {
            id: 'abcd-1234',
            name: 'Fixture',
            attribution: '  ',
            columns_name: ['Job Title', 'Salary'],
            columns_field_name: ['job_title'],
          },
          metadata: { domain: 'Data.Fixture.gov', license: null },
        },
      ],
    };
    expect(parseCatalogPage(page)).toEqual([
      {
        domain: 'data.fixture.gov',
        datasetId: 'abcd-1234',
        name: 'Fixture',
        attribution: null,
        licence: null,
        columns: [],
        updatedAt: null,
      },
    ]);
    expect(() => parseCatalogPage({ data: [] })).toThrow(CatalogError);
  });

  it('asks for one page of datasets through the fetcher as an api request', async () => {
    const { fetcher, requests } = streamingFetcher(PAGE);
    const results = await searchCatalog({ fetcher }, { q: 'employee compensation', offset: 200 });
    expect(results).toHaveLength(4);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ class: 'api', maxBytes: CATALOG_MAX_BYTES });
    const url = new URL(requests[0]?.url ?? '');
    expect(`${url.origin}${url.pathname}`).toBe('https://api.us.socrata.com/api/catalog/v1');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: 'employee compensation',
      only: 'datasets',
      limit: '100',
      offset: '200',
    });
    expect(catalogUrl('payroll', 0)).toBe(
      'https://api.us.socrata.com/api/catalog/v1?q=payroll&only=datasets&limit=100&offset=0',
    );
  });

  it('a refused, failed or unreadable answer is a CatalogError with its reason', async () => {
    const refused = streamingFetcher('', { kind: 'disallowed', reason: 'daily_cap' });
    await expect(searchCatalog(refused, { q: 'payroll', offset: 0 })).rejects.toMatchObject({
      reason: 'daily_cap',
    });
    const status = streamingFetcher('{}', { status: 500 });
    await expect(searchCatalog(status, { q: 'payroll', offset: 0 })).rejects.toMatchObject({
      reason: 'http_status',
    });
    const text = streamingFetcher('<html></html>');
    await expect(searchCatalog(text, { q: 'payroll', offset: 0 })).rejects.toMatchObject({
      reason: 'not_json',
    });
  });
});
