import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { dataDir } from '../lib/paths.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { groundCited } from '../templates/ground.ts';
import {
  cachedPayInForce,
  hasSalarySeries,
  matchesLegislativePeriod,
  payForRules,
  payInForce,
} from './appropriations.ts';
import { MA_SENATE_AGGREGATE as url, verifiedSenateAggregate } from './massachusetts-senate.ts';

const header =
  '"year","department_code","position_title","position_type","records","ids","rates","low","high","periods","first","last"';
const quote =
  '"2026","SEN","Senator","Full Time Employee","40","40","40","82044.32","82044.32","40"';
const row = quote + ',"2026-11-28T00:00:00.000","2026-11-28T00:00:00.000"';
const csv = header + '\n' + row + '\n';
const path = 'legislature.0.pay';
const today = '2026-12-21';
const node = { source_url: url, quote, citation: 'CTHRU' };
const pay = { ...node, kind: 'salary', period: 'year', amount_cents: 8204432 };

async function ground(
  body: string | null,
  source = url,
  date = today,
  state = 'MA',
  contentType = 'text/csv; charset=UTF-8',
) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, body === null ? {} : { [source]: { body, contentType } });
  const ctx = fixtureContext({ bucket, fetcher, now: new Date(date + 'T12:00:00Z') });
  const marks = await groundCited(ctx, [{ path, node: { ...node, source_url: source } }], {
    state,
    previous: {
      [path]: {
        ...node,
        grounded: true,
        checked_at: '2026-12-21T00:00:00Z',
        text_sha256: 'b'.repeat(64),
        reason: 'grounded',
      },
    },
  });
  return { mark: marks[path], requests: fetcher.requests };
}

describe('Massachusetts Senate Annual Rate', () => {
  it('checks the exact aggregate, stores its text proof, and never requests identifying fields', async () => {
    const { template } = await fragmentTemplateForTest(
      join(dataDir(), 'templates', 'ma', 'statewide.yaml'),
    );
    expect(template.legislature[0]).toMatchObject({
      office_type: 'state-senate',
      pay: { source_url: url, quote, amount_cents: 8204432, kind: 'salary', period: 'year' },
    });
    expect(template.legislature[1]).toMatchObject({
      office_type: 'state-house',
      pay: {
        source_url: 'https://malegislature.gov/Laws/Constitution',
        amount_cents: 8204432,
        kind: 'salary',
        period: 'year',
      },
    });
    const q = new URL(url).searchParams;
    expect(q.get('$where')).toBe(
      "year='2026' AND department_code='SEN' AND upper(position_title)='SENATOR'",
    );
    expect(q.get('$select')).toBe(
      'year,department_code,position_title,position_type,count(*) as records,count(distinct id) as ids,count(annual_rate) as rates,min(annual_rate) as low,max(annual_rate) as high,count(service_end_date) as periods,min(service_end_date) as first,max(service_end_date) as last',
    );
    expect(q.get('$limit')).toBe('2');
    const { mark, requests } = await ground(csv);
    expect(mark).toMatchObject({
      grounded: true,
      reason: 'grounded',
      text_sha256: '578833085a99e1bd1ad6cd7ce8e962adbb1505c3bb03a2afc2050f59406504a9',
    });
    expect(requests).toMatchObject([{ url, state: 'MA', class: 'api', method: 'GET' }]);
    expect(requests[0]?.followRedirect?.(url)).toBe(false);
  });
  it('withholds on unknown query, year, chamber, or unverified response even after a prior success', async () => {
    for (const result of [
      await ground(csv, url.replace('SEN', 'HOU')),
      await ground(csv, url, '2027-04-01'),
      await ground(csv, url, today, 'RI'),
    ]) {
      expect(result.requests).toHaveLength(0);
      expect(result.mark?.grounded).toBe(false);
    }
    for (const body of [null, '', header, csv + row, csv + row.replace('Senator', 'Senator A')]) {
      expect((await ground(body)).mark?.grounded).toBe(false);
    }
    expect((await ground(csv, url, today, 'MA', 'text/plain')).mark?.grounded).toBe(false);
  });
  it('requires all records and rates in one completed period', () => {
    for (const bad of [
      csv.replace('low', 'unknown'),
      csv.replace('40', '39'),
      csv.replace('"40","40"', '"40","39"'),
      csv.replace('"40","82044', '"39","82044'),
      csv.replace('82044.32', '82044.31'),
      csv.replaceAll('82044.32', '0'),
      csv.replace('Senator', 'senator'),
      csv.replace('SEN', 'HOU'),
      csv.replace('Full Time', 'Part Time'),
      csv.replace('11-28', '12-12'),
      csv.replaceAll('11-28', '11-14'),
      csv.replaceAll('11-28', '12-26'),
    ])
      expect(verifiedSenateAggregate(bad, today)).toBe(false);
    expect(verifiedSenateAggregate(csv.replaceAll('11-28', '12-12'), today)).toBe(true);
    expect(verifiedSenateAggregate(csv.replaceAll('11-28', '12-26'), '2026-12-31')).toBe(true);
  });
  it('uses the current salary only with a grounded MA Senate annual proof, never for filing fees', () => {
    expect(matchesLegislativePeriod('MA', pay)).toBe(true);
    expect(matchesLegislativePeriod('RI', pay)).toBe(false);
    for (const change of [
      { amount_cents: 0 },
      { kind: 'stipend' },
      { period: 'month' },
      { quote: '82044.32' },
    ])
      expect(matchesLegislativePeriod('MA', { ...pay, ...change })).toBe(false);
    expect(hasSalarySeries(url)).toBe(true);
    expect(payForRules(8204432, url)).toBeNull();
    expect(payInForce(url, today, 'state-house')).toBe(false);
    expect(cachedPayInForce(node, today, 0, 'state-senate')).toBe(false);
    expect(cachedPayInForce({ ...node, quote: null }, today, 8204432, 'state-senate')).toBe(false);
    expect(cachedPayInForce(node, today, 8204432, 'state-senate')).toBe(true);
    expect(cachedPayInForce(node, today, 8204432, 'state-house')).toBe(false);
    for (const date of ['2026-12-20', '2027-04-01'])
      expect(cachedPayInForce(node, date, 8204432, 'state-senate')).toBe(false);
    // Keep the last published 2026 figure across early 2027 until a 2027 rate is published.
    for (const date of ['2027-01-01', '2027-01-19', '2027-03-31'])
      expect(cachedPayInForce(node, date, 8204432, 'state-senate')).toBe(true);
  });
});
