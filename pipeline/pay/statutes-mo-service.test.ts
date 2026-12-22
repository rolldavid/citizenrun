import { join } from 'node:path';
import { moRules } from '@citizenrun/rules/states/mo';
import { expect, it } from 'vitest';
import { groundedOutput } from '../__fixtures__/s04/zz-template-output.ts';
import { unitOffices, type OfficeContext } from '../stages/expand/offices.ts';
import type { ExpandUnit } from '../stages/expand/units.ts';
import { groundStatutes } from '../stages/s03-pay.ts';
import { loadRelevanceDefaults } from '../stages/shared/reference.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { loadStatutePayFile } from './data-files.ts';
import { citedParts } from './schema.ts';

it('tracks two township meeting limits for active Missouri clerks and ordinary board members', async () => {
  const { template } = await fragmentTemplateForTest(
    join(repoRoot(), 'data/templates/mo/municipal.yaml'),
  );
  const entries =
    (await loadStatutePayFile('MO'))?.entries.filter((row) => row.service_schedule) ?? [];
  expect(entries).toHaveLength(2);
  const url = 'https://revisor.mo.gov/main/OneSection.aspx?section=65.230';
  const bucket = createMemoryBucket();
  const body = entries.flatMap((e) => citedParts(e).map(([, node]) => node.quote)).join('\n');
  const fetcher = fakeFetcher(bucket, { [url]: { body, contentType: 'text/plain' } });
  const now = new Date('2026-12-21T10:00:00Z');
  const { rows } = await groundStatutes(fixtureContext({ bucket, fetcher, now }), 'MO', entries, {
    rows: [],
    pages: [],
  });
  expect(fetcher.requests).toHaveLength(1);
  const ctx: OfficeContext = {
    state: 'MO',
    out: { ...groundedOutput(template), state: 'MO' },
    today: '2026-12-21',
    now,
    newestRetrievedOn: null,
    rules: moRules,
    relevanceDefaults: await loadRelevanceDefaults(repoRoot()),
    districtKeys: new Set(),
    unionPopulations: new Map(),
    pay: { register: [], statute: rows },
  };
  const unit: ExpandUnit = {
    key: 'census:999999',
    kind: 'township',
    name: 'Fixture township',
    population: null,
    censusActive: true,
    timezone: 'America/Chicago',
    unitTypeCode: 3,
    functionName: null,
    schoolLevel: null,
    countyGeoid: '29999',
    placeGeoid: null,
    ownDistrictKey: 'tiger:cousub:2999999999',
    exactViaKeys: ['tiger:cousub:2999999999'],
  };
  const apply = (change: Partial<ExpandUnit> = {}, other: Partial<OfficeContext> = {}) =>
    unitOffices({ ...unit, ...change }, template, { ...ctx, ...other }).drafts;
  const made = apply();
  expect(made).toHaveLength(3);
  const verified = made.filter((d) => d.payCounts?.['service_schedule_verified'] === 1);
  expect(verified.map((d) => d.ref.template_key).sort()).toEqual([
    'township-board',
    'township-clerk',
  ]);
  expect(verified.reduce((n, d) => n + d.office.seats, 0)).toBe(3);
  for (const { office } of made)
    expect(office).toMatchObject({
      pay_kind: null,
      pay_amount_cents: null,
      pay_max_cents: null,
      pay_annual_cents: null,
      pay_max_annual_cents: null,
    });
  for (const changes of [
    { censusActive: false },
    { censusActive: null },
    { name: 'Fixture' },
    { key: 'state:MO' },
  ]) {
    expect(apply(changes).some((d) => d.payCounts?.['service_schedule_verified'])).toBe(false);
  }
  const incomplete = rows.map((r) => ({
    ...r,
    grounded: {},
  }));
  expect(
    apply({}, { pay: { register: [], statute: incomplete } }).some(
      (d) => d.payCounts?.['service_schedule_verified'],
    ),
  ).toBe(false);
});
