import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../../lib/fetch/types.ts';
import { groupRegister } from '../../pay/group.ts';
import { officePay } from '../../stages/expand/pay.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  ArcgisPayrollError,
  DC_ARCGIS_ALLOWED_FIELDS,
  DC_ARCGIS_ANSWER_FILE,
  DC_ARCGIS_CURRENT_EDITION,
  DC_ARCGIS_PAYROLL_DATASET,
  DC_ARCGIS_SALARY_QUERY_URL,
  DC_ARCGIS_TITLE_MAP,
  dcArcgisPayrollRegister,
  dcArcgisPayrollUrl,
  fetchDcArcgisPayroll,
  parseComprateCents,
  parseDcArcgisPayrollAnswer,
} from './arcgis-payroll.ts';

const SYNTHETIC_ARCGIS_ANSWER = {
  features: [
    { attributes: { JOBTITLE: 'MAYOR', COMPRATE: '250000.00', DESCRSHORT: 'EOM' } },
    { attributes: { JOBTITLE: 'CHAIRMAN', COMPRATE: '240000.00', DESCRSHORT: 'Council' } },
    { attributes: { JOBTITLE: 'COUNCILMEMBER', COMPRATE: '176694.03', DESCRSHORT: 'Council' } },
    { attributes: { JOBTITLE: 'COUNCILMEMBER', COMPRATE: '176694.03', DESCRSHORT: 'Council' } },
    { attributes: { JOBTITLE: 'ATTORNEY GENERAL', COMPRATE: '240000.00', DESCRSHORT: 'OAG' } },
  ],
};

function downloadFetcher(
  bucket: DataBucket,
  answers: (FetchResult | { body: string; etag: string })[],
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  const fail = (): never => {
    throw new Error('only download is used');
  };
  return {
    requests,
    fetch: fail,
    stream: fail,
    async download(req, key) {
      requests.push(req);
      const next = answers.shift() ?? { kind: 'error', status: null, reason: 'network' };
      if ('kind' in next) return next;
      const bytes = new TextEncoder().encode(next.body);
      await bucket.putBytes(key, bytes, 'application/json');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/json; charset=utf-8',
        etag: next.etag,
        lastModified: null,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.byteLength,
        cacheKey: key,
      };
    },
  };
}

