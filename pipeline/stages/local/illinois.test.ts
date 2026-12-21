import { Readable } from 'node:stream';
import { describe, it, expect } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  IL_UNITS,
  illinoisOfficials,
  fiscalEvidence,
  fiscalUrl,
} from '../../sources/state-local-rosters/il-comptroller.ts';
import type { IllinoisOfficer } from '../../sources/state-local-rosters/il-comptroller.ts';
import {
  checkIllinois,
  illinoisHoldings,
  illinoisTargets,
  pendingIllinois,
  IllinoisState,
} from './illinois.ts';

const sample: IllinoisOfficer = {
  county: 'Fixture',
  unit: 'Example',
  code: '001/010/01',
  kind: 'Township',
  title: 'Supervisor',
  role: 'CEO',
  first: 'Taylor',
  last: 'Sample',
};
const clerk: IllinoisOfficer = {
  ...sample,
  first: 'River',
  last: 'Example',
  role: 'CFO',
  title: 'Clerk',
};
const other: IllinoisOfficer = { ...sample, code: '001/020/01', unit: 'Second' };
const day = '2026-12-20',
  at = day + 'T00:00:00.000Z';
const header = Array.from({ length: 70 }, (_, i) => 'Ignored' + String(i));
header.splice(0, 4, 'County', 'UnitName', 'Description', 'Code');
header.splice(8, 3, 'FirstName', 'LastName', 'Title');
for (const [index, prefix] of ['CEO', 'CFO', 'PA', 'TIF', 'FOIA'].entries())
  header.splice(15 + 11 * index, 3, prefix + 'FName', prefix + 'LName', prefix + 'Title');
function fields(lead: IllinoisOfficer, extra: Record<string, string> = {}) {
  const values: Record<string, string> = {
    County: lead.county,
    UnitName: lead.unit,
    Description: lead.kind,
    Code: lead.code,
    CEOFName: lead.first,
    CEOLName: lead.last,
    CEOTitle: lead.title,
    ...extra,
  };
  return header.map((k) => values[k] ?? 'Private contact').join(',');
}
function csv(...rows: string[]) {
  return [header.join(','), ...rows].join('\r\n');
}
const paired = { CFOFName: clerk.first, CFOLName: clerk.last, CFOTitle: clerk.title };
function detail(r = sample) {
  return (
    '<h1>' +
    r.unit +
    ' - A ' +
    r.kind +
    ' in ' +
    r.county +
    ' County</h1><input type="hidden" name="Code" value="' +
    r.code +
    '"><table><tr><td>For Fiscal Year</td><td>2026</td></tr><tr><td>Chief Executive Officer</td><td>' +
    r.first +
    ' ' +
    r.last +
    '</td></tr><tr><td>Chief Financial Officer</td><td>River Example</td></tr></table>'
  );
}

function model() {
  const county = jurisdiction('census:990001', {
    kind: 'county',
    name: 'Fixture County',
    state: 'IL',
    census_active: true,
  });
  const unit = jurisdiction('census:990002', {
    kind: 'township',
    name: 'Example township',
    state: 'IL',
    census_active: true,
  });
  const target = office('il-fixture-supervisor', {
    jurisdiction_key: unit.source_key,
    district_key: 'tiger:cousub:1700100001',
    office_type_id: 'township-board',
    title: 'Example township Supervisor',
    seats: 1,
  });
  const refs = [
    officeRef('il-fixture-county', {
      jurisdiction_key: county.source_key,
      jurisdiction_kind: 'county',
      county_geoid: '17001',
      district_key: 'tiger:county:17001',
    }),
    officeRef(target.slug, {
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'township',
      district_key: target.district_key,
      county_geoid: '17001',
      office_type_id: target.office_type_id,
      seats: 1,
    }),
  ];
  return { units: [county, unit], refs, records: new Map([[target.slug, target]]) };
}

const filler = Array.from({ length: 700 }, (_, i) =>
  fields({ ...sample, unit: 'Other', code: '002/' + String(i).padStart(3, '0') + '/01' }),
);
function context(today = day, change: Partial<IllinoisOfficer> = {}, fail = false) {
  const requested: string[] = [];
  const fetcher: Fetcher = {
    ...fakeFetcher(createMemoryBucket(), {}),
    async stream(req, consume) {
      requested.push(req.url);
      expect(req.followRedirect?.('https://example.org/')).toBe(false);
      const directory = req.url === IL_UNITS;
      const content = directory
        ? csv(fields({ ...sample, ...change }, paired), fields(other), ...filler)
        : req.url === fiscalUrl(sample)
          ? detail()
          : detail(other);
      if (!directory && fail) throw new Error('unavailable');
      const bytes = Buffer.from(content);
      await consume(Readable.from([bytes]), {
        status: 200,
        contentLength: bytes.length,
        contentRange: null,
        contentType: directory ? 'text/csv' : 'text/html',
        lastModified: null,
        etag: null,
      });
      return {
        kind: 'streamed',
        status: 200,
        finalUrl: req.url,
        bytes: bytes.length,
        aborted: false,
      };
    },
  };
  return { today, now: new Date(today + 'T00:00:00.000Z'), fetcher, requested };
}
function lookup(row: IllinoisOfficer) {
  if (row.code === other.code) return 'il-second';
  if (row.code === sample.code) return row.role === 'CFO' ? 'il-clerk' : 'il-supervisor';
  return null;
}

