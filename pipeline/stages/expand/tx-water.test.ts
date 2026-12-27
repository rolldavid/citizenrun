import { join } from 'node:path';
import { Readable } from 'node:stream';
import { txRules } from '@citizenrun/rules/states/tx';
import { expect, it } from 'vitest';
import { groundedOutput, ZZ_GROUNDED_AT } from '../../__fixtures__/s04/zz-template-output.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { assignSlugs } from '../../lib/slug.ts';
import { loadStatutePayFile } from '../../pay/data-files.ts';
import { SPDPID_BASE_URL, SPDPID_FILES } from '../../sources/sd-rosters.ts';
import {
  loadTexasWater,
  TX_WATER_COUNT,
  TX_WATER_PAGE,
  TX_WATER_ROWS,
  TX_WATER_SOURCE,
  type TexasWaterRow,
} from '../../sources/tx-water.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { matchUnit, traceUnitMatch } from './match.ts';
import { unitOffices, placeholderOffice, type OfficeContext } from './offices.ts';
import { currentStatuteRows } from './pay.ts';
import { confirmTexasWater } from './tx-water.ts';
import type { ExpandUnit } from './units.ts';

const now = new Date('2026-11-16T02:00:00.000Z');
const day = ZZ_GROUNDED_AT.slice(0, 10);
const unit: ExpandUnit = {
  key: 'census:901040',
  kind: 'special_district',
  name: 'Example Utility District 4',
  population: null,
  censusActive: true,
  timezone: 'America/Chicago',
  unitTypeCode: null,
  functionName: '98 - SEWERAGE AND WATER SUPPLY',
  schoolLevel: null,
  countyGeoid: '48995',
  placeGeoid: null,
  ownDistrictKey: 'county_approx:census:901040',
  exactViaKeys: [],
};
const county: ExpandUnit = {
  ...unit,
  key: 'census:901031',
  kind: 'county',
  name: 'Fixture County',
  functionName: null,
};
const units = [county, unit];
const type = 'Municipal Utility District';
const label: TexasWaterRow = {
  county: 'FIXTURE',
  district_number: '7654321',
  distict_name: 'EXAMPLE UD NO 4',
  district_type: type,
  activity_status: 'Active',
};
const report = {
  source: 'tx-spdpid' as const,
  state: 'TX' as const,
  district_id: '22334455',
  name: 'Example Utility District #4',
  kind: type,
  county_geoids: ['48995'],
  website: null,
  website_quote: null,
  report_year: 2026,
  source_url: SPDPID_BASE_URL + SPDPID_FILES.entity,
};
const seats = ['Ada', 'Kai', 'Ali', 'Kim', 'Cris'].map((first_name) => ({
  source: report.source,
  state: report.state,
  district_id: report.district_id,
  district_name: report.name,
  first_name,
  last_name: 'Fixture',
  full_name: first_name + ' Fixture',
  middle_name: null,
  suffix: null,
  title: 'Director',
  seat: null,
  term_start: null,
  term_end: null,
  selection: null,
  report_year: 2026,
  source_url: SPDPID_BASE_URL + SPDPID_FILES.relatedParty,
  read_on: day,
  quote: 'Example board',
}));
type Inputs = Parameters<typeof confirmTexasWater>[3];
function inputs(): Inputs {
  return structuredClone({
    water: {
      state: 'TX',
      source: 'tx_water',
      read_on: now.toISOString().slice(0, 10),
      read_at: now.toISOString(),
      payload: [label],
    },
    reports: {
      state: 'TX',
      source: 'special_districts',
      read_on: day,
      read_at: ZZ_GROUNDED_AT,
      payload: { districts: [report], holders: seats },
    },
  });
}
async function fixture() {
  const f = await fragmentTemplateForTest(
    join(repoRoot(), 'data/templates/tx/special-districts.yaml'),
  );
  const template = { ...f.template, state: 'TX' };
  const out = { ...groundedOutput(template), state: 'TX' };
  const ctx: OfficeContext = {
    state: 'TX',
    out,
    today: now.toISOString().slice(0, 10),
    now,
    newestRetrievedOn: null,
    rules: txRules,
    relevanceDefaults: await loadRelevanceDefaults(repoRoot()),
    districtKeys: new Set(),
    unionPopulations: new Map(),
    pay: {
      register: [],
      statute: currentStatuteRows([], await loadStatutePayFile('TX'), 'TX').rows,
    },
  };
  return { template, out, ctx };
}