describe('DC ArcGIS Public Employee Salary reader', () => {
  it('requests strictly zero-PII outFields and elected JOBTITLE filter without geometry', () => {
    const url = new URL(dcArcgisPayrollUrl());
    expect(`${url.origin}${url.pathname}`).toBe(DC_ARCGIS_SALARY_QUERY_URL);
    expect(url.searchParams.get('outFields')).toBe(DC_ARCGIS_ALLOWED_FIELDS.join(','));
    expect(url.searchParams.get('outFields')).toBe('JOBTITLE,COMPRATE,DESCRSHORT');
    expect(url.searchParams.get('where')).toBe(
      "JOBTITLE IN ('MAYOR','COUNCILMEMBER','CHAIRMAN','ATTORNEY GENERAL')",
    );
    expect(url.searchParams.get('returnGeometry')).toBe('false');
    expect(url.searchParams.get('f')).toBe('json');

    const rawUrl = url.toString().toUpperCase();
    expect(rawUrl).not.toContain('FIRST_NAME');
    expect(rawUrl).not.toContain('LAST_NAME');
    expect(rawUrl).not.toContain('HIREDATE');
    expect(rawUrl).not.toContain('OBJECTID');
  });

  it('parses COMPRATE decimal strings and numbers into positive whole cents', () => {
    expect(parseComprateCents('250000.00')).toBe(25_000_000);
    expect(parseComprateCents('176694.03')).toBe(17_669_403);
    expect(parseComprateCents(240000)).toBe(24_000_000);
    expect(parseComprateCents('0')).toBeNull();
    expect(parseComprateCents('-50')).toBeNull();
    expect(parseComprateCents('n/a')).toBeNull();
  });

  it('parses valid zero-PII features into state:DC salary records', () => {
    const records = parseDcArcgisPayrollAnswer(SYNTHETIC_ARCGIS_ANSWER, 2027);
    expect(records).toHaveLength(5);
    expect(records.map((r) => [r.unit, r.position, r.rate?.amount_cents])).toEqual([
      [{ state: 'DC' }, 'MAYOR', 25_000_000],
      [{ state: 'DC' }, 'CHAIRMAN', 24_000_000],
      [{ state: 'DC' }, 'COUNCILMEMBER', 17_669_403],
      [{ state: 'DC' }, 'COUNCILMEMBER', 17_669_403],
      [{ state: 'DC' }, 'ATTORNEY GENERAL', 24_000_000],
    ]);
    expect(records.every((r) => r.source_url === DC_ARCGIS_SALARY_QUERY_URL)).toBe(true);
  });

  it('refuses any response containing an unexpected attribute field such as FIRST_NAME, LAST_NAME, or OBJECTID', () => {
    for (const extraField of ['FIRST_NAME', 'LAST_NAME', 'OBJECTID', 'HIREDATE_STRING']) {
      const tainted = {
        features: [
          {
            attributes: {
              JOBTITLE: 'MAYOR',
              COMPRATE: '250000.00',
              DESCRSHORT: 'EOM',
              [extraField]: 'Synthetic Example',
            },
          },
        ],
      };
      expect(() => parseDcArcgisPayrollAnswer(tainted, 2027)).toThrow(ArcgisPayrollError);
      expect(() => parseDcArcgisPayrollAnswer(tainted, 2027)).toThrow(/unexpected_field/);
    }
    expect(() =>
      parseDcArcgisPayrollAnswer({ error: { code: 400, message: 'Bad query' } }, 2027),
    ).toThrow(/arcgis_error/);
    expect(() => parseDcArcgisPayrollAnswer({ features: 'bad' }, 2027)).toThrow(/missing_features/);
    expect(() => parseDcArcgisPayrollAnswer([], 2027)).toThrow(/not_an_object/);
  });

  it('fetches via conditional download, stores zero-PII JSON, yields DC rows, and maps cleanly to DC offices', async () => {
    const bucket = createMemoryBucket();
    const fetcher = downloadFetcher(bucket, [
      { body: JSON.stringify(SYNTHETIC_ARCGIS_ANSWER), etag: '"dc-1"' },
      { kind: 'not_modified', finalUrl: dcArcgisPayrollUrl() },
    ]);
    const now = new Date('2027-01-02T12:00:00.000Z');
    const ctx = fixtureContext({ bucket, fetcher, now });

    const edition = await fetchDcArcgisPayroll(ctx);
    expect(edition).toEqual({
      edition: DC_ARCGIS_CURRENT_EDITION,
      downloaded_on: '2027-01-02',
      source_url: DC_ARCGIS_SALARY_QUERY_URL,
    });
    expect(fetcher.requests[0]).toMatchObject({ url: dcArcgisPayrollUrl(), class: 'api' });
    expect(
      await bucket.getBytes(
        bucketKeys.dataset(
          DC_ARCGIS_PAYROLL_DATASET,
          DC_ARCGIS_CURRENT_EDITION,
          DC_ARCGIS_ANSWER_FILE,
        ),
      ),
    ).not.toBeNull();

    // Subsequent fetch uses stored etag validator.
    expect(
      await dcArcgisPayrollRegister.fetch(fixtureContext({ bucket, fetcher, now })),
    ).not.toBeNull();
    expect(fetcher.requests[1]?.conditional).toEqual({ etag: '"dc-1"', lastModified: null });

    // Reads only for state DC.
    const mdRows = [];
    for await (const row of dcArcgisPayrollRegister.rows(ctx, 'MD', {
      state: 'MD',
      byPid6: new Map(),
      byName: new Map(),
    })) {
      mdRows.push(row);
    }
    expect(mdRows).toEqual([]);

    const dcRows = [];
    for await (const row of dcArcgisPayrollRegister.rows(ctx, 'DC', {
      state: 'DC',
      byPid6: new Map(),
      byName: new Map(),
    })) {
      dcRows.push(row);
    }
    expect(dcRows).toHaveLength(5);

    // Grouping and expansion match Chairman vs Councilmember distinctly on state:DC.
    const grouped = groupRegister(
      dcRows.map((row) => ({
        year: row.year,
        jurisdiction_key: 'state:DC',
        position: row.position,
        rate: row.rate,
        paid_cents: row.paid_cents,
        health_cents: row.health_cents,
        retirement_cents: row.retirement_cents,
        source_url: row.source_url,
      })),
      DC_ARCGIS_TITLE_MAP,
      new Map(),
      { register: DC_ARCGIS_PAYROLL_DATASET, checkedAt: now.toISOString() },
    );
    expect(grouped.rows).toHaveLength(4);

    for (const [officeType, title, expectedAnnual] of [
      ['mayor', 'Mayor of the District of Columbia', 25_000_000],
      ['state-senate', 'Chairman of the Council of the District of Columbia', 24_000_000],
      ['state-senate', 'At-large Member of the Council of the District of Columbia', 17_669_403],
      ['state-senate', 'Council member, Ward 3', 17_669_403],
      ['attorney-general', 'Attorney General for the District of Columbia', 24_000_000],
    ] as const) {
      const joined = officePay({
        office: {
          source_key: `dc-fixture-${title}`,
          jurisdiction_key: 'state:DC',
          jurisdiction_kind: 'state',
          special_district_function: null,
          unit_name: 'District of Columbia',
          population: 680_000,
          office_type_id: officeType,
          title,
          placeholder: false,
        },
        template: [],
        county: null,
        inputs: { register: grouped.rows, statute: [] },
        now,
      });
      expect(joined.conflicts, title).toEqual([]);
      expect(joined.columns.pay_annual_cents, title).toBe(expectedAnnual);
    }
  });

  it('logs a structured zero-row alarm when fetch fails or returns zero elected features', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const fetcher = downloadFetcher(bucket, [
      { body: JSON.stringify({ features: [] }), etag: '"e"' },
    ]);
    const ctx = fixtureContext({
      bucket,
      fetcher,
      log,
      now: new Date('2027-01-02T12:00:00.000Z'),
    });
    await fetchDcArcgisPayroll(ctx);
    expect(lines.some((line) => line.parsed.event === 'pay_register.zero_rows')).toBe(true);
  });
});
