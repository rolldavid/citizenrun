import { join } from 'node:path';
import { expect, it } from 'vitest';
import { dataDir } from '../lib/paths.ts';
import { officePay } from '../stages/expand/pay.ts';
import { groundStatutes } from '../stages/s03-pay.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { loadStatutePayFile } from './data-files.ts';
import { citedParts } from './schema.ts';

it('keeps the MS county election commission rules together in all five districts only', async () => {
  const { template } = await fragmentTemplateForTest(
    join(dataDir(), 'templates', 'ms', 'counties.yaml'),
  );
  const file = await loadStatutePayFile('MS');
  const source = file?.entries.find((e) => e.key === 'ms-county-election-commissioners');
  if (!source?.service_schedule) throw Error('Missing election commissioner schedule');
  const schedule = source.service_schedule;
  expect(schedule.base.condition).toContain('five hours');
  expect(schedule.base.condition).toContain('decennial census');
  expect(schedule.alternate.condition).toContain('replaces');
  expect(schedule.supplement?.condition).toContain('Local approval');
  expect(schedule.eligibility.quote).toContain('Section 23-15-211');
  const now = new Date('2026-12-31T13:00:00Z');
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, {
    [schedule.source_url]: {
      contentType: 'text/plain',
      body: citedParts(source)
        .map(([, part]) => part.quote)
        .join('\n'),
    },
  });
  const { rows } = await groundStatutes(fixtureContext({ bucket, fetcher, now }), 'MS', [source], {
    rows: [],
    pages: [],
  });
  const units = template.government_types.find((g) => g.key === 'county')?.offices ?? [];
  const matched = [];
  for (const item of units) {
    const office = {
      state: 'MS',
      jurisdiction_kind: 'county',
      office_type_id: item.office_type,
      title: item.title.replace('{jurisdiction}', 'Fixture County'),
      template_key: item.key,
      unit_name: 'Fixture County',
      source_key: 'fixture',
      jurisdiction_key: 'census:999999',
      special_district_function: null,
      population: null,
      placeholder: false,
    };
    const compute = (date: Date) =>
      officePay({
        office,
        template: [],
        county: null,
        inputs: { register: [], statute: rows },
        now: date,
      });
    const pay = compute(now);
    if (!pay.serviceSchedule) continue;
    matched.push(item.key);
    expect(pay.serviceSchedule.schedule).toMatchObject({
      base: { amount_cents: 11000, period: 'day', kind: 'entitlement' },
      alternate: { amount_cents: 16500, period: 'day', kind: 'entitlement' },
      supplement: { amount_cents: 3500, period: 'election', kind: 'up_to' },
    });
    expect(pay.columns.pay_amount_cents).toBeNull();
    expect(pay.columns.pay_max_cents).toBeNull();
    expect(pay.columns.pay_annual_cents).toBeNull();
    expect(compute(new Date('2027-01-01T00:00:00Z')).serviceSchedule?.schedule).toMatchObject({
      review_through: '2027-12-31',
    });
    expect(compute(new Date('2028-01-01T00:00:00Z')).serviceSchedule).toBeUndefined();
  }
  expect(matched).toEqual(
    [1, 2, 3, 4, 5].map((i) => 'election-commissioner-district-' + String(i)),
  );
});