it('keeps the district key, cites both independent authorities and uses the statute for seats', async () => {
  const { template, ctx, out } = await fixture();
  expect(matchUnit(unit, template)).toEqual({ kind: 'none' });
  const found = confirmTexasWater(units, out, now, inputs()).get(unit.key);
  if (!found) throw Error('missing crosswalk');
  const actual = { ...unit, txWater: found };
  expect(matchUnit(actual, template)).toEqual({ kind: 'special_district', index: 0 });
  expect(traceUnitMatch(actual, template).considered[0]?.matched).toBe(true);
  const old = placeholderOffice(unit);
  const next = unitOffices(actual, template, ctx);
  expect(next.drafts).toHaveLength(1);
  const draft = next.drafts[0];
  if (!draft) throw Error('no office');
  expect(draft.identity).toBe(old.identity);
  const slug = 'tx-example-utility-district-4';
  expect(
    assignSlugs(new Map([[old.identity, slug]]), [
      { identity: draft.identity, base: slug + '-director' },
    ]).assigned.get(draft.identity),
  ).toBe(slug);
  expect(draft.office).toMatchObject({
    office_type_id: 'water-district-board',
    seats: 5,
    body_size: 5,
    term_years: 4,
    placeholder: false,
    field_meta: {
      office_type_id: {
        source_url: TX_WATER_PAGE,
        second_source_url: report.source_url,
        checked_at: ZZ_GROUNDED_AT,
      },
      seats: { rule_citation: 'Tex. Water Code § 54.101' },
    },
  });
  expect(draft.ref).toMatchObject({
    template_key: 'municipal-utility-district-directors',
    template_seats: 5,
  });
  for (const change of [
    { key: 'census:901123' },
    { ownDistrictKey: 'tiger:county:48991' },
    { countyGeoid: '48991' },
    { functionName: 'OTHER' },
    { name: 'Different Utility District 4' },
  ]) {
    expect(matchUnit({ ...actual, ...change }, template)).toEqual({ kind: 'none' });
  }
});

it('holds an ambiguous, inactive, expired or unrelated district even with five names', async () => {
  const { out } = await fixture();
  const fail = (values: Inputs) => {
    expect(confirmTexasWater(units, out, now, values).size).toBe(0);
  };
  for (const other of [
    { ...label, activity_status: 'Inactive' as const },
    { ...label, district_type: 'Special Utility District' },
    { ...label, county: 'OTHER' },
    { ...label, distict_name: 'EXAMPLE UD NO 3' },
  ]) {
    const v = inputs();
    v.water = { ...v.water, payload: [other] };
    fail(v);
  }
  for (const change of [
    { kind: 'Other' },
    { report_year: 2024 },
    { source_url: 'https://example.org/' },
    { county_geoids: ['48995', '48993'] },
  ]) {
    const v = inputs();
    v.reports.payload.districts = [{ ...report, ...change }];
    fail(v);
  }
  for (const edit of [
    (s: Inputs) => s.water.payload.push({ ...label, district_number: '901' }),
    (s: Inputs) => s.water.payload.push({ ...label, distict_name: 'OTHER' }),
    (s: Inputs) => s.reports.payload.districts.push({ ...report, district_id: '123' }),
    (s: Inputs) => s.reports.payload.holders.pop(),
    (s: Inputs) => {
      const first = seats[0];
      if (!first) throw Error('fixture');
      s.reports.payload.holders[0] = { ...first, selection: 'appointed' };
    },
    (s: Inputs) => {
      const second = seats[1];
      if (!second) throw Error('fixture');
      s.reports.payload.holders[0] = { ...second };
    },
    (s: Inputs) => {
      s.water = { ...s.water, read_on: '2026-01-01', read_at: '2026-01-01T06:00:00.000Z' };
    },
    (s: Inputs) => {
      s.reports = { ...s.reports, source: 'directories' };
    },
    (s: Inputs) => {
      s.water = { ...s.water, read_at: '2026-11-16T03:00:00.000Z' };
    },
  ]) {
    const v = inputs();
    edit(v);
    fail(v);
  }
  expect(
    confirmTexasWater([...units, { ...unit, key: 'census:900310' }], out, now, inputs()).size,
  ).toBe(0);
  expect(
    confirmTexasWater([county, { ...unit, censusActive: false }], out, now, inputs()).size,
  ).toBe(0);
  const missing = { ...out, grounded: { ...out.grounded } };
  delete missing.grounded['special_districts.0.elected'];
  expect(confirmTexasWater(units, missing, now, inputs()).size).toBe(0);
});