describe('Illinois local officers', () => {
  it('keeps only named officers with exact titles and consistent identities', async () => {
    const sources = await loadSources();
    expect(sources.find((s) => s.id === 'il-comptroller-local-officers')).toMatchObject({
      url: IL_UNITS,
      state: 'IL',
    });
    expect(illinoisOfficials(csv(fields(sample, paired)))).toEqual([sample, clerk]);
    expect(illinoisOfficials(csv(fields(sample), fields(sample)))).toEqual([]);
    expect(illinoisOfficials(csv(fields(sample) + ',Other'))).toEqual([]);
    expect(illinoisOfficials(csv(fields(sample)).replace('CEOTitle', 'Other'))).toBeNull();
    for (const overrides of [
      { first: 'Vacant' },
      { unit: 'Private 123' },
      { first: 'Taylor, Jr' },
      { code: '001/010/30' },
      { title: 'President' },
    ] as const)
      expect(illinoisOfficials(csv(fields({ ...sample, ...overrides })))).toEqual([]);
    expect(
      illinoisOfficials(
        csv(fields(sample, { Title: 'Supervisor', FirstName: 'Different', LastName: 'Sample' })),
      ),
    ).toEqual([]);
  });
  it('requires a separate FY2026 table for this government and exact officer', () => {
    const page = detail();
    expect(fiscalEvidence(page, sample)?.year).toBe('2026');
    expect(fiscalEvidence(page, clerk)?.year).toBe('2026');
    for (const [from, to] of [
      ['Taylor', 'Other'],
      ['2026', '2025'],
      ['Chief Executive', 'Chief Financial'],
      [sample.code, other.code],
      ['Fixture', 'Different'],
      [
        '<tr><td>For Fiscal Year',
        '<tr><td>For Fiscal Year</td><td>2026</td></tr><tr><td>For Fiscal Year',
      ],
    ] as const)
      expect(fiscalEvidence(page.replace(from, to), sample)).toBeNull();
  });
  it('requires one active office and a verified county and subdivision', () => {
    const m = model();
    expect(illinoisTargets(m)(sample)).toBe('il-fixture-supervisor');
    expect(illinoisTargets(m)(other)).toBeNull();
    expect(illinoisTargets(m)(clerk)).toBeNull();
    expect(illinoisTargets(m)({ ...sample, county: 'Different' })).toBeNull();
    for (const refs of [
      m.refs.slice(1),
      m.refs.concat(m.refs),
      m.refs.map((r) => ({ ...r, seats: 3 })),
      m.refs.map((r) => ({ ...r, county_geoid: '17003' })),
    ])
      expect(illinoisTargets({ ...m, refs })(sample)).toBeNull();
  });
  it('keeps city mayors and village presidents distinct even for the same place name', () => {
    const m = model();
    const unit = m.units[1];
    const countyRef = m.refs[0];
    if (!unit || !countyRef) throw Error('fixture');
    for (const [kind, title, end] of [
      ['City', 'Mayor', '30'],
      ['Village', 'President', '32'],
    ] as const) {
      const row = { ...sample, kind, title, code: '001/020/' + end };
      const city = { ...unit, kind: 'city' as const, name: 'Example ' + kind.toLowerCase() };
      const o = office('il-example', {
        title: city.name + ' ' + title,
        jurisdiction_key: city.source_key,
        district_key: 'tiger:place:1700001',
        seats: 1,
        office_type_id: 'mayor',
      });
      const ref = officeRef(o.slug, {
        jurisdiction_key: city.source_key,
        jurisdiction_kind: 'city',
        district_key: o.district_key,
        county_geoid: '17001',
        seats: 1,
        office_type_id: 'mayor',
      });
      const find = illinoisTargets({
        units: [...m.units.slice(0, 1), city],
        refs: [countyRef, ref],
        records: new Map([[o.slug, o]]),
      });
      expect(illinoisOfficials(csv(fields(row)))).toEqual([row]);
      expect(find(row)).toBe(o.slug);
      expect(find({ ...row, kind: 'Township' })).toBeNull();
      expect(find({ ...row, title: 'Clerk' })).toBeNull();
      expect(fiscalEvidence(detail(row), row)?.year).toBe('2026');
    }
  });
  it('paces and resumes, binding receipts to the officer, year, office and evidence time', async () => {
    const first = context();
    const state = await checkIllinois(first, lookup, null, 1);
    if (!state) throw Error('missing register');
    expect(first.requested).toEqual([IL_UNITS, fiscalUrl(sample)]);
    expect(state.leads).toHaveLength(3);
    expect(JSON.stringify(state)).not.toContain('Private');
    const rows = illinoisHoldings(state, lookup, at, at, new Set());
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      since: null,
      termEnd: null,
      proof: { source_url: IL_UNITS, checked_at: at },
    });
    expect(illinoisHoldings(state, lookup, at, at, new Set(['il-supervisor']))).toHaveLength(1);
    expect(illinoisHoldings(state, lookup, at, '2026-12-28T00:00:00.000Z', new Set())).toHaveLength(
      0,
    );
    expect(
      illinoisHoldings(state, lookup, at, '2026-12-21T00:00:00.000Z', new Set())[0]?.carried,
    ).toBe(true);
    const altered = {
      ...state,
      leads: state.leads.map((l) => ({
        ...l,
        evidence: l.evidence ? { ...l.evidence, quote: 'Different' } : null,
      })),
    };
    expect(illinoisHoldings(altered, lookup, at, at, new Set())).toHaveLength(0);
    const next = context('2026-12-21');
    const resumed = await checkIllinois(next, lookup, state, 1);
    expect(next.requested).toEqual([IL_UNITS, fiscalUrl(other)]);
    expect(resumed?.leads.filter((l) => l.evidence)).toHaveLength(3);
    expect(resumed?.leads[0]?.evidence?.checked).toBe(at);
    const changed = await checkIllinois(
      context('2026-12-22', { first: 'Different' }),
      lookup,
      resumed,
      0,
    );
    expect(changed?.leads[0]?.evidence).toBeNull();
    const expired = await checkIllinois(context('2027-02-06'), lookup, resumed, 0);
    expect(expired?.leads.every((l) => l.evidence === null)).toBe(true);
    expect(await checkIllinois(context('2027-03-01'), lookup, resumed)).toBeNull();
  });
  it('checkpoints by government and spends only the remaining daily allowance on resume', async () => {
    const all = (r: IllinoisOfficer) => lookup(r) ?? 'illinois-unit-' + r.code.replaceAll('/', '-');
    const saved: NonNullable<Awaited<ReturnType<typeof checkIllinois>>>[] = [];
    const first = context();
    const partial = await checkIllinois(first, all, null, 50, {
      save: (state) => {
        saved.push(state);
        return Promise.resolve();
      },
    });
    if (!partial) throw Error('missing register');
    expect(saved.map((s) => s.progress?.requested)).toEqual([25, 50]);
    expect(pendingIllinois(day, partial)).toBe(true);
    expect(partial.leads.filter((l) => l.tried === day)).toHaveLength(51);
    const legacy = IllinoisState.parse({
      ...partial,
      progress: undefined,
      leads: partial.leads.map((lead, i) => ({ ...lead, tried: i < 101 ? day : null })),
    });
    expect(pendingIllinois(day, legacy)).toBe(true);
    expect(pendingIllinois('2026-12-21', legacy)).toBe(false);
    expect(
      pendingIllinois(day, { ...legacy, progress: { day, status: 'failed', requested: 100 } }),
    ).toBe(false);
    const next = context();
    const done = await checkIllinois(next, all, {
      ...partial,
      progress: { day, status: 'pending', requested: 598 },
    });
    expect(next.requested).toHaveLength(3);
    expect(next.requested.slice(1).some((url) => first.requested.includes(url))).toBe(false);
    expect(done?.progress).toEqual({ day, status: 'finished', requested: 600 });
    expect(JSON.stringify(saved)).not.toContain('Private');
  });
  it('resumes a deadline checkpoint without rechecking fresh units', async () => {
    const first = context();
    let ticks = 0;
    const partial = await checkIllinois(first, lookup, null, undefined, {
      clock: () => ticks++ * 15 * 60_000,
    });
    if (!partial) throw Error('missing register');
    expect(pendingIllinois(day, partial)).toBe(true);
    expect(first.requested).toEqual([IL_UNITS, fiscalUrl(sample)]);
    const next = context();
    const done = await checkIllinois(next, lookup, partial);
    expect(next.requested).toEqual([IL_UNITS, fiscalUrl(other)]);
    expect(done?.progress).toEqual({ day, status: 'finished', requested: 2 });
  });
  it('stops after an interrupted report without letting that unit block the queue', async () => {
    const fail = context(day, {}, true);
    const state = await checkIllinois(fail, lookup, null);
    expect(fail.requested).toHaveLength(2);
    expect(state?.leads.filter((l) => l.evidence)).toHaveLength(0);
    if (!state) throw Error('missing register');
    expect(pendingIllinois(day, state)).toBe(false);
    const retry = context();
    await checkIllinois(retry, lookup, state);
    expect(retry.requested).toEqual([]);
    const next = context('2026-12-21', { first: 'Changed' });
    await checkIllinois(next, lookup, state);
    expect(next.requested).toEqual([IL_UNITS, fiscalUrl(other)]);
  });
});