it('accepts a carried statute check under 14 days old and refuses one 14 days old or older', async () => {
  const { out } = await fixture();
  const carriedAt = (checkedAt: string) => ({
    ...out,
    grounded: Object.fromEntries(
      Object.entries(out.grounded).map(([k, mark]) => [
        k,
        k.startsWith('special_districts.0.')
          ? { ...mark, reason: 'carried' as const, checked_at: checkedAt }
          : mark,
      ]),
    ),
  });
  // 13 days and 23 hours before `now` (2026-11-16T02:00:00.000Z) -> accepted.
  expect(confirmTexasWater(units, carriedAt('2026-11-02T03:00:00.000Z'), now, inputs()).size).toBe(
    1,
  );
  // Exactly 14 days old -> refused.
  expect(confirmTexasWater(units, carriedAt('2026-11-02T02:00:00.000Z'), now, inputs()).size).toBe(
    0,
  );
  // Older than 14 days -> refused.
  expect(confirmTexasWater(units, carriedAt('2026-11-01T00:00:00.000Z'), now, inputs()).size).toBe(
    0,
  );
  // Ungrounded carried mark or missing hash -> refused.
  const electedMark = out.grounded['special_districts.0.elected'];
  if (!electedMark) throw Error('missing grounded fixture mark');
  const ungrounded = {
    ...out,
    grounded: {
      ...out.grounded,
      'special_districts.0.elected': {
        ...electedMark,
        grounded: false,
        reason: 'carried' as const,
        checked_at: '2026-11-15T00:00:00.000Z',
      },
    },
  };
  expect(confirmTexasWater(units, ungrounded, now, inputs()).size).toBe(0);
});

it('requests only a count and five public fields, refuses partial or changed input, and stores no raw page', async () => {
  expect((await loadSources()).find((x) => x.id === TX_WATER_SOURCE)).toMatchObject({
    state: 'TX',
    url: TX_WATER_PAGE,
    cadence: 'weekly',
  });
  const bucket = createMemoryBucket();
  const entries = Array.from({ length: 3000 }, (_, i) => ({
    ...label,
    district_number: String(1000 + i),
    activity_status: i === 0 ? 'Inactive' : 'Active',
  }));
  const calls: string[] = [];
  let mode = 'ok';
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      calls.push(req.url);
      expect(req.transientStream).toBe(true);
      expect(req.followRedirect?.('https://example.org/')).toBe(false);
      if (mode === 'refused') return { kind: 'challenge', status: 403 };
      const count = req.url === TX_WATER_COUNT;
      const bytes = Buffer.from(
        JSON.stringify(
          count
            ? [{ rows: mode === 'partial' ? '3001' : '3000' }]
            : mode === 'extra'
              ? [...entries.slice(1), { ...entries[0], unexpected: 'column' }]
              : entries,
        ),
      );
      const verdict = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: mode === 'html' ? 'text/html' : 'application/json; charset=utf-8',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        bytes: bytes.length,
        status: 200,
        finalUrl: req.url,
        aborted: verdict === 'abort',
      };
    },
  };
  const ctx = fixtureContext({ bucket, fetcher, now });
  expect(await loadTexasWater(ctx)).toHaveLength(3000);
  expect(calls).toEqual([TX_WATER_COUNT, TX_WATER_ROWS]);
  expect(new URL(TX_WATER_ROWS).searchParams.get('$select')).toBe(
    'county,district_number,distict_name,district_type,activity_status,first_name,last_name,job_title',
  );
  for (mode of ['html', 'refused', 'partial', 'extra'])
    expect(await loadTexasWater(ctx)).toBeNull();
  expect(bucket.keys()).toEqual([]);
});
